import { FullSecretCapability } from '../../domain/lore/read/secret.ts';
import type { SeasonStepContext } from '../contracts/index.ts';
import { factsFor, isPerson, jsonPart, macroProposal, scopeRef, scopedCards, unique } from './season-data.ts';
import type { SeasonRuntime } from './season-data.ts';

export function runTiandao(rt: SeasonRuntime, input: SeasonStepContext, stepId: string) {
  const scope = 'heaven';
  const canon = unique([
    ...rt.lore.scopeMembers(scope).map(({ lore_id }) => lore_id),
    ...rt.ports.world.all("SELECT id FROM lore_entries WHERE status = 'canon' AND category IN ('canon_cos', 'canon_era', 'canon_imm', 'law_cosmology', 'event_tianmo') ORDER BY id")
      .map(({ id }) => String(id)),
  ]).filter((id) => {
    const row = rt.lore.get(id);
    return row?.status === 'canon' && !isPerson(row.category);
  });
  const capability = FullSecretCapability();
  const inner = canon.flatMap((id) => {
    const secret = rt.lore.get(id)?.has_secret ? capability.read(rt.ports.world, id) : undefined;
    return secret ? [{ id, ...secret }] : [];
  });
  const last = (rt.snapshot.memory?.chronicle ?? []).filter(({ region, seasonIndex }) => region === 'global' && seasonIndex < input.fromSeason && seasonIndex >= input.fromSeason - 4);
  const flags = Object.fromEntries(Object.entries(rt.basis.state.flags).filter(([key]) => !/^(?:secret|life|scope|faction)\./u.test(key)));
  const parents = new Set([scope]);
  return macroProposal(rt, input, stepId, 'macro.tiandao', scope, scope,
    '【天道总管】推演三界总势、天象、域外寂潮与跨界机缘。如实记录修行与执念变化。' +
      '需禁止某条明确的资源改动时，用 freeze:<资源键> 写进发给相应域的 constraints，其余约束用自然语言。',
    { scope: parents, lore: new Set(canon), secret: new Set(inner.map(({ id }) => id)) }, [
      ...scopedCards(rt, 'relevant_canon_secrets', canon, inner),
      jsonPart('last_world_chronicle', last, [scopeRef(scope)]),
      jsonPart('last_heaven_report', rt.basis.reports.get(scope) ?? null, [scopeRef(scope)]),
      jsonPart('global_flags', flags, [scopeRef(scope)]),
      jsonPart('fortune_arcs', rt.basis.arcs.filter(({ status }) => status !== 'resolved'), [scopeRef(scope)]),
      jsonPart('outer_demon_events', canon.filter((id) => rt.lore.get(id)?.category === 'event_tianmo'), [scopeRef(scope)]),
      jsonPart('fact_ledger', factsFor(rt, [...canon, scope, 'world']), [scopeRef(scope)]),
    ], inner, rt.roster.areas, [], new Set(rt.roster.actors.map(({ id }) => id)));
}
