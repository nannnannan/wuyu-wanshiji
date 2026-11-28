import { afterEach, describe, expect, it, vi } from 'vitest';
import { CapsStore, createModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { AttemptRecord, ModelFetch, RouterOptions, StreamEvent } from '../apps/server/src/infra/router/index.ts';
import { PriorityQueue } from '../apps/server/src/infra/router/queue.ts';
import {
  expectedUsage, openaiFrame, openaiJson, openaiStop, openaiText, probeSse, sseHeaders, sseResponse, targets, textCall,
} from './router-fixtures.ts';

const primary = targets.openai_compat;
const backup = { ...primary, channel: 'backup', baseUrl: 'https://secondary.fixture.invalid/api', model: 'backup-model' };
const encode = (text: string) => new TextEncoder().encode(text);
const body = (init: RequestInit) => JSON.parse(String(init.body));
const mockRouter = (fetch: ModelFetch, options: Omit<RouterOptions, 'fetch'> = {}) =>
  createModelRouter({ caps: new CapsStore({ overrideFile: false }), fetch, ...options });

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('profile routing and live delivery', () => {
  it('resolves credentials/server-side bindings lazily, emits normalized metadata, and calibrates input tokens', async () => {
    vi.stubEnv('WUYU_TEST_ROUTER_KEY', 'MOCK_ENV_KEY_NEVER_PUBLIC');
    const records: AttemptRecord[] = [];
    const fetch = vi.fn<ModelFetch>(async (url, init) => {
      expect(url).toBe(primary.baseUrl + '/chat/completions');
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer MOCK_ENV_KEY_NEVER_PUBLIC');
      expect(init.signal).toBeInstanceOf(AbortSignal);
      return sseResponse(probeSse.openai_compat);
    });
    const router = mockRouter(fetch, {
      channels: [
        { id: primary.channel, kind: primary.kind, baseUrl: primary.baseUrl, apiKeyRef: 'env:WUYU_TEST_ROUTER_KEY' },
        { id: backup.channel, kind: backup.kind, apiKeyRef: 'env:WUYU_TEST_MISSING_KEY' },
      ],
      bindings: { narrator: { channel: primary.channel, model: primary.model, fallback: [backup] } },
      onAttempt: (record) => { records.push(record); },
    });
    const before = router.estimateInputTokens(primary, textCall.messages[0]!.text);
    const result = await router.call(textCall);
    expect(result).toMatchObject({ text: '通道就绪，五域𠮷灯🐉。', usage: expectedUsage.openai_compat, stopReason: 'end' });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ usage: expectedUsage.openai_compat, status: 'ok', channel: primary.channel, ttftMs: expect.any(Number) });
    expect(JSON.stringify({ result, records })).not.toContain('MOCK_ENV_KEY_NEVER_PUBLIC');
    expect(router.estimateInputTokens(primary, textCall.messages[0]!.text)).toBeGreaterThan(before);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('switches away from a primary with an unavailable key reference without making an unauthorized request', async () => {
    vi.stubEnv('WUYU_TEST_MISSING_KEY', undefined);
    const fetch = vi.fn<ModelFetch>(async () => openaiText('备用已接通'));
    const router = mockRouter(fetch, {
      channels: [
        { id: primary.channel, kind: primary.kind, baseUrl: primary.baseUrl, apiKeyRef: 'env:WUYU_TEST_MISSING_KEY' },
        { id: backup.channel, kind: backup.kind, baseUrl: backup.baseUrl },
      ],
      bindings: { narrator: { channel: primary.channel, model: primary.model, fallback: [backup] } },
    });
    expect((await router.call(textCall)).text).toBe('备用已接通');
    expect(fetch).toHaveBeenCalledExactlyOnceWith(backup.baseUrl + '/chat/completions', expect.any(Object));
  });

  it('cancels a blocked read immediately, reports aborted, and preserves the already streamed increment', async () => {
    const controller = new AbortController();
    const delivered = Promise.withResolvers<void>();
    const finish = vi.fn();
    const response = new Response(new ReadableStream({
      start(stream) { stream.enqueue(encode(openaiFrame('第一段𠮷'))); },
      cancel: finish,
    }), { headers: sseHeaders });
    const fetch = vi.fn<ModelFetch>(async () => response);
    const events: StreamEvent[] = [];
    const pending = mockRouter(fetch).call({ ...textCall, signal: controller.signal }, {
      chain: [primary, backup],
      onEvent(event) { events.push(event); if (event.type === 'text') delivered.resolve(); },
    });
    await delivered.promise;
    controller.abort('external reason must not leak');
    expect(await pending).toMatchObject({ text: '第一段𠮷', stopReason: 'aborted' });
    expect(events.filter(({ type }) => type === 'text')).toEqual([{ type: 'text', delta: '第一段𠮷' }]);
    expect(events.at(-1)).toEqual({ type: 'stop', reason: 'aborted' });
    expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(response.body?.locked).toBe(false);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not fetch for an already aborted call and closes its iterator on an early break', async () => {
    const cancel = vi.fn();
    const controller = new AbortController();
    controller.abort();
    const fetch = vi.fn<ModelFetch>(async () => new Response(new ReadableStream({
      start(stream) { stream.enqueue(encode(openaiFrame('开头'))); },
      cancel,
    }), { headers: sseHeaders }));
    const router = mockRouter(fetch);
    expect(await router.call({ ...textCall, signal: controller.signal }, { chain: [primary] })).toMatchObject({ stopReason: 'aborted', text: '' });
    expect(fetch).not.toHaveBeenCalled();
    for await (const event of router.stream(textCall, { chain: [primary] })) {
      expect(event).toEqual({ type: 'text', delta: '开头' });
      break;
    }
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
  });
});

describe('deadlines, backoff and fallback', () => {
  it('treats keepalives as no first token and switches immediately at the foreground deadline', async () => {
    vi.useFakeTimers();
    const started = Promise.withResolvers<void>();
    const cancel = vi.fn();
    const sleep = vi.fn(async () => {});
    const fetch = vi.fn<ModelFetch>(async (url) => {
      if (url.startsWith(backup.baseUrl)) return openaiText('备用首字');
      started.resolve();
      return new Response(new ReadableStream({
        start(stream) { stream.enqueue(encode(':keepalive\n\ndata: {"choices":[{"delta":{"role":"assistant"}}]}\n\n')); },
        cancel,
      }), { headers: sseHeaders });
    });
    const router = mockRouter(fetch, { sleep, firstTokenMs: 8000 });
    const pending = router.call(textCall, { chain: [primary, backup] });
    await started.promise;
    await vi.advanceTimersByTimeAsync(7999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).text).toBe('备用首字');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('keeps the background total deadline after text starts while foreground clears its first-token timer', async () => {
    vi.useFakeTimers();
    const ready = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
    const cancel = vi.fn();
    const fetch = vi.fn<ModelFetch>(async (url, init) => {
      if (url.startsWith(backup.baseUrl)) return openaiText('后台备用');
      return new Response(new ReadableStream({
        start(stream) {
          stream.enqueue(encode(openaiFrame('有了首字')));
          if ((body(init).messages[0].content as string).startsWith('夜里')) ready.resolve(stream);
        },
        cancel,
      }), { headers: sseHeaders });
    });
    const router = mockRouter(fetch);
    const first = Promise.withResolvers<void>();
    const foreground = router.call(textCall, { chain: [primary], onEvent: (event) => { if (event.type === 'text') first.resolve(); } });
    const stream = await ready.promise;
    await first.promise;
    await vi.advanceTimersByTimeAsync(60_001);
    expect(cancel).not.toHaveBeenCalled();
    stream.enqueue(encode(openaiStop()));
    stream.close();
    expect((await foreground).text).toBe('有了首字');
    const background = router.call({ ...textCall, priority: 3 }, { chain: [primary, backup] });
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await background).text).toBe('后台备用');
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('does not let backoff overrun the background budget for a selected target', async () => {
    vi.useFakeTimers();
    const waiting = Promise.withResolvers<void>();
    const fetch = vi.fn<ModelFetch>(async (url) => url.startsWith(backup.baseUrl) ? openaiText('次选已答')
      : Response.json({ error: { type: 'overloaded_error' } }, { status: 529, headers: { 'retry-after': '60' } }));
    const router = mockRouter(fetch, { totalMs: 100, sleep: async () => {
      waiting.resolve();
      await new Promise(() => {});
    } });
    const pending = router.call({ ...textCall, priority: 3 }, { chain: [primary, backup] });
    await waiting.promise;
    await vi.advanceTimersByTimeAsync(100);
    expect((await pending).text).toBe('次选已答');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('retries 429 then 529 with exponential jitter/Retry-After and preserves the attempt and response semantics', async () => {
    const sleep = vi.fn(async () => {});
    const fetch = vi.fn<ModelFetch>()
      .mockResolvedValueOnce(Response.json({ error: { type: 'rate_limit_error' } }, { status: 429, headers: { 'retry-after': '0.4' } }))
      .mockResolvedValueOnce(Response.json({ error: { type: 'overloaded_error' } }, { status: 529 }))
      .mockResolvedValueOnce(openaiText('风停了'));
    const attempts: string[] = [];
    const router = mockRouter(fetch, { sleep, random: () => 0.5, onAttempt: ({ status }) => { attempts.push(status); } });
    expect((await router.call(textCall, { chain: [primary, backup] })).text).toBe('风停了');
    expect(sleep.mock.calls.map((args: unknown[]) => args[0])).toEqual([400, 500]);
    expect(attempts).toEqual(['error:retryable', 'error:retryable', 'ok']);
    expect(new Set(fetch.mock.calls.map(([url]) => url))).toEqual(new Set([primary.baseUrl + '/chat/completions']));
  });

  it('caps the transient retries at two before switching and never retries definitive auth or quota errors', async () => {
    let attempts = 0;
    const fetch = vi.fn<ModelFetch>(async (url) => {
      if (url.startsWith(backup.baseUrl)) return openaiText('接力');
      attempts++;
      return Response.json({ error: { type: 'server_error' } }, { status: 503 });
    });
    const sleep = vi.fn(async () => {});
    const router = mockRouter(fetch, { sleep, random: () => 0 });
    expect((await router.call(textCall, { chain: [primary, backup] })).text).toBe('接力');
    expect(attempts).toBe(3);
    expect(sleep.mock.calls.map((args: unknown[]) => args[0])).toEqual([187.5, 375]);
    for (const [status, code, kind] of [[401, 'invalid_api_key', 'auth'], [429, 'insufficient_quota', 'quota']] as const) {
      const fault = vi.fn<ModelFetch>(async () => Response.json({ error: { code, message: 'SENSITIVE_UPSTREAM_BODY' } }, { status }));
      await expect(mockRouter(fault).call(textCall, { chain: [primary] })).rejects.toMatchObject({
        kind, message: expect.not.stringContaining('SENSITIVE_UPSTREAM_BODY'),
      });
      expect(fault).toHaveBeenCalledTimes(1);
    }
  });

  it('cancels Retry-After/backoff without retrying or touching another channel', async () => {
    const abort = new AbortController();
    const waiting = Promise.withResolvers<void>();
    const fetch = vi.fn<ModelFetch>(async () => Response.json({ error: { type: 'overloaded_error' } }, { status: 529 }));
    const router = mockRouter(fetch, { sleep: async () => { waiting.resolve(); await new Promise(() => {}); } });
    const pending = router.call({ ...textCall, signal: abort.signal }, { chain: [primary, backup] });
    await waiting.promise;
    abort.abort();
    expect((await pending).stopReason).toBe('aborted');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('makes only one refusal switch to a different channel and warns on refusal rate above two percent', async () => {
    const warn = vi.fn();
    const sameChannel = { ...primary, model: 'same-channel' };
    const third = { ...backup, channel: 'third', baseUrl: 'https://third.fixture.invalid' };
    const replies = [
      sseResponse(openaiStop('content_filter')), openaiText('备用答复'),
      sseResponse(openaiStop('content_filter')), sseResponse(openaiStop('content_filter')),
    ];
    const fetch = vi.fn<ModelFetch>(async () => replies.shift()!);
    const router = mockRouter(fetch, { onWarning: warn });
    expect((await router.call(textCall, { chain: [primary, sameChannel, backup, third] })).text).toBe('备用答复');
    expect((await router.call(textCall, { chain: [primary, sameChannel, backup, third] })).stopReason).toBe('safety');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      primary.baseUrl + '/chat/completions', backup.baseUrl + '/chat/completions',
      primary.baseUrl + '/chat/completions', backup.baseUrl + '/chat/completions',
    ]);
    expect(router.refusalStats('narrator')).toEqual({ total: 4, refused: 3, rate: 0.75, alert: true });
    expect(router.refusalStats('tiandao_judge')).toEqual({ total: 0, refused: 0, rate: 0, alert: false });
    expect(warn).toHaveBeenCalledExactlyOnceWith({ profile: 'narrator', total: 1, refused: 1, rate: 1, alert: true });
  });

  it('does not warn at exactly two percent', async () => {
    let count = 0;
    const warn = vi.fn();
    const router = mockRouter(async () => ++count <= 49 ? openaiJson('好') : openaiJson('', 'content_filter'), { onWarning: warn });
    for (let i = 0; i < 50; i++) await router.call({ ...textCall, stream: false }, { chain: [primary] });
    expect(router.refusalStats('narrator')).toEqual({ total: 50, refused: 1, rate: 0.02, alert: false });
    expect(warn).not.toHaveBeenCalled();
    await router.call({ ...textCall, stream: false }, { chain: [primary] });
    expect(warn).toHaveBeenCalledExactlyOnceWith({ profile: 'narrator', total: 51, refused: 2, rate: 2 / 51, alert: true });
  });

  it('does not splice in another model after already delivering text, but can switch a still-buffered refusal', async () => {
    const fetch = vi.fn<ModelFetch>(async (url) => url.startsWith(backup.baseUrl) ? openaiText('新的一段')
      : sseResponse(openaiFrame('已显示半句') + openaiStop('content_filter')));
    const router = mockRouter(fetch);
    const events: StreamEvent[] = [];
    expect(await router.call(textCall, { chain: [primary, backup], onEvent: (event) => { events.push(event); } }))
      .toMatchObject({ text: '已显示半句', stopReason: 'safety' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(events.filter(({ type }) => type !== 'usage')).toEqual([{ type: 'text', delta: '已显示半句' }, { type: 'stop', reason: 'safety' }]);
    expect((await router.call(textCall, { chain: [primary, backup] })).text).toBe('新的一段');
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe('per-channel scheduling', () => {
  it('serves priorities 0–3 in order, uses FIFO within a priority, and can cancel a job while queued', async () => {
    const queue = new PriorityQueue(1);
    const running = Promise.withResolvers<void>();
    const cancelled = new AbortController();
    const ordered: string[] = [];
    const active = queue.run('one', 2, async () => running.promise);
    const task = (label: string) => async () => { ordered.push(label); };
    const pending = [
      queue.run('one', 3, task('3')), queue.run('one', 2, task('2a')),
      queue.run('one', 1, task('1')), queue.run('one', 0, task('0')),
      queue.run('one', 2, task('2b')), queue.run('two', 0, task('other')),
    ];
    const blocked = queue.run('one', 0, task('must not start'), cancelled.signal);
    cancelled.abort();
    await expect(blocked).rejects.toMatchObject({ kind: 'aborted' });
    await pending.at(-1);
    expect(ordered).toEqual(['other']);
    running.resolve();
    await Promise.all([active, ...pending]);
    expect(ordered).toEqual(['other', '0', '1', '2a', '2b', '3']);
  });

  it('preempts one of four running priority-3 requests, gives priority 0 the slot, and requeues with clean output', async () => {
    const ready = Promise.withResolvers<void>();
    const controls = new Map<string, ReadableStreamDefaultController<Uint8Array>>();
    const history: string[] = [];
    const cancelled: string[] = [];
    const times = new Map<string, number>();
    const fetch = vi.fn<ModelFetch>(async (_url, init) => {
      const label: string = body(init).messages[0].content;
      history.push(label);
      const count = (times.get(label) ?? 0) + 1;
      times.set(label, count);
      if (label === 'urgent') return openaiText('先答前台');
      if (count > 1) return openaiText('重排后完整答复');
      return new Response(new ReadableStream({
        start(stream) {
          controls.set(label, stream);
          stream.enqueue(encode(openaiFrame('一段尚未对外发布的后台草稿')));
          if (controls.size === 4) ready.resolve();
        },
        cancel() { cancelled.push(label); controls.delete(label); },
      }), { headers: sseHeaders });
    });
    const router = mockRouter(fetch, { concurrency: 4 });
    const lowEvents = Array.from({ length: 4 }, () => [] as StreamEvent[]);
    const low = lowEvents.map((events, index) => router.call({
      ...textCall, priority: 3, messages: [{ kind: 'turn', role: 'user', text: 'low' + index }],
    }, { chain: [primary], onEvent: (event) => { events.push(event); } }));
    await ready.promise;
    const high = await router.call({ ...textCall, messages: [{ kind: 'turn', role: 'user', text: 'urgent' }] }, { chain: [primary] });
    expect(high.text).toBe('先答前台');
    expect(history.slice(0, 5)).toEqual(['low0', 'low1', 'low2', 'low3', 'urgent']);
    expect(cancelled).toHaveLength(1);
    for (const current of controls.values()) {
      current.enqueue(encode(openaiStop()));
      current.close();
    }
    const all = await Promise.all(low);
    const victim = Number(cancelled[0]!.slice(3));
    expect(times.get(cancelled[0]!)).toBe(2);
    expect(all[victim]?.text).toBe('重排后完整答复');
    expect(lowEvents[victim]?.filter(({ type }) => type === 'text')).toEqual([{ type: 'text', delta: '重排后完整答复' }]);
    expect(fetch).toHaveBeenCalledTimes(6);
  });
});
