import { wireStructure, withStructurePrompt } from '../structured.ts';
import { RouterError } from '../types.ts';
import type { FinalResult, ModelSpec, ProviderAdapter, ProviderEvent, StopReason, ToolOutput, Usage } from '../types.ts';
import { classifyHttp, count, endpoint, frames, inBandError, isObject, list, obj, post, str } from './common.ts';
import type { Obj } from './common.ts';
import { openaiBase, openaiHeaders, openaiMessages, strictSchema } from './openai-compat.ts';

function responsesUrl(spec: ModelSpec): string {
  const base = endpoint(spec, openaiBase, '');
  const path = new URL(base).pathname;
  if (/\/(?:chat\/completions|embeddings|rerank|messages)$/iu.test(path) || /[?#]/u.test(base)) throw new RouterError('param');
  return path.endsWith('/responses') ? base : base + '/responses';
}

export const openaiResponses: ProviderAdapter<'openai_responses'> = {
  kind: 'openai_responses',
  build(call, spec, caps, structure) {
    const wire = wireStructure(call, 'openai_responses', caps, structure);
    const input = openaiMessages(withStructurePrompt(call.messages, wire), caps.midSystem);
    const body: Obj = { model: spec.model, input, stream: call.stream, store: false };
    if (call.maxOutputTokens !== undefined && !caps.disabled?.includes('max_output_tokens')) {
      body.max_output_tokens = call.maxOutputTokens;
    }
    if (caps.temperature && call.sampling?.temperature !== undefined) body.temperature = call.sampling.temperature;
    if (caps.topP && call.sampling?.topP !== undefined && !(caps.exclusiveTempTopP && body.temperature !== undefined)) {
      body.top_p = call.sampling.topP;
    }
    if (caps.thinkingStyle === 'reasoning_effort' && call.thinking && call.thinking !== 'off') {
      body.reasoning = { effort: call.thinking };
    }
    if (wire?.mode === 'schema') {
      body.text = { format: { type: 'json_schema', name: wire.name, schema: strictSchema(wire.schema), strict: true } };
    } else if (wire?.mode === 'tools') {
      // This fallback must still accept optional properties rejected by strict schemas.
      body.tools = [{ type: 'function', name: wire.name, parameters: wire.schema, strict: false }];
      body.tool_choice = { type: 'function', name: wire.name };
      if (!caps.disabled?.includes('parallel_tool_calls')) body.parallel_tool_calls = false;
    }
    return post(responsesUrl(spec), body, openaiHeaders(spec), call.signal);
  },
  stream, final, classify: classifyHttp,
};

function usage(data: Obj): Usage {
  // Both cached input and reasoning output are already included in the totals.
  return {
    inputTokens: count(data.input_tokens), outputTokens: count(data.output_tokens),
    cacheReadTokens: count(obj(data.input_tokens_details).cached_tokens), cacheWriteTokens: 0,
  };
}

function finish(body: Obj, event?: string): StopReason {
  const status = body.status;
  if (event === 'response.cancelled' || event === 'response.canceled' || status === 'cancelled' || status === 'canceled') return 'aborted';
  const failure = inBandError(body);
  if (failure) throw failure;
  if (event === 'response.failed' || status === 'failed') throw new RouterError('parse');
  const reason = obj(body.incomplete_details).reason;
  if (event === 'response.incomplete' || status === 'incomplete' || reason) {
    if (reason === 'content_filter' || reason === 'safety') return 'safety';
    if (reason === 'refusal') return 'refusal';
    if (reason === 'max_output_tokens' || reason === 'max_tokens' || !reason) return 'length';
    throw new RouterError('parse');
  }
  if (status !== undefined && status !== 'completed') throw new RouterError('parse');
  return 'end';
}

const isMessage = (item: Obj) => item.type === 'message' && (item.role === undefined || item.role === 'assistant');
const refused = (part: Obj) => part.type === 'refusal';
const visible = (part: Obj) => part.type === 'output_text' ? str(part.text) : '';

function readOutput(body: Obj, event?: string): FinalResult {
  let stopReason = finish(body, event);
  const tokens = usage(obj(body.usage));
  let text = '';
  const tools: ToolOutput[] = [];
  for (const item of list(body.output).map(obj)) {
    if (!isMessage(item) && item.type !== 'function_call') continue;
    if (stopReason === 'end' && item.status !== undefined && item.status !== 'completed') {
      if (item.status !== 'incomplete') throw new RouterError('parse');
      stopReason = 'length';
    }
    if (item.type === 'function_call') {
      tools.push({ name: str(item.name), input: item.arguments });
    } else {
      const parts = list(item.content).map(obj);
      if (parts.some(refused) && stopReason !== 'safety' && stopReason !== 'aborted') stopReason = 'refusal';
      text += parts.map(visible).join('');
    }
  }
  if (stopReason !== 'end' && stopReason !== 'length') return { text: '', stopReason, usage: tokens };
  // Some compatible gateways only send the SDK-style aggregate.
  if (!list(body.output).length) text = str(body.output_text);
  if (!event && !text && !tools.length && stopReason === 'end') throw new RouterError('parse');
  return { text, stopReason, usage: tokens, ...(stopReason === 'end' && tools.length ? { toolCalls: tools } : {}) };
}

function final(json: unknown): FinalResult {
  return readOutput(obj(json));
}

const terminal = new Set(['response.completed', 'response.incomplete', 'response.failed', 'response.cancelled', 'response.canceled', 'error']);

function terminalFrame({ event, data }: { event: string; data: string }): boolean {
  if (terminal.has(event)) return true;
  // A data-only proxy has no SSE event name. Mark the socket complete for cassette recording too.
  if (event !== 'message' || !/"type"\s*:\s*"(?:response\.(?:completed|failed|incomplete|cancelled|canceled)|error)"/u.test(data)) return false;
  try { return terminal.has(str(obj(JSON.parse(data)).type)); } catch { return false; }
}

/** Deltas, done events and the terminal response can all describe the same bytes. */
function suffix(previous: string, snapshot: string): string {
  if (!snapshot) return '';
  if (!snapshot.startsWith(previous)) throw new RouterError('parse');
  return snapshot.slice(previous.length);
}

async function* stream(response: Response, signal?: AbortSignal): AsyncGenerator<ProviderEvent> {
  const indices = new Map<string, number>();
  const texts = new Map<string, string>();
  const tools = new Map<number, { name: string; input: string }>();
  let emitted = '';
  let refusal = false;
  for await (const { event, json } of frames(response, signal, terminalFrame)) {
    if (!json) break; // [DONE] alone is not a Responses success signal.
    // Some relays put the content part's "type" at the top level. Never let it
    // override a named refusal (or turn a reasoning event into visible output).
    const dataType = str(json.type);
    const type = event.startsWith('response.') ? event : dataType || event;
    if (dataType === 'refusal' || dataType.startsWith('response.refusal.') || type.startsWith('response.refusal.')) refusal = true;
    if (!refusal && event.startsWith('response.') && dataType.startsWith('response.') && dataType!==event) {
      throw new RouterError('parse');
    }
    if (terminal.has(type)) {
      const body = isObject(json.response) ? json.response : json;
      const result = readOutput(body, type);
      const reason = refusal && (result.stopReason === 'end' || result.stopReason === 'length') ? 'refusal' : result.stopReason;
      if (reason === 'end' || reason === 'length') {
        const rest = suffix(emitted, result.text);
        if (rest) yield { type: 'text', delta: rest };
        if (reason === 'end') {
          const calls = result.toolCalls ?? [...tools].sort(([a], [b]) => a - b).map(([, tool]) => tool);
          for (const tool of calls) yield { type: 'tool', tool };
        }
      }
      if (isObject(body.usage)) yield { type: 'usage', usage: result.usage };
      yield { type: 'stop', reason };
      return;
    }
    const item = obj(json.item);
    const part = obj(json.part);
    const itemEvent = type === 'response.output_item.added' || type === 'response.output_item.done';
    const partEvent = type === 'response.content_part.added' || type === 'response.content_part.done';
    if (type === 'response.refusal.delta' || type === 'response.refusal.done' || (partEvent && refused(part))
      || (itemEvent && isMessage(item) && list(item.content).map(obj).some(refused))) refusal = true;
    if (refusal) continue;

    if (type.startsWith('response.reasoning') || (itemEvent && item.type === 'reasoning')) {
      yield { type: 'reasoning' };
      continue;
    }
    const id = str(json.item_id) || str(item.id);
    const index = json.output_index === undefined ? indices.get(id) ?? (id ? indices.size : 0) : count(json.output_index);
    if (id) indices.set(id, index);
    if ((itemEvent && item.type === 'function_call') || type === 'response.function_call_arguments.delta'
      || type === 'response.function_call_arguments.done') {
      const tool = tools.get(index) ?? { name: '', input: '' };
      tool.name = str(item.name) || str(json.name) || tool.name;
      if (type === 'response.function_call_arguments.delta') {
        const fragment = str(json.delta);
        tool.input += fragment;
        if (fragment) yield { type: 'tool_delta' };
      } else {
        tool.input = str(item.arguments) || str(json.arguments) || tool.input;
      }
      tools.set(index, tool);
      continue;
    }

    // Only assistant output_text parts are public. Keep reasoning, annotations and tool data private.
    const key = index + ':' + count(json.content_index);
    let delta = '';
    if (type === 'response.output_text.delta') {
      delta = str(json.delta);
      texts.set(key, (texts.get(key) ?? '') + delta);
    } else if (type === 'response.output_text.done' || partEvent) {
      const full = partEvent ? visible(part) : str(json.text);
      delta = suffix(texts.get(key) ?? '', full);
      if (full) texts.set(key, full);
    } else if (itemEvent && isMessage(item)) {
      for (const [i, content] of list(item.content).entries()) {
        const full = visible(obj(content));
        const partKey = index + ':' + i;
        delta += suffix(texts.get(partKey) ?? '', full);
        if (full) texts.set(partKey, full);
      }
    }
    if (delta) {
      emitted += delta;
      yield { type: 'text', delta };
    }
  }
  throw new RouterError('parse');
}
