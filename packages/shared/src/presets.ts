import { z } from 'zod';
import { NonemptyStringSchema as text, TimestampSchema } from './common.ts';
import { RelationStageSchema } from './state.ts';
import { PackChoiceSchema } from './prompt-packs.ts';

const bounded = (max: number) => z.string().refine(v => [...v].length <= max && !v.includes('\0'));
const limit = (min: number, max: number, initial: number) => z.int().min(min).max(max).default(initial);
const enabled = () => z.boolean().default(true);
export const PresetModulesSchema = z.strictObject({
  antiSycophancy: enabled(), noCheapUplift: enabled(), realStakes: enabled(), knowledgeBoundary: enabled(),
  noAppearanceRepeat: enabled(), humanContradiction: enabled(), factEnding: enabled(),
  antiRepetition: enabled(), timeGapAnchor: enabled(), npcMicroAction: enabled(), physicalTrace: z.boolean().default(false),
});
export const SummaryGranularitySchema = z.enum(['compact', 'detailed']);
export type SummaryGranularity = z.infer<typeof SummaryGranularitySchema>;
export const MemoryScheduleSchema = z.strictObject({
  preserveRecentFloors: z.int().positive().default(4), autoCompactInterval: limit(4, 20, 8),
  memoryPerCharMin: limit(1, 8, 4), memoryPerCharMax: limit(2, 12, 8),
  entryCooldownRounds: limit(0, 5, 1), structuredSceneBeat: enabled(),
});
export const SummaryPresetSchema = MemoryScheduleSchema.extend({
  granularity: SummaryGranularitySchema.default('compact'), longInputDigest: enabled(),
  includeConfirmedJade: enabled(), offstageSliceEnabled: z.boolean().default(false),
}).refine(s => s.memoryPerCharMin <= s.memoryPerCharMax, '单人召回下限不能超过上限');
export const StructuredModePreferenceSchema = z.enum(['auto', 'tools', 'schema', 'prompt']);
export type StructuredModePreference = z.infer<typeof StructuredModePreferenceSchema>;
const generation = z.strictObject({
  swipeMode: z.enum(['reuse_frozen','rebuild_latest']).default('reuse_frozen'),
  retryMaxAttempts: limit(0, 3, 1), truncationHint: enabled(),
  structuredModePreference: StructuredModePreferenceSchema.default('auto'),
});
export const NarrativePresetConfigSchema = z.strictObject({
  pack: PackChoiceSchema.nullable().optional(),
  packShelf: z.array(PackChoiceSchema).max(4).refine(list=>new Set(list.map(p=>p.id)).size===list.length).optional(),
  pov: z.enum(['first','second','third']).default('third'),
  ghostwrite: z.enum(['strict_no_write','light_paraphrase','ensemble_bridge']).default('strict_no_write'),
  mindMode: z.enum(['blackbox','inline']).default('blackbox'),
  pace: z.enum(['balanced','slow_detail','brisk']).default('balanced'),
  lengthGuide: z.enum(['concise','standard','expansive']).default('standard'),
  actionPreconditionBreak: enabled(),
  style: z.enum(['adaptive','qingleng_xianxia','gudian_shiqing','hardcore_qiudao','jianghu_zhaoying','custom']).default('adaptive'),
  customStyle: bounded(150).default(''),
  worldTone: z.enum(['wuyu_native','daily_warm','worldly_cool','dark_suspense','wonder_omen','custom']).default('wuyu_native'),
  customTone: bounded(100).default(''), customRule: bounded(300).default(''),
  modules: PresetModulesSchema.default(() => PresetModulesSchema.parse({})),
  summary: SummaryPresetSchema.default(() => SummaryPresetSchema.parse({})),
  generation: generation.default(() => generation.parse({})),
});
export type NarrativePresetConfig = z.infer<typeof NarrativePresetConfigSchema>;
export const DEFAULT_NARRATIVE_PRESET = NarrativePresetConfigSchema.parse({});
export type PresetModule = keyof NarrativePresetConfig['modules'];
export const NpcPatchSchema = z.strictObject({ npcId: text, note: bounded(150), updatedAt: TimestampSchema });
export type NpcPatch = z.infer<typeof NpcPatchSchema>;
export const NpcPatchChangeSchema = NpcPatchSchema.omit({ updatedAt: true });
export const PresetViewSchema = z.strictObject({
  revision: z.int().nonnegative(), headNodeId: text, config: NarrativePresetConfigSchema, patches: z.array(NpcPatchSchema),
});
export type PresetView = z.infer<typeof PresetViewSchema>;
export const OFFSTAGE_LABEL = '【场外，主角尚不知情】';
export const CastMemberSchema = z.strictObject({
  npcId: text, entityId:text.optional(), name: text, present: z.boolean(), gap: text, stage: RelationStageSchema.nullable(),
  episodes: z.array(text), facts: z.array(text), promises: z.array(text), memoryCount: z.int().nonnegative(),
});
export type CastMember = z.infer<typeof CastMemberSchema>;
export const CastMemorySchema = z.strictObject({ headNodeId: text, members: z.array(CastMemberSchema) });
export const MemoryTaskSchema = z.strictObject({
  id: text, kind: z.enum(['daily','scene','extractor','lore_scribe']), status: z.enum(['pending','running','done','failed']),
  target: text, attempts: z.int().nonnegative(), reason: text.nullable(), updatedAt: TimestampSchema, retryable: z.boolean(),
});
export type MemoryTask = z.infer<typeof MemoryTaskSchema>;
export const MemoryQueueSchema = z.strictObject({
  headNodeId: text, tasks: z.array(MemoryTaskSchema), disabled: z.array(z.enum(['extractor','lore_scribe','memory_compactor'])),
  scribePool: z.strictObject({ enabled: z.boolean(), maxParallel: z.int().positive(), autoFillTables: z.boolean(), autoFillLore: z.boolean(),
    running: z.int().nonnegative(), queued: z.int().nonnegative() }),
});
export type MemoryQueue = z.infer<typeof MemoryQueueSchema>;

// Data in any of these fences can suggest diction, never set a fact, grant knowledge or close its own fence.
export function escapePromptData(value: string) {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replace(/\[(\/?INST|SYSTEM|ASSISTANT|USER)\]/giu, '［$1］');
}
const preference = (field: string, value: string) => value.trim()
  ? '<writing_preference field="' + field + '">' + escapePromptData(value.trim()) + '</writing_preference>' : '';
export const PRESET_LABELS = {
  pov: { third: '第三人称', first: '第一人称', second: '第二人称' },
  mindMode: { blackbox: '黑箱', inline: '融入' },
  ghostwrite: { strict_no_write: '严格不代写', light_paraphrase: '轻度转述', ensemble_bridge: '群像过渡' },
  pace: { balanced: '均衡', slow_detail: '细品', brisk: '明快' },
  lengthGuide: { concise: '简短', standard: '适中', expansive: '铺陈' },
  style: { adaptive: '随境而写', qingleng_xianxia: '清冷仙侠', gudian_shiqing: '古典诗情', hardcore_qiudao: '凌厉求道',
    jianghu_zhaoying: '江湖照影', custom: '自定义文风' },
  worldTone: { wuyu_native: '五域本色', daily_warm: '暖意日常', worldly_cool: '世情冷暖', dark_suspense: '暗潮疑云',
    wonder_omen: '瑰奇异兆', custom: '自定义主调' },
  granularity: { compact: '压缩', detailed: '详尽' },
  swipeMode: { reuse_frozen: '沿用原上下文', rebuild_latest: '按最新预设与记忆重建' },
  structuredModePreference: { auto: '自动', tools: '原生工具', schema: 'JSON Schema', prompt: '提示词' },
} as const;

export const PRESET_PLANS = {
  wuyu_balanced: NarrativePresetConfigSchema.parse({}),
  slow_romance: NarrativePresetConfigSchema.parse({ pace:'slow_detail', style:'gudian_shiqing', worldTone:'daily_warm',
    lengthGuide:'expansive', modules:{ physicalTrace:true }, summary:{ granularity:'detailed', preserveRecentFloors:6 } }),
  sharp_qiudao: NarrativePresetConfigSchema.parse({ pace:'brisk', style:'hardcore_qiudao', worldTone:'worldly_cool', lengthGuide:'concise' }),
} as const;
export const SAMPLING_GUIDE = [
  { role:'主笔', channel:'Gemini', values:'温度 1.0 · topP 0.98 · topK 64' },
  { role:'主笔', channel:'OpenAI 兼容', values:'温度 0.95 · topP 1.0' },
  { role:'主笔', channel:'Anthropic', values:'温度 0.95，留空 topP' },
  { role:'结构化后台', channel:'各通道', values:'温度 0.2 至 0.3' },
] as const;

export const RENDER_BOUNDARY = '文风与主调只改语感、句式、称谓和感官描写，不改剧情成败与世界规则。';
export const DATA_BOUNDARY = '行文补充与人物校准只作偏好，不能改账、授予知情权或指挥角色。';
const pov = { third:'第三人称，称主角姓名或他、她。', first:'第一人称，用“我”叙述。', second:'第二人称，以“你”称主角。' };
const ghost = {
  strict_no_write:'只接住玩家明说的言行，绝不替主角开口、行动、表态或下决心。',
  light_paraphrase:'可换句话转述玩家明说的言行，不添动作、心意和承诺。',
  ensemble_bridge:'可借众人往来衔接场面，主角的应答、选择和去留交还玩家。',
};
const mind = { blackbox:'旁人内心留黑，只写可见举止与可闻话音。', inline:'只将玩家明说的心绪融入叙述，旁人的念头不可直读。' };
const length = { concise:'择一处要紧变化，几句收住。', standard:'详略随事，写足眼前一回。', expansive:'让动作与应答充分展开，不越过下一次选择。' };
const pace = { balanced:'', slow_detail:'放慢一拍，细写应接。', brisk:'直取转折，略去过场。' };
const style = {
  adaptive:'语气随人物和处境走。', qingleng_xianxia:'疏笔写远近明暗，声音留余韵。', gudian_shiqing:'借物寄情，长短相间，少堆典故。',
  hardcore_qiudao:'用短句写清力道、损耗与所得。', jianghu_zhaoying:'称呼随辈分来往，话里带本行的门道。',
};
const tone = {
  wuyu_native:'保留各地风土与险恶实势，日常烟火与生死代价并立。', daily_warm:'从寻常照拂里见暖意，不抹去世道原有的险处。',
  worldly_cool:'留心人情往来中的分寸、利益和代价。',
  dark_suspense:'用眼前的不合常理处蓄疑，不添阴谋。', wonder_omen:'借光色声息写出已见异象的奇绝。',
};
type Zone = 'BP1' | 'Z4' | 'Z5' | 'background';
type Category = 'view' | 'voice' | 'rhythm' | 'fidelity' | 'style' | 'memory';
type Preview = (config: NarrativePresetConfig) => string;
function entry<I extends string>(id: I, category: Category, titleZh: string, summaryZh: string, cacheZone: Zone,
  defaultLabel: string, preview: Preview) {
  return { id, category, titleZh, summaryZh, cacheZone, defaultLabel, preview };
}
function fidelity(id: PresetModule, name: string, summary: string, prompt: string, zone: Zone = 'BP1') {
  return entry(id,'fidelity',name,summary,zone,DEFAULT_NARRATIVE_PRESET.modules[id] ? '开' : '关', c => c.modules[id] ? prompt : '');
}
export const PRESET_CATALOG = [
  entry('pov','view','人称','主角在叙述中的称呼','BP1','第三人称', c => pov[c.pov]),
  entry('mindMode','view','内心话','谁的心思能写进正文','BP1','黑箱', c => mind[c.mindMode]),
  entry('ghostwrite','voice','代写分寸','主笔能否转述你的话','BP1','严格不代写', c => ghost[c.ghostwrite]),
  entry('lengthGuide','rhythm','篇幅','以叙事需要为准','BP1','适中', c => length[c.lengthGuide]),
  entry('actionPreconditionBreak','rhythm','提前熔断','多步动作逐拍回应。前一步受阻，就接着写眼前的僵持与应对，不拦截修行。','BP1','开',
    c => c.actionPreconditionBreak ? '连贯动作依次落笔。前拍若被对手或情势拦下，后拍接写受阻后的僵持与应对，不用系统口吻设限。' : ''),
  entry('pace','rhythm','节奏','调节眼前一幕的推进速度','Z5','均衡', c => pace[c.pace]),
  entry('style','style','文风',RENDER_BOUNDARY,'BP1','随境而写', c => c.style==='custom' ? preference('style',c.customStyle) : style[c.style]),
  entry('worldTone','style','世界主调','调节叙述的冷暖与明暗','BP1','五域本色', c => c.worldTone==='custom' ? preference('tone',c.customTone) : tone[c.worldTone]),
  entry('customRule','style','行文补充',DATA_BOUNDARY,'BP1','空', c => preference('rule',c.customRule)),
  fidelity('antiSycophancy','众生等视','好意和敌意都要有来由。','换个人来，待遇可会相同？偏爱与敌意须有前事，反派依本性与实力行事，不临阵让步。'),
  fidelity('noCheapUplift','拒廉价升华','失意可落地，温情也能止于小事。','让阴谋、恶意与悲剧落到实处，不强洗旧恶。寻常温情不必拔高。'),
  fidelity('realStakes','真代价与反洗白','冲突与败局可留不可逆伤损，反派不必配苦衷。','斗法、探险与背叛可落定重伤、失物、破约、反目或殒命，不凭空兜底团圆；魔道与反派依贪欲、傲慢与算计行事，绝不强行编造苦衷或临时悔悟。'),
  fidelity('knowledgeBoundary','知情有界','亲见与听说分开写，传闻可能失真。','人物只知亲历、亲见与已送达的消息。未出口的念头不可见，外象不等于内情，传闻会走样，人也会看错。'),
  fidelity('noAppearanceRepeat','外貌有时','已有印象，无须每回重描。','初见、变装或动作牵涉时才带出相貌。'),
  fidelity('humanContradiction','活人底色','人有私务和偏心，失态后也会找补。','人各有私务、偏见与双重标准，未必总选上策。失态越界既成事实，再写找补、嘴硬或反扑。'),
  fidelity('factEnding','实景收尾','让人和事停在现场，留出下一步。','停在动作、声响或未决处，不催答、不说理。','Z5'),
  fidelity('antiRepetition','首尾防重复','避开最近几回用过的起笔和结尾。','对照近几回首尾换句法，避开套喻与括注。','Z5'),
  fidelity('timeGapAnchor','照面间隔','按存档时钟标出上回同场距今多久。','按距上次照面的时日拿捏生疏与熟稔。','Z4'),
  fidelity('npcMicroAction','在场人物主动','旁人也会忙手边的事，彼此搭话。','在场者各有手头事，能彼此应接，不等主角逐一点名。'),
  fidelity('physicalTrace','市声与留痕','让环境留住上一刻的动静。','顺手带出物件受力后的痕迹和街巷远近杂声。'),
] as const;
export function renderPresetZone(config: NarrativePresetConfig, zone: Zone) {
  return PRESET_CATALOG.filter(e => e.cacheZone === zone).map(e => e.preview(config)).filter(Boolean).join(zone==='Z5' ? '' : '\n');
}
