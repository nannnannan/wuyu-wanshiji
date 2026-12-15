import type { ContextRequest, MemorySummary, PathNode, ReadSnapshot } from '@wuyu/shared';
import { absoluteWorldTime, worldTimeLabel } from '../../domain/clock/index.ts';
import type { TimeGranularity, WorldStamp } from '../../domain/clock/index.ts';
import type { LoreView } from '../../domain/lore/read/index.ts';
import type { ActivationCandidate } from '../activate/index.ts';
import { contextRegion, publicReferenceAllowed } from '../activate/index.ts';
import { chars, clipText, cutPublic } from '../budget/index.ts';
import type { ProfileSpec } from '../profiles/index.ts';

export interface MemoryLine { key: string; zone: 'Z2' | 'Z3a'; text: string; summaryId?: number; required?: boolean; queue?: string }
export interface MemoryNote { code: 'memory_index_truncated' | 'time_anomaly'; refs: string[] }

const MEMORY_INDEX_MAX = 12;
const ANCHOR_CHARS = 60;
const levels = { 1: '场', 2: '季', 3: '世' } as const;
const summaryKey = (summary: MemorySummary) => 'summary:' + summary.id;

export function planMemory(
  req: ContextRequest, snap: ReadSnapshot, profile: ProfileSpec, view: LoreView,
  path: readonly PathNode[], windowStart: string | undefined, active: readonly ActivationCandidate[],
): { lines: MemoryLine[]; notes: MemoryNote[] } {
  const memory = snap.memory;
  const positions = new Map(path.map((node, i) => [node.id, i]));
  const onPath = (id?: string | null) => id == null || positions.has(id);
  const safeId = (id: string) => {
    const entry = view.get(id);
    return !entry || publicReferenceAllowed(entry, req, snap, profile, view);
  };
  const scene = profile.binding === 'scene' ? [...snap.state.scene.npcIds, snap.state.scene.locationId] : [];
  const focus = new Set([...scene, req.focus?.npcId, ...(req.focus?.entryIds ?? []), ...(profile.id === 'narrator' ? [] : active)
    .filter((candidate) => candidate.tier <= 1).map(({ id }) => id)]
    .filter((id): id is string => !!id && safeId(id)));
  const people = new Set([...focus, ...[...focus].map((id) => snap.npcMeta?.[id]?.entityId).filter((id): id is string => !!id)]);
  const lines: MemoryLine[] = [];
  if (profile.id === 'narrator') for (const { slot, text, id } of memory?.managed?.entries ?? []) {
    lines.push({ key: slot + ':' + id, zone: 'Z3a', text, queue: 'memory_full' });
  }
  const notes: MemoryNote[] = [];
  const anomalies = new Set<string>();
  const now = snap.state.clock;
  const legacySeason = profile.id === 'season_director';
  const stampAt = (id: string | null, seasonIndex: number): WorldStamp => {
    // Legacy messages synthesized into a path don't carry real timestamps.
    const index = id === null ? undefined : positions.get(id);
    const node = snap.path && index !== undefined ? path[index] : undefined;
    return node ? { seasonIndex: node.seasonIndex,
      ...(node.dayInSeason === undefined ? {} : { dayInSeason: node.dayInSeason }),
      ...(node.shichen === undefined ? {} : { shichen: node.shichen }),
    } : { seasonIndex };
  };
  const label = (key: string, then: WorldStamp, granularity: TimeGranularity) => {
    const time = worldTimeLabel(now.eraName, now, then, granularity);
    if (time.anomaly) anomalies.add(key);
    return time;
  };
  const includes = (section: ProfileSpec['memory'][number]) => profile.memory.includes(section);
  if (includes('bonds')) {
    for (const bond of [...(memory?.bonds ?? [])].sort((a, b) => a.id - b.id)) {
      const relevant = profile.binding === 'solo'
        ? (bond.a === 'player' && people.has(bond.b)) || (bond.b === 'player' && people.has(bond.a))
        : (people.has(bond.a) && (people.has(bond.b) || bond.b === 'player'))
          || (people.has(bond.b) && (people.has(bond.a) || bond.a === 'player'));
      if (relevant && safeId(bond.a) && safeId(bond.b) && (bond.sealed || onPath(bond.sourceNode))) {
        const key = 'bond:' + bond.id;
        const time = bond.seasonIndex === undefined ? undefined : label(key, { seasonIndex: bond.seasonIndex }, 'season');
        const prefix = time ? '永久羁绊〔' + time.absolute + '·' + time.relative + '〕：' : '永久羁绊：';
        lines.push({ key, zone: 'Z2', text: prefix + bond.summary + '\n', required: true });
      }
    }
  }
  if (includes('summaries')) {
    const season = now.seasonIndex;
    const eligible = (memory?.summaries ?? []).filter((summary) => onPath(summary.fromNode) && onPath(summary.toNode)
      && summary.seasonIndex <= season && (summary.owner === 'world' ||
        (profile.binding === 'solo' && (summary.owner === req.focus?.npcId || people.has(summary.owner)))));
    const activeIds = new Set(eligible.map(({ id }) => id));
    const valid = eligible.filter((summary) => summary.supersededBy === null || !activeIds.has(summary.supersededBy))
      .sort((a, b) => b.seasonIndex - a.seasonIndex || b.id - a.id);
    let selected: MemorySummary[];
    if (legacySeason) {
      selected = valid.filter((summary) => summary.level === 1 && summary.seasonIndex === season);
    } else {
      const year = profile.binding === 'solo' ? [] : valid.filter((summary) => summary.level === 3).slice(0, 1);
      const quarter = valid.filter((summary) => summary.level === 2 && summary.seasonIndex >= season - 2 && summary.seasonIndex < season);
      const first = new Map<number, MemorySummary>();
      for (const summary of quarter) if (!first.has(summary.seasonIndex)) first.set(summary.seasonIndex, summary);
      const endBeforeWindow = windowStart === undefined ? -1 : positions.get(windowStart) ?? -1;
      const multiTurn = ({ fromNode, toNode }: MemorySummary) => fromNode !== null && toNode !== null
        && positions.get(toNode)! > positions.get(fromNode)! + 1;
      const adjacent = profile.binding === 'solo' || endBeforeWindow <= 0 ? [] : valid.filter((summary) => {
        const end = summary.toNode === null ? undefined : positions.get(summary.toNode);
        return summary.level === 1 && end !== undefined && end < endBeforeWindow;
      }).sort((a, b) => Number(multiTurn(b)) - Number(multiTurn(a))
        || positions.get(b.toNode!)! - positions.get(a.toNode!)! || b.id - a.id).slice(0, 1);
      selected = [...year, ...first.values(), ...adjacent];
    }
    const timeFor = (summary: MemorySummary) => label(summaryKey(summary), stampAt(summary.toNode, summary.seasonIndex), 'day');
    if (!legacySeason) {
      const full = new Set(selected.map(({ id }) => id));
      const entries = valid.filter((summary) => (summary.level !== 1 || full.has(summary.id))
        && (!full.has(summary.id) || chars(summary.text) > ANCHOR_CHARS));
      const max = profile.binding === 'solo' ? MEMORY_INDEX_MAX / 2 : MEMORY_INDEX_MAX;
      for (const summary of entries.slice(0, max)) {
        const time = timeFor(summary);
        const cut = cutPublic(summary.text, ANCHOR_CHARS);
        const anchor = chars(cut) < 20 ? clipText(summary.text, ANCHOR_CHARS) : cut;
        lines.push({ key: 'summary-index:' + summary.id, zone: 'Z3a', queue: 'memory_index',
          text: '忆M' + summary.id + '〔' + levels[summary.level] + '｜' + time.absolute + '｜' + time.relative + '〕' + anchor + '\n' });
      }
      if (entries.length > max) notes.push({ code: 'memory_index_truncated', refs: entries.slice(max).map(summaryKey) });
    }
    for (const summary of selected) {
      const prefix = legacySeason ? ['', '场景摘要：', '季度摘要：', '一世摘要：'][summary.level]!
        : '忆M' + summary.id + '·详〔' + timeFor(summary).relative + '〕：';
      lines.push({ key: summaryKey(summary), zone: 'Z3a', summaryId: summary.id,
        text: prefix + summary.text + '\n', ...(legacySeason ? {} : { queue: 'memory_full' }) });
    }
  }
  if (includes('facts')) {
    const facts = [...(memory?.facts ?? []), ...view.canonFacts([...focus, 'player'])];
    const seen = new Set<string>();
    for (const { subject, predicate, object, nodeId, entryId } of facts) {
      if (!onPath(nodeId) || !safeId(subject) || !safeId(object) || (entryId && !safeId(entryId))) continue;
      if (!focus.has(subject) && !focus.has(object) && !people.has(subject) && !people.has(object) &&
        subject !== 'player' && object !== 'player' && (!entryId || !focus.has(entryId)) && profile.id !== 'season_director') continue;
      const key = JSON.stringify([subject, predicate, object]);
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push({ key: 'fact:' + key, zone: 'Z3a', text: '事实：' + subject + '／' + predicate + '／' + object + '\n' });
    }
  }
  if (includes('episodes') && req.focus?.npcId && safeId(req.focus.npcId)) {
    for (const [i, episode] of (memory?.episodes ?? []).entries()) {
      if ((episode.owner === req.focus.npcId || episode.owner === snap.npcMeta?.[req.focus.npcId]?.entityId) && onPath(episode.nodeId)) {
        const key = 'episode:' + i;
        const time = episode.seasonIndex === undefined ? undefined : label(key, stampAt(episode.nodeId, episode.seasonIndex), 'day');
        const prefix = time ? '道友情节记忆〔' + time.relative + '〕：' : '道友情节记忆：';
        lines.push({ key, zone: 'Z3a', text: prefix + episode.text + '\n' });
      }
    }
  }
  if (includes('chronicle')) {
    const region = contextRegion(req, snap, profile);
    for (const [i, record] of (memory?.chronicle ?? []).entries()) {
      if (record.seasonIndex < now.seasonIndex && record.seasonIndex >= now.seasonIndex - 4 && record.region === region) {
        // Keep all existing season-director prompts byte-identical, including the regional sub-profile.
        const time = legacySeason ? '' : '〔' + absoluteWorldTime(now.eraName, record, 'day') + '〕';
        lines.push({ key: 'chronicle:' + i, zone: 'Z3a', text: (record.seasonIndex === now.seasonIndex - 1 ? '上季天机录' : '上年天机录') + time + '：' + record.text + '\n' });
      }
    }
  }
  for (const [section, label] of [['attempts', '尝试账本'], ['priorSteps', '上游推演']] as const) {
    if (!includes(section)) continue;
    for (const [i, text] of (memory?.[section] ?? []).entries()) {
      lines.push({ key: section + ':' + i, zone: 'Z3a', text: label + '：' + text + '\n' });
    }
  }
  if (anomalies.size) notes.push({ code: 'time_anomaly', refs: [...anomalies].sort() });
  return { lines, notes };
}
