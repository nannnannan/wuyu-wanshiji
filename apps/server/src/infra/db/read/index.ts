import { readDatabaseVersion, SCHEMA_VERSION } from '../database-version.ts';
import { PLAYER_BOOK_ID } from '@wuyu/shared';
import { openReadonlyDb } from '../node-sqlite.ts';
import type { DbReader, ReadonlyDb } from '../types.ts';

export { openReadonlyDb } from '../node-sqlite.ts';
export { readDatabaseVersion, readLoreRevision, SAVE_SCHEMA_VERSION, SCHEMA_VERSION } from '../database-version.ts';
export type { DbNamedBindings, DbReader, DbRow, DbValue, ReadonlyDb, ReadonlyStatement } from '../types.ts';

/** FTS5 trigrams only match literals of at least three code points. */
export function literalTrigramTerms(phrases: readonly string[], limit = 32): string[] {
  return [...new Set(phrases.map((phrase) => phrase.trim()))]
    .filter((phrase) => [...phrase].length >= 3 && !phrase.includes('\0')).slice(0, limit);
}

export function literalFtsQuery(terms: readonly string[]): string {
  return terms.map((term) => '"' + term.replaceAll('"', '""') + '"').join(' OR ');
}

export type DynamicLoreSearch = (query: string, limit: number) => { id: string; raw: number }[] | undefined;
export function searchDynamicLore(db: DbReader, query: string, limit: number) {
  return db.all(`SELECT lore_id AS id, -bm25(dynamic_lore_fts) AS raw FROM dynamic_lore_fts
    WHERE dynamic_lore_fts MATCH ? AND lore_id<>? ORDER BY rank, rowid LIMIT ?`, query,PLAYER_BOOK_ID,limit)
    .map(({ id, raw }) => ({ id: String(id), raw: Number(raw) }));
}

export interface DynamicLoreVectorRow {
  readonly id: string;
  readonly textHash: string;
  readonly vec: Uint8Array;
}
export type DynamicLoreVectorReader = (model: string, dim: number) => readonly DynamicLoreVectorRow[] | undefined;

export function readDynamicLoreVectors(db: DbReader, model: string, dim: number): DynamicLoreVectorRow[] {
  if (!model.trim() || !Number.isSafeInteger(dim) || dim < 1 || !Number.isSafeInteger(dim * 4)) return [];
  const version = Number(db.get('PRAGMA user_version')?.user_version ?? 0);
  if (version < 6) return [];
  const rowBytes = dim * 4;
  return db.all(
    `SELECT lore_id AS id, text_hash AS textHash, vec
     FROM dynamic_lore_vectors
     WHERE model = ? AND dim = ? AND length(vec) = ? AND lore_id<>?
     ORDER BY lore_id`,
    model, dim, rowBytes,PLAYER_BOOK_ID,
  ).flatMap((row) => (typeof row.id === 'string' && typeof row.textHash === 'string' && row.vec instanceof Uint8Array
    && row.vec.byteLength === rowBytes
    ? [{ id: row.id, textHash: row.textHash, vec: row.vec }]
    : []));
}

export function openWorldMasterReadonly(file: string): ReadonlyDb {
  const db = openReadonlyDb(file);
  try {
    const version = readDatabaseVersion(db, 'world');
    if (!version) throw new Error('World master has not been initialized');
    if (version !== SCHEMA_VERSION) throw new Error('World master needs migration; run pnpm canon:import offline');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
