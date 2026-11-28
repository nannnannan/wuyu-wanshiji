import { RecallSchema } from '@wuyu/shared';
import type { Recall } from '@wuyu/shared';
import { part, scopedJson } from './window.ts';
import type { FrontContext, LaneCall } from './window.ts';

export const emptyRecall = (): Recall => ({ callbacks: [], continuity: [] });

export async function probeMemory(ctx: FrontContext, lane: LaneCall): Promise<Recall> {
  const { snap } = ctx.prepared;
  const { memory, state: { scene } } = snap;
  const owners = new Set(['player', ...ctx.actors, ...ctx.actors.map((id) => snap.npcMeta?.[id]?.entityId ?? id)]);
  const publicOwners = new Set([...owners, 'world', 'global', scene.region, scene.locationId]);
  const liveSummaryIds = new Set(memory?.summaries?.map(({ id }) => id));
  const refs = new Set<string>();
  const evidence = (projection: string, ref: string, text: string, owner?: string) => {
    refs.add(ref);
    return part(projection, ref + '：' + text, owner === undefined ? [{ kind: 'memory', id: ref }] : [{ kind: 'episode', id: ref, owner }]);
  };
  const shared = 'player_and_present_actor_bonds_facts_episodes';
  const summaries = (memory?.summaries ?? []).filter(({ owner, supersededBy }) => publicOwners.has(owner)
    && (supersededBy === null || !liveSummaryIds.has(supersededBy)));
  const result = await scopedJson(ctx, lane, 'probe.memory', scene.locationId ?? scene.region,
    { memory: refs, episodeOwners: owners }, [
      part('input', '本轮检索线索：' + ctx.input),
      ...summaries.map(({ id, level, text }) => evidence('summaries_l1_l3', 'summary:' + id, 'L' + level + ' ' + text)),
      ...(memory?.bonds ?? []).filter(({ a, b }) => owners.has(a) && owners.has(b)).map(({ id, a, b, summary }) =>
        evidence(shared, 'bond:' + id, a + '／' + b + ' ' + summary)),
      ...(memory?.facts ?? []).flatMap(({ subject, predicate, object }, i) => owners.has(subject) || owners.has(object)
        ? [evidence(shared, 'fact:' + i, [subject, predicate, object].join('／'))] : []),
      ...(memory?.episodes ?? []).flatMap(({ owner, nodeId, text }, i) => owners.has(owner)
        ? [evidence(shared, 'episode:' + (nodeId ?? 'record') + ':' + i, text, owner)] : []),
      ...ctx.evidence.jade.map(({ ref, sender, text }) => evidence('relevant_jade_history', ref, sender + '：' + text)),
    ], 'recall', RecallSchema);
  return { ...result, callbacks: result.callbacks.filter(({ ref }) => refs.has(ref)) };
}
