import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CategoryCodeSchema, RegionSchema } from '@wuyu/shared';
import { openWritableDb } from '../../../infra/db/index.ts';
import type { Db } from '../../../infra/db/index.ts';
import { openReadonlyDb, readDatabaseVersion, readLoreRevision, SCHEMA_VERSION } from '../../../infra/db/read/index.ts';
import type { DbReader, ReadonlyDb } from '../../../infra/db/read/index.ts';
import { worldMasterPath } from '../../../infra/paths/index.ts';
import { RouterError } from '../../../infra/router/index.ts';
import type { RouterErrorKind } from '../../../infra/router/index.ts';
import {
  buildPublicEmbeddingText, buildVectorBridges, computeEmbeddingTextHash, isNativeFullDimensionModel,
  shouldRequestEmbeddingDimensions,
} from '../read/index.ts';
import type { BuildVectorBridgesOptions, PublicEmbeddingSource, VectorBridgeNode } from '../read/index.ts';

export const DEFAULT_EMBEDDING_MODEL = 'Qwen/Qwen3-Embedding-8B';
export const DEFAULT_EMBEDDING_DIM = 4096;

type WorldEmbedFailure = RouterErrorKind | 'options' | 'database' | 'changed' | 'channel';
const messages: Record<WorldEmbedFailure, string> = {
  auth: '向量通道的身份验证失败。', quota: '向量通道额度不足。', retryable: '向量通道暂时不可用，可重跑接续。',
  param: '向量通道拒绝了请求参数。', parse: '向量通道返回了无效或维数不符的数据。',
  refusal: '向量通道拒绝了请求。', aborted: '向量化已取消，可重跑接续。',
  options: '向量化参数无效。', database: '无法访问世界库或向量缓存，请检查本地库及其版本。',
  changed: '向量化期间世界词条发生变更，请重跑以重新对账。', channel: '没有为该模型找到可用的向量通道，请核对本地设置。',
};

export class WorldEmbedError extends Error {
  override readonly name = 'WorldEmbedError';
  readonly kind: WorldEmbedFailure;
  constructor(kind: WorldEmbedFailure) {
    super(messages[kind]);
    this.kind = kind;
  }
}

export interface WorldEmbedBatchCall {
  (texts: readonly string[], signal?: AbortSignal): Promise<readonly ArrayLike<number>[]>;
}
type WorldEmbedProgress = { done: number; total: number; apiEmbedded: number; cacheRestored: number; unchanged: number };
export interface WorldEmbedOptions {
  worldFile?: string;
  cacheFile?: string;
  model: string;
  dim: number;
  sendDimensions?: boolean;
  batchSize?: number;
  concurrency?: number;
  limit?: number;
  dryRun?: boolean;
  force?: boolean;
  signal?: AbortSignal;
  embedBatch?: WorldEmbedBatchCall;
  onProgress?: (progress: WorldEmbedProgress) => void;
  bridge?: Omit<BuildVectorBridgesOptions, 'dimension'>;
}
export interface WorldEmbedReport {
  ok: true;
  dryRun: boolean;
  model: string;
  dim: number;
  sendDimensions: boolean;
  totalCanonEntries: number;
  unchangedInWorld: number;
  restoredFromCache: number;
  embeddedViaApi: number;
  remainingPending: number;
  prunedStaleRows: number;
  vectorBridges: number;
  bridgeElapsedMs: number;
  estimatedPendingChars: number;
  elapsedMs: number;
}
export interface VectorBridgeSyncReport {
  ok: true;
  model: string;
  dim: number;
  eligibleEntries: number;
  vectorBridges: number;
  elapsedMs: number;
}
export interface PriorEmbeddingMeta { model: string; dim: number; sendDimensions: boolean }

type Input = { id: string; text: string; hash: string };
const boundedInt = (value: number, min: number, max: number) => Number.isSafeInteger(value) && value >= min && value <= max;
const defaultCacheFile = (worldFile: string) => join(dirname(worldFile), 'cache', 'embeddings.sqlite');
const failIfAborted = (signal?: AbortSignal) => { if (signal?.aborted) throw new WorldEmbedError('aborted'); };

function readWithoutSideEffects(file: string): ReadonlyDb {
  // SQLite's plain read-only open can create sidecars. Use immutable only for checkpointed files.
  if (!existsSync(file + '-wal')) return openReadonlyDb(pathToFileURL(resolve(file)).href + '?mode=ro&immutable=1');
  if (!existsSync(file + '-shm')) throw new WorldEmbedError('database');
  return openReadonlyDb(file);
}

function readMeta(db: DbReader, table: 'meta' | 'embedding_cache_meta', prefix: 'embedding_' | 'last_'): PriorEmbeddingMeta | undefined {
  const keys = [prefix + 'model', prefix + 'dim', prefix + 'send_dim'] as const;
  const meta = new Map(db.all('SELECT key, value FROM ' + table + ' WHERE key IN (?, ?, ?)', ...keys)
    .map(({ key, value }) => [key, value]));
  const model = meta.get(keys[0]);
  const rawDim = meta.get(keys[1]);
  if (typeof model !== 'string' || !model.trim() || typeof rawDim !== 'string' || !/^[1-9]\d*$/u.test(rawDim)) return;
  const dim = Number(rawDim);
  if (boundedInt(dim, 1, 8_192)) return { model, dim, sendDimensions: shouldRequestEmbeddingDimensions(model, meta.get(keys[2]), dim) };
}

export function readWorldEmbeddingMeta(file = worldMasterPath(), dryRun = true): PriorEmbeddingMeta | undefined {
  try {
    const db = dryRun ? readWithoutSideEffects(file) : openReadonlyDb(file);
    try {
      if (readDatabaseVersion(db, 'world') !== SCHEMA_VERSION) throw new WorldEmbedError('database');
      return readMeta(db, 'meta', 'embedding_');
    } finally { db.close(); }
  } catch { throw new WorldEmbedError('database'); }
}

function inputs(db: DbReader): Input[] {
  const keys = new Map<string, Array<PublicEmbeddingSource['keys'][number]>>();
  for (const { entry_id, key, kind } of db.all(`
    SELECT k.entry_id, k.key, k.kind FROM lore_keys AS k JOIN lore_entries AS e ON e.id = k.entry_id
    WHERE e.status = 'canon' AND k.kind IN ('primary', 'alias')
    ORDER BY k.entry_id, k.kind <> 'primary', k.key
  `)) {
    if (typeof entry_id !== 'string' || typeof key !== 'string' || (kind !== 'primary' && kind !== 'alias')) continue;
    const list = keys.get(entry_id);
    if (list) list.push({ key, kind });
    else keys.set(entry_id, [{ key, kind }]);
  }
  return db.all(`SELECT id, category, title, region, summary_compact, content_core, body_json
    FROM lore_entries WHERE status = 'canon' ORDER BY id`).map((row) => {
    const id = String(row.id);
    const body: unknown = JSON.parse(String(row.body_json));
    const text = buildPublicEmbeddingText({
      id, category: CategoryCodeSchema.parse(row.category), region: RegionSchema.parse(row.region),
      title: String(row.title), summary_compact: String(row.summary_compact), content_core: String(row.content_core),
      body_json: body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {},
      keys: keys.get(id) ?? [],
    });
    return { id, text, hash: computeEmbeddingTextHash(text) };
  });
}

function usable(blob: unknown, dim: number): blob is Uint8Array {
  if (!(blob instanceof Uint8Array) || blob.byteLength !== dim * 4) return false;
  const bytes = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += bytes.getFloat32(i * 4, true) ** 2;
  return Number.isFinite(norm) && norm > 0;
}

function encode(vector: ArrayLike<number>, dim: number): Uint8Array {
  if (vector?.length !== dim) throw new WorldEmbedError('parse');
  let norm = 0;
  for (let i = 0; i < dim; i++) {
    if (!Number.isFinite(vector[i])) throw new WorldEmbedError('parse');
    norm += vector[i]! ** 2;
  }
  if (!(norm > 0) || !Number.isFinite(norm)) throw new WorldEmbedError('parse');
  const result = new Uint8Array(dim * 4);
  const bytes = new DataView(result.buffer);
  const length = Math.sqrt(norm);
  for (let i = 0; i < dim; i++) bytes.setFloat32(i * 4, vector[i]! / length, true);
  return result;
}

function initCache(db: Db, schema = ''): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${schema}embedding_cache_meta (
      key TEXT PRIMARY KEY, value TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS ${schema}embedding_cache (
      text_hash TEXT NOT NULL, model TEXT NOT NULL, dim INTEGER NOT NULL CHECK (dim > 0),
      vec BLOB NOT NULL CHECK (length(vec) = dim * 4), updated_at TEXT NOT NULL,
      PRIMARY KEY (text_hash, model, dim)
    ) STRICT;
  `);
}
const cacheExists = (db: DbReader) => !!db.get("SELECT 1 FROM sqlite_schema WHERE name = 'embedding_cache' AND type = 'table'");
const readCacheVector = (db: DbReader) => db.prepare('SELECT vec FROM embedding_cache WHERE text_hash = ? AND model = ? AND dim = ?');
const readWorldVector = (db: DbReader) => db.prepare(`SELECT vec FROM lore_embeddings
  WHERE entry_id = ? AND text_hash = ? AND model = ? AND dim = ? AND length(vec) = ?`);
const putWorldVector = (db: Db) => db.prepare('INSERT OR REPLACE INTO lore_embeddings(entry_id, model, dim, vec, text_hash) VALUES (?, ?, ?, ?, ?)');

function storeMeta(db: Db, table: 'meta' | 'embedding_cache_meta' | 'vectors.embedding_cache_meta',
  prefix: 'embedding_' | 'last_', { model, dim, sendDimensions }: PriorEmbeddingMeta): void {
  const put = db.prepare('INSERT INTO ' + table + '(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE'
    + ' SET value = excluded.value WHERE value IS NOT excluded.value');
  put.run(prefix + 'model', model);
  put.run(prefix + 'dim', String(dim));
  put.run(prefix + 'send_dim', sendDimensions ? '1' : '0');
}

export function readCachedEmbeddingMeta(cacheFile: string): PriorEmbeddingMeta | undefined {
  if (!existsSync(cacheFile)) return;
  const db = readWithoutSideEffects(cacheFile);
  try { return cacheExists(db) ? readMeta(db, 'embedding_cache_meta', 'last_') : undefined; }
  finally { db.close(); }
}

/** Preserve previous vectors before the world file is replaced. A world without vectors needs no new cache. */
export function archiveWorldEmbeddingsToCache(old: DbReader, cacheFile: string, at: string): PriorEmbeddingMeta | undefined {
  const prior = readMeta(old, 'meta', 'embedding_');
  if (!old.get('SELECT 1 FROM lore_embeddings LIMIT 1')) return prior ?? readCachedEmbeddingMeta(cacheFile);
  mkdirSync(dirname(cacheFile), { recursive: true });
  const cache = openWritableDb(cacheFile);
  try {
    initCache(cache);
    const page = old.prepare('SELECT entry_id, model, dim, vec, text_hash FROM lore_embeddings WHERE entry_id > ? ORDER BY entry_id LIMIT 256');
    const put = cache.prepare('INSERT OR REPLACE INTO embedding_cache(text_hash, model, dim, vec, updated_at) VALUES (?, ?, ?, ?, ?)');
    cache.transaction(() => {
      let cursor = '';
      for (;;) {
        const rows = page.all(cursor);
        if (!rows.length) break;
        for (const { model, dim, vec, text_hash } of rows) {
          if (typeof model === 'string' && typeof text_hash === 'string' && typeof dim === 'number'
            && boundedInt(dim, 1, 8_192) && usable(vec, dim)) put.run(text_hash, model, dim, vec, at);
        }
        cursor = String(rows.at(-1)!.entry_id);
      }
      if (prior) storeMeta(cache, 'embedding_cache_meta', 'last_', prior);
    });
    return prior ?? readMeta(cache, 'embedding_cache_meta', 'last_');
  } finally { cache.close(); }
}

const isLittleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function decodeFloat32(blob: Uint8Array, dim: number): Float32Array | undefined {
  if (blob.byteLength !== dim * 4) return undefined;
  let values: Float32Array;
  if (isLittleEndian && (blob.byteOffset & 3) === 0) {
    values = new Float32Array(blob.buffer, blob.byteOffset, dim);
  } else {
    const bytes = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    values = new Float32Array(dim);
    for (let i = 0; i < dim; i++) values[i] = bytes.getFloat32(i * 4, true);
  }
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += values[i]! * values[i]!;
  return norm > 0 && Number.isFinite(norm) ? values : undefined;
}

export function ensureVectorBridgeTable(db: Db): void {
  if (db.get("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'lore_vector_bridges'")) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS lore_vector_bridges (
      src   TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
      dst   TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
      score REAL NOT NULL CHECK (score > 0 AND score <= 1),
      model TEXT NOT NULL,
      dim   INTEGER NOT NULL CHECK (dim > 0),
      PRIMARY KEY (src, dst)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS idx_vec_bridge_dst ON lore_vector_bridges(dst);
  `);
}

export function rebuildWorldVectorBridges(
  db: Db,
  meta?: Pick<PriorEmbeddingMeta, 'model' | 'dim'>,
  bridgeOptions: Omit<BuildVectorBridgesOptions, 'dimension'> = {},
): { eligibleEntries: number; bridges: number; elapsedMs: number } {
  const t0 = performance.now();
  ensureVectorBridgeTable(db);
  const effective = meta ?? readMeta(db, 'meta', 'embedding_');
  const write = (rows: ReturnType<typeof buildVectorBridges>, model: string, dim: number) => {
    const apply = () => {
      db.run('DELETE FROM lore_vector_bridges');
      if (!rows.length) return;
      const put = db.prepare('INSERT INTO lore_vector_bridges(src, dst, score, model, dim) VALUES (?, ?, ?, ?, ?)');
      for (const { src, dst, score } of rows) put.run(src, dst, score, model, dim);
    };
    if (db.isTransaction) apply();
    else db.transaction(apply);
  };
  if (!effective || !effective.model.trim() || !boundedInt(effective.dim, 1, 8_192)) {
    write([], '', 0);
    return { eligibleEntries: 0, bridges: 0, elapsedMs: performance.now() - t0 };
  }
  const { model, dim } = effective;
  const canonClause = bridgeOptions.includeCanon ? '' : "AND e.category NOT GLOB 'canon_*'";
  const rawNodes = db.all(`
    SELECT e.id, e.category, e.region, e.activation, v.vec
    FROM lore_entries AS e
    JOIN lore_embeddings AS v ON v.entry_id = e.id
    WHERE e.status = 'canon' AND e.activation <> 'manual' ${canonClause}
      AND v.model = ? AND v.dim = ? AND length(v.vec) = ?
    ORDER BY e.id
  `, model, dim, dim * 4);
  const nodes: VectorBridgeNode[] = [];
  for (const row of rawNodes) {
    if (!(row.vec instanceof Uint8Array)) continue;
    const values = decodeFloat32(row.vec, dim);
    if (!values) continue;
    nodes.push({
      id: String(row.id),
      category: CategoryCodeSchema.parse(row.category),
      region: RegionSchema.parse(row.region),
      activation: String(row.activation) as NonNullable<VectorBridgeNode['activation']>,
      status: 'canon',
      values,
    });
  }
  if (nodes.length < 2) {
    write([], model, dim);
    return { eligibleEntries: nodes.length, bridges: 0, elapsedMs: performance.now() - t0 };
  }
  const explicit: Array<readonly [string, string]> = [];
  for (const { src, dst } of db.all('SELECT src, dst FROM lore_relations WHERE weight > 0')) {
    if (typeof src === 'string' && typeof dst === 'string') explicit.push([src, dst]);
  }
  if (bridgeOptions.includeCanon) {
    for (const { src, dst } of db.all("SELECT src, dst FROM canon_refs WHERE section IN ('index', 'public')")) {
      if (typeof src === 'string' && typeof dst === 'string') explicit.push([src, dst]);
    }
  }
  const bridges = buildVectorBridges(nodes, explicit, { ...bridgeOptions, dimension: dim });
  write(bridges, model, dim);
  return { eligibleEntries: nodes.length, bridges: bridges.length, elapsedMs: performance.now() - t0 };
}

export function syncWorldVectorBridges(
  worldFile = worldMasterPath(),
  options: Omit<BuildVectorBridgesOptions, 'dimension'> = {},
): VectorBridgeSyncReport {
  try {
    const db = openWritableDb(worldFile);
    try {
      if (readDatabaseVersion(db, 'world') !== SCHEMA_VERSION) throw new WorldEmbedError('database');
      const meta = readMeta(db, 'meta', 'embedding_');
      const built = rebuildWorldVectorBridges(db, meta, options);
      return {
        ok: true,
        model: meta?.model ?? '',
        dim: meta?.dim ?? 0,
        eligibleEntries: built.eligibleEntries,
        vectorBridges: built.bridges,
        elapsedMs: built.elapsedMs,
      };
    } finally { db.close(); }
  } catch (error) {
    if (error instanceof WorldEmbedError) throw error;
    throw new WorldEmbedError('database');
  }
}

export function rehydrateWorldEmbeddings(db: Db, cacheFile: string, meta: PriorEmbeddingMeta): number {
  if (!existsSync(cacheFile)) return 0;
  const cache = readWithoutSideEffects(cacheFile);
  try {
    if (!cacheExists(cache)) return 0;
    const find = readCacheVector(cache);
    const put = putWorldVector(db);
    const entries = inputs(db);
    return db.transaction(() => {
      let restored = 0;
      for (const { id, hash } of entries) {
        const vec = find.get(hash, meta.model, meta.dim)?.vec;
        if (!usable(vec, meta.dim)) continue;
        put.run(id, meta.model, meta.dim, vec, hash);
        restored++;
      }
      storeMeta(db, 'meta', 'embedding_', meta);
      rebuildWorldVectorBridges(db, meta);
      return restored;
    });
  } finally { cache.close(); }
}

function planWorldEmbed(worldFile: string, cacheFile: string, { model, dim }: PriorEmbeddingMeta, force: boolean, dryRun: boolean) {
  const open = dryRun ? readWithoutSideEffects : openReadonlyDb;
  const world = open(worldFile);
  try {
    if (readDatabaseVersion(world, 'world') !== SCHEMA_VERSION) throw new WorldEmbedError('database');
    const revision = readLoreRevision(world);
    const entries = inputs(world);
    const cache = !force && existsSync(cacheFile) ? open(cacheFile) : undefined;
    try {
      const find = cache && cacheExists(cache) ? readCacheVector(cache) : undefined;
      const local = readWorldVector(world);
      const unchanged: Input[] = [];
      const restore: Array<{ entry: Input; vec: Uint8Array }> = [];
      const missing: Input[] = [];
      for (const entry of entries) {
        if (!force && usable(local.get(entry.id, entry.hash, model, dim, dim * 4)?.vec, dim)) unchanged.push(entry);
        else {
          const vec = find?.get(entry.hash, model, dim)?.vec;
          if (usable(vec, dim)) restore.push({ entry, vec });
          else missing.push(entry);
        }
      }
      return { total: entries.length, revision, unchanged, restore, missing };
    } finally { cache?.close(); }
  } finally { world.close(); }
}

export async function runWorldEmbed(options: WorldEmbedOptions): Promise<WorldEmbedReport> {
  const start = performance.now();
  const { worldFile = worldMasterPath(), cacheFile = defaultCacheFile(worldFile), model, dim,
    sendDimensions = !isNativeFullDimensionModel(model, dim), batchSize = 32, concurrency = 2, limit, dryRun = false, force = false,
    signal, embedBatch, onProgress } = options;
  if (!model.trim() || !boundedInt(dim, 1, 8_192) || !boundedInt(batchSize, 1, 128) || !boundedInt(concurrency, 1, 8)
    || (limit !== undefined && !boundedInt(limit, 1, Number.MAX_SAFE_INTEGER)) || relative(worldFile, cacheFile) === '') {
    throw new WorldEmbedError('options');
  }
  const meta = { model, dim, sendDimensions };
  try {
    failIfAborted(signal);
    const plan = planWorldEmbed(worldFile, cacheFile, meta, force, dryRun);
    const queue = plan.missing.slice(0, limit ?? plan.missing.length);
    let apiEmbedded = 0;
    let prunedStaleRows = 0;
    let vectorBridges = 0;
    let bridgeElapsedMs = 0;
    const report = (): WorldEmbedReport => ({
      ok: true, dryRun, ...meta, totalCanonEntries: plan.total, unchangedInWorld: plan.unchanged.length,
      restoredFromCache: plan.restore.length, embeddedViaApi: apiEmbedded,
      remainingPending: plan.missing.length - queue.length, prunedStaleRows, vectorBridges, bridgeElapsedMs,
      estimatedPendingChars: queue.reduce((length, { text }) => length + [...text].length, 0),
      elapsedMs: performance.now() - start,
    });
    if (dryRun) return report();
    if (queue.length && !embedBatch) throw new WorldEmbedError('channel');
    failIfAborted(signal);

    const db = openWritableDb(worldFile);
    try {
      const verifyRevision = () => {
        if (readLoreRevision(db) !== plan.revision) throw new WorldEmbedError('changed');
      };
      verifyRevision();
      mkdirSync(dirname(cacheFile), { recursive: true });
      db.run('ATTACH DATABASE ? AS vectors', resolve(cacheFile));
      initCache(db, 'vectors.');
      const local = readWorldVector(db);
      const putWorld = putWorldVector(db);
      const insertCache = db.prepare('INSERT OR IGNORE INTO vectors.embedding_cache(text_hash, model, dim, vec, updated_at) VALUES (?, ?, ?, ?, ?)');
      const putCache = db.prepare('INSERT OR REPLACE INTO vectors.embedding_cache(text_hash, model, dim, vec, updated_at) VALUES (?, ?, ?, ?, ?)');
      const progress = () => onProgress?.({ total: plan.total, done: plan.unchanged.length + plan.restore.length + apiEmbedded,
        unchanged: plan.unchanged.length, cacheRestored: plan.restore.length, apiEmbedded });
      db.transaction(() => {
        verifyRevision();
        const at = new Date().toISOString();
        for (const { id, hash } of plan.unchanged) {
          const vec = local.get(id, hash, model, dim, dim * 4)?.vec;
          if (!usable(vec, dim)) throw new WorldEmbedError('changed');
          insertCache.run(hash, model, dim, vec, at);
        }
        for (const { entry: { id, hash }, vec } of plan.restore) putWorld.run(id, model, dim, vec, hash);
      });
      progress();

      const workers = new AbortController();
      const batchSignal = signal ? AbortSignal.any([signal, workers.signal]) : workers.signal;
      let firstFailure: WorldEmbedError | undefined;
      let next = 0;
      const worker = async () => {
        try {
          while (next < queue.length) {
            failIfAborted(batchSignal);
            const offset = next;
            next += batchSize;
            const batch = queue.slice(offset, offset + batchSize);
            let vectors: readonly ArrayLike<number>[];
            try { vectors = await embedBatch!(batch.map(({ text }) => text), batchSignal); }
            catch (error) {
              failIfAborted(batchSignal);
              if (error instanceof WorldEmbedError) throw error;
              throw new WorldEmbedError(error instanceof RouterError ? error.kind : 'retryable');
            }
            failIfAborted(batchSignal);
            if (!Array.isArray(vectors) || vectors.length !== batch.length) throw new WorldEmbedError('parse');
            const encoded = batch.map((_, i) => encode(vectors[i]!, dim));
            // Both writes use one SQLite transaction and are visible only after a complete batch.
            db.transaction(() => {
              verifyRevision();
              const at = new Date().toISOString();
              for (const [i, { id, hash }] of batch.entries()) {
                putCache.run(hash, model, dim, encoded[i]!, at);
                putWorld.run(id, model, dim, encoded[i]!, hash);
              }
            });
            apiEmbedded += batch.length;
            progress();
          }
        } catch (error) {
          firstFailure ??= error instanceof WorldEmbedError ? error : new WorldEmbedError('database');
          workers.abort();
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, Math.ceil(queue.length / batchSize)) }, worker));
      if (firstFailure) throw firstFailure;
      failIfAborted(signal);

      db.transaction(() => {
        verifyRevision();
        prunedStaleRows = Number(db.run(`DELETE FROM lore_embeddings WHERE model <> ? OR dim <> ?
          OR NOT EXISTS (SELECT 1 FROM lore_entries AS e WHERE e.id = entry_id AND e.status = 'canon')`, model, dim).changes);
        const prune = db.prepare('DELETE FROM lore_embeddings WHERE entry_id = ? AND text_hash <> ?');
        for (const { id, hash } of plan.missing.slice(queue.length)) prunedStaleRows += Number(prune.run(id, hash).changes);
        storeMeta(db, 'meta', 'embedding_', meta);
        storeMeta(db, 'vectors.embedding_cache_meta', 'last_', meta);
        const built = rebuildWorldVectorBridges(db, meta, options.bridge);
        vectorBridges = built.bridges;
        bridgeElapsedMs = built.elapsedMs;
      });
      return report();
    } finally { db.close(); }
  } catch (error) {
    if (error instanceof WorldEmbedError) throw error;
    throw new WorldEmbedError('database');
  }
}
