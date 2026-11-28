import { z } from 'zod';
import {
  LEGACY_REALM_STAGES, LEGACY_TREASURE_GRADES, REALM_MAJORS, REALM_PHASES, RealmPhaseSchema, TREASURE_GRADES,
  TreasureGradeSchema, normalizeLegacyRealmWithPhase, realmLabel,
} from '@wuyu/shared';
import type { RealmPhase, RealmStage, TreasureGrade } from '@wuyu/shared';

const maxShichenPerTurn = z.int().min(1).max(36);
const gate = z.string().min(1);
const PaceSchema = z.discriminatedUnion('schemaVersion', [
  z.object({
    schemaVersion: z.literal(1), maxShichenPerTurn,
    stages: z.array(z.strictObject({ stage: z.enum(LEGACY_REALM_STAGES), maxItemGrade: z.enum(LEGACY_TREASURE_GRADES), gate })),
  }),
  z.object({
    schemaVersion: z.literal(2), maxShichenPerTurn,
    stages: z.array(z.strictObject({ stage: z.enum(REALM_MAJORS), phase: RealmPhaseSchema, maxItemGrade: z.enum(TREASURE_GRADES), gate })),
  }),
]);

const realmCeilings = {
  lianqi: 'lingqi', zhuji: 'lingqi', jindan: 'fabao', yuanying: 'fabao',
  huashen: 'tongtian', lianxu: 'tongtian', heti: 'tongtian', dacheng: 'tongtian', dujie: 'tongtian',
  renxian: 'xianqi', dixian: 'xianqi', tianxian: 'xianqi', zhenxian: 'xianqi',
} as const satisfies Record<RealmStage, TreasureGrade>;
const gradeRank = (grade: TreasureGrade) => TREASURE_GRADES.indexOf(grade);
const paceKey = (stage: RealmStage, phase: RealmPhase) => stage + '/' + phase;

export interface Pace {
  maxShichenPerTurn: number;
  maxGrade: ReadonlyMap<string, TreasureGrade>;
  gates: ReadonlyMap<string, string>;
}

const effectiveKey = (stage: RealmStage, phase: RealmPhase = 'early') => paceKey(stage, stage === 'zhenxian' ? 'early' : phase);
export function itemGradeCeiling(pace: Pace, stage: RealmStage, phase?: RealmPhase): TreasureGrade | undefined {
  return pace.maxGrade.get(effectiveKey(stage, phase));
}

export function realmPaceGate(pace: Pace, stage: RealmStage, phase?: RealmPhase): string | undefined {
  return pace.gates.get(effectiveKey(stage, phase));
}

export function summarizePace(pace: Pace): string {
  const groups = new Map<TreasureGrade, string[]>();
  for (const major of REALM_MAJORS) {
    const caps = REALM_PHASES.map((phase) => itemGradeCeiling(pace, major, phase)!);
    const sameCeiling = caps.every((cap) => cap === caps[0]);
    for (const [index, cap] of (sameCeiling ? caps.slice(0, 1) : caps).entries()) {
      const names = groups.get(cap) ?? [];
      names.push(realmLabel(major, sameCeiling ? undefined : REALM_PHASES[index]));
      groups.set(cap, names);
    }
  }
  return '每轮上限 ' + pace.maxShichenPerTurn + ' 时辰。破境只进相邻小期，真仙无下一级。\n物品上限：'
    + [...groups].map(([grade, names]) => names.join('、') + ' ' + grade).join(' / ') + '。镇界古器不由境界解锁。';
}

export function readPace(input: unknown): Pace {
  const pace = PaceSchema.parse(input);
  const maxGrade = new Map<string, TreasureGrade>();
  const gates = new Map<string, string>();
  if (pace.schemaVersion === 2) {
    for (const rule of pace.stages) {
      const key = paceKey(rule.stage, rule.phase);
      if (maxGrade.has(key)) throw new Error('Incomplete or duplicate pace rules');
      if (gradeRank(rule.maxItemGrade) > gradeRank(realmCeilings[rule.stage])) {
        throw new Error('Item grade exceeds realm pace ceiling: ' + key);
      }
      maxGrade.set(key, rule.maxItemGrade);
      gates.set(key, rule.gate);
    }
    if (maxGrade.size !== REALM_MAJORS.length * REALM_PHASES.length) throw new Error('Incomplete or duplicate pace rules');
    // The table is rectangular, but a True Immortal has only one effective ceiling.
    if (REALM_PHASES.some((phase) => maxGrade.get(paceKey('zhenxian', phase)) !== maxGrade.get(paceKey('zhenxian', 'early')))) {
      throw new Error('True Immortal pace rules cannot differ by phase');
    }
  } else {
    // v1 cap data is still useful, but v1 gate prose can name obsolete edges (e.g. 元婴直接飞升).
    const seen = new Set(pace.stages.map(({ stage }) => stage));
    if (seen.size !== LEGACY_REALM_STAGES.length || seen.size !== pace.stages.length) {
      throw new Error('Incomplete or duplicate pace rules');
    }
    for (const stage of REALM_MAJORS) {
      for (const phase of REALM_PHASES) maxGrade.set(paceKey(stage, phase), realmCeilings[stage]);
    }
    for (const { stage, maxItemGrade } of pace.stages) {
      const step = normalizeLegacyRealmWithPhase(stage)!;
      const grade = TreasureGradeSchema.parse(maxItemGrade);
      // Use the stricter legacy ceiling when several layers collapse to the same phase.
      const phases = step.major === 'lianqi' ? [step.phase!] : REALM_PHASES;
      for (const phase of phases) {
        const key = paceKey(step.major, phase);
        if (gradeRank(grade) < gradeRank(maxGrade.get(key)!)) maxGrade.set(key, grade);
      }
    }
  }
  return { maxShichenPerTurn: pace.maxShichenPerTurn, maxGrade, gates };
}
