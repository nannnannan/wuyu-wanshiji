import { z } from 'zod';

export const REALM_MAJORS = [
  'lianqi', 'zhuji', 'jindan', 'yuanying', 'huashen', 'lianxu', 'heti', 'dacheng', 'dujie',
  'renxian', 'dixian', 'tianxian', 'zhenxian',
] as const;
// Keep the export name for consumers that iterate major realms.
export const REALM_STAGES = REALM_MAJORS;
export const REALM_PHASES = ['early', 'middle', 'late', 'peak'] as const;
const RealmMajorSchema = z.enum(REALM_MAJORS);
export const RealmStageSchema = z.preprocess(normalizeLegacyRealm, RealmMajorSchema);
export type RealmStage = z.infer<typeof RealmStageSchema>;
export type RealmMajor = RealmStage;
export const RealmPhaseSchema = z.enum(REALM_PHASES);
export type RealmPhase = z.infer<typeof RealmPhaseSchema>;
export type RealmStep = { major: RealmMajor; phase?: RealmPhase | undefined };

export const REALM_VISIBILITY_ORDINALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
export const RealmVisibilitySchema = z.literal(REALM_VISIBILITY_ORDINALS);
export type RealmVisibility = z.infer<typeof RealmVisibilitySchema>;

export const CRAFT_RANKS = ['chukui', 'qiaoshou', 'dajia', 'zongshi', 'shengshou', 'xianshi'] as const;
export const ART_GRADES = ['fanfa', 'lingfa', 'xuanfa', 'daofa', 'xianfa', 'taigu'] as const;
export const TREASURE_GRADES = ['fanqi', 'lingqi', 'fabao', 'tongtian', 'xianqi', 'zhenjie'] as const;
export const VEIN_GRADES = ['fanmai', 'lingmai', 'baomai', 'shengmai', 'zumai'] as const;
export const YAO_STAGES = ['kailing', 'tongmai', 'yaodan', 'huaxing', 'yaowang', 'yaozun', 'yaosheng', 'yaoxian'] as const;

const legacyLianqi = ['lianqi_1', 'lianqi_2', 'lianqi_3', 'lianqi_4', 'lianqi_5', 'lianqi_6',
  'lianqi_7', 'lianqi_8', 'lianqi_9'] as const;
const legacyLianqiPhases: readonly RealmPhase[] = [
  'early', 'early', 'early', 'middle', 'middle', 'middle', 'late', 'late', 'peak',
] as const;
export const LEGACY_REALM_STAGES = [...legacyLianqi, 'zhuji', 'jindan', 'yuanying', 'renxian', 'dixian', 'tianxian'] as const;
export const LEGACY_TREASURE_GRADES = ['faqi', 'lingqi', 'fabao', 'natal', 'xianqi'] as const;

function legacyLianqiPhase(stage: unknown): RealmPhase | undefined {
  return legacyLianqiPhases[legacyLianqi.findIndex((old) => old === stage)];
}

export function normalizeLegacyRealm(stage: unknown): unknown {
  return legacyLianqiPhase(stage) ? 'lianqi' : stage;
}

export function normalizeLegacyRealmWithPhase(stage: unknown): RealmStep | undefined {
  const legacyPhase = legacyLianqiPhase(stage);
  if (legacyPhase) return { major: 'lianqi', phase: legacyPhase };
  const parsed = RealmMajorSchema.safeParse(stage);
  if (!parsed.success) return undefined;
  return parsed.data === 'zhenxian' ? { major: parsed.data } : { major: parsed.data, phase: 'early' };
}

// Apply to known legacy visibility values only. The same integers are valid under both scales.
const legacyVisibility = [0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 9, 10, 11] as const;
export function normalizeLegacyVisibility(visibility: number): RealmVisibility {
  return legacyVisibility[RealmVisibilitySchema.parse(visibility)];
}

export function normalizeLegacyTreasureGrade(grade: unknown): unknown {
  if (grade === 'faqi') return 'fanqi';
  if (grade === 'natal') return 'fabao';
  return grade;
}

// Sibling-field normalization must see the original realm before the enum maps away the old layer.
export function normalizeRealmFields(input: unknown, realmKey: string, phaseKey: string, defaultPhase = false): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  const { [realmKey]: raw, [phaseKey]: phase, ...rest } = input as Record<string, unknown>;
  const step = normalizeLegacyRealmWithPhase(raw);
  if (!step) return input;
  if (step.major === 'zhenxian' && (phase === undefined || RealmPhaseSchema.safeParse(phase).success)) {
    return { ...rest, [realmKey]: step.major };
  }
  const inferred = defaultPhase || raw !== step.major ? step.phase : undefined;
  const resolved = phase === undefined ? inferred : phase;
  return { ...rest, [realmKey]: step.major, ...(resolved === undefined ? {} : { [phaseKey]: resolved }) };
}

// Source: WY-V12-LEX-008. Numeric lifespans are in years. The immortals use the canon's nonnumeric terms.
type Lifespan = number | readonly [minYears: number, maxYears: number] | '与天地同寿' | '跳出光阴永恒';
const details = {
  lianqi: ['炼气', [100, 120], '一问初心'],
  zhuji: ['筑基', [200, 240], '二问立骨'],
  jindan: ['金丹', [500, 600], '三问故人'],
  yuanying: ['元婴', [1000, 1200], '四问真我'],
  huashen: ['化神', 2000, '五问山河'],
  lianxu: ['炼虚', 3500, '六问不麻'],
  heti: ['合体', 5000, '七问道极'],
  dacheng: ['大乘', 8000, '八问传薪'],
  dujie: ['渡劫', 10000, '九问永恒'],
  renxian: ['人仙', '与天地同寿', '尘世因果劫'],
  dixian: ['地仙', '与天地同寿', '初重光阴麻木劫'],
  tianxian: ['天仙', '与天地同寿', '深重麻木劫'],
  zhenxian: ['真仙·超脱', '跳出光阴永恒', null],
} as const satisfies Record<RealmMajor, readonly [nameZh: string, lifespan: Lifespan, wenxin: string | null]>;

export function realmRank(stage: RealmStage): number {
  return REALM_MAJORS.indexOf(stage);
}

// Ladder helpers describe the conventional order for display and historical data.
export function nextRealmStage(stage: RealmStage): RealmStage | undefined {
  return REALM_MAJORS[realmRank(stage) + 1];
}

export function nextRealmStep(major: RealmMajor, phase: RealmPhase = 'early'): RealmStep | undefined {
  if (major === 'zhenxian') return undefined;
  const nextPhase = REALM_PHASES[REALM_PHASES.indexOf(phase) + 1];
  if (nextPhase) return { major, phase: nextPhase };
  const next = nextRealmStage(major)!;
  return next === 'zhenxian' ? { major: next } : { major: next, phase: 'early' };
}

export function realmVisibility(stage: RealmStage): RealmVisibility {
  return REALM_VISIBILITY_ORDINALS[realmRank(stage)]!;
}

const phaseNames = { early: '初期', middle: '中期', late: '后期', peak: '圆满' } as const;
export function realmLabel(major: RealmMajor, phase?: RealmPhase): string {
  return details[major][0] + (major !== 'zhenxian' && phase ? phaseNames[phase] : '');
}

export const REALM_LADDER = REALM_MAJORS.map((id, rank) => {
  const [nameZh, lifespan, wenxin] = details[id];
  return { id, rank, nameZh, visibility: realmVisibility(id), lifespan, wenxin,
    lethal: id === 'heti' || id === 'dacheng' || id === 'dujie' };
});
