import type {
  BatchSpec, CanonFact, CategoryCode, LoreRelation, Milestone, PackMeta, QuotaBucket, SeedEntry,
} from '@wuyu/shared';
import type { CanonDraft } from '../write/canon-mapping.ts';
import type { ScopeTreeRules } from '../write/scope-tree.ts';
import type { EntryOrigin } from './merge.ts';

export type PackMode = 'shard' | 'batch' | 'all';
export type Gate = 1 | 2 | 3 | 4 | 5 | 6;
export type ActiveGate = Exclude<Gate, 6>;
export type LintAllowance = PackMeta['lint_allow'][number];
export type MaskedTerm = { len: number; sha8: string };
export interface Issue {
  gate: Gate;
  code: string;
  severity: 'error' | 'warn' | 'info';
  batch: string | null;
  shard: string | null;
  entry_id: string | null;
  field: string | null;
  message: string;
  masked?: MaskedTerm;
}
export interface ValidateReport {
  ok: boolean;
  mode: PackMode;
  milestone: Milestone | null;
  gates: { gate: Gate; ok: boolean; ms: number; skipped?: 'pending_p3' | 'upstream_invalid' | 'prerequisites_failed' }[];
  issues: Issue[];
  stats: { entries: number; batches: number; slotsBound: number; fts_p95_ms?: number };
}
export interface EntryRow {
  entry: SeedEntry;
  origin: EntryOrigin | null;
}
export interface Located<T> {
  value: T;
  origin: EntryOrigin | null;
  field: string;
}
export interface PackView {
  batch: BatchSpec;
  directory: string;
  meta: PackMeta | null;
  rawMeta: unknown;
  rawSecrets: readonly string[];
  entries: readonly EntryRow[];
  relations: readonly Located<LoreRelation>[];
  facts: readonly Located<CanonFact>[];
  shards: readonly (EntryOrigin & { entries: number })[];
  catalog: Pick<PackView, 'entries' | 'relations' | 'facts' | 'shards'>;
  /** Includes all available IDs in this batch, not just the requested milestone/shard. */
  members: ReadonlyMap<string, EntryRow>;
  unmerged: ReadonlyMap<string, EntryRow>;
  shapeIssues: readonly Issue[];
}
export interface RefRow {
  category: CategoryCode;
  region: EntryRow['entry']['region'];
  batch: string | null;
  milestone: Milestone | null;
}
export interface GateContext {
  mode: PackMode;
  milestone: Milestone | null;
  packs: readonly PackView[];
  allPacks: readonly PackView[];
  canon: readonly CanonDraft[];
  legacy: readonly SeedEntry[];
  scope: ScopeTreeRules;
  refs: ReadonlyMap<string, RefRow>;
  dependencies: ReadonlyMap<string, ReadonlySet<string>>;
  slots: ReadonlyMap<string, string>;
  slotOwners: ReadonlyMap<string, string>;
  waihaiEntries: ReadonlySet<string>;
  waihaiLocations: ReadonlySet<string>;
}
export type IssuePlace = {
  batch?: string | undefined; shard?: string | null | undefined; entry_id?: string | undefined; field?: string | undefined;
};
export function issue(gate: Gate, code: string, message: string, place: IssuePlace = {},
  severity: Issue['severity'] = 'error'): Issue {
  return { gate, code, severity, batch: place.batch ?? null, shard: place.shard ?? null, entry_id: place.entry_id ?? null,
    field: place.field ?? null, message };
}
export function place(pack: PackView, row: EntryRow, field?: string): IssuePlace {
  return { batch: pack.batch.code, shard: row.origin?.file ?? null, entry_id: row.entry.id, field };
}
export function quotaBucket(ctx: GateContext, row: EntryRow): QuotaBucket {
  const { id, region, location_id } = row.entry;
  return region === 'global' && id.split('.')[1] === 'waihai'
    && (ctx.waihaiEntries.has(id) || location_id !== null && ctx.waihaiLocations.has(location_id)) ? 'waihai' : region;
}
export function atMilestone(origin: EntryOrigin | null, cap: Milestone | null): boolean {
  return cap === null || origin === null || origin.milestone <= cap;
}

export interface AuditQuota {
  milestone: Milestone;
  completed: boolean;
  entries: number;
  targetEntries: number;
  shards: number;
  targetShards: number;
  distributions: readonly { kind: '阵营' | '地域'; bucket: string; actual: number; target: number | null }[];
}
export interface BatchAudit {
  batch: string;
  directory: string;
  quotas: readonly AuditQuota[];
  allowances: readonly { source: 'global' | 'batch' | 'canon_mapping'; rule: string; term: string; entry_id: string | null; reason: string }[];
}
