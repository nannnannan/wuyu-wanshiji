import { z } from 'zod';
import {
  DeltaOpSchema, IntentSchema, LEGACY_REALM_STAGES, TimestampSchema, UnlockSuggestionSchema, VerdictValueSchema, nextRealmStep, normalizeLegacyRealmWithPhase,
} from '@wuyu/shared';
import type { RealmStep } from '@wuyu/shared';
import type { DbReader } from '../../infra/db/read/index.ts';

export const AttemptKindSchema = z.enum(['breakthrough', 'wenxin', 'duel', 'fortune']);
export const AttemptOutcomeSchema = z.enum(['success', 'fail', 'deferred']);
export type AttemptKind = z.infer<typeof AttemptKindSchema>;
export type AttemptOutcome = z.infer<typeof AttemptOutcomeSchema>;
export interface AttemptGate { kind: AttemptKind; subject: string; key: string }
export interface AttemptEntry extends AttemptGate {
  id: number; seasonIndex: number; outcome: AttemptOutcome; cooldownUntilSeason: number | null; verdictId: number | null;
}

const stepKey = ({ major, phase }: RealmStep) => major === 'zhenxian' ? major : major + '/' + (phase ?? 'early');
export const breakthroughAttemptKey = (from: RealmStep, to: RealmStep): string => stepKey(from) + '->' + stepKey(to);
const legacyBreakthroughs = new Map(LEGACY_REALM_STAGES.slice(0, -1).map((from, i) => {
  const step = normalizeLegacyRealmWithPhase(from)!;
  // Some old edges collapse into one phase or skip newly added ones. Keep their cooldown
  // on the next legal step from the migrated origin, not on an edge that can no longer occur.
  return [from + '->' + LEGACY_REALM_STAGES[i + 1]!, breakthroughAttemptKey(step, nextRealmStep(step.major, step.phase)!)] as const;
}));

export function normalizeAttemptKey(key: string, kind: AttemptKind = key.includes('->') ? 'breakthrough' : 'wenxin'): string {
  if (kind === 'breakthrough') return legacyBreakthroughs.get(key) ?? key;
  if (kind === 'wenxin') return normalizeLegacyRealmWithPhase(key)?.major ?? key;
  return key;
}

export const DiceSchema = z.strictObject({
  seed: z.int().nonnegative(), odds: z.number().min(0).max(1), roll: z.number().min(0).lt(1), won: z.boolean(),
}).refine((dice) => dice.won === (dice.roll < dice.odds));
export type FrozenDice = z.infer<typeof DiceSchema>;
export const RulingProposalSchema = z.strictObject({
  verdict: z.enum(['allow', 'soften', 'reject']),
  reason: z.string().min(1).max(1000), guidance: z.string().min(1).max(1500),
  deltas: z.array(DeltaOpSchema).max(32).default([]),
  unlock: z.array(UnlockSuggestionSchema).optional(),
});
export type RulingProposal = z.infer<typeof RulingProposalSchema>;
const rulingSchema = RulingProposalSchema.extend({ verdict: VerdictValueSchema });
export type Ruling = z.infer<typeof rulingSchema>;
export const FrozenVerdictSchema = z.strictObject({
  id: z.int().positive(), userNodeId: z.string().min(1), intent: IntentSchema,
  ruling: rulingSchema, dice: DiceSchema.nullable(), model: z.string().nullable(), createdAt: TimestampSchema,
});
export type FrozenVerdict = z.infer<typeof FrozenVerdictSchema>;
export function readVerdict(db: DbReader, userNodeId: string): FrozenVerdict | undefined {
  const row = db.get('SELECT * FROM verdicts WHERE user_node = ?', userNodeId);
  if (!row) return undefined;
  const dice: unknown = JSON.parse(String(row.dice_json));
  return FrozenVerdictSchema.parse({ id: row.id, userNodeId, intent: row.intent, model: row.model, createdAt: row.created_at,
    ruling: { ...JSON.parse(String(row.ruling_json)), verdict: row.verdict },
    dice: dice && typeof dice === 'object' && 'seed' in dice ? dice : null });
}
const attemptColumns = `id, kind, subject, key, season_index, outcome, cooldown_until_season, verdict_id`;
const nullableNumber = (value: unknown) => value === null || value === undefined ? null : Number(value);

export function readAttempts(db: DbReader, limit = 50): AttemptEntry[] {
  return db.all('SELECT ' + attemptColumns + ' FROM attempt_ledger ORDER BY id DESC LIMIT ?', limit).map((row) => {
    const kind = AttemptKindSchema.parse(row.kind);
    return {
      id: Number(row.id), kind, subject: String(row.subject), key: normalizeAttemptKey(String(row.key), kind),
      seasonIndex: Number(row.season_index), outcome: AttemptOutcomeSchema.parse(row.outcome),
      cooldownUntilSeason: nullableNumber(row.cooldown_until_season), verdictId: nullableNumber(row.verdict_id),
    };
  });
}

export function cooldownUntil(db: DbReader, gate: AttemptGate, season: number): number | null {
  const key = normalizeAttemptKey(gate.key, gate.kind);
  const candidates = gate.kind === 'breakthrough' ? legacyBreakthroughs.keys() : gate.kind === 'wenxin' ? LEGACY_REALM_STAGES : [];
  const aliases = new Set([key, gate.key]);
  for (const old of candidates) if (normalizeAttemptKey(old, gate.kind) === key) aliases.add(old);
  // Query the finite alias set through the existing (subject, key) index. Never amend ledger rows.
  const placeholders = [...aliases].map(() => '?').join(', ');
  return nullableNumber(db.get(`SELECT max(cooldown_until_season) AS until_season FROM attempt_ledger
    WHERE kind = ? AND subject = ? AND key IN (${placeholders}) AND cooldown_until_season > ?`,
  gate.kind, gate.subject, ...aliases, season)?.until_season);
}

export function readClockLedger(db: DbReader) {
  return db.all(`SELECT seq, kind, from_season_index AS fromSeasonIndex, to_season_index AS toSeasonIndex,
    real_local_day AS realLocalDay, real_ts_ms AS realTsMs, job_id AS jobId FROM clock_ledger ORDER BY seq`);
}
