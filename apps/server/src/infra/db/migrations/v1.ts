import { readFileSync } from 'node:fs';
import { metadataTable } from '../database-version.ts';
import type { DatabaseKind } from '../database-version.ts';
import type { Db } from '../types.ts';

export function applyV1(db: Db, kind: DatabaseKind, at: string, meta: Record<string, string>): void {
  const filename = kind === 'world' ? 'world-v1.sql' : 'save-v1.sql';
  db.exec(readFileSync(new URL(filename, import.meta.url), 'utf8'));
  db.exec(`
    CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY CHECK (version > 0),
      applied_at TEXT NOT NULL
    ) STRICT;
  `);
  for (const [key, value] of Object.entries({ ...meta, schema_version: '1' })) {
    db.run('INSERT INTO ' + metadataTable(kind) + ' (key, value) VALUES (?, ?)', key, value);
  }
  db.run('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)', 1, at);
  db.exec('PRAGMA user_version = 1');
}
