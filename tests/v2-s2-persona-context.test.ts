import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ContextConfigSchema, LORE_PACK_BATCHES, MilestoneSchema, NpcIntentSchema, PackMetaSchema, roleWindowSettings } from '../packages/shared/src/index.ts';
import type { CategoryCode, DeltaOp, LorePick, NarratorBrief, NpcIntent, ReadSnapshot, RelationStage, SeedBundleInput } from '../packages/shared/src/index.ts';
import { chars } from '../apps/server/src/context/budget/index.ts';
import { assembleFrontLayout, frontScenePrefix, sceneActors } from '../apps/server/src/context/layout/index.ts';
import { PROFILES } from '../apps/server/src/context/profiles/index.ts';
import { expandPersona, parsePersona, personaPaletteStage, slicePersonaDynamic, slicePersonaStatic } from '../apps/server/src/domain/lore/read/index.ts';
import type { LoreView } from '../apps/server/src/domain/lore/read/index.ts';
import { readPace } from '../apps/server/src/domain/state/read/index.ts';
import type { StoredEntity } from '../apps/server/src/domain/state/read/index.ts';
import { openSaveWriter } from '../apps/server/src/engine/ledger-writer.ts';
import { freezeBrief } from '../apps/server/src/engine/pipeline/brief.ts';
import { createLeakGuard } from '../apps/server/src/engine/pipeline/leak-guard.ts';
import { npcIntent } from '../apps/server/src/engine/pipeline/npc-intent.ts';
import { CapsStore, ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { FinalResult, ModelCall } from '../apps/server/src/infra/router/index.ts';
import { defaultCleaner, makeReq, makeSnap, openFixture, pathTurns, readContent, rumor } from './context-fixture.ts';
import { stamp, tempDirectory } from './helpers.ts';
import { manualClock, textResult } from './s5-fixture.ts';

type Lore = SeedBundleInput['entries'][number];
function pack<C extends CategoryCode>(code: string, category: C): Extract<Lore, { category: C }>[] {
  return (readContent('lore-packs/' + code + '_' + category + '/bundle.json') as { entries: Extract<Lore, { category: C }>[] }).entries;
}
function expectedPackEntries(code: string, category: CategoryCode): number {
  const meta = PackMetaSchema.parse(readContent('lore-packs/' + code + '_' + category + '/pack-meta.json'));
  const spec = LORE_PACK_BATCHES.find((batch) => batch.code === code)!;
  const completed = new Set(meta.milestones_completed);
  for (const m of MilestoneSchema.options) {
    const shards = meta.shards.filter((shard) => shard.milestone === m);
    const entries = shards.reduce((total, shard) => total + shard.entries, 0);
    if (completed.has(m)) {
      expect(entries, `${code} ${m} entries`).toBe(spec.milestones[m].entries);
      expect(shards, `${code} ${m} shards`).toHaveLength(spec.milestones[m].shards);
    } else {
      expect(entries, `${code} ${m} partial entries`).toBeLessThanOrEqual(spec.milestones[m].entries);
    }
  }
  const registered = meta.shards.reduce((total, shard) => total + shard.entries, 0);
  const completedFloor = meta.milestones_completed.reduce((total, m) => total + spec.milestones[m].entries, 0);
  const maxCeiling = MilestoneSchema.options.reduce((total, m) => total + spec.milestones[m].entries, 0);
  expect(registered, `${code} >= completed milestones`).toBeGreaterThanOrEqual(completedFloor);
  expect(registered, `${code} <= all milestones ceiling`).toBeLessThanOrEqual(maxCeiling);
  return registered;
}
const core = pack('B20', 'npc_core');
const archetypes = pack('B21', 'npc_archetype');
const actors = ['xie_qingci', 'wen_feiyan', 'lu_xingchen'].map((name) => core.find(({ id }) => id === 'npc.dongcang.' + name)!);
const lead = { ...actors[0]!, content_secret: actors[0]!.content_secret ?? '谢清辞在静室木匣中珍藏着师父留下的旧剑穗，唯于托付剑心之夜方肯言说。',
  secret_gate: actors[0]!.secret_gate ?? { relationMin: 'qingxin' as const } };
const second = { ...actors[1]!, content_secret: actors[1]!.content_secret ?? '温绯烟匣底藏着半枚未曾示人的古玉琵琶拨片，唯与倾心之人独处时方才启封。',
  secret_gate: actors[1]!.secret_gate ?? { relationMin: 'qingxin' as const } };
const third = actors[2]!;
const support = archetypes[0]!;
const locations = pack('B07', 'location_city');
const location = locations.find(({ id }) => id === 'loc.dongcang.baihong_city')!;
const nearby = (rows: Lore[]) => rows.filter((row) => !row.content_secret && row.id !== location.id
  && row.region === 'dongcang' && row.realm_visibility === 0).slice(0, 5);
const matched = [...nearby(locations), ...nearby(pack('B12', 'herb_flora')), ...nearby(pack('B15', 'art_technique'))];
const lore = Array.from({ length: 7 }, (_, i) => {
  const id = 's2.lore.' + i;
  return rumor(id, '查阅条目' + i, {
    summary_compact: '名片要点' + i + '，城里有掌柜定期核对货签，过路时可以询问看守。'.repeat(3),
    content_core: '公开正文起点' + i + '。' + '旧驿把每回交收的货签按日期留底。'.repeat(27) + '公开正文终点' + i + '。',
    body_json: { teller: '舵房账簿' + i, rumor: '待核实说法', certainty: 'contested', hook: '对账' },
    ...(i === 3 || i === 4 ? { content_secret: '已解锁的黄漆匣真情' + i + '，不能因正文降级消失。',
      secret_gate: { flags: ['s2.unlock'] } } : {}),
  });
});

const cleaner = defaultCleaner();
let fixture: ReturnType<typeof openFixture>;
beforeAll(() => {
  const rows = [lead, second, third, support, location, ...matched, ...lore];
  const ids = new Set(rows.map(({ id }) => id));
  // Keep the official text, fields, keys and gates. Strip only foreign keys to entries outside the small test database.
  fixture = openFixture({ entries: rows.map((entry) => ({ ...entry,
    location_id: entry.location_id && ids.has(entry.location_id) ? entry.location_id : null,
    faction_id: entry.faction_id && ids.has(entry.faction_id) ? entry.faction_id : null,
  })), lore_relations: [], canon_facts: [] });
});
afterAll(() => { fixture?.close(); });

const allText = ({ messages }: ReturnType<typeof assembleFrontLayout>) => messages.map(({ text }) => text).join('\n');
const stage3 = '第三阶段：剑心托付';
const stage2 = '第二阶段：听风授劲';
const stage1 = '第一阶段：阶前问剑';
const actorIntent = (npcId: string, extra: Partial<NpcIntent> = {}): NpcIntent =>
  ({ npcId, stance: '先听来意', desire: '问清来处', beat: '把茶盏推过去', emotion: '平静', withhold: [], ...extra });
const scene = (ids: string[] = [lead.id]) => {
  const bare = makeSnap(fixture.index.revision);
  return { ...bare, state: { ...bare.state, scene: { ...bare.state.scene, locationId: location.id, npcIds: ids } } };
};

function assemble(snap: ReadSnapshot, input = '我按住茶盏，询问城中近况。', options: {
  view?: LoreView; lore?: LorePick[]; cast?: NpcIntent[]; budgetChars?: number; excerptTokens?: number;
} = {}) {
  const loreView = options.view ?? fixture.view;
  const deps = { lore: loreView, cleaner, z1Core: '以眼前可见的事写下去，照顾说话的分寸。',
    ...(options.excerptTokens === undefined ? {} : { modelBudget: { settings:roleWindowSettings(undefined,'narrator'),
      narratorExcerptTokens:options.excerptTokens } }) };
  const req = makeReq(snap, input, options.budgetChars === undefined ? {} : { budgetChars: options.budgetChars });
  const ids = sceneActors(snap, loreView);
  const prefix = frontScenePrefix(snap, deps, ids);
  const brief: NarratorBrief = { v: 3, userNodeId: 'current-user', sceneEpoch: prefix.sceneEpoch, verdict: null,
    lore: options.lore ?? [], cast: options.cast ?? ids.map((id) => actorIntent(id)), ambience: null,
    recall: [], hint: null, arcClues: [], news: [], degraded: [] };
  const result = assembleFrontLayout(req, snap, deps, { prefix, brief, visibility: snap, uncertainties: [],
    activation: { ranked: brief.lore, candidates: [], groups: [], vector: 'ok' } });
  return { ...result, prefix, brief };
}

function p95(values: number[]) { return [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]!; }

function withWriter<T>(fn: (writer: ReturnType<typeof openSaveWriter>, actorEntity: string) => T): T {
  const dir = tempDirectory();
  const actorEntity = 'fixture-save-actor';
  const stored: StoredEntity = { id: actorEntity, loreId: lead.id, kind: 'core_npc', name: lead.title, activeCircle: true,
    updatedAt: stamp, updatedSeq: null, state: { realm: 'lianqi', realmPhase: 'early', mood: '澄明', obsession: '守道',
      lifespanYears: 70, items: [], locationId: location.id } };
  const writer = openSaveWriter(join(dir.path, 'persona-save.db'), {
    clock: manualClock(), pace: readPace(readContent('pace-table.json')),
    catalog: { npc: (id) => id === actorEntity || id === lead.id ? stored : undefined,
      locationRegion: (id) => id === location.id ? 'dongcang' : undefined,
      loreExists: (id) => !!fixture.view.get(id), itemGrade: () => undefined, conflictsWithCanon: () => false },
  }, { id: 's2-save', name: '离线分支测试', mode: 'sandbox', tz: 'Asia/Shanghai', worldRevision: fixture.index.revision,
    character: { name: '归舟', originRegion: 'dongcang', obsession: '留一盏灯', pastLifeRefs: [], talents: [] },
    locationId: location.id, npcs: [stored] });
  try { return fn(writer, actorEntity); } finally { writer.close(); dir.cleanup(); }
}

describe('V2-S2 · real persona projections', () => {
  it('parses all registered core and archetype cards across completed milestones and vanguard shards, including every voice bank and bridge', () => {
    const expectedCore = expectedPackEntries('B20', 'npc_core');
    const expectedArchetypes = expectedPackEntries('B21', 'npc_archetype');
    expect(expectedCore).toBeGreaterThanOrEqual(84);
    expect(expectedArchetypes).toBeGreaterThanOrEqual(245);
    expect(core).toHaveLength(expectedCore);
    expect(archetypes).toHaveLength(expectedArchetypes);
    for (const entry of core) {
      const parsed = parsePersona(entry.category, entry.content_core);
      expect(parsed.kind, entry.id).toBe('core');
      if (parsed.kind !== 'core') throw new Error(entry.id);
      expect(parsed.chapters, entry.id).toHaveLength(4);
      expect(parsed.stages, entry.id).toHaveLength(3);
      expect(parsed.facets, entry.id).toHaveLength(3);
      for (const facet of parsed.facets) {
        expect([facet.trigger, facet.energy, facet.body, facet.purpose].every(Boolean), entry.id).toBe(true);
        expect(facet.dialogue.length, entry.id).toBeGreaterThanOrEqual(5);
        expect(facet.dialogue.length, entry.id).toBeLessThanOrEqual(8);
      }
      expect(parsed.guardrails.length, entry.id).toBeGreaterThanOrEqual(4);
      expect(parsed.transitions.length, entry.id).toBeGreaterThanOrEqual(2);
      expect(parsed.leakage.length, entry.id).toBeGreaterThanOrEqual(2);
    }
    for (const entry of archetypes) {
      const parsed = parsePersona(entry.category, entry.content_core);
      expect(parsed.kind, entry.id).toBe('archetype');
      if (parsed.kind !== 'archetype') throw new Error(entry.id);
      expect(parsed.modules, entry.id).toHaveLength(5);
      expect(parsed.dialogue.length, entry.id).toBeGreaterThanOrEqual(5);
      expect(parsed.dialogue.length, entry.id).toBeLessThanOrEqual(8);
    }
  });

  it('bounds the parser cache, distinguishes revisions, and never needs a structure for legacy lore', () => {
    const body = '无标准章节的旧卡，只记眼下身份。';
    const old = parsePersona('npc_core', body);
    expect(old).toEqual({ kind: 'fallbackWhole', whole: body });
    expect(parsePersona('npc_core', body)).toBe(old);
    expect(parsePersona('npc_core', body + '换了住处。')).not.toBe(old);
    expect(slicePersonaStatic(old, 2, 'stranger').text).toBe(body);
    expect(expandPersona(old, { text: '', spans: [] })).toBe(body);
    const malformed = parsePersona('npc_core', body + '\n第三阶段：仅后期可读。');
    expect(malformed.kind).toBe('fallbackWhole');
    expect(slicePersonaStatic(malformed, 2, 'stranger').text).not.toContain('仅后期可读');
    for (let i = 0; i < 410; i++) parsePersona('npc_archetype', '旧卡' + i);
    expect(parsePersona('npc_core', body)).not.toBe(old);
  });

  it('parses actual core text below 0.2 ms p95 without counting cache hits as cold parses', () => {
    for (const entry of core.slice(0, 8)) parsePersona(entry.category, '\n\n' + entry.content_core);
    const times = core.map((entry) => {
      const source = '\n' + entry.content_core;
      const start = performance.now();
      const parsed = parsePersona(entry.category, source);
      const elapsed = performance.now() - start;
      expect(parsed.kind).toBe('core');
      expect(parsePersona(entry.category, source)).toBe(parsed);
      return elapsed;
    });
    process.stdout.write(`[V2-S2 parser] cold n=${times.length} p95=${p95(times).toFixed(3)}ms\n`);
    expect(p95(times)).toBeLessThan(0.2);
  });

  it('keeps 15 matched real entries and eight turns with complete public fields and supports an explicit compact excerpt budget', () => {
    expect(matched).toHaveLength(15);
    expect(actors.every(({ content_core }) => content_core.length >= 5_500 && content_core.length <= 6_100)).toBe(true);
    const history = pathTurns(8).map((floor, i) => ({ ...floor, speaker: floor.role === 'user' ? 'player' : null,
      contentCanon: floor.role === 'user' ? '我把手里的旧货签摊在桌上，问朝东的渡船何时才开。'
        : '看守把纸翻到有墨痕的一面，指给我看末班船的时辰。他没收那枚铜钱，先叫人拿来一壶热水。' + '牌上记着往返两程。'.repeat(i % 3) }));
    const snap = { ...scene(actors.map(({ id }) => id)), path: history, headNodeId: history.at(-1)!.id };
    const picks: LorePick[] = matched.map(({ id }, i) => ({ id, relevance: 1 - i / 25, granularity: i < 3 ? 3 : i < 8 ? 2 : 1 }));
    const input = '我向谢清辞问近来的渡船和货价，也想认一认码头上那排路签。';
    const make = () => assemble(snap, input, { lore: picks });
    const actual = make();
    expect(actual.inspector.history.rawTurns).toBe(8);
    expect(actual.messages.filter((item) => item.kind === 'injection' && item.label === 'lore')).toHaveLength(15);
    const size = actual.messages.reduce((total, { text }) => total + chars(text), 0);
    // Rebuild the prior full-body policy over the identical history, stable scene and 15 frozen picks.
    const common = actual.messages.reduce((total, item) => total + (item.kind === 'turn' || (item.kind === 'system' && item.zone === 'Z1')
      ? chars(item.text) : item.kind === 'injection' && item.label === 'state' ? chars(item.text.split('【本轮导演简报】')[0]!) : 0), 0);
    const fullCard = ({ title, content_core }: Lore) => '【' + title + '】\n' + content_core;
    const baseline = common + chars(['【场景与人物】东苍', ...[location, ...actors].map(fullCard)].join('\n'))
      + matched.reduce((total, entry) => total + chars(fullCard(entry)), 0)
      + chars(['【尾置指令】', ...actual.brief.cast.map((actor) => '在场人物意图：' + JSON.stringify(actor)), PROFILES.narrator.instruction].join('\n'));
    const drop = 1 - size / baseline;
    for (let n = 0; n < 5; n++) make();
    const times = Array.from({ length: 60 }, () => {
      const start = performance.now();
      const current = make();
      const elapsed = performance.now() - start;
      expect(current.contextHash).toBe(actual.contextHash);
      return elapsed;
    });
    process.stdout.write(`[V2-S2 narrator] baseline=${baseline} chars sliced=${size} chars drop=${(100 * drop).toFixed(2)}% p95=${p95(times).toFixed(3)}ms n=${times.length}\n`);
    expect(baseline).toBeGreaterThan(20_000);
    expect(size).toBeLessThanOrEqual(actual.inspector.context!.effectiveWindow);
    for (const entry of matched.slice(0, 8)) expect(allText(actual)).toContain(entry.content_core);
    expect(size).toBeLessThan(baseline);
    const limited = assemble(snap, input, { lore: picks, excerptTokens: 4_500 });
    expect(limited.inspector.budget.C[0]).toBeLessThan(actual.inspector.budget.C[0]);
    const compact = limited.messages.reduce((total, {text}) => total + chars(text), 0);
    expect(1 - compact / baseline).toBeGreaterThan(0.55);
    expect(p95(times)).toBeLessThan(25);
  });

  it('sends the exact complete public card and own secret to npc_intent, but no locked palette or secret to routine narration', async () => {
    const snap = scene([lead.id, second.id]);
    const prepared = { req: makeReq(snap, '我向谢清辞请教。'), snap, deps: { lore: fixture.view, cleaner, z1Core: '' } };
    const received: ModelCall[] = [];
    const nav = { activeFacet: 1, transitionTo: 2, guardrailTopic: '关于冷面寡言的真意', escalateFullPersona: false } as const;
    const card = await npcIntent({ prepared, input: prepared.req.input!, config: ContextConfigSchema.parse({}),
      actors: [lead.id, second.id], recent: [], evidence: { news: [], localNews: [], jade: [], actorPlans: new Map() } }, {
      taskId: 'offline-s2-intent', signal: new AbortController().signal, onWindow() {}, onViolation: (note) => { throw Error(note.code); },
      router: { async call<T>(call: ModelCall<T>): Promise<FinalResult<T>> {
        received.push(call);
        const output = actorIntent(lead.id, nav);
        return { ...textResult(JSON.stringify(output)), json: output as T };
      } },
    }, fixture.db, lead.id);
    expect(received).toHaveLength(1);
    const full = received[0]!.messages.find((message) => message.kind === 'system' && message.zone === 'Z2')?.text;
    expect(full).toContain(lead.content_core);
    expect(lead.content_secret).toBeTruthy();
    expect(full).toContain(lead.content_secret!);
    expect(full).not.toContain(second.content_core);
    expect(full).not.toContain(second.content_secret!);
    expect(received[0]!.messages[0]?.text).toContain('guardrailTopic');
    expect(card).toMatchObject(nav);
    const frozen = freezeBrief({ userNodeId: 'u-s2', sceneEpoch: 7, guard: createLeakGuard([{ loreId: lead.id, term: '测试密辛称谓' }]),
      verdict: { id: 1, userNodeId: 'u-s2', intent: 'daily', ruling: { verdict: 'not_needed', reason: '日常', guidance: '回应', deltas: [] },
        dice: null, model: null, createdAt: stamp }, lore: [], cast: [card, actorIntent(second.id, { guardrailTopic: '测试密辛称谓' })],
      ambience: null, memory: { callbacks: [], continuity: [] }, undercurrent: { hint: null, sourceIds: [], unlockSuggest: [], arcClues: [] },
      news: [], degraded: [] });
    expect(frozen.cast[0]).toMatchObject(nav);
    expect(frozen.cast[1]?.guardrailTopic).toBeUndefined();
    expect(NpcIntentSchema.safeParse({ ...card, activeFacet: 4 }).success).toBe(false);

    for (const stage of ['stranger', 'acquainted'] as const) {
      const visible = { ...snap, state: { ...snap.state, relations: [{ a: 'player', b: lead.id, stage }] } };
      const assembled = assemble(visible, prepared.req.input, { cast: frozen.cast });
      const prompt = allText(assembled);
      expect(prompt).toContain(stage1);
      expect(prompt).not.toContain(stage2);
      expect(prompt).not.toContain(stage3);
      expect(prompt).not.toContain(lead.content_secret!);
      expect(prompt).toContain('第一面到第二面（青霄剑主到守夜长兄）');
      expect(prompt).toContain('关于冷面寡言的真意：');
      expect(prompt).not.toContain('测试密辛称谓');
      expect(prompt).toContain('青霄山门不问门第，唯问剑脊正不正。');
      expect(prompt).not.toContain('第二面：');
      expect(prompt).not.toContain('第三面：');
      expect(prompt).not.toContain('"guardrailTopic"');
    }
  });

  it('refreshes Z2 and sceneEpoch from the replayed relationship after real relation.step writes', () => withWriter((writer, actorEntity) => {
    const first = assemble(writer.snapshot().snap);
    expect(first.prefix.Z2.text).toContain(stage1);
    expect(first.prefix.Z2.text).not.toContain(stage3);
    const walk: RelationStage[] = ['acquainted', 'friendly', 'confidant', 'jiaoxin', 'xindong', 'qingxin'];
    let lastEpoch = first.prefix.sceneEpoch;
    for (const stage of walk) {
      writer.merger.enqueue({ source: 'npc_life', scope: 'actor:' + actorEntity, basis: writer.mergeBasis(),
        ops: [{ op: 'relation.step', a: actorEntity, b: 'player', dir: 1, why: '共同照应渡口' }] });
      expect(writer.merger.drainOnce()).toMatchObject({ status: 'applied' });
      const snap = writer.snapshot().snap;
      expect(snap.state.relations).toContainEqual(expect.objectContaining({ stage }));
      const current = assemble(snap);
      expect(current.prefix.sceneEpoch).not.toBe(lastEpoch);
      lastEpoch = current.prefix.sceneEpoch;
      const activePalette = [stage1, stage2, stage3][personaPaletteStage(stage) - 1]!;
      expect(current.prefix.Z2.text).toContain(activePalette);
      for (const other of [stage1, stage2, stage3].filter((text) => text !== activePalette)) expect(current.prefix.Z2.text).not.toContain(other);
      expect(current.prefix.stableHash.Z1).toBe(first.prefix.stableHash.Z1);
    }
    expect(assemble(writer.snapshot().snap).prefix.stableHash.Z2).not.toBe(first.prefix.stableHash.Z2);
  }));

  it('honors a third facet independently of the stage number, but blocks explicitly premature intimacy and its guardrail', () => {
    const snap = scene([second.id]);
    const early = assemble(snap, '我听温绯烟说话。', { cast: [actorIntent(second.id, {
      activeFacet: 3, guardrailTopic: '关于倦懒娇意与交付',
    })] });
    expect(allText(early)).toContain('绛袖阙主');
    expect(allText(early)).not.toContain('续弦旧人');
    expect(allText(early)).not.toContain('关于倦懒娇意与交付');
    const intimate = { ...snap, state: { ...snap.state, relations: [{ a: 'player', b: second.id, stage: 'qingxin' as const }] } };
    const late = assemble(intimate, '我听温绯烟说话。', { cast: [actorIntent(second.id, {
      activeFacet: 3, guardrailTopic: '关于倦懒娇意与交付',
    })] });
    expect(allText(late)).toContain('续弦旧人');
    expect(allText(late)).toContain('关于倦懒娇意与交付');
    expect(allText(late)).not.toContain('人设全文补充');

    const stranger = core.find(({ id }) => id === 'npc.dongcang.jingshui_chuidiaoweng')!;
    const mask = slicePersonaDynamic(parsePersona(stranger.category, stranger.content_core), 2, 'stranger', { activeFacet: 3 });
    expect(mask.text).toContain('旧灯看水客');
    expect(mask.text).not.toContain('装糊涂的乡老');
  });

  it('rebuilds a frozen Z4 from the parent visibility snapshot if the first context write did not complete', () => {
    const bare = scene();
    const prior = pathTurns(1);
    const next = { id: 'pending-user', role: 'user', speaker: 'player', contentCanon: '我向谢清辞问心劫。', summary: null, seasonIndex: 4 } as const;
    const snap = { ...bare, currentUserNodeId: next.id, headNodeId: next.id, path: [...prior, next] };
    const visibility = { ...snap, headNodeId: prior.at(-1)!.id, path: prior };
    const deps = { lore: fixture.view, cleaner, z1Core: '' };
    const prefix = frontScenePrefix(visibility, deps, [lead.id]);
    const brief: NarratorBrief = { ...assemble(snap).brief, userNodeId: next.id, sceneEpoch: prefix.sceneEpoch };
    const req = { ...makeReq(snap, ''), input: next.contentCanon };
    const context = assembleFrontLayout(req, snap, deps, { prefix, visibility, brief, uncertainties: [],
      activation: { ranked: [], candidates: [], groups: [], vector: 'ok' } });
    expect(allText(context)).toContain('人设全文补充');
    expect(context.inspector.history.rawTurns).toBe(1);
  });

  it.each(['谢清辞，wenxin。', '我向谢清辞正式告白。', '我请谢清辞与我结契。', '给谢清辞一个初遇首秀。', 'signal'])(
    'expands P3 only after Z2 on %s', (cue) => {
      const snap = scene([lead.id, second.id]);
      const normal = assemble(snap, '我向谢清辞问路。');
      const full = assemble(snap, cue === 'signal' ? '我向谢清辞说话。' : cue, { cast: [actorIntent(lead.id,
        cue === 'signal' ? { escalateFullPersona: true } : {}), actorIntent(second.id)] });
      expect(full.prefix.stableHash).toEqual(normal.prefix.stableHash);
      expect(full.prefix.sceneEpoch).toBe(normal.prefix.sceneEpoch);
      expect(full.prefix.Z2.text).not.toContain(stage3);
      const z4 = full.messages.findIndex((item) => item.kind === 'injection' && item.label === 'state');
      expect(z4).toBeLessThan(full.messages.findIndex((item) => item.kind === 'turn' && item.role === 'user'));
      const director = full.messages[z4]?.text;
      expect(director).toContain('人设全文补充');
      expect(director).toContain(stage3);
      expect(director).toContain('【四 · 二次解释】');
      expect(director).toContain('背景设定：');
      expect(director).not.toContain(stage1); // Not a second copy of the selected Z2 span.
      expect(director).not.toContain(lead.content_secret!);
      expect(director?.match(/人设全文补充/gu)).toHaveLength(1);
    },
  );

  it('keeps third-party scenes normal and expands only the actor’s authorized secret in a small scene', () => {
    const crowded = scene(actors.map(({ id }) => id));
    expect(allText(assemble(crowded, '我向谢清辞问心劫。', { cast: [actorIntent(lead.id, { escalateFullPersona: true })] }))).not.toContain(stage3);
    const bare = scene();
    const unlocked = { ...bare, state: { ...bare.state, relations: [{ a: 'player', b: lead.id, stage: 'qingxin' as const }] } };
    expect(fixture.view.secretUnlocked(lead.id, unlocked, 'narrator')).toBe(true);
    const full = assemble(unlocked, '我向谢清辞告白。');
    expect(full.prefix.Z2.text).not.toContain(lead.content_secret!);
    expect(allText(full)).toContain(lead.content_secret!);
    expect(allText(full)).not.toContain(second.content_secret!);
    const small = assemble(unlocked, '我向谢清辞告白。', { budgetChars: 2_500 });
    expect(small.prefix.stableHash).toEqual(full.prefix.stableHash);
    expect(allText(small)).not.toContain('人设全文补充');
    expect(allText(small)).toContain('我向谢清辞告白。');
    expect(small.inspector.budget.total).toBeLessThanOrEqual(2_500);
  });

  it('uses P0 for offstage mentions and densely supports background actors without widening the stable prefix', () => {
    const extra = core.find(({ id }) => !actors.some((actor) => actor.id === id) && id.startsWith('npc.dongcang.'))!;
    const view = fixture.index.view({ dynamic: [{ id: extra.id, category: extra.category, title: extra.title, region: 'dongcang',
      summary_compact: extra.summary_compact, content_core: extra.content_core, keys: [extra.title] }] });
    const rest = actors.map(({ id }) => id).concat(support.id, extra.id);
    const crowded = scene(rest);
    const cast = rest.map((id) => actorIntent(id, { desire: '独用的一句动机' + id, beat: '站在檐下' + id }));
    const main = assemble(crowded, '我向谢清辞问路。', { cast, view });
    const director = main.messages.find((m) => m.kind === 'injection' && m.label === 'state')?.text;
    expect(director).toContain('独用的一句动机' + lead.id);
    expect(director).not.toContain('独用的一句动机' + support.id);
    expect(director).toContain('口风参考');
    expect(rest.filter((id) => !main.prefix.stableLore.has(id))).toHaveLength(1);
    const offstage = assemble(scene(), '我只是想认一认那位执事。', { lore: [{ id: support.id, relevance: 1, granularity: 3 }] });
    expect(allText(offstage)).toContain(support.summary_compact);
    expect(allText(offstage)).not.toContain('【与游历者的互动画面】');
    expect(offstage.inspector.candidates.find(({ id }) => id === support.id)?.placed?.granularity).toBe(1);
    expect(assemble(crowded, '我转向' + extra.title + '问路。', { cast, view }).prefix.stableHash).toEqual(main.prefix.stableHash);
  });

  it('renders real overlay.set writes in Z2 and on Z4 lore regardless of L1/L2/L3 caps', () => withWriter((writer) => {
    const remote = matched[0]!;
    const ops: DeltaOp[] = [
      { op: 'overlay.set', loreId: lead.id, field: 'realm', value: 'jindan' },
      { op: 'overlay.set', loreId: lead.id, field: 'content_note', value: '此刻在屋内休息。' },
      { op: 'overlay.set', loreId: location.id, field: 'content_note', value: '码头北门今夜改道。' },
      { op: 'overlay.set', loreId: remote.id, field: 'content_note', value: '客栈牌楼尚在修补。' },
    ];
    writer.merger.enqueue({ source: 'system', scope: 'scene:' + location.id, basis: writer.mergeBasis(), ops });
    expect(writer.merger.drainOnce()).toMatchObject({ status: 'applied' });
    const current = writer.snapshot();
    const view = fixture.index.view(current.lore);
    for (const grade of [1, 2, 3] as const) {
      const context = assemble(current.snap, '我看看码头北门。', { view, lore: [{ id: remote.id, granularity: grade, relevance: 0.9 }] });
      expect(context.prefix.Z2.text).toContain('【现世变迁｜以此为准：近况：码头北门今夜改道。】');
      expect(context.prefix.Z2.text).toContain('【现世变迁｜以此为准：近况：此刻在屋内休息。；现境界=金丹初期】');
      expect(context.messages.find((m) => m.kind === 'injection' && m.label === 'lore')?.text)
        .toContain('【现世变迁｜以此为准：近况：客栈牌楼尚在修补。】');
    }
  }));

  it('honors all requested public and unlocked levels and preserves relevance and ID ordering', () => {
    const bare = scene();
    const snap = { ...bare, flags: { 's2.unlock': true } };
    const picks = lore.map(({ id }, i): LorePick => ({ id, granularity: i === 5 ? 2 : i === 6 ? 1 : 3,
      relevance: [0.7, 0.95, 0.95, 0.9, 0.55, 0.99, 0.99][i]! })).reverse();
    const actual = assemble(snap, '逐条问清这几份货签。', { lore: picks });
    const expectedGrades = [3, 3, 3, 3, 3, 2, 1];
    for (const [i, entry] of lore.entries()) {
      const line = actual.messages.find((m) => m.kind === 'injection' && m.label === 'lore' && m.text.includes('【' + entry.title + '】'))?.text;
      expect(line).toBeDefined();
      if (expectedGrades[i] === 3) expect(line).toContain(entry.content_core);
      else {
        if (expectedGrades[i] === 1) expect(line).not.toContain('公开正文终点' + i);
        if (expectedGrades[i] === 2) {
          expect(line).toContain('消息来源：舵房账簿' + i);
          expect(line).toContain(entry.content_core);
        } else expect(line).not.toContain('公开正文起点' + i);
      }
      if (entry.content_secret) expect(line).toContain(entry.content_secret);
      expect(actual.inspector.candidates.find(({ id }) => id === entry.id)?.placed?.granularity).toBe(expectedGrades[i]);
    }
    expect(allText(assemble(bare, '逐条问清这几份货签。', { lore: picks }))).not.toContain(lore[4]!.content_secret!);
    expect(assemble(snap, '逐条问清这几份货签。', { lore: [...picks].reverse() }).contextHash).toBe(actual.contextHash);
  });

  it('uses the full focus allowance and honors an explicit smaller excerpt override', () => {
    const config = ContextConfigSchema.parse({ roles: { narrator: { narratorSoftExcerptTokens: 200_000 } } });
    const router = new ModelRouter({ context: config, caps: new CapsStore({ overrideFile: false }), channels: [] });
    expect(router.budgetFor('narrator').narratorExcerptTokens).toBe(200_000);
    expect(router.budgetFor('npc_intent').narratorExcerptTokens).toBeUndefined();
    expect(assemble(scene()).inspector.context?.focusTokens).toBe(1_000_000);
    expect(roleWindowSettings(config, 'narrator').focusTokens).toBe(1_000_000);
  });
});
