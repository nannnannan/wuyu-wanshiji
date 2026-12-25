import { z } from 'zod';
import { LoreIdSchema, MacroReportSchema, ScopeIdSchema, ScopeSchema } from '@wuyu/shared';
import type { ActiveStorySpine, AgentRole, Claim, ContextConfig, ContextFact, MacroReport, NewsDraft, Scope, ScopeDirective,
  ScopeReport, SceneNews, StoryArcPhase, TreasureGrade } from '@wuyu/shared';
import { backgroundPart, backgroundWindow, loreRef } from '../../context/layout/index.ts';
import type { WindowGrants, WindowRef } from '../../context/layout/index.ts';
import type { Cleaner } from '../../context/render/index.ts';
import type { EntryLite, LoreView, SaveLore } from '../../domain/lore/read/index.ts';
import { resolveActiveStorySpines, sanitizePublicStoryText } from '../../domain/story-arcs/index.ts';
import type { StoryArcIndex } from '../../domain/story-arcs/index.ts';
import type { StoredEntity } from '../../domain/state/read/index.ts';
import { claimEntityIds, realmRank, resourceKeys } from '../../domain/world/index.ts';
import type { ClaimEnvironment, News } from '../../domain/world/index.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import type { ModelCall } from '../../infra/router/index.ts';
import type { ModelClient, SeasonBasis, SeasonFinal, SeasonPlanContext, SeasonStepContext } from '../contracts/index.ts';
import { createLeakGuard } from '../pipeline/index.ts';
import { callTask } from '../tasks/index.ts';

export const tiers = ['S', 'A', 'B', 'C'] as const;
export type Tier = typeof tiers[number];
const actorRow = z.strictObject({
  id: z.string().min(1), loreId: z.string().min(1).nullable(),
  area: ScopeIdSchema, location: ScopeIdSchema.nullable(), factions: z.array(ScopeIdSchema),
});
export const RosterSchema = z.strictObject({
  kind: z.literal('hierarchy'), scopes: z.array(ScopeSchema), areas: z.array(ScopeIdSchema),
  actors: z.array(actorRow.extend({ tier: z.enum(tiers), active: z.boolean() })), player: actorRow,
});
export type Roster = z.infer<typeof RosterSchema>;
export type ActorRow = z.infer<typeof actorRow>;

type ItemRule = { grade: TreasureGrade; natal?: boolean; stackable?: boolean };
export interface WorldSeasonPorts {
  world: ReadonlyDb; cleaner: Cleaner;
  basis(saveId: string, head: string): SeasonBasis;
  lore(overlays: SaveLore): LoreView;
  npc(id: string, stamp: string): StoredEntity | undefined;
  item(id: string): ItemRule | undefined;
  place(id: string): boolean;
  storyArcs?: () => StoryArcIndex;
  config(): { context: ContextConfig; world: { actorTierFloor: Tier; regionScopes?: string[] | undefined };
    roleTuning?: Partial<Record<AgentRole, { enabled?: boolean | undefined }>> };
  model(saveId: string): ModelClient;
}
export function isPerson(category: EntryLite['category']) {
  return category === 'npc_core' || category === 'npc_archetype' || category === 'canon_fig';
}
export function areaOf(scopes: ReadonlyMap<string, Scope>, id: string): string {
  const seen = new Set<string>();
  for (let scope = scopes.get(id); scope && !seen.has(scope.id); scope = scope.parent ? scopes.get(scope.parent) : undefined) {
    if (scope.level <= 1) return scope.id;
    seen.add(scope.id);
  }
  return 'heaven';
}
export function scopeRegion(id: string, scopes: ReadonlyMap<string, Scope>): string {
  const area = areaOf(scopes, id);
  return area === 'region:waihai' ? 'waihai' : scopes.get(area)?.region ?? 'global';
}
export const scopeRef = (id: string) => ({ kind: 'scope' as const, id });
export const entityRef = (id: string) => ({ kind: 'entity' as const, id });
export const unique = <T>(rows: readonly T[]) => [...new Set(rows)];
export const jsonPart = (projection: string, value: unknown, refs: WindowRef[] = [], stable = false) =>
  backgroundPart(projection, projection + '\n' + JSON.stringify(value), refs, stable);
export type Part = ReturnType<typeof jsonPart>;
type Inner = { id: string; body: string; leakTerms: readonly string[] };
export function leakFilter(rows: readonly Inner[]) {
  const guard = createLeakGuard(rows.flatMap(({ id, body, leakTerms }) =>
    unique([...leakTerms, body, ...body.split(/\r?\n|(?<=[。！？])/u).map((line) => line.trim()).filter((line) => line.length >= 8)])
      .filter((term) => term.trim()).map((term) => ({ loreId: id, term }))));
  function tainted(value: unknown): boolean {
    return typeof value === 'string' ? guard.hits(value).length > 0
      : Array.isArray(value) ? value.some(tainted)
      : !!value && typeof value === 'object' && Object.values(value).some(tainted);
  }
  return { tainted, text: (value: string, fallback: string) => tainted(value) ? fallback : value };
}
export type LeakFilter = ReturnType<typeof leakFilter>;

const STORY_PHASE_ZH: Record<StoryArcPhase, string> = {
  rumor: '风起初兆',
  escalation: '局势激化',
  climax: '劫难高潮',
  aftermath: '余波清算',
};
const SECRET_MARKER_RE = /(?:content_secret|secretHint|secret_gate|affinity_hidden|已解锁里层[：:]?|<\|(?:system|assistant)[^>]*\|?>)/giu;

function cleanArcLine(cleaner: Cleaner, value: string): string {
  return sanitizePublicStoryText(cleaner.prompt(value, 0))
    .replace(SECRET_MARKER_RE, '')
    .replace(/\u2014+/gu, '，')
    .trim();
}

export function compactPublicSpine(spine: ActiveStorySpine) {
  return {
    arcId: spine.arcId,
    title: spine.title,
    scope: spine.scope,
    regions: spine.regions,
    stage: spine.currentStage,
    phase: STORY_PHASE_ZH[spine.currentPhase],
    actTitle: spine.currentActTitle,
    summary: spine.currentActSummary,
    ...(spine.nextActTitle ? { nextActTitle: spine.nextActTitle } : {}),
    ...(spine.nextActHint ? { nextActHint: spine.nextActHint } : {}),
    stakes: spine.stakes,
  };
}

export function safePublicSpines(spines: readonly ActiveStorySpine[], guard?: LeakFilter): ActiveStorySpine[] {
  return spines.filter((spine) => !guard?.tainted([spine.title, spine.currentActTitle, spine.currentActSummary, spine.nextActTitle, spine.nextActHint, spine.stakes]));
}

export function annualStorySpines(
  rt: SeasonRuntime,
  scope: string,
  maxSpines = 3,
  requireContentHit = false,
): { spines: ActiveStorySpine[]; boostEntryIds: string[]; formatLines: string[] } {
  const index = rt.ports.storyArcs?.();
  if (!index || index.byId.size === 0) return { spines: [], boostEntryIds: [], formatLines: [] };

  const own = rt.scopes.get(scope);
  const whole = scope === 'heaven' || scope === 'world' || scope === 'personal';
  const region = whole ? rt.snapshot.state.scene.region : own?.region ?? rt.snapshot.state.scene.region;
  const activeCrisisIds = rt.basis.crises
    .filter((c) => whole || (own?.kind === 'faction' ? !!own.lore_id && c.factionIds.includes(own.lore_id)
      : !!own && (c.regions.includes(own.region) || c.regions.includes('global'))))
    .map((c) => c.templateId);
  const activeFortuneRefs = rt.basis.arcs
    .filter((a) => a.status === 'active' || a.status === 'noticed')
    .map((a) => a.sourceRef);

  const actorIds = unique(
    own?.kind === 'faction'
      ? [...(rt.factionMembers.get(scope) ?? [])].flatMap((id) => {
          const loreId = rt.placements.get(id)?.loreId;
          return loreId ? [id, loreId] : [id];
        })
      : [
          ...(whole ? rt.snapshot.state.scene.npcIds : []),
          ...rt.roster.actors
            .filter((a) => (whole || a.area === scope) && (a.tier === 'S' || a.tier === 'A'))
            .flatMap((a) => (a.loreId ? [a.id, a.loreId] : [a.id])),
        ],
  );

  const factionIds = unique(
    own?.kind === 'faction' && own.lore_id
      ? [own.lore_id]
      : [...rt.basis.crisisFactions, ...(whole && rt.snapshot.playerFactionId ? [rt.snapshot.playerFactionId] : [])],
  );

  const hooks = (rt.snapshot.memory?.hooks ?? []).flatMap((h) => h.relatedIds);
  const commitments = (rt.snapshot.memory?.commitments ?? [])
    .filter((c) => c.status === 'open')
    .flatMap((c) => (c.locationId ? [c.counterparty, c.locationId] : [c.counterparty]));
  const userScanned = whole
    ? (rt.snapshot.path ?? [])
        .filter((n) => n.role === 'user' && n.contentCanon)
        .slice(-16)
        .flatMap((n) => rt.lore.scan(n.contentCanon).flatMap((hit) => {
          const e = rt.lore.get(hit.id);
          return e?.status === 'canon' && (e.profiles === '*' || e.profiles.split(',').includes('narrator')) ? [hit.id] : [];
        }))
    : [];
  const scopeOwn = own?.lore_id ? [own.lore_id] : [];
  const actSignalIds = unique([
    ...(whole && rt.snapshot.state.scene.locationId ? [rt.snapshot.state.scene.locationId] : []),
    ...scopeOwn,
    ...hooks,
    ...commitments,
    ...userScanned,
  ]);
  const recentLoreIds = unique([
    ...actSignalIds,
    ...(whole ? (rt.snapshot.turnActivations ?? []).slice(-24).map((t) => t.loreId) : []),
  ]);

  const resolved = resolveActiveStorySpines(index, {
    region,
    activeCrisisIds,
    activeFortuneRefs,
    actorIds,
    recentLoreIds,
    actSignalIds,
    factionIds,
    maxSpines,
  });

  const filtered = resolved.spines.filter((spine) => {
    if (requireContentHit && !spine.matchedBy.some((m) => !m.startsWith('region:'))) return false;
    if (own?.kind === 'region' && !spine.regions.includes(own.region as typeof spine.regions[number])) return false;
    return true;
  }).map((spine) => ({
    ...spine,
    title: cleanArcLine(rt.ports.cleaner, spine.title),
    currentActTitle: cleanArcLine(rt.ports.cleaner, spine.currentActTitle),
    currentActSummary: cleanArcLine(rt.ports.cleaner, spine.currentActSummary),
    ...(spine.nextActTitle ? { nextActTitle: cleanArcLine(rt.ports.cleaner, spine.nextActTitle) } : {}),
    ...(spine.nextActHint ? { nextActHint: cleanArcLine(rt.ports.cleaner, spine.nextActHint) } : {}),
    stakes: cleanArcLine(rt.ports.cleaner, spine.stakes),
  }));

  const formatLines = filtered.map((s) =>
    `因果主线《${s.title}》（第${s.currentStage}幕·${STORY_PHASE_ZH[s.currentPhase]}｜${s.currentActTitle}）：${s.currentActSummary}`);

  return {
    spines: filtered,
    boostEntryIds: resolved.boostEntryIds,
    formatLines,
  };
}

export function activeArcRosterAnchors(read: SeasonRead): { actorIds: Set<string>; factionIds: Set<string> } {
  const index = read.ports.storyArcs?.();
  if (!index || index.byId.size === 0) return { actorIds: new Set(), factionIds: new Set() };
  const activeCrisisIds = read.basis.crises.map((c) => c.templateId);
  const activeFortuneRefs = read.basis.arcs
    .filter((a) => a.status === 'active' || a.status === 'noticed')
    .map((a) => a.sourceRef);
  const hooks = (read.snapshot.memory?.hooks ?? []).flatMap((h) => h.relatedIds);
  const commitments = (read.snapshot.memory?.commitments ?? [])
    .filter((c) => c.status === 'open')
    .flatMap((c) => (c.locationId ? [c.counterparty, c.locationId] : [c.counterparty]));
  const userScanned = (read.snapshot.path ?? [])
    .filter((n) => n.role === 'user' && n.contentCanon)
    .slice(-16)
    .flatMap((n) => read.lore.scan(n.contentCanon).flatMap((hit) => {
      const e = read.lore.get(hit.id);
      return e?.status === 'canon' && (e.profiles === '*' || e.profiles.split(',').includes('narrator')) ? [hit.id] : [];
    }));
  const actSignalIds = unique([
    ...(read.snapshot.state.scene.locationId ? [read.snapshot.state.scene.locationId] : []),
    ...hooks,
    ...commitments,
    ...userScanned,
  ]);
  const resolved = resolveActiveStorySpines(index, {
    region: read.snapshot.state.scene.region,
    activeCrisisIds,
    activeFortuneRefs,
    actorIds: read.snapshot.state.scene.npcIds,
    recentLoreIds: unique([...actSignalIds, ...(read.snapshot.turnActivations ?? []).slice(-24).map((t) => t.loreId)]),
    actSignalIds,
    factionIds: [...read.basis.crisisFactions],
    maxSpines: 3,
  });
  const actorIds = new Set<string>();
  const factionIds = new Set<string>();
  for (const spine of resolved.spines) {
    if (!spine.matchedBy.some((m) => !m.startsWith('region:'))) continue;
    const arc = index.byId.get(spine.arcId);
    if (!arc) continue;
    for (const id of arc.keyNpcIds) actorIds.add(id);
    for (const id of arc.factionIds) factionIds.add(id);
  }
  return { actorIds, factionIds };
}

export function readSeason(ports: WorldSeasonPorts, input: SeasonPlanContext) {
  const basis = ports.basis(input.saveId, input.headNodeId);
  return { ports, basis, lore: ports.lore(basis.lore), config: ports.config(), snapshot: input.snapshot,
    model: ports.model(input.saveId), stamp: basis.state.clock.updatedAt };
}
export type SeasonRead = ReturnType<typeof readSeason>;
export function bindRoster(read: SeasonRead, roster: Roster) {
  const scopes = new Map(roster.scopes.map((scope) => [scope.id, scope]));
  const placements = new Map([...roster.actors, roster.player].map((row) => [row.id, row]));
  const stored = new Map(read.basis.state.entities.map((row) => [row.id, row]));
  const byLore = new Map(read.basis.state.entities.map((row) => [row.loreId, row]));
  const factionMembers = new Map<string, Set<string>>();
  const residents = new Map<string, string[]>();
  for (const row of placements.values()) {
    for (const faction of row.factions) {
      if (!factionMembers.has(faction)) factionMembers.set(faction, new Set());
      factionMembers.get(faction)!.add(row.id);
    }
    if (row.location) {
      if (!residents.has(row.location)) residents.set(row.location, []);
      residents.get(row.location)!.push(row.id);
    }
  }
  const item = new Map<string, ItemRule | undefined>();
  const owners = new Map<string, string[]>();
  for (const row of stored.values()) for (const { id } of row.state.items) {
    if (!owners.has(id)) owners.set(id, []);
    owners.get(id)!.push(row.id);
  }
  function resolveActor(id: string) {
    if (stored.has(id)) return stored.get(id);
    if (byLore.has(id)) return byLore.get(id);
    const row = read.ports.npc(placements.get(id)?.loreId ?? id, read.stamp);
    if (row) stored.set(id, row);
    return row;
  }
  const publicRelations = new Map<string, SeasonRead['basis']['state']['relations']>();
  for (const relation of read.basis.state.relations) for (const id of [relation.a, relation.b]) {
    if (!publicRelations.has(id)) publicRelations.set(id, []);
    publicRelations.get(id)!.push(relation);
  }
  return { ...read, roster, scopes, placements, resolveActor, factionMembers, residents, publicRelations,
    owners: (id: string) => owners.get(id) ?? [],
    item(id: string) { if (!item.has(id)) item.set(id, read.ports.item(id)); return item.get(id); },
  };
}
export type SeasonRuntime = ReturnType<typeof bindRoster>;
/** Scope views include only confirmed public milestones and local events. Private pacts
 * are supplied separately to the counterparty, not to their region or faction. */
export function annualPublic(rt: SeasonRuntime, scope: string) {
  const { annual, crises } = rt.basis;
  const whole = scope === 'heaven' || scope === 'world' || scope === 'personal';
  const own = rt.scopes.get(scope);
  const visits = whole ? annual.public : [...annual.byLocation].flatMap(([id, lines]) =>
    scope === 'location:' + id || areaOf(rt.scopes, 'location:' + id) === scope ? lines : []);
  const visible = crises.filter(c => whole || (own?.kind === 'faction' ? !!own.lore_id && c.factionIds.includes(own.lore_id)
    : !!own && (c.regions.includes(own.region) || c.regions.includes('global'))));
  return unique([...visits, ...visible.map(c => c.title + '，' + c.publicText)]);
}
export function roleCall<T>(rt: SeasonRuntime, input: SeasonStepContext, stepId: string, role: AgentRole, scope: string,
  windowId: string, instruction: string, grants: WindowGrants, parts: Part[], output: ModelCall<T>['output']) {
  const messages = backgroundWindow(role, windowId, instruction, grants, parts, rt.ports.cleaner, input.note);
  input.signal.throwIfAborted();
  if (rt.config.roleTuning?.[role]?.enabled === false) throw new Error('season_role_disabled');
  return callTask(rt.model, { id: input.jobId + '/' + stepId, role, scope }, messages, output, rt.config.context, input.signal);
}

export const emptyReport = (scope: string, season: number, digest = '本年平稳。'): ScopeReport =>
  ({ scope, season, digest, claims: [], news: [], jadeSeeds: [], upward: [] });
export const quietActor = (scope: string, season: number) => ({
  ...emptyReport(scope, season, '本年安稳度日。'), intent: '安稳度日',
});
export function scopedCards(rt: SeasonRuntime, projection: string, ids: readonly string[], secrets: readonly Inner[] = [], owner?: string) {
  const inner = new Map(secrets.map((row) => [row.id, row.body]));
  return unique([...ids, ...inner.keys()]).flatMap((id) => {
    const row = rt.lore.get(id);
    if (row?.status !== 'canon') return [];
    const body = rt.lore.publicBody(id);
    const secret = inner.get(id);
    return [jsonPart(projection, { id, title: row.title, body, ...(secret ? { inner: secret } : {}) },
      [loreRef(id), ...(secret ? [loreRef(id, 'secret', owner)] : [])], true)];
  });
}

export function newsAt(rt: SeasonRuntime, scope: string, realm = 0, actor?: StoredEntity): SceneNews[] {
  const region = scope.startsWith('actor:') ? scopeRegion(placement(rt, scope.slice(6))?.area ?? 'heaven', rt.scopes)
    : scopeRegion(scope, rt.scopes);
  return rt.basis.news.at({ region, realmRank: realm, ids: unique([scope, ...(actor ? [actor.id, actor.loreId ?? actor.id] : []),
    ...(rt.scopes.get(scope)?.lore_id ? [rt.scopes.get(scope)!.lore_id!] : [])]) });
}
export function placement(rt: SeasonRuntime, id: string) {
  return rt.placements.get(id) ?? rt.placements.get(rt.resolveActor(id)?.id ?? '');
}
export function ownNews(rt: SeasonRuntime, actor: StoredEntity, row: ActorRow) {
  const region = scopeRegion(row.area, rt.scopes);
  return rt.basis.news.at({ region, realmRank: realmRank(actor.state.realm),
    ids: unique([actor.id, actor.loreId ?? actor.id, 'actor:' + actor.id,
      ...(row.location ? [row.location, rt.scopes.get(row.location)?.lore_id ?? row.location] : [])]) });
}
export function finalizedNews(now: number, final: SeasonFinal): News[] {
  return final.news.map(({ id, originScope, originRegion, scope, importance, text, omenText, minRealmRank }) =>
    ({ id, seasonIndex: now, originScope, originRegion, scope, importance, publicText: text, omenText: omenText ?? null, minRealmRank }));
}
export function factsFor(rt: SeasonRuntime, ids: Iterable<string>) {
  const wanted = new Set(ids);
  const fromMemory = (rt.snapshot.memory?.facts ?? []).filter(({ subject, entryId }) => wanted.has(subject) || !!entryId && wanted.has(entryId));
  const facts: ContextFact[] = [...rt.lore.canonFacts([...wanted]), ...fromMemory];
  return [...new Map(facts.map((fact) => [JSON.stringify([fact.subject, fact.predicate, fact.object]), fact])).values()]
    .map(({ subject, predicate, object }) => ({ subject, predicate, object }));
}
export function directivesFor(input: SeasonStepContext, to: string) {
  return Object.values(input.priorSteps).flatMap(({ directives }) => directives?.filter((item) => item.to === to) ?? []);
}
export function reportParts(rt: SeasonRuntime, scope: string, projection: string, fallback?: string): Part[] {
  const prior = rt.basis.reports.get(scope) ?? fallback;
  return prior ? [jsonPart(projection, prior, [scopeRef(scope)])] : [];
}
export function namecard(rt: SeasonRuntime, id: string) {
  const actor = rt.resolveActor(id);
  const card = actor?.loreId ? rt.lore.get(actor.loreId) : rt.lore.get(id);
  return { value: { id: actor?.id ?? id, name: actor?.name ?? card?.title ?? id, publicSummary: card?.summary_compact ?? '' },
    refs: [entityRef(actor?.id ?? id), ...(card ? [loreRef(card.id)] : [])] };
}
export function publicIds(rt: SeasonRuntime, parts: readonly Part[]) {
  return unique(parts.flatMap(({ refs }) => refs.flatMap((ref) => ref.kind === 'lore'
    && ref.access === 'public' && rt.lore.get(ref.id)?.status === 'canon' ? [ref.id] : [])));
}

export function safeNews(rt: SeasonRuntime, news: readonly NewsDraft[], guard: LeakFilter, allowed: ReadonlySet<string>) {
  return news.filter((item) => !guard.tainted(item))
    .map(({ loreId, ...item }) => ({ ...item, ...(loreId && allowed.has(loreId) && rt.lore.get(loreId)?.status === 'canon' ? { loreId } : {}) }));
}
export function safeReport<T extends ScopeReport>(rt: SeasonRuntime, input: SeasonStepContext, raw: T, scope: string,
  guard: LeakFilter, allowed: { lore: ReadonlySet<string>; parents: readonly string[]; senders: ReadonlySet<string> }): T {
  if (raw.scope !== scope || raw.season !== input.fromSeason) throw new Error('report_scope_or_season_mismatch');
  const tainted = (claim: Claim) => guard.tainted([claim.id, claim.op, claim.rationale, claim.atomicGroup]);
  const deniedGroups = new Set(raw.claims.filter((c) => c.atomicGroup && tainted(c)).map(({ atomicGroup }) => atomicGroup));
  return { ...raw, digest: guard.text(raw.digest, '本年平稳。'),
    claims: raw.claims.filter((c) => !tainted(c) && !deniedGroups.has(c.atomicGroup))
      .map((c) => ({ ...c, keys: resourceKeys(c.op, rt.item) })),
    news: safeNews(rt, raw.news, guard, allowed.lore),
    jadeSeeds: raw.jadeSeeds.filter(({ sender, gist }) => allowed.senders.has(sender) && !!gist.trim() && !guard.tainted(gist)),
    upward: raw.upward.filter(({ to, text }) => allowed.parents.includes(to) && !guard.tainted(text)),
  };
}
export function safeDirectives(rt: SeasonRuntime, input: SeasonStepContext, raw: MacroReport, scope: string,
  receivers: readonly string[], guard: LeakFilter, known: ReadonlySet<string>): ScopeDirective[] {
  const uniqueTargets = new Map<string, ScopeDirective>();
  for (const item of raw.directives) {
    if (item.from !== scope || item.season !== input.fromSeason || !receivers.includes(item.to)) continue;
    const seen = uniqueTargets.get(item.to);
    const signals = item.signals.filter(({ text }) => !guard.tainted(text))
      .map(({ refs, ...signal }) => ({ ...signal, refs: refs.filter((id) => known.has(id) && LoreIdSchema.safeParse(id).success
        && rt.lore.get(id)?.status === 'canon') }));
    const constraints = item.constraints.filter((text) => !guard.tainted(text));
    uniqueTargets.set(item.to, { ...item, signals: [...seen?.signals ?? [], ...signals],
      constraints: unique([...seen?.constraints ?? [], ...constraints]) });
  }
  return [...uniqueTargets.values()];
}

export function claimEnvironment(rt: SeasonRuntime, heaven: readonly ScopeDirective[]): ClaimEnvironment {
  const scopeByLore = new Map(rt.roster.scopes.flatMap((scope) => scope.lore_id ? [[scope.lore_id, scope.id] as const] : []));
  const land = new Set(rt.roster.scopes.filter(({ kind }) => kind === 'location').map(({ lore_id }) => lore_id ?? ''));
  const subjects = new Map(rt.roster.actors.filter(({ loreId }) => loreId).map(({ loreId, area }) => [loreId!, area]));
  return {
    scopes: rt.scopes,
    area: (scope) => scope.startsWith('actor:') ? placement(rt, scope.slice(6))?.area ?? 'heaven' : areaOf(rt.scopes, scope),
    actor: rt.resolveActor, members: (scope) => rt.factionMembers.get(scope) ?? new Set(),
    land: (scope) => rt.scopes.get(scope)?.cross_region === 1 ? land
      : new Set([...land].filter((id) => scopeRegion(scope, rt.scopes) === scopeRegion('location:' + id, rt.scopes))),
    lore(id) {
      const row = rt.lore.get(id);
      if (row?.status !== 'canon') return undefined;
      const scope = scopeByLore.get(id) ?? subjects.get(id) ?? (row.region !== 'global' && rt.scopes.has('region:' + row.region)
        ? 'region:' + row.region : 'heaven');
      return { region: row.region, scope };
    },
    item: rt.item, owners: rt.owners, playerLifeEnded: !!rt.basis.state.life.end,
    canMoveTo: (id) => rt.ports.place(id) || rt.basis.state.dynamic.some((row) => row.id === id && row.category === 'location_city'),
    frozen: new Set(rt.basis.deltas.filter(({ source }) => source === 'judge').flatMap(({ op }) => resourceKeys(op, rt.item))),
    prohibitions: new Set(heaven.flatMap(({ constraints }) => constraints.flatMap((constraint) =>
      /^freeze:(?:ent|item|inv|lore|flag|rel|bond):[^\s]+$/u.test(constraint) ? [constraint.slice(7)] : []))),
  };
}
export const claimSubjects = (claims: readonly Claim[]) => unique(claims.flatMap(({ op }) => claimEntityIds(op)));

export function macroInstruction(instruction: string, scope: string, season: number, receivers: readonly string[]) {
  return instruction
    + '\n本次推演跨一整年，四季和节气沿年内流转。'
    + '\n交 MacroReport JSON，scope 必须是 ' + scope + '，season 为 ' + season
    + '。只给允许的下游发公开大势、信号与约束，报告、新闻和指令都不复述密辛。可发往：' + receivers.join('、');
}

export async function macroProposal(rt: SeasonRuntime, input: SeasonStepContext, stepId: string,
  role: 'macro.tiandao' | 'macro.region' | 'macro.location' | 'macro.faction', scope: string, windowId: string,
  instruction: string, grants: WindowGrants, parts: Part[], secrets: readonly Inner[], receivers: readonly string[],
  parents: readonly string[], senders: ReadonlySet<string>) {
  if (role !== 'macro.tiandao') {
    const events = annualPublic(rt, scope);
    if (events.length) parts.push(jsonPart('confirmed_annual_events', events, [scopeRef(scope)]));
  }
  const result = await roleCall(rt, input, stepId, role, scope, windowId, macroInstruction(instruction, scope, input.fromSeason, receivers),
  grants, parts, { type: 'json', name: 'scope_report', schema: MacroReportSchema });
  const raw = MacroReportSchema.parse(result.json);
  const guard = leakFilter(secrets);
  const lore = new Set(publicIds(rt, parts));
  const { directives: _, ...report } = raw;
  return { report: safeReport(rt, input, report, scope, guard, { lore, parents, senders }),
    directives: safeDirectives(rt, input, raw, scope, receivers, guard, lore) };
}
