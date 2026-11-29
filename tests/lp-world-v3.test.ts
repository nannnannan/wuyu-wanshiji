import { join } from 'node:path';
import { expect, it } from 'vitest';
import { migrateWorldMaster, openWritableDb } from '../apps/server/src/infra/db/index.ts';
import { openWorldMasterReadonly, readDatabaseVersion } from '../apps/server/src/infra/db/read/index.ts';
import { publishSeedBundle } from '../apps/server/src/domain/lore/repository.ts';
import { makeBundle, stamp, tempDirectory } from './helpers.ts';

const packTables = ['lore_pack_entries', 'lore_packs', 'pack_scope_members'];

it('migrates a populated v2 world by adding only the pack ledger and keeps the upgrade idempotent', () => {
  const temp = tempDirectory();
  const file = join(temp.path, 'world.db');
  const db = openWritableDb(file);
  try {
    migrateWorldMaster(db);
    publishSeedBundle(db, makeBundle(), stamp);
    // The v3 DDL is additive, so removing just those objects recovers the exact v2 shape.
    db.transaction(() => db.exec(`DROP TABLE pack_scope_members; DROP TABLE lore_pack_entries; DROP TABLE lore_packs;
      DELETE FROM schema_migrations WHERE version = 3;
      UPDATE meta SET value = '2' WHERE key = 'schema_version'; PRAGMA user_version = 2;`));
    expect(readDatabaseVersion(db, 'world')).toBe(2);
    expect(() => openWorldMasterReadonly(file)).toThrow(/needs migration/u);
    const rows = () => ['lore_entries', 'lore_categories', 'lore_keys', 'lore_secrets', 'lore_relations', 'canon_slots', 'canon_refs']
      .map((table) => db.all('SELECT * FROM ' + table + ' ORDER BY rowid'));
    const before = rows();
    const fts = () => db.all("SELECT rowid FROM lore_fts WHERE lore_fts MATCH '玲珑塔'");
    const oldHits = fts();
    expect(oldHits).toHaveLength(1);
    const oldLedger = db.all('SELECT * FROM schema_migrations ORDER BY version');
    expect(migrateWorldMaster(db)).toEqual({ schemaVersion: 3, loreRevision: 1 });
    expect(rows()).toEqual(before);
    expect(fts()).toEqual(oldHits);
    expect(db.all('SELECT * FROM schema_migrations ORDER BY version')).toEqual([...oldLedger, { version: 3, applied_at: expect.any(String) }]);
    expect(db.all("SELECT name, strict FROM pragma_table_list WHERE name IN ('lore_pack_entries', 'lore_packs', 'pack_scope_members') ORDER BY name"))
      .toEqual(packTables.map((name) => ({ name, strict: 1 })));
    for (const name of packTables) expect(db.all('SELECT * FROM ' + name)).toEqual([]);
    expect(db.get("SELECT name FROM sqlite_schema WHERE type = 'index' AND name = 'idx_pack_entries_batch'")).toBeTruthy();
    const ledger = db.all('SELECT * FROM schema_migrations');
    expect(migrateWorldMaster(db)).toEqual({ schemaVersion: 3, loreRevision: 1 });
    expect(db.all('SELECT * FROM schema_migrations')).toEqual(ledger);
    expect(db.all('PRAGMA foreign_key_check')).toEqual([]);
    expect(db.get('PRAGMA foreign_keys')?.foreign_keys).toBe(1);
  } finally { db.close(); temp.cleanup(); }
});

it('rejects a future world version 4 without migrating or changing the ledger', () => {
  const db = openWritableDb(':memory:');
  try {
    migrateWorldMaster(db);
    const ledger = db.all('SELECT * FROM schema_migrations');
    db.exec('PRAGMA user_version = 4');
    expect(() => readDatabaseVersion(db, 'world')).toThrow('Unsupported future database schema version');
    expect(() => migrateWorldMaster(db)).toThrow('Unsupported future database schema version');
    expect(db.all('SELECT * FROM schema_migrations')).toEqual(ledger);
  } finally { db.close(); }
});
