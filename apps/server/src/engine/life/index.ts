import { DeltaOpSchema, LoreIdSchema, MoodStateSchema } from '@wuyu/shared';
import type { ContextConfig, DeltaOp, Uncertainty } from '@wuyu/shared';
import { z } from 'zod';
import { backgroundPart as part, backgroundWindow, loreRef } from '../../context/layout/index.ts';
import { COMPANION_PROMPTS } from '../../context/profiles/index.ts';
import type { Cleaner } from '../../context/render/index.ts';
import type { LoreView } from '../../domain/lore/read/index.ts';
import { SelfSecretCapability } from '../../domain/lore/read/secret.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import type { ModelClient } from '../contracts/index.ts';
import { callTask } from '../tasks/index.ts';
import type { ActorEvidence, Task, TaskProduct } from '../tasks/index.ts';

export const LifeTickSchema = z.strictObject({
  log: z.string(), mood: z.union([MoodStateSchema, z.strictObject({ to: MoodStateSchema, why: z.string().min(1) })]).optional(),
  contact: z.union([z.boolean(), z.string()]).default(false), jadeSeed: z.string().optional(),
  proposals: z.array(DeltaOpSchema).max(31).default([]),
});
export async function tickLife(input: {
  world: ReadonlyDb; lore: LoreView; cleaner: Cleaner; evidence: ActorEvidence; task: Task;
  model: ModelClient; context: ContextConfig; signal: AbortSignal; onViolation(note: Uncertainty): void;
}): Promise<TaskProduct> {
  const { world, lore, cleaner, evidence, task, context, model, signal } = input;
  const { actor, memory, location } = evidence;
  const { id, loreId } = actor;
  const card = loreId ? lore.get(loreId) : undefined;
  const inner = loreId && card?.source === 'master' && card.has_secret && LoreIdSchema.safeParse(loreId).success
    ? SelfSecretCapability(loreId).read(world, loreId)?.body : undefined;
  const identity = { kind: 'entity', id } as const;
  const scopeRef = location ? [{ kind: 'scope' as const, id: location }] : [];
  const owner = (value: string) => value === id || value === loreId;
  const cardRefs = loreId && card ? [loreRef(loreId, 'public', id), ...(inner ? [loreRef(loreId, 'secret', id)] : [])] : [];
  const messages = backgroundWindow('npc_life', id,
    COMPANION_PROMPTS.npc_life,
    { entity: new Set([id]), lore: new Set(loreId ? [loreId] : []), secret: new Set(loreId ? [loreId] : []),
      scope: new Set(location ? [location] : []), episodeOwners: new Set([id]) }, [
      part('actor_full_card', '【本人 ' + id + '】' + actor.name + '\n' + (loreId && card ? lore.publicBody(loreId) ?? '' : '')
        + (inner ? '\n本人里层：\n' + inner : ''), [identity, ...cardRefs], true),
      ...(memory.summaries ?? []).filter((row) => owner(row.owner) && row.supersededBy === null).map(({ id: summary, text }) =>
        part('actor_memory', text, [{ kind: 'episode', id: 'summary:' + summary, owner: id }], true)),
      part('actor_full_card', '此刻本人状态：' + JSON.stringify(actor.state), [identity]),
      ...(memory.episodes ?? []).filter((row) => owner(row.owner)).map(({ nodeId, text }, index) =>
        part('actor_memory', text, [{ kind: 'episode', id: (nodeId ?? 'episode') + ':' + index, owner: id }])),
      ...(evidence.plan ? [part('actor_previous_plan', '本人上次打算：' + evidence.plan, [identity])] : []),
      ...(evidence.report ? [part('actor_location_latest_reports', '所在地近况：' + evidence.report, scopeRef)] : []),
      ...evidence.news.map(({ text }) => part('actor_location_received_news', '所在地已到达新闻：' + text, scopeRef)),
      part('scene_lock', evidence.locked ? '本人仍在当前场景，内心变动将在离场后落账。' : '本人不在当前场景。', [identity]),
    ], cleaner, input.onViolation);
  const reply = await callTask(model, task, messages, { type: 'json', name: 'life_tick', schema: LifeTickSchema }, context, signal);
  const tick = LifeTickSchema.parse(reply.json);
  const ops: DeltaOp[] = [...tick.proposals];
  if (tick.mood && !ops.some((op) => op.op === 'mood.shift' && op.target === id)) {
    const mood = typeof tick.mood === 'string' ? { to: tick.mood, why: tick.log.trim() || '日常心境起伏' } : tick.mood;
    ops.push({ op: 'mood.shift', target: id, ...mood });
  }
  return { output: tick, ops, effects: { kind: 'life', log: tick.log,
    ...(tick.contact ? { contact: typeof tick.contact === 'string' ? tick.contact : '愿意传音' } : {}),
    ...(tick.jadeSeed ? { jadeSeed: tick.jadeSeed } : {}) } };
}
