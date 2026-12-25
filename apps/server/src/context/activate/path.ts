import type { ContextRequest, Granularity, PathNode, ReadSnapshot } from '@wuyu/shared';

export function activePath(snap: ReadSnapshot): readonly PathNode[] {
  if (!snap.path) {
    return snap.messages.flatMap((message, i) => message.kind === 'turn' ? [{
      id: message.nodeId ?? '@message:' + i, role: message.role === 'user' ? 'user' as const : 'narrator' as const,
      speaker: message.role === 'user' ? 'player' : null, contentCanon: message.text,
      summary: null, seasonIndex: snap.state.clock.seasonIndex,
    }] : []);
  }
  const nodes = snap.path;
  if (nodes.length && nodes.at(-1)?.id !== snap.headNodeId) throw new Error('Snapshot path does not end at the requested head');
  const seen = new Set<string>();
  let current = -1;
  for (let i = 0; i < nodes.length; i++) {
    const id = nodes[i]!.id;
    if (seen.has(id)) throw new Error('Snapshot path has duplicate nodes');
    seen.add(id);
    if (snap.currentUserNodeId && id === snap.currentUserNodeId) current = i;
  }
  if (!snap.currentUserNodeId) return nodes;
  if (nodes[current]?.role !== 'user') throw new Error('Current user node is not on the snapshot path');
  return nodes.slice(0, current);
}

export const currentInput = (req: ContextRequest, snap: ReadSnapshot): string => req.input
  ?? (snap.currentUserNodeId ? snap.path?.find(({ id }) => id === snap.currentUserNodeId)?.contentCanon : undefined) ?? '';

export interface ScanSegment { text: string; speaker: string | null; kind: 'player' | 'npc' | 'narration' | 'lore'; depth: number }

export function buildScanBuffer(input: string, path: readonly PathNode[], maxDepth = 12): ScanSegment[] {
  const buffer: ScanSegment[] = [{ text: input, speaker: 'player', kind: 'player', depth: 0 }];
  for (let i = path.length - 1; i >= 0 && buffer.length <= maxDepth; i--) {
    const node = path[i]!;
    if (node.role === 'system_note') continue;
    const kind = node.role === 'user' ? 'player' : node.speaker && node.speaker !== 'player' ? 'npc' : 'narration';
    buffer.push({ text: node.contentCanon, kind, speaker: node.speaker ?? (kind === 'player' ? 'player' : null), depth: buffer.length });
  }
  return buffer;
}

export const EXPOSURE_WINDOW = 8;
type Placed = { season: number; granularity: Granularity };
export interface TimingRecord {
  latest: Placed & { turn: number };
  streakStart: number;
  recentExposures: number;
}

export function activeTiming(snap: ReadSnapshot, path: readonly PathNode[]) {
  const nodeIndices = new Map<string, number>();
  let completed = 0;
  const userTurns = new Map<string, number>();
  for (let i = 0; i < path.length; i++) {
    const node = path[i]!;
    nodeIndices.set(node.id, i);
    if (node.role === 'user') userTurns.set(node.id, ++completed);
  }
  const byId = new Map<string, Map<number, Placed>>();
  const activations = snap.turnActivations;
  if (activations?.length) {
    for (let i = 0; i < activations.length; i++) {
      const item = activations[i]!;
      if (item.granularity === 0) continue;
      const turn = userTurns.get(item.userNodeId);
      const outputIndex = nodeIndices.get(item.outputNodeId);
      if (turn === undefined || outputIndex === undefined || path[outputIndex]!.role !== 'narrator'
        || outputIndex <= (nodeIndices.get(item.userNodeId) ?? Infinity)) continue;
      let records = byId.get(item.loreId);
      if (!records) byId.set(item.loreId, records = new Map());
      const prior = records.get(turn);
      if (!prior || item.seasonIndex > prior.season || (item.seasonIndex === prior.season && item.granularity > prior.granularity)) {
        records.set(turn, { season: item.seasonIndex, granularity: item.granularity });
      }
    }
  }
  const current = completed + 1;
  const records = new Map<string, TimingRecord>();
  for (const [id, dates] of byId) {
    let latestTurn = 0;
    let recentExposures = 0;
    for (const turn of dates.keys()) {
      if (turn > latestTurn) latestTurn = turn;
      if (turn >= current - EXPOSURE_WINDOW && turn < current) recentExposures++;
    }
    let streakStart = latestTurn;
    while (dates.has(streakStart - 1)) streakStart--;
    records.set(id, { latest: { turn: latestTurn, ...dates.get(latestTurn)! }, streakStart, recentExposures });
  }
  return { current, completed, records, branchAnchor: path[0]?.id };
}
