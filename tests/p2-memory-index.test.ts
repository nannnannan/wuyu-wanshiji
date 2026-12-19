import { afterAll, beforeAll, expect, it } from 'vitest';
import { assembleContext } from '../apps/server/src/context/index.ts';
import type { ContextDeps } from '../apps/server/src/context/index.ts';
import { chars } from '../apps/server/src/context/budget/index.ts';
import { planMemory } from '../apps/server/src/context/layout/memory.ts';
import { getProfile } from '../apps/server/src/context/profiles/index.ts';
import type { AssembledContext, ContextRequest, MemorySummary, PathNode, ReadSnapshot } from '../packages/shared/src/index.ts';
import { defaultCleaner, makeReq, makeSnap, npcIds, openFixture, pathTurns } from './context-fixture.ts';

let fixture: ReturnType<typeof openFixture>;
let deps: ContextDeps;
beforeAll(() => {
  fixture = openFixture();
  deps = { lore: fixture.view, cleaner: defaultCleaner(), z1Core: '候舟不催人，裁定不改写。\n' };
});
afterAll(() => fixture?.close());

const longText = '一时雨还没有停。守渡人收起帘子，嘱咐山下的孩子暂且等等再过桥。'.repeat(4);
const row = (id: number, level: MemorySummary['level'], seasonIndex: number, text = longText,
  extra: Partial<MemorySummary> = {}): MemorySummary => ({
  id, level, seasonIndex, text, fromNode: null, toNode: null, owner: 'world', supersededBy: null, ...extra,
});
function snapshot(memory: ReadSnapshot['memory'], path?: PathNode[]) {
  const base = makeSnap(fixture.index.revision);
  return { ...base, memory, ...(path ? { path, headNodeId: path.at(-1)!.id } : {}), state: {
    ...base.state, clock: { ...base.state.clock, eraName: '天衍', year: 4, season: 1, seasonIndex: 13, dayInSeason: 42, shichen: 8 },
  } } satisfies ReadSnapshot;
}
const build = (snap: ReadSnapshot, changes?: Partial<ContextRequest>) => assembleContext(makeReq(snap, '', changes), snap, deps);
const zone = (context: AssembledContext, name: 'Z1' | 'Z2' | 'Z3a') =>
  context.messages.find((m) => m.kind === 'system' && m.zone === name)?.text ?? '';
const indexLines = (context: AssembledContext) => zone(context, 'Z3a').split('\n').filter((line) => /^忆M\d+〔/u.test(line));
const indexIds = (context: AssembledContext) => indexLines(context).map((line) => Number(/^忆M(\d+)/u.exec(line)![1]));

it('indexes the four quarters and a life newest-first, while keeping the original full-summary selection order', async () => {
  const path = pathTurns(1, 13).map((node) => ({ ...node, dayInSeason: 42, shichen: 8 }));
  const snap = snapshot({ summaries: [
    row(2, 3, 2), row(20, 2, 10), row(23, 2, 13, longText, { toNode: 'a1' }),
    row(22, 2, 12), row(21, 2, 11),
  ], facts: [{ subject: 'player', predicate: '等船', object: '有凭据' }] }, path);
  const result = await build(snap);
  expect(indexLines(result).map((line) => line.slice(0, line.indexOf('〕') + 1))).toEqual([
    '忆M23〔季｜天衍四年·夏·第四十二日｜方才〕',
    '忆M22〔季｜天衍四年·春｜上季〕', '忆M21〔季｜天衍三年·冬｜去岁冬〕',
    '忆M20〔季｜天衍三年·秋｜去岁秋〕', '忆M2〔世｜天衍元年·秋｜三年前〕',
  ]);
  expect(result.inspector.history.summariesUsed).toEqual([2, 22, 21]);
  const memory = zone(result, 'Z3a');
  expect(memory).toContain('忆M21·详〔去岁冬〕：' + longText);
  expect(memory.indexOf('忆M2〔世')).toBeLessThan(memory.indexOf('忆M2·详'));
  expect(memory.indexOf('忆M21·详')).toBeLessThan(memory.indexOf('事实：player'));
  expect(memory).not.toContain('记忆索引');
});

it('keeps all fourteen same-season summaries in descending order while they fit', async () => {
  const snap = snapshot({ summaries: Array.from({ length: 14 }, (_, i) => row(i + 1, 2, 12)) });
  const result = await build(snap);
  expect(indexIds(result)).toEqual([14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  expect(result.inspector.uncertainties ?? []).not.toContainEqual(expect.objectContaining({code:'memory_index_truncated'}));
});

it('omits scenes covered by history as well as superseded, off-path and future entries', async () => {
  const path = pathTurns(15, 13);
  const snap = snapshot({ summaries: [
    row(1, 1, 13, longText, { toNode: 'a3' }),
    row(2, 1, 13, longText, { toNode: 'a4' }),
    row(3, 2, 12, longText, { supersededBy: 4 }),
    row(4, 2, 12),
    row(5, 2, 13, longText, { toNode: 'sibling' }),
    row(6, 2, 14),
  ] }, path);
  const result = await build(snap);
  expect(indexIds(result)).toEqual([4]);
  expect(indexLines(result)[0]).toMatch(/^忆M4〔季｜/u);
  expect(result.inspector.history.summariesUsed).toEqual([4]);
  expect(result.inspector.history.rawTurns).toBe(15);
});

it('keeps Unicode bodies beyond the former 60-character anchor without repeating selected entries', async () => {
  const early = '短句。' + '𠮷'.repeat(75);
  const sentence = '渡口的人都在雨里等了很久，终于看见了船上的灯。';
  const result = await build(snapshot({ summaries: [
    row(7, 2, 10, sentence + '余'.repeat(100)),
    row(8, 2, 11, early),
    row(9, 2, 12, '只留一份。'),
  ] }));
  expect(indexIds(result)).toEqual([9, 8, 7]);
  const anchors = indexLines(result).map((line) => line.slice(line.indexOf('〕') + 1));
  expect(anchors).toEqual(['', '', sentence + '余'.repeat(100)]);
  expect(zone(result, 'Z3a').split(early)).toHaveLength(2);
  expect(zone(result, 'Z3a').split('只留一份。')).toHaveLength(2);
  expect(zone(result, 'Z3a')).toContain('忆M9·详〔上季〕：只留一份。');
});

it('shares the window between history and full summaries when one zone would have overflowed', async () => {
  const path = pathTurns(14, 13).map((node) => ({ ...node, contentCanon: '渡'.repeat(124) }));
  const snap = snapshot({ summaries: [row(1, 2, 12, '渡口旧时。'.repeat(125)), row(2, 2, 11, '收过雨伞。'.repeat(125))] }, path);
  const result = await build(snap, { budgetChars: 8_000 });
  expect(result.inspector.history.rawTurns).toBe(14);
  expect(indexIds(result)).toEqual([1, 2]);
  expect(result.inspector.history.summariesUsed).toEqual([1, 2]);
  expect(result.messages.reduce((n, message) => n + chars(message.text), 0)).toBeLessThanOrEqual(8_000);
});

it('keeps all relevant solo indexes, scoped to the focused NPC, its entity, or the world', async () => {
  const npc = npcIds[0]!;
  const snap = { ...snapshot({ summaries: [
    ...Array.from({ length: 8 }, (_, i) => row(i + 1, 2, 12, longText, { owner: i % 2 ? 'world' : npc })),
    row(9, 3, 12, longText, { owner: 'entity-of-focus' }),
    row(100, 2, 12, '旁人的记忆。', { owner: npcIds[1]! }),
  ] }), npcMeta: { [npc]: { entityId: 'entity-of-focus' } } };
  const result = await build(snap, { profile: 'npc_companion', focus: { npcId: npc } });
  expect(indexIds(result)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1]);
  expect(zone(result, 'Z3a')).not.toContain('旁人的记忆');
  expect(result.inspector.uncertainties ?? []).not.toContainEqual(expect.objectContaining({code:'memory_index_truncated'}));
});

it('uses day precision for companion episodes, preserving untimestamped fixtures', async () => {
  const npc = npcIds[0]!;
  const path = pathTurns(1, 13).map((node) => ({ ...node, dayInSeason: 39, shichen: 2 }));
  const snap = snapshot({ episodes: [
    { owner: npc, text: '新写的约定。', nodeId: 'a1', seasonIndex: 13 },
    { owner: npc, text: '只有季。', nodeId: null, seasonIndex: 10 },
    { owner: npc, text: '旧记录没有时戳。', nodeId: 'a1' },
  ] }, path);
  const result = await build(snap, { profile: 'npc_companion', focus: { npcId: npc } });
  expect(zone(result, 'Z3a')).toBe('【长期记忆】\n道友情节记忆〔三日前〕：新写的约定。\n'
    + '道友情节记忆〔去岁秋〕：只有季。\n道友情节记忆：旧记录没有时戳。\n');
});

it('does not change the BP2 bonds or BP3 history bytes as time passes within a season', async () => {
  const npc = npcIds[0]!;
  const base = snapshot({ bonds: [
    { id: 1, a: 'player', b: npc, sourceNode: null, sealed: true, summary: '共同守灯。', seasonIndex: 13 },
    { id: 2, a: 'player', b: npc, sourceNode: null, sealed: true, summary: '旧记录。' },
  ] }, pathTurns(12, 13).map((node) => ({ ...node, dayInSeason: 11, shichen: 0 })));
  const snap = { ...base, state: { ...base.state, scene: { ...base.state.scene, npcIds: [npc] } } };
  const before = await build(snap);
  const after = await build({ ...snap, state: { ...snap.state, clock: { ...snap.state.clock, dayInSeason: 43, shichen: 4 } } });
  expect(zone(before, 'Z2')).toContain('永久羁绊〔天衍四年·夏·本季〕：共同守灯。\n永久羁绊：旧记录。');
  expect(zone(after, 'Z2')).toBe(zone(before, 'Z2'));
  expect(before.inspector.cache.breakpoints.at(-1)).toMatch(/^history@/u);
  const raw = (result: AssembledContext) => result.messages.filter((m) => m.kind === 'turn');
  expect(raw(before)[0]?.text).toBe('玩家原话1');
  expect(raw(after)).toEqual(raw(before));
});

it('can label the chronicle outside season-director prompts that have byte-compatibility requirements', () => {
  const snap = snapshot({ chronicle: [{ region: 'dongcang', seasonIndex: 12, text: '庙桥添了一盏灯。' }] });
  const profile = { ...getProfile('narrator'), memory: ['chronicle'] as const };
  expect(planMemory(makeReq(snap, ''), snap, profile, fixture.view, [], undefined, []).lines).toEqual([
    { key: 'chronicle:0', zone: 'Z3a', text: '上季天机录〔天衍四年·春〕：庙桥添了一盏灯。\n' },
  ]);
});

// Baseline 9b3b7b6, with the C1 realm labels and the V3 annual role instructions.
const fixed = '【长期记忆】\n场景摘要：本季场景。\n事实：player／候渡／有凭据\n上游推演：第一批已完结。\n';
it.each([
  ['region', '29cecda87c19a026037c2dc1bf8c249dd3e30210efb87fb9b9200ae75848edd8', '【长期记忆】\n上季天机录：旧季渡口收伞。\n'],
  ['chief', '13afbf53d4a5b5a99e0713bf959f4aed6710471bcc557e1f441127ae96877585', fixed],
  ['historian', '1a0fa505edc49c446cdefc66b3aea8b89fd84a001bfca517c31aa9ec32bb501e', fixed],
  ['npc_batch', '2b4955ed514431d757b4e27205eca55416b473a8412e3ceba59e5ab8d36dfb72', '【长期记忆】\n'],
])('keeps every season-director %s prompt byte-identical', async (subProfile, hash, z3a) => {
  const snap = makeSnap(fixture.index.revision, { memory: {
    summaries: [row(2, 1, 4, '本季场景。'), row(3, 1, 3, '上季场景。'), row(4, 2, 3, '不该被推演选用的季度摘要。')],
    chronicle: [{ region: 'dongcang', seasonIndex: 3, text: '旧季渡口收伞。' }],
    facts: [{ subject: 'player', predicate: '候渡', object: '有凭据' }],
    priorSteps: ['第一批已完结。'],
  } });
  const result = await assembleContext(makeReq(snap, '继续推演', { profile: 'season_director', subProfile }), snap, deps);
  expect(zone(result, 'Z3a')).toBe(z3a);
  if (subProfile === 'chief') expect(zone(result, 'Z1')).toContain('全年提案');
  if (subProfile === 'historian') expect(zone(result, 'Z1')).toContain('年度事件');
  if (subProfile === 'npc_batch') expect(zone(result, 'Z1')).toContain('本年行动');
  expect(result.contextHash).toBe('sha256:' + hash);
});

it('keeps identical memory message bytes and context hashes over 100 builds', async () => {
  const snap = snapshot({ summaries: [row(1, 2, 10), row(2, 2, 12), row(3, 3, 2)] });
  const first = await build(snap);
  for (let i = 1; i < 100; i++) {
    const next = await build(snap);
    expect(next.contextHash).toBe(first.contextHash);
    expect(next.messages).toEqual(first.messages);
  }
});
