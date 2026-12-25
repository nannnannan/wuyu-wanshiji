import { createHash } from 'node:crypto';
import { z } from 'zod';
import { SEASONS_PER_YEAR, ActorScopeIdSchema, ScopeIdSchema } from '@wuyu/shared';
import type { Scope } from '@wuyu/shared';
import { planClaims, newsArrival } from '../../domain/world/index.ts';
import type { ActivityScore, SeasonGraph, SeasonPlanContext, SeasonPlugin, SeasonStepContext, SeasonStepSpec } from '../contracts/index.ts';
import { runActor, runSeasonJade } from './actor.ts';
import { fallbackChronicle, finalSeasonId, runChronicle } from './chronicle.ts';
import { fallbackCluster, fallbackRegion, finalizeSeason, runCluster, runRegionCouncil, runWorldCouncil, storedCluster, worldCouncilId } from './council.ts';
import { runFaction } from './faction.ts';
import { runLocation } from './location.ts';
import { runRegion } from './region.ts';
import { activeArcRosterAnchors, areaOf, bindRoster, claimEnvironment, emptyReport, quietActor, readSeason, RosterSchema, scopeRegion, tiers, unique } from './season-data.ts';
import type { ActorRow, Roster, SeasonRead, SeasonRuntime, Tier, WorldSeasonPorts } from './season-data.ts';
import { runTiandao } from './tiandao.ts';

const heavenId = 'L0.tiandao';
const prepareId = 'L4.prepare';
const StepData = z.strictObject({ kind: z.enum([
  'heaven', 'region', 'location', 'faction', 'actor', 'prepare', 'cluster', 'regionCouncil', 'worldCouncil', 'finalize', 'history', 'jade',
]), scope: z.string() });
type StepKind = z.infer<typeof StepData>['kind'];
const step = (id: string, kind: StepKind, scope: string, dependsOn: readonly string[] = []): SeasonStepSpec => ({
  id, data: { kind, scope }, dependsOn: unique(dependsOn),
});
const short = (prefix: string, name: string) => {
  const safe = name.replace(':', '.');
  return /^[a-zA-Z0-9_.-]+$/u.test(safe) && prefix.length + safe.length <= 80
    ? prefix + safe : prefix + createHash('sha256').update(name).digest('hex').slice(0, 24);
};
const regionStep = (scope: string) => short('L1.', scope);
const lowerStep = (scope: string) => short('L2.', scope);
const actorStep = (id: string) => short('L3.actor.', id);
const regionCouncilStep = (scope: string) => short('L4.', scope);
const clusterStep = (id: string) => short('L4.cluster.', id);
const chronicleStep = (scope: string) => short('L5.history.', scope);
const jadeStep = (id: string) => short('L5.companion.', id);
const useOwn = (row: ActorRow) => [...(row.location ? [row.location] : []), ...row.factions];

function scanRoster(read: SeasonRead, input: SeasonPlanContext): { roster: Roster; activity: ActivityScore[]; active: string[] } | null {
  const root = read.lore.scope('heaven');
  // Saves on pre-C2, seed-only worlds keep the legacy clock-only path until a scope tree is installed.
  if (!root) return null;
  const world = new Map<string, Scope>([[root.id, root]]);
  const pending = [root.id];
  for (let i = 0; i < pending.length; i++) for (const child of read.lore.scopeChildren(pending[i]!)) {
    if (world.has(child.id)) throw new Error('cyclic_scope_tree');
    if (child.level === 2 && !child.lore_id) continue;
    world.set(child.id, child);
    pending.push(child.id);
  }
  const selected = read.config.world.regionScopes;
  const areas = [...world.values()].filter(({ id, level }) => level === 1 && (!selected || selected.includes(id))).map(({ id }) => id);
  if (!areas.length) return null;
  const regionFor = (region: string | undefined) => world.has('region:' + region) ? 'region:' + region : 'heaven';
  const entities = new Map(read.basis.state.entities.map((row) => [row.id, row]));
  const player = entities.get('player')!;
  const authored = read.ports.world.all("SELECT id FROM lore_entries WHERE status = 'canon' AND category IN ('npc_core','npc_archetype') ORDER BY id")
    .map(({ id }) => String(id));
  const marked = new Map(read.basis.activity.map((row) => [row.kind + ':' + row.id, row]));
  const byLore = new Set([...entities.values()].map(({ loreId }) => loreId));
  const factionMemberships = new Map<string, string[]>();
  for (const scope of world.values()) if (scope.kind === 'faction') {
    for (const { lore_id } of read.lore.scopeMembers(scope.id, ['member'])) {
      if (!factionMemberships.has(lore_id)) factionMemberships.set(lore_id, []);
      factionMemberships.get(lore_id)!.push(scope.id);
    }
  }
  const relationship = new Map<string, string>();
  for (const { a, b, stage } of read.basis.state.relations) {
    if (a === 'player') relationship.set(b, stage);
    if (b === 'player') relationship.set(a, stage);
  }
  const people = new Map(entities);
  for (const id of unique([...authored, ...read.basis.activity.filter(({ kind }) => kind === 'actor').map(({ id }) => id)])) {
    if (byLore.has(id) || people.has(id) || !ActorScopeIdSchema.safeParse('actor:' + id).success) continue;
    const row = read.ports.npc(id, read.stamp);
    if (row) people.set(row.id, row);
  }
  const activity: ActivityScore[] = [];
  const involved = new Set(read.basis.deltas.flatMap(({ op }) => op.op === 'relation.step' ? [op.a, op.b]
    : 'target' in op && op.target ? [op.target] : []));
  function filed(raw: string): string | null {
    if (!world.has(raw) && raw.startsWith('location:')) {
      const id = raw.slice(9);
      const row = read.lore.get(id);
      const parent = regionFor(row?.region);
      if (row?.status === 'canon' && parent !== 'heaven' && ScopeIdSchema.safeParse(raw).success && row.category === 'location_city') {
        world.set(raw, { id: raw, level: 2, kind: 'location', region: row.region, parent, lore_id: id, cross_region: 0 });
      }
    }
    return world.has(raw) ? raw : null;
  }
  function placementFor({ id, loreId, state }: typeof player): ActorRow {
    const row = loreId ? read.lore.get(loreId) : undefined;
    const location = state.locationId ? filed('location:' + state.locationId) : null;
    const explicit = id === 'player' ? read.basis.state.flags['player.faction'] : undefined;
    const factions = unique([
      ...(row?.faction_id ? ['faction:' + row.faction_id] : []),
      ...(typeof explicit === 'string' ? [explicit.startsWith('faction:') ? explicit : 'faction:' + explicit] : []),
      ...factionMemberships.get(loreId ?? id) ?? [],
    ]).filter((scope) => world.get(scope)?.kind === 'faction');
    const area = location ? areaOf(world, location) : row?.region && row.region !== 'global' ? regionFor(row.region)
      : id === 'player' ? regionFor(read.basis.state.life.originRegion) : factions[0] ? areaOf(world, factions[0]) : 'heaven';
    return { id, loreId, location, factions, area };
  }
  const playerRow = placementFor(player);
  const floor = tiers.indexOf(read.config.world.actorTierFloor);
  const arcAnchors = activeArcRosterAnchors(read);
  const actors: Roster['actors'] = [];
  for (const entity of [...people.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    if (entity.id === 'player' || entity.state.alive === false || !ActorScopeIdSchema.safeParse('actor:' + entity.id).success) continue;
    const row = placementFor(entity);
    if (row.area !== 'heaven' && !areas.includes(row.area)) continue;
    const flag = marked.get('actor:' + entity.id) ?? marked.get('actor:' + entity.loreId);
    const stage = relationship.get(entity.id) ?? relationship.get(entity.loreId ?? '');
    const importance = entity.loreId ? read.lore.get(entity.loreId)?.importance : undefined;
    const linked = read.basis.crisisActors.has(entity.id) || (!!entity.loreId && read.basis.crisisActors.has(entity.loreId));
    const arcLinked = arcAnchors.actorIds.has(entity.id) || (!!entity.loreId && arcAnchors.actorIds.has(entity.loreId));
    const tier: Tier = linked ? 'S' : flag?.tier ?? (stage === 'daolv' || stage === 'qingxin' ? 'S'
      : entities.get(entity.id)?.activeCircle || importance === 'S' || importance === 'A' || arcLinked ? 'A' : stage || involved.has(entity.id) ? 'B' : 'C');
    activity.push({ id: entity.id, kind: 'actor', tier, score: flag?.score ?? 3 - tiers.indexOf(tier) });
    actors.push({ ...row, tier, active: tiers.indexOf(tier) <= floor });
  }
  const hot = new Set(useOwn(playerRow));
  for (const faction of read.basis.crisisFactions) hot.add('faction:' + faction);
  for (const faction of arcAnchors.factionIds) hot.add('faction:' + faction);
  for (const actor of actors) if (actor.tier === 'S' || actor.tier === 'A') useOwn(actor).forEach((scope) => hot.add(scope));
  for (const { originScope, loreId, ...news } of read.basis.news.rows) {
    const locations = unique([...(loreId ? ['location:' + loreId] : []), originScope]);
    for (const scope of locations) if (world.get(scope)?.kind === 'location') {
      const arrival = newsArrival({ originScope, loreId: loreId ?? null, ...news }, scopeRegion(scope, world));
      if (arrival > input.fromSeason - SEASONS_PER_YEAR && arrival <= input.fromSeason) hot.add(scope);
    }
  }
  const active: string[] = [];
  for (const scope of world.values()) if ((scope.kind === 'location' || scope.kind === 'faction') && areas.includes(scope.parent!)) {
    const old = marked.get(scope.kind + ':' + scope.id) ?? marked.get(scope.kind + ':' + scope.lore_id);
    const enabled = hot.has(scope.id) || scope.cross_region === 1 || (old?.tier && old.tier !== 'C');
    const tier = enabled ? (old?.tier && old.tier !== 'C' ? old.tier : 'A') : 'C';
    activity.push({ id: scope.id, kind: scope.kind, tier, score: 3 - tiers.indexOf(tier) });
    if (enabled) active.push(scope.id);
  }
  return { roster: { kind: 'hierarchy', scopes: [...world.values()], areas, actors, player: playerRow }, activity, active };
}

function newGraph(roster: Roster, active: string[], activity: ActivityScore[]): SeasonGraph {
  const scopes = new Map(roster.scopes.map((scope) => [scope.id, scope]));
  const activeSet = new Set(active);
  const judge = step(heavenId, 'heaven', 'heaven');
  const regions = roster.areas.map((scope) => step(regionStep(scope), 'region', scope, [heavenId]));
  const places = active.map((scope) => step(lowerStep(scope), scopes.get(scope)!.kind === 'location' ? 'location' : 'faction',
    scope, [regionStep(scopes.get(scope)!.parent!)]));
  const actors = roster.actors.filter(({ active }) => active).map((row) => {
    const owners = unique([row.area, ...useOwn(row).map((id) => scopes.get(id)?.parent ?? 'heaven')]);
    const parents = owners.filter((id) => roster.areas.includes(id)).map(regionStep);
    return step(actorStep(row.id), 'actor', row.id, [
      ...(parents.length ? parents : [heavenId]), ...useOwn(row).filter((id) => activeSet.has(id)).map(lowerStep),
    ]);
  });
  const work = [judge, ...regions, ...actors, ...places];
  const councils = roster.areas.map((scope) => step(regionCouncilStep(scope), 'regionCouncil', scope, [prepareId]));
  const councilIds = councils.map(({ id }) => id);
  return { version: 1, data: roster, activity, steps: [
    ...work, step(prepareId, 'prepare', 'heaven', work.map(({ id }) => id)), ...councils,
    step(worldCouncilId, 'worldCouncil', 'heaven', councilIds),
    step(finalSeasonId, 'finalize', 'heaven', [prepareId, ...councilIds, worldCouncilId]),
    ...['world', ...roster.areas, 'personal'].map((scope) => step(chronicleStep(scope), 'history', scope, [finalSeasonId])),
  ] };
}

export function createWorldSeason(ports: WorldSeasonPorts): SeasonPlugin {
  const runtime = new Map<string, SeasonRuntime>();
  function get(input: SeasonPlanContext, graph: SeasonGraph) {
    let rt = runtime.get(input.jobId);
    if (!rt) {
      rt = bindRoster(readSeason(ports, input), RosterSchema.parse(graph.data));
      runtime.set(input.jobId, rt);
    }
    return rt;
  }
  const data = (step: SeasonStepSpec) => StepData.parse(step.data);
  const lookup = (rt: SeasonRuntime, scope: string) => {
    const row = rt.placements.get(scope);
    if (!row) throw new Error('unplanned_actor');
    return row;
  };
  return {
    plan(input) {
      const read = readSeason(ports, input);
      const scan = scanRoster(read, input);
      if (!scan) return null;
      const { roster, activity, active } = scan;
      runtime.set(input.jobId, bindRoster(read, roster));
      return newGraph(roster, active, activity);
    },
    expand(current, result, graph) {
      const { kind, scope } = data(current);
      if (kind === 'region') {
        if (!result.directives?.length) return;
        const roster = RosterSchema.parse(graph.data);
        const existing = new Set(graph.steps.map(({ id }) => id));
        const triggered = new Set(result.directives?.map(({ to }) => to) ?? []);
        const added = roster.scopes.filter(({ parent, id, level }) => parent === scope && level === 2 && triggered.has(id) && !existing.has(lowerStep(id)));
        if (!added.length) return;
        const extra = added.map(({ id, kind }) => step(lowerStep(id), kind === 'location' ? 'location' : 'faction', id, [current.id]));
        const actorScopes = new Map(roster.actors.map((row) => [actorStep(row.id), new Set(useOwn(row))]));
        return { ...graph, steps: [...graph.steps.map((entry) => {
          const own = actorScopes.get(entry.id);
          const needed = entry.id === prepareId ? extra : extra.filter((s) => own?.has(data(s).scope));
          return needed.length ? { ...entry, dependsOn: unique([...entry.dependsOn ?? [], ...needed.map(({ id }) => id)]) } : entry;
        }), ...extra], activity: graph.activity?.map((score) => triggered.has(score.id) && score.tier === 'C'
          ? { ...score, tier: 'A', score: 2 } : score) };
      }
      if (kind === 'prepare') {
        const clusters = result.arbitration?.clusters.filter(({ ruling }) => !ruling) ?? [];
        if (!clusters.length) return;
        const extra = clusters.map(({ id }) => step(clusterStep(id), 'cluster', id, [prepareId]));
        return { ...graph, steps: [...graph.steps.map((entry) => {
          const phase = data(entry);
          if (phase.kind !== 'finalize' && phase.kind !== 'worldCouncil' && phase.kind !== 'regionCouncil') return entry;
          const related = clusters.filter(({ scope, areas }) => phase.kind === 'finalize'
            || (phase.kind === 'worldCouncil' && scope === 'heaven')
            || (phase.kind === 'regionCouncil' && (scope === phase.scope || areas.includes(phase.scope))));
          return related.length ? { ...entry, dependsOn: unique([...entry.dependsOn ?? [], ...related.map(({ id }) => clusterStep(id))]) } : entry;
        }), ...extra] };
      }
      if (kind === 'finalize' && result.finalized?.seeds.length) {
        return { ...graph, steps: [...graph.steps, ...result.finalized.seeds.map(({ sender }) =>
          step(jadeStep(sender), 'jade', sender, [finalSeasonId]))] };
      }
      return;
    },
    run(current, input, graph) {
      const rt = get(input, graph);
      const { kind, scope } = data(current);
      switch (kind) {
        case 'heaven': return runTiandao(rt, input, current.id);
        case 'region': return runRegion(rt, input, current.id, scope);
        case 'location': return runLocation(rt, input, current.id, scope);
        case 'faction': return runFaction(rt, input, current.id, scope);
        case 'actor': return runActor(rt, input, current.id, lookup(rt, scope));
        case 'prepare': {
          const all = Object.values(input.priorSteps);
          const reports = all.flatMap(({ report }) => report ? [report] : []);
          const directives = all.flatMap(({ directives }) => directives ?? []);
          return { arbitration: planClaims(reports, claimEnvironment(rt, directives.filter(({ from }) => from === 'heaven'))),
            arbitrationDirectives: directives, collected: reports.map(({ scope, season, digest, news, jadeSeeds, upward }) =>
              ({ scope, season, digest, news, jadeSeeds, upward })), quietReports: rt.roster.actors.filter(({ active }) => !active)
              .map(({ id }) => quietActor('actor:' + id, input.fromSeason)) };
        }
        case 'cluster': return runCluster(rt, input, current.id, storedCluster(input, scope));
        case 'regionCouncil': return runRegionCouncil(rt, input, current.id, scope);
        case 'worldCouncil': return runWorldCouncil(rt, input, current.id);
        case 'finalize': return { finalized: finalizeSeason(rt, input) };
        case 'history': return runChronicle(rt, input, current.id, scope);
        case 'jade': return runSeasonJade(rt, input, current.id, lookup(rt, scope), input.priorSteps[finalSeasonId]!.finalized!);
      }
    },
    fallback(current, input: SeasonStepContext, graph) {
      const { kind, scope } = data(current);
      const source = { heaven: '天道总管', region: '域级总管', location: '地点总管', faction: '势力总管', actor: '人物本年行动',
        cluster: '冲突仲裁', regionCouncil: '域级合议', history: '天机录史官', jade: '岁末传音',
        prepare: '年度推演', finalize: '年度推演', worldCouncil: '年度推演' } as const;
      const warning = { source: source[kind], reason: '未能取得有效回复' } as const;
      switch (kind) {
        case 'heaven': case 'region': case 'location': case 'faction': return { warning, report: emptyReport(scope, input.fromSeason), directives: [] };
        case 'actor': return { warning, report: quietActor('actor:' + scope, input.fromSeason) };
        case 'cluster': return { ...fallbackCluster(storedCluster(input, scope)), warning };
        case 'regionCouncil': return { ...fallbackRegion(get(input, graph), input, scope), warning };
        case 'history': return { ...fallbackChronicle(get(input, graph), input, scope), warning };
        case 'jade': return { warning };
        default: return undefined;
      }
    },
    closeJob(jobId) { runtime.delete(jobId); },
  };
}
