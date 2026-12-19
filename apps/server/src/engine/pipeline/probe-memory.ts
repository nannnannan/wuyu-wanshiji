import { RecallSchema, roleWindowSettings } from '@wuyu/shared';
import type { Recall } from '@wuyu/shared';
import { activePath } from '../../context/activate/index.ts';
import { chars, clampBudget } from '../../context/budget/index.ts';
import { planHistory } from '../../context/layout/index.ts';
import { PROFILES } from '../../context/profiles/index.ts';
import { commitmentReminder } from '../../domain/memory/index.ts';
import { part, scopedJson } from './window.ts';
import type { FrontContext, LaneCall } from './window.ts';

export const emptyRecall = (): Recall => ({ callbacks: [], continuity: [] });

function sources(ctx: FrontContext) {
  const { snap, deps, req } = ctx.prepared;
  const { memory, state: { scene } } = snap;
  const owners = new Set(['player', ...ctx.actors, ...ctx.actors.map((id) => snap.npcMeta?.[id]?.entityId ?? id)]);
  const publicOwners = new Set([...owners, 'world', 'global', scene.region, scene.locationId]);
  const liveSummaryIds = new Set(memory?.summaries?.map(({ id }) => id));
  const path = activePath(snap);
  const hidden = new Set(path.filter((node, index) => index > 0 && node.role === 'system_note' && !node.contentCanon).map(({ id }) => id));
  const visible = (node?: string | null) => !node || !hidden.has(node);
  // Probes run before the cast brief is frozen. Use the same history plan as the narrator,
  // then check actual sent nodes again when the final brief and model budget are known.
  const history = planHistory(PROFILES.narrator, path, [], snap.preset?.summary.preserveRecentFloors);
  const estimate = deps.modelBudget?.estimateInputTokens ?? chars;
  let remaining = Math.min(req.budgetChars ?? Infinity, deps.modelBudget ? clampBudget(deps.modelBudget.settings).effectiveWindow : Infinity)
    - estimate(deps.z1Core + ctx.input);
  const recent = new Set<string>();
  for (const turn of history.turns.toReversed()) {
    remaining -= turn.nodes.reduce((cost, node) => cost + estimate(node.contentCanon), 0);
    if (remaining < 0) break;
    for (const node of turn.nodes) recent.add(node.id);
  }
  const usable = (node?: string | null) => visible(node) && (!node || !recent.has(node));
  const summaries = (memory?.summaries ?? []).filter(({ owner, supersededBy, fromNode, toNode }) => publicOwners.has(owner)
    && visible(fromNode) && visible(toNode) && !(fromNode && toNode && recent.has(fromNode) && recent.has(toNode))
    && (supersededBy === null || !liveSummaryIds.has(supersededBy)));
  const facts = (memory?.facts ?? []).flatMap(({ id, subject, predicate, object, nodeId }, index) =>
    (publicOwners.has(subject) || publicOwners.has(object)) && usable(nodeId)
      ? [{ ref: 'fact:' + (id ?? index), text: [subject, predicate, object].join('／') }] : []);
  return { memory, scene, owners, usable, visible, summaries, facts };
}

export function fallbackRecall(ctx: FrontContext): Recall {
  const { summaries, facts } = sources(ctx);
  // Open commitments and the authoritative state are already included by the narrator.
  const scene = summaries.filter(({ level }) => level === 1).sort((a, b) => b.seasonIndex - a.seasonIndex || b.id - a.id)[0];
  return { callbacks: [...(scene ? [{ ref: 'summary:' + scene.id, text: scene.text }] : []), ...facts]
    .map(({ ref, text }) => ({ ref, text, why: '记忆探针未返回，沿用已确认材料' })), continuity: [] };
}

export async function probeMemory(ctx: FrontContext, lane: LaneCall): Promise<Recall> {
  const { memory, scene, owners, usable, visible, summaries, facts } = sources(ctx);
  const refs = new Set<string>();
  const parts = [part('input', '本轮检索线索：' + ctx.input)];
  const model = lane.router.budgetFor?.('probe.memory');
  const estimate = model?.estimateInputTokens ?? chars;
  const { effectiveWindow } = clampBudget(model?.settings ?? roleWindowSettings(ctx.config, 'probe.memory'));
  let budget = effectiveWindow - estimate('【职责】' + PROFILES['probe.memory'].instruction + parts[0]!.text);
  const evidence = (projection: string, ref: string, text: string, owner?: string) => {
    const line = ref + '：' + text;
    const tokens = estimate('\n' + line);
    if (tokens > budget) return;
    budget -= tokens;
    refs.add(ref);
    parts.push(part(projection, line, owner === undefined ? [{ kind: 'memory', id: ref }] : [{ kind: 'episode', id: ref, owner }]));
  };
  const shared = 'player_and_present_actor_bonds_facts_episodes';
  for (const pact of memory?.commitments ?? []) if (visible(pact.sourceNode)) evidence(shared, 'pact:' + pact.id, commitmentReminder(pact));
  for (const { id, title, summary, originNode } of memory?.hooks ?? []) if (usable(originNode)) evidence('open_arc_clues', 'hook:' + id, title + '／' + summary);
  for (const { id, level, text } of summaries) evidence('summaries_l1_l3', 'summary:' + id, 'L' + level + ' ' + text);
  for (const { id, a, b, summary } of (memory?.bonds ?? []).filter(({ a, b, sourceNode }) => owners.has(a) && owners.has(b) && usable(sourceNode)))
    evidence(shared, 'bond:' + id, a + '／' + b + ' ' + summary);
  for (const { ref, text } of facts) evidence(shared, ref, text);
  for (const [i, { id, owner, nodeId, text }] of (memory?.episodes ?? []).entries()) {
    if (owners.has(owner) && usable(nodeId)) evidence(shared, 'episode:' + (id ?? (nodeId ?? 'record') + ':' + i), text, owner);
  }
  for (const { ref, sender, text } of ctx.evidence.jade) evidence('relevant_jade_history', ref, sender + '：' + text);
  const result = await scopedJson(ctx, lane, 'probe.memory', scene.locationId ?? scene.region,
    { memory: refs, episodeOwners: owners }, parts, 'recall', RecallSchema);
  const callbacks = result.callbacks.filter(({ ref }) => refs.has(ref));
  for (const value of result.continuity) {
    const split = value.indexOf('：');
    const ref = value.slice(0,split).trim(), text = value.slice(split+1).trim();
    if (split > 0 && text && refs.has(ref)) callbacks.push({ ref, text, why:'前后照应' });
  }
  return { callbacks,continuity:[] };
}
