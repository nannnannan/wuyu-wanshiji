import type { ContextRequest, MemorySummary, PathNode, ReadSnapshot } from '@wuyu/shared';
import { compareText } from '../../domain/lore/read/index.ts';
import type { LoreView } from '../../domain/lore/read/index.ts';
import type { ActivationCandidate } from '../activate/index.ts';
import { contextRegion, publicReferenceAllowed } from '../activate/index.ts';
import type { ProfileSpec } from '../profiles/index.ts';

export interface MemoryLine { key: string; zone: 'Z2' | 'Z3a'; text: string; summaryId?: number; required?: boolean }

export function planMemory(
  req: ContextRequest, snap: ReadSnapshot, profile: ProfileSpec, view: LoreView,
  path: readonly PathNode[], windowStart: string | undefined, active: readonly ActivationCandidate[],
): MemoryLine[] {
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
  const result: MemoryLine[] = [];
  const includes = (section: ProfileSpec['memory'][number]) => profile.memory.includes(section);
  if (includes('bonds')) {
    for (const bond of [...(memory?.bonds ?? [])].sort((a, b) => a.id - b.id)) {
      const relevant = profile.binding === 'solo'
        ? (bond.a === 'player' && people.has(bond.b)) || (bond.b === 'player' && people.has(bond.a))
        : (people.has(bond.a) && (people.has(bond.b) || bond.b === 'player'))
          || (people.has(bond.b) && (people.has(bond.a) || bond.a === 'player'));
      if (relevant && safeId(bond.a) && safeId(bond.b) && (bond.sealed || onPath(bond.sourceNode))) {
        result.push({ key: 'bond:' + bond.id, zone: 'Z2', text: '永久羁绊：' + bond.summary + '\n', required: true });
      }
    }
  }
  if (includes('summaries')) {
    const season = snap.state.clock.seasonIndex;
    const eligible = (memory?.summaries ?? []).filter((summary) => onPath(summary.fromNode) && onPath(summary.toNode)
      && summary.seasonIndex <= season && (summary.owner === 'world' ||
        (profile.binding === 'solo' && (summary.owner === req.focus?.npcId || people.has(summary.owner)))));
    const activeIds = new Set(eligible.map(({ id }) => id));
    const valid = eligible.filter((summary) => summary.supersededBy === null || !activeIds.has(summary.supersededBy))
      .sort((a, b) => b.seasonIndex - a.seasonIndex || b.id - a.id);
    let selected: MemorySummary[];
    if (profile.id === 'season_director') {
      selected = valid.filter((summary) => summary.level === 1 && summary.seasonIndex === season);
    } else {
      const year = profile.binding === 'solo' ? [] : valid.filter((summary) => summary.level === 3).slice(0, 1);
      const quarter = valid.filter((summary) => summary.level === 2 && summary.seasonIndex >= season - 2 && summary.seasonIndex < season);
      const first = new Map<number, MemorySummary>();
      for (const summary of quarter) if (!first.has(summary.seasonIndex)) first.set(summary.seasonIndex, summary);
      const endBeforeWindow = windowStart === undefined ? -1 : positions.get(windowStart) ?? -1;
      const adjacent = profile.binding === 'solo' || endBeforeWindow <= 0 ? [] : valid.filter((summary) => {
        const end = summary.toNode === null ? undefined : positions.get(summary.toNode);
        return summary.level === 1 && end !== undefined && end < endBeforeWindow;
      }).sort((a, b) => positions.get(b.toNode!)! - positions.get(a.toNode!)! || b.id - a.id).slice(0, 1);
      selected = [...year, ...first.values(), ...adjacent];
    }
    for (const summary of selected) result.push({
      key: 'summary:' + summary.id, zone: 'Z3a', summaryId: summary.id,
      text: ['','场景摘要：', '季度摘要：', '一世摘要：'][summary.level]! + summary.text + '\n',
    });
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
      result.push({ key: 'fact:' + key, zone: 'Z3a', text: '事实：' + subject + '／' + predicate + '／' + object + '\n' });
    }
  }
  if (includes('episodes') && req.focus?.npcId && safeId(req.focus.npcId)) {
    for (const [i, episode] of (memory?.episodes ?? []).entries()) {
      if ((episode.owner === req.focus.npcId || episode.owner === snap.npcMeta?.[req.focus.npcId]?.entityId) && onPath(episode.nodeId)) {
        result.push({ key: 'episode:' + i, zone: 'Z3a', text: '道友情节记忆：' + episode.text + '\n' });
      }
    }
  }
  if (includes('chronicle')) {
    const region = contextRegion(req, snap, profile);
    for (const [i, record] of (memory?.chronicle ?? []).entries()) {
      if (record.seasonIndex === snap.state.clock.seasonIndex - 1 && record.region === region) {
        result.push({ key: 'chronicle:' + i, zone: 'Z3a', text: '上季天机录：' + record.text + '\n' });
      }
    }
  }
  for (const [section, label] of [['attempts', '尝试账本'], ['priorSteps', '上游推演']] as const) {
    if (!includes(section)) continue;
    for (const [i, text] of (memory?.[section] ?? []).entries()) {
      result.push({ key: section + ':' + i, zone: 'Z3a', text: label + '：' + text + '\n' });
    }
  }
  return result;
}
