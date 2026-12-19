import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { activate, seedDraw } from '../apps/server/src/context/activate/index.ts';
import type { ActivationResult } from '../apps/server/src/context/activate/index.ts';
import { assembleContext } from '../apps/server/src/context/index.ts';
import { Timings } from '../apps/server/src/context/inspector/index.ts';
import { buildPublicEmbeddingText, createVectorRecall, formatVectorQueryInput, LoreIndex, VectorMatrix } from '../apps/server/src/domain/lore/read/index.ts';
import { DEFAULT_EMBEDDING_MODEL, runWorldBuild, runWorldEmbed } from '../apps/server/src/domain/lore/repository.ts';
import * as canonSource from '../apps/server/src/domain/lore/write/canon-source.ts';
import { createWorldVectorRecall } from '../apps/server/src/engine/gateway/index.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import { openReadonlyDb, openWorldMasterReadonly } from '../apps/server/src/infra/db/read/index.ts';
import type { ReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import { CapsStore, ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { ModelFetch } from '../apps/server/src/infra/router/index.ts';
import { STANDARD_RELATION_PREDICATES } from '../packages/shared/src/index.ts';
import type { ReadSnapshot, SeedBundleInput, TurnActivation } from '../packages/shared/src/index.ts';
import { defaultCleaner, makeReq, makeSnap, openFixture, pathTurns, rumor } from './context-fixture.ts';
import { tempDirectory } from './helpers.ts';

type Entry = SeedBundleInput['entries'][number];
type Relations = NonNullable<SeedBundleInput['lore_relations']>;
const channel = { id: 'offline-fixture', kind: 'openai_compat' as const, baseUrl: 'https://embedding.fixture.invalid/v1',
  models: [DEFAULT_EMBEDDING_MODEL], minDispatchGapMs: 0 };
const withCaps = () => new CapsStore({ overrideFile: false });
const privateGate = { flags: ['fixture.private'], profiles: ['narrator' as const] };
const secretText = '不可进入公开领读的霜墨暗签';
const event = (id: string, title: string): Extract<Entry, { category: 'event_adventure' }> => ({
  ...rumor(id, title), category: 'event_adventure',
  body_json: { portals: ['桥下避雨'], trigger: '旧纸潮湿', beats: ['借灯校对', '收拢书箱'], choices: [], consequence: '归还' },
});
const npc = (id: string, title: string): Extract<Entry, { category: 'npc_core' }> => ({
  ...rumor(id, title), category: 'npc_core',
  body_json: { appearance: '衣角有洗去的墨渍', obsession: '核对旧年的潮线', habit: '留灯', tenderness: '烘干卷页',
    boundary: '不许私改公账', voice: ['坐吧。', '纸夹在这里。', '等水退。'], arc: '校账',
    uniquenessTag: '唯一会辨识泥沙年纹的人', tierRole: 'rising_star', gender: 'female' },
});
const place = (id: string, title: string): Extract<Entry, { category: 'location_city' }> => ({
  ...rumor(id, title), category: 'location_city',
  body_json: { landscape: '临水', landmarks: [], livelihoods: ['收渡费'], hospitality: '给客人擦凳子' },
});
const herb = (id: string, title: string): Extract<Entry, { category: 'herb_flora' }> => ({
  ...rumor(id, title), category: 'herb_flora', body_json: { habitat: '石缝', season: '秋', nature: '温和', uses: [] },
});
const graph = (entries: Entry[], lore_relations: Relations = []) => openFixture({ entries, lore_relations, canon_facts: [] });
const row = (result: ActivationResult, id: string) => result.candidates.find((candidate) => candidate.id === id);
const relation = (result: ActivationResult, id: string) => row(result, id)?.hits.filter(({ channel }) => channel === 'relation') ?? [];
const drawIds = (result: ActivationResult) => result.ranked.filter(({ hits }) => hits.some(({ detail }) => detail === 'rumor_draw'))
  .map(({ id }) => id);
const oneVector = (id: string, cosine: number) => createVectorRecall(new VectorMatrix([
  { id, values: [cosine, Math.sqrt(1 - cosine ** 2)] },
], 2), async () => [1, 0]);
const dims1024 = Array.from({ length: 1024 }, (_, i) => i === 0 ? 1 : 0);

function inPlace(snap: ReadSnapshot, locationId: string, npcIds: string[] = []): ReadSnapshot {
  return { ...snap, state: { ...snap.state, scene: { ...snap.state.scene, locationId, npcIds } } };
}
function recorded(turn: number, loreId: string, outputNodeId = 'a' + turn, granularity: TurnActivation['granularity'] = 2): TurnActivation {
  return { userNodeId: 'u' + turn, outputNodeId, loreId, granularity, seasonIndex: 3 };
}
function withTurns(snap: ReadSnapshot, turns: number, turnActivations: TurnActivation[] = []): ReadSnapshot {
  const path = pathTurns(turns);
  return { ...snap, path, headNodeId: path.at(-1)?.id ?? snap.headNodeId, turnActivations };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('Case 1: sends Matryoshka dimensions, honors the 1500 ms deadline and falls back without losing public recall', async () => {
  const location = place('loc.v22.river', '水台镇');
  const named = herb('herb.v22.named', '绛霜草');
  const semantic = rumor('rumor.v22.semantic', '卷匣留事', { activation: 'vector_only' });
  const f = graph([location, named, semantic]);
  try {
    await runWorldEmbed({ worldFile: f.file, model: DEFAULT_EMBEDDING_MODEL, dim: 1024,
      embedBatch: async (texts) => texts.map((text) => text.includes(semantic.title) ? dims1024
        : Array.from({ length: 1024 }, (_, i) => i === 1 ? 1 : 0)) });
    vi.useFakeTimers();
    const requests = new Map<string, AbortSignal>();
    const fetch = vi.fn<ModelFetch>((url, init) => {
      expect(url).toBe(channel.baseUrl + '/embeddings');
      const body = JSON.parse(String(init.body)) as { input: string };
      expect(body).toEqual({ model: DEFAULT_EMBEDDING_MODEL, input: body.input, dimensions: 1024 });
      expect(body.input).toMatch(/^Instruct: .+\nQuery: /u);
      requests.set(body.input, init.signal!);
      if (body.input.endsWith('断网')) return Promise.reject(new Error('offline fixture'));
      if (body.input.endsWith('超时')) return new Promise<Response>(() => {});
      return new Promise((resolve) => setTimeout(() => resolve(Response.json({ data: [{ embedding: dims1024 }] })), 800));
    });
    const router = new ModelRouter({ channels: [channel], fetch, caps: withCaps(), sleep: async () => {} });
    const vector = createWorldVectorRecall(f.db, router, undefined, { timeoutMs: 1500 });
    const snap = inPlace(makeSnap(f.view.revision), location.id);
    const text = named.title + '过水台，';
    const fastReq = makeReq(snap, text + '慢响应');
    const slow = activate(fastReq, snap, f.view, { vector, vectorTimeoutMs: 1500 });
    await vi.advanceTimersByTimeAsync(799);
    expect(requests.get(formatVectorQueryInput(DEFAULT_EMBEDDING_MODEL, fastReq.input!))?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const success = await slow;
    expect(success.vector).toBe('ok');
    expect(row(success, semantic.id)?.hits).toContainEqual({ channel: 'vector', raw: 1, detail: 'cosine' });

    const fallback = async (tail: string) => {
      const req = makeReq(snap, text + tail);
      return { req, baseline: await activate(req, snap, f.view) };
    };
    const { req, baseline } = await fallback('超时');
    const pending = activate(req, snap, f.view, { vector, vectorTimeoutMs: 1500 });
    await vi.advanceTimersByTimeAsync(1499);
    expect(requests.get(formatVectorQueryInput(DEFAULT_EMBEDDING_MODEL, req.input!))?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests.get(formatVectorQueryInput(DEFAULT_EMBEDDING_MODEL, req.input!))?.aborted).toBe(true);
    expect(await pending).toEqual({ ...baseline, vector: 'timeout' });
    expect(row(baseline, named.id)?.hits.some(({ channel }) => channel === 'keyword')).toBe(true);
    expect(row(baseline, location.id)?.hits.some(({ channel }) => channel === 'bound')).toBe(true);
    const offline = await fallback('断网');
    expect(await activate(offline.req, snap, f.view, { vector, vectorTimeoutMs: 1500 })).toEqual({
      ...offline.baseline, vector: 'unavailable',
    });
    vi.useRealTimers();

    // A rejected wire parameter is learned only if sent. Batch replies must use their real indexes.
    const batchModel = 'fixture-fixed-dim';
    const bodies: Array<Record<string, unknown>> = [];
    const batchRouter = new ModelRouter({ channels: [{ ...channel, models: [{ id: batchModel, dimensions: 2 }] }], caps: withCaps(),
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        bodies.push(body);
        if ('dimensions' in body) return Response.json({ error: { message: 'unknown parameter: dimensions' } }, { status: 400 });
        const input = body.input as string[];
        return Response.json({ data: [{ index: 1, embedding: [0, 1] },
          { ...(input[0] === 'missing' ? {} : { index: input[0] === 'duplicate' ? 1 : 0 }), embedding: [1, 0] }] });
      } });
    const target = batchRouter.embeddingTarget(batchModel)!;
    expect(target.embeddingDimensions).toBe(2);
    expect(await batchRouter.embedBatch(['first', 'second'], target, { dimensions: 2 })).toEqual([[1, 0], [0, 1]]);
    expect(bodies).toEqual([{ model: batchModel, input: ['first', 'second'], dimensions: 2 },
      { model: batchModel, input: ['first', 'second'] }]);
    for (const fault of ['missing', 'duplicate']) {
      await expect(batchRouter.embedBatch([fault, 'second'], target, { dimensions: 2 })).rejects.toMatchObject({ kind: 'parse' });
      expect(bodies.at(-1)).not.toHaveProperty('dimensions');
    }
  } finally { f.close(); }
});

it('Case 2: propagates plain-language vector matches only over the configured public graph hops', async () => {
  const v = rumor('rumor.v22.vector', '别卷旁记', { activation: 'vector_only' });
  const e = event('event.v22.books', '绢页归档');
  const n = npc('npc.v22.keeper', '苏汀兰');
  const extra = npc('npc.v22.third', '何芜');
  const f = graph([v, e, n, extra], [{ src: v.id, dst: e.id, rel: 'seeds_event' },
    { src: e.id, dst: n.id, rel: 'involves_actor' }, { src: n.id, dst: extra.id, rel: 'sworn' }]);
  try {
    const snap = makeSnap(f.view.revision);
    const req = makeReq(snap, '心里闷得慌，想去河边翻两页没人看的旧水账');
    expect((await activate(req, snap, f.view)).candidates).toEqual([]);
    const vector = oneVector(v.id, 0.68);
    const result = await activate(req, snap, f.view, { vector });
    expect(result.ranked.map(({ id }) => id)).toEqual(expect.arrayContaining([v.id, e.id, n.id]));
    expect(row(result, v.id)?.hits[0]).toMatchObject({ channel: 'vector', raw: expect.closeTo(0.68, 6) });
    expect(relation(result, e.id)[0]?.detail).toBe('seeds_event←' + v.id);
    expect(relation(result, n.id)[0]?.detail).toBe('ppr_h2:involves_actor←' + e.id);
    expect(result.candidates.flatMap(({ hits }) => hits).some(({ channel }) => channel === 'keyword' || channel === 'recursion')).toBe(false);
    expect(row(await activate(req, snap, f.view, { vector, graphMaxHops: 1 }), n.id)).toBeUndefined();
    expect(row(result, extra.id)).toBeUndefined();
    expect(relation(await activate(req, snap, f.view, { vector, graphMaxHops: 3 }), extra.id)[0]?.detail)
      .toBe('ppr_h3:sworn←' + n.id);
    expect(row(await activate(req, snap, f.view, { vector, vectorSeedMinCosine: 0.7 }), e.id)).toBeUndefined();

    const shadow = f.index.view({ dynamic: [{ id: e.id, category: e.category, region: e.region, title: e.title,
      summary_compact: e.summary_compact, content_core: e.content_core, keys: [] }] });
    expect(shadow.graph.nodeIndex(e.id)).toBe(-1);
    expect(relation(await activate(req, snap, shadow, { vector }), n.id)).toEqual([]);
  } finally { f.close(); }
});

it('Case 3: relieves a high-degree hub and forbids container-to-container-list scatter even without damping by degree', async () => {
  const hub = place('loc.hub', '双溪郡城');
  const a = { ...herb('herb.a', '霜台叶'), priority: 100 };
  const pill: Entry = { ...rumor('pill.target', '收露丸'), category: 'pill_medicine',
    body_json: { entryRealm: 'lianqi', ingredients: ['霜台叶'], preparation: '温火', sensation: '暖', limits: [] } };
  const goods = Array.from({ length: 79 }, (_, i) => herb('herb.side.' + i, '异种草料' + i));
  const f = graph([hub, a, pill, ...goods], [{ src: a.id, dst: pill.id, rel: 'produces' },
    ...[a, ...goods].map(({ id }) => ({ src: id, dst: hub.id, rel: 'located_in' }))]);
  try {
    const snap = makeSnap(f.view.revision);
    expect(f.view.graph.degree(f.view.graph.nodeIndex(hub.id))).toBe(80);
    for (const graphDegreeAlpha of [0.5, 0]) {
      const result = await activate(makeReq(snap, a.title), snap, f.view, { graphDegreeAlpha, graphMaxHops: 3 });
      expect(result.ranked.map(({ id }) => id)).toContain(pill.id);
      expect(relation(result, pill.id)[0]?.detail).toBe('produces←' + a.id);
      expect(goods.every(({ id }) => row(result, id) === undefined)).toBe(true);
    }
    const hubReq = makeReq(snap, hub.title);
    const usual = relation(await activate(hubReq, snap, f.view), a.id)[0]!.raw;
    const unattenuated = relation(await activate(hubReq, snap, f.view, { graphDegreeAlpha: 0 }), a.id)[0]!.raw;
    expect(usual / unattenuated).toBeCloseTo(Math.sqrt(4 / 80), 7);
  } finally { f.close(); }
});

it('Case 4: independent actor and vector paths resolve a close adventure slot by score', async () => {
  const city = place('loc.city', '纸灯城');
  const actor = npc('npc.v22.actor', '宁小照');
  const semantic = rumor('rumor.v22.memory', '舟棚誓约', { activation: 'vector_only' });
  const middle = event('event.v22.bridge', '桥心合账');
  const key = 'adv_slot:loc.city';
  const single = { ...event('event.single', '石台验书'), group_key: key };
  const converged = { ...event('event.converged', '峡口合卷'), group_key: key };
  const f = graph([city, actor, semantic, middle, single, converged], [
    { src: city.id, dst: single.id, rel: 'seeds_event' }, { src: actor.id, dst: converged.id, rel: 'involves_actor', weight: 0.6 },
    { src: semantic.id, dst: middle.id, rel: 'seeds_event' }, { src: middle.id, dst: converged.id, rel: 'branches_to' },
  ]);
  try {
    const snap = inPlace(makeSnap(f.view.revision), city.id, [actor.id]);
    const seed = Array.from({ length: 64 }, (_, i) => i).find((i) => seedDraw(i, key) >= 0.5)!;
    const req = makeReq(snap, '想找个不催人的地方坐会儿', { seed });
    expect((await activate(req, snap, f.view)).groups).toContainEqual({
      key, winner: single.id, rule: 'seeded_weighted', losers: [converged.id],
    });
    const result = await activate(req, snap, f.view, { vector: oneVector(semantic.id, 0.82) });
    expect(result.groups).toContainEqual({ key, winner: converged.id, rule: 'score', losers: [single.id] });
    expect(relation(result, converged.id).map(({ detail }) => detail)).toEqual(expect.arrayContaining([
      'involves_actor←' + actor.id, 'ppr_h2:branches_to←' + middle.id,
    ]));
    expect(row(result, converged.id)?.score).toBeCloseTo((0.6 / 62 + 0.1) * 1.28, 10);
  } finally { f.close(); }
});

it('Case 5: invisible bridges, locked bridges and veils_canon never disclose a downstream node or secret prose', async () => {
  const a = { ...herb('herb.safe', '青岗叶'), priority: 100 };
  const high = { ...event('event.high', '远境异事'), realm_visibility: 8 as const };
  const c = event('event.hidden_path_end', '可见草径');
  const d = npc('npc.veil_end', '候灯人');
  const lockedEnd = npc('npc.locked_end', '收药客');
  const k: Entry = { ...rumor('canon.veiled', '伏流记', { content_secret: secretText, secret_gate: privateGate }),
    category: 'canon_rel', body_json: { volume: 2, belonging: '东苍', categoryLabel: '秩序', layerMode: '表里两层' } };
  const locked = { ...event('event.locked_bridge', '扣卷仪式'), content_secret: secretText + '次页', secret_gate: privateGate };
  const f = graph([a, high, c, k, d, locked, lockedEnd], [
    { src: a.id, dst: high.id, rel: 'seeds_event' }, { src: high.id, dst: c.id, rel: 'branches_to' },
    { src: a.id, dst: k.id, rel: 'veils_canon' }, { src: k.id, dst: d.id, rel: 'involves_actor' },
    { src: a.id, dst: locked.id, rel: 'seeds_event' }, { src: locked.id, dst: lockedEnd.id, rel: 'involves_actor' },
  ]);
  try {
    const snap = makeSnap(f.view.revision);
    const req = makeReq(snap, a.title);
    const result = await activate(req, snap, f.view);
    expect(row(result, high.id)?.allowed).toBe(false);
    for (const id of [c.id, d.id, lockedEnd.id]) expect(row(result, id)).toBeUndefined();
    expect(row(result, k.id)).toMatchObject({ allowed: true, maxGranularity: 2 });
    expect(relation(result, k.id)[0]?.detail).toBe('veils_canon←' + a.id);
    const prompt = await assembleContext(req, snap, { lore: f.view, cleaner: defaultCleaner(), z1Core: '离线公开规则' });
    expect(prompt.messages.map(({ text }) => text).join('\n')).not.toContain(secretText);
    const unlocked = { ...snap, flags: { 'fixture.private': true } };
    expect(row(await activate(req, unlocked, f.view), d.id)).toBeUndefined(); // veils is blocked even after unlock.
  } finally { f.close(); }
});

it('Case 6: rotates eight rumors without replacement and applies branch-local exposure without penalizing names or sticky cards', async () => {
  const cafe = place('loc.v22.cafe', '枫桥茶馆');
  const old = { ...herb('herb.a.recent', '枯荷筹'), location_id: cafe.id };
  const fresh = { ...herb('herb.b.fresh', '松脂筹'), location_id: cafe.id };
  const sticky = { ...herb('herb.c.sticky', '翠苇筹'), location_id: cafe.id, timed_json: { stickyTurns: 4 } };
  const primary = { ...herb('herb.d.primary', '冰岑竹'), location_id: cafe.id };
  const hearsay = Array.from({ length: 8 }, (_, i) => rumor('rumor.v22.cafe.' + i, '茶馆闲话' + i, {
    location_id: cafe.id, flavor_prob: 100,
  }));
  const f = graph([cafe, old, fresh, sticky, primary, ...hearsay]);
  try {
    const base = inPlace(makeSnap(f.view.revision), cafe.id);
    const key = 'rumor:dongcang:' + cafe.id + '::count';
    const seed = Array.from({ length: 64 }, (_, i) => i).find((i) => seedDraw(i, key) >= 0.5)!;
    const draws = async (turns: number, prior: TurnActivation[]) => {
      const snap = withTurns(base, turns, prior);
      return drawIds(await activate(makeReq(snap, '听一耳闲话', { seed }), snap, f.view));
    };
    const seen = new Set<string>();
    const prior: TurnActivation[] = [];
    for (const completed of [0, 3, 6, 9]) {
      const ids = await draws(completed, prior);
      expect(ids).toHaveLength(2);
      for (const id of ids) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
        prior.push(recorded(completed + 1, id));
      }
    }
    expect([...seen].sort()).toEqual(hearsay.map(({ id }) => id));
    // A steward that never persists its selection still traverses a full stable cycle.
    const unrecorded: string[] = [];
    for (const completed of [3, 6, 9, 12]) unrecorded.push(...await draws(completed, []));
    expect(new Set(unrecorded).size).toBe(8);

    const history = [recorded(2, old.id), recorded(2, sticky.id), recorded(2, primary.id),
      recorded(2, fresh.id, 'a2_sibling'), recorded(2, fresh.id, 'a2', 0)];
    const exposed = withTurns(base, 2, history);
    const pristine = withTurns(base, 2);
    const text = '手边那枝' + primary.title + '还能留吗';
    const recall = (snap: ReadSnapshot) => activate(makeReq(snap, text), snap, f.view);
    const plain = await recall(pristine);
    const cooled = await recall(exposed);
    expect(row(plain, old.id)!.score).toBeGreaterThan(row(plain, fresh.id)!.score);
    expect(row(cooled, old.id)!.score / row(plain, old.id)!.score).toBeCloseTo(0.45, 12);
    expect(row(cooled, fresh.id)!.score).toEqual(row(plain, fresh.id)!.score);
    expect(row(cooled, old.id)!.score).toBeLessThan(row(cooled, fresh.id)!.score);
    expect(row(cooled, primary.id)).toMatchObject({ primary: true, score: row(plain, primary.id)!.score });
    expect(row(cooled, sticky.id)).toMatchObject({ sticky: true });
    expect(row(cooled, sticky.id)!.score).toBeCloseTo(row(plain, sticky.id)!.score + 0.1 * 1.35, 12);

    const sibling = { ...exposed, headNodeId: 'a2_sibling',
      path: exposed.path!.map((node) => node.id === 'a2' ? { ...node, id: 'a2_sibling' } : node) };
    const siblingResult = await recall(sibling);
    expect(row(siblingResult, old.id)!.score).toBe(row(plain, old.id)!.score);
    expect(row(siblingResult, fresh.id)!.score / row(plain, fresh.id)!.score).toBeCloseTo(0.45, 12);
    expect((await recall(sibling)).ranked).toEqual(siblingResult.ranked);
    const deps = { lore: f.view, cleaner: defaultCleaner(), z1Core: '离线公开规则' };
    const assembled = await assembleContext(makeReq(sibling, text), sibling, deps);
    expect((await assembleContext(makeReq(sibling, text), sibling, deps)).contextHash).toBe(assembled.contextHash);
  } finally { f.close(); }
});

function inspect<T>(file: string, read: (db: ReadonlyDb) => T): T {
  const db = openReadonlyDb(pathToFileURL(file).href + '?mode=ro&immutable=1');
  try { return read(db); } finally { db.close(); }
}
function mutate(file: string, change: (db: ReturnType<typeof openWritableDb>) => void): void {
  const db = openWritableDb(file);
  try { change(db); } finally { db.close(); }
}

it('Case 7: embeds only public excerpts, checkpoints batches, and restores unchanged vectors on world:build', async () => {
  const f = tempDirectory();
  const packRoot = join(f.path, 'packs');
  const legacySeedFile = join(f.path, 'seed-fixture.json');
  const directory = join(f.path, 'canon-fixture');
  const worldFile = join(f.path, 'world_master.db');
  const cacheFile = join(f.path, 'cache', 'embeddings.sqlite');
  const keeper = { ...npc('npc.v22.cache_keeper', '茅芜'), summary_compact: '手写旧潮簿的值夜人。',
    content_secret: secretText, secret_gate: privateGate };
  const visit = event('event.v22.cache_visit', '理清湿页');
  const model = 'fixture-local-embed';
  const opts = { worldFile, model, dim: 2, sendDimensions: false, concurrency: 1 };
  const canonId = 'WY-V01-COS-999';
  vi.spyOn(canonSource, 'loadCanonSource').mockImplementation((path) => {
    expect(path).toBe(directory);
    return {
      indexSha256: 'a'.repeat(64), planSha256: 'b'.repeat(64), entries: [{
        index: { id: canonId, volume: 1, file: '01_fixture.md', title: '合潮令', category: 'COS',
          category_label: '法则', belonging: '全域', layer_mode: '正文实录', has_surface: true, has_inner: false,
          has_expansion_block: false, vol11_fields: null, refs: [], slots: [], line_start: 1, line_end: 3, entry_sha256: 'c'.repeat(64) },
        indexRefs: [], sections: [{ heading: '【表 · 公开传闻 / 当代流传】', text: '秋尽以后，吏员按水痕记录渡时。' }], slots: [],
      }],
    };
  });
  const build = (entries: Entry[]) => {
    writeFileSync(legacySeedFile, JSON.stringify({ entries, lore_relations: [], canon_facts: [] }), 'utf8');
    return runWorldBuild(worldFile, { directory, packRoot, legacySeedFile, seeds: 'legacy' });
  };
  const count = (file = worldFile, table = 'lore_embeddings') => inspect(file, (db) => db.get('SELECT count(*) AS n FROM ' + table)?.n);
  const texts: string[] = [];
  const embedBatch = vi.fn(async (batch: readonly string[]) => {
    texts.push(...batch);
    return batch.map(() => [9, 0]);
  });
  try {
    mkdirSync(packRoot);
    expect(build([keeper, visit]).rebuilt).toBe(true);
    const before = readFileSync(worldFile);
    const ls = readdirSync(f.path);
    const preview = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning',
      join(WORKSPACE_ROOT, 'apps/server/src/cli/world-embed.ts'), '--dry-run', '--limit', '1'],
    { cwd: WORKSPACE_ROOT, env: { ...process.env, WUYU_DATA_DIR: f.path }, encoding: 'utf8', windowsHide: true });
    expect(preview.status, preview.stderr).toBe(0);
    expect(JSON.parse(preview.stdout)).toMatchObject({ dryRun: true, model: DEFAULT_EMBEDDING_MODEL, dim: 4096, sendDimensions: false,
      embeddedViaApi: 0, remainingPending: 2, estimatedPendingChars: expect.any(Number) });
    expect(readdirSync(f.path)).toEqual(ls);
    expect(readFileSync(worldFile)).toEqual(before);
    expect(existsSync(cacheFile)).toBe(false);

    // A live reader must see the changed vector index without reopening the database.
    const active = openWorldMasterReadonly(worldFile);
    let total: number;
    try {
      const view = new LoreIndex(active).view();
      const router = new ModelRouter({ channels: [{ ...channel, models: [model] }], caps: withCaps(),
        fetch: async (_url, init) => {
          expect(JSON.parse(String(init.body))).toEqual({ model, input: '求一段旧水簿的记载' });
          return Response.json({ data: [{ embedding: [1, 0] }] });
        } });
      const recall = createWorldVectorRecall(active, router);
      const query = { text: '求一段旧水簿的记载', region: 'dongcang', profile: 'narrator', visibility: 1 } as const;
      expect((await recall(query, view)).status).toBe('disabled');
      const report = await runWorldEmbed({ ...opts, embedBatch });
      total = report.totalCanonEntries;
      expect(report).toMatchObject({ totalCanonEntries: 3, embeddedViaApi: 3, remainingPending: 0 });
      expect((await recall(query, view)).hits.map(({ id }) => id)).toContain(keeper.id);
      expect(() => runWorldBuild(worldFile, { directory, packRoot, legacySeedFile, seeds: 'legacy' })).toThrow(/in use|uncheckpointed WAL/u);
    } finally { active.close(); }
    mutate(worldFile, (db) => expect(db.get('PRAGMA wal_checkpoint(TRUNCATE)')?.busy).toBe(0));
    expect(texts.join('\n')).toContain(keeper.title);
    expect(texts.join('\n')).toContain(keeper.body_json.uniquenessTag);
    expect(texts.join('\n')).toContain(keeper.summary_compact);
    expect(texts.join('\n')).toContain('桥下避雨');
    expect(texts.join('\n')).not.toContain(secretText);
    const publicText = buildPublicEmbeddingText({ ...keeper,
      body_json: { ...keeper.body_json, unlisted: { secret: secretText } },
      keys: [...keeper.keys ?? [], { key: '私用表达式', kind: 'regex' }],
      content_core: '### 公开片段 `[[ref:WY-V01-COS-999]]` ' + '🪶'.repeat(1400),
    });
    expect(publicText).toContain('公开片段');
    for (const hidden of [secretText, '私用表达式', '[[ref:', '###']) expect(publicText).not.toContain(hidden);
    expect([...publicText].length).toBeGreaterThan(1_200);
    expect(publicText.split('\n').at(-1)).toBe('正文：公开片段 ' + '🪶'.repeat(1400));

    expect(count(cacheFile, 'embedding_cache')).toBe(total);
    embedBatch.mockClear();
    expect(await runWorldEmbed({ ...opts, embedBatch })).toMatchObject({ unchangedInWorld: total, embeddedViaApi: 0 });
    expect(embedBatch).not.toHaveBeenCalled();
    const changed = { ...visit, content_core: '第一次校过页脚，第二次要核对缺失的行号。' };
    expect(build([keeper, changed]).rebuilt).toBe(true);
    expect(count()).toBe(total - 1);
    inspect(worldFile, (db) => {
      expect(db.get('SELECT 1 FROM lore_embeddings WHERE entry_id = ?', visit.id)).toBeUndefined();
      expect(db.get("SELECT value FROM meta WHERE key = 'embedding_send_dim'")?.value).toBe('0');
      expect(db.get('SELECT text_hash, length(vec) AS bytes FROM lore_embeddings WHERE entry_id = ?', keeper.id))
        .toEqual({ text_hash: expect.stringMatching(/^v22:[a-f0-9]{64}$/u), bytes: 8 });
    });
    expect(embedBatch).not.toHaveBeenCalled();
    expect(await runWorldEmbed({ ...opts, embedBatch })).toMatchObject({ unchangedInWorld: total - 1, embeddedViaApi: 1 });
    expect(embedBatch).toHaveBeenCalledExactlyOnceWith([expect.stringContaining(changed.content_core)], expect.any(AbortSignal));

    mutate(worldFile, (db) => db.run('DELETE FROM lore_embeddings WHERE entry_id = ?', keeper.id));
    expect(await runWorldEmbed(opts)).toMatchObject({ restoredFromCache: 1, unchangedInWorld: total - 1, embeddedViaApi: 0 });

    let calls = 0;
    const resumed = { ...opts, model: 'mock-resume', batchSize: 1 };
    const broken = runWorldEmbed({ ...resumed, embedBatch: async () => {
      if (++calls === 1) return [[1, 0]];
      throw new Error('upstream response reflecting ' + secretText);
    } });
    await expect(broken).rejects.toMatchObject({ kind: 'retryable', message: expect.not.stringContaining(secretText) });
    expect(inspect(worldFile, (db) => db.get('SELECT count(*) AS n FROM lore_embeddings WHERE model = ?', resumed.model)?.n)).toBe(1);
    expect(await runWorldEmbed({ ...resumed, limit: 1, embedBatch })).toMatchObject({
      unchangedInWorld: 1, embeddedViaApi: 1, remainingPending: 1, prunedStaleRows: 1,
    });
    expect(await runWorldEmbed({ ...resumed, embedBatch })).toMatchObject({ unchangedInWorld: 2, embeddedViaApi: 1, remainingPending: 0 });
  } finally { f.cleanup(); }
}, 20_000);

function percentile95(samples: number[]) {
  return [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1]!;
}

it('Case 8: meets p95 < 5 ms on the 21,262-card / 84,000-edge / 1024-dimension hybrid fixture', async () => {
  const size = 21_262;
  const edges = 84_000;
  const dim = 1024;
  const hub = place('loc.v22.scale_hub', '分汊巨城');
  const v = rumor('rumor.v22.scale_semantic', '江志前记', { activation: 'vector_only' });
  const e = event('event.v22.scale_bridge', '补缮津籍');
  const n = npc('npc.v22.scale_target', '宋宛秋');
  const special = [hub, v, e, n];
  const regions = ['dongcang', 'xihuang', 'nanman', 'beihai', 'zhongtian'] as const;
  const corpus = Array.from({ length: size - special.length }, (_, i) => ({
    ...herb('herb.v22.scale.' + String(i).padStart(5, '0'), '沿江虚构草药' + i),
    region: regions[i % regions.length]!, realm_visibility: i % 13 === 0 ? 4 as const : 0 as const,
  }));
  const links: Relations = [
    { src: v.id, dst: e.id, rel: 'seeds_event' }, { src: e.id, dst: n.id, rel: 'involves_actor' },
    { src: v.id, dst: hub.id, rel: 'located_in' },
    ...corpus.slice(0, 299).map(({ id }) => ({ src: id, dst: hub.id, rel: 'located_in' })),
  ];
  for (let i = 0, len = edges - links.length; i < len; i++) {
    const from = i % corpus.length;
    const distance = [1, 7, 31, 997][Math.floor(i / corpus.length)]!;
    links.push({ src: corpus[from]!.id, dst: corpus[(from + distance) % corpus.length]!.id,
      rel: STANDARD_RELATION_PREDICATES[i % STANDARD_RELATION_PREDICATES.length]! });
  }
  const f = graph([...special, ...corpus], links);
  try {
    // Dense, seeded fixtures in every region. Each measured turn supplies a new input and
    // query vector, so neither the embedding cache nor a frozen activation can skip cosine search.
    let seed = 1;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
    const basis = Array.from({ length: 192 }, () => Float32Array.from({ length: dim }, random));
    const signal = basis[0]!;
    const matrix = new VectorMatrix([
      ...special.map(({ id }, i) => ({ id, values: id === v.id ? signal : basis[i + 1]! })),
      ...corpus.map(({ id }, i) => ({ id, values: basis[5 + (i % (basis.length - 5))]! })),
    ], dim);
    const embed = vi.fn(async () => {
      const variation = basis[1 + (embed.mock.calls.length % (basis.length - 1))]!;
      return Float32Array.from(signal, (value, i) => value + variation[i]! * 0.35);
    });
    const vector = createVectorRecall(matrix, embed);
    expect(f.view.graph.nodeCount).toBe(size);
    expect(f.view.graph.targets.length).toBe(edges * 2);
    expect(f.view.graph.degree(f.view.graph.nodeIndex(hub.id))).toBe(300);
    expect(matrix.dimension).toBe(dim);
    const snap = withTurns(makeSnap(f.view.revision), 1, [recorded(1, n.id)]);
    const request = (i: number) => makeReq(snap, '想等河风细一些再理纸页，回合 ' + i);
    for (let i = 0; i < 30; i++) await activate(request(i), snap, f.view, { vector });
    const durations: number[] = [];
    const relations: number[] = [];
    let result: ActivationResult | undefined;
    for (let i = 30; i < 130; i++) {
      const timings = new Timings(() => performance.now());
      const start = performance.now();
      result = await activate(request(i), snap, f.view, { vector, timings });
      durations.push(performance.now() - start);
      relations.push(timings.values.relation!);
    }
    expect(embed).toHaveBeenCalledTimes(130);
    expect(result?.vector).toBe('ok');
    expect(relation(result!, n.id)[0]?.detail).toBe('ppr_h2:involves_actor←' + e.id);
    expect(row(result!, n.id)?.score).toBeCloseTo((0.6 / 63 + 0.1) * 0.45, 12);
    const p95 = percentile95(durations);
    const relP95 = percentile95(relations);
    console.info('[V2.2 hybrid] nodes=%d edges=%d dims=%d turns=%d activation_p95=%sms relation_p95=%sms',
      size, edges, dim, durations.length, p95.toFixed(3), relP95.toFixed(3));
    expect(p95).toBeLessThan(5);
    expect(relP95).toBeLessThan(2);
  } finally { f.close(); }
}, 60_000);
