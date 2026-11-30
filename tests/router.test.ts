import { afterEach, describe, expect, it, vi } from 'vitest';
import { HealthResponseSchema } from '../packages/shared/src/index.ts';
import { CapsStore, createModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { AttemptRecord, ModelFetch, RouterOptions, StreamEvent } from '../apps/server/src/infra/router/index.ts';
import { PriorityQueue } from '../apps/server/src/infra/router/queue.ts';
import {
  expectedUsage, openaiFrame, openaiJson, openaiStop, openaiText, probeSse, sseData, sseHeaders, sseResponse, targets, textCall,
} from './router-fixtures.ts';

const primary = targets.openai_compat;
const backup = { ...primary, channel: 'backup', baseUrl: 'https://secondary.fixture.invalid/api', model: 'backup-model' };
const encode = (text: string) => new TextEncoder().encode(text);
const body = (init: RequestInit) => JSON.parse(String(init.body));
const mockRouter = (fetch: ModelFetch, options: Omit<RouterOptions, 'fetch'> = {}) =>
  createModelRouter({ caps: new CapsStore({ overrideFile: false }), fetch, ...options });

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('profile routing and live delivery', () => {
  it.each(['not JSON', '{"ok":"wrong type"}'])('records prompt-mode parse failure before the valid retry for %s', async (invalid) => {
    const target = { ...primary, model: 'offline-prompt-only' };
    const attempts: AttemptRecord[] = [];
    const fetch = vi.fn<ModelFetch>()
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: invalid }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 50_000 } }))
      .mockResolvedValueOnce(openaiJson('{"ok":true}'));
    const router = mockRouter(fetch, { onAttempt: (attempt) => { attempts.push(attempt); } });
    const sample = textCall.messages[0]!.text;
    const initialEstimate = router.estimateInputTokens(target, sample);
    const result = await router.call({ ...textCall, stream: false, role: 'extractor',
      output: { type: 'json', name: 'fixture', schema: HealthResponseSchema.pick({ ok: true }) } }, { chain: [target] });
    expect(result).toMatchObject({ structuredMode: 'prompt', json: { ok: true } });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(attempts.map(({ status }) => status)).toEqual(['error:parse', 'ok']);
    expect(router.refusalStats('extractor')).toMatchObject({ total: 1, refused: 0 });
    expect(router.estimateInputTokens(target, sample)).toBe(initialEstimate);
  });

  it('does not record a successful attempt for an empty text reply', async () => {
    const statuses: string[] = [];
    const router = mockRouter(async () => openaiJson(''), { onAttempt: ({ status }) => { statuses.push(status); } });
    await expect(router.call({ ...textCall, stream: false }, { chain: [primary] })).rejects.toMatchObject({ kind: 'parse' });
    expect(statuses).toEqual(['error:parse']);
    expect(router.refusalStats('narrator').total).toBe(0);
  });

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
  it.each(['firstTokenMs', 'totalMs'] as const)('only accepts undefined or positive 32-bit integers for %s', (key) => {
    const fetch: ModelFetch = async () => openaiText('reply');
    for (const value of [undefined, 1, 2_147_483_647]) {
      expect(() => mockRouter(fetch, { [key]: value })).not.toThrow();
    }
    for (const value of [null, '8000', -1, 0, 1.5, NaN, Infinity, 2_147_483_648]) {
      expect(() => mockRouter(fetch, { [key]: value } as RouterOptions)).toThrow(expect.objectContaining({ kind: 'param' }));
    }
  });

  it.each([0, 3] as const)('lets an untimed priority %i finish past the old limits', async (priority) => {
    vi.useFakeTimers();
    const ready = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
    const settled = vi.fn();
    const fetch: ModelFetch = async () => new Response(new ReadableStream({ start: ready.resolve }), { headers: sseHeaders });
    const pending = mockRouter(fetch).call({ ...textCall, priority }, { chain: [primary] });
    void pending.then(settled, settled);
    const stream = await ready.promise;
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_001);
    expect(settled).not.toHaveBeenCalled();
    stream.enqueue(encode(openaiFrame('slow reply') + openaiStop()));
    stream.close();
    await expect(pending).resolves.toMatchObject({ text: 'slow reply', stopReason: 'end' });
  });

  it.each([[0, 'first-token'], [1, 'total'], [2, 'total'], [3, 'total']] as const)(
    'classifies the explicit deadline for priority %i as %s and does not retry it', async (priority, timeout) => {
      vi.useFakeTimers();
      const fetch = vi.fn<ModelFetch>(() => new Promise(() => {}));
      const router = mockRouter(fetch, priority === 0 ? { firstTokenMs: 1 } : { totalMs: 1 });
      const pending = router.call({ ...textCall, priority }, { chain: [primary] });
      const checked = expect(pending).rejects.toMatchObject({ kind: 'retryable', details: { timeout } });
      await vi.advanceTimersByTimeAsync(1);
      await checked;
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    });

  it.each(['reasoning_content', 'reasoning'] as const)('clears the first-token timer on %s without publishing or marking TTFT', async (field) => {
    vi.useFakeTimers();
    const ready = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
    const fetch: ModelFetch = async () => new Response(new ReadableStream({ start: ready.resolve }), { headers: sseHeaders });
    const onEvent = vi.fn<(event: StreamEvent) => void>();
    const onAttempt = vi.fn<(record: AttemptRecord) => void>();
    const router = mockRouter(fetch, { firstTokenMs: 8_000, now: Date.now, onAttempt });
    const pending = router.call(textCall, { chain: [primary], onEvent });
    void pending.catch(() => {});
    const stream = await ready.promise;
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(7_000);
    stream.enqueue(encode(sseData({ choices: [{ delta: { [field]: 'private reasoning' } }] })));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(onEvent).not.toHaveBeenCalled();
    expect(onAttempt).not.toHaveBeenCalled();
    stream.enqueue(encode(openaiFrame('visible reply') + openaiStop()));
    stream.close();
    const result = await pending;
    expect(result.text).toBe('visible reply');
    expect(onEvent.mock.calls.map(([event]) => event)).toEqual([
      { type: 'text', delta: 'visible reply' }, { type: 'usage', usage: result.usage }, { type: 'stop', reason: 'end' },
    ]);
    expect(onAttempt).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'ok', ttftMs: 9_000 }));
  });

  it('treats keepalives as no first token and switches immediately at the foreground deadline', async () => {
    vi.useFakeTimers();
    const started = Promise.withResolvers<void>();
    const cancel = vi.fn();
    const sleep = vi.fn(async () => {});
    const fetch = vi.fn<ModelFetch>(async (url) => {
      if (url.startsWith(backup.baseUrl)) return openaiText('备用首字');
      started.resolve();
      return new Response(new ReadableStream({
        start(stream) {
          stream.enqueue(encode(':keepalive\n\n'
            + sseData({ choices: [{ delta: { role: 'assistant' } }] })
            + sseData({ choices: [{ delta: {} }] })
            + sseData({ choices: [{ delta: { reasoning_content: '', reasoning: '' } }] })
            + sseData({ choices: [{ delta: { reasoning_content: {}, reasoning: true } }] })));
        },
        cancel,
      }), { headers: sseHeaders });
    });
    const router = mockRouter(fetch, { sleep, firstTokenMs: 8_000 });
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
    const router = mockRouter(fetch, { firstTokenMs: 8_000, totalMs: 60_000, now: Date.now });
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
    const fetch = vi.fn<ModelFetch>(async (url) => url.startsWith(backup.baseUrl) ? openaiText('次选已答')
      : Response.json({ error: { type: 'overloaded_error' } }, { status: 529, headers: { 'retry-after': '60' } }));
    const router = mockRouter(fetch, { totalMs: 100, now: Date.now });
    const pending = router.call({ ...textCall, priority: 3 }, { chain: [primary, backup] });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    expect((await pending).text).toBe('次选已答');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries 429 then 529 through the shared cooldown, honoring the longer Retry-After and doubling the next backoff', async () => {
    vi.useFakeTimers();
    const sleep = vi.fn(async () => {});
    const fetch = vi.fn<ModelFetch>()
      .mockResolvedValueOnce(Response.json({ error: { type: 'rate_limit_error' } }, { status: 429, headers: { 'retry-after': '1' } }))
      .mockResolvedValueOnce(Response.json({ error: { type: 'overloaded_error' } }, { status: 529 }))
      .mockResolvedValueOnce(openaiText('风停了'));
    const attempts: string[] = [];
    const router = mockRouter(fetch, { sleep, now: Date.now, random: () => 0.5, onAttempt: ({ status }) => { attempts.push(status); } });
    const pending = router.call(textCall, { chain: [primary, backup] });
    await vi.advanceTimersByTimeAsync(999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_600);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).text).toBe('风停了');
    expect(sleep).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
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
    vi.useFakeTimers();
    const abort = new AbortController();
    const fetch = vi.fn<ModelFetch>(async () => Response.json({ error: { type: 'overloaded_error' } }, { status: 529 }));
    const router = mockRouter(fetch, { now: Date.now });
    const pending = router.call({ ...textCall, signal: abort.signal }, { chain: [primary, backup] });
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    abort.abort();
    expect((await pending).stopReason).toBe('aborted');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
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
