import type { Candidate, ChannelHit, ContextRequest, Granularity, ReadSnapshot } from '@wuyu/shared';
import { compareText, normalizeKey, requestVector } from '../../domain/lore/read/index.ts';
import type { Bindings, EntryLite, LoreView, VectorOutcome, VectorRecall } from '../../domain/lore/read/index.ts';
import { Timings } from '../inspector/index.ts';
import { getProfile } from '../profiles/index.ts';
import type { ProfileSpec } from '../profiles/index.ts';
import { applyGates, contextRegion, profileAllows, publicReferenceAllowed, seedDraw, stickyActive, visibilityCap } from './gates.ts';
import type { GateInput } from './gates.ts';
import { keywordMatches, matchesSecondary, matchesSpeaker, phrasesForFts } from './keywords.ts';
import type { KeywordEvidence } from './keywords.ts';
import { activePath, activeTiming, buildScanBuffer, currentInput } from './path.ts';
import type { ScanSegment } from './path.ts';

export { contextRegion, inactiveOverlay, isNpc, publicReferenceAllowed, realmName, seedDraw } from './gates.ts';
export { phrasesForFts } from './keywords.ts';
export { activePath, buildScanBuffer, currentInput } from './path.ts';

export interface ActivationCandidate extends Candidate {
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
}
export interface ActivationOptions {
  vector?: VectorRecall;
  frozenVector?: VectorOutcome;
  timings?: Timings;
}

const channelTier = { constant: 0, bound: 0, keyword: 1, relation: 2, recursion: 2, fts: 3, vector: 3 } as const;
const channelWeight = { constant: 1, bound: 1, keyword: 1, relation: 0.6, recursion: 0.5, fts: 0.4, vector: 0.5 } as const;
const channels = Object.keys(channelWeight) as ChannelHit['channel'][];
const tiers = [0, 1, 2, 3] as const;

const byScore = (a: ActivationCandidate, b: ActivationCandidate): number => b.score - a.score || compareText(a.id, b.id);
const byRank = (a: ActivationCandidate, b: ActivationCandidate): number => a.tier - b.tier || byScore(a, b);
const importance = { S: 0.15, A: 0.05, B: 0 } as const;

function rank(rows: ActivationCandidate[]): ActivationCandidate[] {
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
  for (const row of rows) row.score = row.score * (1 + importance[row.entry.importance]) + 0.002 * row.entry.priority + (row.sticky ? 0.10 : 0);
  return rows.sort(byRank);
}

function resolveGroups(rows: ActivationCandidate[], seed: number): GroupDecision[] {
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
      const close = entries.filter((entry) => winner.score - entry.score < 0.05);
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

function relationFactor(rel: string): number {
  if (['master_of', 'disciple_of', 'daolv', 'sworn', 'rival'].includes(rel)) return 1;
  if (['member_of', 'located_in', 'belongs_to', 'faction_of'].includes(rel)) return 0.7;
  return 0.6;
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

export async function activate(
  req: ContextRequest, snap: ReadSnapshot, view: LoreView, options: ActivationOptions = {},
): Promise<ActivationResult> {
  const timings = options.timings ?? new Timings();
  const profile = getProfile(req.profile, req.subProfile);
  if (req.headNodeId !== snap.headNodeId || snap.loreRevision !== view.revision) throw new Error('Context snapshot does not match the requested head or lore revision');
  view.assertRevision();
  const path = activePath(snap);
  const input = currentInput(req, snap);
  const hasChannel = (channel: ChannelHit['channel']) => channel !== 'recursion' && profile.channels.includes(channel);
  const buffer = timings.run('scan', () => buildScanBuffer(input, path));
  const gateInput: GateInput = { req, snap, profile, view, timing: activeTiming(snap, path) };
  const candidates = new Map<string, ActivationCandidate>();
  const available = () => [...candidates.values()].filter((row) => row.allowed);
  const add = (id: string, channel: ChannelHit['channel'] | 'sticky', raw: number, detail: string, sceneBound = false, depth: 0 | 1 | 2 = 0) => {
    const entry = view.get(id);
    if (!entry) return undefined;
    let row = candidates.get(id);
    const tier = channel === 'sticky' ? 1 : channelTier[channel];
    if (!row) {
      row = {
        id, entry, source: entry.source, category: entry.category, tier, score: 0, hits: [], gates: [],
        ...(entry.group_key === null ? {} : { group: entry.group_key }), recursionDepth: depth,
        allowed: true, maxGranularity: 3, primary: false, sceneBound: false, sticky: false,
      };
      candidates.set(id, row);
    } else if (tier < row.tier) row.tier = tier;
    if (channel !== 'sticky') row.hits.push({ channel, raw, detail });
    row.sceneBound ||= sceneBound;
    return row;
  };

  // Schedule vector before synchronous recall; the provider boundary in L2 owns the deadline.
  const doneVector = timings.start('vector');
  const vec = !hasChannel('vector') ? Promise.resolve({ status: 'disabled', hits: [] } as const)
    : options.frozenVector ? Promise.resolve(options.frozenVector)
    : options.vector ? requestVector(options.vector, {
      text: [input, snap.sceneSummary].filter(Boolean).join('\n'),
      region: contextRegion(req, snap, profile), visibility: visibilityCap(req, snap, profile), profile: req.profile,
    }, view)
    : Promise.resolve({ status: 'disabled', hits: [] } as const);
  const observedVector = vec.finally(doneVector);

  timings.run('constant', () => {
    if (hasChannel('constant')) for (const id of view.constants()) add(id, 'constant', 1, 'constant');
  });
  timings.run('bound', () => {
    if (!hasChannel('bound')) return;
    for (const { id, detail, scene } of view.bound(bindingFor(req, snap, profile))) add(id, 'bound', 1, detail, scene);
    if (profile.binding === 'scene') {
      for (const id of new Set(req.focus?.entryIds ?? [])) add(id, 'bound', 1, 'focus_entry', false);
      if (req.profile === 'tiandao_judge' && req.focus?.npcId) add(req.focus.npcId, 'bound', 1, 'focus_npc', true);
    }
  });
  timings.run('keyword', () => {
    if (!hasChannel('keyword')) return;
    for (const matched of keywordMatches(view, buffer)) {
      const row = add(matched.id, 'keyword', matched.raw, matched.detail);
      if (row) row.primary ||= matched.primary;
    }
    for (const id of gateInput.timing.records.keys()) {
      const entry = view.get(id);
      if (entry && entry.activation !== 'manual' && stickyActive(entry, gateInput)) add(id, 'sticky', 0, '');
    }
  });
  timings.run('fts', () => {
    if (!hasChannel('fts')) return;
    const normalized = buffer.map((segment) => ({ ...segment, text: normalizeKey(segment.text) }));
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
  timings.run('relation', () => {
    if (!hasChannel('relation')) return;
    const roots = [...candidates.values()].filter((row) => {
      if (row.tier > 1) return false;
      evaluate(row, gateInput); // An invisible source must not lead to publicly visible clues.
      return row.allowed && row.maxGranularity >= 2;
    });
    rank(roots);
    const seeds = roots.sort(byScore).slice(0, 6).map(({ id, score }) => ({ id, score }));
    if (req.profile === 'workshop_writer') {
      for (const id of [...new Set(req.focus?.entryIds)].sort(compareText)) {
        const entry = view.get(id);
        if (seeds.length >= 6) break;
        if (entry && publicReferenceAllowed(entry, req, snap, profile, view)) seeds.push({ id, score: 1 });
      }
    }
    for (const seed of seeds) {
      for (const edge of view.relations(seed.id, ['index', 'public'])) {
        const target = view.get(edge.id);
        if (!target || edge.id === seed.id || target.activation === 'manual' || target.activation === 'vector_only') continue;
        add(edge.id, 'relation', seed.score * edge.weight * relationFactor(edge.rel),
          edge.rel + (edge.direction === 'out' ? '←' : '→') + seed.id);
      }
    }
  });
  const vector = await observedVector;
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
    for (const [id, raw] of [...distinct].sort(([a, x], [b, y]) => y - x || compareText(a, b)).slice(0, 8)) add(id, 'vector', raw, 'cosine');
  }

  timings.run('gates', () => { for (const row of candidates.values()) evaluate(row, gateInput); });
  timings.run('recursion', () => {
    if (!hasChannel('keyword')) return;
    let frontier = rank(available().filter((row) => row.tier <= 1));
    const delayed = new Map<string, KeywordEvidence>();
    for (const depth of [1, 2] as const) {
      const scan: ScanSegment[] = [];
      for (const row of frontier) {
        if (row.entry.recursion === 'no_further' || (row.recursionDepth === 0 && row.maxGranularity < 2)
          || !publicReferenceAllowed(row.entry, req, snap, profile, view)) continue;
        const body = view.publicBody(row.id);
        if (body) scan.push({ text: body, speaker: row.id, kind: 'lore', depth: 0 });
      }
      for (const hit of keywordMatches(view, scan)) {
        const previous = delayed.get(hit.id);
        if (!previous || hit.raw > previous.raw) delayed.set(hit.id, hit);
      }
      const hits = [...delayed.values()].sort((a, b) => b.raw - a.raw || compareText(a.id, b.id));
      frontier = [];
      for (const hit of hits) {
        const entry = view.get(hit.id);
        if (!entry || candidates.has(hit.id) || entry.recursion === 'non_recursable') continue;
        if (depth === 1 && entry.recursion === 'delay_l2') continue;
        const row = add(hit.id, 'recursion', hit.raw * 0.5, hit.detail, false, depth)!;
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
  const groups = timings.run('groups', () => resolveGroups(rank(available()), req.seed));
  const ranked = timings.run('rrf', () => rank(available()));
  view.assertRevision();
  return { ranked, candidates: [...candidates.values()].sort(byRank), groups, vector: vector.status };
}
