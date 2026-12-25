import { WORLD_PROMPTS } from '../../context/profiles/index.ts';
import { RegionSecretCapability } from '../../domain/lore/read/secret.ts';
import type { SeasonStepContext } from '../contracts/index.ts';
import { annualStorySpines, compactPublicSpine, directivesFor, isPerson, jsonPart, leakFilter,
  macroProposal, namecard, reportParts, safePublicSpines, scopeRef, scopedCards, unique } from './season-data.ts';
import type { SeasonRuntime } from './season-data.ts';

export function runFaction(rt: SeasonRuntime, input: SeasonStepContext, stepId: string, scope: string) {
  const node = rt.scopes.get(scope)!;
  const id = node.lore_id!;
  const cap = RegionSecretCapability(node.region);
  const ids = unique([id, ...cap.secretScopeMembers(rt.ports.world, scope).map(({ lore_id }) => lore_id)]);
  const inner = ids.flatMap((loreId) => {
    const row = rt.lore.get(loreId);
    // Even a cross-region sect does not inherit another sect's private authorship from a reference.
    if (!row?.has_secret || isPerson(row.category) || (loreId !== id && (row.faction_id !== id
      || rt.scopes.has('faction:' + loreId) || rt.scopes.has('location:' + loreId)))) return [];
    const secret = cap.read(rt.ports.world, loreId);
    return secret ? [{ id: loreId, ...secret }] : [];
  });
  const members = rt.factionMembers.get(scope) ?? new Set<string>();
  const nonPlayerMembers = [...members].filter((id) => id !== 'player');
  const cards = [...members].map((id) => namecard(rt, id));
  const offices = Object.entries(rt.basis.state.flags).filter(([key]) => key.startsWith('faction.' + id + '.office.'));
  const relationships = rt.basis.state.relations.filter(({ a, b }) => members.has(a) && members.has(b))
    .map(({ a, b, stage }) => ({ a, b, stage }));
  const factionSpines = safePublicSpines(annualStorySpines(rt, scope, 2).spines, leakFilter(inner));
  const directives = directivesFor(input, scope);
  return macroProposal(rt, input, stepId, 'macro.faction', scope, id,
    WORLD_PROMPTS['macro.faction'],
    { scope: new Set([scope, node.parent!]), lore: new Set([id, ...inner.map(({ id }) => id),
      ...cards.flatMap(({ refs }) => refs.filter((ref) => ref.kind === 'lore').map(({ id }) => id))]),
    secret: new Set(inner.map(({ id }) => id)), entity: members }, [
      ...scopedCards(rt, 'faction_full_card', [id], inner, id),
      ...directives.map((item) => jsonPart('region_directive', item, [scopeRef(item.from), scopeRef(scope)])),
      ...reportParts(rt, scope, 'last_faction_report'),
      ...cards.map(({ value, refs }) => jsonPart('member_public_namecards_and_offices', value, refs)),
      jsonPart('member_public_namecards_and_offices', offices, [scopeRef(scope)]),
      jsonPart('faction_relationships', relationships, [scopeRef(scope)]),
      ...(factionSpines.length ? [jsonPart('confirmed_annual_events', { kind: 'faction_story_spines', spines: factionSpines.map(compactPublicSpine) }, [scopeRef(scope)])] : []),
    ], inner, nonPlayerMembers.map((id) => 'actor:' + id), [node.parent!], new Set(nonPlayerMembers));
}
