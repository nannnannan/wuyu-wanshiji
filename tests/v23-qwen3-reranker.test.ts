import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { activate, seedDraw } from '../apps/server/src/context/activate/index.ts';
import type { ActivationResult } from '../apps/server/src/context/activate/index.ts';
import { assembleContext } from '../apps/server/src/context/index.ts';
import {
  buildPublicEmbeddingText, computeEmbeddingTextHash, DEFAULT_RERANK_INSTRUCTION, DEFAULT_VECTOR_QUERY_INSTRUCTION,
  formatVectorQueryInput, readVectorIndex, shouldRequestEmbeddingDimensions,
} from '../apps/server/src/domain/lore/read/index.ts';
import type { VectorOutcome } from '../apps/server/src/domain/lore/read/index.ts';
import { DEFAULT_EMBEDDING_DIM, DEFAULT_EMBEDDING_MODEL, runWorldEmbed } from '../apps/server/src/domain/lore/repository.ts';
import { createWorldReranker, createWorldVectorRecall } from '../apps/server/src/engine/gateway/index.ts';
import { CapsStore, ModelRouter, RouterError } from '../apps/server/src/infra/router/index.ts';
import type { ModelFetch, RouterOptions } from '../apps/server/src/infra/router/index.ts';
import { ContextConfigSchema, InspectorSnapshotSchema } from '../packages/shared/src/index.ts';
import type { SeedBundleInput } from '../packages/shared/src/index.ts';
import { defaultCleaner, makeReq, makeSnap, openFixture, pathTurns, rumor } from './context-fixture.ts';

type Entry = SeedBundleInput['entries'][number];
type Relations = NonNullable<SeedBundleInput['lore_relations']>;
const rerankModel = 'Qwen/Qwen3-Reranker-8B';
const baseUrl = 'https://rerank.fixture.invalid/v1';
const channel = { id: 'v23-offline', kind: 'openai_compat' as const, baseUrl, minDispatchGapMs: 0, models: [rerankModel] };
const vectorQuery = { text: '想找个补过旧潮簿的人', region: 'dongcang', profile: 'narrator', visibility: 1 } as const;

const routerFor = (fetch: ModelFetch, options: Partial<RouterOptions> = {}) => new ModelRouter({
  channels: [channel], caps: new CapsStore({ overrideFile: false }), sleep: async () => {}, fetch, ...options,
});
const fixture = (entries: Entry[], lore_relations: Relations = []) => openFixture({ entries, lore_relations, canon_facts: [] });
const row = (result: ActivationResult, id: string) => result.candidates.find((candidate) => candidate.id === id);
const npc = (id: string, title: string): Extract<Entry, { category: 'npc_core' }> => ({
  ...rumor(id, title), category: 'npc_core', body_json: {
    appearance: '袖边有一针补线', obsession: '辨清每一处改笔', habit: '留灯', tenderness: '把湿卷一页页揭开',
    boundary: '不私改账簿', voice: ['坐。', '等一会儿。', '纸给我。'], arc: '补齐潮簿',
  },
});
const adventure = (id: string, title: string, group: string): Extract<Entry, { category: 'event_adventure' }> => ({
  ...rumor(id, title, { group_key: group }), category: 'event_adventure',
  body_json: { portals: ['夜渡'], trigger: '桥灯初亮', beats: ['听更'], choices: [], consequence: '相约复审' },
});
const requestBody = (init: RequestInit) => JSON.parse(String(init.body)) as Record<string, unknown>;
const rerankBody = (init: RequestInit) => requestBody(init) as {
  model: string; query: string; documents: string[]; instruction?: string; top_n: number; return_documents: boolean;
};
const scored = (documents: readonly string[], score: (doc: string) => number) => Response.json({
  results: documents.map((doc, index) => ({ index, relevance_score: score(doc) })),
});
const titleOf = (doc: string) => doc.split('\n')[0]!.slice('标题：'.length);

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it('Case 1: wraps Qwen3-Embedding queries with English Instruct+Query while keeping non-Qwen3 and document texts raw', async () => {
  const entry = rumor('v23.embedding', '潮簿修补', { activation: 'vector_only' });
  const f = fixture([entry]);
  try {
    const body = { ...entry, keys: entry.keys ?? [] };
    const publicText = buildPublicEmbeddingText(body);
    expect(publicText).toMatch(/^标题：潮簿修补\n分类：.+\n别名：潮簿修补\n特征：渡工｜茶棚传闻｜换篙\n摘/u);
    expect(publicText).not.toContain('Instruct:');
    expect(computeEmbeddingTextHash(publicText)).toBe('v22:' + createHash('sha256').update(publicText).digest('hex'));
    expect(DEFAULT_VECTOR_QUERY_INSTRUCTION).toMatch(/^Given a player action or dialogue in a xianxia cultivation RPG, retrieve /u);
    const vx = 'Qwen/Qwen3-VL-Embedding-8B';
    const bodies: Record<string, unknown>[] = [];
    const models = [DEFAULT_EMBEDDING_MODEL, vx, 'fixture-embed'];
    const router = routerFor(async (url, init) => {
      expect(url).toBe(baseUrl + '/embeddings');
      bodies.push(requestBody(init));
      return Response.json({ data: [{ embedding: [1, 0] }] });
    }, { channels: [{ ...channel, models }] });
    const recall = createWorldVectorRecall(f.db, router, undefined,
      { queryInstruction: () => router.contextSettings()?.vectorQueryInstruction });
    for (const model of models) {
      await runWorldEmbed({ worldFile: f.file, model, dim: 2, sendDimensions: false, embedBatch: async (texts) => {
        expect(texts).toEqual([publicText]);
        return [[1, 0]];
      } });
      await expect(recall(vectorQuery, f.view)).resolves.toEqual({ status: 'ok', hits: [{ id: entry.id, raw: 1 }] });
      await recall(vectorQuery, f.view);
    }
    const query = vectorQuery.text;
    const wrapped = 'Instruct: ' + DEFAULT_VECTOR_QUERY_INSTRUCTION + '\nQuery: ' + query;
    expect(bodies).toEqual([
      { model: DEFAULT_EMBEDDING_MODEL, input: wrapped }, { model: vx, input: wrapped }, { model: 'fixture-embed', input: query },
    ]);

    const instruction = 'Retrieve a scene where someone restores tide records.';
    router.updateSettings({ context: ContextConfigSchema.parse({ vectorQueryInstruction: '  ' + instruction + '  ' }) });
    expect(await recall(vectorQuery, f.view)).toEqual({ status: 'ok', hits: [{ id: entry.id, raw: 1 }] });
    expect(bodies.at(-1)).toEqual({ model: 'fixture-embed', input: 'Instruct: ' + instruction + '\nQuery: ' + query });
    expect(bodies).toHaveLength(4);
    router.updateSettings({ context: ContextConfigSchema.parse({ vectorQueryInstruction: 'Look for a witness to the tide.' }) });
    await recall(vectorQuery, f.view);
    expect(bodies).toHaveLength(5);
    expect(bodies.at(-1)?.input).toBe('Instruct: Look for a witness to the tide.\nQuery: ' + query);
  } finally { f.close(); }
});

it('Case 2: routes POST /v1/rerank, auto-discovers Qwen3-Reranker-8B, strips unsupported instruction on 400, and sanitizes errors', async () => {
  const entry = rumor('v23.router', '渡痕记');
  const f = fixture([entry]);
  const echoed = 'offline-only-reflected-credential';
  vi.stubEnv('WUYU_V23_TEST_REFLECTION', echoed);
  const requests: Array<{ url: string; method: string | undefined; body: ReturnType<typeof rerankBody> }> = [];
  const unordered = [{ index: 0, relevance_score: 0.0208 }, { index: 1, relevance_score: 0.9956 }];
  let results = unordered;
  let rejectAuth = false;
  const fetch = vi.fn<ModelFetch>(async (url, init) => {
    const body = rerankBody(init);
    requests.push({ url, method: init.method, body });
    if (rejectAuth) return Response.json({ error: { message: new Headers(init.headers).get('authorization') } }, { status: 401 });
    if (body.instruction) return new Response('unknown parameter: instruction (' + echoed + ')', { status: 400 });
    // Preserve NaN in the malformed fixture so the parser sees the numeric case.
    return Object.assign(new Response(), { json: async () => ({ results }) });
  });
  try {
    const disabled = routerFor(fetch, { channels: [{ ...channel, models: ['chat', DEFAULT_EMBEDDING_MODEL, 'fixture-embed'] }] });
    expect(disabled.rerankTarget()).toBeUndefined();
    expect(await createWorldReranker(disabled)({ text: '找旧簿', candidateIds: [entry.id] }, f.view))
      .toEqual({ status: 'disabled', scores: {} });
    expect(fetch).not.toHaveBeenCalled();

    const caps = new CapsStore({ overrideFile: false });
    const genericModel = 'fixture-reranker';
    const router = routerFor(fetch, { caps, channels: [
      { ...channel, id: 'generic', models: [genericModel] },
      { id: 'not-compatible', kind: 'gemini', models: [rerankModel] },
      { ...channel, apiKeyRef: 'env:WUYU_V23_TEST_REFLECTION' },
    ] });
    const target = router.rerankTarget()!;
    expect(target).toMatchObject({ channel: channel.id, model: rerankModel });
    expect(router.rerankTarget(undefined, 'generic')?.model).toBe(genericModel);
    expect(router.rerankTarget('missing-model')).toBeUndefined();
    router.updateSettings({ context: ContextConfigSchema.parse({ rerankModel: genericModel }) });
    expect(router.rerankTarget()?.model).toBe(genericModel);
    expect(router.rerankTarget(rerankModel)?.channel).toBe(channel.id);
    const query = '找旧簿';
    const documents = ['闲谈', '潮簿'];
    const body = { model: rerankModel, query, documents, top_n: 2, return_documents: false };
    expect(await router.rerank(query, documents, target, { instruction: DEFAULT_RERANK_INSTRUCTION })).toEqual([
      { index: 1, relevanceScore: 0.9956 }, { index: 0, relevanceScore: 0.0208 },
    ]);
    expect(requests).toEqual([
      { url: baseUrl + '/rerank', method: 'POST', body: { ...body, instruction: DEFAULT_RERANK_INSTRUCTION } },
      { url: baseUrl + '/rerank', method: 'POST', body },
    ]);
    expect(caps.resolve(target).disabled).toContain('instruction');
    for (const bad of [
      [{ index: 2, relevance_score: 0.8 }],
      [{ index: 1, relevance_score: 0.8 }, { index: 1, relevance_score: 0.3 }],
      [{ index: 0, relevance_score: NaN }],
      [{ index: 0.5, relevance_score: 0.5 }],
    ]) {
      results = bad;
      await expect(router.rerank(query, documents, target)).rejects.toMatchObject({ name: 'RouterError', kind: 'parse' });
    }
    rejectAuth = true;
    const failure: unknown = await router.rerank(query, documents, target).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RouterError);
    expect(failure).toMatchObject({ kind: 'auth', details: { status: 401 } });
    expect(String(failure) + JSON.stringify(failure)).not.toContain(echoed);
    expect(await router.rerank('', [], target)).toEqual([]);
    await expect(router.rerank('   ', documents, target)).rejects.toMatchObject({ kind: 'param' });
    expect(fetch).toHaveBeenCalledTimes(7);
  } finally { f.close(); }
});

it('Case 3: promotes high-relevance heroine (0.9956) to #1, suppresses lexical noise (0.0208), resolves group ties, and protects causal graph bridges', async () => {
  const heroine = { ...npc('v23.heroine', '宋循溪'), activation: 'vector_only' as const };
  const noise = rumor('v23.noise', '滩地杂录', { priority: 100, keys: [{ key: '核潮账', kind: 'alias' }] });
  const group = 'adv_slot:loc.v23.river';
  const good = adventure('v23.adventure.a', '点灯辨墨', group);
  const bad = adventure('v23.adventure.b', '给竹篓换绳', group);
  const bridge = npc('v23.bridge', '石记工');
  const secondRoot = rumor('v23.second-root', '潮信摘页', { activation: 'vector_only' });
  const converged = npc('v23.converged', '顾青砚');
  const f = fixture([heroine, noise, good, bad, bridge, secondRoot, converged], [
    { src: heroine.id, dst: good.id, rel: 'seeds_event' }, { src: heroine.id, dst: bad.id, rel: 'seeds_event' },
    { src: good.id, dst: bridge.id, rel: 'involves_actor' }, { src: heroine.id, dst: converged.id, rel: 'involves_actor' },
    { src: secondRoot.id, dst: converged.id, rel: 'involves_actor' },
  ]);
  try {
    const snap = makeSnap(f.view.revision);
    const seed = Array.from({ length: 64 }, (_, i) => i).find((i) => seedDraw(i, group) >= 0.5)!;
    const req = makeReq(snap, '想找个能陪我核潮账的人，慢慢认几个字', { seed });
    const frozenVector: VectorOutcome = { status: 'ok', hits: [{ id: heroine.id, raw: 0.90 }, { id: secondRoot.id, raw: 0.60 }] };
    const baseline = await activate(req, snap, f.view, { frozenVector });
    expect(row(baseline, heroine.id)).toMatchObject({ tier: 3, hits: [{ channel: 'vector', raw: 0.90, detail: 'cosine' }] });
    expect(row(baseline, noise.id)).toMatchObject({ primary: false, tier: 1 });
    expect(baseline.groups).toEqual([{ key: group, winner: bad.id, rule: 'seeded_weighted', losers: [good.id] }]);
    const relevances = [
      [heroine, 0.9956], [noise, 0.0208], [good, 0.91], [bad, 0.0208], [bridge, 0.03], [converged, 0.03], [secondRoot, 0.1],
    ] as const;
    const byTitle = new Map(relevances.map(([entry, score]): [string, number] => [entry.title, score]));
    const fetch = vi.fn<ModelFetch>(async (_url, init) => scored(rerankBody(init).documents, (doc) => byTitle.get(titleOf(doc))!));
    const reranker = createWorldReranker(routerFor(fetch));
    const result = await activate(req, snap, f.view, { frozenVector, reranker });
    expect(result.rerank).toBe('ok');
    expect(result.ranked[0]).toMatchObject({ id: heroine.id, tier: 1 });
    expect(result.ranked[0]!.score).toBeCloseTo(row(baseline, heroine.id)!.score * (0.475 + 1.525 * 0.9956) + 0.22 * 0.9956, 10);
    expect(result.groups).toEqual([{ key: group, winner: good.id, rule: 'score', losers: [bad.id] }]);
    expect(row(result, noise.id)).toMatchObject({ tier: 3, score: expect.any(Number) });
    expect(row(result, noise.id)!.score).toBeLessThan(row(baseline, noise.id)!.score);
    expect(row(result, bridge.id)).toMatchObject({ tier: 2,
      hits: expect.arrayContaining([expect.objectContaining({ channel: 'relation', detail: 'ppr_h2:involves_actor←' + good.id })]),
    });
    expect(row(result, bridge.id)!.score).toBeCloseTo(row(baseline, bridge.id)!.score * 0.62, 10);
    expect(row(result, converged.id)!.score).toBeCloseTo(row(baseline, converged.id)!.score * 0.78, 10);
    expect(result.ranked.findIndex(({ id }) => id === bridge.id)).toBeLessThan(result.ranked.findIndex(({ id }) => id === noise.id));
    expect(fetch).toHaveBeenCalledTimes(1);
    const frozenRerank = { status: 'ok' as const, scores: Object.fromEntries(relevances.map(([entry, score]) => [entry.id, score])) };
    await expect(activate(req, snap, f.view, { frozenVector, frozenRerank, reranker })).resolves.toEqual(result);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally { f.close(); }
});

it('Case 4: strictly protects Tier 0 bindings, primary title matches, and sticky cards from rerank demotion', async () => {
  const constant = rumor('v23.constant', '堂正公约', { activation: 'constant', region: 'global' });
  const location: Entry = { ...rumor('v23.location', '望汛镇'), category: 'location_city',
    body_json: { landscape: '临水', landmarks: [], livelihoods: ['摆渡'], hospitality: '递凳' } };
  const actor = npc('v23.actor', '虞春生');
  const focus = rumor('v23.focus', '验印台');
  const art: Entry = { ...rumor('v23.art', '拂纸法'), category: 'art_technique',
    body_json: { path: 'neutral', entryRealm: 'lianqi', effects: ['去尘'], practice: '理顺卷面', risks: [] } };
  const primary = rumor('v23.primary', '引泉契');
  const sticky = rumor('v23.sticky', '折纸鸢', { timed_json: { stickyTurns: 2 } });
  const outside = rumor('v23.outside', '湿纹样', { activation: 'vector_only' });
  const bindings = [[constant, 'constant'], [location, 'location'], [actor, 'scene_npc'], [focus, 'focus_entry'], [art, 'learned_art']] as const;
  const f = fixture([...bindings.map(([entry]) => entry), primary, sticky, outside]);
  try {
    const base = makeSnap(f.view.revision);
    const path = pathTurns(1);
    const snap = { ...base, path, headNodeId: 'a1', sceneSummary: '  镇口灯亮了。  ',
      turnActivations: [{ userNodeId: 'u1', outputNodeId: 'a1', loreId: sticky.id, granularity: 2 as const, seasonIndex: 3 }],
      state: { ...base.state, scene: { ...base.state.scene, locationId: location.id, npcIds: [actor.id] },
        player: { ...base.state.player, arts: [{ id: art.id, mastery: 1 }] } } };
    const req = makeReq(snap, '  查引泉契  ', { focus: { entryIds: [focus.id] } });
    const frozenVector: VectorOutcome = { status: 'ok', hits: [{ id: outside.id, raw: 0.64 }] };
    const baseline = await activate(req, snap, f.view, { frozenVector });
    const fetch = vi.fn<ModelFetch>(async (_url, init) => scored(rerankBody(init).documents, () => 0.001));
    const reranker = createWorldReranker(routerFor(fetch));
    const result = await activate(req, snap, f.view, {
      frozenVector, reranker, rerankTopK: 2, rerankInstruction: 'Judge only direct relevance.',
    });
    expect(result.rerank).toBe('ok');
    const body = rerankBody(fetch.mock.calls[0]![1]);
    expect(body.documents.map(titleOf).sort()).toEqual([primary.title, sticky.title].sort());
    expect(body).toMatchObject({ query: '查引泉契\n镇口灯亮了。', top_n: 2, instruction: 'Judge only direct relevance.' });
    expect(result.ranked.slice(0, bindings.length).map(({ id }) => id).sort()).toEqual(bindings.map(([entry]) => entry.id).sort());
    for (const [entry, detail] of bindings) {
      expect(row(result, entry.id)).toMatchObject({ tier: 0, score: row(baseline, entry.id)!.score,
        hits: expect.arrayContaining([expect.objectContaining({ detail })]) });
    }
    expect(row(result, primary.id)).toMatchObject({ tier: 1, primary: true, score: row(baseline, primary.id)!.score, allowed: true });
    expect(row(result, sticky.id)).toMatchObject({ tier: 1, sticky: true, score: row(baseline, sticky.id)!.score, allowed: true });
    expect(row(result, outside.id)).toEqual(row(baseline, outside.id));
    const boosted = await activate(req, snap, f.view, { frozenVector, rerankTopK: 2, frozenRerank: { status: 'ok', scores: {
      [primary.id]: 0.9, [sticky.id]: 0.9, [outside.id]: 1, [constant.id]: 0,
    } } });
    for (const id of [primary.id, sticky.id]) {
      expect(row(boosted, id)?.tier).toBe(1);
      expect(row(boosted, id)!.score).toBeGreaterThan(row(baseline, id)!.score);
    }
    expect(row(boosted, outside.id)).toEqual(row(baseline, outside.id));
    expect(row(boosted, constant.id)).toEqual(row(baseline, constant.id));
    expect((await activate({ ...req, profile: 'tiandao_judge' }, snap, f.view, { reranker })).rerank).toBe('disabled');
    expect((await activate({ ...req, input: '   ' }, snap, f.view, { reranker })).rerank).toBe('disabled');
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally { f.close(); }
});

it('Case 5: aborts stalled rerank at 1500 ms and falls back 100% losslessly on timeout or HTTP 500', async () => {
  const key = 'adv_slot:loc.v23.scroll';
  const alternatives = [
    { ...adventure('v23.stall.a', '廊下听汛', key), keys: [{ key: '潮图', kind: 'alias' as const }] },
    { ...adventure('v23.stall.b', '井栏挂纸', key), keys: [{ key: '潮图', kind: 'alias' as const }] },
  ];
  const f = fixture(alternatives);
  vi.useFakeTimers();
  try {
    const snap = makeSnap(f.view.revision);
    const req = makeReq(snap, '我来翻潮图');
    const baseline = await activate(req, snap, f.view);
    expect(baseline.groups).toHaveLength(1);
    let pendingSignal: AbortSignal | null | undefined;
    let late: (res: Response) => void = () => {};
    const stalledFetch = vi.fn<ModelFetch>((_url, init) => {
      pendingSignal = init.signal;
      return new Promise((resolve) => { late = resolve; });
    });
    const stalled = createWorldReranker(routerFor(stalledFetch));
    let finished = false;
    const pending = activate(req, snap, f.view, { reranker: stalled }).finally(() => { finished = true; });
    await vi.advanceTimersByTimeAsync(1_499);
    expect(pendingSignal?.aborted).toBe(false);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(pendingSignal?.aborted).toBe(true);
    expect(await pending).toEqual({ ...baseline, rerank: 'timeout' });
    late(scored(alternatives.map(({ title }) => title), () => 1));
    expect(await activate(req, snap, f.index.view(), { reranker: stalled })).toEqual({ ...baseline, rerank: 'timeout' });
    expect(stalledFetch).toHaveBeenCalledTimes(1);
    vi.useRealTimers();

    for (const failure of ['HTTP 500', 'offline']) {
      const fetch = vi.fn<ModelFetch>(async () => {
        if (failure === 'offline') throw new Error('offline fixture');
        return Response.json({ error: { message: 'fixture server failed' } }, { status: 500 });
      });
      expect(await activate(req, snap, f.view, { reranker: createWorldReranker(routerFor(fetch)) }))
        .toEqual({ ...baseline, rerank: 'unavailable' });
      expect(fetch).toHaveBeenCalled();
    }
  } finally { f.close(); }
});

it('Case 6: sends zero bytes of content_secret even when unlocked and reuses the in-process LRU cache on replay', async () => {
  const secret = '密辛测试独标：私页的暗号绝不外送';
  const nonPublicField = '拒入公开摘录的编辑用边界';
  const regex = '仅供匹配(?:暗记|暗语)';
  const character = npc('v23.keeper', '任澄簿');
  const entry = { ...character, content_secret: secret,
    secret_gate: { flags: ['v23.unlocked'], relationMin: 'jiaoxin' as const, profiles: ['narrator' as const] },
    content_core: '她掌灯核对旧页。[[ref:v23.keeper]] ' + '🪶'.repeat(400),
    body_json: { ...character.body_json, boundary: nonPublicField, uniquenessTag: '渡簿修补者' },
    keys: [...character.keys ?? [], { key: regex, kind: 'regex' as const }] };
  const f = fixture([entry]);
  try {
    const base = makeSnap(f.view.revision);
    const snap = { ...base, flags: { 'v23.unlocked': true },
      state: { ...base.state, relations: [{ a: 'player', b: entry.id, stage: 'jiaoxin' as const }] } };
    expect(f.view.secretUnlocked(entry.id, snap, 'narrator')).toBe(true);
    const req = makeReq(snap, '请任澄簿看一眼旧页');
    const fetch = vi.fn<ModelFetch>(async (_url, init) => scored(rerankBody(init).documents, () => 0.9956));
    const reranker = createWorldReranker(routerFor(fetch));
    const context = { cleaner: defaultCleaner(), z1Core: '守时守诺。', reranker };
    const first = await assembleContext(req, snap, { ...context, lore: f.view });
    const replay = await assembleContext(req, snap, { ...context, lore: f.index.view() });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(replay.contextHash).toBe(first.contextHash);
    for (const result of [first, replay]) {
      expect(InspectorSnapshotSchema.parse(result.inspector).rerank).toBe('ok');
    }
    const wire = rerankBody(fetch.mock.calls[0]![1]);
    expect(wire.documents).toHaveLength(1);
    expect(wire.documents[0]).toContain(entry.title);
    expect(wire.documents[0]).toContain('渡簿修补者');
    expect(wire.documents[0]).toContain('🪶'.repeat(400));
    for (const excluded of [secret, nonPublicField, regex, '[[ref:']) expect(JSON.stringify(wire)).not.toContain(excluded);

    const overlay = f.index.view({ dynamic: [{ id: entry.id, category: entry.category, region: entry.region, title: entry.title,
      keys: [entry.title], summary_compact: '她今夜换柜记潮。', content_core: '新柜灯下只留整理好的纸页。' }] });
    await reranker({ text: wire.query, candidateIds: [entry.id] }, overlay);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(rerankBody(fetch.mock.calls[1]![1]).documents[0]).toContain('她今夜换柜记潮。');
  } finally { f.close(); }
});

it('Case 7: defaults world:embed to native 4096 dimensions without sending dimensions for Qwen3-Embedding-8B', async () => {
  expect(DEFAULT_EMBEDDING_DIM).toBe(4096);
  const f = fixture([
    rumor('v23.target', '抄录潮位', { activation: 'vector_only' }),
    rumor('v23.other', '收拢短篙', { activation: 'vector_only' }),
  ]);
  try {
    const vector = (axis: number) => Array.from({ length: 4096 }, (_, i) => Number(i === axis));
    const report = await runWorldEmbed({ worldFile: f.file, model: DEFAULT_EMBEDDING_MODEL, dim: DEFAULT_EMBEDDING_DIM,
      embedBatch: async (texts) => texts.map((text) => vector(text.includes('抄录潮位') ? 0 : 1)) });
    expect(report).toMatchObject({ dim: 4096, sendDimensions: false, embeddedViaApi: 2 });
    expect(f.db.all('SELECT dim, length(vec) AS bytes FROM lore_embeddings ORDER BY entry_id'))
      .toEqual([{ dim: 4096, bytes: 16_384 }, { dim: 4096, bytes: 16_384 }]);
    expect(f.db.all("SELECT key, value FROM meta WHERE key IN ('embedding_dim', 'embedding_send_dim') ORDER BY key")).toEqual([
      { key: 'embedding_dim', value: '4096' }, { key: 'embedding_send_dim', value: '0' },
    ]);
    expect(readVectorIndex(f.db)?.requestDimensions).toBeUndefined();
    expect(shouldRequestEmbeddingDimensions(DEFAULT_EMBEDDING_MODEL, undefined, 4096)).toBe(false);
    expect(shouldRequestEmbeddingDimensions(DEFAULT_EMBEDDING_MODEL, '1', 4096)).toBe(true);
    expect(shouldRequestEmbeddingDimensions(DEFAULT_EMBEDDING_MODEL, undefined, 1024)).toBe(true);
    const fetch = vi.fn<ModelFetch>(async (_url, _init) => Response.json({ data: [{ embedding: vector(0) }] }));
    const recall = createWorldVectorRecall(f.db, routerFor(fetch, { channels: [{ ...channel, models: [DEFAULT_EMBEDDING_MODEL] }] }));
    expect(await recall(vectorQuery, f.view)).toEqual({ status: 'ok', hits: [{ id: 'v23.target', raw: 1 }] });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(baseUrl + '/embeddings');
    expect(requestBody(init)).toEqual({
      model: DEFAULT_EMBEDDING_MODEL, input: formatVectorQueryInput(DEFAULT_EMBEDDING_MODEL, vectorQuery.text),
    });
    expect(requestBody(init).input).toMatch(/^Instruct: .+\nQuery: /u);
  } finally { f.close(); }
});

it('Case 8: budgets feature tags inside finite rerank windows without squeezing out summary, core prose, B20 uniquenessTag, or B22 portals', () => {
  const longCore = '青石巷口早市热茶滚沸，旧炉火光映照着往来行客与山民的衣袖。'.repeat(12);
  const b20Doc = buildPublicEmbeddingText({
    id: 'npc.v23.budget',
    category: 'npc_core',
    title: '沈照霜',
    region: 'beihai',
    summary_compact: '北海古渡守阁女剑修，常于雪夜在石阶外备热姜茶照看远客。',
    content_core: longCore,
    keys: [{ key: '沈照霜', kind: 'primary' }, { key: '照霜剑师', kind: 'alias' }],
    body_json: {
      uniquenessTag: '雪阶留灯守渡剑师',
      tierRole: 'sect_pillar',
      obsession: '记着旧年断桥雪夜的诺言，誓要守住古渡十里风雪路不被寒煞封死。'.repeat(3),
      habit: '收剑入鞘前必先以麻布擦拭剑脊霜花并添三块耐烧松炭。'.repeat(3),
      tenderness: '见衣衫单薄的散修与渔家孩子冻红指节便顺手递去热姜茶与暖手炭笼。'.repeat(3),
      appearance: '玄青厚棉剑袍束银纹革带，发间插一支磨得温润的老梅木簪。'.repeat(3),
    },
  }, { maxCoreChars: 220, maxTotalChars: 420 });
  expect([...b20Doc].length).toBeLessThanOrEqual(420);
  expect(b20Doc).toContain('特征：雪阶留灯守渡剑师');
  expect(b20Doc).toContain('\n摘要：北海古渡守阁女剑修');
  const b20CoreIdx = b20Doc.indexOf('\n正文：');
  expect(b20CoreIdx).toBeGreaterThan(0);
  expect([...b20Doc.slice(b20CoreIdx + 4)].length).toBeGreaterThanOrEqual(80);

  const b22Doc = buildPublicEmbeddingText({
    id: 'event.v23.budget',
    category: 'event_adventure',
    title: '寒潮借舟录',
    region: 'beihai',
    summary_compact: '大潮初落时在古渡石阶拾得旧木牌，可循潮纹访得沉礁秘市。',
    content_core: longCore,
    keys: [{ key: '寒潮借舟录', kind: 'primary' }],
    body_json: {
      portals: ['雪夜古渡石阶拾得刻纹木牌', '沿退潮石堤问询老船工'],
      trigger: '北海大潮初退且风雪暂歇的亥时渡口。'.repeat(8),
      beats: ['在暗礁灯影间辨识真假渡船并守住随身干粮与暖玉符。'.repeat(6)],
    },
  }, { maxCoreChars: 220, maxTotalChars: 420 });
  expect([...b22Doc].length).toBeLessThanOrEqual(420);
  expect(b22Doc).toContain('雪夜古渡石阶拾得刻纹木牌｜沿退潮石堤问询老船工');
  expect(b22Doc).toContain('\n摘要：大潮初落时在古渡石阶拾得旧木牌');
  const b22CoreIdx = b22Doc.indexOf('\n正文：');
  expect(b22CoreIdx).toBeGreaterThan(0);
  expect([...b22Doc.slice(b22CoreIdx + 4)].length).toBeGreaterThanOrEqual(80);
});

