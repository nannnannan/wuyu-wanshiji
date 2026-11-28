import { createHash } from 'node:crypto';
import { SeedBundleSchema, TimestampSchema } from '@wuyu/shared';
import type { LoreKey, SeedEntry } from '@wuyu/shared';
import { migrateWorldMaster, openWritableDb } from '../../../infra/db/index.ts';
import type { Db, DbValue } from '../../../infra/db/index.ts';
import { readDatabaseVersion, readLoreRevision, SCHEMA_VERSION } from '../../../infra/db/read/index.ts';
import { estimateTokens } from '../../../infra/index.ts';

export class SeedError extends Error {}

const columns = [
  'id', 'category', 'title', 'region', 'location_id', 'faction_id', 'alignment', 'importance',
  'activation', 'priority', 'realm_visibility', 'summary_compact', 'content_core',
  'body_json', 'bind_json', 'match_json', 'recursion', 'group_key', 'group_priority',
  'group_override', 'group_weight', 'timed_json', 'flavor_prob', 'profiles', 'status', 'version',
  'schema_version', 'batch_id', 'updated_at', 'content_hash', 'public_tokens',
] as const;
type EntryValues = Record<(typeof columns)[number], DbValue>;
const upsertEntrySql = 'INSERT INTO lore_entries (' + columns.join(', ') + ') VALUES ('
  + columns.map(() => '?').join(', ') + ') ON CONFLICT(id) DO UPDATE SET '
  + columns.slice(1).map((col) => col + ' = excluded.' + col).join(', ');

function toEntryValues(entry: SeedEntry, updatedAt: string): EntryValues {
  return {
    ...entry,
    content_hash: createHash('sha256').update(entry.content_core).digest('hex'),
    public_tokens: estimateTokens(entry.content_core),
    body_json: JSON.stringify(entry.body_json),
    bind_json: JSON.stringify(entry.bind_json),
    match_json: JSON.stringify(entry.match_json),
    timed_json: JSON.stringify(entry.timed_json),
    updated_at: updatedAt,
  };
}

function keyCompare(a: LoreKey, b: LoreKey): number {
  if (a.key !== b.key) return a.key < b.key ? -1 : 1;
  return a.kind === b.kind ? 0 : a.kind < b.kind ? -1 : 1;
}

function storeEntry(db: Db, entry: SeedEntry, at: string): boolean {
  const previous = db.get('SELECT * FROM lore_entries WHERE id = ?', entry.id);
  const gate = JSON.stringify(entry.secret_gate ?? {});
  if (previous) {
    if (previous.source !== 'seed') throw new SeedError('A seed cannot replace an imported canon entry');
    const secret = db.get('SELECT body, gate_json, leak_terms FROM lore_secrets WHERE entry_id = ?', entry.id);
    const oldKeys = db.all('SELECT key, kind, weight FROM lore_keys WHERE entry_id = ?', entry.id);
    if (typeof previous.version !== 'number' || typeof previous.updated_at !== 'string') {
      throw new SeedError('Stored lore version is invalid');
    }
    if (entry.version < previous.version) throw new SeedError('Seed version is older than its stored lore entry');
    if (entry.version === previous.version) {
      const compare = toEntryValues(entry, entry.updated_at ?? previous.updated_at);
      const sameKeys = oldKeys.length === entry.keys.length && entry.keys.every((key) =>
        oldKeys.some((old) => old.key === key.key && old.kind === key.kind && old.weight === key.weight));
      const sameSecret = entry.content_secret === null ? !secret : secret?.body === entry.content_secret && secret.gate_json === gate;
      if (!sameKeys || !sameSecret || columns.some((col) => previous[col] !== compare[col])) {
        throw new SeedError('Seed conflicts with an existing entry version; increase the entry version');
      }
      return false;
    }
    const snapshot = {
      entry: previous, keys: oldKeys, ...(secret ? { secret } : {}),
      lore_relations: db.all('SELECT * FROM lore_relations WHERE src = ? ORDER BY dst, rel', entry.id),
      canon_facts: db.all('SELECT * FROM canon_facts WHERE entry_id = ? ORDER BY id', entry.id),
    };
    db.run('INSERT INTO lore_history(entry_id, version, snapshot, batch_id, changed_at) VALUES (?, ?, ?, ?, ?)',
      entry.id, previous.version, JSON.stringify(snapshot), entry.batch_id, at);
    db.run('DELETE FROM lore_keys WHERE entry_id = ?', entry.id);
    if (previous.title !== entry.title || previous.summary_compact !== entry.summary_compact
      || previous.content_core !== entry.content_core || entry.status === 'deprecated') {
      db.run('DELETE FROM lore_embeddings WHERE entry_id = ?', entry.id);
    }
  }
  const values = toEntryValues(entry, entry.updated_at ?? at);
  db.run(upsertEntrySql, ...columns.map((col) => values[col]));
  if (entry.content_secret === null) db.run('DELETE FROM lore_secrets WHERE entry_id = ?', entry.id);
  else db.run(`INSERT INTO lore_secrets(entry_id, body, gate_json) VALUES (?, ?, ?)
    ON CONFLICT(entry_id) DO UPDATE SET body = excluded.body, gate_json = excluded.gate_json, leak_terms = '[]'`,
  entry.id, entry.content_secret, gate);
  for (const { key, kind, weight } of [...entry.keys].sort(keyCompare)) {
    db.run('INSERT INTO lore_keys(entry_id, key, kind, weight) VALUES (?, ?, ?, ?)', entry.id, key, kind, weight);
  }
  return true;
}

export interface SeedPublication {
  loreRevision: number;
  entries: number;
  changed: boolean;
}

export function publishSeedBundle(db: Db, input: unknown, at = new Date().toISOString()): SeedPublication {
  const bundle = SeedBundleSchema.safeParse(input);
  if (!bundle.success) {
    const path = bundle.error.issues[0]?.path;
    // Only schema paths, never author-supplied values or Zod issue bodies, leave the seed loader.
    const hint = path?.map((part) => typeof part === 'number' ? '[' + part + ']' : '.' + String(part))
      .join('').replace(/^\./u, '');
    throw new SeedError('Invalid seed bundle' + (hint ? ' at ' + hint : ''));
  }
  if (!TimestampSchema.safeParse(at).success) throw new SeedError('Invalid seed publication timestamp');
  return db.transaction(() => {
    if (readDatabaseVersion(db, 'world') !== SCHEMA_VERSION) throw new SeedError('Migrate the world master before publishing');
    // Forward references and cycles in a bundle are allowed, but dangling references cannot commit.
    db.exec('PRAGMA defer_foreign_keys = ON');
    let changed = false;
    for (const entry of bundle.data.entries) changed = storeEntry(db, entry, at) || changed;
    for (const { src, dst, rel, weight, note } of bundle.data.lore_relations) {
      const result = db.run(`
        INSERT INTO lore_relations(src, dst, rel, weight, note) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(src, dst, rel) DO UPDATE SET weight = excluded.weight, note = excluded.note
        WHERE lore_relations.weight IS NOT excluded.weight OR lore_relations.note IS NOT excluded.note
      `, src, dst, rel, weight, note);
      changed = result.changes !== 0 || changed;
    }
    // Facts are additive claims; repeated claims are idempotent and cannot weaken an established lock.
    for (const { subject, predicate, object, entry_id, functional, locked } of bundle.data.canon_facts) {
      const result = db.run(`
        INSERT INTO canon_facts(subject, predicate, object, entry_id, functional, locked) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(subject, predicate, object, entry_id) DO UPDATE
          SET functional = max(canon_facts.functional, excluded.functional),
              locked = max(canon_facts.locked, excluded.locked)
        WHERE excluded.functional > canon_facts.functional OR excluded.locked > canon_facts.locked
      `, subject, predicate, object, entry_id, Number(functional), Number(locked));
      changed = result.changes !== 0 || changed;
    }
    const revision = readLoreRevision(db);
    if (changed) {
      if (revision === Number.MAX_SAFE_INTEGER) throw new SeedError('Lore revision limit reached');
      db.run("UPDATE meta SET value = ? WHERE key = 'lore_revision'", String(revision + 1));
    }
    return { loreRevision: revision + Number(changed), entries: bundle.data.entries.length, changed };
  });
}

export function seedWorldMaster(file: string, input: unknown): SeedPublication {
  const db = openWritableDb(file);
  try {
    migrateWorldMaster(db);
    return publishSeedBundle(db, input);
  } finally {
    db.close();
  }
}
