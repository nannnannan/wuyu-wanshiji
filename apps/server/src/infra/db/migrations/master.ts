import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { categoryBodyJsonSchema, TAXONOMY, TAXONOMY_VERSION } from '@wuyu/shared';
import { estimateTokens } from '../../index.ts';
import { readDatabaseVersion, readLoreRevision, SCHEMA_VERSION } from '../database-version.ts';
import { inSchemaRebuild } from '../node-sqlite.ts';
import type { Db } from '../types.ts';
import { applyV1 } from './v1.ts';

export function migrateWorldMaster(db: Db): { schemaVersion: number; loreRevision: number } {
  const result = () => ({ schemaVersion: SCHEMA_VERSION, loreRevision: readLoreRevision(db) });
  if (readDatabaseVersion(db, 'world') === SCHEMA_VERSION) return result();
  return inSchemaRebuild(db, () => {
    const version = readDatabaseVersion(db, 'world');
    if (version === SCHEMA_VERSION) return result(); // A second publisher may have migrated while we waited.
    const at = new Date().toISOString();
    const seedCategories = (canon: boolean) => {
      for (const row of TAXONOMY.filter(({ division }) => (division === 'canon') === canon)) {
        db.run('INSERT INTO lore_categories(code, ord, division, name_zh, default_slot, body_schema) VALUES (?, ?, ?, ?, ?, ?)',
          row.code, row.ord, row.division, row.nameZh, row.defaultSlot, JSON.stringify(categoryBodyJsonSchema(row.code)));
      }
    };
    if (version === 0) {
      applyV1(db, 'world', at, { lore_revision: '0', taxonomy_version: '1', embedding_model: '', embedding_dim: '0' });
      seedCategories(false);
    }
    if (version < 2) {
      db.exec(readFileSync(new URL('world-v2.sql', import.meta.url), 'utf8'));
      seedCategories(true);
      const update = db.prepare('UPDATE lore_entries SET content_hash = ?, public_tokens = ? WHERE id = ?');
      for (const { id, content_core } of db.all('SELECT id, content_core FROM lore_entries')) {
        if (typeof id !== 'string' || typeof content_core !== 'string') throw new Error('Invalid world public body');
        update.run(createHash('sha256').update(content_core).digest('hex'), estimateTokens(content_core), id);
      }
      db.run("UPDATE meta SET value = ? WHERE key = 'taxonomy_version'", String(TAXONOMY_VERSION));
      db.run('INSERT INTO schema_migrations VALUES (2, ?)', at);
    }
    db.exec(readFileSync(new URL('world-v3.sql', import.meta.url), 'utf8'));
    db.run("UPDATE meta SET value = '3' WHERE key = 'schema_version'");
    db.run('INSERT INTO schema_migrations VALUES (3, ?)', at);
    db.exec('PRAGMA user_version = 3');
    return result();
  });
}
