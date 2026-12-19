import { wireStructure, withStructurePrompt } from '../structured.ts';
import { RouterError } from '../types.ts';
import type { FinalResult, ModelCall, ModelSpec, ProviderAdapter, ProviderEvent, RerankHit, StopReason, ToolOutput, Usage } from '../types.ts';
import { classifyHttp, conversation, count, embeddingVector, endpoint, first, frames, inBandError, isObject, list, obj, post, str } from './common.ts';
import type { Obj } from './common.ts';

export const openaiBase = 'https://api.openai.com/v1';
export const openaiHeaders = (spec: ModelSpec): Record<string, string> => spec.apiKey ? { authorization: 'Bearer ' + spec.apiKey } : {};
const joinBlocks = (blocks: readonly { text: string }[]) => blocks.map(({ text }) => text).join('\n\n');

export function openaiMessages(source: ModelCall['messages'], midSystem: boolean) {
  const { system, turns } = conversation(source, midSystem, false);
  // The source presets distinguish consecutive author, user and assistant messages.
  // Preserve their boundaries on OpenAI; only squash system blocks when the source requests it.
  const pack=source.find(item=>item.kind==='injection'&&item.origin?.squash!==undefined);
  if(pack?.kind==='injection'&&pack.origin){
    const squash=pack.origin.squash;
    const rows=(role:'system'|'user'|'assistant',blocks:readonly {text:string}[])=>role==='system'&&squash&&blocks.length
      ?[{role,content:joinBlocks(blocks)}]:blocks.map(b=>({role,content:b.text}));
    return [...rows('system',system),...turns.flatMap(({role,blocks})=>rows(role,blocks))];
  }
  const messages = turns.map(({ role, blocks }) => ({ role, content: joinBlocks(blocks) }));
  if (system.length) {
    const prefix = joinBlocks(system);
    if (messages[0]?.role === 'system') messages[0].content = prefix + '\n\n' + messages[0].content;
    else messages.unshift({ role: 'system', content: prefix });
  }
  return messages;
}

function usage(data: Obj): Usage {
  return {
    inputTokens: count(data.prompt_tokens), outputTokens: count(data.completion_tokens),
    cacheReadTokens: count(obj(data.prompt_tokens_details).cached_tokens) || count(data.prompt_cache_hit_tokens), cacheWriteTokens: 0,
  };
}

function stop(reason: unknown, refusal: unknown): StopReason {
  if (reason === 'content_filter') return 'safety';
  if (str(refusal) || reason === 'refusal') return 'refusal';
  return reason === 'length' ? 'length' : 'end';
}

const content = (value: unknown): string => typeof value === 'string' ? value : list(value)
  .map((part) => obj(part)).filter((part) => part.type === 'text').map((part) => str(part.text)).join('');

// Leave the caller's Zod semantics intact; unsupported strict schemas fall through to the next mode.
export function strictSchema(schema: Obj): Obj {
  const result = { ...schema };
  // Defaults belong to local validation. Strict response_format rejects this annotation.
  delete result.default;
  for (const key of ['properties', 'definitions', '$defs']) {
    if (isObject(schema[key])) {
      result[key] = Object.fromEntries(Object.entries(obj(schema[key])).map(([name, child]) =>
        [name, isObject(child) ? strictSchema(child) : child]));
    }
  }
  if (result.type === 'object' && isObject(result.properties) && result.additionalProperties === undefined) {
    result.additionalProperties = false;
  }
  for (const key of ['items', 'additionalProperties', 'not']) {
    if (isObject(schema[key])) result[key] = strictSchema(obj(schema[key]));
  }
  for (const key of ['anyOf', 'oneOf', 'allOf']) {
    if (Array.isArray(schema[key])) result[key] = list(schema[key]).map((child) => isObject(child) ? strictSchema(child) : child);
  }
  return result;
}

function final(json: unknown): FinalResult {
  const body = obj(json);
  const failure = inBandError(body);
  if (failure) throw failure;
  const choice = first(body.choices);
  const message = obj(choice.message);
  if (!isObject(choice.message) && typeof choice.finish_reason !== 'string') throw new RouterError('parse');
  const toolCalls = list(message.tool_calls).map((tool) => {
    const fn = obj(obj(tool).function);
    return { name: str(fn.name), input: fn.arguments };
  });
  return { text: content(message.content), stopReason: stop(choice.finish_reason, message.refusal),
    usage: usage(obj(body.usage)), ...(toolCalls.length ? { toolCalls } : {}) };
}

async function* stream(response: Response, signal?: AbortSignal): AsyncGenerator<ProviderEvent> {
  let reason: StopReason | undefined;
  let tokens: Usage | undefined;
  const tools = new Map<number, { name: string; input: string }>();
  for await (const { json } of frames(response, signal)) {
    if (!json) { reason ??= 'end'; break; }
    const choice = first(json.choices);
    const delta = obj(choice.delta);
    if (str(delta.reasoning_content) || str(delta.reasoning)) yield { type: 'reasoning' };
    if (typeof choice.finish_reason === 'string' || str(delta.refusal)) {
      const next = stop(choice.finish_reason, delta.refusal);
      if (next === 'safety' || (reason !== 'refusal' && reason !== 'safety')) reason = next;
    }
    const text = content(delta.content);
    if (text && reason !== 'safety' && reason !== 'refusal') yield { type: 'text', delta: text };
    for (const entry of list(delta.tool_calls)) {
      const item = obj(entry);
      const index = count(item.index);
      const fn = obj(item.function);
      const tool = tools.get(index) ?? { name: '', input: '' };
      tool.name += str(fn.name);
      const args = str(fn.arguments);
      tool.input += args;
      tools.set(index, tool);
      if (args) yield { type: 'tool_delta' };
    }
    if (isObject(json.usage)) tokens = usage(json.usage);
  }
  if (!reason) throw new RouterError('parse');
  for (const [, tool] of [...tools.entries()].sort(([a], [b]) => a - b)) {
    yield { type: 'tool', tool: tool satisfies ToolOutput };
  }
  if (tokens) yield { type: 'usage', usage: tokens };
  yield { type: 'stop', reason };
}

export const openaiCompat: ProviderAdapter<'openai_compat'> = {
  kind: 'openai_compat',
  build(call, spec, caps, structure) {
    const wire = wireStructure(call, 'openai_compat', caps, structure);
    const messages = openaiMessages(withStructurePrompt(call.messages, wire), caps.midSystem);
    const body: Obj = { model: spec.model, messages, stream: call.stream };
    if (call.stream && !caps.disabled?.includes('stream_options')) body.stream_options = { include_usage: true };
    if (call.maxOutputTokens !== undefined && (caps.maxOutputField === 'max_tokens' || caps.maxOutputField === 'max_completion_tokens')
      && !caps.disabled?.includes(caps.maxOutputField)) {
      body[caps.maxOutputField] = call.maxOutputTokens;
    }
    if (caps.temperature && call.sampling?.temperature !== undefined) body.temperature = call.sampling.temperature;
    if (caps.topP && call.sampling?.topP !== undefined && !(caps.exclusiveTempTopP && body.temperature !== undefined)) body.top_p = call.sampling.topP;
    if (caps.topK && call.sampling?.topK !== undefined) body.top_k = call.sampling.topK;
    if (caps.thinkingStyle === 'reasoning_effort' && call.thinking && call.thinking !== 'off') body.reasoning_effort = call.thinking;
    if (wire?.mode === 'schema') {
      body.response_format = { type: 'json_schema', json_schema: { name: wire.name, schema: strictSchema(wire.schema), strict: true } };
    } else if (wire?.mode === 'tools') {
      body.tools = [{ type: 'function', function: { name: wire.name, parameters: wire.schema } }];
      body.tool_choice = { type: 'function', function: { name: wire.name } };
    }
    return post(endpoint(spec, openaiBase, '/chat/completions'), body, openaiHeaders(spec), call.signal);
  },
  stream, final, classify: classifyHttp,
  embedding: {
    build(input, spec, signal, options) {
      const dimensions = options?.caps?.disabled?.includes('dimensions') ? undefined : options?.dimensions;
      return post(endpoint(spec, openaiBase, '/embeddings'),
        { model: spec.model, input, ...(dimensions === undefined ? {} : { dimensions }) }, openaiHeaders(spec), signal);
    },
    final(json) {
      const error = inBandError(obj(json));
      if (error) throw error;
      return embeddingVector(first(obj(json).data).embedding);
    },
    finalBatch(json, expectedCount) {
      const body = obj(json);
      const error = inBandError(body);
      if (error) throw error;
      const rows = list(body.data);
      if (rows.length !== expectedCount) throw new RouterError('parse');
      const vectors = new Array<number[]>(expectedCount);
      for (const row of rows) {
        const { index, embedding } = obj(row);
        if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= expectedCount
          || vectors[index] !== undefined) throw new RouterError('parse');
        vectors[index] = embeddingVector(embedding);
      }
      return vectors;
    },
  },
  rerank: {
    build(query, documents, spec, signal, options) {
      const instruction = options?.caps?.disabled?.includes('instruction') ? undefined : options?.instruction?.trim() || undefined;
      const topN = Math.min(Math.max(1, options?.topN ?? documents.length), documents.length);
      return post(endpoint(spec, openaiBase, '/rerank'), {
        model: spec.model, query, documents, top_n: topN, return_documents: false,
        ...(instruction === undefined ? {} : { instruction }),
      }, openaiHeaders(spec), signal);
    },
    final(json, expectedCount) {
      const body = obj(json);
      const error = inBandError(body);
      if (error) throw error;
      const rows = body.results;
      if (!Array.isArray(rows)) throw new RouterError('parse');
      if (expectedCount === 0) return [];
      if (rows.length === 0 || rows.length > expectedCount) throw new RouterError('parse');
      const seen = new Set<number>();
      const hits: RerankHit[] = [];
      for (const raw of rows) {
        const { index, relevance_score: score } = obj(raw);
        if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= expectedCount || seen.has(index)
          || typeof score !== 'number' || !Number.isFinite(score)) throw new RouterError('parse');
        seen.add(index);
        hits.push({ index, relevanceScore: score });
      }
      return hits.sort((a, b) => b.relevanceScore - a.relevanceScore || a.index - b.index);
    },
  },
};
