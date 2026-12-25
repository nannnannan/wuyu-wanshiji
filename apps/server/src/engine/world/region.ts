import { WORLD_PROMPTS } from '../../context/profiles/index.ts';
import { RegionSecretCapability } from '../../domain/lore/read/secret.ts';
import type { SeasonStepContext } from '../contracts/index.ts';
import { annualStorySpines, areaOf, compactPublicSpine, directivesFor, isPerson, jsonPart, leakFilter,
  macroProposal, newsAt, reportParts, safePublicSpines, scopeRef, scopedCards, unique } from './season-data.ts';
import type { SeasonRuntime } from './season-data.ts';

export function runRegion(rt: SeasonRuntime, input: SeasonStepContext, stepId: string, id: string) {
  const own = rt.scopes.get(id)!;
  const receivers = rt.roster.scopes.filter(({ parent, level }) => parent === id && level === 2).map(({ id }) => id);
  const cap = RegionSecretCapability(own.region);
  const members = rt.lore.scopeMembers(id).map(({ lore_id }) => lore_id);
  const secretMembers = cap.secretScopeMembers(rt.ports.world, id).map(({ lore_id }) => lore_id);
  const staticHomes = new Map(rt.roster.scopes.filter(({ lore_id }) => lore_id).map(({ lore_id, id }) => [lore_id, id]));
  const allowed = unique([...(own.lore_id ? [own.lore_id] : []), ...members, ...secretMembers]).filter((loreId) => {
    const row = rt.lore.get(loreId);
    if (row?.status !== 'canon' || isPerson(row.category) || (row.region !== own.region && row.region !== 'global')) return false;
    const home = staticHomes.get(loreId)
      ?? (row.location_id ? 'location:' + row.location_id : undefined) ?? (row.faction_id ? 'faction:' + row.faction_id : undefined);
    if (home && rt.scopes.has(home) && areaOf(rt.scopes, home) !== id) return false;
    return true;
  });
  const inner = allowed.flatMap((id) => {
    const secret = rt.lore.get(id)?.has_secret ? cap.read(rt.ports.world, id) : undefined;
    return secret ? [{ id, ...secret }] : [];
  });
  const regionSpines = safePublicSpines(annualStorySpines(rt, id, 2).spines, leakFilter(inner));
  const directives = directivesFor(input, id);
  return macroProposal(rt, input, stepId, 'macro.region', id, id,
    WORLD_PROMPTS['macro.region'],
    { scope: new Set([id, 'heaven']), lore: new Set(allowed), secret: new Set(inner.map(({ id }) => id)) }, [
      ...scopedCards(rt, 'region_canon_and_history', allowed, inner),
      ...directives.map((item) => jsonPart('heaven_directive', item, [scopeRef('heaven'), scopeRef(id)])),
      ...reportParts(rt, id, 'last_region_report'),
      jsonPart('region_received_news', newsAt(rt, id), [scopeRef(id)]),
      jsonPart('region_overlays', allowed.flatMap((loreId) => rt.lore.overlays(loreId)), [scopeRef(id)]),
      ...(regionSpines.length ? [jsonPart('confirmed_annual_events', { kind: 'region_story_spines', spines: regionSpines.map(compactPublicSpine) }, [scopeRef(id)])] : []),
    ], inner, receivers, ['heaven'], new Set(rt.roster.actors.filter(({ area }) => area === id).map(({ id }) => id)));
}
