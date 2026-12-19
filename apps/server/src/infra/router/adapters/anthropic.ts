import { estimateTokens } from '../../index.ts';
import { wireStructure, withStructurePrompt } from '../structured.ts';
import { RouterError } from '../types.ts';
import type { FinalResult, ProviderAdapter, ProviderEvent, StopReason, ToolOutput, Usage } from '../types.ts';
import { classifyHttp, conversation, count, endpoint, frames, inBandError, isObject, list, obj, post, str } from './common.ts';
import type { Obj } from './common.ts';

const base = 'https://api.anthropic.com/v1';
const opusWithoutSampling = /^claude-opus-(?:4[.-](?:[7-9]|[1-9]\d+)|(?:[5-9]|[1-9]\d+)(?:[.-]\d+)?)(?:[.-]|$)/iu;

function usage(data: Obj): Usage {
  const cacheReadTokens = count(data.cache_read_input_tokens);
  const cacheWriteTokens = count(data.cache_creation_input_tokens);
  return { inputTokens: count(data.input_tokens) + cacheReadTokens + cacheWriteTokens,
    outputTokens: count(data.output_tokens), cacheReadTokens, cacheWriteTokens };
}

function stop(reason: unknown): StopReason {
  if (reason === 'refusal') return 'refusal';
  return reason === 'max_tokens' || reason === 'model_context_window_exceeded' ? 'length' : 'end';
}

function final(json: unknown): FinalResult {
  const body = obj(json);
  const failure = inBandError(body);
  if (failure) throw failure;
  if (!Array.isArray(body.content) && typeof body.stop_reason !== 'string') throw new RouterError('parse');
  const chunks = list(body.content).map(obj);
  const toolCalls = chunks.filter(({ type }) => type === 'tool_use').map((block) => ({ name: str(block.name), input: block.input }));
  return { text: chunks.filter(({ type }) => type === 'text').map((block) => str(block.text)).join(''),
    stopReason: stop(body.stop_reason), usage: usage(obj(body.usage)), ...(toolCalls.length ? { toolCalls } : {}) };
}

async function* stream(response: Response, signal?: AbortSignal): AsyncGenerator<ProviderEvent> {
  let reason: StopReason | undefined;
  let tokens: Obj | undefined;
  let seenEnd = false;
  const tools = new Map<number, { name: string; input: unknown; fragments: string }>();
  for await (const { event, json } of frames(response, signal, ({ event, data }) =>
    event === 'message_stop' || data.trim() === '[DONE]')) {
    if (!json) break;
    switch (json.type ?? event) {
      case 'message_start': {
        const data = obj(json.message).usage;
        if (isObject(data)) tokens = { ...tokens, ...data };
        break;
      }
      case 'content_block_start': {
        const block = obj(json.content_block);
        const text = str(block.text);
        if (block.type === 'text' && text) yield { type: 'text', delta: text };
        if (block.type === 'tool_use') tools.set(count(json.index), { name: str(block.name), input: block.input, fragments: '' });
        break;
      }
      case 'content_block_delta': {
        const delta = obj(json.delta);
        const text = str(delta.text);
        if (delta.type === 'text_delta' && text) yield { type: 'text', delta: text };
        if (delta.type === 'input_json_delta') {
          const tool = tools.get(count(json.index));
          const fragment = str(delta.partial_json);
          if (!tool) throw new RouterError('parse');
          tool.fragments += fragment;
          if (fragment) yield { type: 'tool_delta' };
        }
        break;
      }
      case 'message_delta': {
        const delta = obj(json.delta);
        if (typeof delta.stop_reason === 'string' && reason !== 'refusal') reason = stop(delta.stop_reason);
        if (isObject(json.usage)) tokens = { ...tokens, ...json.usage };
        break;
      }
      case 'message_stop': seenEnd = true; break;
    }
    if (seenEnd) break;
  }
  if (!seenEnd && reason !== 'refusal') throw new RouterError('parse');
  for (const [, tool] of [...tools.entries()].sort(([a], [b]) => a - b)) {
    yield { type: 'tool', tool: { name: tool.name, input: tool.fragments || tool.input } satisfies ToolOutput };
  }
  if (tokens) yield { type: 'usage', usage: usage(tokens) };
  yield { type: 'stop', reason: reason ?? 'end' };
}

export const anthropic: ProviderAdapter<'anthropic'> = {
  kind: 'anthropic',
  build(call, spec, caps, structure) {
    const wire = wireStructure(call, 'anthropic', caps, structure);
    const { system, turns } = conversation(withStructurePrompt(call.messages, wire), false, true);
    // A final assistant message would be interpreted as prefill, not history.
    if (turns.at(-1)?.role === 'assistant') turns.push({ role: 'user', blocks: [{ text: '（请继续）' }] });
    let prefix = 0;
    let markers = 0;
    function encode(block: { text: string; breakpoint?: true }) {
      prefix += estimateTokens(block.text);
      // Anthropic counts the entire prefix, not the size of each block in isolation.
      const cache = block.breakpoint && prefix >= caps.minCacheTokens && markers < 4 && !caps.disabled?.includes('cache_control');
      if (cache) markers++;
      return { type: 'text', text: block.text, ...(cache ? { cache_control: { type: 'ephemeral' } } : {}) };
    }
    const systemBlocks = system.map(encode);
    const body: Obj = {
      // Native /v1/messages requires max_tokens. Use a high fallback only on this wire protocol.
      model: spec.model, max_tokens: call.maxOutputTokens ?? 64_000, stream: call.stream,
      messages: turns.map(({ role, blocks }) => ({ role, content: blocks.map(encode) })),
      ...(systemBlocks.length ? { system: systemBlocks } : {}),
    };
    const adaptive = caps.thinkingStyle === 'adaptive' && call.thinking && call.thinking !== 'off' ? call.thinking : undefined;
    if (!opusWithoutSampling.test(spec.model) && !adaptive) {
      if (caps.temperature && call.sampling?.temperature !== undefined) body.temperature = call.sampling.temperature;
      if (caps.topP && call.sampling?.topP !== undefined && !(caps.exclusiveTempTopP && body.temperature !== undefined)) body.top_p = call.sampling.topP;
      if (caps.topK && call.sampling?.topK !== undefined) body.top_k = call.sampling.topK;
    }
    if (adaptive) {
      body.thinking = { type: 'adaptive' };
      body.output_config = { effort: adaptive };
    }
    if (wire?.mode === 'tools') {
      body.tools = [{ name: wire.name, description: 'Return the requested JSON result.', input_schema: wire.schema }];
      body.tool_choice = { type: 'tool', name: wire.name, disable_parallel_tool_use: true };
    }
    return post(endpoint(spec, base, '/messages'), body, { 'anthropic-version': '2023-06-01',
      ...(spec.apiKey ? { 'x-api-key': spec.apiKey } : {}) }, call.signal);
  },
  stream, final, classify: classifyHttp,
};
