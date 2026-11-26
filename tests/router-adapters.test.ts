import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { HealthResponseSchema } from '../packages/shared/src/index.ts';
import { anthropic } from '../apps/server/src/infra/router/adapters/anthropic.ts';
import { gemini } from '../apps/server/src/infra/router/adapters/gemini.ts';
import { openaiCompat } from '../apps/server/src/infra/router/adapters/openai-compat.ts';
import { parseSse } from '../apps/server/src/infra/router/adapters/sse.ts';
import { CapsStore, createCassetteFetch } from '../apps/server/src/infra/router/index.ts';
import type { ModelCall, ProviderAdapter } from '../apps/server/src/infra/router/index.ts';
import {
  chunksFrom, collect, expectedUsage, openaiStop, probeCall, probeFixtureDir, probeSse, sseData, sseEvent,
  sseHeaders, sseResponse, streamOf, targets, textCall, textPieces,
} from './router-fixtures.ts';

const providers = [openaiCompat, gemini, anthropic];
const caps = new CapsStore({ overrideFile: false });
const genre = {
  ...textCall, sampling: { temperature: 0.4, topP: 0.85, topK: 12 }, thinking: 'low',
  messages: [
    { kind: 'system', zone: 'Z1', text: '总纲', cacheBreakpoint: true },
    { kind: 'system', zone: 'Z2', text: '小院', cacheBreakpoint: true },
    { kind: 'system', zone: 'Z3a', text: '前尘' },
    { kind: 'turn', role: 'assistant', text: '一灯' },
    { kind: 'turn', role: 'assistant', text: '二灯', cacheBreakpoint: true },
    { kind: 'injection', depth: 1, label: 'state', text: '时辰未变' },
    { kind: 'turn', role: 'user', text: '见礼' },
    { kind: 'turn', role: 'user', text: '等潮' },
    { kind: 'injection', depth: 0, label: 'tail', text: '回应晚风' },
  ],
} satisfies ModelCall;
const jsonCall = { ...genre, output: { type: 'json', name: 'verdict', schema: HealthResponseSchema.pick({ ok: true }) } } satisfies ModelCall;
const bodyOf = (request: ReturnType<ProviderAdapter['build']>) => JSON.parse(String(request.init.body));

describe('provider request contracts', () => {
  it('joins OpenAI system and same-role turns, keeps injections labeled, and sends strict schema and usage options', () => {
    const spec = { ...targets.openai_compat, apiKey: 'OPENAI_FIXTURE_KEY' };
    const request = openaiCompat.build(jsonCall, spec, caps.resolve(spec));
    const body = bodyOf(request);
    expect(request.url).toBe(spec.baseUrl + '/chat/completions');
    expect(new Headers(request.init.headers).get('authorization')).toBe('Bearer OPENAI_FIXTURE_KEY');
    expect(request.init.redirect).toBe('error');
    expect(body.messages).toEqual([
      { role: 'system', content: '总纲\n\n小院\n\n前尘' },
      { role: 'assistant', content: '一灯\n\n二灯' },
      { role: 'user', content: '【天道】时辰未变【/天道】\n\n见礼\n\n等潮\n\n【天道】回应晚风【/天道】' },
    ]);
    expect(body).toMatchObject({ temperature: 0.4, top_p: 0.85, max_completion_tokens: 64,
      stream_options: { include_usage: true },
      response_format: { type: 'json_schema', json_schema: {
        name: 'verdict', strict: true, schema: { type: 'object', required: ['ok'], additionalProperties: false },
      } },
    });
    expect(body).not.toHaveProperty('top_k');
    expect(body).not.toHaveProperty('reasoning_effort');
  });

  it('allows OpenAI mid-system only on capable channels and chooses reasoning/legacy token parameters by model', () => {
    const reasoning = { ...targets.openai_compat, model: 'o3-mini' };
    const body = bodyOf(openaiCompat.build(genre, reasoning, { ...caps.resolve(reasoning), midSystem: true }));
    expect(body.messages.map(({ role }: { role: string }) => role)).toEqual(['system', 'assistant', 'system', 'user', 'system']);
    expect(body.messages[2].content).toBe('时辰未变');
    expect(body.reasoning_effort).toBe('low');
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('top_p');
    const legacy = { ...reasoning, model: 'gpt-3.5-turbo' };
    const old = bodyOf(openaiCompat.build({ ...genre, stream: false }, legacy, caps.resolve(legacy)));
    expect(old.max_tokens).toBe(64);
    expect(old).not.toHaveProperty('max_completion_tokens');
    expect(old).not.toHaveProperty('stream_options');
  });

  it('maps Gemini roles/parts, inserts the missing first user, and keeps schema and sampling in generationConfig', () => {
    const spec = { ...targets.gemini, model: 'models/gemini-2.5-flash', apiKey: 'GEMINI_FIXTURE_KEY' };
    const request = gemini.build(jsonCall, spec, caps.resolve(spec));
    expect(request.url).toBe(spec.baseUrl + '/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
    expect(request.url).not.toContain(spec.apiKey);
    expect(new Headers(request.init.headers).get('x-goog-api-key')).toBe(spec.apiKey);
    const body = bodyOf(request);
    expect(body.systemInstruction).toEqual({ parts: [{ text: '总纲' }, { text: '小院' }, { text: '前尘' }] });
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: '（会话开始）' }] },
      { role: 'model', parts: [{ text: '一灯' }, { text: '二灯' }] },
      { role: 'user', parts: [{ text: '【天道】时辰未变【/天道】' }, { text: '见礼' }, { text: '等潮' }, { text: '【天道】回应晚风【/天道】' }] },
    ]);
    expect(body.generationConfig).toEqual({
      maxOutputTokens: 64, temperature: 0.4, topP: 0.85, topK: 12, thinkingConfig: { thinkingBudget: 128 },
      responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' } }, required: ['ok'] },
    });
    const conservative = caps.resolve({ ...spec, model: 'unknown' });
    expect(bodyOf(gemini.build(genre, spec, conservative)).generationConfig).toEqual({ maxOutputTokens: 64 });
  });

  it('merges Claude subminimum prefix markers, preserves stable history block positions, and caps markers at four', () => {
    const messages: ModelCall['messages'] = [
      { kind: 'system', zone: 'Z1', text: '一'.repeat(6), cacheBreakpoint: true },
      { kind: 'system', zone: 'Z2', text: '二'.repeat(7), cacheBreakpoint: true },
      { kind: 'system', zone: 'Z3a', text: '三' },
      { kind: 'turn', role: 'assistant', text: '旧一', cacheBreakpoint: true },
      { kind: 'turn', role: 'assistant', text: '旧二', cacheBreakpoint: true },
      { kind: 'turn', role: 'user', text: '旧三', cacheBreakpoint: true },
      { kind: 'turn', role: 'assistant', text: '旧四', cacheBreakpoint: true },
      { kind: 'injection', depth: 1, label: 'lore', text: '变化信息' },
      { kind: 'turn', role: 'user', text: '现在' },
    ];
    const spec = { ...targets.anthropic, apiKey: 'CLAUDE_FIXTURE_KEY' };
    const request = anthropic.build({ ...jsonCall, messages, thinking: 'off' }, spec, { ...caps.resolve(spec), minCacheTokens: 10 });
    const body = bodyOf(request);
    expect(request.url).toBe(spec.baseUrl + '/messages');
    expect(new Headers(request.init.headers).get('x-api-key')).toBe(spec.apiKey);
    expect(new Headers(request.init.headers).get('anthropic-version')).toBe('2023-06-01');
    const cache_control = { type: 'ephemeral' };
    expect(body.system).toEqual([
      { type: 'text', text: '一'.repeat(6) }, { type: 'text', text: '二'.repeat(7), cache_control }, { type: 'text', text: '三' },
    ]);
    expect(body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '（会话开始）' }] },
      { role: 'assistant', content: [{ type: 'text', text: '旧一', cache_control }, { type: 'text', text: '旧二', cache_control }] },
      { role: 'user', content: [{ type: 'text', text: '旧三', cache_control }] },
      { role: 'assistant', content: [{ type: 'text', text: '旧四' }] },
      { role: 'user', content: [{ type: 'text', text: '【天道】变化信息【/天道】' }, { type: 'text', text: '现在' }] },
    ]);
    expect(body).toMatchObject({ max_tokens: 64, tools: [{ name: 'verdict', input_schema: { properties: { ok: { type: 'boolean' } } } }],
      tool_choice: { type: 'tool', name: 'verdict', disable_parallel_tool_use: true } });
  });

  it.each(['claude-sonnet-4-5', 'claude-sonnet-4-6', 'claude-haiku-4-5'])('uses only one temperature/top_p for %s', (model) => {
    const spec = { ...targets.anthropic, model };
    const both = bodyOf(anthropic.build({ ...genre, thinking: 'off' }, spec, caps.resolve(spec)));
    expect(both.temperature).toBe(0.4);
    expect(both).not.toHaveProperty('top_p');
    const onlyTopP = bodyOf(anthropic.build({ ...genre, sampling: { topP: 0.6 }, thinking: 'off' }, spec, caps.resolve(spec)));
    expect(onlyTopP.top_p).toBe(0.6);
    expect(onlyTopP).not.toHaveProperty('temperature');
  });

  it.each(['claude-opus-4-7', 'claude-opus-4.8', 'claude-opus-5'])('never sends deprecated sampling for %s', (model) => {
    const spec = { ...targets.anthropic, model };
    const rules = { ...caps.resolve(spec), temperature: true, topP: true, topK: true };
    const body = bodyOf(anthropic.build({ ...genre, thinking: 'off' }, spec, rules));
    for (const field of ['temperature', 'top_p', 'top_k', 'thinking', 'output_config']) expect(body).not.toHaveProperty(field);
    const thought = bodyOf(anthropic.build(genre, spec, caps.resolve(spec)));
    expect(thought).toMatchObject({ max_tokens: 64, thinking: { type: 'adaptive' }, output_config: { effort: 'low' } });
  });
});

describe('SSE contracts and chunk-boundary properties', () => {
  it.each(providers)('$kind replays the exact SSE bytes and matches every event after random byte cuts', async (adapter) => {
    const target = targets[adapter.kind];
    const request = adapter.build(probeCall, target, caps.resolve(target));
    const upstream = vi.fn(async () => { throw new Error('network must not be used'); });
    const fetch = createCassetteFetch({ dir: probeFixtureDir, mode: 'replay', fetch: upstream });
    const stored = await fetch(request.url, request.init);
    const bytes = new Uint8Array(await stored.arrayBuffer());
    expect(Buffer.from(bytes)).toEqual(Buffer.from(probeSse[adapter.kind]));
    const expected = [
      ...textPieces.map((delta) => ({ type: 'text', delta })),
      { type: 'usage', usage: expectedUsage[adapter.kind] },
      { type: 'stop', reason: 'end' },
    ];
    expect(await collect(adapter.stream(await fetch(request.url, request.init)))).toEqual(expected);
    const verify = async (sizes: number[]) => {
      const response = new Response(streamOf(chunksFrom(bytes, sizes)), { headers: sseHeaders });
      expect(await collect(adapter.stream(response))).toEqual(expected);
    };
    await verify([1]);
    await fc.assert(fc.asyncProperty(fc.array(fc.integer({ min: 1, max: 200 }), { minLength: 1, maxLength: 80 }), verify),
      { seed: 20261127, numRuns: 200 });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('handles CR and split CRLF, event reset, comments, leading-space semantics and the DONE marker', async () => {
    const source = '\uFEFF:注释\r\nevent: reply\r\ndata:  甲🌿\r\ndata:乙\r\r'
      + 'event: unused\n\n:data: ignored\ndata:丙\n\n'
      + 'data\n\nid: 2\r\ndata: [DONE]\r\n\r\ndata: 不该读取\n\n';
    const response = sseResponse(source, [1]);
    expect(await collect(parseSse(response.body!))).toEqual([
      { event: 'reply', data: ' 甲🌿\n乙' }, { event: 'message', data: '丙' },
      { event: 'message', data: '' }, { event: 'message', data: '[DONE]' },
    ]);
  });

  it('rejects malformed UTF-8 and incomplete protocol streams instead of silently claiming a completed response', async () => {
    const broken = streamOf([new Uint8Array([0xe4, 0xb8])]);
    await expect(collect(parseSse(broken))).rejects.toMatchObject({ kind: 'parse' });
    await expect(collect(openaiCompat.stream(sseResponse(sseData({ choices: [{ delta: { content: '前半句' } }] })))))
      .rejects.toMatchObject({ kind: 'parse' });
    await expect(collect(anthropic.stream(sseResponse(sseEvent('message_delta', { delta: { stop_reason: 'end_turn' } })))))
      .rejects.toMatchObject({ kind: 'parse' });
  });

  it('maps all refusal signals for both SSE and ordinary JSON responses', async () => {
    expect(openaiCompat.final({ choices: [{ finish_reason: 'content_filter', message: {} }] }).stopReason).toBe('safety');
    expect(openaiCompat.final({ choices: [{ finish_reason: 'stop', message: { refusal: 'No' } }] }).stopReason).toBe('refusal');
    expect(await collect(openaiCompat.stream(sseResponse(openaiStop('content_filter')))))
      .toEqual([{ type: 'stop', reason: 'safety' }]);
    for (const payload of [{ promptFeedback: { blockReason: 'SAFETY' } }, { candidates: [{ finishReason: 'SAFETY' }] }]) {
      expect(gemini.final(payload).stopReason).toBe('safety');
      expect(await collect(gemini.stream(sseResponse(sseData(payload))))).toEqual([{ type: 'stop', reason: 'safety' }]);
    }
    expect(anthropic.final({ stop_reason: 'refusal', content: [] }).stopReason).toBe('refusal');
    const refusal = sseEvent('message_delta', { delta: { stop_reason: 'refusal' } }) + sseEvent('message_stop');
    expect(await collect(anthropic.stream(sseResponse(refusal)))).toEqual([{ type: 'stop', reason: 'refusal' }]);
  });

  it('collects a single forced tool payload for all three streaming providers', async () => {
    const result = { ok: true };
    const oai = sseData({ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'verdict', arguments: '{"ok":' } }] } }] })
      + sseData({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'true}' } }] } }] })
      + openaiStop('tool_calls');
    const goog = sseData({ candidates: [{ content: { parts: [{ functionCall: { name: 'verdict', args: result } }] }, finishReason: 'STOP' }] });
    const claude = sseEvent('content_block_start', { index: 1, content_block: { type: 'tool_use', name: 'verdict', input: {} } })
      + sseEvent('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"ok":' } })
      + sseEvent('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: 'true}' } })
      + sseEvent('message_delta', { delta: { stop_reason: 'tool_use' } }) + sseEvent('message_stop');
    for (const [adapter, source] of [[openaiCompat, oai], [gemini, goog], [anthropic, claude]] as const) {
      const events = await collect(adapter.stream(sseResponse(source, [4, 1, 27])));
      const tool = events.find((event) => event.type === 'tool')?.tool;
      expect(tool?.name).toBe('verdict');
      expect(typeof tool?.input === 'string' ? JSON.parse(tool.input) : tool?.input).toEqual(result);
      expect(events.at(-1)).toEqual({ type: 'stop', reason: 'end' });
    }
  });
});
