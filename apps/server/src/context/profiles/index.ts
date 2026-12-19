import { DEFAULT_MODEL_WINDOW_TOKENS, ROLE_SPECS } from '@wuyu/shared';
import type { AgentRole, ChannelHit, ProfileId, SlotId } from '@wuyu/shared';
import { FRONT_PROMPTS } from './front-prompts.ts';
import { COMPANION_PROMPTS, MEMORY_PROMPTS } from './memory-prompts.ts';
import { WORLD_PROMPTS } from './world-prompts.ts';

export { COMPANION_PROMPTS, MEMORY_PROMPTS, WORLD_PROMPTS };
export { fiveSections } from './memory-prompts.ts';
export const ROLE_PROMPTS = { ...FRONT_PROMPTS, ...MEMORY_PROMPTS, ...COMPANION_PROMPTS, ...WORLD_PROMPTS } as const satisfies Record<AgentRole, string>;

export type RecallChannel = Exclude<ChannelHit['channel'], 'recursion' | 'vec_bridge'>;
export type Zone = 'Z1' | 'Z2' | 'Z3a' | 'history' | 'inj_state_lore' | 'user' | 'inj_tail';
type History = { mode: 'staircase'; chunk: number }
  | { mode: 'recent'; limit: number }
  | { mode: 'thread' }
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

const share = DEFAULT_MODEL_WINDOW_TOKENS / 4;
const budget = { A: share, B: share, C: share, D: share, total: DEFAULT_MODEL_WINDOW_TOKENS };
const full = ['Z1', 'Z2', 'Z3a', 'history', 'inj_state_lore', 'user', 'inj_tail'] as const;
const background = ['Z1', 'Z2', 'Z3a', 'inj_state_lore', 'user', 'inj_tail'] as const;
const bp1 = ['BP1'] as const;
const none = { mode: 'none' } as const;
const seasonBase = {
  id: 'season_director', zones: background, secretAccess: 'gated', history: none,
  output: 'json', stream: false, cache: bp1, budget,
} as const;

export const FRONT_INSTRUCTIONS = {
  'probe.lore': ROLE_PROMPTS['probe.lore'], 'probe.undercurrent': ROLE_PROMPTS['probe.undercurrent'],
  'probe.memory': ROLE_PROMPTS['probe.memory'], 'steward.scene': ROLE_PROMPTS['steward.scene'],
  npc_intent: ROLE_PROMPTS.npc_intent,
} as const;
type FrontProfile = keyof typeof FRONT_INSTRUCTIONS;
const frontProfile = (id: FrontProfile, binding: ProfileSpec['binding'], secretAccess: ProfileSpec['secretAccess']): ProfileSpec => ({
  id, key: id, zones: ['Z1', 'Z2', 'history', 'user', 'inj_tail'], channels: [], secretAccess, binding,
  history: { mode: 'recent', limit: 6 }, budget, output: 'json', stream: false,
  cache: ROLE_SPECS[id].cachePlan, memory: [], instruction: FRONT_INSTRUCTIONS[id], lite: true,
});

export const SEASON_PROFILES = {
  region: {
    ...seasonBase, key: 'season_director.region', channels: ['bound', 'relation'], binding: 'region',
    memory: ['chronicle'], instruction: '推演目标域的宗门与局势。沿用已落实的覆盖状态。输出该域的局势和可审查的变动提案 JSON。',
  },
  npc_batch: {
    ...seasonBase, key: 'season_director.npc_batch', channels: ['bound'], binding: 'batch',
    memory: [], instruction: '只为这批活跃人物拟定本年行动，围绕各自执念、处境和边界。输出行动提案 JSON。',
  },
  chief: {
    ...seasonBase, key: 'season_director.chief', channels: [], binding: 'none', budget,
    memory: ['facts', 'summaries', 'priorSteps'], instruction: '合议各批结果，与事实账本对账，输出约束校验和全年提案 JSON。',
  },
  historian: {
    ...seasonBase, key: 'season_director.historian', channels: [], binding: 'none', budget,
    memory: ['facts', 'summaries', 'priorSteps'], output: 'text', stream: true,
    instruction: '只把已确认的年度事件成书，写成清晰天机录。不要补写结果或更改状态。',
  },
} as const satisfies Record<string, ProfileSpec>;

export const PROFILES = {
  'probe.lore': frontProfile('probe.lore', 'none', 'gated'),
  'probe.undercurrent': frontProfile('probe.undercurrent', 'none', 'none'),
  'probe.memory': frontProfile('probe.memory', 'none', 'none'),
  'steward.scene': frontProfile('steward.scene', 'scene', 'gated'),
  npc_intent: frontProfile('npc_intent', 'solo', 'none'),
  narrator: {
    id: 'narrator', key: 'narrator', zones: full,
    channels: ['constant', 'bound', 'keyword', 'fts', 'relation', 'vector'],
    secretAccess: 'gated', binding: 'scene', history: { mode: 'staircase', chunk: 4 },
    budget, output: 'quote_speaker', stream: true,
    cache: ['BP1', 'BP2', 'BP3'], memory: ['bonds', 'summaries', 'facts'],
    instruction: ROLE_PROMPTS.narrator,
  },
  intent_gate: {
    id: 'intent_gate', key: 'intent_gate', zones: ['Z1', 'history', 'user'],
    channels: [], secretAccess: 'none', binding: 'none', history: { mode: 'recent', limit: 2 },
    budget, output: 'json', stream: false, cache: bp1, memory: [], lite: true,
    instruction: ROLE_PROMPTS.intent_gate,
  },
  tiandao_judge: {
    id: 'tiandao_judge', key: 'tiandao_judge', zones: full, channels: ['bound', 'keyword'],
    secretAccess: 'judge', binding: 'scene', history: { mode: 'recent', limit: 6 },
    budget, output: 'json', stream: false, cache: bp1,
    memory: ['facts', 'attempts'],
    instruction: ROLE_PROMPTS.tiandao_judge,
  },
  npc_companion: {
    id: 'npc_companion', key: 'npc_companion', zones: full, channels: ['bound', 'relation'],
    secretAccess: 'gated', binding: 'solo', history: { mode: 'thread' }, lite: true,
    budget, output: 'text_or_json', stream: 'replies', cache: ['BP1', 'BP2'],
    memory: ['bonds', 'summaries', 'episodes'],
    instruction: ROLE_PROMPTS.npc_companion,
  },
  season_director: SEASON_PROFILES.region,
  workshop_writer: {
    id: 'workshop_writer', key: 'workshop_writer', zones: background, channels: ['relation', 'vector'],
    secretAccess: 'gated', binding: 'none', history: none, budget,
    output: 'json', stream: false, cache: bp1, memory: ['facts'], lite: true,
    instruction: '依品类脚手架、范文与邻近事实拟定结构化词条草稿。任何新增正典事实均须另行校审。',
  },
  workshop_critic: {
    id: 'workshop_critic', key: 'workshop_critic', zones: background, channels: ['vector'],
    secretAccess: 'gated', binding: 'none', history: none, budget,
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
