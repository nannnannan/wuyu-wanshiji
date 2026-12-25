import type { Candidate, ChannelHit, ContextConfig, ContextRequest, Granularity, ReadSnapshot } from '@wuyu/shared';
import {
  compareText, DEFAULT_RERANK_TOP_K, DEFAULT_VECTOR_BRIDGE_FACTOR, EDGE_CONTAINER_REL, EDGE_DIR_OUT,
  EDGE_MULTIHOP_OK, EDGE_RUMOR_OK, EDGE_VEC_BRIDGE, normalizeKey, requestRerank, requestVector,
} from '../../domain/lore/read/index.ts';
import type { Bindings, EntryLite, LoreReranker, LoreView, RerankOutcome, VectorOutcome, VectorRecall } from '../../domain/lore/read/index.ts';
import { Timings } from '../inspector/index.ts';
import { getProfile } from '../profiles/index.ts';
import type { ProfileSpec } from '../profiles/index.ts';
import { applyGates, calendarMatches, contextRegion, isNpc, profileAllows, publicReferenceAllowed, seedDraw, stickyActive, visibilityCap } from './gates.ts';
import type { GateInput } from './gates.ts';
import { keywordMatches, matchesPrimaryTitle, matchesSecondary, matchesSpeaker, phrasesForFts } from './keywords.ts';
import type { KeywordEvidence } from './keywords.ts';
import { activePath, activeTiming, buildScanBuffer, currentInput, EXPOSURE_WINDOW } from './path.ts';
import type { ScanSegment } from './path.ts';

export { contextRegion, inactiveOverlay, isCanon, isNpc, publicReferenceAllowed, realmName, seedDraw } from './gates.ts';
export { phrasesForFts } from './keywords.ts';
export { activePath, buildScanBuffer, currentInput } from './path.ts';
export { relationFactor } from '../../domain/lore/read/index.ts';

export interface ActivationCandidate extends Candidate {
  cooling?: boolean;
  entry: EntryLite;
  allowed: boolean;
  maxGranularity: Granularity;
  primary: boolean;
  sceneBound: boolean;
  sticky: boolean;
  reason?: string;
}
type GroupDecision = { key: string; winner: string; rule: 'override' | 'score' | 'seeded_weighted'; losers: string[] };
export interface ActivationResult {
  ranked: ActivationCandidate[];
  candidates: ActivationCandidate[];
  groups: GroupDecision[];
  vector: VectorOutcome['status'];
  rerank?: RerankOutcome['status'];
}
export type ActivationTuning = Pick<ContextConfig, 'vectorTimeoutMs' | 'vectorSeedMinCosine'
  | 'graphMaxHops' | 'graphDamping' | 'graphDegreeAlpha' | 'exposureHalfLifeTurns'
  | 'rerankTopK' | 'rerankTimeoutMs' | 'rerankInstruction' | 'vectorBridgeFactor'>;
export function activationTuning(config: ContextConfig): ActivationTuning {
  const { vectorTimeoutMs, vectorSeedMinCosine, graphMaxHops, graphDamping, graphDegreeAlpha, exposureHalfLifeTurns,
    rerankTopK, rerankTimeoutMs, rerankInstruction, vectorBridgeFactor } = config;
  return { vectorTimeoutMs, vectorSeedMinCosine, graphMaxHops, graphDamping, graphDegreeAlpha, exposureHalfLifeTurns,
    rerankTopK, rerankTimeoutMs, rerankInstruction, vectorBridgeFactor };
}
export interface ActivationOptions extends ActivationTuning {
  vector?: VectorRecall;
  frozenVector?: VectorOutcome;
  reranker?: LoreReranker;
  frozenRerank?: RerankOutcome;
  timings?: Timings;
  /** Read-side facts from the chosen turn, never inferred from dialogue or the public arc names. */
  activeArcSourceRefs?: readonly string[];
  sceneEntered?: boolean;
}

const channelTier = { constant: 0, bound: 0, keyword: 1, relation: 2, vec_bridge: 2, recursion: 2, fts: 3, vector: 3 } as const;
const channelWeight = { constant: 1, bound: 1, keyword: 1, relation: 0.6, vec_bridge: 0.42, recursion: 0.5, fts: 0.4, vector: 0.5 } as const;
const channels = Object.keys(channelWeight) as ChannelHit['channel'][];
const tiers = [0, 1, 2, 3] as const;

const byScore = (a: ActivationCandidate, b: ActivationCandidate): number => b.score - a.score || compareText(a.id, b.id);
const byRank = (a: ActivationCandidate, b: ActivationCandidate): number => a.tier - b.tier || byScore(a, b);
const importance = { S: 0.15, A: 0.05, B: 0 } as const;

function rank(rows: ActivationCandidate[], affinity: (entry: EntryLite) => number,
  adjustment?: (row: ActivationCandidate) => number): ActivationCandidate[] {
  for (const row of rows) row.score = 0;
  for (const tier of tiers) {
    const layer = rows.filter((row) => row.tier === tier);
    for (const channel of channels) {
      const ranked = layer.flatMap((row) => {
        let raw = -Infinity;
        for (const hit of row.hits) if (hit.channel === channel) raw = Math.max(raw, hit.raw);
        return Number.isFinite(raw) ? [{ row, raw }] : [];
      });
      ranked.sort((a, b) => b.raw - a.raw
        || Number(b.row.source === 'dynamic') - Number(a.row.source === 'dynamic')
        || compareText(a.row.id, b.row.id));
      ranked.forEach(({ row }, i) => { row.score += channelWeight[channel] / (61 + i); });
    }
  }
  for (const row of rows) row.score = (row.score * (1 + importance[row.entry.importance])
    + 0.002 * row.entry.priority + (row.sticky ? 0.10 : 0)) * affinity(row.entry) * (adjustment?.(row) ?? 1);
  return rows.sort(byRank);
}

const RERANK_PROMOTE_SCORE = 0.75;
const RERANK_NOISE_CEIL = 0.05;

function applyRerank(rows: ActivationCandidate[], scores: ReadonlyMap<string, number>,
  convergence: (row: ActivationCandidate) => number): ActivationCandidate[] {
  for (const row of rows) {
    const raw = scores.get(row.id);
    if (row.tier === 0 || raw === undefined) continue;
    const s = Math.max(0, Math.min(1, raw));
    const baseScore = row.score;
    const protectedCard = row.primary || row.sticky;
    const converged = convergence(row) > 1;
    const hasCausalGraph = converged || row.hits.some(({ channel }) => channel === 'relation');

    let fused: number;
    if (s < RERANK_NOISE_CEIL) {
      const t = s / RERANK_NOISE_CEIL;
      const suppressed = baseScore * (0.15 + 0.40125 * t) + 0.011 * t;
      const causalFloor = hasCausalGraph ? baseScore * (converged ? 0.78 : 0.62) : 0;
      fused = Math.max(causalFloor, suppressed);
      if (!protectedCard && !hasCausalGraph && row.tier === 1) row.tier = 3;
    } else {
      fused = baseScore * (0.475 + 1.525 * s) + 0.22 * s;
      if (s >= RERANK_PROMOTE_SCORE && row.tier > 1) row.tier = 1;
    }

    if (protectedCard) row.tier = 1;
    row.score = protectedCard ? Math.max(baseScore, fused) : fused;
  }
  return rows.sort(byRank);
}

function resolveGroups(rows: ActivationCandidate[], seed: number, convergence: (row: ActivationCandidate) => number): GroupDecision[] {
  const groups = new Map<string, ActivationCandidate[]>();
  for (const row of rows) {
    if (!row.group) continue;
    const group = groups.get(row.group);
    if (group) group.push(row);
    else groups.set(row.group, [row]);
  }
  const result: GroupDecision[] = [];
  for (const [key, entries] of [...groups].sort(([a], [b]) => compareText(a, b))) {
    if (entries.length < 2) continue;
    const overrides = entries.filter(({ entry }) => entry.group_override === 1)
      .sort((a, b) => b.entry.group_priority - a.entry.group_priority || byScore(a, b));
    entries.sort(byScore);
    let winner = overrides[0] ?? entries[0]!;
    let rule: GroupDecision['rule'] = overrides.length ? 'override' : 'score';
    if (!overrides.length) {
      const evidence = convergence(winner);
      // Only equally corroborated near-ties can take a proven lead back to the lottery.
      const close = entries.filter((entry) => winner.score - entry.score < 0.05
        && (evidence === 1 || convergence(entry) >= evidence));
      if (close.length > 1) {
        rule = 'seeded_weighted';
        close.sort((a, b) => compareText(a.id, b.id));
        let roll = seedDraw(seed, key) * close.reduce((sum, row) => sum + row.entry.group_weight, 0);
        for (const row of close) {
          roll -= row.entry.group_weight;
          winner = row;
          if (roll < 0) break;
        }
      }
    }
    const losers = entries.filter((entry) => entry !== winner).sort((a, b) => compareText(a.id, b.id));
    result.push({ key, winner: winner.id, rule, losers: losers.map(({ id }) => id) });
    for (const row of losers) {
      row.allowed = false;
      row.reason = 'group_' + rule + ':' + winner.id;
    }
  }
  return result;
}

function bindingFor(req: ContextRequest, snap: ReadSnapshot, profile: ProfileSpec): Bindings {
  const { scene, clock } = snap.state;
  switch (profile.binding) {
    case 'solo': return { npcIds: req.focus?.npcId ? [req.focus.npcId] : [] };
    case 'batch': return { npcIds: req.focus?.entryIds ?? scene.npcIds };
    case 'region': return { regionFactions: contextRegion(req, snap, profile), season: clock.season, solarTerm: clock.solarTerm };
    case 'none': return {};
    case 'scene': return {
      locationId: scene.locationId, npcIds: scene.npcIds,
      season: clock.season, solarTerm: clock.solarTerm, eventIds: snap.activeEventIds ?? [],
      ...(snap.playerFactionId ? { factionId: snap.playerFactionId } : {}),
    };
  }
}

function scopeAffinity(entry: EntryLite, scene: ReadSnapshot['state']['scene'], scopeMembers: ReadonlySet<string>,
  factions: ReadonlySet<string>, buffer: readonly ScanSegment[]): number {
  if (entry.region === 'global') return 1;
  if (scene.locationId !== null && (entry.location_id === scene.locationId || scopeMembers.has(entry.id))) return 1.35;
  if (entry.faction_id !== null && factions.has(entry.faction_id)) return 1.25;
  if (scene.locationId !== null && entry.region === scene.region && entry.location_id !== null
    && !matchesPrimaryTitle(entry, buffer)) return 0.55;
  return 1;
}

const isRumor = (entry: EntryLite) => entry.category === 'rumor_lore' || entry.category === 'canon_prv';
const isCalendar = (entry: EntryLite) => entry.category === 'calendar_custom' || entry.category === 'secret_realm';
const autoEligible = (entry: EntryLite, input: GateInput) => entry.activation !== 'manual' && entry.activation !== 'vector_only'
  && publicReferenceAllowed(entry, input.req, input.snap, input.profile, input.view);

const protectedBindings = new Set(['location', 'scene_npc', 'focus_npc', 'focus_entry', 'learned_art',
  'player_faction', 'active_event', 'active_arc', 'open_commitment', 'open_memory_hook']);
function exposureFactor(row: ActivationCandidate, input: GateInput, halfLife: number): number {
  const record = input.timing.records.get(row.id);
  if (!record?.recentExposures || row.sticky || row.primary || row.hits.some(({ channel, detail }) =>
    channel === 'constant' || (channel === 'bound' && protectedBindings.has(detail)))) return 1;
  const age = input.timing.current - record.latest.turn;
  const rounds = input.snap.preset?.summary.entryCooldownRounds ?? EXPOSURE_WINDOW;
  if (age < 1 || age > rounds) return 1;
  if (input.snap.preset) row.cooling = true;
  return Math.max(0.25, (1 - 0.55 * 2 ** (-(age - 1) / halfLife)) * 0.88 ** (record.recentExposures - 1));
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

function coprimeStep(modulus: number, draw: number): number {
  if (modulus <= 2) return 1;
  let step = 1 + Math.floor(draw * (modulus - 1));
  while (gcd(step, modulus) !== 1) step = step % (modulus - 1) + 1;
  return step;
}

function drawRumors(input: GateInput, local: ReadonlySet<string>, entered: boolean): string[] {
  const { snap, req, view, timing } = input;
  const { region, locationId, id } = snap.state.scene;
  if (locationId === null && !id) return [];
  if (!entered && timing.completed % 3 !== 0) return [];
  const key = 'rumor:' + region + ':' + (id ?? locationId) + ':' + (snap.state.scene.subLocation ?? '');
  const count = 1 + Math.floor(seedDraw(req.seed, key + ':count') * 2);
  const eligible = view.rumors(region).filter((id) => {
    const entry = view.get(id);
    return !!entry && (entry.location_id === null || local.has(id)) && autoEligible(entry, input)
      // Ambient hearsay must not make an unrelated locked arc a source for the adjudicator.
      && (!entry.has_secret || view.secretUnlocked(id, snap, req.profile)) && applyGates(entry, false, input).allowed;
  }).sort(compareText);
  const fresh: string[] = [];
  const stale: { id: string; last: number }[] = [];
  for (const id of eligible) {
    const last = timing.records.get(id)?.latest.turn;
    if (last !== undefined && timing.current - last <= 12) stale.push({ id, last });
    else fresh.push(id);
  }
  const drawn: string[] = [];
  if (timing.completed < 3 || entered) {
    for (let remaining = fresh.length; remaining && drawn.length < count; remaining--) {
      const i = Math.floor(seedDraw(req.seed, key + ':' + remaining) * remaining);
      drawn.push(fresh[i]!);
      fresh[i] = fresh[remaining - 1]!;
    }
  } else if (fresh.length) {
    const anchor = timing.branchAnchor ?? req.saveId;
    const cycle = key + ':cycle:' + anchor + (req.genType === 'swipe' ? ':' + req.seed : '');
    const m = Math.floor(timing.completed / 3);
    const step = coprimeStep(fresh.length, seedDraw(0, cycle + ':step'));
    const phase = Math.floor(seedDraw(0, cycle + ':phase') * fresh.length);
    for (let j = 0; j < Math.min(count, fresh.length); j++) drawn.push(fresh[(phase + (2 * m + j) * step) % fresh.length]!);
  }
  if (drawn.length < count) for (const { id } of stale.sort((a, b) => a.last - b.last || compareText(a.id, b.id))) {
    drawn.push(id);
    if (drawn.length === count) break;
  }
  return drawn;
}

function evaluate(row: ActivationCandidate, input: GateInput): void {
  const result = applyGates(row.entry, row.primary, input);
  row.gates = result.gates;
  row.allowed = result.allowed;
  row.sticky = result.sticky;
  row.maxGranularity = row.recursionDepth > 0 ? 1 : result.maxGranularity;
  if (!row.allowed) {
    row.reason = row.gates.find((gate) => !gate.pass && gate.gate !== 'secret')?.reason ?? 'gate';
  }
}

type GraphSeed = { id: string; score: number; origin: string };
type Trail = { node: number; from: number; root: number; flow: number; origin: string; enteredViaContainer: boolean };
type EmitRelation = (id: string, flow: number, detail: string, origins: string | Iterable<string>, passive: boolean, bridge?: boolean) => void;
const containerCategories = new Set(['location_city', 'sect_force', 'canon_geo', 'canon_fac']);
const MIN_FLOW = 0.025;
const FRONTIER_LIMIT = 24;
const canSeed = (row: Pick<ActivationCandidate, 'allowed' | 'maxGranularity' | 'gates'>) => row.allowed && row.maxGranularity >= 2
  && !row.gates.some(({ gate, pass }) => gate === 'secret' && !pass);

function diffuseRelations(input: GateInput, options: ActivationTuning, seeds: readonly GraphSeed[],
  scoped: readonly GraphSeed[], rumors: readonly GraphSeed[], directPlaceId: string | null, emit: EmitRelation): void {
  const { view, req, snap, profile } = input;
  const graph = view.graph;
  const { offsets, targets, flags, weights, relFactors, rels } = graph;
  const hops = options.graphMaxHops ?? 2;
  const gamma = options.graphDamping ?? 0.55;
  const alpha = options.graphDegreeAlpha ?? 0.5;
  const bridgeFactor = options.vectorBridgeFactor ?? DEFAULT_VECTOR_BRIDGE_FACTOR;
  const publicRef = (entry: EntryLite) => publicReferenceAllowed(entry, req, snap, profile, view);
  const eligibleTarget = (id: string) => {
    const entry = view.get(id);
    return entry?.source === 'master' && entry.status === 'canon'
      && entry.activation !== 'manual' && entry.activation !== 'vector_only' ? entry : undefined;
  };
  const label = (edge: number, fromId: string) => rels[edge]! + (flags[edge]! & EDGE_DIR_OUT ? '←' : '→') + fromId;
  let frontier: Trail[] = [];
  function firstHop(seed: GraphSeed, lane: '' | 'scope_ring:' | 'rumor_draw:', allowBridge: boolean) {
    const from = graph.nodeIndex(seed.id);
    if (from < 0) return;
    const degree = graph.degree(from);
    const relief = lane === 'rumor_draw:' || degree <= 4 || alpha === 0 ? 1
      : alpha === 0.5 ? 2 * graph.invSqrtDegree(from) : (4 / degree) ** alpha;
    const bDegree = graph.bridgeDegree(from);
    const bRelief = bDegree <= 4 || alpha === 0 ? 1 : (4 / bDegree) ** alpha;
    for (let i = offsets[from]!; i < offsets[from + 1]!; i++) {
      const node = targets[i]!;
      const edgeFlags = flags[i]!;
      if (node === from) continue;
      if (edgeFlags & EDGE_VEC_BRIDGE) {
        if (!allowBridge || bridgeFactor <= 0) continue;
        const id = graph.nodeId(node);
        const entry = eligibleTarget(id);
        if (!entry || !publicRef(entry)) continue;
        const baseFlow = bridgeFactor === DEFAULT_VECTOR_BRIDGE_FACTOR
          ? graph.firstHopFlow(i, seed.score)
          : (graph.firstHopFlow(i, seed.score) / DEFAULT_VECTOR_BRIDGE_FACTOR) * bridgeFactor;
        const flow = baseFlow * bRelief;
        if (flow <= 0) continue;
        emit(id, flow, lane + label(i, seed.id), 'vec_bridge:' + seed.origin, true, true);
        continue;
      }
      if (lane === 'rumor_draw:' && !(edgeFlags & EDGE_RUMOR_OK)) continue;
      const id = graph.nodeId(node);
      const entry = eligibleTarget(id);
      if (!entry || (lane && !publicRef(entry))) continue;
      const flow = graph.firstHopFlow(i, seed.score) * relief;
      emit(id, flow, lane + label(i, seed.id), seed.origin, lane === 'rumor_draw:');
      if (!lane && hops > 1 && flow >= MIN_FLOW && (edgeFlags & EDGE_MULTIHOP_OK)) {
        frontier.push({ node, from, root: from, flow, origin: seed.origin, enteredViaContainer: !!(edgeFlags & EDGE_CONTAINER_REL) });
      }
    }
  }
  for (const seed of seeds) firstHop(seed, '', true);
  for (const seed of scoped) firstHop(seed, 'scope_ring:', seed.id === directPlaceId);
  for (const seed of rumors) firstHop(seed, 'rumor_draw:', false);
  if (!frontier.length) return;

  const bridgeGates = new Map<number, EntryLite | false>();
  function bridge(node: number): EntryLite | false {
    const prior = bridgeGates.get(node);
    if (prior !== undefined) return prior;
    const entry = eligibleTarget(graph.nodeId(node));
    let allowed: EntryLite | false = false;
    if (entry && publicRef(entry)) {
      if (canSeed(applyGates(entry, false, input))) allowed = entry;
    }
    bridgeGates.set(node, allowed);
    return allowed;
  }

  const best = new Map<number, Map<string, { flow: number; detail: string }>>();
  for (let hop = 2; hop <= hops && frontier.length; hop++) {
    // The bucket holds the strongest route for each origin/bridge/entry direction. A non-container
    // entrance remains eligible even if a stronger container entrance to the same node was found.
    const dedup = new Set<string>();
    frontier.sort((a, b) => b.flow - a.flow || a.node - b.node || compareText(a.origin, b.origin) || a.from - b.from);
    const next: Trail[] = [];
    let used = 0;
    for (const trail of frontier) {
      const { node: from, root, origin } = trail;
      const entry = bridge(from);
      if (!entry) continue;
      const key = from + '/' + origin + '/' + Number(trail.enteredViaContainer);
      if (dedup.has(key)) continue;
      dedup.add(key);
      if (++used > FRONTIER_LIMIT) break;
      const restrictContainer = trail.enteredViaContainer && containerCategories.has(entry.category);
      const relief = alpha === 0 ? 1 : alpha === 0.5 ? graph.invSqrtDegree(from) : 1 / graph.degree(from) ** alpha;
      const budget = trail.flow * gamma;
      for (let i = offsets[from]!; i < offsets[from + 1]!; i++) {
        const edgeFlags = flags[i]!;
        const node = targets[i]!;
        if (node === from || node === root || node === trail.from || !(edgeFlags & EDGE_MULTIHOP_OK)
          || (restrictContainer && (edgeFlags & EDGE_CONTAINER_REL))) continue;
        const flow = budget * weights[i]! * relFactors[i]! * relief;
        if (flow < MIN_FLOW) continue;
        const target = eligibleTarget(graph.nodeId(node));
        if (!target || !publicRef(target)) continue;
        let origins = best.get(node);
        if (!origins) best.set(node, origins = new Map());
        if (flow > (origins.get(origin)?.flow ?? 0)) origins.set(origin, { flow, detail: 'ppr_h' + hop + ':' + label(i, entry.id) });
        if (hop < hops) next.push({ node, from, root, origin, flow, enteredViaContainer: !!(edgeFlags & EDGE_CONTAINER_REL) });
      }
    }
    frontier = next;
  }
  for (const [node, origins] of best) {
    let flow = 0;
    let top = { flow: 0, detail: '' };
    for (const hit of origins.values()) {
      flow += hit.flow;
      if (hit.flow > top.flow) top = hit;
    }
    // An aggregate hit preserves the legacy relation lane; each origin still informs final ranking.
    emit(graph.nodeId(node), flow, top.detail, origins.keys(), true);
  }
}

export async function activate(
  req: ContextRequest, snap: ReadSnapshot, view: LoreView, options: ActivationOptions = {},
): Promise<ActivationResult> {
  const timings = options.timings ?? new Timings();
  const profile = getProfile(req.profile, req.subProfile);
  if (req.headNodeId !== snap.headNodeId || snap.loreRevision !== view.revision) throw new Error('Context snapshot does not match the requested head or lore revision');
  view.assertRevision();
  const path = activePath(snap);
  const input = currentInput(req, snap);
  const hasChannel = (channel: ChannelHit['channel']) =>
    channel !== 'recursion' && channel !== 'vec_bridge' && profile.channels.includes(channel);
  const buffer = timings.run('scan', () => buildScanBuffer(input, path));
  const normalized = buffer.map((segment) => ({ ...segment, text: normalizeKey(segment.text) }));
  const gateInput: GateInput = { req, snap, profile, view, timing: activeTiming(snap, path) };
  const { scene, clock } = snap.state;
  const foreground = req.profile === 'narrator' || req.profile === 'steward.scene';
  const place = profile.binding === 'scene' ? scene.locationId : null;
  const members = new Set(place === null ? [] : view.scopeMembers('location:' + place).map(({ lore_id }) => lore_id));
  const local = new Set([...members, ...(place === null ? [] : view.atLocation(place))]);
  const factions = new Set<string>();
  if (profile.binding === 'scene') {
    if (snap.playerFactionId) factions.add(snap.playerFactionId);
    for (const id of scene.npcIds) {
      const faction = view.get(id)?.faction_id;
      if (faction) factions.add(faction);
    }
  }
  const affinities = new Map<string, number>();
  const affinity = (entry: EntryLite) => {
    if (profile.binding !== 'scene') return 1;
    const existing = affinities.get(entry.id);
    if (existing !== undefined) return existing;
    const score = scopeAffinity(entry, scene, members, factions, normalized);
    affinities.set(entry.id, score);
    return score;
  };
  const originalRoots = new Set<string>();
  const hookRoots = new Set<string>();
  const ringRoots = new Set<string>();
  const drawnRumors = new Set<string>();
  const candidates = new Map<string, ActivationCandidate>();
  const originSets = new Map<string, Set<string>>();
  const sceneOrigin = 'scene:' + (place ?? scene.region);
  const recordOrigin = (id: string, origin: string) => {
    const known = originSets.get(id);
    if (known) known.add(origin);
    else originSets.set(id, new Set([origin]));
  };
  const convergence = (row: ActivationCandidate) => {
    const rawOrigins = originSets.get(row.id);
    if (!rawOrigins || rawOrigins.size === 0 || row.hits.every(({ channel }) => channel === 'constant')) return 1;
    let count = rawOrigins.size;
    if (row.hits.some(({ channel }) => channel === 'vec_bridge')) {
      // Collapse all vector-family origins (direct vector hits, vec:* seeds, and vec_bridge arrivals)
      // into a single slot so vector -> vec_bridge never self-inflates multi-source convergence.
      let nonVec = 0;
      let hasVecFamily = row.hits.some(({ channel }) => channel === 'vector');
      for (const origin of rawOrigins) {
        if (origin.startsWith('vec:') || origin.startsWith('vec_bridge:')) hasVecFamily = true;
        else nonVec++;
      }
      count = nonVec + (hasVecFamily ? 1 : 0);
    }
    return count <= 1 ? 1 : 1 + 0.28 * Math.min(count - 1, 3);
  };
  const finalAdjustment = (row: ActivationCandidate) => convergence(row)
    * exposureFactor(row, gateInput, options.exposureHalfLifeTurns ?? 2.5);
  const available = () => [...candidates.values()].filter((row) => row.allowed);
  const add = (id: string, channel: ChannelHit['channel'] | 'sticky', raw: number, detail: string, flags: {
    sceneBound?: boolean; depth?: 1 | 2; passive?: boolean; weakKeyword?: boolean; origin?: string;
  } = {}) => {
    const entry = view.get(id);
    if (!entry) return undefined;
    let row = candidates.get(id);
    const tier = channel === 'sticky' ? 1 : flags.weakKeyword ? 3 : channelTier[channel];
    if (!row) {
      row = {
        id, entry, source: entry.source, category: entry.category, tier, score: 0, hits: [], gates: [],
        ...(entry.group_key === null ? {} : { group: entry.group_key }), recursionDepth: flags.depth ?? 0,
        allowed: true, maxGranularity: 3, primary: false, sceneBound: false, sticky: false,
      };
      candidates.set(id, row);
    } else if (tier < row.tier) row.tier = tier;
    if (channel !== 'sticky') row.hits.push({ channel, raw, detail });
    row.sceneBound ||= flags.sceneBound === true;
    if (flags.origin) recordOrigin(id, flags.origin);
    if (tier <= 1 && !flags.passive) originalRoots.add(id);
    return row;
  };

  // Schedule vector before synchronous recall; the provider boundary in L2 owns the deadline.
  const doneVector = timings.start('vector');
  const vec = !hasChannel('vector') ? Promise.resolve({ status: 'disabled', hits: [] } as const)
    : options.frozenVector ? Promise.resolve(options.frozenVector)
    : options.vector ? requestVector(options.vector, {
      text: [input, snap.sceneSummary].filter(Boolean).join('\n'),
      region: contextRegion(req, snap, profile), visibility: visibilityCap(req, snap, profile), profile: req.profile,
    }, view, options.vectorTimeoutMs)
    : Promise.resolve({ status: 'disabled', hits: [] } as const);
  const observedVector = vec.finally(doneVector);

  timings.run('constant', () => {
    if (hasChannel('constant')) for (const id of view.constants()) add(id, 'constant', 1, 'constant');
  });
  timings.run('bound', () => {
    if (hasChannel('bound')) {
      for (const { id, detail, scene: sceneBound } of view.bound(bindingFor(req, snap, profile))) {
        const entry = view.get(id);
        if (foreground && entry && isCalendar(entry) && /^(season|solar_term):/u.test(detail)
          && !calendarMatches(entry, clock.season, clock.solarTerm)) continue;
        const origin = detail === 'scene_npc' ? 'actor:' + id : detail.startsWith('npc:') ? 'actor:' + detail.slice(4)
          : detail === 'active_event' ? 'hook:' + id : detail.startsWith('event:') ? 'hook:' + detail.slice(6) : sceneOrigin;
        add(id, 'bound', 1, detail, { sceneBound, origin });
      }
      if (profile.binding === 'scene') {
        for (const id of new Set(req.focus?.entryIds ?? [])) add(id, 'bound', 1, 'focus_entry', { origin: 'hook:' + id });
        for (const { id } of snap.state.player.arts ?? []) add(id, 'bound', 1, 'learned_art');
        if (req.profile === 'tiandao_judge' && req.focus?.npcId) add(req.focus.npcId, 'bound', 1, 'focus_npc',
          { sceneBound: true, origin: 'actor:' + req.focus.npcId });
      }
    }
    if (!foreground) return;
    for (const id of drawRumors(gateInput, local, options.sceneEntered ?? false)) {
      if (add(id, 'bound', 0.9, 'rumor_draw', { passive: true, origin: 'rumor:' + id })) drawnRumors.add(id);
    }
    if (req.profile !== 'narrator') return;
    if (place) ringRoots.add(place);
    for (const id of local) {
      const entry = view.get(id);
      if (!entry || !autoEligible(entry, gateInput) || isRumor(entry)) continue;
      if (isCalendar(entry) && (entry.bind_json.seasons?.length || entry.bind_json.solarTerms?.length)
        && !calendarMatches(entry, clock.season, clock.solarTerm)) continue;
      ringRoots.add(id);
      if (id !== place) add(id, 'bound', members.has(id) ? 0.95 : 0.8, 'scope_ring',
        { sceneBound: true, passive: true, origin: sceneOrigin });
    }
    for (const id of view.calendar(scene.region, clock.season, clock.solarTerm)) {
      const entry = view.get(id);
      if (entry && calendarMatches(entry, clock.season, clock.solarTerm) && autoEligible(entry, gateInput)) {
        add(id, 'bound', 0.95, 'calendar', { passive: true, origin: sceneOrigin });
      }
    }
    const commitments = new Set<string>();
    for (const pact of snap.memory?.commitments ?? []) {
      if (pact.status !== 'open') continue;
      if (pact.locationId) commitments.add(pact.locationId);
      commitments.add(pact.counterparty);
    }
    // The branch projection only exposes hooks that are still unresolved (open or progressed).
    const hooks = (snap.memory?.hooks ?? []).flatMap(({ relatedIds }) => relatedIds);
    if (options.activeArcSourceRefs?.length || commitments.size || hooks.length) {
      const byEntity = new Map(Object.entries(snap.npcMeta ?? {}).flatMap(([id, meta]) => meta.entityId ? [[meta.entityId, id]] : []));
      for (const [refs, detail] of [[options.activeArcSourceRefs ?? [], 'active_arc'],
        [commitments, 'open_commitment'], [hooks, 'open_memory_hook']] as const) {
        for (const ref of new Set(refs)) {
          const entry = view.get(ref) ?? view.get(byEntity.get(ref) ?? '');
          if (entry && autoEligible(entry, gateInput)) {
            add(entry.id, 'bound', 0.95, detail, { passive: true, origin: 'hook:' + entry.id });
            hookRoots.add(entry.id);
          }
        }
      }
    }
  });
  timings.run('keyword', () => {
    if (!hasChannel('keyword')) return;
    for (const matched of keywordMatches(view, normalized, local, true)) {
      const entry = view.get(matched.id)!;
      const weak = matched.generic && !matchesPrimaryTitle(entry, normalized);
      const row = add(matched.id, 'keyword', matched.raw, matched.detail,
        { weakKeyword: weak, ...(!weak ? { origin: 'kw:' + matched.id } : {}) });
      if (row) row.primary ||= matched.primary;
    }
    for (const id of gateInput.timing.records.keys()) {
      const entry = view.get(id);
      if (entry && entry.activation !== 'manual' && stickyActive(entry, gateInput)) add(id, 'sticky', 0, '');
    }
  });
  timings.run('fts', () => {
    if (!hasChannel('fts')) return;
    const phrases = phrasesForFts(input);
    // Prefer a complete phrase to the n-grams generated from it. Otherwise a common
    // three-character fragment can rank nearly the entire library for an exact lookup.
    const exact = phrases.filter((phrase) => !phrases.some((longer) => longer.length > phrase.length && longer.includes(phrase)));
    const top = view.fts(exact);
    const hasExact = exact.length !== phrases.length && top.some(({ id }) => {
      const entry = view.get(id);
      return entry && matchesSpeaker(entry, buffer[0]!) && matchesSecondary(entry, normalized)
        && publicReferenceAllowed(entry, req, snap, profile, view);
    });
    for (const hit of hasExact || exact.length === phrases.length ? top : view.fts(phrases)) {
      const entry = view.get(hit.id);
      if (!entry || !matchesSpeaker(entry, buffer[0]!) || !matchesSecondary(entry, normalized)) continue;
      add(hit.id, 'fts', hit.raw, 'bm25');
    }
  });
  // Semantic matches join the graph before relation retrieval, but never become keyword-recursion roots.
  const vector = await observedVector;
  const vectorSeeds: Array<{ row: ActivationCandidate; raw: number }> = [];
  if (vector.status === 'ok') {
    const region = contextRegion(req, snap, profile);
    const limit = visibilityCap(req, snap, profile);
    const distinct = new Map<string, number>();
    for (const hit of vector.hits) {
      const entry = view.get(hit.id);
      if (!entry || entry.activation === 'manual' || !Number.isFinite(hit.raw) || hit.raw < 0.35 || hit.raw > 1
        || (entry.region !== region && entry.region !== 'global') || entry.realm_visibility > limit || !profileAllows(entry, req, profile)) continue;
      distinct.set(hit.id, Math.max(hit.raw, distinct.get(hit.id) ?? 0));
    }
    for (const [id, raw] of [...distinct].sort(([a, x], [b, y]) => y - x
      || Number(view.get(b)?.source === 'dynamic') - Number(view.get(a)?.source === 'dynamic')
      || compareText(a, b)).slice(0, 8)) {
      const row = add(id, 'vector', raw, 'cosine');
      if (row && raw >= (options.vectorSeedMinCosine ?? 0.45)) vectorSeeds.push({ row, raw });
    }
  }

  timings.run('relation', () => {
    if (!hasChannel('relation')) return;
    const roots = [...candidates.values()].filter((row) => {
      if ((!originalRoots.has(row.id) && !hookRoots.has(row.id)) || ringRoots.has(row.id)
        || view.graph.nodeIndex(row.id) < 0) return false;
      evaluate(row, gateInput);
      return canSeed(row);
    });
    const seeds: GraphSeed[] = rank(roots, affinity).sort(byScore).slice(0, 6).map(({ id, score }) =>
      ({ id, score, origin: originSets.get(id)?.values().next().value ?? 'root:' + id }));
    const seeded = new Set(seeds.map(({ id }) => id));
    if (req.profile === 'workshop_writer') for (const id of [...new Set(req.focus?.entryIds)].sort(compareText)) {
      if (seeds.length >= 6) break;
      if (seeded.has(id) || ringRoots.has(id) || view.graph.nodeIndex(id) < 0) continue;
      const entry = view.get(id);
      if (entry && publicReferenceAllowed(entry, req, snap, profile, view) && canSeed(applyGates(entry, false, gateInput))) {
        seeds.push({ id, score: 1, origin: 'hook:' + id });
        seeded.add(id);
      }
    }
    let count = 0;
    for (const { row, raw } of vectorSeeds) {
      if (seeded.has(row.id) || ringRoots.has(row.id) || view.graph.nodeIndex(row.id) < 0) continue;
      evaluate(row, gateInput);
      if (!canSeed(row)) continue;
      const origin = 'vec:' + row.id;
      recordOrigin(row.id, origin);
      seeds.push({ id: row.id, score: raw * 0.35 * affinity(row.entry), origin });
      if (++count === 4) break;
    }
    const scoped = [...ringRoots].flatMap((id) => {
      const row = candidates.get(id);
      if (!row || !autoEligible(row.entry, gateInput)) return [];
      evaluate(row, gateInput);
      return canSeed(row) ? [row] : [];
    });
    const rumors = [...drawnRumors].map((id) => ({ id, score: 0.9, origin: 'rumor:' + id }));
    diffuseRelations(gateInput, options, seeds, rank(scoped, affinity).map(({ id, score }) => ({ id, score, origin: sceneOrigin })),
      rumors, place, (id, flow, detail, origins, passive, bridge) => {
        if (!add(id, bridge ? 'vec_bridge' : 'relation', flow, detail, { passive })) return;
        if (typeof origins === 'string') recordOrigin(id, origins);
        else for (const origin of origins) recordOrigin(id, origin);
      });
  });

  timings.run('gates', () => {
    for (const row of candidates.values()) {
      evaluate(row, gateInput);
      if (ringRoots.has(row.id) && !originalRoots.has(row.id) && isNpc(row.entry)) row.maxGranularity = 1;
    }
  });
  timings.run('recursion', () => {
    if (!hasChannel('keyword')) return;
    let frontier = rank(available().filter((row) => originalRoots.has(row.id)), affinity);
    const delayed = new Map<string, KeywordEvidence>();
    for (const depth of [1, 2] as const) {
      const scan: ScanSegment[] = [];
      for (const row of frontier) {
        if (row.entry.recursion === 'no_further' || (row.recursionDepth === 0 && row.maxGranularity < 2)
          || !publicReferenceAllowed(row.entry, req, snap, profile, view)) continue;
        const body = view.publicBody(row.id);
        if (body) scan.push({ text: body, speaker: row.id, kind: 'lore', depth: 0 });
      }
      for (const hit of keywordMatches(view, scan, local)) {
        if (hit.generic) continue;
        const previous = delayed.get(hit.id);
        if (!previous || hit.raw > previous.raw) delayed.set(hit.id, hit);
      }
      const hits = [...delayed.values()].sort((a, b) => b.raw - a.raw || compareText(a.id, b.id));
      frontier = [];
      for (const hit of hits) {
        const entry = view.get(hit.id);
        if (!entry || candidates.has(hit.id) || entry.recursion === 'non_recursable') continue;
        if (depth === 1 && entry.recursion === 'delay_l2') continue;
        const row = add(hit.id, 'recursion', hit.raw * 0.5, hit.detail, { depth })!;
        evaluate(row, gateInput);
        if (row.allowed) {
          frontier.push(row);
          if (frontier.length === 8) break;
        }
      }
      // Only delay_l2 carries over from the layer-one scan. Other overflow is not a second hop.
      for (const id of delayed.keys()) if (view.get(id)?.recursion !== 'delay_l2') delayed.delete(id);
    }
  });
  const ordered = timings.run('rrf', () => rank(available(), affinity, finalAdjustment));
  const { reranker, frozenRerank } = options;
  let rerank: RerankOutcome['status'] | undefined;
  let scores: Map<string, number> | undefined;
  if (reranker || frozenRerank) {
    rerank = 'disabled';
    if (req.profile === 'narrator' && input.trim()) {
      const topK = options.rerankTopK ?? DEFAULT_RERANK_TOP_K;
      const dynamic = ordered.filter(({ tier }) => tier > 0);
      const seenSlice = new Set<string>();
      const slice: ActivationCandidate[] = [];
      const pushSlice = (row: ActivationCandidate) => {
        if (slice.length >= topK || seenSlice.has(row.id)) return;
        seenSlice.add(row.id);
        slice.push(row);
      };
      // Keep Tier 1 direct matches first, then reserve direct vector seeds before Tier 2 graph neighbors can crowd them out.
      for (const row of dynamic) if (row.tier === 1) pushSlice(row);
      for (const row of dynamic) if (row.hits.some((hit) => hit.channel === 'vector')) pushSlice(row);
      for (const row of dynamic) pushSlice(row);
      const stopRerank = timings.start('rerank');
      try {
        const outcome = frozenRerank ?? await requestRerank(reranker!, {
          text: [input.trim(), snap.sceneSummary?.trim()].filter(Boolean).join('\n'),
          candidateIds: slice.map(({ id }) => id),
          ...(options.rerankInstruction ? { instruction: options.rerankInstruction } : {}),
        }, view, options.rerankTimeoutMs);
        rerank = outcome.status;
        if (outcome.status === 'ok') {
          scores = new Map();
          for (const { id } of slice) {
            const score = outcome.scores[id];
            if (score !== undefined && Number.isFinite(score)) scores.set(id, score);
          }
        }
      } finally { stopRerank(); }
    }
  }
  const baseTiers = scores?.size ? new Map(ordered.map(({ id, tier }) => [id, tier])) : undefined;
  if (baseTiers && scores) applyRerank(ordered, scores, convergence);
  const groups = timings.run('groups', () => resolveGroups(ordered, req.seed, convergence));
  const ranked = groups.length ? timings.run('rrf', () => {
    const surviving = ordered.filter((row) => row.allowed);
    if (!baseTiers || !scores) return rank(surviving, affinity, finalAdjustment);
    // Recompute the fusion from the original tiers after group filtering, using the same provider scores.
    for (const row of surviving) row.tier = baseTiers.get(row.id)!;
    return applyRerank(rank(surviving, affinity, finalAdjustment), scores, convergence);
  }) : ordered;
  view.assertRevision();
  return { ranked, candidates: [...candidates.values()].sort(byRank), groups, vector: vector.status,
    ...(rerank === undefined ? {} : { rerank }) };
}
