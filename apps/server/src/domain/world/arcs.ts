import { ArcStatusSchema, PublicFortuneArcSchema } from '@wuyu/shared';
import type { ArcVisibility } from '@wuyu/shared';
import { z } from 'zod';
import type { DbReader } from '../../infra/db/read/index.ts';

const clues = z.array(z.string().trim().min(1));
export const FortuneArcDraftSchema = z.strictObject({ id: z.string().min(1), sourceRef: z.string().min(1), clues });
const arcSchema = FortuneArcDraftSchema.extend({
  stage: z.int().nonnegative(), status: ArcStatusSchema, ignoredCount: z.int().nonnegative(), createdSeason: z.int().nonnegative(),
});
export type FortuneArc = z.infer<typeof arcSchema>;
export type ArcEvent = 'show' | 'ignore' | 'respond' | 'wake' | 'resolve';

/** An arc changes only when interacted with. No clock or elapsed-season input. */
export function advanceArc(arc: FortuneArc, event: ArcEvent): FortuneArc {
  const { status } = arc;
  if (status === 'resolved') return arc;
  if (event === 'show' && status === 'latent') return { ...arc, status: 'noticed' };
  if (event === 'ignore' && (status === 'noticed' || status === 'active')) {
    const ignoredCount = arc.ignoredCount + 1;
    return { ...arc, ignoredCount, status: ignoredCount >= 3 ? 'dormant' : status };
  }
  if (event === 'wake' && status === 'dormant') return { ...arc, status: 'noticed', ignoredCount: 0 };
  if (event === 'respond' && status === 'noticed') return { ...arc, status: 'active', stage: arc.stage + 1 };
  if (event === 'resolve' && status === 'active') return { ...arc, status: 'resolved', stage: arc.stage + 1 };
  return arc;
}

export function publicArcs(arcs: readonly FortuneArc[], visibility: ArcVisibility) {
  return arcs.filter(({ status }) => visibility === 'transparent' || status !== 'latent').map(({ id, clues, status, stage }) =>
    PublicFortuneArcSchema.parse({ id, clues, ...(visibility === 'transparent' ? { status, stage } : {}) }));
}

export function readArcs(db: DbReader, season: number) {
  return db.all(`SELECT id, source_ref AS sourceRef, stage, status, ignored_count AS ignoredCount, clues_json,
    created_season AS createdSeason FROM fortune_arcs WHERE created_season <= ? ORDER BY created_season, id`, season)
    .map(({ clues_json, ...row }) => arcSchema.parse({ ...row, clues: JSON.parse(String(clues_json)) }));
}
