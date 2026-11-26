import { categoryBodyJsonSchema, TAXONOMY, TAXONOMY_VERSION } from '@wuyu/shared';
import { readDatabaseVersion, readLoreRevision, SCHEMA_VERSION } from '../database-version.ts';
import type { Db } from '../types.ts';
import { applyV1 } from './v1.ts';

export function migrateWorldMaster(db: Db): { schemaVersion: number; loreRevision: number } {
  return db.transaction(() => {
    if (readDatabaseVersion(db, 'world') === 0) {
      applyV1(db, 'world', new Date().toISOString(), {
        lore_revision: '0', taxonomy_version: String(TAXONOMY_VERSION), embedding_model: '', embedding_dim: '0',
      });
      for (const { code, ord, division, nameZh, defaultSlot } of TAXONOMY) {
        db.run('INSERT INTO lore_categories(code, ord, division, name_zh, default_slot, body_schema) VALUES (?, ?, ?, ?, ?, ?)',
          code, ord, division, nameZh, defaultSlot, JSON.stringify(categoryBodyJsonSchema(code)));
      }
    }
    return { schemaVersion: SCHEMA_VERSION, loreRevision: readLoreRevision(db) };
  });
}
