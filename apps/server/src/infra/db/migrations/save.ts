import { SaveModeSchema, TimestampSchema, WorldRevisionSchema } from '@wuyu/shared';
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
  dayBoundaryHour: 4;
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
  if (!mode.success || !createdAt.success || fromDb('day_boundary_hour') !== '4') {
    throw new Error('Invalid save initialization metadata');
  }
  return {
    mode: mode.data, createdAt: createdAt.data,
    schemaVersion: metadataInt(fromDb('schema_version')),
    worldMasterRevision: metadataInt(fromDb('world_master_revision')),
    tz: validTz(fromDb('tz') ?? ''),
    dayBoundaryHour: 4,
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
