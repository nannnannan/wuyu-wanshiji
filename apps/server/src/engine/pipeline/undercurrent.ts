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

// Some old cards supply no individual watchwords. An exact copy of a locked body is never a safe hint or memory.
const protectedTerms = (id: string, record: Pick<SecretRecord,'body'|'leakTerms'> | undefined) =>
  record ? [...new Set([...record.leakTerms,record.body])].filter(term=>term.trim()).map(term=>({loreId:id,term})) : [];
export const lockedTerms = (rows: readonly SecretRecord[]): LeakTerm[] => rows.flatMap(row =>
  row.unlocked ? [] : protectedTerms(row.id,row));

// Replay only reads the vocabulary for the original turn's locked sources. It never calls a lane and never widens the set.
export const replayTerms = (world: ReadonlyDb, ids: readonly string[]): LeakTerm[] => ids.flatMap((id) => {
  const record = full.read(world, id);
  const terms = protectedTerms(id, record);
  // Some older entries prefix the entire private sentence with the public name.
  // Quoting the rest of the sentence still reveals it, even if the name was abbreviated.
  if (record && !record.leakTerms.length) {
    const title = world.get('SELECT title FROM lore_entries WHERE id=?', id)?.title;
    if (typeof title === 'string' && record.body.startsWith(title)) {
      const rest = record.body.slice(title.length).replace(/^[，：。\s]+/u, '').trim();
      if ([...rest].length >= 4) terms.push({ loreId: id, term: rest });
    }
  }
  return terms;
});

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
