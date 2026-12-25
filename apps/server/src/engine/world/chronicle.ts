import { loreRef } from '../../context/layout/index.ts';
import { WORLD_PROMPTS } from '../../context/profiles/index.ts';
import { realmRank, visibleNews } from '../../domain/world/index.ts';
import type { SeasonProposal, SeasonStepContext } from '../contracts/index.ts';
import { annualPublic, annualStorySpines, areaOf, finalizedNews, jsonPart, roleCall, scopeRef, scopeRegion, unique } from './season-data.ts';
import type { SeasonRuntime } from './season-data.ts';

export const finalSeasonId = 'L4.finalize';
function chronicleInput(rt: SeasonRuntime, input: SeasonStepContext, scope: string) {
  const final = input.priorSteps[finalSeasonId]?.finalized;
  if (!final) throw new Error('missing_season_settlement');
  const player = rt.roster.player;
  const playerRegion = scopeRegion(player.area, rt.scopes);
  const isPersonal = scope === 'personal';
  const news = finalizedNews(input.fromSeason, final);
  const observed = new Map(visibleNews(news, {
    region: playerRegion, realmRank: realmRank(rt.snapshot.state.player.realm), ids: ['player', ...(player.location ? [player.location] : [])],
  }, input.fromSeason).map(({ newsId, text }) => [newsId, text]));
  const visible = news.filter(({ id, originScope, originRegion }) => observed.has(id) && (scope === 'world'
    || (isPersonal ? originRegion === playerRegion || originRegion === 'global' : areaOf(rt.scopes, originScope) === scope)));
  const events = final.events.filter((event) => {
    if (isPersonal) return event.subject === 'player' || event.scope === player.area;
    if (scope === 'world') return event.scope === 'heaven' || event.scope === player.area && event.subject !== 'player';
    return event.scope === scope && (scope === player.area || event.subject === 'player');
  });
  const spines = annualStorySpines(rt, scope, scope === 'world' ? 3 : 2, true);
  const text = unique([
    ...events.map(({ text }) => text),
    ...visible.map(({ id }) => observed.get(id)!),
    ...annualPublic(rt, scope),
    ...spines.formatLines,
  ]);
  const shownLore = unique(visible.flatMap(({ id, publicText }) => {
    const row = final.news.find((n) => n.id === id);
    return row?.loreId && observed.get(id) === publicText ? [row.loreId] : [];
  }));
  const ownLore = rt.scopes.get(isPersonal ? player.area : scope)?.lore_id;
  if (ownLore && (isPersonal || scope === player.area)) shownLore.push(ownLore);
  return { text, shownLore: unique(shownLore), playerRegion };
}
function archive(rt: SeasonRuntime, scope: string, text: string): SeasonProposal {
  const region = rt.scopes.get(scope);
  const name = region?.lore_id ? rt.lore.get(region.lore_id)?.title : undefined;
  const title = scope === 'world' ? '天下天机录' : scope === 'personal' ? '此身天机录' : (name ?? scope) + '天机录';
  return { chronicle: [{ scope, title, text: text.trim() || '本年暂无可记的公开异动。' }] };
}

export function fallbackChronicle(rt: SeasonRuntime, input: SeasonStepContext, scope: string): SeasonProposal {
  const { text } = chronicleInput(rt, input, scope);
  return archive(rt, scope, text.map((item) => '· ' + item).join('\n'));
}
export async function runChronicle(rt: SeasonRuntime, input: SeasonStepContext, stepId: string, scope: string): Promise<SeasonProposal> {
  const { text, shownLore, playerRegion } = chronicleInput(rt, input, scope);
  const unlocked = new Set<string>();
  const cards = shownLore.flatMap((id) => {
    const row = rt.lore.get(id);
    if (row?.status !== 'canon') return [];
    const inner = rt.lore.unlockedSecret(id, rt.snapshot, 'chronicle.historian');
    if (inner) unlocked.add(id);
    return [jsonPart('scope_final_events_public_projection', { id, name: row.title, body: rt.lore.publicBody(id),
      ...(inner ? { unlocked: inner } : {}) }, [loreRef(id), ...(inner ? [loreRef(id, 'unlocked')] : [])], true)];
  });
  const answer = await roleCall(rt, input, stepId, 'chronicle.historian', scope, scope,
    WORLD_PROMPTS['chronicle.historian'],
    { scope: new Set([scope]), lore: new Set(shownLore), unlocked }, [
      ...cards,
      jsonPart('scope_final_events_public_projection', text, [scopeRef(scope)]),
      jsonPart('player_visible_scope', { scope, playerRegion: scope === 'personal' ? playerRegion : undefined, season: input.fromSeason },
        [scopeRef(scope)]),
    ], { type: 'text' });
  const clean = rt.ports.cleaner.output(answer.text);
  return clean.blocked || !clean.text.trim()
    ? { ...fallbackChronicle(rt, input, scope), warning: { source: '天机录史官', reason: '回复未通过公开检查' } }
    : archive(rt, scope, clean.text);
}
