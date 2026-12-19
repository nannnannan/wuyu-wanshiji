import { StructureFailure, wireStructure, withStructurePrompt } from '../structured.ts';
import { RouterError } from '../types.ts';
import type { FinalResult, ModelSpec, ProviderAdapter, ProviderEvent, StopReason, ToolOutput, Usage } from '../types.ts';
import { classifyHttp, conversation, count, embeddingVector, endpoint, first, frames, inBandError, isObject, list, obj, post, str } from './common.ts';
import type { Obj } from './common.ts';

const base = 'https://generativelanguage.googleapis.com/v1beta';
const modelName = (spec: ModelSpec) => spec.model.replace(/^models\//u, '');
const modelRoute = (spec: ModelSpec, method: string) => '/models/' + encodeURIComponent(modelName(spec)) + ':' + method;
const headers = (spec: ModelSpec): Record<string, string> => spec.apiKey ? { 'x-goog-api-key': spec.apiKey } : {};
const budgets = { low: 128, medium: 1024, high: 4096 } as const;

function usage(metadata: Obj): Usage {
  return {
    inputTokens: count(metadata.promptTokenCount) + count(metadata.toolUsePromptTokenCount),
    outputTokens: count(metadata.candidatesTokenCount) + count(metadata.thoughtsTokenCount),
    cacheReadTokens: count(metadata.cachedContentTokenCount), cacheWriteTokens: 0,
  };
}

function stop(reason: unknown, feedback: Obj): StopReason | undefined {
  if ((str(feedback.blockReason) && feedback.blockReason !== 'BLOCK_REASON_UNSPECIFIED')
    || ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY'].includes(str(reason))) return 'safety';
  if (reason === 'MAX_TOKENS') return 'length';
  if (typeof reason !== 'string' || reason === 'FINISH_REASON_UNSPECIFIED') return undefined;
  if (reason.includes('FUNCTION_CALL')) throw new RouterError('parse');
  return 'end';
}

const parts = (candidate: Obj) => list(obj(candidate.content).parts).map(obj);
const textOf = (chunks: Obj[]) => chunks.filter((part) => part.thought !== true).map((part) => str(part.text)).join('');
const toolsOf = (chunks: Obj[]): ToolOutput[] => chunks.filter((part) => isObject(part.functionCall))
  .map((part) => ({ name: str(obj(part.functionCall).name), input: obj(part.functionCall).args }));

// responseSchema and function parameters use Gemini's OpenAPI subset, not full JSON Schema.
const scalarSchemaKeys = ['format', 'title', 'description', 'nullable', 'required', 'enum', 'minimum', 'maximum',
  'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems', 'minProperties', 'maxProperties'] as const;
function geminiSchema(schema: Obj): Obj {
  if ('$ref' in schema) throw new StructureFailure('该通道的原生格式不接受此引用结构。');
  const result: Obj = {};
  if (typeof schema.type === 'string') result.type = schema.type.toUpperCase();
  for (const key of scalarSchemaKeys) {
    if (schema[key] !== undefined && (key !== 'enum' || list(schema[key]).every((item) => typeof item === 'string'))) result[key] = schema[key];
  }
  if (typeof schema.const === 'string') result.enum = [schema.const];
  if (isObject(schema.properties)) result.properties = Object.fromEntries(
    Object.entries(schema.properties).map(([key, value]) => [key, geminiSchema(obj(value))]),
  );
  if (isObject(schema.items)) result.items = geminiSchema(schema.items);
  const alternatives = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(alternatives)) result.anyOf = alternatives.map((child: unknown) => geminiSchema(obj(child)));
  return result;
}

function final(json: unknown): FinalResult {
  const body = obj(json);
  const failure = inBandError(body);
  if (failure) throw failure;
  const candidate = first(body.candidates);
  const reason = stop(candidate.finishReason, obj(body.promptFeedback));
  if (!reason && !isObject(candidate.content)) throw new RouterError('parse');
  const chunks = parts(candidate);
  const tools = toolsOf(chunks);
  return { text: textOf(chunks), stopReason: reason ?? 'end', usage: usage(obj(body.usageMetadata)),
    ...(tools.length ? { toolCalls: tools } : {}) };
}

async function* stream(response: Response, signal?: AbortSignal): AsyncGenerator<ProviderEvent> {
  let reason: StopReason | undefined;
  let metadata: Obj | undefined;
  for await (const { json } of frames(response, signal)) {
    if (!json) { reason ??= 'end'; break; }
    const candidate = first(json.candidates);
    const next = stop(candidate.finishReason, obj(json.promptFeedback));
    if (next && reason !== 'safety') reason = next;
    const chunks = parts(candidate);
    const text = textOf(chunks);
    // A blocked candidate is not a usable source of text.
    if (text && reason !== 'safety') yield { type: 'text', delta: text };
    for (const tool of toolsOf(chunks)) yield { type: 'tool', tool };
    if (isObject(json.usageMetadata)) metadata = { ...metadata, ...json.usageMetadata };
  }
  if (!reason) throw new RouterError('parse');
  if (metadata) yield { type: 'usage', usage: usage(metadata) };
  yield { type: 'stop', reason };
}

export const gemini: ProviderAdapter<'gemini'> = {
  kind: 'gemini',
  build(call, spec, caps, structure) {
    const wire = wireStructure(call, 'gemini', caps, structure);
    const { system, turns } = conversation(withStructurePrompt(call.messages, wire), false, true);
    const toParts = (blocks: readonly { text: string }[]) => blocks.map(({ text }) => ({ text }));
    const body: Obj = {
      contents: turns.map(({ role, blocks }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: toParts(blocks) })),
    };
    if (system.length) body.systemInstruction = { parts: toParts(system) };
    const config: Obj = {};
    if (call.maxOutputTokens !== undefined && !caps.disabled?.includes('maxOutputTokens')) config.maxOutputTokens = call.maxOutputTokens;
    if (caps.temperature && call.sampling?.temperature !== undefined) config.temperature = call.sampling.temperature;
    if (caps.topP && call.sampling?.topP !== undefined && !(caps.exclusiveTempTopP && config.temperature !== undefined)) config.topP = call.sampling.topP;
    if (caps.topK && call.sampling?.topK !== undefined) config.topK = call.sampling.topK;
    if (call.thinking && call.thinking !== 'off') {
      if (caps.thinkingStyle === 'thinkingBudget') config.thinkingConfig = { thinkingBudget: budgets[call.thinking] };
      if (caps.thinkingStyle === 'thinkingLevel') config.thinkingConfig = { thinkingLevel: call.thinking.toUpperCase() };
    }
    if (wire?.mode === 'schema') {
      config.responseMimeType = 'application/json';
      config.responseSchema = geminiSchema(wire.schema);
    } else if (wire?.mode === 'tools') {
      body.tools = [{ functionDeclarations: [{ name: wire.name, description: 'Return the requested JSON result.', parameters: geminiSchema(wire.schema) }] }];
      body.toolConfig = { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [wire.name] } };
    }
    if (Object.keys(config).length) body.generationConfig = config;
    const method = call.stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    return post(endpoint(spec, base, modelRoute(spec, method)), body, headers(spec), call.signal);
  },
  stream, final, classify: classifyHttp,
  embedding: {
    build: (text, spec, signal) => post(endpoint(spec, base, modelRoute(spec, 'embedContent')),
      { model: 'models/' + modelName(spec), content: { parts: [{ text }] } }, headers(spec), signal),
    final(json) {
      const error = inBandError(obj(json));
      if (error) throw error;
      return embeddingVector(obj(obj(json).embedding).values);
    },
  },
};
