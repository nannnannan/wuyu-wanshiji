import { readDatabaseVersion, SCHEMA_VERSION } from '../database-version.ts';
import { openReadonlyDb } from '../node-sqlite.ts';
import type { ReadonlyDb } from '../types.ts';

export { openReadonlyDb } from '../node-sqlite.ts';
export { readDatabaseVersion, readLoreRevision, SAVE_SCHEMA_VERSION, SCHEMA_VERSION } from '../database-version.ts';
export type { DbNamedBindings, DbReader, DbRow, DbValue, ReadonlyDb, ReadonlyStatement } from '../types.ts';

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
