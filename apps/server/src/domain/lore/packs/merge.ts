import { canonicalize, compareUtf16, PackMetaSchema, SeedBundleSchema, SHARD_FILE_PATTERN } from '@wuyu/shared';
import type { BatchSpec, Milestone, PackMeta, PackMetaInput, SeedBundle, SeedBundleInput } from '@wuyu/shared';
import { sha256 } from '../write/canon-source.ts';

export class PackDataError extends Error {
  readonly code: string;
  constructor(code: string, detail: string) {
    super(code + ': ' + detail);
    this.code = code;
  }
}

export function parsePackJson(bytes: Uint8Array, code: string, label: string): unknown {
  try {
    return JSON.parse((Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)).toString('utf8').replace(/^\uFEFF/u, '')) as unknown;
  } catch {
    // A JSON parser's error text may contain a fragment of the author's private text.
    throw new PackDataError(code, label + ' is not valid JSON');
  }
}

export function packSchemaError(code: string, label: string, issues: readonly { path: readonly PropertyKey[] }[]): PackDataError {
  const paths = [...new Set(issues.map(({ path }) => path.length ? path.map(String).join('.') : '(root)'))];
  return new PackDataError(code, label + ' at ' + paths.join(', '));
}

export interface MergeInput {
  batch: BatchSpec;
  meta: unknown;
  shards: readonly { file: string; bytes: Uint8Array }[];
}
export interface EntryOrigin {
  shard_no: number;
  milestone: Milestone;
  file: string;
}
export interface MergeResult {
  bundle: SeedBundle;
  bundleJson: string;
  bundleSha256: string;
  entryOrigins: ReadonlyMap<string, EntryOrigin>;
  meta: PackMeta;
  /** Null if synchronization was not requested or the machine fields already match. */
  syncedMetaJson: string | null;
}

function compareTuple(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < a.length; i++) {
    const order = compareUtf16(a[i]!, b[i]!);
    if (order) return order;
  }
  return 0;
}
type DuplicateRow<Raw, Parsed> = { key: readonly string[]; raw: Raw; parsed: Parsed; fields: readonly unknown[] };
function collectRow<Raw, Parsed>(
  rows: Map<string, DuplicateRow<Raw, Parsed>>, row: DuplicateRow<Raw, Parsed>, section: string,
) {
  const key = JSON.stringify(row.key);
  const previous = rows.get(key);
  if (!previous) rows.set(key, row);
  else if (row.fields.some((value, i) => value !== previous.fields[i])) {
    throw new PackDataError('merge.conflicting_duplicate', 'Conflicting rows in ' + section);
  }
}

/** Pure merge. Parsed values are for verification and downstream consumers, never for rewriting shards. */
export function mergeBatch({ batch, meta: metaInput, shards }: MergeInput, { syncMeta = false } = {}): MergeResult {
  const checkedMeta = PackMetaSchema.safeParse(metaInput);
  if (!checkedMeta.success) throw packSchemaError('merge.schema', 'pack-meta.json', checkedMeta.error.issues);
  const meta = checkedMeta.data;
  if (meta.batch_code !== batch.code || meta.category !== batch.category || meta.wave !== batch.wave) {
    throw new PackDataError('merge.meta_mismatch', 'pack-meta.json batch, category or wave does not match ' + batch.code);
  }

  const declared = new Map(meta.shards.map((shard) => [shard.file, shard]));
  const disk = new Map<number, { file: string; milestone: Milestone; bytes: Uint8Array }>();
  for (const { file, bytes } of shards) {
    const parts = SHARD_FILE_PATTERN.exec(file);
    if (!parts || Number(parts[1]) === 0) throw new PackDataError('merge.invalid_shard_name', 'Invalid shard filename');
    const number = Number(parts[1]);
    if (disk.has(number)) throw new PackDataError('merge.duplicate_shard_no', 'Repeated shard number ' + number);
    disk.set(number, { file, milestone: ('M' + parts[2]) as Milestone, bytes });
  }
  if (declared.size !== meta.shards.length || declared.size !== disk.size
    || [...disk].some(([no, shard]) => {
      const rule = declared.get(shard.file);
      return !rule || rule.shard_no !== no || rule.milestone !== shard.milestone;
    })) {
    throw new PackDataError('merge.meta_mismatch', 'pack-meta.json shards do not match disk filenames, numbers and milestones');
  }

  const entries: SeedBundle['entries'] = [];
  const rawEntries: SeedBundleInput['entries'] = [];
  const entryOrigins = new Map<string, EntryOrigin>();
  const measurements = new Map<string, { entries: number; sha256: string }>();
  const relations = new Map<string, DuplicateRow<SeedBundleInput['lore_relations'][number], SeedBundle['lore_relations'][number]>>();
  const facts = new Map<string, DuplicateRow<SeedBundleInput['canon_facts'][number], SeedBundle['canon_facts'][number]>>();
  for (const [shard_no, { file, milestone, bytes }] of [...disk].sort(([a], [b]) => a - b)) {
    const label = 'shard ' + shard_no;
    const input = parsePackJson(bytes, 'merge.schema', label);
    const checked = SeedBundleSchema.safeParse(input);
    if (!checked.success) throw packSchemaError('merge.schema', label, checked.error.issues);
    const raw = input as SeedBundleInput;
    const bundle = checked.data;
    if (bundle.entries.length === 0) throw new PackDataError('merge.schema', label + ' has no entries');
    const observed = { entries: bundle.entries.length, sha256: sha256(bytes) };
    const wanted = declared.get(file)!;
    if (!syncMeta && (wanted.entries !== observed.entries || wanted.sha256 !== observed.sha256)) {
      throw new PackDataError('merge.shard_integrity', label + ' has a different count or SHA-256 from pack-meta.json');
    }
    measurements.set(file, observed);

    bundle.entries.forEach((row, i) => {
      if (row.category !== batch.category) throw new PackDataError('merge.category', label + ' contains a different category');
      if (entryOrigins.has(row.id)) throw new PackDataError('merge.duplicate_id', label + ' repeats an entry ID from an earlier shard');
      entryOrigins.set(row.id, { shard_no, milestone, file });
      entries.push(row);
      rawEntries.push(raw.entries[i]!);
    });
    bundle.lore_relations.forEach((row, i) => collectRow(relations, {
      key: [row.src, row.dst, row.rel], raw: raw.lore_relations[i]!, parsed: row, fields: [row.weight, row.note],
    }, 'lore_relations'));
    bundle.canon_facts.forEach((row, i) => collectRow(facts, {
      key: [row.subject, row.predicate, row.object, row.entry_id], raw: raw.canon_facts[i]!, parsed: row,
      fields: [row.functional, row.locked],
    }, 'canon_facts'));
  }

  const rels = [...relations.values()].sort((a, b) => compareTuple(a.key, b.key));
  const sortedFacts = [...facts.values()].sort((a, b) => compareTuple(a.key, b.key));
  const bundleJson = canonicalize({
    entries: rawEntries, lore_relations: rels.map(({ raw }) => raw), canon_facts: sortedFacts.map(({ raw }) => raw),
  }, SeedBundleSchema);
  const bundleSha256 = sha256(bundleJson);
  const needsSync = syncMeta && (meta.bundle_sha256 !== bundleSha256 || meta.shards.some((row) => {
    const actual = measurements.get(row.file)!;
    return row.entries !== actual.entries || row.sha256 !== actual.sha256;
  }));
  const bundle = { entries, lore_relations: rels.map(({ parsed }) => parsed), canon_facts: sortedFacts.map(({ parsed }) => parsed) };
  if (!needsSync) return { bundle, bundleJson, bundleSha256, entryOrigins, meta, syncedMetaJson: null };

  const authorMeta = metaInput as PackMetaInput;
  const update = <T extends PackMetaInput>(source: T) => ({
    ...source, shards: source.shards.map((row) => ({ ...row, ...measurements.get(row.file)! })), bundle_sha256: bundleSha256,
  });
  return { bundle, bundleJson, bundleSha256, entryOrigins, meta: update(meta),
    syncedMetaJson: canonicalize(update(authorMeta), PackMetaSchema) };
}
