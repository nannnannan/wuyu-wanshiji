import type { CanonicalMessage, PathNode } from '@wuyu/shared';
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

export function staircaseStart(turnCount: number, max = Infinity, chunk = 4): number {
  if (turnCount <= max) return 0;
  return Math.ceil((turnCount - max) / chunk) * chunk;
}

export function planHistory(spec: ProfileSpec, path: readonly PathNode[], thread: readonly PathNode[] = [], floor = 4) {
  const policy = spec.history;
  const turns = groupTurns(path);
  if (policy.mode === 'none') return { turns: [], stableKey: undefined, before: undefined, floor: 0 };
  if (policy.mode === 'thread') {
    return { turns: thread.filter((node) => node.role !== 'system_note').map((node) => ({
      key: node.id, nodes: [node],
    })), stableKey: undefined, before: undefined, floor: 0 };
  }
  if (policy.mode === 'recent') return { turns: turns.slice(-policy.limit), stableKey: undefined, before: undefined, floor: 0 };
  // BP3 advances only on completed chunks. No history slides out until the actual window fills.
  const anchor = Math.floor(turns.length / policy.chunk) * policy.chunk;
  return { turns, stableKey: turns[anchor - 1]?.key, before: turns[0]?.key, floor };
}

type TurnLine = Extract<CanonicalMessage, { kind: 'turn' }>;
/** Most recent question first, then the end of the last answer. Never split a Unicode code point. */
export function lastExchange(lines: readonly TurnLine[], allowance: number, estimate: (text: string) => number): TurnLine[] {
  const question = lines.find(({ role }) => role === 'user');
  const reply = lines.findLast(({ role }) => role === 'assistant');
  const take = (line: TurnLine, tail: boolean, available: number): TurnLine => {
    if (estimate(line.text) <= available) return { ...line };
    const points = [...line.text];
    const piece = (n: number) => (tail ? points.slice(points.length - n) : points.slice(0, n)).join('');
    let low = 0, high = points.length;
    while (low < high) {
      const n = Math.ceil((low + high) / 2);
      if (estimate(piece(n)) <= available) low = n; else high = n - 1;
    }
    return { ...line, text: piece(low) };
  };
  const result: TurnLine[] = [];
  if (question) {
    const full = estimate(question.text);
    const reserve = reply ? Math.min(96, Math.floor(allowance / 3)) : 0;
    const kept = take(question, false, full < allowance ? full : allowance - reserve);
    if (kept.text) result.push(kept);
    allowance -= estimate(kept.text);
  }
  if (reply && allowance > 0) {
    const kept = take(reply, true, allowance);
    if (kept.text) result.push(kept);
  }
  return result;
}
