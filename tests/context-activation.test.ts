import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { activate } from '../apps/server/src/context/activate/index.ts';
import type { ActivationOptions, ActivationResult } from '../apps/server/src/context/activate/index.ts';
import { createVectorRecall, VectorMatrix } from '../apps/server/src/domain/lore/read/index.ts';
import type { LoreView } from '../apps/server/src/domain/lore/read/index.ts';
import type { ContextRequest, ReadSnapshot } from '../packages/shared/src/index.ts';
import { faction, location, makeReq, makeSnap, npcIds, openFixture, pathTurns } from './context-fixture.ts';

let fixture: ReturnType<typeof openFixture>;
let bare: ReadSnapshot;
beforeAll(() => {
  fixture = openFixture();
  bare = makeSnap(fixture.index.revision);
});
afterAll(() => fixture?.close());

const query = (input: string, snap = bare, changes: Partial<ContextRequest> = {}, view?: LoreView, options?: ActivationOptions) =>
  activate(makeReq(snap, input, changes), snap, view ?? fixture.view, options);
const ranked = (result: ActivationResult, id: string) => result.ranked.find((row) => row.id === id);
const rejected = (result: ActivationResult, id: string) => result.candidates.find((row) => row.id === id && !row.allowed);
const kw = (result: ActivationResult, id: string) => ranked(result, id)?.hits.find(({ channel }) => channel === 'keyword');
const withHistory = (turns = 1, activationIds: string[] = []) => {
  const path = pathTurns(turns);
  return { ...bare, path, headNodeId: path.at(-1)!.id, turnActivations: activationIds.map((loreId) => ({
    userNodeId: 'u1', outputNodeId: 'a1', loreId, granularity: 1 as const, seasonIndex: 3,
  })) };
};
const says = (text: string, speaker: string | null, role: 'user' | 'narrator' = 'narrator'): ReadSnapshot => ({
  ...bare, path: [{ id: 'said', role, speaker, summary: null, contentCanon: text, seasonIndex: 4 }], headNodeId: 'said',
});

const golden: [string, () => Promise<void>][] = [
  ['01 constant belongs to tier zero', async () => {
    const row = ranked(await query(''), 'test.constant');
    expect(row?.hits).toEqual([{ channel: 'constant', detail: 'constant', raw: 1 }]);
    expect(row?.tier).toBe(0);
  }],
  ['02 all six scene binding dimensions without keywords', async () => {
    const result = await query('', { ...bare, playerFactionId: faction, activeEventIds: ['test.event.id'],
      state: { ...bare.state, scene: { region: 'dongcang', locationId: location, npcIds: [npcIds[0]!] } } });
    for (const id of [location, npcIds[0]!, faction, ...['npc', 'location', 'season', 'term', 'event', 'faction'].map((type) => 'test.bound_' + type)]) {
      const row = ranked(result, id);
      expect(row?.tier, id).toBe(0);
      expect(row?.hits.map(({ channel }) => channel), id).toContain('bound');
    }
  }],
  ['03 two Han characters hit AC only', async () => {
    expect(ranked(await query('寒灯'), 'test.two')?.hits.map(({ channel }) => channel)).toEqual(['keyword']);
  }],
  ['04 three Han characters keep main name evidence', async () => {
    const row = ranked(await query('聚气丹'), 'test.three');
    expect(row?.hits.map(({ channel }) => channel)).toEqual(['keyword']); // Titles are keys, not part of the body-only FTS.
    expect(row?.primary).toBe(true);
  }],
  ['05 alias raw 0.8', async () => { expect(kw(await query('夜盏'), 'test.two')?.raw).toBe(0.8); }],
  ['06 repetitions and maximum weight', async () => {
    expect(kw(await query('寒灯夜盏'), 'test.two')?.raw).toBe(1.1);
    expect(kw(await query('寒灯夜盏寒灯夜盏寒灯'), 'test.two')?.raw).toBe(1.3);
  }],
  ['07 precompiled approved regex hits alternatives', async () => {
    const hit = kw(await query('今日细雪落'), 'test.regex');
    expect(hit?.detail).toContain('(?:轻雨|细雪)落');
  }],
  ['08 FTS retrieves a body phrase without key hits', async () => {
    const row = ranked(await query('请问无声铃的来历'), 'test.fts');
    expect(row?.tier).toBe(3);
    expect(row?.hits[0]).toMatchObject({ channel: 'fts', detail: 'bm25' });
    expect(row?.hits[0]?.raw).toBeGreaterThan(0);
  }],
  ['09 relation expands one weighted hop only', async () => {
    const result = await query('药炉');
    const row = ranked(result, 'test.rel_target');
    expect(row?.tier).toBe(2);
    expect(row?.hits[0]?.raw).toBeCloseTo((1 / 61 + 0.15) * 0.7 * 0.5);
    expect(ranked(result, 'test.rel_second')).toBeUndefined();
  }],
  ['10 AND_ANY accepts one', async () => { expect(kw(await query('引露新伞'), 'test.and_any')).toBeDefined(); }],
  ['11 AND_ANY rejects none', async () => { expect(kw(await query('引露'), 'test.and_any')).toBeUndefined(); }],
  ['12 AND_ALL can use distinct eligible segments', async () => {
    expect(kw(await query('引水暖茶', says('新伞', npcIds[0]!)), 'test.and_all')).toBeDefined();
  }],
  ['13 AND_ALL rejects missing operands', async () => { expect(kw(await query('引水暖茶'), 'test.and_all')).toBeUndefined(); }],
  ['14 NOT_ANY accepts none', async () => { expect(kw(await query('熬汤'), 'test.not_any')).toBeDefined(); }],
  ['15 NOT_ANY rejects a single secondary', async () => { expect(kw(await query('熬汤暖茶'), 'test.not_any')).toBeUndefined(); }],
  ['16 NOT_ALL accepts one but not both', async () => { expect(kw(await query('煮雪新伞'), 'test.not_all')).toBeDefined(); }],
  ['17 NOT_ALL rejects both', async () => { expect(kw(await query('煮雪新伞暖茶'), 'test.not_all')).toBeUndefined(); }],
  ['18 NPC-only keywords reject current player input', async () => {
    expect(ranked(await query('满仓'), 'test.speaker')).toBeUndefined();
  }],
  ['19 independently tagged NPC message matches', async () => {
    expect(kw(await query('', says('满仓', npcIds[0]!)), 'test.speaker')?.detail).toContain('@test.npc.a#1');
  }],
  ['20 narration without an NPC speaker is not NPC speech', async () => {
    expect(ranked(await query('', says('满仓', null)), 'test.speaker')).toBeUndefined();
  }],
  ['21 scanDepth zero excludes even a prior speaker match', async () => {
    expect(ranked(await query('', says('盐末', 'player', 'user')), 'test.shallow')).toBeUndefined();
    expect(kw(await query('盐末'), 'test.shallow')).toBeDefined();
  }],
  ['22 non-canon entries are rejected', async () => {
    expect(rejected(await query('纸鹤'), 'test.dep')?.reason).toBe('not_canon');
  }],
  ['23 alias is not a cross-region exception', async () => {
    expect(rejected(await query('边楼'), 'test.foreign')?.reason).toBe('cross_region_requires_primary');
  }],
  ['24 cross-region primary passes as card only', async () => {
    const row = ranked(await query('玄塔'), 'test.foreign');
    expect(row?.maxGranularity).toBe(1);
    expect(row?.gates).toContainEqual({ gate: 'region', pass: true, reason: 'cross_region_primary_card_only' });
  }],
  ['25 low cultivation is restricted', async () => {
    expect(rejected(await query('天秘'), 'test.high')?.reason).toBe('visibility_7_above_1');
  }],
  ['26 judge is exempt from realm visibility', async () => {
    const row = ranked(await query('天秘', bare, { profile: 'tiandao_judge' }), 'test.high');
    expect(row?.gates).toContainEqual({ gate: 'realm_visibility', pass: true, reason: 'judge_exempt' });
  }],
  ['27 a locked inner layer is capped but its public layer remains', async () => {
    const row = ranked(await query('玻盏'), 'test.secret');
    expect(row?.maxGranularity).toBe(2);
    expect(row?.gates).toContainEqual({ gate: 'secret', pass: false, reason: 'secret_gate_locked_public_only' });
    expect(row?.gates).toHaveLength(7);
  }],
  ['28 all declared secret conditions unlock the full entry', async () => {
    const snap = { ...bare, flags: { unlock_trial: true }, state: { ...bare.state,
      relations: [{ a: 'player', b: 'test.secret', stage: 'jiaoxin' as const }] } };
    expect(ranked(await query('玻盏', snap), 'test.secret')?.maxGranularity).toBe(3);
  }],
  ['29 role mismatch reports the Profile gate', async () => {
    expect(rejected(await query('密章'), 'test.profile')?.reason).toBe('profile_not_allowed');
  }],
  ['30 rumor draw is seeded, repeatable, and can accept or reject', async () => {
    const runs = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => query('市谣', bare, { seed })));
    expect(runs.some((result) => !!ranked(result, 'test.flavor'))).toBe(true);
    expect(runs.some((result) => rejected(result, 'test.flavor')?.reason === 'seeded_flavor_miss')).toBe(true);
    expect((await query('市谣', bare, { seed: 1 })).ranked.map(({ id }) => id)).toEqual(runs[0]!.ranked.map(({ id }) => id));
  }],
  ['31 delay counts completed turns on the chosen path', async () => {
    expect(rejected(await query('白伞', withHistory(1)), 'test.delay')?.reason).toBe('delay_turns');
    expect(ranked(await query('白伞', withHistory(2)), 'test.delay')).toBeDefined();
  }],
  ['32 sticky pulls an entry without a fresh key and uses tier one', async () => {
    const snap = withHistory(1, ['test.sticky']);
    const row = ranked(await query('', snap), 'test.sticky');
    expect(row).toMatchObject({ tier: 1, sticky: true, score: 0.20 });
    const sibling: ReadSnapshot = { ...snap, turnActivations: [{ ...snap.turnActivations[0]!, outputNodeId: 'sibling' }] };
    expect(ranked(await query('', sibling), 'test.sticky')).toBeUndefined();
  }],
  ['33 cooldown is measured in turns not messages', async () => {
    expect(rejected(await query('潮楼', withHistory(2, ['test.cool_turn'])), 'test.cool_turn')?.reason).toBe('cooldown_turns');
    expect(ranked(await query('潮楼', withHistory(3, ['test.cool_turn'])), 'test.cool_turn')).toBeDefined();
  }],
  ['34 season cooldown uses the save clock', async () => {
    const snap = withHistory(2, ['test.cool_season']);
    expect(rejected(await query('雁潮', snap), 'test.cool_season')?.reason).toBe('cooldown_seasons');
    const later = { ...snap, state: { ...snap.state, clock: { ...snap.state.clock, seasonIndex: 5 } } };
    expect(ranked(await query('雁潮', later), 'test.cool_season')).toBeDefined();
  }],
  ['35 recursive admission honors non-recursable and no-further', async () => {
    const result = await query('启卷');
    expect(ranked(result, 'test.rec_first')).toMatchObject({ recursionDepth: 1, maxGranularity: 1, hits: [{ channel: 'recursion', raw: 0.5 }] });
    expect(ranked(result, 'test.rec_stop')?.recursionDepth).toBe(1);
    expect(ranked(result, 'test.rec_block')).toBeUndefined();
    expect(ranked(result, 'test.rec_hidden_child')).toBeUndefined();
  }],
  ['36 recursion delays level two and never expands a third hop', async () => {
    const result = await query('启卷');
    expect(ranked(result, 'test.rec_late')?.recursionDepth).toBe(2);
    expect(ranked(result, 'test.rec_l2')?.recursionDepth).toBe(2);
    expect(ranked(result, 'test.rec_l3')).toBeUndefined();
  }],
  ['37 groups select override then score then deterministic weighted ties', async () => {
    const result = await query('看潮，窗雨，听叶');
    expect(result.groups).toContainEqual({ key: 'weather', winner: 'test.group_b', rule: 'override', losers: ['test.group_a'] });
    expect(result.groups).toContainEqual({ key: 'leaves', winner: 'test.group_hi', rule: 'score', losers: ['test.group_lo'] });
    expect(result.groups.find(({ key }) => key === 'tide')?.rule).toBe('seeded_weighted');
    expect((await query('看潮，窗雨，听叶')).groups).toEqual(result.groups);
  }],
  ['38 dynamic ID shadows the old AC and FTS projections', async () => {
    const view = fixture.index.view({ dynamic: [{
      id: 'test.shadow', category: 'rumor_lore', title: '新瓶', region: 'dongcang',
      summary_compact: '这是新换来的瓶子卡片。', content_core: '已按本档记录换了新瓶。', keys: ['换瓶'],
    }] });
    expect(ranked(await query('古瓶和三孔瓶', bare, {}, view), 'test.shadow')).toBeUndefined();
    expect(ranked(await query('新瓶', bare, {}, view), 'test.shadow')?.source).toBe('dynamic');
    expect(view.publicBody('test.shadow')).toContain('本档记录');
  }],
  ['39 destruction and death remain gated cards, not active bodies', async () => {
    const view = fixture.index.view({ overlays: [
      { loreId: faction, field: 'status', value: 'destroyed', sinceSeasonIndex: 3 },
      { loreId: 'test.dead', field: 'alive', value: 'false', sinceSeasonIndex: 4 },
    ] });
    const result = await query('月门、旧掌柜', bare, {}, view);
    expect(ranked(result, faction)?.maxGranularity).toBe(1);
    expect(ranked(result, 'test.dead')?.gates[0]).toMatchObject({ gate: 'status', pass: true, reason: 'overlay_deceased_card_only' });
  }],
  ['40 vector timeout at 600ms is skipped and other channels still work', async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const vector = createVectorRecall(new VectorMatrix([{ id: 'test.vec', values: [1, 0] }], 2),
        (_text, abort) => { signal = abort; return new Promise(() => {}); });
      let finished = false;
      const promise = query('寒灯', bare, {}, undefined, { vector }).then((result) => { finished = true; return result; });
      await vi.advanceTimersByTimeAsync(599);
      expect(finished).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const result = await promise;
      expect(result.vector).toBe('timeout');
      expect(signal?.aborted).toBe(true);
      expect(ranked(result, 'test.vec')).toBeUndefined();
      expect(kw(result, 'test.two')).toBeDefined();
    } finally { vi.useRealTimers(); }
  }],
];

describe('40 golden activation cases', () => {
  it.each(golden)('%s', async (_name, run) => run());
});
