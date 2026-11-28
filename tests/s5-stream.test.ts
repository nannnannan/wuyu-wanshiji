import { describe, expect, it } from 'vitest';
import { createModelRouter, RouterError } from '../apps/server/src/infra/router/index.ts';
import { TurnStreamEventSchema } from '../packages/shared/src/index.ts';
import type { TurnStreamEvent } from '../packages/shared/src/index.ts';
import { deferred, finished, npcId, s5, say, settle, textResult, usage } from './s5-fixture.ts';

const encoder = new TextEncoder();
function provider() {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const response = new Response(new ReadableStream<Uint8Array>({
    start(stream) { controller = stream; },
    cancel() { controller = undefined; },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
  const frame = (value: unknown) => controller?.enqueue(encoder.encode('data: ' + JSON.stringify(value) + '\n\n'));
  return {
    response,
    token(text: string) { frame({ choices: [{ delta: { content: text }, finish_reason: null }] }); },
    done() {
      frame({ choices: [{ delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 45, completion_tokens: 12, prompt_tokens_details: { cached_tokens: 8 } } });
      controller?.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller?.close();
      controller = undefined;
    },
  };
}
const channel = { id: 's5', kind: 'openai_compat', baseUrl: 'https://s5.fixture.invalid/v1', apiKey: 'offline_fixture' } as const;
const binding = { narrator: { channel: 's5', model: 'offline-stream', fallback: [] } };

async function collect<T>(events: AsyncIterable<T>) {
  const result: T[] = [];
  for await (const row of events) result.push(row);
  return result;
}
async function next(stream: AsyncIterator<TurnStreamEvent>, kind: TurnStreamEvent['event']) {
  const value = await stream.next();
  expect(value.done).toBe(false);
  const data = TurnStreamEventSchema.parse(value.value);
  expect(data.event).toBe(kind);
  return data;
}

describe('S5 · durable turn stream, live subscribe and Inspector', () => {
  it('streams in sequence, sends idle heartbeats without cursor changes, and finishes with no observers', async () => {
    const stream = provider();
    const started = deferred();
    const router = createModelRouter({ channels: [channel], bindings: binding,
      fetch: async (url, init) => {
        expect(new URL(url).hostname).toBe('s5.fixture.invalid');
        if (!JSON.parse(String(init.body)).stream) return new Response(null, { status: 401 });
        started.resolve();
        return stream.response;
      },
    });
    const f = s5({ router, heartbeatMs: 50 });
    try {
      const id = f.save(), e = f.engine;
      const live = await e.turn(id, { headNodeId: e.save(id).activeHead!, input: '我坐在渡口望水。' });
      const wake: number[] = [];
      const unwatch = e.subscribeTurn(live.turnId, () => wake.push(e.readTurnEvents(live.turnId).length));
      const watcher = new AbortController();
      const client = e.watchTurn(live.turnId, undefined, watcher.signal);
      const verdict = await next(client, 'verdict');
      expect(verdict).toMatchObject({ id: '1', data: { intent: 'daily', verdict: 'not_needed' } });
      await started.promise;
      const heartbeat = client.next();
      await f.clock.elapse(50);
      expect(await heartbeat).toMatchObject({ value: { event: 'heartbeat', data: { at: new Date(f.clock.now()).toISOString() } } });
      expect((await heartbeat).value).not.toHaveProperty('id');
      stream.token('雾消了。<thi');
      const token = await next(client, 'token');
      expect(token).toEqual({ id: '2', event: 'token', data: { delta: '雾消了。' } });
      watcher.abort();
      expect(await client.next()).toMatchObject({ done: true });
      unwatch();
      stream.token('nk>仅供模型的私稿');
      stream.token('</think>@' + npcId + '「且来喝茶。」');
      stream.done();
      const node = await finished(e, live);
      expect(e.getNode(node).content).toBe('雾消了。@' + npcId + '「且来喝茶。」');
      expect(e.segments(node)).toEqual([
        { type: 'narration', text: '雾消了。' }, { type: 'dialogue', speaker: npcId, text: '且来喝茶。' },
      ]);
      const saved = e.readTurnEvents(live.turnId);
      expect(saved.map(({ id }) => id)).toEqual(saved.map((_, i) => String(i + 1)));
      expect(saved.map(({ event }) => event)).toEqual(['verdict', 'token', 'token', 'segment', 'segment', 'done']);
      expect(JSON.stringify(saved)).not.toContain('私稿');
      expect(wake).toEqual([1, 2]);
      expect(await collect(e.watchTurn(live.turnId, '2'))).toEqual(saved.slice(2));
      expect(() => e.watchTurn(live.turnId, '999')).toThrow(expect.objectContaining({ code: 'invalid_event_cursor' }));
      expect(e.inspector(live.turnId)?.cache.providerCacheRead).toBe(8);
      expect(f.raw(id, (db) => db.get("SELECT profile, model, in_tokens, cache_read, status FROM llm_calls WHERE role = 'narrator'"))).toEqual({
        profile: 'narrator', model: 'offline-stream', in_tokens: 45, cache_read: 8, status: 'ok',
      });
      const restarted = f.reopen();
      expect(restarted.readTurnEvents(live.turnId, 2)).toEqual(saved.slice(2));
      expect(restarted.inspector(live.turnId)?.contextHash).toBeDefined();
    } finally { f.cleanup(); }
  });

  it('explicit abort retains clean partial text and never extracts effects from it', async () => {
    const stream = provider(), entered = deferred();
    let extracted = 0;
    const router = createModelRouter({ channels: [channel], bindings: binding,
      fetch: async (_url, init) => {
        if (!JSON.parse(String(init.body)).stream) return new Response(null, { status: 401 });
        entered.resolve(); return stream.response;
      } });
    const f = s5({ router, extractor: () => { extracted++; return { deltas: [{ op: 'time.advance', shichen: 1 }] }; } });
    try {
      const id = f.save(), e = f.engine;
      const a = await e.turn(id, { headNodeId: e.save(id).activeHead!, input: '我轻敲门。' });
      const live = e.watchTurn(a.turnId);
      await next(live, 'verdict');
      await entered.promise;
      stream.token('窗纸轻响。<analysis>不要入库的提示词');
      await next(live, 'token');
      expect(e.abort(a.turnId)).toEqual({ ok: true });
      const partial = await finished(e, a);
      expect(e.readTurnEvents(a.turnId).at(-1)).toMatchObject({ event: 'done', data: { status: 'aborted', nodeId: partial } });
      expect(e.getNode(partial).content).toBe('窗纸轻响。');
      expect(e.save(id).activeHead).toBe(partial);
      expect(await collect(live)).toMatchObject([{ event: 'segment' }, { event: 'done' }]);
      await f.clock.elapse(60_000);
      expect(extracted).toBe(0);
      expect(e.state(id).clock.shichen).toBe(0);
      expect(f.raw(id, (db) => db.get("SELECT status, ttft_ms FROM llm_calls WHERE role = 'narrator'"))).toMatchObject({ status: 'aborted', ttft_ms: expect.any(Number) });
    } finally { f.cleanup(); }
  });

  it('records stable errors and Inspector diffs without exposing raw provider internals', async () => {
    let calls = 0;
    const f = s5({ script(call, opts) {
      if (call.role !== 'narrator') throw new RouterError('param');
      calls++;
      if (calls === 3) throw new RouterError('auth');
      const text = '渡边的兰舟把窗子推开。';
      opts?.onEvent?.({ type: 'text', delta: text });
      return textResult(text);
    } });
    try {
      const id = f.save(), e = f.engine;
      const a = await say(e, id, '兰舟，旧渡今日起雾了么？');
      const b = await say(e, id, '我望向松林。');
      expect(e.inspector(b.turnId)?.cache.providerCacheWrite).toBe(usage.cacheWriteTokens);
      expect(e.inspectorDiff(b.turnId, a.turnId)).toMatchObject({
        turnId: b.turnId, prevTurnId: a.turnId, added: expect.arrayContaining([expect.objectContaining({ id: 'loc.testing.grove' })]),
      });
      const fail = await e.turn(id, { headNodeId: b.nodeId, input: '多谢。' });
      await e.waitForTurn(fail.turnId);
      expect(e.getTurn(fail.turnId).status).toBe('failed');
      expect(e.readTurnEvents(fail.turnId).at(-1)).toMatchObject({ event: 'error', data: { code: 'model_auth', retryable: false } });
      expect(await collect(e.watchTurn(fail.turnId, 1))).toHaveLength(1);
    } finally { f.cleanup(); }
  });

  it('marks interrupted model runs as failed on reopen and only resumes explicitly selected extraction', async () => {
    const block = deferred(), entered = deferred();
    const f = s5({ async script(call, opts) {
      if (call.role !== 'narrator') throw new RouterError('param');
      opts?.onEvent?.({ type: 'text', delta: '一缕灯火。' });
      entered.resolve();
      await block.promise;
      return textResult('一缕灯火。');
    } });
    try {
      const e = f.engine, id = f.save();
      const a = await e.turn(id, { headNodeId: e.save(id).activeHead!, input: '我抬起头。' });
      await entered.promise;
      const reopened = f.reopen();
      block.resolve();
      await settle();
      expect(reopened.getTurn(a.turnId)).toMatchObject({ status: 'failed', outputNodeId: null });
      expect(reopened.readTurnEvents(a.turnId).map(({ event }) => event)).toEqual(['verdict', 'token', 'error']);
      expect(reopened.readTurnEvents(a.turnId).at(-1)).toMatchObject({ event: 'error', data: { code: 'turn_interrupted' } });
      expect(reopened.getVerdict(a.userNodeId)?.ruling.verdict).toBe('not_needed');
      expect(reopened.save(id).activeHead).toBe(a.userNodeId);
    } finally { block.resolve(); f.cleanup(); }
  });

  it('publishes typed jade and job progress events independently of turn streams', async () => {
    const f = s5();
    try {
      const e = f.engine, id = f.save();
      const result: string[] = [];
      const detach = e.subscribeEvents((event) => result.push(event.event));
      const stream = e.watchEvents();
      e.beginOnline(id);
      e.queueJade(id, { sender: npcId, threadId: 'ferry', content: '渡口来信。' });
      const jade = await stream.next();
      expect(jade.value).toMatchObject({ event: 'jade', data: { sender: npcId, threadId: 'ferry' } });
      const next = await e.advance(id);
      if (!('jobId' in next)) throw new Error('Could not advance');
      await e.waitForSeasonJob(id, next.jobId);
      expect(result).toEqual(['jade', 'job_progress', 'job_progress', 'job_progress', 'job_progress']);
      detach();
      await stream.return();
    } finally { f.cleanup(); }
  });
});
