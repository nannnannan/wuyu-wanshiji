import type { PathNode } from '@wuyu/shared';
import type { ProfileSpec } from '../profiles/index.ts';

export interface RawTurn { key: string; nodes: PathNode[] }

export function groupTurns(path: readonly PathNode[]): RawTurn[] {
  const groups: RawTurn[] = [];
  for (const node of path) {
    if (node.role === 'system_note') continue;
    if (node.role === 'user' || !groups.length) groups.push({ key: node.id, nodes: [] });
    groups.at(-1)!.nodes.push(node);
  }
  return groups;
}

export function staircaseStart(turnCount: number, max = 14, chunk = 4): number {
  if (turnCount <= max) return 0;
  return Math.ceil((turnCount - max) / chunk) * chunk;
}

export function planHistory(spec: ProfileSpec, path: readonly PathNode[], thread: readonly PathNode[] = []) {
  const policy = spec.history;
  const turns = groupTurns(path);
  if (policy.mode === 'none') return { turns: [], stableKey: undefined, before: undefined, floor: 0 };
  if (policy.mode === 'thread') {
    return { turns: thread.filter((node) => node.role !== 'system_note').slice(-policy.limit).map((node) => ({
      key: node.id, nodes: [node],
    })), stableKey: undefined, before: undefined, floor: 0 };
  }
  if (policy.mode === 'recent') return { turns: turns.slice(-policy.limit), stableKey: undefined, before: undefined, floor: 0 };
  const start = staircaseStart(turns.length, policy.max, policy.chunk);
  const kept = turns.slice(start);
  return { turns: kept, stableKey: kept[Math.min(kept.length, policy.min) - 1]?.key, before: kept[0]?.key, floor: 4 };
}
