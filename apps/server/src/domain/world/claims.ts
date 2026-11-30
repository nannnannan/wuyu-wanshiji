import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ClaimSchema, ClusterRulingSchema, DELTA_POLICY, ScopeIdSchema, SeasonScopeIdSchema, SCOPE_POLICY, TREASURE_GRADES, nextRealmStep } from '@wuyu/shared';
import type { Claim, ClusterRuling, DeltaOp, Region, Scope, Source, TreasureGrade } from '@wuyu/shared';
import { itemGradeCeiling, orderedPair } from '../state/read/index.ts';
import type { Pace, StoredEntity } from '../state/read/index.ts';

type ItemRule = { grade: TreasureGrade; natal?: boolean; stackable?: boolean };
const text = z.string().min(1);
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pair = (a: string, b: string) => orderedPair(a, b).join('|');

export function claimEntityIds(op: DeltaOp): string[] {
  if (op.op === 'life.end') return [op.target ?? 'player'];
  if ('target' in op) return [op.target];
  if (op.op === 'relation.step') return [op.a, op.b];
  if (op.op === 'bond.add') return [op.bond.a, op.bond.b];
  if (op.op === 'pact.open') return [op.counterparty];
  return [];
}

/** Resource identity is derived from the trusted catalog, never from a model's suggested keys. */
export function resourceKeys(op: DeltaOp, item: (id: string) => ItemRule | undefined): string[] {
  const ent = (id: string, field: string) => 'ent:' + id + ':' + field;
  const inventory = (owner: string, id: string) => {
    const rule = item(id);
    return rule?.stackable && !rule.natal ? 'inv:' + owner + ':' + id : 'item:' + id + ':owner';
  };
  switch (op.op) {
    case 'location.move': return [ent(op.target, 'loc')];
    case 'realm.set': return [ent(op.target, 'realm')];
    case 'life.end': return [ent(op.target ?? 'player', 'alive')];
    case 'mood.shift': return [ent(op.target, 'mood')];
    case 'item.add': return [inventory(op.target, op.item.id)];
    case 'item.remove': return [inventory(op.target, op.itemId)];
    case 'overlay.set': return ['lore:' + op.loreId + ':' + op.field];
    case 'flag.set': return ['flag:' + op.key];
    case 'relation.step': return ['rel:' + pair(op.a, op.b)];
    case 'bond.add': return ['bond:' + pair(op.bond.a, op.bond.b) + '|' + op.bond.kind];
    case 'pact.open': case 'pact.settle': return ['pact:' + op.id];
    case 'art.learn': return [ent(op.target, 'art:' + op.artId)];
    case 'lore.evolve': return ['lore:' + op.loreId + ':dynamic'];
    case 'scene.shift': case 'entity.spawn': case 'time.advance': return [];
  }
}

export const RankedClaimSchema = ClaimSchema.extend({
  issuer: SeasonScopeIdSchema, area: ScopeIdSchema, priority: z.int().min(1).max(4), needsConfirmation: z.boolean(),
});
export type RankedClaim = z.infer<typeof RankedClaimSchema>;
export const SeasonClusterSchema = z.strictObject({
  id: text, scope: ScopeIdSchema, areas: z.array(ScopeIdSchema),
  claims: z.array(RankedClaimSchema), fixed: z.array(text), choices: z.array(text),
  ruling: ClusterRulingSchema.optional(),
});
export type SeasonCluster = z.infer<typeof SeasonClusterSchema>;
export const ClaimArbitrationSchema = z.strictObject({
  accepted: z.array(RankedClaimSchema), rejected: ClusterRulingSchema.shape.rejected, clusters: z.array(SeasonClusterSchema),
});
export type ClaimArbitration = z.infer<typeof ClaimArbitrationSchema>;

export interface ClaimEnvironment {
  scopes: ReadonlyMap<string, Scope>;
  area(scope: string): string;
  actor(id: string): StoredEntity | undefined;
  members(scope: string): ReadonlySet<string>;
  land(scope: string): ReadonlySet<string>;
  lore(id: string): { region: Region; scope: string } | undefined;
  canMoveTo(id: string): boolean;
  item(id: string): ItemRule | undefined;
  owners(id: string): readonly string[];
  pace: Pace;
  cooldown(id: string, op: Extract<DeltaOp, { op: 'realm.set' }>): boolean;
  playerLifeEnded: boolean;
  frozen: ReadonlySet<string>;
  prohibitions: ReadonlySet<string>;
}

const validFlag = (key: string) => /^[a-zA-Z0-9_.:-]{1,100}$/u.test(key)
  && !['__proto__', 'prototype', 'constructor'].includes(key) && !key.startsWith('secret.');
const inArea = (scope: string, child: string, scopes: ReadonlyMap<string, Scope>): boolean => {
  let cursor: string | null = child;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    if (cursor === scope) return true;
    seen.add(cursor);
    cursor = scopes.get(cursor)?.parent ?? null;
  }
  return scope === 'heaven';
};

function permission(issuer: string, op: DeltaOp, env: ClaimEnvironment): number {
  if (!(DELTA_POLICY[op.op] as readonly Source[]).includes('season_sim')) return 0;
  if (issuer.startsWith('actor:')) {
    const id = issuer.slice(6);
    return SCOPE_POLICY.actor(id, op) ? 3 : 0;
  }
  const scope = env.scopes.get(issuer);
  if (scope?.kind === 'location') return SCOPE_POLICY.location(scope.lore_id ?? '', op) ? 1 : 0;
  if (scope?.kind === 'faction') return SCOPE_POLICY.faction(scope.lore_id ?? '', op,
    { members: env.members(issuer), lands: env.land(issuer) }) ? 1 : 0;
  if (issuer !== 'heaven' && scope?.level !== 1) return 0;
  const area = (child: string) => inArea(issuer, child, env.scopes);
  switch (op.op) {
    case 'realm.set': case 'life.end':
      if (!area(env.area('actor:' + (op.target ?? 'player')))) return 0;
      break;
    case 'mood.shift':
      if (op.target === 'player' || !area(env.area('actor:' + op.target))) return 0;
      break;
    case 'overlay.set': {
      const row = env.lore(op.loreId);
      if (!row || !area(row.scope)) return 0;
      // Use the paced/confirmable operations for personal fields, not a world overlay loophole.
      if (op.field === 'realm' || op.field === 'alive') return 0;
      break;
    }
    case 'flag.set':
      if (issuer !== 'heaven' && ![...env.scopes.values()].some((s) => area(s.id)
          && [s.id, s.lore_id].some((id) => id && op.key.startsWith('scope.' + id + '.')))) return 0;
      break;
    case 'entity.spawn':
      if (issuer !== 'heaven' && (scope?.region !== op.draft.region || env.area(issuer) !== issuer)) return 0;
      break;
    case 'bond.add':
      if ([op.bond.a, op.bond.b].includes('player') || !claimEntityIds(op).every((id) => area(env.area('actor:' + id)))) return 0;
      break;
    default: return 0;
  }
  return issuer === 'heaven' ? 4 : 2;
}

function paceDenial(op: DeltaOp, env: ClaimEnvironment): string | undefined {
  if (claimEntityIds(op).some((id) => {
    const actor = env.actor(id);
    return actor?.id !== id || actor.state.alive === false;
  })) return 'unknown_or_inactive_entity';
  switch (op.op) {
    case 'location.move': return env.canMoveTo(op.to) ? undefined : 'unknown_location';
    case 'realm.set': {
      const state = env.actor(op.target)!.state;
      const next = nextRealmStep(state.realm, state.realmPhase);
      if (op.target === 'player') return 'player_realm_requires_judge';
      if (!next || next.major !== op.to || next.phase !== op.phase) return 'realm_not_adjacent';
      return env.cooldown(op.target, op) ? 'attempt_cooldown' : undefined;
    }
    case 'life.end': return (!op.target || op.target === 'player') && env.playerLifeEnded ? 'life_already_ended' : undefined;
    case 'item.add': {
      const item = env.item(op.item.id);
      if (!item) return 'unknown_item_grade';
      if ((op.item.grade && op.item.grade !== item.grade) || (op.item.natal && !item.natal)) return 'item_grade_does_not_match_catalog';
      const { realm, realmPhase, items } = env.actor(op.target)!.state;
      const cap = itemGradeCeiling(env.pace, realm, realmPhase);
      if (item.grade === 'zhenjie' || !cap || TREASURE_GRADES.indexOf(item.grade) > TREASURE_GRADES.indexOf(cap)) return 'pace_item_grade';
      if ((!item.stackable || item.natal) && op.item.count !== 1) return 'unique_item_count';
      if (!Number.isSafeInteger((items.find(({ id }) => id === op.item.id)?.count ?? 0) + op.item.count)) return 'item_count_overflow';
      return undefined;
    }
    case 'item.remove': return env.actor(op.target)!.state.items.some(({ id }) => id === op.itemId) ? undefined : 'missing_item';
    case 'relation.step': return op.a === op.b ? 'relation_to_self' : undefined;
    case 'bond.add': return op.bond.a === op.bond.b ? 'bond_to_self' : undefined;
    case 'overlay.set':
      if (!env.lore(op.loreId)) return 'unknown_overlay_lore';
      if (op.field === 'location_id' && !env.canMoveTo(op.value)) return 'unknown_overlay_location';
      if (op.field === 'faction_id' && op.value && env.lore(op.value)?.scope !== 'faction:' + op.value) return 'unknown_overlay_faction';
      return undefined;
    case 'flag.set': return validFlag(op.key) ? undefined : 'invalid_flag_key';
    default: return undefined;
  }
}

function rank(claim: Claim, issuer: string, env: ClaimEnvironment): RankedClaim | string {
  const priority = permission(issuer, claim.op, env);
  if (!priority) return 'scope_or_source_forbidden';
  const keys = resourceKeys(claim.op, env.item);
  const candidate = { ...claim, keys, issuer, area: env.area(issuer), priority,
    needsConfirmation: (claim.op.op === 'realm.set' || claim.op.op === 'life.end') && !issuer.startsWith('actor:') };
  if (exclusive(candidate).some((key) => env.frozen.has(key))) return 'frozen_front_ruling';
  if (issuer !== 'heaven' && keys.some((key) => env.prohibitions.has(key))) return 'tiandao_constraint';
  const denial = paceDenial(claim.op, env);
  if (denial) return denial;
  return candidate;
}

const unitOf = (claim: Pick<Claim, 'id' | 'atomicGroup'>) => claim.atomicGroup ? 'group:' + claim.atomicGroup : 'claim:' + claim.id;
function exclusive(claim: RankedClaim) {
  if (claim.op.op === 'relation.step' || claim.op.op === 'bond.add' || claim.op.op === 'entity.spawn'
      || (claim.op.op === 'item.add' && claim.keys[0]?.startsWith('inv:'))) return [];
  return claim.keys;
}
function grouped<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row), prior = out.get(k);
    if (prior) prior.push(row);
    else out.set(k, [row]);
  }
  return out;
}

function unitDenial(rows: readonly RankedClaim[], env: ClaimEnvironment): string | undefined {
  for (const [key, same] of grouped(rows.flatMap((row) => exclusive(row).map((key) => ({ key, row }))), (x) => x.key)) {
    const add = same.filter(({ row }) => row.op.op === 'item.add');
    const remove = same.filter(({ row }) => row.op.op === 'item.remove');
    if (key.startsWith('item:') && add.length === 1) {
      const op = add[0]!.row.op as Extract<DeltaOp, { op: 'item.add' }>;
      const owners = env.owners(op.item.id);
      if (owners.some((owner) => !remove.some(({ row }) => row.op.op === 'item.remove' && row.op.target === owner))) {
        return 'unique_item_owned';
      }
      if (same.length <= 2 && remove.length <= 1) continue;
    }
    if (same.length > 1) return 'atomic_group_internal_conflict';
  }
  return undefined;
}

/** Union by size, with path compression. A multi-key unit cannot be split by an arbitrator. */
function components<T>(rows: readonly T[], keys: (row: T) => readonly string[]): T[][] {
  const parents = rows.map((_, i) => i);
  const sizes = rows.map(() => 1);
  const first = new Map<string, number>();
  function root(i: number) {
    while (i !== parents[i]) {
      parents[i] = parents[parents[i]!]!;
      i = parents[i]!;
    }
    return i;
  }
  for (const [i, row] of rows.entries()) for (const key of keys(row)) {
    const previous = first.get(key);
    if (previous === undefined) { first.set(key, i); continue; }
    let a = root(i), b = root(previous);
    if (a === b) continue;
    if (sizes[a]! < sizes[b]!) [a, b] = [b, a];
    parents[b] = a;
    sizes[a] = sizes[a]! + sizes[b]!;
  }
  const out = new Map<number, T[]>();
  for (const [i, row] of rows.entries()) {
    const m = root(i);
    if (!out.has(m)) out.set(m, []);
    out.get(m)!.push(row);
  }
  return [...out.values()];
}

function ancestors(scope: string, tree: ReadonlyMap<string, Scope>) {
  const chain = new Set<string>();
  for (let cursor: string | null = scope; cursor && !chain.has(cursor); cursor = tree.get(cursor)?.parent ?? null) chain.add(cursor);
  chain.add('heaven');
  return [...chain];
}
function clusterArea(areas: string[], tree: ReadonlyMap<string, Scope>) {
  return ancestors(areas[0] ?? 'heaven', tree).find((id) => areas.every((area) => ancestors(area, tree).includes(id))) ?? 'heaven';
}

type Unit = { rows: RankedClaim[]; keys: string[]; priority: number; issuer: string };
const units = (rows: readonly RankedClaim[]): Unit[] => [...grouped(rows, unitOf).values()].map((rows) => ({
  rows, keys: [...new Set(rows.flatMap(exclusive))], priority: Math.min(...rows.map(({ priority }) => priority)), issuer: rows[0]!.issuer,
}));
function greedy(available: readonly Unit[]): string[] {
  const taken = new Set<string>();
  return available.flatMap((unit) => {
    if (unit.keys.some((key) => taken.has(key))) return [];
    unit.keys.forEach((key) => taken.add(key));
    return unit.rows.map(({ id }) => id);
  });
}
function aiTie(rows: readonly Unit[]) {
  const seen = new Map<string, { issuer: string; effect: string }[]>();
  for (const { keys, issuer, rows: claims } of rows) for (const key of keys) {
    if (key.endsWith(':mood') && key.startsWith('ent:')) continue;
    const effect = JSON.stringify(claims.filter((claim) => exclusive(claim).includes(key)).map(({ op }) => {
      if (op.op === 'item.add') return [op.op, op.target, op.item.id, op.item.count];
      if (op.op === 'item.remove') return [op.op, op.target, op.itemId];
      return op;
    }));
    const earlier = seen.get(key) ?? [];
    if (earlier.some((prior) => prior.issuer !== issuer && prior.effect !== effect)) return true;
    seen.set(key, [...earlier, { issuer, effect }]);
  }
  return false;
}
function partition(rows: readonly RankedClaim[]) {
  const fixed: string[] = [], choices: string[] = [];
  const reserved = new Set<string>();
  const all = units(rows);
  for (let priority = 4; priority >= 1; priority--) {
    const available = all.filter((u) => u.priority === priority && !u.keys.some((key) => reserved.has(key)));
    for (const competing of components(available, (unit) => unit.keys)) {
      if (aiTie(competing)) {
        choices.push(...competing.flatMap(({ rows }) => rows.map(({ id }) => id)));
        for (const { keys } of competing) keys.forEach((key) => reserved.add(key));
      } else {
        const winners = new Set(greedy(competing));
        fixed.push(...winners);
        for (const unit of competing) if (unit.rows.some(({ id }) => winners.has(id))) unit.keys.forEach((key) => reserved.add(key));
      }
    }
  }
  return { fixed, choices };
}
function rulingFor(cluster: SeasonCluster, picked: string[], amended: Claim[] = [],
  reasons: ReadonlyMap<string, string> = new Map()): ClusterRuling {
  const winners = new Set([...cluster.fixed, ...picked]);
  return { accepted: cluster.claims.filter(({ id }) => winners.has(id)).map(({ id }) => id),
    rejected: cluster.claims.filter(({ id }) => !winners.has(id)).map(({ id }) => ({
      id, reason: reasons.get(id) ?? 'deterministic_priority',
    })), amended };
}
export function deterministicRuling(cluster: SeasonCluster): ClusterRuling {
  const choices = new Set(cluster.choices);
  return rulingFor(cluster, greedy(units(cluster.claims.filter(({ id }) => choices.has(id)))));
}

export function planClaims(reports: readonly { scope: string; claims: readonly Claim[] }[], env: ClaimEnvironment): ClaimArbitration {
  const rejected: ClaimArbitration['rejected'] = [], valid: RankedClaim[] = [];
  for (const { scope, claims } of reports) {
    const counts = grouped(claims, ({ id }) => id);
    const stamped = claims.map((claim): Claim => ({ ...claim, id: scope + '/' + claim.id,
      ...(claim.atomicGroup ? { atomicGroup: scope + '/' + claim.atomicGroup } : {}) }));
    for (const rows of grouped(stamped, unitOf).values()) {
      const ranked = rows.map((claim) => (counts.get(claim.id.slice(scope.length + 1))?.length ?? 0) > 1
        ? 'duplicate_claim_id' : rank(claim, scope, env));
      const denial = ranked.find((result) => typeof result === 'string') ?? unitDenial(ranked as RankedClaim[], env);
      if (denial) rejected.push(...rows.map(({ id }) => ({ id, reason: denial })));
      else valid.push(...ranked as RankedClaim[]);
    }
  }
  valid.sort((a, b) => compare(a.id, b.id));
  const accepted: RankedClaim[] = [], clusters: SeasonCluster[] = [];
  for (const claims of components(valid, (claim) => [...exclusive(claim), unitOf(claim)])) {
    const groups = units(claims);
    if (groups.length === 1) { accepted.push(...claims); continue; }
    const areas = [...new Set(claims.flatMap(({ area, op }) => [
      area, ...claimEntityIds(op).map((id) => env.area('actor:' + id)),
      ...(op.op === 'overlay.set' ? [env.lore(op.loreId)?.scope ?? area] : []),
    ]).map((id) => env.area(id)))].sort(compare);
    const cluster: SeasonCluster = { id: digest(claims.map(({ id }) => id)).slice(0, 8), scope: clusterArea(areas, env.scopes),
      areas, claims, ...partition(claims) };
    if (cluster.choices.length === 0) cluster.ruling = deterministicRuling(cluster);
    clusters.push(cluster);
  }
  return { accepted, rejected, clusters };
}

/** Models can choose only the unresolved alternatives, never widen scope, authority or resource keys. */
export function validateRuling(cluster: SeasonCluster, proposed: ClusterRuling, env: ClaimEnvironment): ClusterRuling {
  const choices = new Set(cluster.choices);
  const byId = new Map(cluster.claims.map((claim) => [claim.id, claim]));
  const amended = new Map<string, RankedClaim>();
  const approved = new Set([...proposed.accepted, ...proposed.amended.map(({ id }) => id)]);
  const reasons = new Map(proposed.rejected.map(({ id, reason }) => [id, reason]));
  const fixed = new Set(cluster.fixed);
  const invalid = () => new Error('invalid_cluster_ruling');
  if ([...approved, ...reasons.keys()].some((id) => !byId.has(id))
      || [...fixed].some((id) => reasons.has(id))
      || [...approved].some((id) => (!choices.has(id) && !fixed.has(id)) || reasons.has(id))
      || [...choices].some((id) => !approved.has(id) && !reasons.has(id))) throw invalid();
  for (const patch of proposed.amended) {
    const old = byId.get(patch.id)!;
    if (!choices.has(patch.id) || amended.has(patch.id) || old.op.op !== patch.op.op || old.atomicGroup !== patch.atomicGroup) throw invalid();
    const checked = rank(patch, old.issuer, env);
    if (typeof checked === 'string' || JSON.stringify(checked.keys) !== JSON.stringify(old.keys)
        || JSON.stringify(claimEntityIds(checked.op)) !== JSON.stringify(claimEntityIds(old.op))) throw invalid();
    amended.set(patch.id, checked);
  }
  const taken = new Set<string>();
  for (const unit of units(cluster.claims.map((claim) => amended.get(claim.id) ?? claim))) {
    const selected = unit.rows.filter(({ id }) => approved.has(id) || fixed.has(id));
    if (!selected.length) continue;
    if (selected.length !== unit.rows.length || unitDenial(selected, env) || unit.keys.some((key) => taken.has(key))) throw invalid();
    unit.keys.forEach((key) => taken.add(key));
  }
  return rulingFor(cluster, [...approved], [...amended.values()].map(({ issuer: _, area: _area, priority: _rank, needsConfirmation: _confirmation, ...claim }) => claim), reasons);
}

export function resolvedClaims(plan: ClaimArbitration, rulings: ReadonlyMap<string, { ruling: ClusterRuling; confirmed: boolean }>) {
  const accepted = plan.accepted.map((claim) => ({ claim, confirmed: false }));
  for (const cluster of plan.clusters) {
    const resolved = rulings.get(cluster.id);
    const ruling = cluster.ruling ?? resolved?.ruling;
    if (!ruling) continue;
    const ids = new Set(ruling.accepted);
    const amended = new Map(ruling.amended.map((claim) => [claim.id, claim]));
    for (const claim of cluster.claims) if (ids.has(claim.id)) {
      accepted.push({ claim: { ...claim, ...amended.get(claim.id) }, confirmed: resolved?.confirmed === true && cluster.choices.includes(claim.id) });
    }
  }
  return accepted.sort((a, b) => compare(a.claim.id, b.claim.id));
}

/** Fold only after vetoes and atomic-group validation. Relation changes commute even at a ladder endpoint. */
export function foldClaims(rows: readonly RankedClaim[]): DeltaOp[] {
  const relations = new Map<string, { op: Extract<DeltaOp, { op: 'relation.step' }>; net: number }>();
  const bonds = new Set<string>();
  const removals: DeltaOp[] = [], rest: DeltaOp[] = [];
  for (const { op, keys } of rows) {
    if (op.op === 'relation.step') {
      const key = keys[0]!;
      const r = relations.get(key) ?? { op, net: 0 };
      r.net += op.dir;
      relations.set(key, r);
    } else if (op.op === 'bond.add') {
      if (!bonds.has(keys[0]!)) rest.push(op);
      bonds.add(keys[0]!);
    } else if (op.op === 'item.remove') removals.push(op);
    else rest.push(op);
  }
  for (const { op, net } of relations.values()) for (let n = 0; n < Math.min(Math.abs(net), 2); n++) {
    rest.push({ ...op, dir: net > 0 ? 1 : -1 });
  }
  return [...removals, ...rest];
}

/** A veto or missing required confirmation on one leg rejects the entire atomic group. */
export function approvedClaims(rows: ReturnType<typeof resolvedClaims>, vetoes: ReadonlySet<string>, confirmations: ReadonlySet<string>) {
  const denied = new Set(rows.filter(({ claim, confirmed }) => vetoes.has(claim.id)
    || (claim.needsConfirmation && !confirmed && !confirmations.has(claim.id))).map(({ claim }) => unitOf(claim)));
  return rows.map(({ claim }) => claim).filter((claim) => !denied.has(unitOf(claim)));
}
