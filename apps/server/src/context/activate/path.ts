import type { ContextRequest, PathNode, ReadSnapshot } from '@wuyu/shared';

export function activePath(snap: ReadSnapshot): readonly PathNode[] {
  if (!snap.path) {
    return snap.messages.flatMap((message, i) => message.kind === 'turn' ? [{
      id: message.nodeId ?? '@message:' + i, role: message.role === 'user' ? 'user' as const : 'narrator' as const,
      speaker: message.role === 'user' ? 'player' : null, contentCanon: message.text,
      summary: null, seasonIndex: snap.state.clock.seasonIndex,
    }] : []);
  }
  if (snap.path.length && snap.path.at(-1)?.id !== snap.headNodeId) throw new Error('Snapshot path does not end at the requested head');
  if (new Set(snap.path.map(({ id }) => id)).size !== snap.path.length) throw new Error('Snapshot path has duplicate nodes');
  if (!snap.currentUserNodeId) return snap.path;
  const current = snap.path.findIndex(({ id }) => id === snap.currentUserNodeId);
  if (snap.path[current]?.role !== 'user') throw new Error('Current user node is not on the snapshot path');
  return snap.path.slice(0, current);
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

type ActivationAge = { turn: number; season: number };

export function activeTiming(snap: ReadSnapshot, path: readonly PathNode[]) {
  const outputNodes = new Map(path.map((node, i) => [node.id, { node, i }]));
  let completed = 0;
  const userTurns = new Map<string, number>();
  for (const node of path) if (node.role === 'user') userTurns.set(node.id, ++completed);
  const byId = new Map<string, Map<number, number>>();
  for (const item of snap.turnActivations ?? []) {
    const turn = userTurns.get(item.userNodeId);
    const output = outputNodes.get(item.outputNodeId);
    if (turn === undefined || !output || output.node.role !== 'narrator' ||
      output.i <= (outputNodes.get(item.userNodeId)?.i ?? Infinity)) continue;
    if (!byId.has(item.loreId)) byId.set(item.loreId, new Map());
    const records = byId.get(item.loreId)!;
    records.set(turn, Math.max(records.get(turn) ?? 0, item.seasonIndex));
  }
  const current = completed + 1;
  const records = new Map<string, { latest: ActivationAge; streakStart: number }>();
  for (const [id, dates] of byId) {
    let latestTurn = 0;
    for (const turn of dates.keys()) if (turn > latestTurn) latestTurn = turn;
    let streakStart = latestTurn;
    while (dates.has(streakStart - 1)) streakStart--;
    records.set(id, { latest: { turn: latestTurn, season: dates.get(latestTurn)! }, streakStart });
  }
  return { current, completed, records };
}
