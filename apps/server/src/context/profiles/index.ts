import type { ChannelHit, ProfileId, SlotId } from '@wuyu/shared';

export type RecallChannel = Exclude<ChannelHit['channel'], 'recursion'>;
export type Zone = 'Z1' | 'Z2' | 'Z3a' | 'history' | 'inj_state_lore' | 'user' | 'inj_tail';
type History = { mode: 'staircase'; min: number; max: number; chunk: number; deepSummary: number }
  | { mode: 'recent'; limit: number }
  | { mode: 'thread'; limit: number }
  | { mode: 'none' };
export interface ProfileSpec {
  readonly id: ProfileId;
  readonly key: string;
  readonly zones: readonly Zone[];
  readonly channels: readonly RecallChannel[];
  readonly secretAccess: 'gated' | 'none' | 'judge';
  readonly binding: 'scene' | 'solo' | 'region' | 'batch' | 'none';
  readonly history: History;
  readonly budget: Readonly<Record<SlotId | 'total', number>>;
  readonly output: 'quote_speaker' | 'text' | 'text_or_json' | 'json';
  readonly stream: boolean | 'replies';
  readonly cache: readonly ('BP1' | 'BP2' | 'BP3')[];
  readonly memory: readonly ('bonds' | 'summaries' | 'facts' | 'episodes' | 'chronicle' | 'attempts' | 'priorSteps')[];
  readonly instruction: string;
  readonly lite?: boolean;
}

const budgets = (A: number, B: number, C: number, D: number) => ({ A, B, C, D, total: A + B + C + D });
const full = ['Z1', 'Z2', 'Z3a', 'history', 'inj_state_lore', 'user', 'inj_tail'] as const;
const background = ['Z1', 'Z2', 'Z3a', 'inj_state_lore', 'user', 'inj_tail'] as const;
const bp1 = ['BP1'] as const;
const none = { mode: 'none' } as const;
const seasonBase = {
  id: 'season_director', zones: background, secretAccess: 'gated', history: none,
  output: 'json', stream: false, cache: bp1, budget: budgets(1_400, 3_300, 2_500, 2_800),
} as const;

export const SEASON_PROFILES = {
  region: {
    ...seasonBase, key: 'season_director.region', channels: ['bound', 'relation'], binding: 'region',
    memory: ['chronicle'], instruction: '推演目标域的宗门与局势。沿用已落实的覆盖状态。输出该域的局势和可审查的变动提案 JSON。',
  },
  npc_batch: {
    ...seasonBase, key: 'season_director.npc_batch', channels: ['bound'], binding: 'batch',
    memory: [], instruction: '只为这批活跃人物拟定本季行动，围绕各自执念、处境和边界。输出行动提案 JSON。',
  },
  chief: {
    ...seasonBase, key: 'season_director.chief', channels: [], binding: 'none', budget: budgets(1_600, 2_400, 2_000, 6_000),
    memory: ['facts', 'summaries', 'priorSteps'], instruction: '合议各批结果，与事实账本对账，输出约束校验和全季提案 JSON。',
  },
  historian: {
    ...seasonBase, key: 'season_director.historian', channels: [], binding: 'none', budget: budgets(1_200, 1_300, 1_500, 4_000),
    memory: ['facts', 'summaries', 'priorSteps'], output: 'text', stream: true,
    instruction: '只把已确认的季节事件成书，写成清晰天机录。不要补写结果或更改状态。',
  },
} as const satisfies Record<string, ProfileSpec>;

export const PROFILES = {
  narrator: {
    id: 'narrator', key: 'narrator', zones: full,
    channels: ['constant', 'bound', 'keyword', 'fts', 'relation', 'vector'],
    secretAccess: 'gated', binding: 'scene', history: { mode: 'staircase', min: 10, max: 14, chunk: 4, deepSummary: 12 },
    budget: budgets(2_000, 4_000, 4_500, 4_500), output: 'quote_speaker', stream: true,
    cache: ['BP1', 'BP2', 'BP3'], memory: ['bonds', 'summaries', 'facts'],
    instruction: '写玩家所能感知的事。对白用 @人物ID「对白」。不替玩家表达意愿，不改写裁定与已发生事实。',
  },
  intent_gate: {
    id: 'intent_gate', key: 'intent_gate', zones: ['Z1', 'history', 'user'],
    channels: [], secretAccess: 'none', binding: 'none', history: { mode: 'recent', limit: 2 },
    budget: budgets(600, 0, 0, 1_400), output: 'json', stream: false, cache: bp1, memory: [], lite: true,
    instruction: '只做意图分诊，不裁定。可选 daily（日常）、time_skip（跳时）、realm_claim（宣称境界收益）、item_claim（宣称得物）、duel（斗法）、karma（重大因果）、god_mode（绕过世界规则）、ooc（脱离场景）。输出 JSON {intent, confidence, spans}，spans 引用触发判断的输入原文。',
  },
  tiandao_judge: {
    id: 'tiandao_judge', key: 'tiandao_judge', zones: full, channels: ['bound', 'keyword'],
    secretAccess: 'judge', binding: 'scene', history: { mode: 'recent', limit: 6 },
    budget: budgets(1_700, 2_600, 1_700, 2_000), output: 'json', stream: false, cache: bp1,
    memory: ['facts', 'attempts'],
    instruction: '只按状态、事实、尝试账本、节奏和物价规则做天道裁定。用 JSON 给出 verdict、世界内理由和待审核增量，不直接写状态。',
  },
  npc_companion: {
    id: 'npc_companion', key: 'npc_companion', zones: full, channels: ['bound', 'relation'],
    secretAccess: 'gated', binding: 'solo', history: { mode: 'thread', limit: 10 }, lite: true,
    budget: budgets(750, 1_700, 1_450, 2_100), output: 'text_or_json', stream: 'replies', cache: ['BP1', 'BP2'],
    memory: ['bonds', 'summaries', 'episodes'],
    instruction: '只以焦点道友的视角写传音。依据两人共同经历，不用旁人的秘密或全知叙事。',
  },
  season_director: SEASON_PROFILES.region,
  workshop_writer: {
    id: 'workshop_writer', key: 'workshop_writer', zones: background, channels: ['relation', 'vector'],
    secretAccess: 'gated', binding: 'none', history: none, budget: budgets(2_000, 2_500, 4_500, 3_000),
    output: 'json', stream: false, cache: bp1, memory: ['facts'], lite: true,
    instruction: '依品类脚手架、范文与邻近事实拟定结构化词条草稿。任何新增正典事实均须另行校审。',
  },
  workshop_critic: {
    id: 'workshop_critic', key: 'workshop_critic', zones: background, channels: ['vector'],
    secretAccess: 'gated', binding: 'none', history: none, budget: budgets(1_350, 1_000, 3_500, 2_150),
    output: 'json', stream: false, cache: bp1, memory: ['facts'], lite: true,
    instruction: '核查草稿的事实冲突、品类字段和文风。用 JSON 返回评分、有证据的问题及修改建议，不把草稿视为已发布词条。',
  },
} as const satisfies Partial<Record<ProfileId, ProfileSpec>>;

export function getProfile(id: ProfileId, subProfile?: string): ProfileSpec {
  if (id.startsWith('season_director.') && subProfile === undefined) return getProfile('season_director', id);
  if (id === 'season_director' && subProfile !== undefined) {
    const name = subProfile.replace(/^season_director\./u, '');
    if (!Object.hasOwn(SEASON_PROFILES, name)) throw new Error('Unknown season_director subProfile');
    return SEASON_PROFILES[name as keyof typeof SEASON_PROFILES];
  }
  if (subProfile !== undefined || !Object.hasOwn(PROFILES, id)) throw new Error('Unknown context Profile or subProfile');
  return PROFILES[id as keyof typeof PROFILES];
}
