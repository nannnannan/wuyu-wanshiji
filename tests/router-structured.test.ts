import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { HealthResponseSchema } from '../packages/shared/src/index.ts';
import { CapsStore, createModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { ModelCall, ModelFetch, StreamEvent } from '../apps/server/src/infra/router/index.ts';
import { repairJson } from '../apps/server/src/infra/router/structured.ts';
import { tempDirectory } from './helpers.ts';
import { openaiJson, openaiText, targets, textCall } from './router-fixtures.ts';

const primary = { ...targets.openai_compat, apiKey: 'TEST_ONLY_NOT_A_REAL_CREDENTIAL' };
const backup = { ...primary, channel: 'alternate', baseUrl: 'https://next.fixture.invalid/v1', model: 'local-backup' };
const verdict = {
  ...textCall, stream: false, profile: 'tiandao_judge',
  output: { type: 'json', name: 'verdict', schema: HealthResponseSchema.pick({ ok: true, node: true }) },
} satisfies ModelCall;
const requestBody = (init: RequestInit) => JSON.parse(String(init.body));
const classifyMode = (body: any) => body.response_format ? 'schema' : body.tools ? 'tools' : 'prompt';
const latest = (body: any): string => body.messages.at(-1).content;
const forcedTool = (input: unknown, name = 'verdict', count = 1) => Response.json({
  choices: [{ message: { content: null, tool_calls: Array.from({ length: count }, () => ({
    type: 'function', function: { name, arguments: JSON.stringify(input) },
  })) }, finish_reason: 'tool_calls' }],
});
const badParameter = (parameter: string) => Response.json({
  error: { type: 'invalid_request_error', code: 'unsupported_parameter', param: parameter, message: 'Unsupported parameter: ' + parameter },
}, { status: 400 });

describe('400 parameter learning', () => {
  it.each(['temperature', 'max_completion_tokens'])('saves %s across restarts and strips it only for that channel/model', async (unsupported) => {
    const temp = tempDirectory();
    try {
      const file = join(temp.path, 'overrides.json');
      const store = new CapsStore({ overrideFile: file });
      const fetch = vi.fn<ModelFetch>(async () => openaiText('确定性答复')).mockImplementationOnce(async () => badParameter(unsupported));
      const call = { ...textCall, sampling: { temperature: 0.4 } };
      const router = createModelRouter({ caps: store, fetch });
      expect((await router.call(call, { chain: [primary] })).text).toBe('确定性答复');
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(requestBody(fetch.mock.calls[0]![1])).toHaveProperty(unsupported);
      const retried = requestBody(fetch.mock.calls[1]![1]);
      expect(retried).not.toHaveProperty(unsupported);
      if (unsupported === 'max_completion_tokens') expect(retried.max_tokens).toBe(call.maxOutputTokens);
      const stored = readFileSync(file, 'utf8');
      expect(stored).not.toContain(primary.apiKey);
      expect(JSON.parse(stored)).toMatchObject({ schemaVersion: 1, entries: [
        { channel: primary.channel, kind: primary.kind, model: primary.model, disabled: [unsupported] },
      ] });

      const restarted = createModelRouter({ caps: new CapsStore({ overrideFile: file }), fetch });
      await restarted.call(call, { chain: [primary] });
      await restarted.call(call, { chain: [{ ...primary, channel: 'same-model-different-channel' }] });
      expect(requestBody(fetch.mock.calls[2]![1])).not.toHaveProperty(unsupported);
      expect(requestBody(fetch.mock.calls[3]![1])).toHaveProperty(unsupported);
    } finally { temp.cleanup(); }
  });

  it('learns camelCase nested wire fields from a Gemini field violation', async () => {
    const store = new CapsStore({ overrideFile: false });
    const spec = targets.gemini;
    const fetch = vi.fn<ModelFetch>()
      .mockResolvedValueOnce(Response.json({
        error: {
          status: 'INVALID_ARGUMENT', message: 'Invalid request',
          details: [{ fieldViolations: [{ field: 'generationConfig.topK', description: 'Field not supported.' }] }],
        },
      }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ candidates: [{ content: { parts: [{ text: '接通' }] }, finishReason: 'STOP' }] }));
    const router = createModelRouter({ caps: store, fetch });
    await router.call({ ...textCall, stream: false, sampling: { topK: 12, topP: 0.8 } }, { chain: [spec] });
    expect(requestBody(fetch.mock.calls[0]![1]).generationConfig).toMatchObject({ topK: 12, topP: 0.8 });
    expect(requestBody(fetch.mock.calls[1]![1]).generationConfig).not.toHaveProperty('topK');
    expect(store.resolve(spec).topK).toBe(false);
  });

  it('recognizes a gateway restriction on mid-context system placement without dropping the injection', async () => {
    const temp = tempDirectory();
    try {
      const rulesFile = join(temp.path, 'rules.json');
      writeFileSync(rulesFile, JSON.stringify({ schemaVersion: 1, rules: [
        { provider: 'openai_compat', modelPattern: '^gpt-', midSystem: true },
      ] }));
      const store = new CapsStore({ rulesFile, overrideFile: false });
      const fetch = vi.fn<ModelFetch>()
        .mockResolvedValueOnce(Response.json({ error: 'System message must be the first message.' }, { status: 400 }))
        .mockResolvedValueOnce(openaiText('保留注入提示'));
      const call: ModelCall = { ...textCall, messages: [
        ...textCall.messages,
        { kind: 'injection', depth: 0, label: 'tail', text: '你在旧渡' },
      ] };
      expect((await createModelRouter({ caps: store, fetch }).call(call, { chain: [primary] })).text).toBe('保留注入提示');
      expect(requestBody(fetch.mock.calls[0]![1]).messages.at(-1)).toEqual({ role: 'system', content: '你在旧渡' });
      expect(requestBody(fetch.mock.calls[1]![1]).messages).toEqual([{ role: 'user', content: '夜里去渡口。\n\n【天道】你在旧渡【/天道】' }]);
      expect(store.resolve(primary).midSystem).toBe(false);
    } finally { temp.cleanup(); }
  });

  it('does not disable bounded sampling or required Claude max_tokens on unrelated bad values', async () => {
    const store = new CapsStore({ overrideFile: false });
    const fetch = vi.fn<ModelFetch>(async () => Response.json({ error: { param: 'temperature', message: 'Temperature out of range.' } }, { status: 400 }));
    await expect(createModelRouter({ caps: store, fetch }).call({ ...textCall, sampling: { temperature: 3 } }, { chain: [primary] }))
      .rejects.toMatchObject({ kind: 'param' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(store.resolve(primary).temperature).toBe(true);
    const claudeFetch = vi.fn<ModelFetch>(async () => badParameter('max_tokens'));
    await expect(createModelRouter({ caps: store, fetch: claudeFetch }).call(textCall, { chain: [targets.anthropic] }))
      .rejects.toMatchObject({ kind: 'param' });
    expect(claudeFetch).toHaveBeenCalledTimes(1);
    expect(store.resolve(targets.anthropic).disabled).toBeUndefined();
  });

  it('learns only a sent option and allows only one parameter retry for a target', async () => {
    const store = new CapsStore({ overrideFile: false });
    const fetch = vi.fn<ModelFetch>()
      .mockResolvedValueOnce(badParameter('top_k'))
      .mockResolvedValueOnce(badParameter('temperature'))
      .mockResolvedValueOnce(badParameter('max_completion_tokens'));
    const router = createModelRouter({ caps: store, fetch });
    const call = { ...textCall, sampling: { temperature: 0.4 } };
    await expect(router.call(call, { chain: [primary] })).rejects.toMatchObject({ kind: 'param' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(store.resolve(primary).disabled).toBeUndefined();
    await expect(router.call(call, { chain: [primary] })).rejects.toMatchObject({ kind: 'param' });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(store.resolve(primary).disabled).toEqual(['max_completion_tokens', 'temperature']);
  });

  it('applies model patterns from general to specific and refuses malformed tables without exposing their contents', () => {
    const temp = tempDirectory();
    try {
      const rulesFile = join(temp.path, 'rules.json');
      writeFileSync(rulesFile, JSON.stringify({ schemaVersion: 1, rules: [
        { provider: 'openai_compat', modelPattern: '.*', temperature: true, maxOutputField: 'max_tokens' },
        { provider: 'openai_compat', modelPattern: '^solo$', temperature: false, midSystem: true },
      ] }));
      const store = new CapsStore({ rulesFile, overrideFile: false });
      expect(store.resolve({ ...primary, model: 'SOLO' })).toMatchObject({ temperature: false, midSystem: true, maxOutputField: 'max_tokens' });
      expect(store.resolve(primary)).toMatchObject({ temperature: true, midSystem: false });
      writeFileSync(rulesFile, '{"schemaVersion":1,"rules":[{"provider":"openai_compat","modelPattern":"[PRIVATE"}]}');
      expect(() => new CapsStore({ rulesFile, overrideFile: false })).toThrow(/^Model rejected request parameters$/u);
    } finally { temp.cleanup(); }
  });
});

describe('structured response ladder', () => {
  it('starts with native Schema and publishes only validated results', async () => {
    const events: StreamEvent[] = [];
    const fetch = vi.fn<ModelFetch>(async () => openaiJson('{"ok":true,"node":"东苍"}'));
    const router = createModelRouter({ caps: new CapsStore({ overrideFile: false }), fetch });
    const result = await router.call(verdict, { chain: [primary], onEvent: (event) => { events.push(event); } });
    expect(result.json).toEqual({ ok: true, node: '东苍' });
    expect(result.structuredMode).toBe('schema');
    expect(result.degradation).toBeUndefined();
    expect(classifyMode(requestBody(fetch.mock.calls[0]![1]))).toBe('schema');
    expect(events.map(({ type }) => type)).toEqual(['usage', 'stop']);
  });

  it('learns an unsupported Schema mode and drops immediately to the forced tool lane', async () => {
    const fetch = vi.fn<ModelFetch>()
      .mockResolvedValueOnce(badParameter('response_format'))
      .mockResolvedValueOnce(forcedTool({ ok: true, node: '西荒' }))
      .mockResolvedValueOnce(forcedTool({ ok: true, node: '南蛮' }));
    const store = new CapsStore({ overrideFile: false });
    const router = createModelRouter({ caps: store, fetch });
    expect(await router.call(verdict, { chain: [primary] })).toMatchObject({ structuredMode: 'tools', json: { ok: true, node: '西荒' } });
    expect(await router.call(verdict, { chain: [primary] })).toMatchObject({ structuredMode: 'tools', json: { ok: true, node: '南蛮' } });
    expect(fetch.mock.calls.map(([, init]) => classifyMode(requestBody(init)))).toEqual(['schema', 'tools', 'tools']);
    expect(store.resolve(primary)).toMatchObject({ jsonMode: 'tools', disabled: ['response_format'] });
  });

  it('falls through invalid native data and multiple tool calls before repairing fenced JSON, trailing commas, and a raw newline', async () => {
    const invalidSchema = vi.fn<ModelFetch>()
      .mockResolvedValueOnce(openaiJson('{"ok":"true","node":"北海"}'))
      .mockResolvedValueOnce(forcedTool({ ok: true, node: '不采用多工具结果' }, 'verdict', 2))
      .mockResolvedValueOnce(openaiJson('\x60\x60\x60json\n{"ok": true, "node":"北海,\n灯下,}",}\n\x60\x60\x60'));
    const router = createModelRouter({ caps: new CapsStore({ overrideFile: false }), fetch: invalidSchema });
    const result = await router.call(verdict, { chain: [primary] });
    expect(result.structuredMode).toBe('prompt');
    expect(result.json).toEqual({ ok: true, node: '北海,\n灯下,}' });
    const sent = invalidSchema.mock.calls.map(([, init]) => requestBody(init));
    expect(sent.map(classifyMode)).toEqual(['schema', 'tools', 'prompt']);
    expect(latest(sent[2])).toContain('【天道】只返回一个可解析的 JSON 值');
    expect(repairJson('{"ok":true,"node":"字符串里的逗号,}", "list":[1,2,],}'))
      .toBe('{"ok":true,"node":"字符串里的逗号,}", "list":[1,2]}');
  });

  it('sends only a sanitized Zod summary once, never the previous model output', async () => {
    const fetch = vi.fn<ModelFetch>()
      .mockResolvedValueOnce(openaiJson('{"ok":"DO_NOT_FEED_RAW_PREVIOUS_OUTPUT","node":7}'))
      .mockResolvedValueOnce(openaiJson('{"ok":false,"node":"旧渡"}'));
    const router = createModelRouter({ caps: new CapsStore({ overrideFile: false }), fetch });
    const result = await router.call(verdict, { chain: [backup] });
    expect(result.json).toEqual({ ok: false, node: '旧渡' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(latest(requestBody(fetch.mock.calls[0]![1]))).not.toContain('上一次');
    const corrected = latest(requestBody(fetch.mock.calls[1]![1]));
    expect(corrected).toMatch(/Zod 校验失败.*ok invalid_type.*node invalid_type/u);
    expect(corrected).not.toContain('DO_NOT_FEED_RAW_PREVIOUS_OUTPUT');
  });

  it('does not blacklist a supported protocol over an invalid individual JSON schema', async () => {
    const fetch = vi.fn<ModelFetch>()
      .mockResolvedValueOnce(Response.json({
        error: { message: "Invalid schema for response_format: unsupported schema keyword 'oneOf'", param: 'response_format' },
      }, { status: 400 }))
      .mockResolvedValueOnce(forcedTool({ ok: true, node: '旧渡' }));
    const store = new CapsStore({ overrideFile: false });
    const router = createModelRouter({ caps: store, fetch });
    expect((await router.call(verdict, { chain: [primary] })).structuredMode).toBe('tools');
    expect(store.resolve(primary)).toMatchObject({ jsonMode: 'schema' });
    expect(store.resolve(primary).disabled).toBeUndefined();
  });

  it('uses all four attempts then switches to the fallback model', async () => {
    const fetch = vi.fn<ModelFetch>(async (url) => url.startsWith(backup.baseUrl)
      ? openaiJson('{"ok":true,"node":"备用"}') : openaiJson('无效输出'));
    const router = createModelRouter({ caps: new CapsStore({ overrideFile: false }), fetch });
    const result = await router.call(verdict, { chain: [primary, backup] });
    expect(result).toMatchObject({ target: { channel: backup.channel }, structuredMode: 'prompt', json: { ok: true, node: '备用' } });
    const sent = fetch.mock.calls.map(([, init]) => requestBody(init));
    expect(sent.map(classifyMode)).toEqual(['schema', 'tools', 'prompt', 'prompt', 'prompt']);
    expect(latest(sent[3])).toContain('上一次输出未通过校验');
    expect(latest(sent[4])).not.toContain('上一次输出未通过校验');
  });

  it('uses a conservative no-write and gentle-reply signal if no judge output passes', async () => {
    const fetch = vi.fn<ModelFetch>(async () => openaiJson('{"ok":true,"node":"看似合格但被截断"}', 'length'));
    const router = createModelRouter({ caps: new CapsStore({ overrideFile: false }), fetch });
    const result = await router.call(verdict, { chain: [primary, backup] });
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(result).not.toHaveProperty('json');
    expect(result).toMatchObject({ text: '', degradation: { kind: 'conservative', applyStateChanges: false, replyStyle: 'gentle', reason: 'parse' } });
  });
});
