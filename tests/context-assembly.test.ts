import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assembleContext } from '../apps/server/src/context/index.ts';
import type { ContextDeps } from '../apps/server/src/context/index.ts';
import { activate } from '../apps/server/src/context/activate/index.ts';
import { chars } from '../apps/server/src/context/budget/index.ts';
import { diffInspector, gzipInspector, hashContext, readInspector } from '../apps/server/src/context/inspector/index.ts';
import { chooseResponder, staircaseStart } from '../apps/server/src/context/layout/index.ts';
import { getProfile, PROFILES, SEASON_PROFILES } from '../apps/server/src/context/profiles/index.ts';
import { compileCleaning, parseDialogue, renderMacros, validateMacros } from '../apps/server/src/context/render/index.ts';
import { judgeLoreView } from '../apps/server/src/engine/judge.ts';
import type { MacroValues } from '../apps/server/src/context/render/index.ts';
import { AssembledContextSchema, realmVisibility, REALM_STAGES, roleForProfile, ROLE_SPECS } from '../packages/shared/src/index.ts';
import type { PathNode, ReadSnapshot } from '../packages/shared/src/index.ts';
import { deadCore, defaultCleaner, faction, goldenBundle, highCore, location, makeReq, makeSnap, npcIds, openFixture,
  pathTurns, rumor, secret } from './context-fixture.ts';

let fixture: ReturnType<typeof openFixture>;
let deps: ContextDeps;
let bare: ReadSnapshot;
beforeAll(() => {
  fixture = openFixture({ ...goldenBundle, entries: [...goldenBundle.entries, ...Array.from({ length: 13 }, (_, i) =>
    rumor('grade.' + i, '级密卷' + i, { realm_visibility: i as 0, content_core: 'VIS_GRADE_' + i + '_END' }))] });
  deps = { lore: fixture.view, cleaner: defaultCleaner(), z1Core: '候舟不催人，裁定不改写。\n' };
  bare = makeSnap(fixture.index.revision);
});
afterAll(() => fixture?.close());

const msg = (context: Awaited<ReturnType<typeof assembleContext>>) => context.messages.map(({ text }) => text).join('\n');
const isHistory = (message: Awaited<ReturnType<typeof assembleContext>>['messages'][number]) => message.kind === 'turn' && message.nodeId !== undefined;
const build = (input: string, snap = bare, more: Partial<ContextDeps> = {}) => assembleContext(makeReq(snap, input), snap, { ...deps, ...more });
const attachPath = (path: PathNode[], base = bare): ReadSnapshot => ({ ...base, path, headNodeId: path.at(-1)!.id });
const scene = (npcIds: string[] = []): ReadSnapshot => ({ ...bare, playerFactionId: faction, playerName: '归舟',
  state: { ...bare.state, scene: { region: 'dongcang', locationId: location, npcIds } } });
const unlocked = (): ReadSnapshot => ({ ...bare, flags: { unlock_trial: true }, state: {
  ...bare.state, relations: [{ a: 'test.secret', b: 'player', stage: 'jiaoxin' }],
} });

describe('assembled prompt privacy', () => {
  it('never reads or sends inner text when any declared gate is unmet', async () => {
    const property = fc.record({
      flag: fc.constantFrom(true, false, '', 'false', '0', 0, 'confirmed'),
      stage: fc.constantFrom('stranger', 'friendly', 'confidant', 'jiaoxin', 'xindong', 'daolv', 'rival', 'estranged'),
      belongs: fc.boolean(), seed: fc.integer({ min: 0, max: 10_000 }),
    });
    await fc.assert(fc.asyncProperty(property, async ({ flag, stage, belongs, seed }) => {
      const snap: ReadSnapshot = { ...bare, flags: { unlock_trial: flag }, state: { ...bare.state,
        relations: [{ a: belongs ? 'test.secret' : 'test.other', b: 'player', stage }] } };
      const can = belongs && ['jiaoxin', 'xindong', 'daolv'].includes(stage) && (flag === true || flag === 'confirmed');
      const unlockedSecret = vi.fn(fixture.view.unlockedSecret);
      const result = await assembleContext(makeReq(snap, '玻盏', { seed }), snap, { ...deps, lore: { ...fixture.view, unlockedSecret } });
      expect(msg(result).includes(secret)).toBe(can);
      expect(unlockedSecret.mock.calls.some(([id]) => id === 'test.secret')).toBe(can);
      expect(JSON.stringify(result.inspector)).not.toContain(secret);
    }), { numRuns: 150, seed: 331 });
  });

  it('never leaks a realm above player visibility plus one and makes the judge exemption explicit', async () => {
    await fc.assert(fc.asyncProperty(fc.constantFrom(...REALM_STAGES), fc.integer({ min: 0, max: 12 }),
      async (realm, visibility) => {
        const snap = { ...bare, state: { ...bare.state, player: { ...bare.state.player, realm } } };
        const result = await build('级密卷' + visibility, snap);
        expect(msg(result).includes('VIS_GRADE_' + visibility + '_END')).toBe(visibility <= realmVisibility(realm) + 1);
      }), { numRuns: 150, seed: 771 });
    const judgeReq = makeReq(bare, '天秘 玻盏', { profile: 'tiandao_judge' });
    expect(msg(await assembleContext(judgeReq, bare, deps))).not.toContain(secret);
    const judge = await assembleContext(judgeReq, bare, { ...deps, lore: judgeLoreView(fixture.db, fixture.view) });
    expect(msg(judge)).toContain(highCore);
    expect(msg(judge)).toContain(secret);
  });

  it('keeps only overlay cards and removes deprecated location references and dead responders', async () => {
    const snap = scene(['test.npc.a', 'test.npc.b']);
    const lore = fixture.index.view({ overlays: [
      { loreId: location, field: 'status', value: '"deprecated"', sinceSeasonIndex: 3 },
      { loreId: faction, field: 'status', value: 'destroyed', sinceSeasonIndex: 3 },
      { loreId: 'test.dead', field: 'alive', value: 'false', sinceSeasonIndex: 4 },
      { loreId: 'test.dead', field: 'content_note', value: '当季已下葬', sinceSeasonIndex: 4 },
      { loreId: npcIds[0]!, field: 'alive', value: '0', sinceSeasonIndex: 4 },
    ] });
    const result = await build('长青，旧掌柜呢？', snap, { lore });
    expect(msg(result)).not.toContain(deadCore);
    expect(msg(result)).toContain('状态覆盖：已故');
    expect(msg(result)).toContain('当季已下葬');
    expect(msg(result)).toContain('状态覆盖：已覆灭');
    expect(msg(result)).toContain('地点未定地点');
    expect(msg(result)).not.toContain('本轮主回应者：长青');
    expect(result.inspector.candidates.find(({ id }) => id === location)?.reason).toBe('not_canon');
  });
});

it('renders the five zones, independent injection depths, stable hash and budget receipts (golden)', async () => {
  const path = pathTurns(2);
  const snap = { ...attachPath(path, scene(npcIds.slice(0, 2))), turnId: 'golden.turn', verdict: {
    id: 7, intent: 'realm_claim' as const, verdict: 'soften' as const, guidance: '先把话说清。',
  } };
  const result = await build('青兰，寒灯呢？', snap);
  expect(AssembledContextSchema.parse(result)).toEqual(result);
  expect(result.contextHash).toBe(hashContext(result.messages));
  expect(result.inspector.verdict?.id).toBe(7);
  expect(result.messages.map((m) => m.kind === 'system' ? m.zone : m.kind === 'injection' ? [m.depth, m.label] : m.role))
    .toEqual(['Z1', 'Z2', 'Z3a', 'user', 'assistant', 'user', 'assistant', [1, 'state'], [1, 'lore'], 'user', [0, 'tail']]);
  expect({ contextHash: result.contextHash, messages: result.messages, budget: result.inspector.budget, cache: result.inspector.cache })
    .toMatchSnapshot();
});

it('is byte-identical on 100 runs including seeded macros, groups, rumor, and measured runs', async () => {
  const snap = attachPath(pathTurns(12), scene(npcIds.slice(0, 2)));
  const req = makeReq(snap, '看潮，窗雨，市谣');
  let tick = 0;
  const options = { ...deps, z1Core: '{{pick::潮声::桨声::晚风}}，候舟不催人。', measure: () => ++tick };
  const first = await assembleContext(req, snap, options);
  const bytes = JSON.stringify(first.messages);
  for (let i = 1; i < 100; i++) {
    const next = await assembleContext(req, snap, options);
    expect(next.contextHash).toBe(first.contextHash);
    expect(JSON.stringify(next.messages)).toBe(bytes);
  }
});

it('omits the already-recorded result when replaying the same user node for swipe', async () => {
  const path = pathTurns(3);
  path.push({ id: 'u4', role: 'user', speaker: 'player', contentCanon: '看看寒灯', summary: null, seasonIndex: 4 });
  const before: ReadSnapshot = { ...attachPath(path), currentUserNodeId: 'u4' };
  const oldOutput: PathNode = { id: 'a4', role: 'narrator', speaker: npcIds[0]!, contentCanon: '上一稿不能带回去。',
    summary: null, seasonIndex: 4 };
  const after: ReadSnapshot = { ...attachPath([...path, oldOutput]), currentUserNodeId: 'u4' };
  const normal = await assembleContext(makeReq(before, '看看寒灯'), before, deps);
  const swipe = await assembleContext(makeReq(after, '看看寒灯', { genType: 'swipe' }), after, deps);
  expect(msg(swipe)).not.toContain(oldOutput.contentCanon);
  expect(swipe.contextHash).toBe(normal.contextHash);
  expect(swipe.messages).toEqual(normal.messages);
});

it('keeps raw exchanges and advances the cached prefix once every four turns', async () => {
  expect([9, 10, 14, 15, 16, 18, 19].map((n) => n - staircaseStart(n))).toEqual([9, 10, 14, 15, 16, 18, 19]);
  const path = pathTurns(15).map((node) => ({ ...node, summary: '楼摘要' + node.id }));
  const ten = await build('寒灯', attachPath(path.slice(0, 20)));
  const fourteen = await build('玄塔', attachPath(path.slice(0, 28)));
  const fifteen = await build('', attachPath(path));
  const cached = (result: typeof ten) => result.messages.slice(0, 1 + result.messages.findLastIndex((message) =>
    message.kind === 'turn' && !!message.cacheBreakpoint));
  expect(ten.inspector.cache.breakpoints.at(-1)).toMatch(/^history@/u);
  expect(ten.inspector.cache.breakpoints.at(-1)).toBe('history@a8');
  expect(fourteen.inspector.cache.breakpoints.at(-1)).toBe('history@a12');
  expect(fourteen.inspector.cache.breakpoints).toEqual(fifteen.inspector.cache.breakpoints);
  expect(cached(fourteen)).toEqual(cached(fifteen));
  expect(ten.messages.filter(isHistory).find((message) => 'nodeId' in message && message.nodeId === 'a6')?.text).toBe('旁白原话6');
  expect(ten.messages.filter(isHistory).find((message) => 'nodeId' in message && message.nodeId === 'a3')?.text).toBe('旁白原话3');
  expect(fifteen.inspector.history.windowStart).toBe('u1');
  expect(fifteen.inspector.history.rawTurns).toBe(15);
});

it('uses bonds and higher summaries, omitting covered scenes and sibling sources', async () => {
  const path = pathTurns(15);
  const snap: ReadSnapshot = { ...attachPath(path, scene([npcIds[0]!])), memory: {
    summaries: [
      { id: 11, level: 1, owner: 'world', fromNode: 'u1', toNode: 'a4', text: '窗口外场景摘要。', seasonIndex: 3, supersededBy: 15 },
      { id: 12, level: 2, owner: 'world', fromNode: null, toNode: 'a4', text: '上季摘要。', seasonIndex: 3, supersededBy: null },
      { id: 13, level: 2, owner: 'world', fromNode: null, toNode: null, text: '上上季摘要。', seasonIndex: 2, supersededBy: null },
      { id: 14, level: 3, owner: 'world', fromNode: null, toNode: null, text: '前世摘要。', seasonIndex: 1, supersededBy: null },
      { id: 15, level: 1, owner: 'world', fromNode: 'u1', toNode: 'sibling', text: '兄弟支摘要。', seasonIndex: 3, supersededBy: null },
    ],
    bonds: [
      { id: 1, a: 'player', b: npcIds[0]!, summary: '跨世的约定。', sourceNode: 'past', sealed: true },
      { id: 2, a: 'player', b: npcIds[0]!, summary: '不在本分支的约定。', sourceNode: 'sibling', sealed: false },
    ],
    facts: [
      { subject: npcIds[0]!, predicate: '候渡', object: '有凭据', nodeId: 'a4' },
      { subject: npcIds[0]!, predicate: '兄弟支事实', object: '无凭据', nodeId: 'sibling' },
    ],
  } };
  const built = await build('', snap);
  expect(built.inspector.history.summariesUsed).toEqual([14, 12, 13]);
  expect(msg(built)).not.toContain('窗口外场景摘要');
  expect(msg(built)).toMatch(/跨世的约定|有凭据/u);
  expect(msg(built)).not.toMatch(/兄弟支|不在本分支/u);
});

it('chooses named, prior question, initiative, then seeded responder and trims a crowd', async () => {
  const source = scene(npcIds);
  const snap = { ...source, npcMeta: { [npcIds[1]!]: { initiative: 9 }, [npcIds[3]!]: { initiative: 10 } } };
  const profile = getProfile('narrator');
  const run = (input: string, path: PathNode[]) => chooseResponder(makeReq(snap, input), snap, profile, fixture.view, path, input);
  expect(run('青兰你好', []).main?.id).toBe(npcIds[1]);
  const path = pathTurns(2);
  path[2] = { ...path[2]!, contentCanon: '辛芷，可否请教？' };
  expect(run('', path)).toMatchObject({ main: { id: npcIds[2] }, rule: 'previous_question' });
  expect(run('', []).main?.id).toBe(npcIds[3]);
  const only = { ...snap, state: { ...snap.state, scene: { ...snap.state.scene, npcIds: npcIds.slice(0, 2) } } };
  const seed = chooseResponder(makeReq(only, ''), only, profile, fixture.view, pathTurns(2), '');
  expect(seed.rule).toBe('seeded');
  expect(chooseResponder(makeReq(only, ''), only, profile, fixture.view, pathTurns(2), '')).toEqual(seed);
  const result = await build('青兰，辛芷', snap);
  expect(result.inspector.candidates.find((r) => r.id === npcIds[0])).toMatchObject({
    placed: { slot: 'B', granularity: 1 }, reason: 'crowd_background_card_only',
  });
  expect(result.inspector.candidates.find((r) => r.id === npcIds[2])?.placed?.granularity).toBeGreaterThanOrEqual(2);
  expect(msg(result)).toContain('本轮主回应者：青兰；可插话：辛芷');
});

it('focuses every Profile on its declared history, channels, budgets and output', async () => {
  const entries = Object.values(PROFILES);
  expect(entries).toHaveLength(12);
  for (const id of ['probe.lore', 'probe.undercurrent', 'probe.memory', 'steward.scene', 'npc_intent'] as const) {
    expect(getProfile(id)).toMatchObject({ id, output: 'json', stream: false });
  }
  expect(Object.keys(SEASON_PROFILES)).toEqual(['region', 'npc_batch', 'chief', 'historian']);
  const snap = attachPath(pathTurns(12), scene(npcIds.slice(0, 2)));
  const intent = await assembleContext(makeReq(snap, '玻盏', { profile: 'intent_gate' }), snap, deps);
  expect(intent.inspector).toMatchObject({ context: { effectiveFocus: 1_000_000 - intent.inspector.context!.fixedUsed }, candidates: [], history: { rawTurns: 2 }, cache: { breakpoints: ['Z1'] } });
  expect(intent.inspector.budget.total).toBe(1_000_000);
  const judge = await assembleContext(makeReq(snap, '', { profile: 'tiandao_judge' }), snap, deps);
  expect(judge.inspector.history.rawTurns).toBe(6);
  const solo = await assembleContext(makeReq(snap, '', { profile: 'npc_companion', focus: { npcId: npcIds[0]! } }),
    { ...snap, memory: { thread: pathTurns(8) } }, deps);
  expect(solo.inspector.history.rawTurns).toBe(16);
  expect(solo.inspector.candidates.find(({ id }) => id === npcIds[1])).toBeUndefined();
  for (const key of Object.keys(SEASON_PROFILES)) {
    const result = await assembleContext(makeReq(snap, '', { profile: 'season_director', subProfile: key }), snap, deps);
    expect(result.inspector.history.rawTurns).toBe(0);
    const role = roleForProfile('season_director', key)!;
    expect(result.inspector.context?.effectiveFocus).toBe(ROLE_SPECS[role].defaults.focusTokens - result.inspector.context!.fixedUsed);
    expect(result.inspector.budget.total).toBe(1_000_000);
    if (key === 'region') expect(result.inspector.candidates.find(({ id }) => id === faction)?.placed?.granularity).toBe(1);
  }
  const writer = await assembleContext(makeReq(snap, '', { profile: 'workshop_writer', focus: { entryIds: ['test.rel_root'] } }), snap, deps);
  expect(msg(writer)).toContain('父条目【药炉】');
  expect(writer.inspector.candidates.find(({ id }) => id === 'test.rel_target')?.hits?.map(({ channel }) => channel)).toEqual(['relation']);
  expect(() => getProfile('season_director', 'bad')).toThrow('subProfile');
});

it('uses all four advertised budgets on final rendered text and clips oversized current input', async () => {
  const snap = attachPath(pathTurns(12), scene(npcIds.slice(0, 2)));
  for (const budgetChars of [8_000, 15_000, 32_000]) {
    const result = await assembleContext(makeReq(snap, '长'.repeat(35_000), { budgetChars }), snap, deps);
    const actual = result.messages.reduce((sum, { text }) => sum + chars(text), 0);
    expect(actual).toBeLessThanOrEqual(budgetChars);
    expect(result.inspector.history.rawTurns).toBeGreaterThanOrEqual(4);
    const user = result.messages.findLast((message) => message.kind === 'turn' && message.role === 'user');
    expect(user?.text.endsWith('…')).toBe(true);
    expect(result.inspector.input).toEqual({ originalChars: 35_000, usedChars: chars(user!.text) });
  }
});

it('keeps the cacheable scene order independent of keyword scores and fits four long public floors at 8,000', async () => {
  const present = npcIds.slice(0, 4);
  const snap = scene(present);
  const a = await build('长青，试试寒灯', snap);
  const b = await build('青兰，聚气丹可好', snap);
  const z2 = (result: typeof a) => result.messages.find((message) => message.kind === 'system' && message.zone === 'Z2');
  expect(z2(a)).toEqual(z2(b));
  const lore = fixture.index.view({ dynamic: present.map((id) => ({
    id, category: 'npc_core', title: fixture.view.get(id)!.title, region: 'dongcang',
    summary_compact: '渡口在场的人物素材，用来检查保底。',
    content_core: '人物公开层里有一段很长的正文。'.repeat(100), keys: [],
  })) });
  const out = await assembleContext(makeReq(snap, '说今天的渡事', { budgetChars: 8_000 }), snap, { ...deps, lore });
  for (const id of present) {
    const placed = out.inspector.candidates.find((row) => row.id === id)?.placed;
    expect(placed?.slot).toBe('B');
    expect(placed?.granularity).toBeGreaterThanOrEqual(2);
  }
  expect(out.inspector.budget.B[0]).toBeLessThanOrEqual(out.inspector.budget.B[1]);
});

it('compresses and diffs Inspector with newly placed, retired, and gate-downgraded rows', async () => {
  const before = await build('玻盏 寒灯', { ...unlocked(), turnId: 'before' });
  const after = await build('玻盏 玄塔', { ...bare, turnId: 'after' });
  expect(readInspector(gzipInspector(before.inspector))).toEqual(before.inspector);
  expect(readInspector(Buffer.from(JSON.stringify(after.inspector)))).toEqual(after.inspector);
  expect(diffInspector(after.inspector, before.inspector)).toMatchObject({
    turnId: 'after', prevTurnId: 'before',
    added: [{ id: 'test.foreign', reason: 'placed:keyword' }],
    removed: [{ id: 'test.two', reason: 'no_recall' }],
    downgraded: [{ id: 'test.secret', from: 3, to: 2, reason: 'secret_gate_locked_public_only' }],
  });
});

it('bounds custom vector stubs and keeps an overlaid vector hit as a card', async () => {
  vi.useFakeTimers();
  try {
    const pending = build('寒灯', bare, { vector: () => new Promise(() => {}) });
    await vi.advanceTimersByTimeAsync(600);
    expect((await pending).inspector.vector).toBe('timeout');
    const done = await build('寒灯', bare, { vector: () => { throw new Error('private provider detail'); } });
    expect(done.inspector.vector).toBe('unavailable');
  } finally { vi.useRealTimers(); }
  const view = fixture.index.view({ overlays: [{ loreId: 'test.dead', field: 'alive', value: 'false', sinceSeasonIndex: 2 }] });
  const result = await activate(makeReq(bare, ''), bare, view, { frozenVector: { status: 'ok', hits: [
    { id: 'test.dead', raw: 0.9 }, { id: 'test.high', raw: 0.99 }, { id: 'test.foreign', raw: 0.96 },
  ] } });
  expect(result.ranked.find(({ id }) => id === 'test.dead')).toMatchObject({ tier: 3, maxGranularity: 1 });
  expect(result.candidates.map(({ id }) => id)).not.toContain('test.high');
  expect(result.candidates.map(({ id }) => id)).not.toContain('test.foreign');
});

it('validates every macro branch and gives deterministic read-only picks without expanding user text', async () => {
  const values: MacroValues = { player: '归舟', 'player.realm': '炼气三层', 'player.region': '东苍', npc: '青兰',
    'npc.title': '师姐', season: '春', solar_term: '雨水', shichen: '巳时', era_year: '星历一年', location: '水寨' };
  const seed = { saveId: 's', templateId: 'e', seasonIndex: 1 };
  const expression = '{{player}}/{{player.realm}}/{{player.region}}/{{npc}}/{{npc.title}}/{{season}}/{{solar_term}}/{{shichen}}/{{era_year}}/{{location}}'
    + '{{#if npc == "青兰"}}岸上{{#if !player}}空{{else}}坐{{/if}}{{else}}岸下{{/if}}/{{pick::雨声::风声::潮声}}';
  validateMacros(expression);
  expect(renderMacros(expression, values, seed)).toMatch(/^归舟\/炼气三层\/东苍\/青兰\/师姐\/春\/雨水\/巳时\/星历一年\/水寨岸上坐\/(雨声|风声|潮声)$/u);
  expect(renderMacros(expression, values, seed)).toBe(renderMacros(expression, values, seed));
  expect(() => validateMacros('{{#if npc}}可见{{else}}{{secret.other}}{{/if}}')).toThrow('Unknown macro');
  expect(() => validateMacros('{{setvar::health::999}}')).toThrow('Unknown macro');
  expect(() => validateMacros('{{#if npc}}oops')).toThrow('Unclosed');
  await expect(build('看寒灯', bare, { z1Core: '{{player.unknown}}' })).rejects.toThrow('Unknown macro');
  expect(msg(await build('原样 {{not_a_template}}'))).toContain('原样 {{not_a_template}}');
});

it('cleans output and prompt in their own stages, depth-filters rules and parses speaker segments', () => {
  const cleaner = defaultCleaner();
  const result = cleaner.output('<think>隐秘<analysis>内层</analysis>余物</think>雨停。@su_wanqing「慢慢说。」\r\n嘴角勾起一抹。你已有取死之道');
  expect(result.segments).toEqual([
    { type: 'narration', text: '雨停。' }, { type: 'dialogue', speaker: 'su_wanqing', text: '慢慢说。' },
    { type: 'narration', text: '\n嘴角勾起一抹。你已有取死之道' },
  ]);
  expect(result.softHits).toEqual(['嘴角勾起一抹']);
  expect(result.hardHits).toEqual(['你已有取死之道']);
  expect(result.blocked).toBe(true);
  expect(cleaner.output('正文。<analysis>未关闭的话').text).toBe('正文。');
  expect(cleaner.output('<mood-ripple>正文</mood-ripple>').text).toBe('<mood-ripple>正文</mood-ripple>');
  expect(cleaner.prompt('<mood-ripple>正文</mood-ripple>', 0)).toBe('正文');
  const other = compileCleaning([{ id: 'depth', stage: 'prompt', pattern: 'foo', flags: 'g',
    replace: 'bar', minDepth: 2, maxDepth: 3, enabled: true }], { schemaVersion: 1, hard: [], soft: [] });
  expect([0, 1, 2, 3, 4].map((depth) => other.prompt('foo', depth))).toEqual(['foo', 'foo', 'bar', 'bar', 'foo']);
  expect(other.promptStable?.('foo', 1)).toBe(false);
  expect(other.promptStable?.('zzz', 1)).toBe(true);
  expect(parseDialogue('裸「引文」')).toEqual([{ type: 'narration', text: '裸「引文」' }]);
});
