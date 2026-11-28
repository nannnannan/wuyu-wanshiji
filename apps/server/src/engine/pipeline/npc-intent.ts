import { LoreIdSchema, NpcIntentSchema } from '@wuyu/shared';
import type { NpcIntent } from '@wuyu/shared';
import { loreRef } from '../../context/layout/index.ts';
import { SelfSecretCapability } from '../../domain/lore/read/secret.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import { RouterError } from '../../infra/router/index.ts';
import { floorText, part, scopedJson } from './window.ts';
import type { FrontContext, LaneCall } from './window.ts';

export function defaultIntent(ctx: FrontContext, npcId: string): NpcIntent {
  const { snap, deps: { lore } } = ctx.prepared;
  return { npcId, stance: lore.get(npcId)?.summary_compact ?? '依本人处境留在眼下。', desire: '照应刚才的话，不擅替玩家定夺。',
    beat: '留一个可以接话的空处。', emotion: snap.npcMeta?.[npcId]?.state?.mood ?? '', withhold: [] };
}

export async function npcIntent(ctx: FrontContext, lane: LaneCall, world: ReadonlyDb, npcId: string): Promise<NpcIntent> {
  const { snap, deps: { lore } } = ctx.prepared;
  const self = snap.npcMeta?.[npcId];
  const ownEntity = self?.entityId ?? npcId;
  const card = lore.get(npcId);
  const inner = card?.source === 'master' && card.has_secret && LoreIdSchema.safeParse(npcId).success
    ? SelfSecretCapability(npcId).read(world, npcId)?.body : undefined;
  const other = ['player', ...ctx.actors.filter((id) => id !== npcId)];
  const ownRefs = [{ kind: 'entity', id: npcId } as const, ...(card ? [loreRef(npcId)] : []), ...(inner ? [loreRef(npcId, 'secret', npcId)] : [])];
  const entities = new Set([npcId, ...other]);
  const allowedLore = new Set([npcId, ...other.filter((id) => lore.get(id)?.status === 'canon')]);
  const known = await scopedJson(ctx, lane, 'npc_intent', npcId, { lore: allowedLore, entity: entities,
    secret: new Set([npcId]), episodeOwners: new Set([npcId]) }, [
    part('actor_full_card', '【本人 ' + npcId + '】' + (card?.title ?? '') + '\n' + (card ? lore.publicBody(npcId) ?? '' : '')
      + (inner ? '\n自身里层：\n' + inner : ''), ownRefs, true),
    ...(snap.memory?.summaries ?? []).flatMap(({ owner, id, level, text, supersededBy }) => level > 1 && supersededBy === null
      && (owner === npcId || owner === ownEntity)
      ? [part('actor_episodes', '本人长期记忆：' + text, [{ kind: 'episode', owner: npcId, id: 'summary:' + id }], true)] : []),
    ...(self?.state ? [part('actor_full_card', '本人此刻状态：' + JSON.stringify(self.state), [{ kind: 'entity', id: npcId }])] : []),
    ...other.map((id) => {
      const alias = snap.npcMeta?.[id]?.entityId ?? id;
      const entry = id === 'player' ? undefined : lore.get(id);
      const stage = snap.state.relations.find(({ a, b }) => (a === ownEntity && b === alias) || (b === ownEntity && a === alias))?.stage ?? 'stranger';
      const title = id === 'player' ? snap.playerName ?? '玩家' : entry?.title ?? id;
      return part('related_public_namecards_and_stages', title + '／关系阶段 ' + stage + (entry?.summary_compact ? '／' + entry.summary_compact : ''),
        [{ kind: 'entity', id }, ...(entry ? [loreRef(id)] : [])]);
    }),
    ...(snap.memory?.episodes ?? []).flatMap(({ owner, nodeId, text }, i) => owner === npcId || owner === ownEntity
      ? [part('actor_episodes', '本人过往：' + text, [{ kind: 'episode', owner: npcId, id: (nodeId ?? 'episode') + ':' + i }])] : []),
    ...(ctx.evidence.actorPlans.has(npcId) ? [part('actor_previous_plan', '本人上次打算：' + ctx.evidence.actorPlans.get(npcId),
      [{ kind: 'entity', id: npcId }])] : []),
    part('recent_6_floors', '近六楼：\n' + floorText(ctx.recent)), part('input', '本轮输入：' + ctx.input),
  ], 'npc_intent', NpcIntentSchema);
  if (known.npcId !== npcId) throw new RouterError('parse');
  return known;
}
