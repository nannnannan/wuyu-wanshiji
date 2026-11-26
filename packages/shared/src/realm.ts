import { z } from 'zod';

export const REALM_STAGES = [
  'lianqi_1', 'lianqi_2', 'lianqi_3', 'lianqi_4', 'lianqi_5', 'lianqi_6',
  'lianqi_7', 'lianqi_8', 'lianqi_9', 'zhuji', 'jindan', 'yuanying',
  'renxian', 'dixian', 'tianxian',
] as const;
export const RealmStageSchema = z.enum(REALM_STAGES);
export type RealmStage = z.infer<typeof RealmStageSchema>;
export const REALM_VISIBILITY_ORDINALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
export const RealmVisibilitySchema = z.literal(REALM_VISIBILITY_ORDINALS);
export type RealmVisibility = z.infer<typeof RealmVisibilitySchema>;

const names = [
  '炼气一层', '炼气二层', '炼气三层', '炼气四层', '炼气五层', '炼气六层',
  '炼气七层', '炼气八层', '炼气九层', '筑基', '金丹', '元婴', '人仙', '地仙', '天仙',
] as const;

// Progression ranks all 15 steps. Persisted lore visibility is a separate 0..12 scale:
// 炼气 1–3 share 0, and each step thereafter gets its own visibility ordinal.
export function realmRank(stage: RealmStage): number {
  return REALM_STAGES.indexOf(stage);
}

export function nextRealmStage(stage: RealmStage): RealmStage | undefined {
  return REALM_STAGES[realmRank(stage) + 1];
}

export function realmVisibility(stage: RealmStage): RealmVisibility {
  return REALM_VISIBILITY_ORDINALS[Math.max(0, realmRank(stage) - 2)]!;
}

export const REALM_LADDER = REALM_STAGES.map((id, rank) => ({
  id, rank, nameZh: names[rank] ?? id, visibility: realmVisibility(id),
}));
