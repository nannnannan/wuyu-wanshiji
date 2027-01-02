import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  API_CONTRACTS, BindRuleSchema, CandidateSchema, CanonicalMessageSchema,
  SEED_CATEGORY_CODES, ChannelSettingsRequestSchema, ChannelSettingsResponseSchema, ContextRequestSchema,
  DELTA_POLICY, DIVISIONS, DeltaOpSchema, GlobalStreamEventSchema, InspectorSnapshotSchema,
  LastEventIdHeadersSchema, LoreGetResponseSchema, MatchRuleSchema, MoodStateSchema, REALM_LADDER,
  REALM_STAGES, REALM_VISIBILITY_ORDINALS, RealmStageSchema, RealmVisibilitySchema, RelationStageSchema, SeedBundleSchema,
  SseResumeMetadataSchema, TAXONOMY, TimedRuleSchema, TurnStreamEventSchema, nextRealmStage, realmRank, realmVisibility,
} from '../packages/shared/src/index.ts';
import type { CategoryBody, DeltaOp, TurnStreamEvent } from '../packages/shared/src/index.ts';
import { GenTypeSchema, ProfileIdSchema } from '../packages/shared/src/messages.ts';
import type { GenType, ProfileId } from '../packages/shared/src/messages.ts';
import { CATEGORY_BODY_SCHEMAS } from '../packages/shared/src/taxonomy.ts';
import { makeBundle, stamp } from './helpers.ts';

const labels = [
  '天道法则与五域总纲', '境界阶梯与雷劫问心', '执念母题与道心谱系', '修仙历法、节气与风俗',
  '宗门与修行势力', '地点、仙城与坊市', '秘境、洞天与古遗迹', '中天天庭诸司与仙规',
  '中天地府与前世命格', '精雕核心人物（道侣/挚友）', '各域常驻名宿与百态散修', '妖兽、灵宠与异种生灵',
  '功法、心法与神通剑诀', '法宝、道器与随身雅物', '药材、灵植与奇花异果', '材料、灵矿与妖丹遗蜕',
  '丹药、灵膳与医方汤剂', '阵法、禁制与洞府大阵', '符箓、傀儡、蛊术与奇门', '先天灵根、道体与命格特性',
  '灵石物价与宗门庶务基准', '日常奇遇与四时烟火事件', '域外天魔与五域大势事件链', '古史秘辛、诗词与茶肆传闻',
];
const bodies = {
  law_cosmology: { principle: '执念为源', scope: ['五域'], limits: [] },
  realm_tribulation: { stage: 'lianqi', signs: ['观息'], lifespanYears: 100, trial: '问心' },
  obsession_heart: { motif: '故友未归', trigger: '灯灭', states: ['澄明'], release: '系舟' },
  calendar_custom: { season: 0, solarTerm: 23, custom: '看灯', etiquette: '留座' },
  sect_force: { mandate: '护山', practice: '守夜', customs: ['晨练'], boundary: '不扰民居' },
  location_city: { landscape: '云巷', landmarks: ['旧渡'], livelihoods: ['行船'], hospitality: '饮茶' },
  secret_realm: { entryRealm: 'zhuji', window: '雨夕', dangers: ['迷路'], resources: ['灵泉'] },
  celestial_court: { office: '巡界司', jurisdiction: ['中天'], duties: ['护界'], limits: ['避纷争'] },
  underworld_reincarnation: { office: '轮回司', procedure: ['渡水'], legacy: '旧缘', limits: ['无易命'] },
  npc_core: {
    appearance: '素衣', obsession: '远行', habit: '温茶', tenderness: '留灯',
    boundary: '不问私事', voice: ['请。', '且坐。', '灯还明。'], arc: '从相识到携手', sectTag: 'gu',
  },
  npc_archetype: { occupation: '舵手', surface: '沉默', motive: '等人', contradiction: '怕离别', voice: '请上船。' },
  spirit_beast: { habitat: '云窟', habits: ['听雨'], intelligence: '聪慧', yields: ['羽'], bond: '另留一盏' },
  art_technique: { path: 'neutral', entryRealm: 'lianqi', practice: '凝息', effects: ['宁静'], risks: ['勿贪多'] },
  treasure_artifact: { grade: 'fanqi', materials: ['油纸'], care: '阴凉', effect: '挡雨' },
  herb_flora: { habitat: '溪谷', season: '清明', nature: '微凉', uses: ['煎茶'] },
  material_ore: { origin: '南山', properties: ['清韧'], processing: '晒干', applications: ['制匣'] },
  pill_medicine: { entryRealm: 'lianqi', ingredients: ['青叶'], preparation: '煎煮', sensation: '清润', limits: ['勿过量'] },
  formation_array: { materials: ['云石'], anchor: '八风', exit: '北门', effect: '聚灵', failure: '雾散' },
  talisman_puppet_gu: { art: 'music_incense', materials: ['松墨'], method: '画符', purpose: '安神', boundary: '不强求' },
  natal_talent: { gift: '药心', benefits: ['闻香'], tradeoff: '易困', tell: '掌温' },
  currency_trade: { unit: '灵石', rates: { middle: 100, upper: 10_000 }, anchors: [{ item: '茶', min: 0, max: 2 }] },
  event_adventure: { trigger: '夜雨', beats: ['遇旅人'], choices: ['留客'], consequence: '共看雨' },
  event_tianmo: { omens: ['月有影'], phases: ['前兆', '交涉'], response: ['护乡'], aftermath: '长谈旧事' },
  rumor_lore: { teller: '舟人', rumor: '旧桥下有诗', certainty: 'contested', hook: '寻残句' },
} satisfies { [C in typeof SEED_CATEGORY_CODES[number]]: CategoryBody<C> };

describe('L0 taxonomy, lore and realm contracts', () => {
  it('keeps all original category codes, Chinese names and divisions in order', () => {
    const original = TAXONOMY.filter(({ division }) => division !== 'canon');
    expect(original.map(({ code }) => code)).toEqual(Object.keys(bodies));
    expect(original.map(({ ord }) => ord)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
    expect(original.map(({ nameZh }) => nameZh)).toEqual(labels);
    expect(DIVISIONS).toEqual({
      law: '天道与法则纲', realm_force: '山河与势力纲', beings: '众生与万物纲',
      arts_items: '道途百艺与灵物纲', events: '岁月风云与奇遇纲', canon: '世界观正典纲',
    });
    expect(Object.fromEntries(TAXONOMY.filter(({ defaultSlot }) => defaultSlot !== 'C')
      .map(({ code, defaultSlot }) => [code, defaultSlot]))).toMatchObject({
      law_cosmology: 'A', realm_tribulation: 'A', currency_trade: 'A',
      npc_core: 'B', npc_archetype: 'B', location_city: 'B',
    });
    expect(original.map(({ division }) => division)).toEqual([
      ...Array(4).fill('law'), ...Array(5).fill('realm_force'), ...Array(3).fill('beings'),
      ...Array(9).fill('arts_items'), ...Array(3).fill('events'),
    ]);
  });

  it.each(SEED_CATEGORY_CODES)('validates %s using its own required fields', (category) => {
    const schema = CATEGORY_BODY_SCHEMAS[category];
    const body = bodies[category];
    expect(schema.parse(body)).toEqual(body);
    expect(schema.safeParse({ ...body, unknown_field: 'never persisted' }).success).toBe(false);
    for (const key of Object.keys(body)) {
      if (key === 'sectTag') continue;
      expect(schema.safeParse(Object.fromEntries(Object.entries(body).filter(([field]) => field !== key))).success).toBe(false);
    }
  });

  it('validates per-category bounds without altering authored public strings', () => {
    expect(CATEGORY_BODY_SCHEMAS.law_cosmology.parse({ ...bodies.law_cosmology, principle: ' 执念为源 ' }).principle)
      .toBe(' 执念为源 ');
    expect(CATEGORY_BODY_SCHEMAS.law_cosmology.safeParse({ ...bodies.law_cosmology, limits: [' '] }).success).toBe(false);
    expect(CATEGORY_BODY_SCHEMAS.calendar_custom.safeParse({ ...bodies.calendar_custom, solarTerm: 24 }).success).toBe(false);
    expect(CATEGORY_BODY_SCHEMAS.npc_core.safeParse({ ...bodies.npc_core, voice: ['单句'] }).success).toBe(false);
    expect(CATEGORY_BODY_SCHEMAS.npc_core.safeParse({ ...bodies.npc_core, voice: Array(6).fill('多了') }).success).toBe(false);
    expect(CATEGORY_BODY_SCHEMAS.treasure_artifact.safeParse({ ...bodies.treasure_artifact, grade: 'fa qi' }).success).toBe(false);
    expect(CATEGORY_BODY_SCHEMAS.currency_trade.safeParse({
      ...bodies.currency_trade, anchors: [{ item: '茶', min: 5, max: 2 }],
    }).success).toBe(false);
    expect(CATEGORY_BODY_SCHEMAS.currency_trade.safeParse({
      ...bodies.currency_trade, rates: { middle: 0, upper: 5 },
    }).success).toBe(false);
  });

  it('keeps 13 unique major ranks and persists those same 13 visibility ordinals', () => {
    expect(REALM_LADDER.map(({ id }) => id)).toEqual([
      'lianqi', 'zhuji', 'jindan', 'yuanying', 'huashen', 'lianxu', 'heti', 'dacheng', 'dujie',
      'renxian', 'dixian', 'tianxian', 'zhenxian',
    ]);
    expect(REALM_STAGES.map(realmRank)).toEqual(Array.from({ length: 13 }, (_, i) => i));
    expect(REALM_STAGES.map(nextRealmStage)).toEqual([...REALM_STAGES.slice(1), undefined]);
    expect(REALM_VISIBILITY_ORDINALS).toEqual(Array.from({ length: 13 }, (_, i) => i));
    expect(REALM_STAGES.map(realmVisibility)).toEqual(REALM_VISIBILITY_ORDINALS);
    expect(REALM_STAGES.every((stage) => RealmVisibilitySchema.safeParse(realmVisibility(stage)).success)).toBe(true);
    expect(RealmStageSchema.safeParse(2).success).toBe(false);
    expect(RealmVisibilitySchema.safeParse(13).success).toBe(false);
    expect(RealmVisibilitySchema.safeParse(1.5).success).toBe(false);
  });

  it('exposes the shared profile and generation contracts from messages.ts', () => {
    const profile: ProfileId = 'narrator';
    const genType: GenType = 'continue';
    expect(ProfileIdSchema.parse(profile)).toBe(profile);
    expect(GenTypeSchema.parse(genType)).toBe(genType);
  });

  it('applies seed defaults, category dispatch and secret and editorial gates', () => {
    const raw = makeBundle();
    const parsed = SeedBundleSchema.parse(raw);
    expect(parsed.entries[1]).toMatchObject({
      group_override: 0, group_weight: 100, realm_visibility: 0, priority: 50, activation: 'keyword',
      profiles: '*', status: 'canon', version: 1, schema_version: 1, content_secret: null,
    });
    expect(parsed.canon_facts[0]).toMatchObject({ functional: true, locked: true });
    const npc = parsed.entries[0]!;
    expect(SeedBundleSchema.safeParse({ ...raw, entries: [{ ...npc, body_json: bodies.spirit_beast }] }).success).toBe(false);
    for (const secret_gate of [null, {}, { flags: [], profiles: [] }]) {
      expect(SeedBundleSchema.safeParse({ ...raw, entries: [{ ...npc, secret_gate }] }).success).toBe(false);
    }
    expect(SeedBundleSchema.safeParse({ ...raw, entries: [{ ...npc, flavor_prob: 10 }] }).success).toBe(false);
    expect(SeedBundleSchema.safeParse({ ...raw, entries: [{ ...npc, keys: [{ key: '青渡', kind: 'alias' }] }] }).success).toBe(false);
    expect(SeedBundleSchema.safeParse({ ...raw, entries: [npc, npc] }).success).toBe(false);
    expect(LoreGetResponseSchema.safeParse({ ...npc, updated_at: stamp }).success).toBe(false);
  });

  it('preserves exact match, bind and timed names and literal choices', () => {
    for (const logic of ['AND_ANY', 'AND_ALL', 'NOT_ANY', 'NOT_ALL']) {
      expect(MatchRuleSchema.safeParse({ scanDepth: 12, speaker: 'npc', secondary: { logic, keys: ['青渡'] } }).success).toBe(true);
    }
    expect(MatchRuleSchema.safeParse({ scanDepth: 13 }).success).toBe(false);
    expect(MatchRuleSchema.safeParse({ speaker: 'assistant' }).success).toBe(false);
    expect(BindRuleSchema.safeParse({ seasons: [0, 3], solarTerms: [0, 23], locations: ['loc.a'], npcs: ['npc.a'], events: ['evt.a'] }).success).toBe(true);
    expect(BindRuleSchema.safeParse({ solarTerms: [24] }).success).toBe(false);
    expect(TimedRuleSchema.safeParse({ stickyTurns: 1, cooldownTurns: 1, delayTurns: 0, cooldownSeasons: 1 }).success).toBe(true);
    expect(TimedRuleSchema.safeParse({ stickyTurns: -1 }).success).toBe(false);
  });
});

describe('State and context contracts', () => {
  it('validates every DeltaOp variant and the corresponding source policy', () => {
    const deltas: DeltaOp[] = [
      { op: 'time.advance', shichen: 1 },
      { op: 'location.move', target: 'player', to: 'loc.a' },
      { op: 'scene.shift', locationId: 'loc.a', subLocation: '石桥', enter: ['npc.a'], leave: ['npc.b'], companions: [] },
      { op: 'mood.shift', target: 'player', to: '微澜', why: '一场雨' },
      { op: 'obsession.shift', target: 'player', to: '报仇', polarity: 'negative', why: '旧怨' },
      { op: 'relation.step', a: 'a', b: 'b', dir: -1, why: '争执' },
      { op: 'item.add', target: 'player', item: { id: 'item.a', count: 1 }, provenance: '赠礼' },
      { op: 'item.remove', target: 'player', itemId: 'item.a', why: '消耗' },
      { op: 'realm.set', target: 'player', to: 'lianqi', phase: 'early' },
      { op: 'flag.set', key: 'flag', value: false },
      { op: 'bond.add', bond: { a: 'a', b: 'b', kind: 'first_meet', summary: '于渡口相逢' } },
      { op: 'pact.open', id: 'pact.a', counterparty: 'npc.a', kind: 'rendezvous', summary: '秋分再见', dueSeason: 2 },
      { op: 'pact.settle', id: 'pact.a', status: 'fulfilled' },
      { op: 'art.learn', target: 'player', artId: 'art.a', mastery: 1 },
      { op: 'entity.spawn', draft: {
        category: 'npc_archetype', title: '一舟人', region: 'dongcang',
        summary_compact: '渡口舟人', content_core: '独自候潮', keys: ['舟人'],
      } },
      { op: 'lore.create', loreId: 'dyn.dongcang.lamp', draft: { title: '纸灯', region:'dongcang', category:'treasure_artifact',
        summary_compact:'纸糊的灯', content_core:'灯摆在茶桌上。', keys:['纸灯'] } },
      { op: 'lore.delete', loreId: 'dyn.dongcang.lamp' },
      { op: 'lore.evolve', loreId: 'dyn.lake', patch: { content_core: '湖边多了一座书院', importance: 'A', bind_json: { locations: ['loc.a'] } } },
      { op: 'overlay.set', loreId: 'loc.a', field: 'content_note', value: '' },
      { op: 'life.end', cause: 'battle' },
    ];
    expect(Object.keys(DELTA_POLICY)).toEqual(deltas.map(({ op }) => op));
    for (const delta of deltas) {
      expect(DeltaOpSchema.parse(delta)).toEqual(delta);
      expect(DeltaOpSchema.safeParse({ ...delta, source: 'judge' }).success).toBe(false);
      expect(DELTA_POLICY[delta.op]).not.toContain('narrator');
    }
    expect(DELTA_POLICY['item.add']).toEqual(['extractor', 'judge', 'season_sim']);
    expect(DELTA_POLICY['scene.shift']).toEqual(['extractor', 'judge']);
    expect(DELTA_POLICY['realm.set']).toEqual(['extractor', 'judge', 'season_sim']);
    expect(DELTA_POLICY['overlay.set']).toEqual(['season_sim', 'system', 'sandbox', 'steward', 'extractor']);
    expect(MoodStateSchema.options).toEqual(['澄明', '微澜', '偏执', '化魔', '圆融']);
    expect(RelationStageSchema.options).toContain('jiaoxin');
  });

  it('fast-checks direction, realm and unknown operation discriminants', () => {
    fc.assert(fc.property(fc.integer({ min: -50, max: 50 }), fc.constantFrom(...REALM_STAGES), fc.string(), (dir, stage, suffix) => {
      expect(DeltaOpSchema.safeParse({ op: 'relation.step', a: 'a', b: 'b', dir, why: '故人' }).success).toBe(Math.abs(dir) === 1);
      expect(DeltaOpSchema.safeParse({ op: 'realm.set', target: 'a', to: stage }).success).toBe(true);
      expect(DeltaOpSchema.safeParse({ op: 'unknown.' + suffix, target: 'a', to: stage }).success).toBe(false);
    }), { numRuns: 150 });
  });

  it('checks context request bounds and canonical message discriminants', () => {
    const request = {
      profile: 'npc_companion', subProfile: 'reactive', saveId: 'save', headNodeId: 'node',
      genType: 'background', focus: { npcId: 'npc.a', region: 'dongcang', entryIds: ['npc.a'] },
      seed: 1938475, budgetChars: 15_000,
    };
    expect(ContextRequestSchema.parse(request)).toEqual(request);
    expect(ContextRequestSchema.safeParse({ ...request, budgetChars: 4_000_000 }).success).toBe(true);
    expect(ContextRequestSchema.safeParse({ ...request, budgetChars: 4_000_001 }).success).toBe(true);
    expect(ContextRequestSchema.safeParse({ ...request, budgetChars: 0 }).success).toBe(false);
    expect(ContextRequestSchema.safeParse({ ...request, genType: 'retry' }).success).toBe(false);
    expect(CanonicalMessageSchema.safeParse({ kind: 'system', zone: 'Z3a', text: '' }).success).toBe(true);
    expect(CanonicalMessageSchema.safeParse({ kind: 'system', zone: 'Z4', text: '' }).success).toBe(false);
    expect(CanonicalMessageSchema.safeParse({ kind: 'turn', role: 'narrator', text: '雨' }).success).toBe(false);
    expect(CanonicalMessageSchema.safeParse({ kind: 'injection', depth: 0, label: 'tail', text: '雨' }).success).toBe(true);
    expect(CandidateSchema.safeParse({
      id: 'npc.a', source: 'master', category: 'npc_core', tier: 0, score: 1, recursionDepth: 0, gates: [],
      hits: [{ channel: 'bound', detail: '在场 NPC' }],
    }).success).toBe(false);
  });

  it('accepts the §4.5 Inspector sample shape, including sparse rejected candidates', () => {
    const snapshot = {
      turnId: '01JH…', profile: 'narrator', seed: 1938475, contextHash: 'b3:9f2c…', loreRevision: 42,
      budget: { total: 15000, A: [1987, 2000], B: [3620, 4000], C: [4730, 4500, 'borrowed 230 from B'], D: [4410, 4500] },
      timingsMs: { scan: 2.1, keyword: 1.4, fts: 3.8, relation: 0.9, vector: 212, gates: 0.6, budget: 0.8, total: 231 },
      candidates: [
        { id: 'npc.dongcang.su_wanqing', tier: 0, score: 1.0, hits: [{ channel: 'bound', detail: '在场 NPC' }],
          gates: [{ gate: 'secret', pass: false, reason: '关系=friendly < jiaoxin' }],
          placed: { slot: 'B', granularity: 2, chars: 812 } },
        { id: 'pill.qi_gathering_pill', tier: 1, score: 0.0331,
          hits: [{ channel: 'keyword', detail: '聚气丹@玩家输入:12' }, { channel: 'relation', detail: 'ingredient_of←herb.cloud_grass' }],
          placed: { slot: 'C', granularity: 1, chars: 96, trimmedFrom: 2 } },
        { id: 'sect.xihuang.blood_moon', tier: 1, gates: [{ gate: 'region', pass: true, reason: '被点名，跨域降为名片' }] },
        { id: 'court.thunder_ministry', tier: 3, gates: [{ gate: 'realm_visibility', pass: false, reason: '需金丹，玩家炼气三层' }] },
      ],
      groups: [{ key: 'dongcang_weather_spring', winner: 'cal.spring_rain_qingming', rule: 'score', losers: ['cal.spring_sunny'] }],
      indexLine: { C: ['玄霄宗', '云梦泽'] },
      history: { rawTurns: 12, windowStart: '01JG…', summariesUsed: [17, 18] },
      cache: { breakpoints: ['Z1', 'Z2', 'history@01JG…'], providerCacheRead: 6120, providerCacheWrite: 0 },
      verdict: { intent: 'realm_claim', verdict: 'soften', id: 233 },
    };
    expect(InspectorSnapshotSchema.parse(snapshot)).toEqual(snapshot);
  });
});

describe('Transport contracts only', () => {
  it('covers every §7.2 and r3 C3 method/path, keeping credential inputs separate from public responses', () => {
    expect(Object.keys(API_CONTRACTS)).toEqual([
      'GET /api/health', 'GET /api/diagnostics', 'DELETE /api/diagnostics',
      'GET /api/preset-packs', 'GET /api/preset-packs/:packId',
      'GET /api/prompt-roles', 'GET /api/saves/:id/lens', 'POST /api/saves/:id/lens/preview',
      'GET /api/settings/channels', 'PUT /api/settings/channels', 'GET /api/settings/roles',
      'PUT /api/settings/defaults', 'PUT /api/settings/families/:family', 'PUT /api/settings/roles/:role',
      'GET /api/settings/role-routing', 'PUT /api/settings/role-routing', 'PATCH /api/settings/role-routing',
      'PATCH /api/settings/role-routing/:target', 'POST /api/settings/role-routing/validate',
      'POST /api/settings/role-routing/reset',
      'PUT /api/settings/context', 'PUT /api/settings/concurrency', 'POST /api/channels/:id/probe',
      'GET /api/profiles/:id/binding', 'PUT /api/profiles/:id/binding',
      'GET /api/opening/options', 'POST /api/saves', 'POST /api/saves/:id/opening', 'GET /api/saves',
      'GET /api/saves/:id', 'GET /api/saves/:id/state', 'GET /api/saves/:id/tree', 'POST /api/saves/:id/turns',
      'GET /api/turns/:turnId/stream', 'POST /api/turns/:turnId/abort', 'POST /api/turns/:id/retry',
      'POST /api/saves/:id/memory-tasks/:taskId/retry', 'POST /api/nodes/:nodeId/swipe',
      'POST /api/nodes/:nodeId/select', 'POST /api/nodes/:nodeId/continue', 'POST /api/nodes/:nodeId/edit',
      'POST /api/nodes/:nodeId/hide', 'POST /api/saves/:id/branches/switch', 'POST /api/saves/:id/checkpoints',
      'GET /api/nodes/:nodeId/receipt', 'GET /api/inspector/:turnId', 'POST /api/lore/search', 'GET /api/lore/:id', 'POST /api/saves/:id/season/advance',
      'POST /api/saves/:id/year/advance',
      'GET /api/crises/catalog',
      'GET /api/saves/:id/crises',
      'POST /api/saves/:id/crises/draw',
      'PATCH /api/saves/:id/crises/config',
      'PATCH /api/saves/:id/crises/:crisisId',
      'GET /api/story-arcs/catalog',
      'GET /api/saves/:id/story-arcs',
      'PATCH /api/saves/:id/story-arcs/:arcId',
      'GET /api/saves/:id/daily-summary-target', 'GET /api/saves/:id/daily-summaries',
      'POST /api/saves/:id/daily-summaries',
      'POST /api/saves/:id/daily-summaries/generate',
      'PATCH /api/saves/:id/daily-summaries/:summaryId',
      'DELETE /api/saves/:id/daily-summaries/:summaryId',
      'GET /api/saves/:id/presets', 'PATCH /api/saves/:id/presets', 'PUT /api/saves/:id/npc-patches/:npcId',
      'GET /api/saves/:id/cast-memory', 'GET /api/saves/:id/codex', 'GET /api/saves/:id/codex/:loreId',
      'GET /api/saves/:id/dynamic-lore',
      'POST /api/saves/:id/player-lore/compile', 'PATCH /api/saves/:id/player-lore',
      'PATCH /api/saves/:id/dynamic-lore/:loreId', 'DELETE /api/saves/:id/dynamic-lore/:loreId',
      'POST /api/saves/:id/lore-scribe/run', 'PATCH /api/saves/:id/obsession', 'GET /api/saves/:id/memory-tasks',
      'GET /api/saves/:id/daily-summaries/:summaryId/versions', 'POST /api/saves/:id/daily-summaries/:summaryId/restore',
      'GET /api/saves/:id/context-management',
      'PATCH /api/saves/:id/context-management',
      'GET /api/saves/:id/year/status',
      'POST /api/saves/:id/sandbox/dial', 'GET /api/events',
    ]);
    expect(API_CONTRACTS['POST /api/nodes/:nodeId/edit'].response.safeParse({ rejected: true, reason: '越权' }).success).toBe(true);
    expect(API_CONTRACTS['GET /api/saves/:id/tree'].query.parse({ depth: '3' })).toEqual({ depth: 3 });
    expect(ChannelSettingsRequestSchema.safeParse([{ id: 'local', kind: 'openai_compat', apiKey: 'test-only' }]).success).toBe(true);
    expect(ChannelSettingsResponseSchema.safeParse([{ id: 'local', kind: 'openai_compat', apiKey: 'test-only' }]).success).toBe(false);
    expect(ChannelSettingsResponseSchema.safeParse([{ id: 'local', kind: 'openai_compat', apiKeyRef: 'env:TEST' }]).success).toBe(false);
  });

  it('discriminates both SSE streams and validates resume headers and metadata', () => {
    const events: TurnStreamEvent[] = [
      { event: 'verdict', id: '1', data: { intent: 'daily', verdict: 'not_needed', id: 1 } },
      { event: 'token', id: '2', data: { delta: '雨' } },
      { event: 'segment', id: '3', data: { index: 0, text: '雨仍未停。' } },
      { event: 'heartbeat', data: { at: stamp } },
      { event: 'done', id: '4', data: { nodeId: 'node', status: 'done' } },
      { event: 'error', id: '5', data: { code: 'turn_failed', message: '运行失败' } },
    ];
    for (const event of events) expect(TurnStreamEventSchema.parse(event)).toEqual(event);
    expect(TurnStreamEventSchema.safeParse({ event: 'token', id: '2', data: { text: '雨' } }).success).toBe(false);
    expect(TurnStreamEventSchema.safeParse({ event: 'heartbeat', id: '99', data: { at: stamp } }).success).toBe(false);
    expect(LastEventIdHeadersSchema.safeParse({ 'last-event-id': '2' }).success).toBe(true);
    expect(LastEventIdHeadersSchema.safeParse({ 'last-event-id': '2\n3' }).success).toBe(false);
    expect(SseResumeMetadataSchema.parse({ lastEventId: '2', replayedThroughId: '4', retryMs: 1000 })).toEqual({
      lastEventId: '2', replayedThroughId: '4', retryMs: 1000,
    });
    const globals = [
      { event: 'jade', data: { id: 'jade', sender: 'npc.a', threadId: 'thread', seasonIndex: 0, content: '旧友问讯' } },
      { event: 'job_progress', data: { jobId: 'job', status: 'running', completed: 1, total: 3 } },
      { event: 'lore_revision', data: { loreRevision: 42 } },
      { event: 'state_updated', data: { saveId: 'save', headNodeId: 'reply', scene: { locationId: 'loc.a', region: 'dongcang', npcIds: [],
        subLocation: '石桥', companions: [] } } },
    ];
    for (const event of globals) expect(GlobalStreamEventSchema.parse(event)).toEqual(event);
    expect(GlobalStreamEventSchema.safeParse(events[0]).success).toBe(false);
  });
});
