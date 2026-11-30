import { afterAll, beforeAll, expect, it } from 'vitest';
import { assembleContext } from '../apps/server/src/context/index.ts';
import { deriveUncertainties, diffInspector, gzipInspector, readInspector } from '../apps/server/src/context/inspector/index.ts';
import { getProfile } from '../apps/server/src/context/profiles/index.ts';
import { InspectorDiffSchema, InspectorSnapshotSchema, UncertaintyCodeSchema } from '../packages/shared/src/index.ts';
import type { ReadSnapshot, Uncertainty } from '../packages/shared/src/index.ts';
import { defaultCleaner, location, makeReq, makeSnap, npcIds, openFixture, pathTurns } from './context-fixture.ts';

let fixture: ReturnType<typeof openFixture>;
beforeAll(() => { fixture = openFixture(); });
afterAll(() => fixture?.close());

type Input = Parameters<typeof deriveUncertainties>[0];
const baseline = (): Input => ({
  profile: getProfile('narrator'), activation: { vector: 'ok' }, candidates: [],
  allocation: { budget: { total: 10_000, A: [100, 1_000], B: [0, 0], C: [200, 4_000], D: [300, 5_000] }, placements: [] },
  layout: { notes: [] }, snapshot: makeSnap(fixture.index.revision), view: fixture.view,
});
const derive = (changes: Partial<Input> = {}) => deriveUncertainties({ ...baseline(), ...changes });
const build = (snap = makeSnap(fixture.index.revision), vector: Input['activation']['vector'] = 'ok') => assembleContext(
  makeReq(snap, '请讲新的一季。'), snap,
  { lore: fixture.view, cleaner: defaultCleaner(), z1Core: '', frozenVector: { status: vector, hits: [] } },
);

it.each([
  ['timeout', 'vector_timeout'], ['unavailable', 'vector_unavailable'], ['disabled', 'vector_not_configured'],
] as const)('reports %s only for a profile that uses vector recall', (vector, code) => {
  expect(derive({ activation: { vector } })).toEqual([{ code, detail: expect.any(String) }]);
  expect(derive({ activation: { vector }, profile: getProfile('tiandao_judge') })).toEqual([]);
});

it('reports a passed cross-region card-only gate and not an unrelated or rejected gate', () => {
  expect(derive({ candidates: [
    { id: 'bound', tier: 1, gates: [{ gate: 'region', pass: true, reason: 'cross_region_primary_card_only' }] },
    { id: 'no-pass', tier: 1, gates: [{ gate: 'region', pass: false, reason: 'cross_region_primary_card_only' }] },
    { id: 'other-gate', tier: 1, gates: [{ gate: 'status', pass: true, reason: 'cross_region_primary_card_only' }] },
  ] })).toEqual([{ code: 'region_downgrade', detail: expect.any(String), refs: ['bound'] }]);
});

it('reports both deceased and destroyed overlays using sorted refs', () => {
  expect(derive({ candidates: [
    { id: 'tide-house', tier: 0, gates: [{ gate: 'status', pass: true, reason: 'overlay_destroyed_card_only' }] },
    { id: 'ferryman', tier: 1, gates: [{ gate: 'status', pass: true, reason: 'overlay_deceased_card_only' }] },
    { id: 'unrelated', tier: 0, gates: [{ gate: 'status', pass: false, reason: 'not_canon' }] },
  ] })).toEqual([{ code: 'overlay_applied', detail: expect.any(String), refs: ['ferryman', 'tide-house'] }]);
});

it('reports budget tightness at 95 percent and for any loan receipt', () => {
  const allocation = baseline().allocation;
  expect(derive()).toEqual([]);
  expect(derive({ allocation: { ...allocation, budget: { ...allocation.budget, A: [949, 1_000] } } })).toEqual([]);
  expect(derive({ allocation: { ...allocation, budget: {
    ...allocation.budget, A: [950, 1_000], C: [4_730, 4_500, 'B→C 230'], D: [60, 100, 'C→D 1'],
  } } })).toEqual([{ code: 'budget_tight', detail: 'A 950/1000 / C 4730/4500 B→C 230 / D 60/100 C→D 1' }]);
});

it('reports only placed tier 0 or 1 candidates that were trimmed', () => {
  const allocation = baseline().allocation;
  expect(derive({ candidates: [
    { id: 'trimmed-core', tier: 0 }, { id: 'trimmed-near', tier: 1 }, { id: 'trimmed-soft', tier: 2 },
    { id: 'unplaced-core', tier: 0 }, { id: 'untrimmed', tier: 1 },
  ], allocation: { ...allocation, placements: [
    { id: 'trimmed-core', slot: 'A', chars: 50, granularity: 1, trimmedFrom: 2 },
    { id: 'trimmed-near', slot: 'C', chars: 10, granularity: 0, trimmedFrom: 1 },
    { id: 'trimmed-soft', slot: 'D', chars: 20, granularity: 1, trimmedFrom: 3 },
    { id: 'untrimmed', slot: 'C', chars: 10, granularity: 2 },
  ] } })).toEqual([{ code: 'core_trimmed', detail: expect.any(String), refs: ['trimmed-core', 'trimmed-near'] }]);
});

it('reports clipped input only when the final input is shorter', () => {
  expect(derive({ input: { originalChars: 1_000, usedChars: 1_000 } })).toEqual([]);
  expect(derive({ input: { originalChars: 1_000, usedChars: 999 } }))
    .toEqual([{ code: 'input_clipped', detail: expect.any(String) }]);
});

it('finds unknown scene locations and NPCs without marking known references', () => {
  const snapshot = makeSnap(fixture.index.revision);
  const solo = getProfile('npc_companion');
  expect(derive({ profile: solo, snapshot: { state: { ...snapshot.state, scene: {
    ...snapshot.state.scene, locationId: 'unknown.location', npcIds: ['unknown.npc', npcIds[0]!, 'unknown.npc'],
  } } } })).toEqual([{ code: 'unknown_reference', detail: expect.any(String), refs: ['unknown.location', 'unknown.npc'] }]);
  expect(derive({ snapshot: { state: { ...snapshot.state, scene: { ...snapshot.state.scene, locationId: location } } } })).toEqual([]);
});

it('reports missing NPC state in scene-bound profiles, not other profiles or known state', () => {
  const known = npcIds[0]!, metadataOnly = npcIds[1]!, absent = npcIds[2]!;
  const snap = makeSnap(fixture.index.revision);
  const snapshot: Input['snapshot'] = {
    state: { ...snap.state, scene: { ...snap.state.scene, npcIds: [absent, known, metadataOnly] } },
    npcMeta: { [known]: { state: snap.state.player }, [metadataOnly]: { title: '只有一句描述' } },
  };
  expect(derive({ snapshot })).toEqual([{ code: 'npc_state_missing', detail: expect.any(String), refs: [metadataOnly, absent] }]);
  expect(derive({ snapshot, profile: getProfile('npc_companion') })).toEqual([]);
});

it('propagates index truncation and future timestamps from the actual memory layout', async () => {
  const summaries = Array.from({ length: 14 }, (_, i) => ({
    id: i + 1, level: 2 as const, owner: 'world', fromNode: null, toNode: i === 13 ? 'a1' : null, seasonIndex: 4,
    supersededBy: null, text: '这段记忆可以显示在长期记忆索引里。',
  }));
  const snap = makeSnap(fixture.index.revision, {
    headNodeId: 'a1', path: pathTurns(1, 4).map((node) => ({ ...node, dayInSeason: 3, shichen: 4 })),
    memory: { summaries },
  });
  const { inspector, messages } = await build(snap);
  expect(inspector.uncertainties).toEqual([
    { code: 'memory_index_truncated', detail: expect.any(String), refs: ['summary:1', 'summary:2'] },
    { code: 'time_anomaly', detail: expect.any(String), refs: ['summary:14'] },
  ]);
  expect(messages.some(({ text }) => text.includes('忆M14〔季｜星历二年·春·第三日｜时序待核〕'))).toBe(true);
});

it('keeps sorted, bounded refs and rejects out-of-contract uncertainty codes', () => {
  const snap = makeSnap(fixture.index.revision);
  const ids = Array.from({ length: 30 }, (_, i) => 'missing-' + String(i).padStart(2, '0'));
  const withMissing = (npcIds: string[]) => derive({ profile: getProfile('npc_companion'),
    snapshot: { state: { ...snap.state, scene: { ...snap.state.scene, npcIds } } } });
  expect(withMissing([...ids].reverse())).toEqual(withMissing(ids));
  expect(withMissing(ids)[0]?.refs).toEqual(ids.slice(0, 20));
  expect(UncertaintyCodeSchema.options).toHaveLength(19);
  expect(UncertaintyCodeSchema.options).toEqual(expect.arrayContaining([
    'focus_clamped', 'purity_violation', 'cache_prefix_changed', 'spoiler_term_hit', 'npc_intent_actor_mismatch', 'extraction_item_dropped',
  ]));
  expect(UncertaintyCodeSchema.parse('window_clamped_by_model')).toBe('window_clamped_by_model');
  expect(UncertaintyCodeSchema.safeParse('other').success).toBe(false);
});

it('omits uncertainties when everything is normal and never changes the prompt or context hash', async () => {
  const before = await build();
  expect(before.inspector).not.toHaveProperty('uncertainties');
  expect(InspectorSnapshotSchema.parse(before.inspector)).not.toHaveProperty('uncertainties');
  const after = await build(undefined, 'timeout');
  expect(after.inspector.uncertainties).toEqual([{ code: 'vector_timeout', detail: expect.any(String) }]);
  expect(after.messages).toEqual(before.messages);
  expect(after.contextHash).toBe(before.contextHash);
  expect(readInspector(gzipInspector(after.inspector))).toEqual(after.inspector);
  expect(InspectorSnapshotSchema.parse(JSON.parse(JSON.stringify(after.inspector)))).toEqual(after.inspector);
});

it('diffs added and resolved items by code and sorted refs, ignoring detail edits and not mutating either snapshot', async () => {
  const { inspector } = await build();
  const note = (code: Uncertainty['code'], refs?: string[]): Uncertainty => ({
    code, detail: '测试诊断。', ...(refs ? { refs } : {}),
  });
  const beforeRefs = ['missing-z', 'missing-a'];
  Object.freeze(beforeRefs);
  const before = {
    ...inspector, turnId: 'before',
    uncertainties: [note('unknown_reference', beforeRefs), note('vector_unavailable'), note('time_anomaly', ['summary:3'])],
  };
  const after = { ...inspector, turnId: 'after', uncertainties: [
    note('vector_timeout'), note('time_anomaly', ['summary:2']),
    { ...note('unknown_reference', ['missing-a', 'missing-z']), detail: '说明更新。' },
  ] };
  const diff = diffInspector(after, before);
  expect(InspectorDiffSchema.parse(diff)).toEqual({
    turnId: 'after', prevTurnId: 'before', added: [], removed: [], downgraded: [], uncertainties: {
      added: [note('time_anomaly', ['summary:2']), note('vector_timeout')],
      resolved: [note('time_anomaly', ['summary:3']), note('vector_unavailable')],
    },
  });
  expect(beforeRefs).toEqual(['missing-z', 'missing-a']);
  expect(diffInspector(after, after)).not.toHaveProperty('uncertainties');
  expect(diffInspector({ ...inspector, uncertainties: [] }, inspector)).not.toHaveProperty('uncertainties');
});
