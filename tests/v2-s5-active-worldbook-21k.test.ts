import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activate, seedDraw } from '../apps/server/src/context/activate/index.ts';
import type { ActivationResult } from '../apps/server/src/context/activate/index.ts';
import { assembleContext } from '../apps/server/src/context/index.ts';
import { LoreIndex } from '../apps/server/src/domain/lore/read/index.ts';
import type { LoreView, VectorOutcome } from '../apps/server/src/domain/lore/read/index.ts';
import { publishSeedBundle, runCanonImport, seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { createEngine } from '../apps/server/src/engine/index.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import { openWorldMasterReadonly } from '../apps/server/src/infra/db/read/index.ts';
import type { ReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import type { FinalResult, ModelCall } from '../apps/server/src/infra/router/index.ts';
import type { ContextRequest, ReadSnapshot } from '../packages/shared/src/index.ts';
import { defaultCleaner, makeReq, makeSnap, openFixture, pathTurns, rumor } from './context-fixture.ts';
import { bundle, makeEntry, privateFront } from './fixtures/lore-packs/validation.ts';
import { stamp, tempDirectory } from './helpers.ts';
import { defaultAnswer, finished, manualClock, say, textResult } from './s5-fixture.ts';

const [synthetic, canon] = [21_000, 262];
const genericCount = 4_096;
const city = 'loc.dongcang.baihong_city';
const otherCity = 'loc.dongcang.bench_qingzhou';
const landmark = 'bench.baihong.landmark';
const resident = 'bench.baihong.resident';
const herb = 'bench.baihong.herb';
const custom = 'bench.dongcang.custom';
const omen = 'bench.dongcang.omen';
const notYet = 'bench.dongcang.future_omen';
const canonNeighbor = 'bench.dongcang.bridge';
const relationNeighbor = 'bench.dongcang.signpost';
const lockedNeighbor = 'bench.dongcang.locked';
const hiddenMember = 'bench.dongcang.hidden_member';
const secondHop = 'bench.dongcang.second_hop';
const localAffinity = 'bench.affinity.local';
const scopeAffinity = 'bench.affinity.member';
const remoteAffinity = 'bench.affinity.remote';
const actorFaction = 'bench.faction.actor';
const playerFaction = 'bench.faction.player';
const globalAffinity = 'bench.affinity.global';
const activeArc = 'bench.hooks.arc';
const pactPlace = 'bench.hooks.pact_place';
const pactActor = 'bench.hooks.pact_actor';
const hookLore = 'bench.hooks.memory';
const inactiveHook = 'bench.hooks.closed';
const rumorA = 'bench.rumors.first';
const rumorB = 'bench.rumors.second';
const rumorMiss = 'bench.rumors.low_probability';
const rumorFar = 'bench.rumors.other_city';
const rumorLocked = 'bench.rumors.locked';
const regionalProverb = 'bench.rumors.proverb';
const constant = 'bench.channel.constant';
const named = 'bench.channel.named';
const faq = 'bench.channel.fts';
const vectorOnly = 'bench.channel.vector';
const casual = '去街口茶摊坐坐';
const coreSecret = '测试封存的谜底不供召回';

function card(code: string, id: string, title: string, extra: Record<string, unknown> = {}) {
  return makeEntry(code, 1, { id, title, region: 'dongcang', keys: [{ key: title, kind: 'primary' }],
    recursion: 'no_further', ...extra });
}

function entries() {
  const special = [
    card('B07', city, '白虹城'), card('B07', otherCity, '青州城'),
    card('B07', landmark, '百炼剑坊', { priority: 100 }),
    card('B21', resident, '青石渠看守', { faction_id: actorFaction }),
    card('B12', herb, '青渠茗草', { location_id: city, keys: [{ kind: 'alias', key: '灵茶' }, { kind: 'alias', key: '茶摊' }] }),
    card('B04', custom, '东苍春祈', { bind_json: { seasons: [0], solarTerms: [1] }, priority: 100 }),
    card('B04', 'bench.dongcang.season_only', '东苍春祭', { bind_json: { seasons: [0] } }),
    card('B04', 'bench.xihuang.custom', '西荒春祈', { region: 'xihuang', bind_json: { seasons: [0], solarTerms: [1] } }),
    card('B08', omen, '清谷云兆', { bind_json: { solarTerms: [1] }, content_secret: coreSecret, secret_gate: privateFront }),
    card('B08', notYet, '惊蛰云兆', { activation: 'bound', bind_json: { seasons: [0], solarTerms: [2] } }),
    card('B07', canonNeighbor, '长渠石桥'), card('B07', relationNeighbor, '驿道立碑'),
    card('B07', lockedNeighbor, '封存目的地'), card('B07', hiddenMember, '封存成员'), card('B07', secondHop, '更远的驿站'),
    card('B11', actorFaction, '长渠派'), card('B11', playerFaction, '石桥派'),
    card('B24', localAffinity, '白虹青渠饮棚', { location_id: city, keys: [{ key: '醒露', kind: 'alias' }] }),
    card('B24', scopeAffinity, '白虹青渠集记', { keys: [{ key: '醒露', kind: 'alias' }] }),
    card('B24', remoteAffinity, '青州西堤饮棚', { location_id: otherCity,
      keys: [{ key: '醒露', kind: 'alias' }, { key: '青州西堤饮棚', kind: 'primary' }] }),
    card('B24', 'bench.affinity.actor', '本场宗门记', { faction_id: actorFaction, keys: [{ key: '醒露', kind: 'alias' }] }),
    card('B24', 'bench.affinity.player', '玩家宗门记', { faction_id: playerFaction, keys: [{ key: '醒露', kind: 'alias' }] }),
    card('B24', globalAffinity, '通用法则记', { region: 'global', location_id: otherCity,
      faction_id: playerFaction, keys: [{ key: '醒露', kind: 'alias' }] }),
    card('B22', activeArc, '机缘来路'), card('B07', pactPlace, '约定会面地'),
    card('B21', pactActor, '约定相见人'), card('B22', hookLore, '未解线索'), card('B22', inactiveHook, '已结清约定'),
    card('B24', rumorA, '东苍茶肆传闻甲', { location_id: city, priority: 100, flavor_prob: 100 }),
    card('B24', rumorB, '东苍茶肆传闻乙', { priority: 100 }),
    card('B24', rumorMiss, '罕见闲谈', { flavor_prob: 1 }),
    card('B24', rumorFar, '异城闲谈', { location_id: otherCity, flavor_prob: 100 }),
    card('B24', rumorLocked, '封存闲谈', { location_id: city, flavor_prob: 100, content_secret: coreSecret, secret_gate: privateFront }),
    card('B24', regionalProverb, '东苍古谚', { priority: 100, category: 'canon_prv',
      body_json: { volume: 11, belonging: '东苍', categoryLabel: '古谚奇闻', layerMode: '公开' } }),
    card('B01', constant, '公开常驻法则', { region: 'global', activation: 'constant' }),
    card('B16', named, '紫璧印'),
    card('B16', faq, '稀有全文夹具', { content_core: '少见的赤玉棋枰只收在这份公开记录。' }),
    card('B16', vectorOnly, '语义召回夹具', { activation: 'vector_only' }),
    ...Array.from({ length: 12 }, (_, i) => card(i % 2 ? 'B14' : 'B12', 'bench.baihong.goods_' + i,
      '城坊物样' + i, { location_id: city, priority: 75 })),
  ];
  return [...special, ...Array.from({ length: synthetic - special.length }, (_, i) => {
    const hot = i < genericCount;
    const title = '百科校验记录' + i;
    return card(i % 2 ? 'B14' : 'B12', 'bench.bulk.' + String(i).padStart(5, '0'), title, {
      region: hot ? 'dongcang' : i % 2 ? 'nanman' : 'beihai',
      ...(hot ? { location_id: otherCity } : {}),
      content_core: hot ? '外地记录在街口茶摊售卖灵茶摊招牌。编号' + i : '独立索引测试资料。编号' + i,
      keys: [{ key: title, kind: 'primary' }, ...(hot ? [{ key: '灵茶', kind: 'alias' }, { key: '茶摊', kind: 'alias' }] : []),
        ...(i < 318 ? [{ key: '阈下', kind: 'alias' }] : []), ...(i < 319 ? [{ key: '阈上', kind: 'alias' }] : [])],
    });
  })];
}

const temp = tempDirectory();
let db: ReadonlyDb | undefined;
let index: LoreIndex;
let view: LoreView;
let base: ReadSnapshot;
let setupMs: number;

function inScene(turns: number): ReadSnapshot {
  const path = pathTurns(turns);
  return { ...base, path, headNodeId: path.at(-1)?.id ?? base.headNodeId };
}

const recall = (input: string, snap = base, changes: Partial<ContextRequest> = {}) => activate(makeReq(snap, input, changes), snap, view);
const row = (result: ActivationResult, id: string) => result.ranked.find((item) => item.id === id);
const draws = (result: ActivationResult) => result.ranked.filter(({ hits }) => hits.some(({ detail }) => detail === 'rumor_draw'));

beforeAll(() => {
  const started = performance.now();
  const file = join(temp.path, 'bench-world.db');
  const imported = runCanonImport(file, { rebuild: true, seeds: 'none', packs: 'none' });
  expect(imported.entries).toBe(canon);
  const writable = openWritableDb(file);
  try {
    expect(publishSeedBundle(writable, bundle(entries(), { lore_relations: [
      { src: herb, dst: relationNeighbor, rel: 'located_in' },
      { src: relationNeighbor, dst: secondHop, rel: 'leads_to' },
    ] }), stamp).entries).toBe(synthetic);
    writable.transaction(() => {
      const scopeId = 'location:' + city;
      writable.run("INSERT INTO scopes(id, level, kind, parent, lore_id, region) VALUES (?, 2, 'location', 'region:dongcang', ?, 'dongcang')", scopeId, city);
      for (const [id, role] of [[city, 'self'], [landmark, 'landmark'], [resident, 'resident'], [scopeAffinity, 'history'], [hiddenMember, 'secret_lore']]) {
        writable.run('INSERT INTO scope_members(scope_id, lore_id, role) VALUES (?, ?, ?)', scopeId, id!, role!);
      }
      for (const [src, dst, section] of [[canonNeighbor, landmark, 'public'], [landmark, lockedNeighbor, 'secret'], [hiddenMember, city, 'secret']]) {
        writable.run('INSERT INTO canon_refs(src, dst, section) VALUES (?, ?, ?)', src!, dst!, section!);
      }
    });
  } finally { writable.close(); }
  db = openWorldMasterReadonly(file);
  expect(db.get('SELECT count(*) AS total, count(canon_id) AS canon FROM lore_entries')).toEqual({ total: synthetic + canon, canon });
  index = new LoreIndex(db);
  view = index.view();
  const snap = makeSnap(index.revision);
  base = { ...snap, state: { ...snap.state, scene: { region: 'dongcang', locationId: city, npcIds: [] },
    player: { ...snap.state.player, locationId: city } } };
  setupMs = performance.now() - started;
}, 90_000);

afterAll(() => { db?.close(); temp.cleanup(); });

describe('V2-S5 active worldbook', () => {
  it('recalls White Rainbow City scenery, current customs and regional rumors without any proper name', async () => {
    const result = await recall(casual);
    const top = result.ranked.slice(0, 20);
    const irrelevant = top.filter(({ entry, hits, primary }) => entry.location_id !== null && entry.location_id !== city
      && entry.id !== city && !primary && !hits.some(({ channel, detail }) => channel === 'relation' && detail.startsWith('scope_ring:')));
    expect(top).toHaveLength(20);
    expect(top.map(({ id }) => id)).toEqual(expect.arrayContaining([landmark, custom]));
    const rumors = draws(result);
    expect(rumors.length).toBeGreaterThanOrEqual(1);
    expect(rumors.length).toBeLessThanOrEqual(2);
    for (const { id, entry } of rumors) {
      expect(result.ranked.slice(0, 120).map((item) => item.id)).toContain(id);
      expect(entry.region).toBe('dongcang');
    }
    expect(irrelevant.length / top.length, irrelevant.map(({ id }) => id).join(', ')).toBeLessThan(0.05);
    console.info('[V2-S5 top20] landmark=%s custom=%s rumors=%d unrelated=%d/%d', landmark, custom, rumors.length, irrelevant.length, top.length);
  });

  it('uses the public scope and location column, takes exactly one public hop and never recalls secret links', async () => {
    const result = await recall(casual);
    expect(row(result, landmark)?.hits).toContainEqual(expect.objectContaining({ channel: 'bound', detail: 'scope_ring' }));
    expect(row(result, herb)?.hits).toContainEqual(expect.objectContaining({ channel: 'bound', detail: 'scope_ring' }));
    expect(row(result, resident)).toMatchObject({ maxGranularity: 1, sceneBound: true });
    expect(row(result, canonNeighbor)?.hits).toContainEqual(expect.objectContaining({ channel: 'relation', detail: 'scope_ring:canon_ref→' + landmark }));
    expect(row(result, relationNeighbor)?.hits).toContainEqual(expect.objectContaining({ channel: 'relation', detail: 'scope_ring:located_in←' + herb }));
    for (const id of [lockedNeighbor, hiddenMember, secondHop]) expect(result.candidates.some((item) => item.id === id)).toBe(false);
    expect(view.relations(landmark, ['secret'])).toEqual([]);
    expect(view.scopeMembers('location:' + city, ['secret_lore'])).toEqual([]);
  });

  it('requires the bound solar term for omens, matches season-only customs, and retains the public/secret gate', async () => {
    const first = await recall(casual);
    const marked = (result: ActivationResult) => result.ranked.filter(({ hits }) => hits.some(({ detail }) => detail === 'calendar')).map(({ id }) => id);
    expect(marked(first)).toEqual(expect.arrayContaining([custom, omen, 'bench.dongcang.season_only']));
    expect(row(first, omen)?.maxGranularity).toBe(2);
    expect(row(first, notYet)).toBeUndefined();
    expect(row(first, 'bench.xihuang.custom')).toBeUndefined();
    const next: ReadSnapshot = { ...base, state: { ...base.state, clock: { ...base.state.clock, solarTerm: 2 } } };
    expect(marked(await recall(casual, next))).toEqual(expect.arrayContaining([notYet, 'bench.dongcang.season_only']));
    const wrongSeason: ReadSnapshot = { ...next, state: { ...next.state, clock: { ...next.state.clock, season: 1 } } };
    expect(marked(await recall(casual, wrongSeason))).toEqual([]);
    const assembled = await assembleContext(makeReq(base, casual), base, { lore: view, cleaner: defaultCleaner(), z1Core: '测试职责' });
    expect(assembled.messages.map(({ text }) => text).join('\n')).not.toContain(coreSecret);
  });

  it('draws deterministic, distinct and gated regional rumors on scene entry and after every third turn', async () => {
    const sampled = new Set<string>();
    for (let seed = 1; seed <= 32; seed++) {
      const req = makeReq(base, casual, { seed });
      const narrator = draws(await activate(req, base, view)).map(({ id }) => id);
      const steward = draws(await activate({ ...req, profile: 'steward.scene' }, base, view)).map(({ id }) => id);
      expect(narrator).toEqual(draws(await activate(req, base, view)).map(({ id }) => id));
      expect(new Set(narrator).size).toBe(narrator.length);
      expect(narrator.length).toBeGreaterThanOrEqual(1);
      expect(narrator.length).toBeLessThanOrEqual(2);
      expect(steward).toEqual(narrator);
      if (seedDraw(seed, rumorMiss) >= 0.01) expect(narrator).not.toContain(rumorMiss);
      expect(narrator).not.toContain(rumorFar);
      expect(narrator).not.toContain(rumorLocked);
      narrator.forEach((id) => sampled.add(id));
    }
    expect([...sampled]).toEqual(expect.arrayContaining([rumorA, rumorB, regionalProverb]));
    const unchanged = inScene(1);
    const req = makeReq(unchanged, casual);
    expect(draws(await activate(req, unchanged, view))).toEqual([]);
    expect(draws(await activate(req, unchanged, view, { sceneEntered: true })).length).toBeGreaterThan(0);
    expect(draws(await recall(casual, inScene(2)))).toEqual([]);
    expect(draws(await recall(casual, inScene(3))).length).toBeGreaterThan(0);
  });

  it('multiplies the fused scores by location, faction and global affinity, and only exact primary titles bypass the cross-city penalty', async () => {
    const located = inScene(1);
    const here: ReadSnapshot = { ...located, playerFactionId: playerFaction, state: { ...located.state,
      scene: { ...located.state.scene, npcIds: [resident] } } };
    const neutral: ReadSnapshot = { ...located, state: { ...located.state, scene: { ...located.state.scene, locationId: null } } };
    const score = (result: ActivationResult, id: string) => row(result, id)!.score;
    const local = await recall('醒露', here);
    const reference = await recall('醒露', neutral);
    for (const [id, multiplier] of [[localAffinity, 1.35], [scopeAffinity, 1.35], [remoteAffinity, 0.55],
      ['bench.affinity.actor', 1.25], ['bench.affinity.player', 1.25], [globalAffinity, 1]] as const) {
      expect(score(local, id) / score(reference, id), id).toBeCloseTo(multiplier, 8);
    }
    const name = '青州西堤饮棚';
    expect(score(await recall(name, here), remoteAffinity) / score(await recall(name, neutral), remoteAffinity)).toBeCloseTo(1, 8);
    const recent = here.path!.map((floor) => floor.role === 'narrator' ? { ...floor, contentCanon: name } : floor);
    expect(score(await recall(casual, { ...here, path: recent }), remoteAffinity)
      / score(await recall(casual, { ...neutral, path: recent }), remoteAffinity)).toBeCloseTo(1, 8);
  });

  it('seeds active arc sources, both references on open commitments and unresolved memory hooks', async () => {
    const pact = { id: 'bench.pact.active', counterparty: 'ent.pact_actor', kind: 'rendezvous' as const, summary: '会面约定',
      status: 'open' as const, openedSeason: 4, dueSeason: 5, locationId: pactPlace, sourceNode: 'u1', updatedSeq: 1 };
    const snap = { ...inScene(1), npcMeta: { [pactActor]: { entityId: pact.counterparty } }, memory: {
      commitments: [pact, { ...pact, id: 'bench.pact.closed', status: 'fulfilled' as const, locationId: inactiveHook }],
      hooks: [{ id: 'bench.memory.active', title: '悬案', summary: '尚待回看', originNode: 'u1', seasonIndex: 4,
        relatedIds: [hookLore], status: 'open' as const }],
    } } satisfies ReadSnapshot;
    const result = await activate(makeReq(snap, casual), snap, view, { activeArcSourceRefs: [activeArc] });
    for (const [id, detail] of [[activeArc, 'active_arc'], [pactPlace, 'open_commitment'], [pactActor, 'open_commitment'], [hookLore, 'open_memory_hook']]) {
      expect(row(result, id!)?.hits).toContainEqual(expect.objectContaining({ channel: 'bound', detail }));
    }
    expect(row(result, inactiveHook)).toBeUndefined();
    const withoutMemory = await recall(casual, inScene(1));
    for (const id of [activeArc, pactPlace, pactActor, hookLore]) expect(row(withoutMemory, id)).toBeUndefined();
  });

  it('wires an active arc and a public rumor on the first live turn at a new location', async () => {
    const worldFile = join(temp.path, 'live-world.db');
    const arrival = '沿河去青州。';
    const publicRumor = '青州的桥铃昨夜响了三次。';
    const elsewhere = '白虹的纸灯今早没点。';
    const lockedRumor = '桥底尚未公开的闲谈。';
    const echoed = '茶客低声说起昨夜的三声桥铃。';
    const arcId = 'live-fortune';
    seedWorldMaster(worldFile, bundle([
      card('B07', city, '白虹城', { importance: 'S' }), card('B07', otherCity, '青州城'),
      card('B22', activeArc, '机缘来路'), card('B22', inactiveHook, '潜伏机缘来路'),
      card('B24', rumorA, '桥铃传闻', { location_id: otherCity, flavor_prob: 100, content_core: publicRumor,
        content_secret: coreSecret, secret_gate: { profiles: ['narrator', 'steward.scene'] } }),
      card('B24', rumorFar, '纸灯传闻', { location_id: city, flavor_prob: 100, content_core: elsewhere }),
      card('B24', rumorLocked, '封存闲谈', { location_id: otherCity, flavor_prob: 100, content_core: lockedRumor,
        content_secret: '封存传闻的里层。', secret_gate: privateFront }),
    ]));
    const lastPrompt = new Map<string, string>();
    const engine = createEngine({ worldFile, dataDirectory: temp.path, clock: manualClock(),
      extractor: ({ input }) => ({ deltas: input === arrival ? [{ op: 'scene.shift', locationId: otherCity }] : [] }),
      router: { async call<T>(call: ModelCall<T>): Promise<FinalResult<T>> {
        const prompt = call.messages.map(({ text }) => text).join('\n');
        lastPrompt.set(call.role, prompt);
        if (call.role === 'narrator') return textResult(defaultAnswer) as FinalResult<T>;
        const output: Partial<Record<ModelCall['role'], unknown>> = {
          intent_gate: { intent: 'daily', confidence: 1, spans: [] },
          'probe.lore': { picks: [] },
          'probe.memory': { callbacks: [], continuity: [] },
          'probe.undercurrent': { hint: null, sourceIds: [], unlockSuggest: [], arcClues: [{ arcId, clue: '案头有封信。' }] },
          'steward.scene': { sensory: '', crowd: '', weather: '', rumors: prompt.includes(publicRumor) ? [echoed] : [], offstage: [] },
        };
        if (!(call.role in output)) throw new Error('Unexpected V2-S5 fixture role ' + call.role);
        const json = output[call.role] as T;
        return { ...textResult(JSON.stringify(json)), json };
      } },
    });
    try {
      const { saveId } = engine.createSave({ name: 'V2-S5 接线', mode: 'sandbox',
        character: { name: '归舟', originRegion: 'dongcang', obsession: '等雨歇', pastLifeRefs: [], talents: [] } });
      engine.openFortuneArc(saveId, { id: arcId, sourceRef: activeArc, clues: [] });
      engine.openFortuneArc(saveId, { id: 'latent-fortune', sourceRef: inactiveHook, clues: [] });
      expect(engine.getState(saveId).scene.locationId).toBe(city);
      const first = await say(engine, saveId, arrival);
      const entered = await engine.createTurn(saveId, { headNodeId: first.nodeId, input: casual, arcResponses: [arcId] });
      await finished(engine, entered);
      expect(engine.getState(saveId).scene.locationId).toBe(otherCity);

      const candidates = engine.inspector(entered.turnId)!.candidates;
      const hits = (id: string) => candidates.find((candidate) => candidate.id === id)?.hits ?? [];
      expect(hits(activeArc)).toContainEqual(expect.objectContaining({ channel: 'bound', detail: 'active_arc' }));
      expect(hits(inactiveHook)).not.toContainEqual(expect.objectContaining({ detail: 'active_arc' }));
      expect(hits(rumorA)).toContainEqual(expect.objectContaining({ channel: 'bound', detail: 'rumor_draw' }));
      const scenePrompt = lastPrompt.get('steward.scene')!;
      expect(scenePrompt).toContain(publicRumor);
      for (const hidden of [elsewhere, lockedRumor, coreSecret, arcId, activeArc]) expect(scenePrompt).not.toContain(hidden);
      expect(lastPrompt.get('narrator')).toContain('"rumors":' + JSON.stringify([echoed]));

      await say(engine, saveId, casual);
      expect(lastPrompt.get('steward.scene')).not.toContain(publicRumor);
    } finally { engine.close(); }
  });

  it('smoothly lowers literal and FTS scores for hot terms, with the exact DF cutoff and small-library compatibility', async () => {
    const docs = synthetic + canon;
    const expected = Math.sqrt(docs * 0.015 / (genericCount + 1));
    expect(view.keywordWeight('灵茶')).toBeCloseTo(expected, 8);
    expect(view.keywordWeight('阈下')).toBe(1);
    expect(view.keywordWeight('阈上')).toBeCloseTo(Math.sqrt(docs * 0.015 / 319), 8);
    const result = await recall('灵茶', inScene(1));
    expect(row(result, herb)?.hits.find(({ channel }) => channel === 'keyword')?.raw).toBeCloseTo(0.8 * expected, 8);
    expect(result.ranked.filter(({ id }) => id.startsWith('bench.bulk.')).length).toBeLessThanOrEqual(16);
    const hot = view.fts(['灵茶摊'])[0]!;
    const raw = (id: string, term: string) => Number(db!.get(`SELECT -bm25(lore_fts) AS raw FROM lore_fts JOIN lore_entries e
      ON e.rowid = lore_fts.rowid WHERE lore_fts MATCH ? AND e.id = ?`, '"' + term + '"', id)?.raw);
    expect(hot.raw / raw(hot.id, '灵茶摊')).toBeCloseTo(Math.sqrt(docs * 0.015 / genericCount), 8);
    expect(view.fts(['赤玉棋枰'])[0]).toEqual({ id: faq, raw: raw(faq, '赤玉棋枰') });
    expect(view.fts(['灵茶摊', '赤玉棋枰'])[0]?.id).toBe(faq);
    const small = openFixture({ entries: Array.from({ length: 10 }, (_, i) => rumor('bench.small.' + i, '样本' + i,
      { keys: [{ key: '灵茶', kind: 'alias' }] })), lore_relations: [], canon_facts: [] });
    try { expect(small.view.keywordWeight('灵茶')).toBe(1); } finally { small.close(); }
  });

  it('keeps six-channel recall under 12 ms and full narrator assembly under 35 ms at p95 on 21,262 entries', { timeout: 30_000 }, async () => {
    const snap = inScene(120);
    const frozenVector: VectorOutcome = { status: 'ok', hits: [{ id: vectorOnly, raw: 0.9 }] };
    const opts = { frozenVector };
    const deps = { lore: view, cleaner: defaultCleaner(), z1Core: '测试职责', ...opts };
    const reqs = [casual, '灵茶、灵茶摊', '说说紫璧印和赤玉棋枰', '去街口茶摊坐坐，看看长渠石桥',
      '去青州西堤饮棚坐坐', '醒露', '青渠的工艺', '先在这里坐一会儿'].map((input, i) => makeReq(snap, input, { seed: 57 + i }));
    const allChannels = new Set<string>();
    for (const req of reqs) {
      const first = await activate(req, snap, view, opts);
      expect(await activate(req, snap, view, opts)).toEqual(first);
      for (const item of first.ranked) for (const hit of item.hits) allChannels.add(hit.channel);
      const assembled = await assembleContext(req, snap, deps);
      expect(assembled.messages.length).toBeGreaterThan(3);
      expect((await assembleContext(req, snap, deps)).contextHash).toBe(assembled.contextHash);
    }
    expect([...allChannels]).toEqual(expect.arrayContaining(['constant', 'bound', 'keyword', 'fts', 'relation', 'vector']));
    for (let i = 0; i < 32; i++) {
      await activate(reqs[i % reqs.length]!, snap, view, opts);
      await assembleContext(reqs[i % reqs.length]!, snap, deps);
    }
    const recallMs: number[] = [], assemblyMs: number[] = [];
    for (let i = 0; i < 192; i++) {
      const req = reqs[i % reqs.length]!;
      let start = performance.now();
      await activate(req, snap, view, opts);
      recallMs.push(performance.now() - start);
      start = performance.now();
      await assembleContext(req, snap, deps);
      assemblyMs.push(performance.now() - start);
    }
    const p95 = (samples: number[]) => samples.sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1]!;
    const recallP95 = p95(recallMs), assemblyP95 = p95(assemblyMs);
    console.info('[V2-S5 benchmark] rows=%d n=%d recall_p95=%sms narrator_assembly_p95=%sms setup=%sms (frozen vector, no model I/O)',
      synthetic + canon, recallMs.length, recallP95.toFixed(3), assemblyP95.toFixed(3), setupMs.toFixed(3));
    expect(recallP95).toBeLessThan(12);
    expect(assemblyP95).toBeLessThan(35);
  });
});
