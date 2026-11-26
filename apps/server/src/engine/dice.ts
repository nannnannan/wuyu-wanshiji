import { createRng } from '../infra/index.ts';
import type { AttemptGate, FrozenDice } from '../domain/ledger/index.ts';

export function turnSeed(saveId: string, userNodeId: string): number {
  return createRng(JSON.stringify([saveId, userNodeId, 'turn'])).nextUint32();
}

export function rollGate(saveId: string, life: number, season: number, gate: AttemptGate): FrozenDice {
  // Input text and branch/node IDs are intentionally excluded: paraphrasing cannot buy a different roll.
  const seed = createRng(JSON.stringify([saveId, life, season, gate.kind, gate.subject, gate.key])).nextUint32();
  const roll = createRng(String(seed)).next();
  const odds = { breakthrough: 0.65, duel: 0.5, wenxin: 0.65, fortune: 0.45 }[gate.kind];
  return { seed, odds, roll, won: roll < odds };
}
