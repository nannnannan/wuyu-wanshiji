import type { DbReader } from './types.ts';

export const SCHEMA_VERSION = 2;
export const SAVE_SCHEMA_VERSION = 3;
export type DatabaseKind = 'world' | 'save';

export function metadataTable(kind: DatabaseKind): 'meta' | 'save_meta' {
  return kind === 'world' ? 'meta' : 'save_meta';
}

export function readMetadata(db: DbReader, kind: DatabaseKind, key: string): string | undefined {
  const value = db.get('SELECT value FROM ' + metadataTable(kind) + ' WHERE key = ?', key)?.value;
  if (value !== undefined && typeof value !== 'string') throw new Error('Invalid database metadata');
  return value;
}

export function metadataInt(value: string | undefined): number {
  if (value === undefined || !/^(0|[1-9][0-9]*)$/u.test(value)) throw new Error('Invalid database metadata');
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error('Invalid database metadata');
  return number;
}

export function readDatabaseVersion(db: DbReader, kind: DatabaseKind): number {
  const supported = kind === 'save' ? SAVE_SCHEMA_VERSION : SCHEMA_VERSION;
  const native = db.get('PRAGMA user_version')?.user_version;
  if (typeof native !== 'number' || native < 0) throw new Error('Invalid SQLite user_version');
  if (native > supported) throw new Error('Unsupported future database schema version');

  const objects = new Set(db.all("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'")
    .map((row) => row.name));
  const other = metadataTable(kind === 'world' ? 'save' : 'world');
  if (objects.has(other)) throw new Error('Wrong database kind');
  if (!objects.has('schema_migrations')) {
    if (native !== 0 || objects.size > 0) throw new Error('Unrecognized database schema; no migration ledger');
    return 0;
  }
  const versions = db.all('SELECT version FROM schema_migrations ORDER BY version').map((row) => row.version);
  if (versions.some((version) => typeof version === 'number' && version > supported)) {
    throw new Error('Unsupported future database schema version');
  }
  if (!objects.has(metadataTable(kind))) throw new Error('Database metadata table is missing');
  const metadata = metadataInt(readMetadata(db, kind, 'schema_version'));
  if (metadata > supported) throw new Error('Unsupported future database schema version');
  if (native === 0 || metadata !== native || versions.length !== native
    || versions.some((version, index) => version !== index + 1)) {
    throw new Error('Inconsistent database schema version');
  }
  return native;
}

export function readLoreRevision(db: DbReader): number {
  return metadataInt(readMetadata(db, 'world', 'lore_revision'));
}
