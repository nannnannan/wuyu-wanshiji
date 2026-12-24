import { formatPlayerPositioning, LoreIdSchema, NpcIntentWireSchema, RegionSchema } from '@wuyu/shared';
import type { NpcIntent } from '@wuyu/shared';
import { loreRef } from '../../context/layout/index.ts';
import { FRONT_INSTRUCTIONS } from '../../context/profiles/index.ts';
import { SelfSecretCapability } from '../../domain/lore/read/secret.ts';
import { commitmentReminder } from '../../domain/memory/index.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import { RouterError } from '../../infra/router/index.ts';
import { floorText, part, scopedJson } from './window.ts';
import type { FrontContext, LaneCall } from './window.ts';

const folded = (value: string) => value.normalize('NFKC').trim().toLowerCase();
const titleKey = (value: string) => folded(value).replace(/[\p{P}\p{S}\s]/gu, '');
const undecorated = (value: string) => value.replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '');
const actorPrefixes = new Set(['actor', 'entity', 'npc', 'archetype', 'npc_core', 'npc_archetype', 'core_npc',
  'archetype_npc', 'dyn', 'dynamic', 'char', 'character']);
const regionCodes = new Set<string>(RegionSchema.options);
const segments = (value: string) => value.split(/[.:/]+/u);
const slug = (value: string) => value.replace(/[-_]/gu, '');

export function normalizeIntentActorId(rawId: string | null | undefined, targetNpcId: string, ctx: FrontContext): string {
  if (rawId === undefined || rawId === null || !rawId.trim()) return targetNpcId;
  const { snap, deps: { lore } } = ctx.prepared;
  const tokens = folded(rawId).split(/[\p{Ps}\p{Pe}]/u)
    .map((part) => undecorated(undecorated(part).replace(/^(?:本人|角色|人物)\s*[:：]?\s*/u, ''))).filter(Boolean);
  const others = ctx.actors.filter((id) => id !== targetNpcId);
  const mismatch = () => new RouterError('parse');
  if (!tokens.length) throw mismatch();
  const playerNames = ['player', '玩家', snap.playerName ?? '玩家'].map(titleKey);
  for (const token of tokens) {
    const bare = token.replace(/^(?:actor|entity|character|char|role)[:：/]\s*/u, '');
    if (playerNames.includes(titleKey(bare))) throw mismatch();
    const prefix = segments(token);
    const tail = slug(prefix.pop()!);
    const title = titleKey(token);
    const matches = (id: string) => {
      const meta = snap.npcMeta?.[id], entry = lore.get(id);
      if (bare === folded(id) || (meta?.entityId !== undefined && bare === folded(meta.entityId))) return true;
      const canonical = segments(folded(id));
      const canonicalTail = slug(canonical.pop()!);
      const region = entry?.region ?? meta?.state?.region ?? canonical.find((segment) => regionCodes.has(segment));
      if (tail.length >= 2 && tail === canonicalTail && prefix.every((segment) => regionCodes.has(segment)
        ? region === undefined || segment === region : actorPrefixes.has(segment))) return true;
      return !!title && ([entry?.title, meta?.title].some((name) => name !== undefined && titleKey(name) === title)
        || lore.keys(id).some(({ key, kind }) => kind !== 'regex' && titleKey(key) === title));
    };
    if (others.some(matches) || !matches(targetNpcId)) throw mismatch();
  }
  return targetNpcId;
}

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
    ...(self?.state ? [part('actor_full_card', '本人此刻状态：' + JSON.stringify(self.state)
      + (self.state.villainStance ? '\n本人反派立场：' + ({ latent: '潜伏', hostile: '敌对', withdrawn: '退隐' } as const)[self.state.villainStance] : ''),
      [{ kind: 'entity', id: npcId }])] : []),
    ...(snap.memory?.commitments ?? []).filter(({ counterparty }) => counterparty === ownEntity || counterparty === npcId).map((pact) =>
      part('actor_full_card', '本人和玩家的' + commitmentReminder(pact), [{ kind: 'entity', id: npcId }])),
    ...other.map((id) => {
      const alias = snap.npcMeta?.[id]?.entityId ?? id;
      const entry = id === 'player' ? undefined : lore.get(id);
      const stage = snap.state.relations.find(({ a, b }) => (a === ownEntity && b === alias) || (b === ownEntity && a === alias))?.stage ?? 'stranger';
      const title = id === 'player' ? snap.playerName ?? '玩家' : entry?.title ?? id;
      const positioning = id === 'player' ? formatPlayerPositioning(snap.state.player) : '';
      const stance = id === 'player' && snap.state.player.villainStance
        ? '／反派立场 ' + ({ latent: '潜伏', hostile: '敌对', withdrawn: '退隐' } as const)[snap.state.player.villainStance] : '';
      return part('related_public_namecards_and_stages', title + '／关系阶段 ' + stage + positioning + stance + (entry?.summary_compact ? '／' + entry.summary_compact : ''),
        [{ kind: 'entity', id }, ...(entry ? [loreRef(id)] : [])]);
    }),
    ...(snap.memory?.episodes ?? []).flatMap(({ owner, nodeId, text }, i) => owner === npcId || owner === ownEntity
      ? [part('actor_episodes', '本人过往：' + text, [{ kind: 'episode', owner: npcId, id: (nodeId ?? 'episode') + ':' + i }])] : []),
    ...(ctx.evidence.actorPlans.has(npcId) ? [part('actor_previous_plan', '本人上次打算：' + ctx.evidence.actorPlans.get(npcId),
      [{ kind: 'entity', id: npcId }])] : []),
    part('recent_6_floors', '近六楼：\n' + floorText(ctx.recent)), part('input', '本轮输入：' + ctx.input),
  ], 'npc_intent', NpcIntentWireSchema, FRONT_INSTRUCTIONS.npc_intent);
  try { return { ...known, npcId: normalizeIntentActorId(known.npcId, npcId, ctx) }; }
  catch (error) {
    lane.onViolation({ code: 'npc_intent_actor_mismatch', detail: '人物意图回填了不属于该窗口的角色编号，只采用本人的兜底意图。', refs: [npcId] });
    throw error;
  }
}
