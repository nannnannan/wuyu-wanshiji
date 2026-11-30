import { RecallSchema } from '@wuyu/shared';
import type { Recall } from '@wuyu/shared';
import { clipText } from '../../context/budget/index.ts';
import { commitmentReminder } from '../../domain/memory/index.ts';
import { part, scopedJson } from './window.ts';
import type { FrontContext, LaneCall } from './window.ts';

export const emptyRecall = (): Recall => ({ callbacks: [], continuity: [] });

export async function probeMemory(ctx: FrontContext, lane: LaneCall): Promise<Recall> {
  const { snap } = ctx.prepared;
  const { memory, state: { scene } } = snap;
  const owners = new Set(['player', ...ctx.actors, ...ctx.actors.map((id) => snap.npcMeta?.[id]?.entityId ?? id)]);
  const publicOwners = new Set([...owners, 'world', 'global', scene.region, scene.locationId]);
  const liveSummaryIds = new Set(memory?.summaries?.map(({ id }) => id));
  const recentNodeIds = new Set(ctx.recent.map(({ id }) => id));
  const refs = new Set<string>();
  const parts = [part('input', '本轮检索线索：' + clipText(ctx.input, 850))];
  // Work in a fixed window even when the configured model accepts hundreds of thousands of tokens.
  const estimate = lane.router.budgetFor?.('probe.memory')?.estimateInputTokens;
  const cost = (text: string) => Math.max(text.length, estimate?.(text) ?? 0) + 1;
  let budget = 5_300 - cost(parts[0]!.text);
  const evidence = (projection: string, ref: string, text: string, owner?: string) => {
    const line = ref + '：' + clipText(text, 290);
    const tokens = cost(line);
    if (tokens > budget) return;
    budget -= tokens;
    refs.add(ref);
    parts.push(part(projection, line, owner === undefined ? [{ kind: 'memory', id: ref }] : [{ kind: 'episode', id: ref, owner }]));
  };
  const shared = 'player_and_present_actor_bonds_facts_episodes';
  const summaries = (memory?.summaries ?? []).filter(({ owner, supersededBy, fromNode, toNode }) => publicOwners.has(owner)
    && !(fromNode !== null && toNode !== null && recentNodeIds.has(toNode))
    && (supersededBy === null || !liveSummaryIds.has(supersededBy)));
  for (const pact of memory?.commitments ?? []) evidence(shared, 'pact:' + pact.id, commitmentReminder(pact));
  for (const { id, title, summary } of memory?.hooks ?? []) evidence('open_arc_clues', 'hook:' + id, title + '／' + summary);
  for (const { id, level, text } of summaries.slice(0, 6)) evidence('summaries_l1_l3', 'summary:' + id, 'L' + level + ' ' + text);
  for (const { id, a, b, summary } of (memory?.bonds ?? []).filter(({ a, b }) => owners.has(a) && owners.has(b)).slice(-6))
    evidence(shared, 'bond:' + id, a + '／' + b + ' ' + summary);
  for (const [i, { id, subject, predicate, object }] of (memory?.facts ?? []).entries()) {
    if (publicOwners.has(subject) || publicOwners.has(object)) evidence(shared, 'fact:' + (id ?? i), [subject, predicate, object].join('／'));
  }
  for (const [i, { id, owner, nodeId, text }] of (memory?.episodes ?? []).entries()) {
    if (owners.has(owner)) evidence(shared, 'episode:' + (id ?? (nodeId ?? 'record') + ':' + i), text, owner);
  }
  for (const { ref, sender, text } of ctx.evidence.jade.slice(-6)) evidence('relevant_jade_history', ref, sender + '：' + text);
  const result = await scopedJson(ctx, lane, 'probe.memory', scene.locationId ?? scene.region,
    { memory: refs, episodeOwners: owners }, parts, 'recall', RecallSchema, undefined, 5_999);
  return { ...result, callbacks: result.callbacks.filter(({ ref }) => refs.has(ref)) };
}
