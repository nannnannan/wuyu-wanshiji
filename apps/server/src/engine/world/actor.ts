import { ActorPlanSchema, LoreIdSchema } from '@wuyu/shared';
import type { ActorPlan } from '@wuyu/shared';
import { loreRef } from '../../context/layout/index.ts';
import { COMPANION_PROMPTS, WORLD_PROMPTS } from '../../context/profiles/index.ts';
import { SelfSecretCapability } from '../../domain/lore/read/secret.ts';
import { stepRelationStage } from '../../domain/state/read/index.ts';
import type { StoredEntity } from '../../domain/state/read/index.ts';
import { realmRank, visibleNews } from '../../domain/world/index.ts';
import type { SeasonFinal, SeasonProposal, SeasonStepContext } from '../contracts/index.ts';
import { areaOf, directivesFor, entityRef, finalizedNews, jsonPart, leakFilter, namecard, ownNews, publicIds, roleCall, safeReport, scopeRef, scopeRegion, unique } from './season-data.ts';
import type { ActorRow, SeasonRuntime } from './season-data.ts';

function ownCard(rt: SeasonRuntime, actor: StoredEntity) {
  const id = actor.loreId;
  const card = id ? rt.lore.get(id) : undefined;
  const inner = id && card?.source === 'master' && card.has_secret && LoreIdSchema.safeParse(id).success
    ? SelfSecretCapability(id).read(rt.ports.world, id) : undefined;
  const guard = leakFilter(inner && id ? [{ id, ...inner }] : []);
  return { id, guard, inner, part: jsonPart('actor_full_card', { id: actor.id, name: actor.name,
    public: id && card?.status === 'canon' ? rt.lore.publicBody(id) : null, ...(inner ? { ownInner: inner.body } : {}) },
  [entityRef(actor.id), ...(id && card?.status === 'canon' ? [loreRef(id, 'public', actor.id)] : []),
    ...(id && inner ? [loreRef(id, 'secret', actor.id)] : [])], true) };
}
const owns = (actor: StoredEntity, id: string) => actor.id === id || actor.loreId === id;
const episode = (owner: string, id: string) => ({ kind: 'episode' as const, owner, id });
function related(rt: SeasonRuntime, actor: StoredEntity) {
  return unique([...(rt.publicRelations.get(actor.id) ?? []), ...(rt.publicRelations.get(actor.loreId ?? '') ?? [])])
    .flatMap(({ a, b, stage }) => {
      const other = owns(actor, a) ? b : a;
      if (owns(actor, other)) return [];
      const { value, refs } = namecard(rt, other);
      return [{ value: { ...value, stage }, refs }];
    });
}

export async function runActor(rt: SeasonRuntime, input: SeasonStepContext, stepId: string, row: ActorRow): Promise<SeasonProposal> {
  const actor = rt.resolveActor(row.id);
  if (!actor) throw new Error('season_actor_missing');
  const scope = 'actor:' + actor.id;
  const card = ownCard(rt, actor);
  const people = related(rt, actor);
  const directives = directivesFor(input, scope).filter(({ from }) => from === row.location || row.factions.includes(from));
  const allowedScopes = new Set([scope, ...(row.location ? [row.location] : []), ...row.factions]);
  const memories = rt.basis.actorMemory(actor.id, actor.loreId);
  const confirmed = unique([actor.id, actor.loreId ?? actor.id].flatMap(id => rt.basis.annual.byActor.get(id) ?? []));
  const parts = [
    card.part, jsonPart('actor_full_card', actor.state, [entityRef(actor.id)]),
    ...people.map(({ value, refs }) => jsonPart('related_public_namecards_and_stages', value, refs)),
    ...(confirmed.length ? [jsonPart('actor_memory', { confirmed }, [episode(actor.id, 'annual')])] : []),
    ...(memories?.episodes ?? []).filter(({ owner }) => owns(actor, owner)).map(({ nodeId, text }, i) =>
      jsonPart('actor_memory', text, [episode(actor.id, (nodeId ?? 'episode') + ':' + i)])),
    ...(memories?.summaries ?? []).filter(({ owner, supersededBy }) => owns(actor, owner) && supersededBy === null)
      .map(({ id, text }) => jsonPart('actor_memory', text, [episode(actor.id, 'summary:' + id)])),
    ...(rt.basis.reports.get(scope) ? [jsonPart('actor_previous_plan', rt.basis.reports.get(scope), [entityRef(actor.id)])] : []),
    ...directives.map((directive) => jsonPart('location_and_faction_directives', directive, [scopeRef(directive.from), scopeRef(scope)])),
    jsonPart('actor_location_received_news', ownNews(rt, actor, row), row.location ? [scopeRef(row.location)] : [scopeRef(scope)]),
  ];
  const lore = new Set(publicIds(rt, parts));
  const answer = await roleCall(rt, input, stepId, 'actor.npc', scope, actor.id,
    WORLD_PROMPTS['actor.npc'] + '\n只扮演 ' + actor.name + '。输出 ActorPlan，scope=' + scope + '，season=' + input.fromSeason + '。',
    { lore, secret: new Set(card.inner && card.id ? [card.id] : []), ...(card.id ? { actorLoreId: card.id } : {}),
      scope: allowedScopes, entity: new Set([actor.id, ...people.map(({ value }) => value.id)]), episodeOwners: new Set([actor.id]) },
    parts, { type: 'json', name: 'actor_plan', schema: ActorPlanSchema });
  const plan = ActorPlanSchema.parse(answer.json);
  const report: ActorPlan = safeReport(rt, input, { ...plan, intent: card.guard.text(plan.intent, '安稳度日') }, scope,
    card.guard, { lore, parents: [...allowedScopes, row.area].filter((id) => id !== scope), senders: new Set([actor.id]) });
  if (report.mood && report.mood !== actor.state.mood && !report.claims.some(({ op }) => op.op === 'mood.shift' && op.target === actor.id)) {
    let id = 'self-mood';
    while (report.claims.some((claim) => claim.id === id)) id += '-auto';
    report.claims.push({ id, op: { op: 'mood.shift', target: actor.id, to: report.mood, why: '本年心境' },
      confidence: 1, rationale: '本年心境', keys: ['ent:' + actor.id + ':mood'] });
  }
  return { report };
}

export async function runSeasonJade(rt: SeasonRuntime, input: SeasonStepContext, stepId: string, row: ActorRow,
  final: SeasonFinal): Promise<SeasonProposal> {
  const actor = rt.resolveActor(row.id);
  if (!actor || actor.state.alive === false || final.ops.some((op) => op.op === 'life.end' && op.target === row.id)) return {};
  const card = ownCard(rt, actor);
  const scope = 'actor:' + actor.id;
  const memory = rt.snapshot.memory;
  const bonds = memory?.bonds?.filter(({ a, b }) => (a === 'player' && owns(actor, b)) || (b === 'player' && owns(actor, a))) ?? [];
  const originalStage = related(rt, actor).find(({ value }) => value.id === 'player')?.value.stage;
  const stage = stepRelationStage(originalStage ?? 'stranger', final.ops.reduce((net, op) => op.op === 'relation.step'
    && ((op.a === 'player' && owns(actor, op.b)) || (op.b === 'player' && owns(actor, op.a))) ? net + op.dir : net, 0));
  const cutThrough = stage === 'daolv' || stage === 'qingxin';
  const moved = final.ops.find((op) => op.op === 'location.move' && op.target === actor.id);
  const after = moved?.op === 'location.move' && rt.scopes.has('location:' + moved.to)
    ? { ...row, location: 'location:' + moved.to, area: areaOf(rt.scopes, 'location:' + moved.to) } : row;
  const region = scopeRegion(after.area, rt.scopes);
  const playerRegion = scopeRegion(rt.roster.player.area, rt.scopes);
  const playerRank = realmRank(rt.snapshot.state.player.realm);
  const actorRank = realmRank(actor.state.realm);
  const current = finalizedNews(input.fromSeason, final);
  const playerKnown = new Map([
    ...rt.basis.news.at({ region: playerRegion, realmRank: playerRank, ids: ['player', ...(rt.roster.player.location ? [rt.roster.player.location] : [])] }),
    ...visibleNews(current, { region: playerRegion, realmRank: playerRank, ids: ['player'] }, input.fromSeason),
  ].map(({ newsId, text }) => [newsId, text]));
  const local = [...rt.basis.news.rows, ...current];
  const byId = new Map(local.map((n) => [n.id, n]));
  const arrived = [...ownNews(rt, actor, after),
    ...visibleNews(current, { region, realmRank: actorRank, ids: [actor.id] }, input.fromSeason)];
  const carries = arrived.filter(({ newsId, text }) => {
    const n = byId.get(newsId)!;
    return cutThrough && n.originRegion === region && (n.scope !== 'zhongtian' || playerRank >= n.minRealmRank)
      && text === n.publicText && text !== playerKnown.get(newsId);
  });
  const maySay = new Set(carries.map(({ newsId }) => newsId));
  const permitted = arrived.filter(({ newsId, text }) => maySay.has(newsId) || playerKnown.get(newsId) === text);
  const withheld = arrived.filter(({ newsId, text }) => !maySay.has(newsId) && playerKnown.get(newsId) !== text);
  const parts = [
    card.part,
    ...(originalStage !== undefined || stage !== 'stranger'
      ? [jsonPart('shared_experiences', '与玩家的当前关系阶段：' + stage, [entityRef(actor.id)])] : []),
    ...bonds.map(({ id, summary }) => jsonPart('shared_experiences', summary, [{ kind: 'memory', id: 'bond:' + id }])),
    jsonPart('actor_location_received_news', permitted, after.location ? [scopeRef(after.location)] : [scopeRef(scope)]),
  ];
  const answer = await roleCall(rt, input, stepId, 'npc_companion', scope, actor.id,
    COMPANION_PROMPTS.npc_companion +
      '\n【岁末传音】以本人身份给玩家一封自然短笺。只写双方共同经历和允许捎带的本地新闻。若捎带消息，完整照录获准的那一句。绝不透露本人的硬密辛。只交正文。',
    { lore: new Set(publicIds(rt, parts)), secret: new Set(card.inner && card.id ? [card.id] : []),
      entity: new Set([actor.id]), episodeOwners: new Set([actor.id]), scope: new Set([scope, after.location ?? scope]),
      memory: new Set(bonds.map(({ id }) => 'bond:' + id)) }, parts, { type: 'text' });
  const clean = rt.ports.cleaner.output(answer.text);
  if (clean.blocked || !clean.text.trim() || card.guard.tainted(clean.text) || withheld.some(({ text }) => clean.text.includes(text))) {
    return { warning: { source: '岁末传音', reason: '回复未通过公开检查' } };
  }
  return { jade: [{ sender: row.id, threadId: scope, content: clean.text, kind: 'scheduled' }],
    carryNews: carries.filter(({ text }) => clean.text.includes(text)).map(({ newsId }) => newsId) };
}
