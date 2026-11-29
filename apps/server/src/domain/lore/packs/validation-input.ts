import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  CanonFactSchema, compareUtf16, LoreRelationSchema, PackMetaSchema, SeedBundleSchema, SeedEntrySchema,
  SHARD_FILE_PATTERN, UpstreamIdsSchema,
} from '@wuyu/shared';
import type { BatchSpec, CanonFact, LoreRelation, Milestone, SeedBundle, SeedEntry, UpstreamIds } from '@wuyu/shared';
import { sha256 } from '../write/canon-source.ts';
import { object, rawBundleIssues, rawMetaIssues, rows, safeShardName, schemaIssues } from './gates/g1-schema.ts';
import type { LoadedPack } from './load.ts';
import type { EntryOrigin } from './merge.ts';
import { atMilestone, issue } from './validation-types.ts';
import type { EntryRow, Issue, Located, PackView } from './validation-types.ts';

export class PackValidationInputError extends Error {}

export interface BatchDirectory { batch: BatchSpec; directory: string }
export function discoverValidationPacks(root: string, registry: readonly BatchSpec[]): BatchDirectory[] {
  let children;
  try { children = readdirSync(root, { withFileTypes: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const expected = new Map(registry.map((batch) => [batch.code + '_' + batch.category, batch]));
  return children.sort((a, b) => compareUtf16(a.name, b.name)).flatMap((child) => {
    if (child.name === '_index' || child.name === '_rules' || !child.isDirectory() && !/^B\d/iu.test(child.name)) return [];
    const batch = expected.get(child.name);
    if (!batch || !child.isDirectory()) throw new PackValidationInputError('批次目录未登记或不是普通目录');
    return [{ batch, directory: join(root, child.name) }];
  });
}

export function selectShard(path: string, directories: readonly BatchDirectory[], root: string) {
  const candidates = [resolve(path), resolve(root, path)];
  const selected = candidates.flatMap((candidate) => directories.flatMap((batch) =>
    resolve(batch.directory, 'shards') === dirname(candidate) ? [{ code: batch.batch.code, file: basename(candidate) }] : [],
  ))[0];
  if (!selected || !safeShardName(selected.file) || Number(SHARD_FILE_PATTERN.exec(selected.file)?.[1]) === 0) {
    throw new PackValidationInputError('分片必须为已登记批次 shards 目录下的 Snn_mN_<slug>.bundle.json');
  }
  return selected;
}

interface JsonInput { raw: unknown; validJson: boolean; sha256: string }
function readInput(file: string, optional = false): JsonInput | null {
  let bytes: Buffer;
  try { bytes = readFileSync(file); }
  catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const hash = sha256(bytes);
  try { return { raw: JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/u, '')) as unknown, validJson: true, sha256: hash }; }
  catch { return { raw: undefined, validJson: false, sha256: hash }; }
}

interface Document extends JsonInput {
  entries: SeedEntry[];
  relations: Located<LoreRelation>[];
  facts: Located<CanonFact>[];
  origin: EntryOrigin | null;
  shapeIssues: Issue[];
  rawIssues: Issue[];
  validBundle: boolean;
}

function readDocument(input: JsonInput, batch: BatchSpec, origin: EntryOrigin | null, rawMeta: unknown): Document {
  const shard = origin?.file ?? null;
  // Every document reaches the raw scan before any SeedBundle or SeedEntry preprocessing.
  const rawIssues = rawBundleIssues(input.raw, batch, shard, rawMeta);
  const checked = input.validJson ? SeedBundleSchema.safeParse(input.raw) : null;
  const shapeIssues = checked?.success ? [] : schemaIssues(checked?.error.issues.map(({ path }) => path) ?? [[]],
    { batch: batch.code, shard });
  type Items<K extends keyof SeedBundle> = SeedBundle[K][number];
  const parsedList = <K extends keyof SeedBundle>(field: K, schema: {
    safeParse(value: unknown): { success: true; data: Items<K> } | { success: false };
  }): Located<Items<K>>[] => {
    const at = (i: number) => ({ origin, field: field + '.' + i });
    if (checked?.success) {
      return (checked.data[field] as Items<K>[]).map((value, i) => ({ value, ...at(i) }));
    }
    return rows(object(input.raw)[field]).flatMap((item, i) => {
      const result = schema.safeParse(item);
      return result.success ? [{ value: result.data, ...at(i) }] : [];
    });
  };
  return {
    ...input, origin, shapeIssues, rawIssues, validBundle: checked?.success === true,
    entries: parsedList('entries', SeedEntrySchema).map(({ value }) => value),
    relations: parsedList('lore_relations', LoreRelationSchema),
    facts: parsedList('canon_facts', CanonFactSchema),
  };
}
const relationKey = ({ src, dst, rel }: LoreRelation) => JSON.stringify([src, dst, rel]);
const factKey = ({ subject, predicate, object, entry_id }: CanonFact) => JSON.stringify([subject, predicate, object, entry_id]);

function origins<T>(documents: readonly Document[], select: (doc: Document) => Located<T>[], key: (row: T) => string) {
  const byKey = new Map<string, Located<T>>();
  let conflict = false;
  for (const doc of documents) for (const row of select(doc)) {
    const k = key(row.value);
    const old = byKey.get(k);
    if (old && !isDeepStrictEqual(old.value, row.value)) conflict = true;
    // Repeated equal rows fold to one. Check the earliest authoring milestone's constraints.
    if (!old || row.origin && old.origin && row.origin.milestone < old.origin.milestone) byKey.set(k, row);
  }
  return { byKey, conflict };
}
function agrees<T>(merged: readonly Located<T>[], sources: ReadonlyMap<string, Located<T>>, key: (row: T) => string) {
  if (merged.length !== sources.size) return false;
  const seen = new Set<string>();
  return merged.every(({ value }) => {
    const id = key(value);
    if (seen.has(id)) return false;
    seen.add(id);
    return isDeepStrictEqual(sources.get(id)?.value, value);
  });
}

export interface PreparedPack extends BatchDirectory {
  meta: PackView['meta'];
  metaSha256: string;
  rawMeta: unknown;
  shardDocs: readonly Document[];
  merged: Document | null;
  metaIssues: readonly Issue[];
}
export function prepareValidationPack({ batch, directory }: BatchDirectory): PreparedPack {
  const { raw: rawMeta, sha256: metaSha256 } = readInput(join(directory, 'pack-meta.json'))!;
  const metaIssues = rawMetaIssues(rawMeta, batch);
  const metaParse = PackMetaSchema.safeParse(rawMeta);
  const meta = metaParse.success ? metaParse.data : null;
  if (!metaParse.success) metaIssues.push(...schemaIssues(metaParse.error.issues.map(({ path }) => path),
    { batch: batch.code }, 'pack-meta'));
  const seen = new Set<number>();
  const shardDocs = readdirSync(join(directory, 'shards'), { withFileTypes: true })
    .filter(({ name }) => name.endsWith('.bundle.json')).sort((a, b) => compareUtf16(a.name, b.name)).flatMap((file) => {
      const match = SHARD_FILE_PATTERN.exec(file.name);
      const shardNo = Number(match?.[1]);
      if (!match || shardNo === 0 || !file.isFile()) {
        metaIssues.push(issue(1, 'G1.meta_shape', 'shards 中有非法分片名或非普通文件', { batch: batch.code, field: 'shards' }));
        return [];
      }
      if (seen.has(shardNo)) metaIssues.push(issue(1, 'G1.meta_shape', '磁盘上有重复片号',
        { batch: batch.code, shard: file.name, field: 'shards' }));
      seen.add(shardNo);
      return [readDocument(readInput(join(directory, 'shards', file.name))!, batch,
        { file: file.name, shard_no: shardNo, milestone: ('M' + match[2]) as Milestone }, rawMeta)];
    });
  const bundle = readInput(join(directory, 'bundle.json'), true);
  return { batch, directory, meta, metaSha256, rawMeta, shardDocs, metaIssues,
    merged: bundle && readDocument(bundle, batch, null, rawMeta) };
}

export function validationView(pack: PreparedPack, milestone: Milestone | null, selectedShard?: string): PackView {
  const { batch, directory, meta, shardDocs, merged, metaIssues } = pack;
  const shapeIssues = [...metaIssues];
  const dataFromShard = new Map<string, EntryRow>();
  let duplicateSourceId = false;
  for (const doc of shardDocs) for (const entry of doc.entries) {
    if (dataFromShard.has(entry.id)) duplicateSourceId = true;
    else dataFromShard.set(entry.id, { entry, origin: doc.origin });
  }
  const shard = selectedShard ? shardDocs.find(({ origin }) => origin?.file === selectedShard) : undefined;
  if (selectedShard && !shard) throw new PackValidationInputError('找不到指定分片');
  const relationSources = origins(shardDocs, (doc) => doc.relations, relationKey);
  const factSources = origins(shardDocs, (doc) => doc.facts, factKey);
  const relationOrigins = relationSources.byKey;
  const factOrigins = factSources.byKey;
  const mergedEntries = (merged?.entries ?? []).map((entry): EntryRow => ({ entry, origin: dataFromShard.get(entry.id)?.origin ?? null }));
  const mergedRelations = (merged?.relations ?? []).map((row) => relationOrigins.get(relationKey(row.value))
    ? { ...relationOrigins.get(relationKey(row.value))!, value: row.value } : row);
  const mergedFacts = (merged?.facts ?? []).map((row) => factOrigins.get(factKey(row.value))
    ? { ...factOrigins.get(factKey(row.value))!, value: row.value } : row);
  // Shard mode allows new or edited shards. Replace its old merged rows, never treat that copy as a second entry.
  const fromShard = (row: { origin: EntryOrigin | null }) => row.origin?.file === selectedShard;
  const completeEntries = shard ? [...mergedEntries.filter((row) => !fromShard(row)),
    ...shard.entries.map((entry) => ({ entry, origin: shard.origin }))] : mergedEntries;
  const completeRelations = shard ? [...mergedRelations.filter((row) => !fromShard(row)), ...shard.relations] : mergedRelations;
  const completeFacts = shard ? [...mergedFacts.filter((row) => !fromShard(row)), ...shard.facts] : mergedFacts;
  const members = new Map(completeEntries.map((row) => [row.entry.id, row]));
  const unmerged = new Map([...dataFromShard].filter(([id]) => !members.has(id)));
  const selectedDocs = shard ? [shard] : shardDocs.filter((doc) => atMilestone(doc.origin, milestone));
  const declared = new Map(meta?.shards.map((row) => [row.file, row]));
  const shardStats = (doc: Document) => ({ ...doc.origin!, entries: rows(object(doc.raw).entries).length });
  const shards = selectedDocs.map(shardStats);
  for (const doc of selectedDocs) shapeIssues.push(...doc.rawIssues, ...doc.shapeIssues);

  if (merged && !shard) {
    shapeIssues.push(...merged.shapeIssues);
    const missingOrDrift = meta && (declared.size !== shardDocs.length || shardDocs.some((doc) => {
      const row = declared.get(doc.origin!.file);
      return !row || row.sha256 !== doc.sha256 || row.entries !== rows(object(doc.raw).entries).length;
    }) || meta.bundle_sha256 !== null && meta.bundle_sha256 !== merged.sha256);
    const rowsDrift = merged.validBundle && shardDocs.every((doc) => doc.validBundle)
      && (mergedEntries.length !== dataFromShard.size || mergedEntries.some(({ entry }) =>
        !isDeepStrictEqual(entry, dataFromShard.get(entry.id)?.entry))
        || !agrees(merged.relations, relationOrigins, relationKey) || !agrees(merged.facts, factOrigins, factKey));
    // A raw-only legacy regression in the merged copy can produce exactly the same parsed row.
    const problemKey = (problem: Issue) => JSON.stringify([problem.code, problem.entry_id,
      problem.field?.replace(/^(?:entries|lore_relations)\.\d+\./u, '')]);
    const already = new Set(selectedDocs.flatMap((doc) => doc.rawIssues.map(problemKey)));
    for (const problem of merged.rawIssues) {
      const origin = problem.entry_id === null ? null : dataFromShard.get(problem.entry_id)?.origin ?? null;
      if (atMilestone(origin, milestone) && !already.has(problemKey(problem))) shapeIssues.push(problem);
    }
    if (missingOrDrift || rowsDrift || duplicateSourceId || relationSources.conflict || factSources.conflict
      || mergedEntries.some(({ origin }) => origin === null)) {
      shapeIssues.push(issue(1, 'G1.meta_shape', '整批、分片或侧车不同步，请运行 lore:merge --sync-meta',
        { batch: batch.code, field: 'shards' }));
    }
  }
  const rawSecrets = (merged ? [...shardDocs, merged] : shardDocs).flatMap((doc) =>
    rows(object(doc.raw).entries).flatMap((row) => {
      const secret = object(row).content_secret;
      return typeof secret === 'string' && secret ? [secret] : [];
    }));
  // Compare current rows only, while preserving the rest of the batch for reference and collision lookups.
  return {
    batch, directory, meta, rawMeta: pack.rawMeta, rawSecrets, members, unmerged, shapeIssues, shards,
    catalog: { entries: completeEntries, relations: completeRelations, facts: completeFacts, shards: shardDocs.map(shardStats) },
    entries: completeEntries.filter((row) => (!shard || fromShard(row)) && atMilestone(row.origin, milestone)),
    relations: completeRelations.filter((row) => (!shard || fromShard(row)) && atMilestone(row.origin, milestone)),
    facts: completeFacts.filter((row) => (!shard || fromShard(row)) && atMilestone(row.origin, milestone)),
  };
}

export function readValidationUpstream(file: string, canonSha: string): UpstreamIds {
  const result = UpstreamIdsSchema.safeParse(readInput(file)?.raw);
  if (!result.success || result.data.canon_index_sha256 !== canonSha) {
    throw new PackValidationInputError('上游索引无效或与正典不一致，请先运行 lore:index');
  }
  return result.data;
}

/** Convert the exact validated bytes, not a second read of a potentially edited bundle. */
export function packForComposition(pack: PreparedPack, view: PackView, selectedShard?: string): LoadedPack {
  const { batch, directory, meta, metaSha256, merged } = pack;
  const selected = selectedShard === undefined ? null : pack.shardDocs.find((doc) => doc.origin?.file === selectedShard);
  if (!meta || (selectedShard === undefined ? !merged?.validBundle : !selected?.validBundle || merged && !merged.validBundle)) {
    throw new PackValidationInputError('批次 ' + batch.code + ' 缺少可试导入的词条或侧车');
  }
  const { catalog } = view;
  const entryOrigins = new Map<string, EntryOrigin>();
  const entries = catalog.entries.flatMap(({ entry, origin }) => {
    // A removed/renamed row from an edited shard can still be in the previous merged snapshot.
    if (selected && !origin) return [];
    if (!origin || entryOrigins.has(entry.id)) throw new PackValidationInputError('批次 ' + batch.code + ' 缺少唯一分片来源');
    entryOrigins.set(entry.id, origin);
    return [entry];
  });
  const folded = <T>(list: readonly Located<T>[], key: (row: T) => string): T[] => {
    const result = new Map<string, T>();
    for (const { origin, value } of list) {
      if (selected && !origin) continue;
      const id = key(value);
      if (result.has(id) && !isDeepStrictEqual(result.get(id), value)) {
        throw new PackValidationInputError('批次 ' + batch.code + ' 的分片关系或事实同键不同值');
      }
      result.set(id, value);
    }
    return [...result.values()];
  };
  const bundle: SeedBundle = {
    entries, lore_relations: folded(catalog.relations, relationKey), canon_facts: folded(catalog.facts, factKey),
  };
  // Registrations for another not-yet-merged shard do not go in this preview.
  const included = (id: string) => !selected || !view.unmerged.has(id);
  return { batch, directory, metaSha256, bundle, entryOrigins,
    bundleSha256: selected ? sha256(JSON.stringify(bundle)) : merged!.sha256,
    meta: selected ? { ...meta, scope_members: meta.scope_members.filter(({ lore_id }) => included(lore_id)),
      slot_bindings: meta.slot_bindings.filter(({ entry_id }) => included(entry_id)),
      leak_terms_guard: meta.leak_terms_guard.filter(({ entry_id }) => included(entry_id)),
      sealed_secrets: meta.sealed_secrets.filter(included) } : meta,
  };
}
