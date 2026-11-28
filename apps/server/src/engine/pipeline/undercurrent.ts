import { UndercurrentSchema } from '@wuyu/shared';
import type { Undercurrent } from '@wuyu/shared';
import { loreRef } from '../../context/layout/index.ts';
import { FullSecretCapability } from '../../domain/lore/read/secret.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import { part, scopedJson } from './window.ts';
import type { FrontContext, LaneCall } from './window.ts';

export type LeakTerm = { loreId: string; term: string };
type SecretRecord = { id: string; body: string; leakTerms: readonly string[]; linked: boolean; unlocked: boolean };
const full = FullSecretCapability();

export function readSceneSecrets(world: ReadonlyDb, ctx: FrontContext, candidates: readonly string[]): SecretRecord[] {
  const { snap, deps: { lore } } = ctx.prepared;
  const ids = new Set(candidates);
  const linked = new Set<string>();
  const anchors = [snap.state.scene.locationId, ...ctx.actors].filter((id): id is string => !!id);
  for (const id of anchors) {
    ids.add(id);
    for (const edge of full.relations(world, id, ['secret'])) { ids.add(edge.id); linked.add(edge.id); }
  }
  return [...ids].sort().flatMap((id): SecretRecord[] => {
    const entry = lore.get(id);
    if (!entry?.has_secret || entry.status !== 'canon' || entry.source !== 'master') return [];
    const row = full.read(world, id);
    return row ? [{ id, ...row, linked: linked.has(id), unlocked: lore.secretUnlocked(id, snap, 'narrator') }] : [];
  });
}

export const lockedTerms = (rows: readonly SecretRecord[]): LeakTerm[] => rows.flatMap(({ id, unlocked, leakTerms }) =>
  unlocked ? [] : leakTerms.map((term) => ({ loreId: id, term })));

// Replay only reads the vocabulary for the original turn's locked sources. It never calls a lane and never widens the set.
export const replayTerms = (world: ReadonlyDb, ids: readonly string[]): LeakTerm[] => ids.flatMap((id) =>
  (full.read(world, id)?.leakTerms ?? []).map((term) => ({ loreId: id, term })));

export const emptyUndercurrent = (): Undercurrent => ({ hint: null, sourceIds: [], unlockSuggest: [], arcClues: [] });

export async function probeUndercurrent(ctx: FrontContext, lane: LaneCall, records: readonly SecretRecord[]): Promise<Undercurrent> {
  const ids = new Set(records.map(({ id }) => id));
  const locked = new Set(records.filter(({ unlocked }) => !unlocked).map(({ id }) => id));
  const arcs = ctx.evidence.fortune ?? [];
  const arcIds = new Set(arcs.map(({ id }) => id));
  const result = await scopedJson(ctx, lane, 'probe.undercurrent', ctx.prepared.snap.state.scene.locationId ?? ctx.prepared.snap.state.scene.region,
    { lore: ids, secret: ids, memory: arcIds }, [
      ...records.map(({ id, body, linked }) => part(linked ? 'scene_secret_refs' : 'candidate_secrets',
        id + '\n' + body, [loreRef(id, 'secret')], true)),
      part('unlock_flags', '已解锁：' + records.filter(({ unlocked }) => unlocked).map(({ id }) => id).join('、'),
        records.filter(({ unlocked }) => unlocked).map(({ id }) => loreRef(id, 'secret'))),
      ...arcs.map(({ id, sourceRef, status, stage, clues }) => part('fortune_arcs',
        '机缘线（内部，仅提炼可感知线索）：' + JSON.stringify({ id, sourceRef, status, stage, clues }), [{ kind: 'memory', id }])),
      part('input', '本轮输入：' + ctx.input),
    ], 'undercurrent', UndercurrentSchema);
  return { hint: result.hint, sourceIds: [...new Set(result.sourceIds.filter((id) => ids.has(id)))],
    unlockSuggest: result.unlockSuggest.filter(({ loreId }) => locked.has(loreId)),
    arcClues: result.arcClues.filter(({ arcId }) => arcIds.has(arcId)) };
}
