import { createHash } from 'node:crypto';
import { SeedBundleSchema, TimestampSchema } from '@wuyu/shared';
import type { LoreKey, Milestone, SeedBundle, SeedEntry } from '@wuyu/shared';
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

export interface SeedProvenance {
  batch: string;
  shardOf(id: string): { shard_no: number; milestone: Milestone } | undefined;
  leakTerms?: ReadonlyMap<string, readonly string[]>;
}

function entryWriter(db: Db, at: string, hasBridges: boolean, provenance?: SeedProvenance) {
  const readEntry = db.prepare('SELECT * FROM lore_entries WHERE id = ?');
  const readOwner = db.prepare('SELECT batch_code FROM lore_pack_entries WHERE entry_id = ?');
  const readSecret = db.prepare('SELECT body, gate_json, leak_terms FROM lore_secrets WHERE entry_id = ?');
  const readKeys = db.prepare('SELECT key, kind, weight FROM lore_keys WHERE entry_id = ?');
  const upsertEntry = db.prepare(upsertEntrySql);
  const removeSecret = db.prepare('DELETE FROM lore_secrets WHERE entry_id = ?');
  const writeSecret = db.prepare(`INSERT INTO lore_secrets(entry_id, body, gate_json, leak_terms) VALUES (?, ?, ?, ?)
    ON CONFLICT(entry_id) DO UPDATE SET body = excluded.body, gate_json = excluded.gate_json, leak_terms = excluded.leak_terms`);
  const setTerms = db.prepare('UPDATE lore_secrets SET leak_terms = ? WHERE entry_id = ?');
  const addKey = db.prepare('INSERT INTO lore_keys(entry_id, key, kind, weight) VALUES (?, ?, ?, ?)');
  return (entry: SeedEntry): boolean => {
    const previous = readEntry.get(entry.id);
    const gate = JSON.stringify(entry.secret_gate ?? {});
    const terms = JSON.stringify(provenance?.leakTerms?.get(entry.id) ?? []);
    if (previous) {
      if (previous.source !== 'seed') throw new SeedError('A seed cannot replace an imported canon entry');
      if (readOwner.get(entry.id)?.batch_code !== provenance?.batch) throw new SeedError('A seed cannot change its source batch');
      const secret = readSecret.get(entry.id);
      const oldKeys = readKeys.all(entry.id);
      const sameKeys = oldKeys.length === entry.keys.length && entry.keys.every((key) =>
        oldKeys.some((old) => old.key === key.key && old.kind === key.kind && old.weight === key.weight));
      if (typeof previous.version !== 'number' || typeof previous.updated_at !== 'string') {
        throw new SeedError('Stored lore version is invalid');
      }
      if (entry.version < previous.version) throw new SeedError('Seed version is older than its stored lore entry');
      if (entry.version === previous.version) {
        const compare = toEntryValues(entry, entry.updated_at ?? previous.updated_at);
        const sameSecret = entry.content_secret === null ? !secret : secret?.body === entry.content_secret && secret.gate_json === gate;
        if (!sameKeys || !sameSecret || columns.some((col) => previous[col] !== compare[col])) {
          throw new SeedError('Seed conflicts with an existing entry version; increase the entry version');
        }
        // Derived terms can change when another pack publishes a word, without revising this entry.
        if (provenance && secret && secret.leak_terms !== terms) {
          setTerms.run(terms, entry.id);
          return true;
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
        || previous.content_core !== entry.content_core || previous.body_json !== JSON.stringify(entry.body_json)
        || previous.category !== entry.category || previous.region !== entry.region || !sameKeys || previous.status !== entry.status) {
        db.run('DELETE FROM lore_embeddings WHERE entry_id = ?', entry.id);
        if (hasBridges) db.run('DELETE FROM lore_vector_bridges WHERE src = ? OR dst = ?', entry.id, entry.id);
      }
    }
    const values = toEntryValues(entry, entry.updated_at ?? at);
    upsertEntry.run(...columns.map((col) => values[col]));
    if (entry.content_secret === null) {
      if (previous) removeSecret.run(entry.id);
    } else writeSecret.run(entry.id, entry.content_secret, gate, terms);
    for (const { key, kind, weight } of [...entry.keys].sort(keyCompare)) {
      addKey.run(entry.id, key, kind, weight);
    }
    return true;
  };
}

export interface SeedPublication {
  loreRevision: number;
  entries: number;
  changed: boolean;
}

export function parseSeedBundle(input: unknown): SeedBundle {
  const bundle = SeedBundleSchema.safeParse(input);
  if (!bundle.success) {
    const path = bundle.error.issues[0]?.path;
    // Only schema paths, never author-supplied values or Zod issue bodies, leave the seed loader.
    const hint = path?.map((part) => typeof part === 'number' ? '[' + part + ']' : '.' + String(part))
      .join('').replace(/^\./u, '');
    throw new SeedError('Invalid seed bundle' + (hint ? ' at ' + hint : ''));
  }
  return bundle.data;
}

/** Stage rows without committing or bumping the revision. The caller owns the transaction. */
export function stageSeedBundle(db: Db, bundle: SeedBundle, at: string, provenance?: SeedProvenance): boolean {
  if (!db.isTransaction) throw new SeedError('Seed staging requires an active transaction');
  let changed = false;
  const hasBridges = !!db.get("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'lore_vector_bridges'");
  const storeEntry = entryWriter(db, at, hasBridges, provenance);
  const putOrigin = provenance && db.prepare(`INSERT INTO lore_pack_entries(entry_id, batch_code, shard_no, milestone)
    VALUES (?, ?, ?, ?) ON CONFLICT(entry_id) DO UPDATE SET shard_no = excluded.shard_no, milestone = excluded.milestone
    WHERE shard_no IS NOT excluded.shard_no OR milestone IS NOT excluded.milestone`);
  for (const entry of bundle.entries) {
    changed = storeEntry(entry) || changed;
    if (provenance && putOrigin) {
      const origin = provenance.shardOf(entry.id);
      if (!origin) throw new SeedError('Missing shard provenance for a pack entry');
      changed = putOrigin.run(entry.id, provenance.batch, origin.shard_no, origin.milestone).changes !== 0 || changed;
    }
  }
  const relation = db.prepare(`
      INSERT INTO lore_relations(src, dst, rel, weight, note) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(src, dst, rel) DO UPDATE SET weight = excluded.weight, note = excluded.note
      WHERE lore_relations.weight IS NOT excluded.weight OR lore_relations.note IS NOT excluded.note
  `);
  const dropBridgePair = hasBridges
    ? db.prepare('DELETE FROM lore_vector_bridges WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?)')
    : undefined;
  for (const { src, dst, rel, weight, note } of bundle.lore_relations) {
    changed = relation.run(src, dst, rel, weight, note).changes !== 0 || changed;
    if (weight > 0 && dropBridgePair) dropBridgePair.run(src, dst, dst, src);
  }
  // Facts are additive claims; repeated claims are idempotent and cannot weaken an established lock.
  const fact = db.prepare(`
      INSERT INTO canon_facts(subject, predicate, object, entry_id, functional, locked) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(subject, predicate, object, entry_id) DO UPDATE
        SET functional = max(canon_facts.functional, excluded.functional),
            locked = max(canon_facts.locked, excluded.locked)
      WHERE excluded.functional > canon_facts.functional OR excluded.locked > canon_facts.locked
  `);
  for (const { subject, predicate, object, entry_id, functional, locked } of bundle.canon_facts) {
    changed = fact.run(subject, predicate, object, entry_id, Number(functional), Number(locked)).changes !== 0 || changed;
  }
  return changed;
}

export function publishSeedBundle(db: Db, input: unknown, at = new Date().toISOString()): SeedPublication {
  const bundle = parseSeedBundle(input);
  if (!TimestampSchema.safeParse(at).success) throw new SeedError('Invalid seed publication timestamp');
  return db.transaction(() => {
    if (readDatabaseVersion(db, 'world') !== SCHEMA_VERSION) throw new SeedError('Migrate the world master before publishing');
    // Forward references and cycles in a bundle are allowed, but dangling references cannot commit.
    db.exec('PRAGMA defer_foreign_keys = ON');
    const changed = stageSeedBundle(db, bundle, at);
    const revision = readLoreRevision(db);
    if (changed) {
      if (revision === Number.MAX_SAFE_INTEGER) throw new SeedError('Lore revision limit reached');
      db.run("UPDATE meta SET value = ? WHERE key = 'lore_revision'", String(revision + 1));
    }
    return { loreRevision: revision + Number(changed), entries: bundle.entries.length, changed };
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
