import { readDatabaseVersion } from '../database-version.ts';
import { openReadonlyDb } from '../node-sqlite.ts';
import type { ReadonlyDb } from '../types.ts';

export { openReadonlyDb } from '../node-sqlite.ts';
export { readDatabaseVersion, readLoreRevision, SAVE_SCHEMA_VERSION } from '../database-version.ts';
export type { DbNamedBindings, DbReader, DbRow, DbValue, ReadonlyDb, ReadonlyStatement } from '../types.ts';

export function openWorldMasterReadonly(file: string): ReadonlyDb {
  const db = openReadonlyDb(file);
  try {
    if (readDatabaseVersion(db, 'world') === 0) throw new Error('World master has not been initialized');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
