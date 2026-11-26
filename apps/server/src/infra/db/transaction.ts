import type { Db } from './types.ts';

export function inTransaction<T>(db: Db, perform: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = perform();
    if (result && typeof result === 'object' && 'then' in result) {
      throw new Error('Synchronous SQLite transactions cannot contain async work');
    }
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // SQLite can already have rolled back after a fatal error.
    }
    throw error;
  }
}
