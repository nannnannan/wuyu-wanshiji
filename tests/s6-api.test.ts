import { expect, it, vi } from 'vitest';
import { createRuntime } from '../apps/server/src/api/index.ts';
import type { AppType, RuntimeOptions } from '../apps/server/src/api/index.ts';
import { publishSeedBundle } from '../apps/server/src/domain/lore/repository.ts';
import { writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import type { ModelFetch } from '../apps/server/src/infra/router/index.ts';
import { InspectorDiffSchema, InspectorSnapshotSchema } from '../packages/shared/src/index.ts';
import type { SaveMode, TurnStreamEvent } from '../packages/shared/src/index.ts';
import { rumor } from './context-fixture.ts';
import { npcId, stamp } from './helpers.ts';
import {
  character, decoded, fixtureChat, fixtureEmbedding, fixtureUrl, fixtureWorld, frontModelJson, json, modelJson, nextGlobal, nextTurn,
  prose, providerStream, rejected, turnEvents, worldVectorId, worldVectorSummary, worldVectorText,
} from './s6-fixture.ts';

const marker = 'offline-key-not-for-output';
const answer = '她把茶盏向窗边挪了一寸，斜照落在松木桌上。';
const clock = { now: () => Date.parse(stamp) };

function setup(fetch: ModelFetch, options: RuntimeOptions & { vectors?: boolean } = {}) {
  const world = fixtureWorld(options.vectors);
  try {
    const models = [fixtureChat, ...(options.vectors ? [fixtureEmbedding] : [])];
    const target = { channel: 'fixture', model: fixtureChat, fallback: [] };
    writeLocalConfig({ channels: [{ id: 'fixture', kind: 'openai_compat', baseUrl: fixtureUrl, models, apiKey: marker }],
      bindings: { narrator: target, intent_gate: target, tiandao_judge: target, npc_companion: target } }, world.path);
    const runtime = createRuntime({ clock, timeZone: 'Asia/Shanghai', dev: true, ...options, dataDirectory: world.path, fetch });
    return { ...world, ...runtime, dispose() { runtime.close(); world.cleanup(); } };
  } catch (error) { world.cleanup(); throw error; }
}

async function makeSave(app: AppType, mode: SaveMode, name = '离线验收档') {
  const { saveId } = await decoded(await app.request('/api/saves', json('POST', { name, mode, character })), 'POST /api/saves');
  const url = '/api/saves/' + saveId;
  const detail = await decoded(await app.request(url), 'GET /api/saves/:id');
  expect(detail.activeHead).toBeTruthy();
  expect(detail).toMatchObject({ mode, name, saveId, createdAt: stamp, worldMasterRevision: 1 });
  return { saveId, url, root: detail.activeHead! };
}

function done(events: readonly TurnStreamEvent[]) {
  const terminal = events.at(-1);
  if (terminal?.event !== 'done') throw new Error('Fixture turn failed: ' + JSON.stringify(events));
  return terminal;
}

const streamPath = (turnId: string) => '/api/turns/' + turnId + '/stream';

it('runs a mocked turn through intent, vector context, streaming, frozen swipe, continuation and extraction', async () => {
  const outbound: string[] = [];
  const embedded: string[] = [];
  const structured: string[] = [];
  const extract = vi.fn(() => ({ deltas: [{ op: 'time.advance' as const, shichen: 1 }] }));
  const fetch: ModelFetch = async (url, init) => {
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer ' + marker);
    const body = JSON.parse(String(init.body)) as {
      stream?: boolean; model: string; input?: string; messages?: unknown;
      response_format?: { json_schema: { name: string } };
    };
    if (url === fixtureUrl + '/embeddings') {
      expect(body.model).toBe(fixtureEmbedding);
      embedded.push(body.input!);
      return Response.json({ data: [{ embedding: [1, 0] }] });
    }
    expect(url).toBe(fixtureUrl + '/chat/completions');
    if (!body.stream) {
      const name = body.response_format?.json_schema.name;
      if (name === 'intent_proposal') {
        structured.push(name);
        return modelJson({ intent: 'daily', confidence: 0.95, spans: ['修为'] });
      }
      if (name === 'tiandao_ruling') {
        structured.push(name);
        return modelJson({ verdict: 'soften', reason: '不可跳季。', guidance: '回到此刻的渡口。', deltas: [] });
      }
      return frontModelJson(name, [worldVectorId]) ?? new Response(null, { status: 401 });
    }
    outbound.push(JSON.stringify(body.messages));
    return prose(answer);
  };
  const runtime = setup(fetch, { vectors: true, extractor: extract });
  const { app, engine } = runtime;
  try {
    const debug = await app.request('/debug');
    expect(debug.status).toBe(200);
    expect(debug.headers.get('content-type')).toContain('text/html');
    expect(debug.headers.get('cache-control')).toContain('no-store');
    expect(await debug.text()).toContain('/api/inspector/');

    const game = await makeSave(app, 'formal');
    const list = await decoded(await app.request('/api/saves'), 'GET /api/saves');
    expect(list.map(({ saveId }) => saveId)).toEqual([game.saveId]);
    const rootState = await decoded(await app.request(game.url + '/state'), 'GET /api/saves/:id/state');
    expect(rootState.clock.shichen).toBe(0);
    await rejected(await app.request(game.url + '/tree?depth=1.5'), 400, 'INVALID_REQUEST');
    await rejected(await app.request(game.url + '/state?head=a&head=b'), 400, 'INVALID_REQUEST');
    await rejected(await app.request(game.url + '/turns', json('POST', { headNodeId: game.root, input: '好', extra: true })), 400, 'INVALID_REQUEST');

    const input = '师姐，我把修为的烦恼搁一搁，先去照看渡口的灯。';
    const first = await decoded(await app.request(game.url + '/turns', json('POST', { headNodeId: game.root, input })), 'POST /api/saves/:id/turns');
    const stream = await turnEvents(await app.request(streamPath(first.turnId)));
    const firstDone = done(stream);
    await engine.waitForTurn(first.turnId);
    const firstVerdict = stream.find((event) => event.event === 'verdict');
    expect(firstVerdict?.data).toMatchObject({ intent: 'daily', verdict: 'not_needed' });
    expect(stream.some((event) => event.event === 'token')).toBe(true);
    expect(stream.some((event) => event.event === 'segment')).toBe(true);
    expect(embedded).toEqual([expect.stringContaining(input)]);
    expect(outbound[0]).toMatch(new RegExp(worldVectorSummary + '|' + worldVectorText, 'u'));
    expect(structured).toEqual(['intent_proposal']);

    const inspect = async (id: string) => InspectorSnapshotSchema.parse(await decoded(
      await app.request('/api/inspector/' + id), 'GET /api/inspector/:turnId',
    ));
    const initial = await inspect(first.turnId);
    expect(initial.vector).toBe('ok');
    expect(initial.candidates.find(({ id }) => id === worldVectorId)).toMatchObject({ hits: [{ channel: 'vector' }] });

    const swipe = await decoded(await app.request('/api/nodes/' + firstDone.data.nodeId + '/swipe', { method: 'POST' }), 'POST /api/nodes/:nodeId/swipe');
    const swipeStream = await turnEvents(await app.request(streamPath(swipe.turnId)));
    await engine.waitForTurn(swipe.turnId);
    const alternate = done(swipeStream).data.nodeId;
    expect(alternate).not.toBe(firstDone.data.nodeId);
    expect(swipeStream.find((event) => event.event === 'verdict')?.data).toEqual(firstVerdict?.data);
    expect((await inspect(swipe.turnId)).contextHash).toBe(initial.contextHash);
    expect(embedded).toHaveLength(1);

    const atRoot = await decoded(await app.request(game.url + '/tree?from=' + game.root + '&depth=0'), 'GET /api/saves/:id/tree');
    expect(atRoot.nodes.map(({ id }) => id)).toEqual([game.root]);
    expect(atRoot.truncated).toBe(true);
    const all = await decoded(await app.request(game.url + '/tree'), 'GET /api/saves/:id/tree');
    const siblings = all.nodes.filter(({ parentId }) => parentId === first.userNodeId);
    expect(siblings.map(({ swipeIndex }) => swipeIndex)).toEqual([0, 1]);
    await decoded(await app.request('/api/nodes/' + alternate + '/select', { method: 'POST' }), 'POST /api/nodes/:nodeId/select');
    const realmEdit = await decoded(await app.request('/api/nodes/' + alternate + '/edit', json('POST', { text: '我已突破到筑基。' })), 'POST /api/nodes/:nodeId/edit');
    expect(realmEdit).toEqual({ ok: true, nodeId: alternate });
    const edit = await decoded(await app.request('/api/nodes/' + alternate + '/edit', json('POST', { text: answer.replace('一寸', '两寸') })), 'POST /api/nodes/:nodeId/edit');
    expect(edit).toEqual({ ok: true, nodeId: alternate });
    await decoded(await app.request('/api/nodes/' + firstDone.data.nodeId + '/hide', json('POST', { hidden: true })), 'POST /api/nodes/:nodeId/hide');
    const follow = await decoded(await app.request('/api/nodes/' + alternate + '/continue', { method: 'POST' }), 'POST /api/nodes/:nodeId/continue');
    const following = done(await turnEvents(await app.request(streamPath(follow.turnId))));
    await engine.waitForTurn(follow.turnId);
    const followed = await decoded(await app.request(game.url + '/tree'), 'GET /api/saves/:id/tree');
    expect(followed.nodes.find(({ id }) => id === firstDone.data.nodeId)?.hidden).toBe(true);
    expect(followed.nodes.find(({ id }) => id === following.data.nodeId)?.content).toContain(answer);
    expect(followed.activeHead).toBe(following.data.nodeId);
    await decoded(await app.request(game.url + '/checkpoints', json('POST', { name: '渡灯', nodeId: following.data.nodeId })), 'POST /api/saves/:id/checkpoints');

    const second = await decoded(await app.request(game.url + '/turns', json('POST', { headNodeId: following.data.nodeId, input: '十年以后再回旧渡。' })), 'POST /api/saves/:id/turns');
    const secondStream = await turnEvents(await app.request(streamPath(second.turnId)));
    await engine.waitForTurn(second.turnId);
    expect(secondStream.find(({ event }) => event === 'verdict')?.data).toMatchObject({ intent: 'time_skip', verdict: 'allow' });
    expect(structured).toEqual(['intent_proposal', 'tiandao_ruling']);
    expect(extract).toHaveBeenCalled();
    const current = await decoded(await app.request(game.url + '/state'), 'GET /api/saves/:id/state');
    expect(current.clock.shichen).toBe(1);
    expect((await decoded(await app.request(game.url + '/state?head=' + game.root), 'GET /api/saves/:id/state')).clock.shichen).toBe(0);
    const diff = InspectorDiffSchema.parse(await decoded(
      await app.request('/api/inspector/' + second.turnId + '?diff=' + first.turnId), 'GET /api/inspector/:turnId',
    ));
    expect(diff).toMatchObject({ turnId: second.turnId, prevTurnId: first.turnId });
    const switched = await decoded(await app.request(game.url + '/branches/switch', json('POST', { nodeId: game.root })), 'POST /api/saves/:id/branches/switch');
    expect(switched.state.clock.shichen).toBe(0);
  } finally { runtime.dispose(); }
});

it('supports connected disconnect and replay across completion, and only explicit abort stops generation', async () => {
  const firstProvider = providerStream();
  const secondProvider = providerStream();
  const firstReady = Promise.withResolvers<void>();
  const transportSignals: (AbortSignal | null | undefined)[] = [];
  const fetch = vi.fn<ModelFetch>(async (_url, init) => {
    const body = JSON.parse(String(init.body));
    if (!body.stream) return frontModelJson(body.response_format?.json_schema.name) ?? new Response(null, { status: 401 });
    transportSignals.push(init.signal);
    if (transportSignals.length === 1) firstReady.resolve();
    return (transportSignals.length === 1 ? firstProvider : secondProvider).response;
  });
  const runtime = setup(fetch, { heartbeatMs: 20 });
  const { app, engine } = runtime;
  try {
    const nextData = async (reader: ReadableStreamDefaultReader<Uint8Array>) => {
      let frame = await nextTurn(reader);
      while (frame.event === 'heartbeat') {
        expect(frame.data.at).toBe(stamp);
        frame = await nextTurn(reader);
      }
      return frame;
    };
    const { root, url } = await makeSave(app, 'sandbox');
    const create = async (headNodeId: string) => decoded(await app.request(url + '/turns', json('POST', {
      headNodeId, input: '我在廊下添了一盏灯。',
    })), 'POST /api/saves/:id/turns');
    const first = await create(root);
    const path = streamPath(first.turnId);
    const disconnect = new AbortController();
    const connected = await app.request(path, { signal: disconnect.signal });
    expect(connected.status).toBe(200);
    expect(connected.headers.get('cache-control')).toContain('no-transform');
    const reader = connected.body!.getReader();
    expect((await nextData(reader)).event).toBe('verdict');
    const heartbeat = await nextTurn(reader);
    expect(heartbeat).toEqual({ event: 'heartbeat', data: { at: stamp } });
    await firstReady.promise;
    expect(transportSignals).toHaveLength(1);
    firstProvider.token('水面起了细波，');
    const token = await nextData(reader);
    if (token.event !== 'token') throw new Error('Expected connected token');
    disconnect.abort();
    // Closing a stream may still release one already-buffered heartbeat.
    const remaining = await reader.read();
    if (!remaining.done) {
      expect(new TextDecoder().decode(remaining.value)).toMatch(/^event: heartbeat\n/u);
      expect((await reader.read()).done).toBe(true);
    }
    expect(transportSignals[0]?.aborted).toBe(false);

    const reopened = await app.request(path, { headers: { 'Last-Event-ID': token.id } });
    firstProvider.token('她替来客稳稳地撑了伞。');
    firstProvider.done();
    const recovered = await turnEvents(reopened);
    expect(recovered.filter(({ event }) => event === 'token').map(({ data }) => data)).toEqual([{ delta: '她替来客稳稳地撑了伞。' }]);
    expect(recovered.some((event) => 'id' in event && event.id === token.id)).toBe(false);
    const finished = done(recovered);
    await engine.waitForTurn(first.turnId);
    await rejected(await app.request(path, { headers: { 'Last-Event-ID': '999' } }), 400, 'INVALID_CURSOR');
    expect((await app.request(path, { headers: { 'Last-Event-ID': finished.id } })).status).toBe(204);
    expect(done(await turnEvents(await app.request(path))).id).toBe(finished.id);

    const second = await create(finished.data.nodeId);
    const abortPath = streamPath(second.turnId);
    const a = (await app.request(abortPath)).body!.getReader();
    const b = (await app.request(abortPath)).body!.getReader();
    expect((await nextData(a)).event).toBe('verdict');
    expect((await nextData(b)).event).toBe('verdict');
    secondProvider.token('月影移到石阶上。');
    let latest = await nextTurn(b);
    while (latest.event === 'heartbeat') latest = await nextTurn(b);
    expect(latest).toMatchObject({ event: 'token', data: { delta: '月影移到石阶上。' } });
    await a.cancel();
    expect(transportSignals[1]?.aborted).toBe(false);
    await decoded(await app.request('/api/turns/' + second.turnId + '/abort', { method: 'POST' }), 'POST /api/turns/:turnId/abort');
    const after: TurnStreamEvent[] = [];
    while (after.at(-1)?.event !== 'done') after.push(await nextTurn(b));
    const aborted = done(after);
    expect(aborted.data.status).toBe('aborted');
    expect(transportSignals[1]?.aborted).toBe(true);
    expect((await b.read()).done).toBe(true);
    await engine.waitForTurn(second.turnId);

    const called = fetch.mock.calls.length;
    expect(transportSignals).toHaveLength(2);
    runtime.close();
    const restarted = createRuntime({ dataDirectory: runtime.path, clock, fetch, dev: false });
    try {
      const replay = await turnEvents(await restarted.app.request(abortPath, { headers: { 'Last-Event-ID': '1' } }));
      expect(done(replay)).toEqual(aborted);
      expect(replay.some((event) => event.event === 'verdict')).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(called);
    } finally { restarted.close(); }
  } finally { runtime.dispose(); }
});

it('forwards real job and jade events, detects a world publication, and rejects sealed operations', async () => {
  const fetch = vi.fn<ModelFetch>(async () => prose(answer));
  const runtime = setup(fetch, { lorePollMs: 15, seasonPlugin: { steps: [{ id: 'offline-season', run: () => ({}) }] } });
  const { app, engine } = runtime;
  try {
    const game = await makeSave(app, 'formal');
    const sandbox = await makeSave(app, 'sandbox', '试剑验收档');
    const dial = await decoded(await app.request(sandbox.url + '/sandbox/dial', json('POST', { seasons: 1 })), 'POST /api/saves/:id/sandbox/dial');
    expect(dial.clock.seasonIndex).toBe(1);
    await rejected(await app.request(game.url + '/sandbox/dial', json('POST', { seasons: 1 })), 403, 'FORMAL_NO_DIAL');

    const active = await decoded(await app.request(game.url + '/turns', json('POST', { headNodeId: game.root, input: '我来照看渡口。' })), 'POST /api/saves/:id/turns');
    const reply = done(await turnEvents(await app.request(streamPath(active.turnId))));
    await engine.waitForTurn(active.turnId);

    const response = await app.request('/api/events');
    expect(response.headers.get('cache-control')).toContain('no-store');
    const global = response.body!.getReader();
    expect(await nextGlobal(global)).toEqual({ event: 'lore_revision', data: { loreRevision: 1 } });
    engine.beginOnline(game.saveId); // Client presence is a service API, not an extra REST route.
    const queued = engine.queueJade(game.saveId, { sender: npcId, threadId: 'ferry', content: '廊下的灯我替你添了油。' });
    expect(await nextGlobal(global)).toMatchObject({ event: 'jade', data: {
      id: queued.id, sender: npcId, threadId: 'ferry', seasonIndex: 0, content: '廊下的灯我替你添了油。',
    } });
    const advance = await decoded(await app.request(game.url + '/season/advance', { method: 'POST' }), 'POST /api/saves/:id/season/advance');
    if (!('jobId' in advance)) throw new Error('Expected a season job');
    expect(await engine.waitForSeasonJob(game.saveId, advance.jobId)).toBe('committed');
    const jobs = [], updates = [];
    for (let i = 0; i < 7; i++) {
      const event = await nextGlobal(global);
      if (event.event === 'state_updated' || event.event === 'summary_updated') {
        expect(event.data.saveId).toBe(game.saveId);
        expect(event.data.headNodeId).toBe(event.event === 'state_updated' ? reply.data.nodeId : engine.save(game.saveId).activeHead);
        updates.push(event.event);
        continue;
      }
      if (event.event !== 'job_progress') throw new Error('Expected a typed job event');
      expect(event.data.jobId).toBe(advance.jobId);
      jobs.push(event.data.status);
    }
    expect(updates).toEqual(['state_updated', 'summary_updated']);
    expect(jobs).toEqual(['pending', 'running', 'running', 'awaiting_commit', 'committed']);
    const locked = await decoded(await app.request(game.url + '/season/advance', { method: 'POST' }), 'POST /api/saves/:id/season/advance');
    expect(locked).toMatchObject({ locked: true, reason: 'daily_quota' });
    await rejected(await app.request('/api/nodes/' + reply.data.nodeId + '/swipe', { method: 'POST' }), 409, 'SEALED');
    await rejected(await app.request('/api/nodes/' + reply.data.nodeId + '/edit', json('POST', { text: answer })), 409, 'SEALED');
    await rejected(await app.request(game.url + '/branches/switch', json('POST', { nodeId: reply.data.nodeId })), 409, 'SEALED');

    const publisher = openWritableDb(runtime.file);
    try {
      publishSeedBundle(publisher, { entries: [rumor('demo.lore.published', '芦苇灯笼')], lore_relations: [], canon_facts: [] });
    } finally { publisher.close(); }
    expect(await nextGlobal(global)).toEqual({ event: 'lore_revision', data: { loreRevision: 2 } });
    runtime.close();
    expect((await global.read()).done).toBe(true);
    await rejected(await app.request('/api/health'), 503, 'UNAVAILABLE');
  } finally { runtime.dispose(); }
});

it('does not expose provider diagnostics through terminal SSE error replay', async () => {
  const fetch = vi.fn<ModelFetch>(async () => Response.json({ error: { message: 'auth failure ' + marker } }, { status: 401 }));
  const runtime = setup(fetch);
  try {
    const game = await makeSave(runtime.app, 'sandbox');
    const turn = await decoded(await runtime.app.request(game.url + '/turns', json('POST', { headNodeId: game.root, input: '我点灯等雨。' })), 'POST /api/saves/:id/turns');
    const response = await runtime.app.request(streamPath(turn.turnId));
    const [events, wire] = await Promise.all([turnEvents(response.clone()), response.text()]);
    expect(wire).not.toMatch(/auth failure|offline-key-not-for-output/u);
    const error = events.at(-1);
    expect(error).toMatchObject({ event: 'error', data: { code: 'UPSTREAM_AUTH' } });
    if (!error || !('id' in error)) throw new Error('Expected a persisted error ID');
    expect((await runtime.app.request(streamPath(turn.turnId), { headers: { 'Last-Event-ID': error.id } })).status).toBe(204);
    await rejected(await runtime.app.request(streamPath('no-such-turn')), 404, 'NOT_FOUND');
  } finally { runtime.dispose(); }
});
