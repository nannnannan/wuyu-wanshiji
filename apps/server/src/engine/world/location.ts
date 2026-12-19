import { WORLD_PROMPTS } from '../../context/profiles/index.ts';
import { RegionSecretCapability } from '../../domain/lore/read/secret.ts';
import type { SeasonStepContext } from '../contracts/index.ts';
import { directivesFor, isPerson, jsonPart, macroProposal, namecard, newsAt, reportParts, scopeRef, scopedCards, unique } from './season-data.ts';
import type { SeasonRuntime } from './season-data.ts';

export function runLocation(rt: SeasonRuntime, input: SeasonStepContext, stepId: string, scope: string) {
  const node = rt.scopes.get(scope)!;
  const id = node.lore_id!;
  const cap = RegionSecretCapability(node.region);
  const ids = unique([id, ...cap.secretScopeMembers(rt.ports.world, scope).map(({ lore_id }) => lore_id)]);
  const inner = ids.flatMap((loreId) => {
    const row = rt.lore.get(loreId);
    if (!row?.has_secret || isPerson(row.category) || (loreId !== id && (row.location_id !== id || !!row.faction_id
      || rt.scopes.has('location:' + loreId) || rt.scopes.has('faction:' + loreId)))) return [];
    const secret = cap.read(rt.ports.world, loreId);
    return secret ? [{ id: loreId, ...secret }] : [];
  });
  const residents = (rt.residents.get(scope) ?? []).filter((id) => id !== 'player');
  const names = residents.map((id) => namecard(rt, id));
  const neighbors = unique(rt.lore.relations(id, ['public']).map(({ id }) => id))
    .flatMap((id) => rt.scopes.has('location:' + id) ? [{ id, name: rt.lore.get(id)?.title ?? id }] : []);
  const directives = directivesFor(input, scope);
  return macroProposal(rt, input, stepId, 'macro.location', scope, id,
    WORLD_PROMPTS['macro.location'] +
      '\n按域级指令与本年已确认事件推演。claims 只列本地待审改动，未决之事不入新闻。directives 只给列明的本地居民。',
    { scope: new Set([scope, node.parent!]), lore: new Set([id, ...inner.map(({ id }) => id), ...neighbors.map(({ id }) => id),
      ...names.flatMap(({ refs }) => refs.filter((ref) => ref.kind === 'lore').map(({ id }) => id))]),
    secret: new Set(inner.map(({ id }) => id)), entity: new Set(residents) }, [
      ...scopedCards(rt, 'location_full_card', [id], inner, id),
      jsonPart('neighbor_names', neighbors, [scopeRef(scope)], true),
      ...directives.map((item) => jsonPart('region_directive', item, [scopeRef(item.from), scopeRef(scope)])),
      ...reportParts(rt, scope, 'last_location_report', rt.basis.locationReports.get(scope)),
      ...names.map(({ value, refs }) => jsonPart('resident_public_namecards', value, refs)),
      jsonPart('location_received_news', newsAt(rt, scope), [scopeRef(scope)]),
    ], inner, residents.map((id) => 'actor:' + id), [node.parent!], new Set(residents));
}
