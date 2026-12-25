import { roleWindowSettings } from '@wuyu/shared';
import { chars, clampBudget } from '../../context/budget/index.ts';
import { loreRef } from '../../context/layout/index.ts';
import { WORLD_PROMPTS } from '../../context/profiles/index.ts';
import { FullSecretCapability } from '../../domain/lore/read/secret.ts';
import type { SeasonStepContext } from '../contracts/index.ts';
import { factsFor, isPerson, jsonPart, leakFilter, macroInstruction, macroProposal, annualStorySpines,
  compactPublicSpine, safePublicSpines, scopeRef, scopedCards, unique } from './season-data.ts';
import type { Part, SeasonRuntime } from './season-data.ts';

function relevantCanon(rt: SeasonRuntime) {
  const { scene, clock } = rt.snapshot.state;
  const arcs = rt.basis.arcs.filter(a => a.status === 'active' || a.status === 'noticed');
  const storySpines = annualStorySpines(rt, 'heaven', 3);
  const eventIds = unique([...rt.basis.crises.map(c => c.templateId), ...arcs.map(a => a.sourceRef), ...storySpines.boostEntryIds]);
  const keys = [clock.eraName, ...rt.basis.crises.flatMap(c => [c.title, c.publicText]), ...arcs.flatMap(a => a.clues)];
  const linked = new Set([...eventIds, ...rt.lore.scan(keys.join('\n')).map(hit => hit.id),
    ...rt.lore.bound({ eventIds, locationId: scene.locationId, season: clock.season, solarTerm: clock.solarTerm }).map(hit => hit.id)]);
  const { lorePool } = rt.config.context;
  const core = rt.ports.world.all(`SELECT id FROM lore_entries WHERE status='canon'
    AND category IN ('canon_cos','law_cosmology') ORDER BY priority DESC,id LIMIT ?`, lorePool).map(r => String(r.id));
  // Rank metadata before fetching any body or privileged material. A B23-sized
  // category never enters the window as a whole, even if all its rows are global.
  const pool = unique([...linked, ...rt.lore.scopeMembers('heaven').map(m => m.lore_id),
    ...rt.ports.world.all(`SELECT id FROM lore_entries WHERE status='canon' AND category IN ('canon_era','canon_imm','event_tianmo')
      AND region IN (?, 'global') ORDER BY region=? DESC, priority DESC, id LIMIT ?`, scene.region, scene.region, lorePool).map(r => String(r.id))]);
  const dynamic = pool.flatMap(id => {
    const row = rt.lore.get(id);
    if (!row || row.status !== 'canon' || isPerson(row.category) || core.includes(id)) return [];
    if (!['canon_cos','law_cosmology','canon_era','canon_imm','event_tianmo'].includes(row.category)) return [];
    const score = (eventIds.includes(id) ? 1000 : linked.has(id) ? 500 : 0) + (row.region === scene.region ? 200 : 0)
      + (row.category === 'canon_era' && row.title.includes(clock.eraName) ? 300 : 0) + row.priority;
    return [{ id, score }];
  }).sort((a,b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, lorePool).map(r => r.id);
  return { core, dynamic, arcs, storySpines };
}

export function runTiandao(rt: SeasonRuntime, input: SeasonStepContext, stepId: string) {
  const scope = 'heaven';
  const { core, dynamic, arcs, storySpines } = relevantCanon(rt);
  const budget = rt.model.budgetFor?.('macro.tiandao');
  const { effectiveWindow, effectiveFocus } = clampBudget(budget?.settings ?? roleWindowSettings(rt.config.context, 'macro.tiandao'));
  const size = budget?.estimateInputTokens ?? chars;
  const instructions = macroInstruction(WORLD_PROMPTS['macro.tiandao'], scope, input.fromSeason, rt.roster.areas);
  let remaining = Math.min(effectiveFocus, effectiveWindow - size(instructions));
  const parts: Part[] = [];
  const push = (part: Part) => {
    const cost = size(rt.ports.cleaner.prompt(part.text, 0)) + 1;
    if (cost > remaining) return false;
    remaining -= cost;
    parts.push(part);
    return true;
  };
  const canon: string[] = [];
  const capability = FullSecretCapability();
  const inner: { id: string; body: string; leakTerms: readonly string[] }[] = [];
  for (const id of [...core, ...dynamic]) {
    const row = rt.lore.get(id);
    if (row?.status !== 'canon') continue;
    const secret = row.has_secret ? capability.read(rt.ports.world, id) : undefined;
    const card = scopedCards(rt, 'relevant_canon_secrets', [id], secret ? [{ id, ...secret }] : [])[0]!;
    const isCore = core.includes(id);
    if (push({ ...card, stable: isCore })) {
      if (secret) inner.push({ id, ...secret });
    } else if (!push(jsonPart('relevant_canon_secrets', { id, title: row.title, body: row.summary_compact },
      [loreRef(id)], isCore))) continue;
    canon.push(id);
  }
  const last = (rt.snapshot.memory?.chronicle ?? []).filter(({ region, seasonIndex }) => region === 'global' && seasonIndex < input.fromSeason && seasonIndex >= input.fromSeason - 4);
  const flags = Object.fromEntries(Object.entries(rt.basis.state.flags).filter(([key]) => !/^(?:secret|life|scope|faction)\./u.test(key)));
  const parents = new Set([scope]);
  const refs = [scopeRef(scope)];
  for (const event of rt.basis.annual.public) push(jsonPart('confirmed_annual_events', event, refs));
  for (const c of rt.basis.crises) push(jsonPart('outer_demon_events', { title: c.title, event: c.publicText }, refs));
  push(jsonPart('last_heaven_report', rt.basis.reports.get(scope)?.digest ?? '', refs));
  for (const row of last) push(jsonPart('last_world_chronicle', row, refs));
  push(jsonPart('global_flags', flags, refs));
  for (const arc of arcs) push(jsonPart('fortune_arcs', { stage: arc.stage, clues: arc.clues }, refs));
  const safeSpines = safePublicSpines(storySpines.spines, leakFilter(inner));
  if (safeSpines.length) push(jsonPart('fortune_arcs', { kind: 'story_spines', spines: safeSpines.map(compactPublicSpine) }, refs));
  for (const fact of factsFor(rt, [...canon, scope, 'world'])) push(jsonPart('fact_ledger', fact, refs));
  return macroProposal(rt, input, stepId, 'macro.tiandao', scope, scope,
    WORLD_PROMPTS['macro.tiandao'],
    { scope: parents, lore: new Set(canon), secret: new Set(inner.map(({ id }) => id)) },
    parts, inner, rt.roster.areas, [], new Set(rt.roster.actors.map(({ id }) => id)));
}
