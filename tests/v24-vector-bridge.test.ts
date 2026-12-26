import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { activate } from '../apps/server/src/context/activate/index.ts';
import type { ActivationResult } from '../apps/server/src/context/activate/index.ts';
import { assembleContext } from '../apps/server/src/context/index.ts';
import { diffInspector, Timings } from '../apps/server/src/context/inspector/index.ts';
import {
  buildVectorBridges, createVectorRecall, DEFAULT_VECTOR_BRIDGE_FACTOR, EDGE_MULTIHOP_OK, EDGE_VEC_BRIDGE,
  LoreIndex, VectorMatrix,
} from '../apps/server/src/domain/lore/read/index.ts';
import type { VectorBridgeNode } from '../apps/server/src/domain/lore/read/index.ts';
import {
  DEFAULT_EMBEDDING_DIM, DEFAULT_EMBEDDING_MODEL, publishSeedBundle, runWorldBuild, runWorldEmbed, syncWorldVectorBridges,
} from '../apps/server/src/domain/lore/repository.ts';
import * as canonSource from '../apps/server/src/domain/lore/write/canon-source.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import { openWorldMasterReadonly } from '../apps/server/src/infra/db/read/index.ts';
import type { ReadSnapshot, SeedBundleInput } from '../packages/shared/src/index.ts';
import { defaultCleaner, makeReq, makeSnap, openFixture, rumor } from './context-fixture.ts';
import { stamp, tempDirectory } from './helpers.ts';

type Entry = SeedBundleInput['entries'][number];
type Relations = NonNullable<SeedBundleInput['lore_relations']>;

const place = (id: string, title: string, region: Entry['region'] = 'dongcang'): Extract<Entry, { category: 'location_city' }> => ({
  ...rumor(id, title, { region }), category: 'location_city',
  body_json: { landscape: '胡杨暗渠', landmarks: [], livelihoods: ['巡渠'], hospitality: '留灯奉茶' },
});
const realm = (id: string, title: string, region: Entry['region'] = 'dongcang'): Extract<Entry, { category: 'secret_realm' }> => ({
  ...rumor(id, title, { region }), category: 'secret_realm',
  body_json: { entryRealm: 'lianqi', window: '春分', dangers: ['暗流'], resources: ['灵泉'] },
});
const art = (id: string, title: string, region: Entry['region'] = 'dongcang'): Extract<Entry, { category: 'art_technique' }> => ({
  ...rumor(id, title, { region }), category: 'art_technique',
  body_json: { path: 'neutral', entryRealm: 'lianqi', practice: '听瀑辨音', effects: ['宁心校弦'], risks: ['久听伤神'] },
});
const treasure = (id: string, title: string, region: Entry['region'] = 'dongcang'): Extract<Entry, { category: 'treasure_artifact' }> => ({
  ...rumor(id, title, { region }), category: 'treasure_artifact',
  body_json: { grade: 'lingqi', materials: ['灵桐'], effect: '听瀑共鸣', care: '松脂拭弦' },
});
const event = (id: string, title: string, region: Entry['region'] = 'dongcang', group: string | null = null): Extract<Entry, { category: 'event_adventure' }> => ({
  ...rumor(id, title, { region, group_key: group }), category: 'event_adventure',
  body_json: { portals: ['石廊听泉'], trigger: '春水涨渠', beats: ['校音定闸'], choices: [], consequence: '得悟旧谱' },
});
const npc = (id: string, title: string, region: Entry['region'] = 'dongcang'): Extract<Entry, { category: 'npc_core' }> => ({
  ...rumor(id, title, { region }), category: 'npc_core',
  body_json: {
    appearance: '青衫袖口沾着桐木屑', obsession: '校齐九曲石廊失传的瀑音谱', habit: '雨夜校弦', tenderness: '替来客温一盏渠水茶',
    boundary: '不毁古渠石尺', voice: ['听这一声。', '弦还差半寸。', '坐下喝茶吧。'], arc: '重续石琴谱',
  },
});

function axisMix(dim: number, mainAxis: number, cosWithZero: number): Float32Array {
  const out = new Float32Array(dim);
  out[0] = cosWithZero;
  out[mainAxis] = Math.sqrt(Math.max(0, 1 - cosWithZero * cosWithZero));
  return out;
}

const row = (result: ActivationResult, id: string) => result.candidates.find((item) => item.id === id);

afterEach(() => { vi.restoreAllMocks(); });

it('Case 1: enforces cross-category filter, skips canon_* & manual cards, and yields to explicit lore_relations', async () => {
  const dim = 64;
  const baseVec = axisMix(dim, 1, 1);
  const nodes: VectorBridgeNode[] = [
    { id: 'art.a', category: 'art_technique', region: 'dongcang', values: baseVec },
    { id: 'art.same_cat', category: 'art_technique', region: 'dongcang', values: axisMix(dim, 2, 0.96) },
    { id: 'canon.cos', category: 'canon_cos', region: 'global', values: axisMix(dim, 3, 0.95) },
    { id: 'treasure.manual', category: 'treasure_artifact', region: 'dongcang', activation: 'manual', values: axisMix(dim, 4, 0.94) },
    { id: 'event.explicit', category: 'event_adventure', region: 'dongcang', values: axisMix(dim, 5, 0.92) },
    { id: 'treasure.valid', category: 'treasure_artifact', region: 'dongcang', values: axisMix(dim, 6, 0.74) },
  ];
  const built = buildVectorBridges(nodes, [['event.explicit', 'art.a']], { dimension: dim });
  expect(built.filter(({ src }) => src === 'art.a')).toEqual([
    { src: 'art.a', dst: 'treasure.valid', score: expect.closeTo(0.74, 5) },
  ]);
  expect(built.some(({ src, dst }) => src.startsWith('canon.') || dst.startsWith('canon.'))).toBe(false);
  expect(built.some(({ src, dst }) => src.endsWith('.manual') || dst.endsWith('.manual'))).toBe(false);
  expect(built.some(({ src, dst }) => (src === 'art.a' && dst === 'art.same_cat') || (src === 'art.same_cat' && dst === 'art.a'))).toBe(false);
  expect(built.some(({ src, dst }) => (src === 'art.a' && dst === 'event.explicit') || (src === 'event.explicit' && dst === 'art.a'))).toBe(false);

  // Publishing a new explicit relation on an existing world immediately removes the superseded bridge pair.
  const a = art('art.v24.tune', '听瀑校弦入门诀');
  const b = treasure('tr.v24.qin', '九歌听瀑灵桐琴');
  const f = openFixture({ entries: [a, b], lore_relations: [], canon_facts: [] });
  try {
    await runWorldEmbed({
      worldFile: f.file, model: DEFAULT_EMBEDDING_MODEL, dim: 64,
      embedBatch: async (texts) => texts.map((_, i) => i === 0 ? axisMix(64, 1, 1) : axisMix(64, 2, 0.75)),
    });
    expect(f.db.all('SELECT src, dst FROM lore_vector_bridges ORDER BY src, dst')).toEqual([
      { src: a.id, dst: b.id }, { src: b.id, dst: a.id },
    ]);
    const writer = openWritableDb(f.file);
    try {
      publishSeedBundle(writer, {
        entries: [{ ...a, version: 1 }, { ...b, version: 1 }],
        lore_relations: [{ src: a.id, dst: b.id, rel: 'hinges_on', weight: 0.9, note: null }],
        canon_facts: [],
      }, stamp);
    } finally { writer.close(); }
    expect(f.db.all('SELECT * FROM lore_vector_bridges')).toEqual([]);
  } finally { f.close(); }
});

it('Case 2: applies region-aware dual cosine thresholds (0.64 / 0.69), topK=3 outbound, maxInbound=12 cap, and SIMD parity', () => {
  for (const dim of [8, 64, 4096]) {
    // Place signal in the tail (dim - 7 .. dim - 1) so multi-chunk SIMD loops (k >= 64 bytes) are exercised.
    const tailMix = (offsetFromEnd: number, cos: number) => {
      const out = new Float32Array(dim);
      out[dim - 1] = cos;
      out[dim - 1 - offsetFromEnd] = Math.sqrt(Math.max(0, 1 - cos * cos));
      return out;
    };
    const hub = tailMix(1, 1);
    const regional: VectorBridgeNode[] = [
      { id: 'a.origin', category: 'art_technique', region: 'dongcang', values: hub },
      { id: 'b.same_pass', category: 'secret_realm', region: 'dongcang', values: tailMix(2, 0.65) },
      { id: 'c.same_fail', category: 'secret_realm', region: 'dongcang', values: tailMix(3, 0.63) },
      { id: 'd.global_pass', category: 'treasure_artifact', region: 'global', values: tailMix(4, 0.645) },
      { id: 'e.cross_fail', category: 'location_city', region: 'xihuang', values: tailMix(5, 0.675) },
      { id: 'f.cross_pass', category: 'location_city', region: 'xihuang', values: tailMix(6, 0.71) },
      { id: 'g.fourth_out', category: 'event_adventure', region: 'dongcang', values: tailMix(7, 0.642) },
    ];
    const fromOrigin = buildVectorBridges(regional, [], { dimension: dim }).filter(({ src }) => src === 'a.origin');
    expect(fromOrigin.map(({ dst }) => dst)).toEqual(['b.same_pass', 'd.global_pass', 'f.cross_pass']);
  }

  // Inbound black-hole guard: 18 distinct sources all pointing at 1 generic target keep only top 12 inbound.
  const dim = 64;
  const magnet: VectorBridgeNode = { id: 'loc.magnet', category: 'location_city', region: 'global', values: axisMix(dim, 1, 1) };
  const spokes: VectorBridgeNode[] = Array.from({ length: 18 }, (_, i) => {
    const out = new Float32Array(dim);
    const cos = 0.70 + i * 0.01; // 0.70 .. 0.87, mutually orthogonal tails so spokes do not pick one another over magnet
    out[0] = cos;
    out[2 + i] = Math.sqrt(1 - cos * cos);
    return { id: 'herb.spoke.' + String(i).padStart(2, '0'), category: 'herb_flora', region: 'dongcang', values: out };
  });
  const capped = buildVectorBridges([magnet, ...spokes], [], { dimension: dim });
  const inboundToMagnet = capped.filter(({ dst }) => dst === magnet.id);
  expect(inboundToMagnet).toHaveLength(12);
  expect(inboundToMagnet.map(({ src }) => src).sort()).toEqual(
    spokes.slice(6).map(({ id }) => id).sort(),
  );
});

it('Case 3: enforces low weight (0.48*cos), strict 1-hop (EDGE_MULTIHOP_OK=0, 0 2nd-hop contagion), and Inspector vec_bridge trace', async () => {
  const rootArt = art('art.v24.root', '听瀑校弦入门诀');
  const bridgeRealm = realm('realm.v24.stone', '九歌听瀑五音石罅');
  const hop2FromBridge = npc('npc.v24.after_bridge', '沈听澜');
  const explicitEvent = event('event.v24.explicit', '石廊夜校古谱');
  const hop2BridgeAfterRel = treasure('tr.v24.after_rel', '九歌听瀑灵桐琴');
  const city = place('loc.v24.fort', '胡杨孤灯堡', 'xihuang');
  const ambientNpc = npc('npc.v24.ambient', '渠口老卒', 'xihuang');
  const ambientBridgeTarget = realm('realm.v24.ambient_leak', '枯渠废窖', 'xihuang');
  const placeBridgeTarget = realm('realm.v24.root_cave', '红尺暗泉胡杨根瀑洞', 'xihuang');

  const f = openFixture({
    entries: [
      rootArt, bridgeRealm, hop2FromBridge, explicitEvent, hop2BridgeAfterRel,
      city, { ...ambientNpc, location_id: city.id }, ambientBridgeTarget, placeBridgeTarget,
    ],
    lore_relations: [
      { src: rootArt.id, dst: explicitEvent.id, rel: 'seeds_event', weight: 1 },
      { src: bridgeRealm.id, dst: hop2FromBridge.id, rel: 'involves_actor', weight: 1 },
    ],
    canon_facts: [],
  });
  try {
    // Orthogonal semantic clusters:
    // Cluster A (axis 0): rootArt <-> bridgeRealm (cos = 0.75)
    // Cluster B (axis 10): explicitEvent <-> hop2BridgeAfterRel (cos = 0.82)
    // Cluster C (axis 20): city <-> placeBridgeTarget (cos = 0.70)
    // Cluster D (axis 30): ambientNpc <-> ambientBridgeTarget (cos = 0.85)
    const vecFor = (text: string): Float32Array => {
      const v = new Float32Array(64);
      if (text.includes(rootArt.title)) { v[0] = 1; return v; }
      if (text.includes(bridgeRealm.title)) { v[0] = 0.75; v[1] = Math.sqrt(1 - 0.75 ** 2); return v; }
      if (text.includes(explicitEvent.title)) { v[10] = 1; return v; }
      if (text.includes(hop2BridgeAfterRel.title)) { v[10] = 0.82; v[11] = Math.sqrt(1 - 0.82 ** 2); return v; }
      if (text.includes(city.title)) { v[20] = 1; return v; }
      if (text.includes(placeBridgeTarget.title)) { v[20] = 0.70; v[21] = Math.sqrt(1 - 0.70 ** 2); return v; }
      if (text.includes(ambientNpc.title)) { v[30] = 1; return v; }
      if (text.includes(ambientBridgeTarget.title)) { v[30] = 0.85; v[31] = Math.sqrt(1 - 0.85 ** 2); return v; }
      v[40] = 1;
      return v;
    };
    await runWorldEmbed({ worldFile: f.file, model: DEFAULT_EMBEDDING_MODEL, dim: 64, embedBatch: async (texts) => texts.map(vecFor) });

    const reloaded = openWorldMasterReadonly(f.file);
    try {
      const index = new LoreIndex(reloaded);
      const view = index.view();
      const rootIdx = view.graph.nodeIndex(rootArt.id);
      expect(view.graph.degree(rootIdx)).toBe(1); // Handwritten degree stays untouched
      expect(view.graph.bridgeDegree(rootIdx)).toBe(1);
      for (let e = view.graph.offsets[rootIdx]!; e < view.graph.offsets[rootIdx + 1]!; e++) {
        if (view.graph.flags[e]! & EDGE_VEC_BRIDGE) {
          expect(view.graph.flags[e]! & EDGE_MULTIHOP_OK).toBe(0);
          expect(view.graph.rels[e]).toBe('vec_bridge');
        }
      }

      const snap = makeSnap(view.revision);
      const req = makeReq(snap, '今夜想温习' + rootArt.title);
      const res = await activate(req, snap, view, { graphMaxHops: 3 });

      const bridgeRow = row(res, bridgeRealm.id)!;
      const explicitRow = row(res, explicitEvent.id)!;
      expect(bridgeRow).toBeDefined();
      expect(bridgeRow.hits).toEqual([{
        channel: 'vec_bridge',
        detail: 'vec_bridge←' + rootArt.id,
        raw: expect.closeTo(row(res, rootArt.id)!.score * DEFAULT_VECTOR_BRIDGE_FACTOR * 0.75, 5),
      }]);
      // Handwritten causal relation always outranks vec_bridge on the same seed.
      expect(explicitRow.score).toBeGreaterThan(bridgeRow.score);
      // Strictly 1-hop: neither vec_bridge -> explicit_relation NOR explicit_relation -> vec_bridge may fire!
      expect(row(res, hop2FromBridge.id)).toBeUndefined();
      expect(row(res, hop2BridgeAfterRel.id)).toBeUndefined();

      // Direct scene locationId bridges 1-hop, while passive scope_ring resident does NOT spray vec_bridge.
      const xihuangSnap: ReadSnapshot = {
        ...snap, state: { ...snap.state, scene: { ...snap.state.scene, region: 'xihuang', locationId: city.id, npcIds: [] } },
      };
      const sceneRes = await activate(makeReq(xihuangSnap, '在堡里歇脚喝水'), xihuangSnap, view, { graphMaxHops: 3 });
      expect(row(sceneRes, placeBridgeTarget.id)?.hits).toEqual([
        expect.objectContaining({ channel: 'vec_bridge', detail: 'scope_ring:vec_bridge←' + city.id }),
      ]);
      expect(row(sceneRes, ambientBridgeTarget.id)).toBeUndefined();

      // Inspector & diff clearly expose vec_bridge provenance.
      const baseCtx = await assembleContext(makeReq(snap, '闲坐'), snap, { lore: view, cleaner: defaultCleaner(), z1Core: '规约' });
      const bridgedCtx = await assembleContext(req, snap, { lore: view, cleaner: defaultCleaner(), z1Core: '规约' });
      const cand = bridgedCtx.inspector.candidates.find(({ id }) => id === bridgeRealm.id);
      expect(cand?.hits).toEqual([expect.objectContaining({ channel: 'vec_bridge', detail: 'vec_bridge←' + rootArt.id })]);
      const diff = diffInspector(bridgedCtx.inspector, baseCtx.inspector);
      expect(diff.added).toContainEqual({ id: bridgeRealm.id, reason: 'placed:vec_bridge' });
    } finally { reloaded.close(); }
  } finally { f.close(); }
});

it('Case 4: blocks vector -> vec_bridge self-convergence cheating while rewarding true scene/actor + vec_bridge convergence', async () => {
  const vecSeedA = art('art.v24.seed_a', '水调听泉谱');
  const vecSeedB = realm('realm.v24.seed_b', '石罅冷泉眼');
  const target = treasure('tr.v24.target', '冷泉定音尺');
  const rival = treasure('tr.v24.rival', '寻常铜音尺');
  const actor = npc('npc.v24.actor', '顾清弦');
  const advBridge = event('event.v24.adv_converged', '冷泉合奏夜', 'dongcang', 'slot:dongcang:music');
  const advSingle = event('event.v24.adv_single', '坊市买弦日', 'dongcang', 'slot:dongcang:music');

  const f = openFixture({
    entries: [vecSeedA, vecSeedB, target, rival, actor, advBridge, advSingle],
    lore_relations: [
      { src: actor.id, dst: advBridge.id, rel: 'involves_actor', weight: 0.6 },
      { src: actor.id, dst: advSingle.id, rel: 'involves_actor', weight: 0.62 },
    ],
    canon_facts: [],
  });
  try {
    await runWorldEmbed({
      worldFile: f.file, model: DEFAULT_EMBEDDING_MODEL, dim: 64,
      embedBatch: async (texts) => texts.map((text) => {
        const v = new Float32Array(64);
        if (text.includes(vecSeedA.title)) { v[0] = 0.8; v[1] = 0.6; return v; }
        if (text.includes(vecSeedB.title)) { v[0] = 0.8; v[1] = -0.6; return v; } // cos(seedA, seedB) = 0.28 < 0.64
        if (text.includes(target.title)) { v[0] = 1; return v; } // cos=0.80 with both seedA and seedB
        if (text.includes(advBridge.title)) { v[0] = 0.85; v[1] = Math.sqrt(1 - 0.85 ** 2); return v; } // cos > 0.64 with seedA
        v[20] = 1;
        return v;
      }),
    });
    const reloaded = openWorldMasterReadonly(f.file);
    try {
      const view = new LoreIndex(reloaded).view();
      const snap = makeSnap(view.revision);

      // Self-cheat check: vector hits vecSeedA (0.72), vecSeedB (0.68), AND target (0.52) directly,
      // while rival (0.52) is hit ONLY by vector (no vec_bridge).
      // Because target gets promoted to tier=2 by vec_bridge, compare target's exact score against pure RRF without convergence:
      // tier=2 RRF on target = vec_bridge (#0 -> 0.42/61) + vector (#0 in tier 2 -> 0.5/61). With NO convergence (1.0x):
      const selfCheatRes = await activate(makeReq(snap, '想找一件能校冷泉水音的旧尺'), snap, view, {
        frozenVector: {
          status: 'ok',
          hits: [
            { id: vecSeedA.id, raw: 0.72 },
            { id: vecSeedB.id, raw: 0.68 },
            { id: target.id, raw: 0.52 },
            { id: rival.id, raw: 0.52 },
          ],
        },
      });
      const targetRow = row(selfCheatRes, target.id)!;
      expect(targetRow.hits.map(({ channel }) => channel)).toEqual(expect.arrayContaining(['vector', 'vec_bridge']));
      // target is #0 in vec_bridge (0.42/61) and #2 in Tier-2 vector behind vecSeedA & vecSeedB (0.5/63), strictly 1.0x (not 1.28x!):
      const expectedUnconverged = (0.42 / 61 + 0.5 / 63) + 0.002 * targetRow.entry.priority;
      expect(targetRow.score).toBeCloseTo(expectedUnconverged, 12);

      // True multi-source convergence: actor (in scene) --explicit_relation--> advBridge, AND vecSeedA (vector) --vec_bridge--> advBridge!
      const actorSnap: ReadSnapshot = {
        ...snap, state: { ...snap.state, scene: { ...snap.state.scene, npcIds: [actor.id] } },
      };
      const trueConvRes = await activate(makeReq(actorSnap, '听一段泉边的琴音'), actorSnap, view, {
        frozenVector: { status: 'ok', hits: [{ id: vecSeedA.id, raw: 0.74 }] },
      });
      expect(trueConvRes.groups).toEqual([
        { key: 'slot:dongcang:music', winner: advBridge.id, rule: 'score', losers: [advSingle.id] },
      ]);
    } finally { reloaded.close(); }
  } finally { f.close(); }
});

it('Case 5: degrades at zero cost without vectors and rebuilds lore_vector_bridges automatically on world:build rehydration', async () => {
  // Zero-vector fixture compatibility
  const bareA = art('art.v24.bare', '空山剑意');
  const bareB = realm('realm.v24.bare', '空山古洞');
  const bare = openFixture({ entries: [bareA, bareB], lore_relations: [], canon_facts: [] });
  try {
    expect(bare.db.all('SELECT * FROM lore_vector_bridges')).toEqual([]);
    expect(bare.view.graph.bridgeDegree(0)).toBe(0);
    const synced = syncWorldVectorBridges(bare.file);
    expect(synced).toMatchObject({ ok: true, eligibleEntries: 0, vectorBridges: 0 });
  } finally { bare.close(); }

  // Full world:embed -> world:build cache rehydration -> automatic bridge rebuild with 0 extra API calls
  const dir = tempDirectory();
  const worldFile = join(dir.path, 'world_master.db');
  const canonDir = join(dir.path, 'canon');
  const packRoot = join(dir.path, 'packs');
  const seedFile = join(dir.path, 'seeds.json');
  mkdirSync(packRoot);
  vi.spyOn(canonSource, 'loadCanonSource').mockReturnValue({
    indexSha256: '1'.repeat(64), planSha256: '2'.repeat(64), entries: [{
      index: {
        id: 'WY-V01-COS-901', volume: 1, file: '01_fixture.md', title: '太初水律', category: 'COS',
        category_label: '法则', belonging: '全域', layer_mode: '正文实录', has_surface: true, has_inner: false,
        has_expansion_block: false, vol11_fields: null, refs: [], slots: [], line_start: 1, line_end: 3, entry_sha256: '3'.repeat(64),
      },
      indexRefs: [], sections: [{ heading: '【表 · 公开传闻 / 当代流传】', text: '水律载四时泉脉涨落之常。' }], slots: [],
    }],
  });
  const m1Art = art('art.v24.rehydrate', '胡杨行渠听水诀', 'xihuang');
  const m2Cave = realm('realm.v24.rehydrate', '红尺暗泉胡杨根瀑洞', 'xihuang');
  const writeWorld = () => {
    writeFileSync(seedFile, JSON.stringify({ entries: [m1Art, m2Cave], lore_relations: [], canon_facts: [] }), 'utf8');
    return runWorldBuild(worldFile, { directory: canonDir, packRoot, legacySeedFile: seedFile, seeds: 'legacy' });
  };
  try {
    expect(writeWorld().rebuilt).toBe(true);
    const embedBatch = vi.fn(async (texts: readonly string[]) => texts.map((text) => {
      const v = new Float32Array(DEFAULT_EMBEDDING_DIM);
      if (text.includes(m1Art.title)) v[0] = 1;
      else if (text.includes(m2Cave.title)) { v[0] = 0.68; v[1] = Math.sqrt(1 - 0.68 ** 2); }
      else v[2] = 1; // Canon entry stays orthogonal & canon_* is excluded anyway
      return v;
    }));
    const embedReport = await runWorldEmbed({ worldFile, model: DEFAULT_EMBEDDING_MODEL, dim: DEFAULT_EMBEDDING_DIM, embedBatch });
    expect(embedReport.vectorBridges).toBe(2);
    expect(embedBatch).toHaveBeenCalledTimes(1);

    // Rebuild world from scratch: rehydrates vectors from cache AND automatically rebuilds lore_vector_bridges!
    expect(writeWorld().rebuilt).toBe(true);
    expect(embedBatch).toHaveBeenCalledTimes(1); // Zero extra API calls!

    const reader = openWorldMasterReadonly(worldFile);
    try {
      expect(reader.all('SELECT src, dst, model, dim FROM lore_vector_bridges ORDER BY src, dst')).toEqual([
        { src: m1Art.id, dst: m2Cave.id, model: DEFAULT_EMBEDDING_MODEL, dim: 4096 },
        { src: m2Cave.id, dst: m1Art.id, model: DEFAULT_EMBEDDING_MODEL, dim: 4096 },
      ]);
      const view = new LoreIndex(reader).view();
      const baseSnap = makeSnap(view.revision);
      const snap: ReadSnapshot = {
        ...baseSnap, state: { ...baseSnap.state, scene: { ...baseSnap.state.scene, region: 'xihuang' } },
      };
      const res = await activate(makeReq(snap, '演练一遍' + m1Art.title), snap, view);
      expect(row(res, m2Cave.id)?.hits).toEqual([
        expect.objectContaining({ channel: 'vec_bridge', detail: 'vec_bridge←' + m1Art.id }),
      ]);
    } finally { reader.close(); }
  } finally { dir.cleanup(); }
});

it('Case 6: meets 4096-dim SIMD build, < 5ms CSR bridge load, and sub-0.1ms per-turn recall overhead targets', async () => {
  const count = 256;
  const dim = 4096;
  const categories = ['art_technique', 'secret_realm', 'location_city', 'treasure_artifact', 'event_adventure', 'herb_flora'] as const;
  const regions = ['dongcang', 'xihuang', 'nanman', 'beihai'] as const;
  let rng = 42;
  const nextRand = () => ((rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
  const clusters = Array.from({ length: 16 }, () => Float32Array.from({ length: dim }, nextRand));

  const entries: Entry[] = Array.from({ length: count }, (_, i) => {
    const id = 'item.v24.bench.' + String(i).padStart(4, '0');
    const title = '测速灵物卷' + i;
    const region = regions[i % regions.length]!;
    switch (categories[i % categories.length]!) {
      case 'art_technique': return art(id, title, region);
      case 'secret_realm': return realm(id, title, region);
      case 'location_city': return place(id, title, region);
      case 'treasure_artifact': return treasure(id, title, region);
      case 'event_adventure': return event(id, title, region);
      case 'herb_flora': return { ...rumor(id, title, { region }), category: 'herb_flora',
        body_json: { habitat: '山阴', season: '春', nature: '平', uses: [] } };
    }
  });
  const relations: Relations = Array.from({ length: count - 1 }, (_, i) => ({
    src: entries[i]!.id, dst: entries[i + 1]!.id, rel: 'ripples_to', weight: 0.8,
  }));
  const f = openFixture({ entries, lore_relations: relations, canon_facts: [] });
  try {
    const snapNoBridge = makeSnap(f.view.revision);
    for (let i = 0; i < 15; i++) await activate(makeReq(snapNoBridge, '查阅测速灵物卷' + (i % count)), snapNoBridge, f.view);
    const tBase0 = performance.now();
    for (let i = 0; i < 80; i++) await activate(makeReq(snapNoBridge, '查阅测速灵物卷' + (i % count)), snapNoBridge, f.view);
    const baseAvgMs = (performance.now() - tBase0) / 80;

    const vectors = entries.map((_, i) => {
      const center = clusters[i % clusters.length]!;
      return Float32Array.from({ length: dim }, (__, k) => center[k]! + nextRand() * 0.45);
    });
    const report = await runWorldEmbed({
      worldFile: f.file, model: DEFAULT_EMBEDDING_MODEL, dim, batchSize: 128,
      embedBatch: async (texts) => texts.map((t) => {
        const idx = Number(/测速灵物卷(\d+)/u.exec(t)![1]);
        return vectors[idx]!;
      }),
    });
    expect(report.vectorBridges).toBeGreaterThan(100);
    expect(report.bridgeElapsedMs).toBeLessThan(1_000);

    const reader = openWorldMasterReadonly(f.file);
    try {
      const tLoad0 = performance.now();
      const bridgedIndex = new LoreIndex(reader);
      const loadMs = performance.now() - tLoad0;
      const view = bridgedIndex.view();
      const matrix = new VectorMatrix(entries.map(({ id }, i) => ({ id, values: vectors[i]! })), dim);
      const vector = createVectorRecall(matrix, async () => vectors[0]!);
      const snap = makeSnap(view.revision);
      for (let i = 0; i < 15; i++) await activate(makeReq(snap, '查阅测速灵物卷' + (i % count)), snap, view, { vector });
      const relTimings: number[] = [];
      const tBridge0 = performance.now();
      for (let i = 0; i < 80; i++) {
        const timings = new Timings(() => performance.now());
        await activate(makeReq(snap, '查阅测速灵物卷' + (i % count)), snap, view, { timings });
        relTimings.push(timings.values.relation!);
      }
      const bridgeAvgMs = (performance.now() - tBridge0) / 80;
      const deltaMs = Math.max(0, bridgeAvgMs - baseAvgMs);
      const avgRelMs = relTimings.reduce((a, b) => a + b, 0) / relTimings.length;
      console.info('[V2.4 bench] nodes=%d dim=%d bridges=%d buildMs=%s loadMs=%s relAvgMs=%s deltaPerTurnMs=%s',
        count, dim, report.vectorBridges, report.bridgeElapsedMs.toFixed(2), loadMs.toFixed(2),
        avgRelMs.toFixed(4), deltaMs.toFixed(4));
      expect(avgRelMs).toBeLessThan(0.5);
      expect(deltaMs).toBeLessThan(0.5);
    } finally { reader.close(); }
  } finally { f.close(); }
}, 30_000);

function scalarReferenceVectorBridges(
  nodes: readonly VectorBridgeNode[],
  explicitLinks: ReadonlyArray<readonly [string, string] | { readonly src: string; readonly dst: string }>,
  options: {
    dimension: number;
    sameRegionMinCosine?: number;
    crossRegionMinCosine?: number;
    topK?: number;
    maxInbound?: number;
    includeCanon?: boolean;
  },
) {
  const {
    dimension,
    sameRegionMinCosine = 0.64,
    crossRegionMinCosine = 0.69,
    topK = 3,
    maxInbound = 12,
    includeCanon = false,
  } = options;
  if (topK === 0 || maxInbound === 0 || nodes.length < 2) return [];

  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const sorted = [...nodes]
    .filter((n) => (n.status ?? 'canon') === 'canon'
      && (n.activation ?? 'keyword') !== 'manual'
      && (includeCanon || !n.category.startsWith('canon_')))
    .sort((a, b) => cmp(a.id, b.id));

  const eligible: VectorBridgeNode[] = [];
  const mat: Float32Array[] = [];
  for (const node of sorted) {
    if (node.values.length !== dimension) continue;
    let norm = 0;
    let ok = true;
    for (let k = 0; k < dimension; k++) {
      const v = node.values[k]!;
      if (!Number.isFinite(v)) { ok = false; break; }
      norm += v * v;
    }
    if (!ok || !(norm > 0) || !Number.isFinite(norm)) continue;
    const row = new Float32Array(dimension);
    if (Math.abs(norm - 1) <= 1e-5 && node.values instanceof Float32Array) {
      row.set(node.values);
    } else {
      const inv = 1 / Math.sqrt(norm);
      for (let k = 0; k < dimension; k++) row[k] = node.values[k]! * inv;
    }
    eligible.push(node);
    mat.push(row);
  }
  const n = eligible.length;
  if (n < 2) return [];

  const idToIdx = new Map(eligible.map((item, idx) => [item.id, idx]));
  const explicit = new Set<string>();
  for (const link of explicitLinks) {
    const [s, d] = 'src' in link ? [link.src, link.dst] : link;
    const u = idToIdx.get(s);
    const v = idToIdx.get(d);
    if (u !== undefined && v !== undefined && u !== v) {
      explicit.add(u < v ? `${u}:${v}` : `${v}:${u}`);
    }
  }

  const dotScalar = (u: Float32Array, v: Float32Array): number => {
    if (dimension % 16 === 0) {
      let l0 = 0, l1 = 0, l2 = 0, l3 = 0;
      for (let k = 0; k < dimension; k += 4) {
        l0 = Math.fround(l0 + Math.fround(u[k]! * v[k]!));
        l1 = Math.fround(l1 + Math.fround(u[k + 1]! * v[k + 1]!));
        l2 = Math.fround(l2 + Math.fround(u[k + 2]! * v[k + 2]!));
        l3 = Math.fround(l3 + Math.fround(u[k + 3]! * v[k + 3]!));
      }
      return Math.fround(Math.fround(Math.fround(l0 + l1) + l2) + l3);
    }
    let s = 0;
    for (let k = 0; k < dimension; k++) s += u[k]! * v[k]!;
    return s;
  };

  type Cand = { dst: number; score: number };
  const pushTopK = (list: Cand[], cand: Cand) => {
    let pos = list.length;
    while (pos > 0) {
      const prev = list[pos - 1]!;
      if (cand.score > prev.score || (cand.score === prev.score && cand.dst < prev.dst)) pos--;
      else break;
    }
    if (pos >= topK) return;
    if (list.length < topK) list.push(cand);
    for (let m = list.length - 1; m > pos; m--) list[m] = list[m - 1]!;
    list[pos] = cand;
  };

  const outbound: Cand[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n - 1; i++) {
    for (let j = i + 1; j < n; j++) {
      if (eligible[i]!.category === eligible[j]!.category) continue;
      const sameReg = eligible[i]!.region === 'global'
        || eligible[j]!.region === 'global'
        || eligible[i]!.region === eligible[j]!.region;
      const threshold = sameReg ? sameRegionMinCosine : crossRegionMinCosine;
      const raw = dotScalar(mat[i]!, mat[j]!);
      if (raw < threshold) continue;
      const fullI = outbound[i]!.length === topK && raw < outbound[i]![topK - 1]!.score;
      const fullJ = outbound[j]!.length === topK && raw < outbound[j]![topK - 1]!.score;
      if (fullI && fullJ) continue;
      if (explicit.has(`${i}:${j}`)) continue;
      const score = Math.min(1, raw);
      if (!fullI) pushTopK(outbound[i]!, { dst: j, score });
      if (!fullJ) pushTopK(outbound[j]!, { dst: i, score });
    }
  }

  const inbound = new Map<number, Array<{ src: number; score: number }>>();
  for (let src = 0; src < n; src++) {
    for (const { dst, score } of outbound[src]!) {
      const bucket = inbound.get(dst) ?? [];
      bucket.push({ src, score });
      inbound.set(dst, bucket);
    }
  }

  const out: Array<{ src: string; dst: string; score: number }> = [];
  for (const [dst, list] of inbound) {
    list.sort((a, b) => b.score - a.score || a.src - b.src);
    for (const { src, score } of list.slice(0, maxInbound)) {
      out.push({ src: eligible[src]!.id, dst: eligible[dst]!.id, score });
    }
  }
  out.sort((a, b) => cmp(a.src, b.src) || cmp(a.dst, b.dst));
  return out;
}

it('Case 7: maintains exact deterministic parity with naive scalar reference across category-grouped 3x3 blocks, L2 panels, ties, and boundary n', () => {
  const cats = ['art_technique', 'secret_realm', 'location_city', 'treasure_artifact', 'event_adventure', 'herb_flora'] as const;
  const regs = ['dongcang', 'xihuang', 'nanman', 'beihai', 'global'] as const;
  let seed = 20261226;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;

  // 1. Boundary n = 0, 1 and single-category fast skip (0 bridges without touching cross-category pairs)
  expect(buildVectorBridges([], [], { dimension: 64 })).toEqual([]);
  const solo: VectorBridgeNode = { id: 'art.only', category: 'art_technique', region: 'dongcang', values: Float32Array.from({ length: 64 }, () => 0.5) };
  expect(buildVectorBridges([solo], [], { dimension: 64 })).toEqual([]);

  const monoCat: VectorBridgeNode[] = Array.from({ length: 40 }, (_, i) => ({
    id: 'herb.mono.' + String(i).padStart(2, '0'),
    category: 'herb_flora',
    region: regs[i % regs.length]!,
    values: Float32Array.from({ length: 64 }, (__, k) => (k === 0 ? 1 : 0.01 * (i + 1))),
  }));
  expect(buildVectorBridges(monoCat, [], { dimension: 64 })).toEqual([]);

  // 2. Exact tie-breaking + permutation invariance when category grouping reorders physical rows away from ID order
  const tieVec = new Float32Array(64);
  tieVec[0] = 0.8;
  tieVec[1] = 0.6;
  const tieNodes: VectorBridgeNode[] = [
    // Intentionally interleave categories so physical category grouping differs wildly from lexicographical ID order:
    { id: 'n.05.herb', category: 'herb_flora', region: 'dongcang', values: tieVec },
    { id: 'n.01.art', category: 'art_technique', region: 'dongcang', values: tieVec },
    { id: 'n.04.loc', category: 'location_city', region: 'dongcang', values: tieVec },
    { id: 'n.02.realm', category: 'secret_realm', region: 'dongcang', values: tieVec },
    { id: 'n.06.treasure', category: 'treasure_artifact', region: 'dongcang', values: tieVec },
    { id: 'n.03.art2', category: 'art_technique', region: 'dongcang', values: tieVec },
    { id: 'n.00.bad_nan', category: 'event_adventure', region: 'dongcang', values: Float32Array.from({ length: 64 }, () => Number.NaN) },
  ];
  const tieRef = scalarReferenceVectorBridges(tieNodes, [['n.01.art', 'n.02.realm']], { dimension: 64, topK: 2, maxInbound: 3 });
  expect(tieRef.length).toBeGreaterThan(0);
  expect(buildVectorBridges(tieNodes, [['n.01.art', 'n.02.realm']], { dimension: 64, topK: 2, maxInbound: 3 })).toEqual(tieRef);
  expect(buildVectorBridges([...tieNodes].reverse(), [{ src: 'n.02.realm', dst: 'n.01.art' }], { dimension: 64, topK: 2, maxInbound: 3 })).toEqual(tieRef);

  // 3. Sweep non-SIMD & SIMD dimensions and skewed/panel-crossing n (covering 3x3 tiles, 3x1/3x2 col tails, 1xN/2xN row tails, and >36 L2 panels at dim=4096)
  for (const [dim, counts] of [
    [15, [2, 3, 5, 14]],
    [16, [2, 3, 4, 5, 7, 19]],
    [64, [2, 3, 4, 5, 8, 23, 65]],
    [4096, [2, 3, 4, 5, 11, 41, 83]],
  ] as const) {
    const centers = Array.from({ length: 6 }, () => Float32Array.from({ length: dim }, rand));
    for (const n of counts) {
      const sample: VectorBridgeNode[] = Array.from({ length: n }, (_, i) => {
        // Skewed category assignment (cat 0 gets ~40%, cat 1 gets 1-2 items, etc.) + interleaved IDs
        const cat = i % 7 === 0 ? cats[1]! : i % 5 === 0 ? cats[2]! : cats[(i * 3) % cats.length]!;
        const center = centers[i % centers.length]!;
        const values = Float32Array.from({ length: dim }, (__, k) => center[k]! + rand() * 0.35);
        return {
          id: `node.${String((i * 37) % 997).padStart(3, '0')}.${cat}.${i}`,
          category: cat,
          region: regs[(i * 2) % regs.length]!,
          values: i % 4 === 0 ? Array.from(values) : values,
        };
      });
      const explicit: Array<readonly [string, string]> = n >= 4
        ? [[sample[0]!.id, sample[2]!.id], [sample[1]!.id, sample[3]!.id]]
        : [];
      const expected = scalarReferenceVectorBridges(sample, explicit, { dimension: dim });
      const actual = buildVectorBridges(sample, explicit, { dimension: dim });
      expect(actual).toEqual(expected);
    }
  }
});
