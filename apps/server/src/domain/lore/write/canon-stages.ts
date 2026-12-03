import { randomUUID } from 'node:crypto';
import { CategoryCodeSchema, LoreKeySchema, RegionSchema, ScopeMemberSchema, TimestampSchema } from '@wuyu/shared';
import type { LoreKey, ScopeMember } from '@wuyu/shared';
import type { Db, DbRow, DbValue } from '../../../infra/db/index.ts';
import { readDatabaseVersion, readLoreRevision, SCHEMA_VERSION } from '../../../infra/db/read/index.ts';
import type { DbReader } from '../../../infra/db/read/index.ts';
import { draftCanon, extractLeakTerms, readCanonMapping } from './canon-mapping.ts';
import type { CanonDraft, CanonDrafts, CanonRef, LeakDocument, Sections } from './canon-mapping.ts';
import { CanonImportError } from './canon-source.ts';
import type { CanonSource } from './canon-source.ts';
import { deriveScopes, memberKey, readScopeTree } from './scope-tree.ts';
import type { ScopeLore, ScopeTreeRules } from './scope-tree.ts';

export { CanonImportError } from './canon-source.ts';

type CompareRow = Readonly<Record<string, DbValue>>;
const entryFields = [
  'id', 'canon_id', 'category', 'title', 'region', 'importance', 'activation', 'realm_visibility', 'normative',
  'content_hash', 'summary_compact', 'content_core', 'public_tokens', 'location_id', 'faction_id', 'body_json',
] as const;
type EntryRow = Record<typeof entryFields[number], DbValue>;
const same = (before: CompareRow | undefined, after: CompareRow) =>
  !!before && Object.entries(after).every(([field, value]) => before[field] === value);
const by = <T>(rows: Iterable<T>, key: (row: T) => string) => new Map([...rows].map((row) => [key(row), row]));
const group = <T>(rows: Iterable<T>, key: (row: T) => string): Map<string, T[]> => {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = groups.get(id);
    if (list) list.push(row);
    else groups.set(id, [row]);
  }
  return groups;
};
const refKey = (r: CompareRow) => JSON.stringify([r.src, r.dst, r.section]);
const keyOrder = (keys: readonly LoreKey[]): string => JSON.stringify(keys
  .map(({ key, kind, weight }) => JSON.stringify([key, kind, weight])).sort());
const gateFor = (id: string) => JSON.stringify({ flags: ['secret.' + id] });

const entryUpsert = `INSERT INTO lore_entries (${entryFields.join(', ')}, source, status, version, schema_version, batch_id, updated_at)
  VALUES (${entryFields.map(() => '?').join(', ')}, 'canon', 'canon', ?, ${SCHEMA_VERSION}, ?, ?)
  ON CONFLICT(id) DO UPDATE SET ${entryFields.slice(1).map((col) => col + ' = excluded.' + col).join(', ')},
    status = 'canon', version = excluded.version, schema_version = excluded.schema_version,
    batch_id = excluded.batch_id, updated_at = excluded.updated_at`;

export interface CanonImportReport {
  dryRun: boolean;
  rebuilt: boolean;
  indexSha256: string;
  planSha256: string;
  batchId: string | null;
  entries: number;
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
  loreRevisionBefore: number;
  loreRevisionAfter: number;
  secretEntries: number;
  slots: number;
  headings: CanonDrafts['headings'];
  referenceSections: Sections<{ edges: number; occurrences: number }>;
  downgradedIndexRefs: CanonDrafts['downgradedIndexRefs'];
  scopeCounts: { L0: number; L1: number; L2: number; members: number };
  unassigned: readonly string[];
  unassignedSeeds: readonly string[];
  leakTerms: readonly { id: string; terms: readonly string[] }[];
  derivedChanges: { references: number; slots: number; scopes: number; leakTerms: number };
}

/** Scope planning includes packs, but doesn't need any of their prose. */
export function readSeedScopeLore(db: DbReader, version = SCHEMA_VERSION): ScopeLore[] {
  if (version === 0) return [];
  return db.all(`SELECT e.id, e.category, e.region, e.location_id, e.faction_id,
    ${version >= 3 ? 'p.entry_id IS NOT NULL' : '0'} AS from_pack FROM lore_entries AS e
    ${version >= 3 ? 'LEFT JOIN lore_pack_entries AS p ON p.entry_id = e.id' : ''}
    WHERE e.status = 'canon' ${version >= 2 ? "AND e.source = 'seed'" : ''}`).map((row) => ({
    id: String(row.id), category: CategoryCodeSchema.parse(row.category), region: RegionSchema.parse(row.region),
    location_id: typeof row.location_id === 'string' ? row.location_id : null,
    faction_id: typeof row.faction_id === 'string' ? row.faction_id : null,
    fromPack: row.from_pack === 1,
  }));
}

/** Canon spoiler frequency is based on legacy seeds only, not on the pack catalog. */
export function readCanonLeakCorpus(db: DbReader, version = SCHEMA_VERSION): LeakDocument[] {
  if (version === 0) return [];
  return db.all(`SELECT e.title, e.summary_compact, e.content_core, e.body_json,
    ${version >= 2 ? 's.body' : 'e.content_secret'} AS secret,
    coalesce((SELECT group_concat(k.key, char(10)) FROM lore_keys AS k WHERE k.entry_id = e.id AND k.kind <> 'regex'), '') AS aliases
    FROM lore_entries AS e ${version >= 2 ? 'LEFT JOIN lore_secrets AS s ON s.entry_id = e.id' : ''}
    WHERE e.status = 'canon' ${version >= 2 ? "AND e.source = 'seed'" : ''}
    ${version >= 3 ? 'AND NOT EXISTS (SELECT 1 FROM lore_pack_entries AS p WHERE p.entry_id = e.id)' : ''}`).map((row) => ({
    publicText: [row.title, row.summary_compact, row.content_core, row.body_json, row.aliases].join('\n'),
    hiddenText: typeof row.secret === 'string' ? row.secret : '',
  }));
}

function readExtraMembers(db: DbReader, version: number): ScopeMember[] {
  return version < 3 ? [] : db.all('SELECT scope_id, lore_id, role FROM pack_scope_members ORDER BY scope_id, lore_id, role')
    .map((row) => ScopeMemberSchema.parse(row));
}

function delta<T extends CompareRow>(wanted: ReadonlyMap<string, T>, existing: ReadonlyMap<string, DbRow>) {
  return {
    upsert: [...wanted].filter(([id, value]) => !same(existing.get(id), value)).map(([, value]) => value),
    remove: [...existing].filter(([id]) => !wanted.has(id)).map(([, value]) => value),
  };
}
const changeCount = (d: { upsert: readonly unknown[]; remove: readonly unknown[] }) => d.upsert.length + d.remove.length;
export interface CanonPlanOptions {
  scopeLore?: readonly ScopeLore[];
  leakCorpus?: readonly LeakDocument[];
  extraMembers?: readonly ScopeMember[];
}

/** Both the read-only preview and transaction stage use the same delta logic. */
function makeCanonPlan(db: DbReader, version: number, source: CanonSource, draft: CanonDrafts, rules: ScopeTreeRules,
  opts: CanonPlanOptions) {
  const current = (sql: string) => version >= 2 ? db.all(sql) : [];
  const scopeLore = opts.scopeLore ?? readSeedScopeLore(db, version);
  const seedIds = new Set(scopeLore.map(({ id }) => id));
  const previous = by(current("SELECT * FROM lore_entries WHERE source = 'canon'"), (row) => String(row.id));
  const oldSecrets = by(current(`SELECT s.* FROM lore_secrets AS s JOIN lore_entries AS e ON e.id = s.entry_id WHERE e.source = 'canon'`),
    (row) => String(row.entry_id));
  const keys = group(current(`SELECT k.* FROM lore_keys AS k JOIN lore_entries AS e ON e.id = k.entry_id WHERE e.source = 'canon'`)
    .map(({ entry_id, ...row }) => ({ id: String(entry_id), key: LoreKeySchema.parse(row) })), ({ id }) => id);
  const oldRefs = current(`SELECT r.* FROM canon_refs AS r JOIN lore_entries AS e ON e.id = r.src
    WHERE e.source = 'canon' ORDER BY r.src, r.dst, r.section`);
  const oldSlots = current('SELECT * FROM canon_slots ORDER BY slot_id');
  const refsByEntry = group(oldRefs, ({ src }) => String(src));
  const slotsByEntry = group(oldSlots, ({ entry_id }) => String(entry_id));
  const known = new Set([
    ...draft.entries.map(({ id }) => id),
    ...(version !== 0 ? db.all('SELECT id FROM lore_entries').map(({ id }) => String(id)) : seedIds),
  ]);
  const collision = new Set(version !== 0
    ? db.all('SELECT id FROM lore_entries' + (version >= 2 ? " WHERE source = 'seed'" : '')).map(({ id }) => String(id))
    : seedIds);
  const planned = draft.entries.map((row) => {
    if (collision.has(row.id)) throw new CanonImportError('Canon entry collides with a seed: ' + row.id);
    return { ...row, location_id: row.location_id && known.has(row.location_id) ? row.location_id : null,
      faction_id: row.faction_id && known.has(row.faction_id) ? row.faction_id : null };
  });
  const incoming = new Set(planned.map(({ id }) => id));
  if (incoming.size !== planned.length) throw new CanonImportError('Duplicate canon entry ID');
  const computedTerms = extractLeakTerms(planned, opts.leakCorpus ?? readCanonLeakCorpus(db, version));
  const refs: CanonRef[] = planned.flatMap((row) => row.refs);
  const scopes = deriveScopes([...scopeLore, ...planned], refs, rules, opts.extraMembers ?? readExtraMembers(db, version));
  const scopeRows = delta(by(scopes.nodes, ({ id }) => id), by(current('SELECT * FROM scopes'), ({ id }) => String(id)));
  const scopeMembers = delta(by(scopes.members, memberKey), by(current('SELECT * FROM scope_members'),
    ({ scope_id, lore_id, role }) => JSON.stringify([scope_id, lore_id, role])));
  const refDelta = delta(by(refs.map((ref) => ({ ...ref })), refKey), by(oldRefs, refKey));
  const slotDelta = delta(by(planned.flatMap(({ id, slots }) => slots.map((slot) => ({ ...slot, entry_id: id }))), ({ slot_id }) => slot_id),
    by(oldSlots.filter(({ entry_id }) => previous.has(String(entry_id))), ({ slot_id }) => String(slot_id)));
  const reports = { added: 0, changed: 0, removed: 0, unchanged: 0 };
  const writes: Array<{ entry: CanonDraft; values: EntryRow; old?: DbRow; oldKeys: LoreKey[] }> = [];
  const removals: DbRow[] = [];
  const secretWrites: Array<{ id: string; body: string; terms: string }> = [];
  let termChanges = 0;
  for (const entry of planned) {
    const old = previous.get(entry.id);
    const oldSecret = oldSecrets.get(entry.id);
    const oldKeys = keys.get(entry.id)?.map(({ key }) => key) ?? [];
    const values = Object.fromEntries(entryFields.map((col) => [col, col === 'body_json' ? JSON.stringify(entry[col]) : entry[col]])) as EntryRow;
    const nextTerms = JSON.stringify(computedTerms.get(entry.id) ?? []);
    const bodyDiff = (oldSecret?.body ?? '') !== entry.secret
      || (!!entry.secret && oldSecret?.gate_json !== gateFor(entry.id));
    const termDiff = (oldSecret?.leak_terms ?? '[]') !== nextTerms;
    if (bodyDiff || termDiff) secretWrites.push({ id: entry.id, body: entry.secret, terms: nextTerms });
    if (termDiff) termChanges++;
    // The source hash drives normal versioning. Also catch a real per-entry change from a mapping override.
    if (old?.status === 'canon' && same(old, values) && !bodyDiff && keyOrder(oldKeys) === keyOrder(entry.keys)) {
      reports.unchanged++;
      continue;
    }
    if (old) reports.changed++;
    else reports.added++;
    writes.push({ entry, values, ...(old ? { old } : {}), oldKeys });
  }
  for (const [id, old] of previous) {
    if (old.status === 'canon' && !incoming.has(id)) {
      reports.removed++;
      removals.push(old);
    }
  }
  const derivedChanges = {
    references: changeCount(refDelta), slots: changeCount(slotDelta),
    scopes: changeCount(scopeRows) + changeCount(scopeMembers), leakTerms: termChanges,
  };
  const mutated = reports.added + reports.changed + reports.removed + Object.values(derivedChanges).reduce((a, b) => a + b, 0) > 0;
  const revision = version > 0 ? readLoreRevision(db) : 0;
  if (mutated && revision === Number.MAX_SAFE_INTEGER) throw new CanonImportError('Lore revision limit reached');
  const referenceSections: CanonImportReport['referenceSections'] = {
    index: { edges: 0, occurrences: 0 }, public: { edges: 0, occurrences: 0 },
    secret: { edges: 0, occurrences: 0 }, meta: { edges: 0, occurrences: 0 },
  };
  for (const { section, occurrences } of refs) {
    referenceSections[section].edges++;
    referenceSections[section].occurrences += occurrences;
  }
  const report: CanonImportReport = {
    dryRun: false, rebuilt: false, batchId: null, indexSha256: source.indexSha256, planSha256: source.planSha256,
    ...reports, entries: planned.length, loreRevisionBefore: revision, loreRevisionAfter: revision + Number(mutated),
    secretEntries: planned.filter(({ secret }) => !!secret).length,
    slots: planned.reduce((n, { slots }) => n + slots.length, 0),
    headings: draft.headings, referenceSections, downgradedIndexRefs: draft.downgradedIndexRefs,
    scopeCounts: { L0: scopes.nodes.filter(({ level }) => level === 0).length,
      L1: scopes.nodes.filter(({ level }) => level === 1).length, L2: scopes.nodes.filter(({ level }) => level === 2).length,
      members: scopes.members.length },
    unassigned: scopes.unassigned.filter((id) => incoming.has(id)),
    unassignedSeeds: scopes.unassigned.filter((id) => seedIds.has(id)),
    leakTerms: [...computedTerms].map(([id, terms]) => ({ id, terms })),
    derivedChanges,
  };
  return { report, mutated, writes, removals, secretWrites, oldSecrets, keys, refsByEntry, slotsByEntry,
    refDelta, slotDelta, scopeRows, scopeMembers };
}

export function planCanon(db: Db, source: CanonSource, draft: CanonDrafts, rules: ScopeTreeRules, opts: CanonPlanOptions = {}) {
  if (!db.isTransaction) throw new CanonImportError('Canon planning requires an active transaction');
  const version = readDatabaseVersion(db, 'world');
  if (version !== SCHEMA_VERSION) throw new CanonImportError('Migrate the world master before importing canon');
  return makeCanonPlan(db, version, source, draft, rules, opts);
}

export function previewCanon(db: DbReader, source: CanonSource, draft: CanonDrafts, rules: ScopeTreeRules): CanonImportReport {
  return makeCanonPlan(db, readDatabaseVersion(db, 'world'), source, draft, rules, {}).report;
}

/** Apply a plan inside the writer's transaction. The writer owns the revision bump. */
export function applyCanon(db: Db, p: ReturnType<typeof planCanon>, at: string): CanonImportReport {
  if (!db.isTransaction) throw new CanonImportError('Canon application requires an active transaction');
  if (!TimestampSchema.safeParse(at).success) throw new CanonImportError('Invalid canon import timestamp');
  if (!p.mutated) return p.report;
  const batch = randomUUID();
  const archive = db.prepare('INSERT INTO lore_history(entry_id, version, snapshot, batch_id, changed_at) VALUES (?, ?, ?, ?, ?)');
  const oldVersion = (old: DbRow): number => {
    if (typeof old.version !== 'number' || !Number.isSafeInteger(old.version) || old.version >= Number.MAX_SAFE_INTEGER) {
      throw new CanonImportError('Invalid stored world entry version');
    }
    return old.version;
  };
  const snapshot = (old: DbRow, oldKeys: readonly LoreKey[]) => {
    const id = String(old.id);
    archive.run(id, oldVersion(old), JSON.stringify({ entry: old, keys: oldKeys,
      secret: p.oldSecrets.get(id), canon_refs: p.refsByEntry.get(id) ?? [], canon_slots: p.slotsByEntry.get(id) ?? [] }), batch, at);
  };
  const upsert = db.prepare(entryUpsert);
  const replaceKey = db.prepare('INSERT INTO lore_keys(entry_id, key, kind, weight) VALUES (?, ?, ?, ?)');
  const removeKeys = db.prepare('DELETE FROM lore_keys WHERE entry_id = ?');
  const removeVectors = db.prepare('DELETE FROM lore_embeddings WHERE entry_id = ?');
  const removeBridges = db.get("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'lore_vector_bridges'")
    ? db.prepare('DELETE FROM lore_vector_bridges WHERE src = ? OR dst = ?') : undefined;
  const retire = db.prepare("UPDATE lore_entries SET status = 'deprecated', version = ?, batch_id = ?, updated_at = ? WHERE id = ?");
  for (const { entry, values, old, oldKeys } of p.writes) {
    if (old) snapshot(old, oldKeys);
    upsert.run(...entryFields.map((field) => values[field]), old ? oldVersion(old) + 1 : 1, batch, at);
    const keysChanged = keyOrder(oldKeys) !== keyOrder(entry.keys);
    if (!old || keysChanged) {
      if (old) removeKeys.run(entry.id);
      for (const { key, kind, weight } of entry.keys) replaceKey.run(entry.id, key, kind, weight);
    }
    if (old && (old.title !== entry.title || old.summary_compact !== entry.summary_compact || old.content_core !== entry.content_core
      || old.body_json !== values.body_json || old.category !== entry.category || old.region !== entry.region
      || old.status !== 'canon' || keysChanged)) {
      removeVectors.run(entry.id);
      removeBridges?.run(entry.id, entry.id);
    }
  }
  for (const old of p.removals) {
    const id = String(old.id);
    snapshot(old, p.keys.get(id)?.map(({ key }) => key) ?? []);
    retire.run(oldVersion(old) + 1, batch, at, id);
    removeVectors.run(id);
    removeBridges?.run(id, id);
  }
  const secret = db.prepare(`INSERT INTO lore_secrets(entry_id, body, gate_json, leak_terms) VALUES (?, ?, ?, ?)
    ON CONFLICT(entry_id) DO UPDATE SET body = excluded.body, gate_json = excluded.gate_json, leak_terms = excluded.leak_terms`);
  const removeSecret = db.prepare('DELETE FROM lore_secrets WHERE entry_id = ?');
  for (const row of p.secretWrites) {
    if (row.body) secret.run(row.id, row.body, gateFor(row.id), row.terms);
    else removeSecret.run(row.id);
  }

  const upsertRef = db.prepare(`INSERT INTO canon_refs(src, dst, section, occurrences) VALUES (?, ?, ?, ?)
    ON CONFLICT(src, dst, section) DO UPDATE SET occurrences = excluded.occurrences`);
  const deleteRef = db.prepare('DELETE FROM canon_refs WHERE src = ? AND dst = ? AND section = ?');
  for (const { src, dst, section, occurrences } of p.refDelta.upsert) upsertRef.run(src, dst, section, occurrences);
  for (const row of p.refDelta.remove) deleteRef.run(row.src!, row.dst!, row.section!);
  const upsertSlot = db.prepare(`INSERT INTO canon_slots(slot_id, entry_id, kind, direction) VALUES (?, ?, ?, ?)
    ON CONFLICT(slot_id) DO UPDATE SET entry_id = excluded.entry_id, kind = excluded.kind, direction = excluded.direction`);
  const deleteSlot = db.prepare('DELETE FROM canon_slots WHERE slot_id = ?');
  for (const { slot_id, entry_id, kind, direction } of p.slotDelta.upsert) upsertSlot.run(slot_id, entry_id, kind, direction);
  for (const row of p.slotDelta.remove) deleteSlot.run(row.slot_id!);

  const upsertScope = db.prepare(`INSERT INTO scopes(id, level, kind, parent, lore_id, region, cross_region) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET level = excluded.level, kind = excluded.kind, parent = excluded.parent,
      lore_id = excluded.lore_id, region = excluded.region, cross_region = excluded.cross_region`);
  const deleteScope = db.prepare('DELETE FROM scopes WHERE id = ?');
  const addMember = db.prepare('INSERT INTO scope_members(scope_id, lore_id, role) VALUES (?, ?, ?)');
  const removeMember = db.prepare('DELETE FROM scope_members WHERE scope_id = ? AND lore_id = ? AND role = ?');
  for (const row of p.scopeMembers.remove) removeMember.run(row.scope_id!, row.lore_id!, row.role!);
  for (const row of p.scopeRows.remove) deleteScope.run(row.id!);
  for (const { id, level, kind, parent, lore_id, region, cross_region } of p.scopeRows.upsert) {
    upsertScope.run(id, level, kind, parent, lore_id, region, cross_region);
  }
  for (const { scope_id, lore_id, role } of p.scopeMembers.upsert) addMember.run(scope_id, lore_id, role);
  const { added, changed, removed, unchanged, loreRevisionAfter, indexSha256, planSha256 } = p.report;
  db.run('INSERT INTO canon_imports VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    batch, indexSha256, planSha256, added, changed, removed, unchanged, loreRevisionAfter, at);
  return { ...p.report, batchId: batch };
}

/** The transaction stage. Production callers must use runCanonImport, which validates the source first. */
export function publishCanonSource(db: Db, source: CanonSource, mapping = readCanonMapping(), rules = readScopeTree(),
  at = new Date().toISOString()): CanonImportReport {
  if (!TimestampSchema.safeParse(at).success) throw new CanonImportError('Invalid canon import timestamp');
  const draft = draftCanon(source, mapping);
  return db.transaction(() => {
    db.exec('PRAGMA defer_foreign_keys = ON');
    const plan = planCanon(db, source, draft, rules);
    const report = applyCanon(db, plan, at);
    if (plan.mutated) db.run("UPDATE meta SET value = ? WHERE key = 'lore_revision'", String(report.loreRevisionAfter));
    return report;
  });
}
