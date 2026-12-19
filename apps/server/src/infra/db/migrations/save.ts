import { readFileSync } from 'node:fs';
import { normalizeRealmFields, SaveModeSchema, TimestampSchema, WorldRevisionSchema } from '@wuyu/shared';
import type { SaveMode } from '@wuyu/shared';
import { metadataInt, readDatabaseVersion, readMetadata } from '../database-version.ts';
import type { Db } from '../types.ts';
import { applyV1 } from './v1.ts';

export interface SaveInitialization {
  mode: SaveMode;
  worldMasterRevision?: number;
  createdAt?: string;
  tz?: string;
  dayBoundaryHour?: 4;
}

export interface SaveMetadata {
  mode: SaveMode;
  schemaVersion: number;
  worldMasterRevision: number;
  createdAt: string;
  tz: string;
  dayBoundaryHour: number;
}

function validTz(tz: string): string {
  if (!tz) throw new Error('Invalid save time zone');
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
  } catch {
    throw new Error('Invalid save time zone');
  }
  return tz;
}

function saveMetadata(db: Db): SaveMetadata {
  const fromDb = (key: string) => readMetadata(db, 'save', key);
  const mode = SaveModeSchema.safeParse(fromDb('mode'));
  const createdAt = TimestampSchema.safeParse(fromDb('created_at'));
  const dayBoundaryHour = metadataInt(fromDb('day_boundary_hour') ?? '4');
  if (!mode.success || !createdAt.success || dayBoundaryHour > 23) {
    throw new Error('Invalid save initialization metadata');
  }
  return {
    mode: mode.data, createdAt: createdAt.data,
    schemaVersion: metadataInt(fromDb('schema_version')),
    worldMasterRevision: metadataInt(fromDb('world_master_revision')),
    tz: validTz(fromDb('tz') ?? ''),
    dayBoundaryHour,
  };
}

export function migrateSave(db: Db, initialization?: SaveInitialization): SaveMetadata {
  return db.transaction(() => {
    if (readDatabaseVersion(db, 'save') === 0) {
      if (!initialization || !SaveModeSchema.safeParse(initialization.mode).success) {
        throw new Error('New save requires an explicit formal or sandbox mode');
      }
      const at = TimestampSchema.safeParse(initialization.createdAt ?? new Date().toISOString());
      const revision = WorldRevisionSchema.safeParse(initialization.worldMasterRevision ?? 0);
      if (!at.success || !revision.success || (initialization.dayBoundaryHour ?? 4) !== 4) {
        throw new Error('Invalid save initialization metadata');
      }
      applyV1(db, 'save', at.data, {
        mode: initialization.mode, world_master_revision: String(revision.data), created_at: at.data,
        tz: validTz(initialization.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone),
        day_boundary_hour: '4',
      });
    }
    const existing = saveMetadata(db);
    if (initialization && initialization.mode !== existing.mode) throw new Error('Save mode is immutable');
    return existing;
  });
}

// Explicit opt-in. migrateSave still creates precisely the V1 schema.
export function upgradeSaveV2(db: Db, at = new Date().toISOString()): SaveMetadata {
  at = TimestampSchema.parse(at);
  return db.transaction(() => {
    const version = readDatabaseVersion(db, 'save');
    if (version === 0) throw new Error('Initialize the V1 save before upgrading it');
    saveMetadata(db);
    if (version === 1) {
      db.exec(readFileSync(new URL('save-v2.sql', import.meta.url), 'utf8'));
      db.run('INSERT INTO schema_migrations(version, applied_at) VALUES (2, ?)', at);
      db.run("UPDATE save_meta SET value = '2' WHERE key = 'schema_version'");
      db.exec('PRAGMA user_version = 2');
    }
    return saveMetadata(db);
  });
}

export function upgradeSaveV3(db: Db, at = new Date().toISOString()): SaveMetadata {
  at = TimestampSchema.parse(at);
  return db.transaction(() => {
    const version = readDatabaseVersion(db, 'save');
    if (version < 2) throw new Error('Initialize and upgrade the save to V2 before upgrading to V3');
    saveMetadata(db);
    if (version === 2) {
      db.exec(readFileSync(new URL('save-v3.sql', import.meta.url), 'utf8'));
      db.run('INSERT INTO schema_migrations(version, applied_at) VALUES (3, ?)', at);
      db.run("UPDATE save_meta SET value = '3' WHERE key = 'schema_version'");
      db.exec('PRAGMA user_version = 3');
    }
    return saveMetadata(db);
  });
}

function ensureC5(db: Db) {
  if (!db.all('PRAGMA table_info(agent_tasks)').some(({ name }) => name === 'input_json')) {
    db.exec(readFileSync(new URL('save-c5.sql', import.meta.url), 'utf8'));
  }
}

export function upgradeSaveV4(db: Db, at = new Date().toISOString()): SaveMetadata {
  at = TimestampSchema.parse(at);
  return db.transaction(() => {
    const version = readDatabaseVersion(db, 'save');
    if (version < 3) throw new Error('Initialize and upgrade the save to V3 before upgrading to V4');
    saveMetadata(db);
    if (version === 3) {
      db.exec(readFileSync(new URL('save-v4.sql', import.meta.url), 'utf8'));
      // Only the regenerable projection is normalized. Replays use the existing read-time schemas
      // for the sealed nodes, compressed baselines, deltas, and append-only attempt ledger.
      const update = db.prepare('UPDATE entities SET state_json = ? WHERE id = ?');
      for (const { id, state_json } of db.all('SELECT id, state_json FROM entities')) {
        const raw: unknown = JSON.parse(String(state_json));
        const state = normalizeRealmFields(raw, 'realm', 'realmPhase', true);
        if (state === raw) continue;
        const before = raw as Record<string, unknown>;
        const after = state as Record<string, unknown>;
        if (before.realm !== after.realm || before.realmPhase !== after.realmPhase) {
          update.run(JSON.stringify(after), String(id));
        }
      }
      db.run('INSERT INTO schema_migrations(version, applied_at) VALUES (4, ?)', at);
      db.run("UPDATE save_meta SET value = '4' WHERE key = 'schema_version'");
      db.exec('PRAGMA user_version = 4');
    }
    ensureC5(db);
    return saveMetadata(db);
  });
}

export function upgradeSaveV5(db: Db, at = new Date().toISOString()): SaveMetadata {
  at = TimestampSchema.parse(at);
  return db.transaction(() => {
    const version = readDatabaseVersion(db, 'save');
    if (version < 4) throw new Error('Initialize and upgrade the save to V4 before upgrading to V5');
    if (version === 4) {
      // V4 and the C5 addendum can share a version marker. Complete that addendum first.
      ensureC5(db);
      db.exec(readFileSync(new URL('save-v5.sql', import.meta.url), 'utf8'));
      db.exec(`
        INSERT INTO memory_fts(doc_ref, owner, text)
          SELECT 'summary:' || id, owner, text FROM memory_summaries
          UNION ALL SELECT 'episode:' || id, owner, text FROM memory_episodes
          UNION ALL SELECT 'fact:' || id, subject, predicate || ' ' || object FROM memory_facts WHERE retracted = 0;
        INSERT OR IGNORE INTO memory_entities
          SELECT 'summary', id, owner, season_index FROM memory_summaries
          UNION ALL SELECT 'episode', id, owner, season_index FROM memory_episodes
          UNION ALL SELECT 'fact', id, subject, season_index FROM memory_facts WHERE retracted = 0
          UNION ALL SELECT 'fact', id, object, season_index FROM memory_facts WHERE retracted = 0 AND length(object) <= 160;
        INSERT INTO dynamic_lore_fts(rowid, lore_id, title, summary_compact, content_core, keys_text)
          SELECT rowid, id, title, summary_compact, content_core, keys_json FROM dynamic_lore;
      `);
      db.run('INSERT INTO schema_migrations(version, applied_at) VALUES (5, ?)', at);
      db.run("UPDATE save_meta SET value = '5' WHERE key = 'schema_version'");
      db.exec('PRAGMA user_version = 5');
    }
    return saveMetadata(db);
  });
}

export function upgradeSaveV6(db: Db, at = new Date().toISOString()): SaveMetadata {
  at = TimestampSchema.parse(at);
  return db.transaction(() => {
    const version = readDatabaseVersion(db, 'save');
    if (version < 5) throw new Error('Initialize and upgrade the save to V5 before upgrading to V6');
    saveMetadata(db);
    if (version === 5) {
      db.exec(readFileSync(new URL('save-v6.sql', import.meta.url), 'utf8'));
      db.run('INSERT INTO schema_migrations(version, applied_at) VALUES (6, ?)', at);
      db.run("UPDATE save_meta SET value = '6' WHERE key = 'schema_version'");
      db.exec('PRAGMA user_version = 6');
    }
    return saveMetadata(db);
  });
}

export function upgradeSaveV7(db: Db, at = new Date().toISOString()): SaveMetadata {
  at = TimestampSchema.parse(at);
  return db.transaction(() => {
    const version = readDatabaseVersion(db, 'save');
    if (version < 6) throw new Error('Upgrade the save to V6 before upgrading to V7');
    saveMetadata(db);
    if (version === 6) {
      db.exec(readFileSync(new URL('save-v7.sql', import.meta.url), 'utf8'));
      db.run('INSERT INTO schema_migrations(version, applied_at) VALUES (7, ?)', at);
      db.run("UPDATE save_meta SET value = '7' WHERE key = 'schema_version'");
      db.exec('PRAGMA user_version = 7');
    }
    return saveMetadata(db);
  });
}

export function upgradeSaveV8(db: Db, at = new Date().toISOString()): SaveMetadata {
  at = TimestampSchema.parse(at);
  return db.transaction(() => {
    const version = readDatabaseVersion(db, 'save');
    if (version < 7) throw new Error('Upgrade the save to V7 before upgrading to V8');
    saveMetadata(db);
    if (version === 7) {
      db.exec(readFileSync(new URL('save-v8.sql', import.meta.url), 'utf8'));
      db.run('INSERT INTO schema_migrations(version, applied_at) VALUES (8, ?)', at);
      db.run("UPDATE save_meta SET value = '8' WHERE key = 'schema_version'");
      db.exec('PRAGMA user_version = 8');
    }
    return saveMetadata(db);
  });
}

export function upgradeSaveV9(db: Db, at = new Date().toISOString()): SaveMetadata {
  at = TimestampSchema.parse(at);
  return db.transaction(() => {
    const version = readDatabaseVersion(db, 'save');
    if (version < 8) throw new Error('Upgrade the save to V8 before upgrading to V9');
    saveMetadata(db);
    if (version === 8) {
      db.exec(readFileSync(new URL('save-v9.sql', import.meta.url), 'utf8'));
      db.run('INSERT INTO schema_migrations(version, applied_at) VALUES (9, ?)', at);
      db.run("UPDATE save_meta SET value = '9' WHERE key = 'schema_version'");
      db.exec('PRAGMA user_version = 9');
    }
    return saveMetadata(db);
  });
}
