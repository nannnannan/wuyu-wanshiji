import { TimestampSchema } from '@wuyu/shared';
import type { SeedBundle } from '@wuyu/shared';
import { migrateWorldMaster, openWritableDb } from '../../../infra/db/index.ts';
import type { Db } from '../../../infra/db/index.ts';
import { packLeakTerms } from '../packs/leak.ts';
import type { LoadedPack } from '../packs/load.ts';
import { draftCanon } from './canon-mapping.ts';
import type { CanonMapping } from './canon-mapping.ts';
import { CanonImportError } from './canon-source.ts';
import type { CanonSource } from './canon-source.ts';
import { applyCanon, planCanon, readCanonLeakCorpus, readSeedScopeLore } from './canon-stages.ts';
import type { CanonImportReport } from './canon-stages.ts';
import { stageSeedBundle } from './publish-seed.ts';
import { memberKey } from './scope-tree.ts';
import type { ScopeTreeRules } from './scope-tree.ts';

export interface ComposeInput {
  canon: CanonSource;
  mapping: CanonMapping;
  rules: ScopeTreeRules;
  legacySeeds: SeedBundle | null;
  /** Validated input, ordered by the batch dependency graph. */
  packs: readonly LoadedPack[];
}

export interface ComposeReport extends CanonImportReport {
  packs: number;
  pack_entries: number;
  location_city_entries: number;
  warnings: readonly 'no_location_city_entries'[];
}

export function stagePackSideEffects(db: Db, packs: readonly LoadedPack[], at: string): boolean {
  if (!db.isTransaction) throw new CanonImportError('Pack staging requires an active transaction');
  const putPack = db.prepare(`INSERT INTO lore_packs(batch_code, category, wave, milestones, bundle_sha256, meta_sha256, entries, imported_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(batch_code) DO UPDATE SET category = excluded.category, wave = excluded.wave,
      milestones = excluded.milestones, bundle_sha256 = excluded.bundle_sha256, meta_sha256 = excluded.meta_sha256,
      entries = excluded.entries, imported_at = excluded.imported_at
    WHERE category IS NOT excluded.category OR wave IS NOT excluded.wave OR milestones IS NOT excluded.milestones
      OR bundle_sha256 IS NOT excluded.bundle_sha256 OR meta_sha256 IS NOT excluded.meta_sha256 OR entries IS NOT excluded.entries`);
  let changed = false;
  const touch = (result: { changes: number | bigint }) => { if (Number(result.changes) !== 0) changed = true; };
  const explicit = new Map<string, LoadedPack['meta']['scope_members'][number] & { batch_code: string }>();
  const slots = new Map<string, LoadedPack['meta']['slot_bindings'][number]>();
  const batches = new Set<string>();
  for (const { batch, meta, bundle, bundleSha256, metaSha256 } of packs) {
    if (batches.has(batch.code)) throw new CanonImportError('Duplicate pack batch in world assembly');
    batches.add(batch.code);
    touch(putPack.run(batch.code, batch.category, batch.wave, JSON.stringify(meta.milestones_completed),
      bundleSha256, metaSha256, bundle.entries.length, at));
    for (const member of meta.scope_members) {
      const key = memberKey(member);
      const old = explicit.get(key);
      if (old && old.batch_code !== batch.code) throw new CanonImportError('Conflicting pack scope member owners');
      explicit.set(key, { ...member, batch_code: batch.code });
    }
    for (const binding of meta.slot_bindings) {
      if (slots.has(binding.fills_slot)) throw new CanonImportError('Duplicate pack slot binding');
      slots.set(binding.fills_slot, binding);
    }
  }

  const removeMember = db.prepare('DELETE FROM pack_scope_members WHERE scope_id = ? AND lore_id = ? AND role = ?');
  const putMember = db.prepare(`INSERT INTO pack_scope_members(scope_id, lore_id, role, batch_code) VALUES (?, ?, ?, ?)
    ON CONFLICT(scope_id, lore_id, role) DO UPDATE SET batch_code = excluded.batch_code WHERE batch_code IS NOT excluded.batch_code`);
  for (const row of db.all('SELECT scope_id, lore_id, role FROM pack_scope_members')) {
    if (!explicit.has(JSON.stringify([row.scope_id, row.lore_id, row.role]))) {
      touch(removeMember.run(row.scope_id!, row.lore_id!, row.role!));
    }
  }
  for (const { scope_id, lore_id, role, batch_code } of explicit.values()) touch(putMember.run(scope_id, lore_id, role, batch_code));

  const updateSlot = db.prepare('UPDATE canon_slots SET status = ?, filled_by = ? WHERE slot_id = ?');
  for (const row of db.all('SELECT slot_id, entry_id, status, filled_by FROM canon_slots')) {
    const id = String(row.slot_id);
    const binding = slots.get(id);
    if (binding && binding.canon_ref.toLowerCase() !== row.entry_id) throw new CanonImportError('Pack slot references a different canon entry');
    const filled = binding?.entry_id ?? null;
    const status = binding ? 'filled' : 'open';
    if (row.status !== status || row.filled_by !== filled) touch(updateSlot.run(status, filled, id));
    slots.delete(id);
  }
  if (slots.size) throw new CanonImportError('Pack references an unknown canon slot');
  return changed;
}

/** The file overload owns the writable handle and migration for CLI callers. */
export function composeWorld(db: Db, input: ComposeInput, at: string): ComposeReport;
export function composeWorld(file: string, input: ComposeInput, at?: string): ComposeReport;
export function composeWorld(db: Db | string, input: ComposeInput, at = new Date().toISOString()): ComposeReport {
  if (typeof db === 'string') {
    const writer = openWritableDb(db);
    try {
      migrateWorldMaster(writer);
      return composeWorld(writer, input, at);
    } finally { writer.close(); }
  }
  if (!TimestampSchema.safeParse(at).success) throw new CanonImportError('Invalid world assembly timestamp');
  const { canon, mapping, rules, packs, legacySeeds } = input;
  const draft = draftCanon(canon, mapping);
  return db.transaction(() => {
    db.exec('PRAGMA defer_foreign_keys = ON');
    let changed = legacySeeds !== null && stageSeedBundle(db, legacySeeds, at);
    const leakCorpus = readCanonLeakCorpus(db);
    const legacyPublic = [
      ...leakCorpus.map(({ publicText }) => publicText),
      ...(legacySeeds?.lore_relations.flatMap(({ note }) => note === null ? [] : [note]) ?? []),
      ...(legacySeeds?.canon_facts.flatMap(({ subject, predicate, object }) => [subject, predicate, object]) ?? []),
    ];
    const terms = packLeakTerms(packs, draft.entries, legacySeeds?.entries ?? [], mapping.leakTerms.deny, legacyPublic);
    for (const pack of packs) {
      changed = stageSeedBundle(db, pack.bundle, at, {
        batch: pack.batch.code, shardOf: (id) => pack.entryOrigins.get(id), leakTerms: terms,
      }) || changed;
    }
    const plan = planCanon(db, canon, draft, rules, {
      scopeLore: readSeedScopeLore(db), leakCorpus, extraMembers: packs.flatMap(({ meta }) => meta.scope_members),
    });
    const report = applyCanon(db, plan, at);
    changed = stagePackSideEffects(db, packs, at) || plan.mutated || changed;
    if (changed && report.loreRevisionBefore === Number.MAX_SAFE_INTEGER) throw new CanonImportError('Lore revision limit reached');
    const loreRevisionAfter = report.loreRevisionBefore + Number(changed);
    if (changed) db.run("UPDATE meta SET value = ? WHERE key = 'lore_revision'", String(loreRevisionAfter));
    const location_city_entries = Number(db.get("SELECT count(*) AS n FROM lore_entries WHERE category = 'location_city' AND status = 'canon'")?.n);
    return { ...report, loreRevisionAfter, packs: packs.length, pack_entries: packs.reduce((n, pack) => n + pack.bundle.entries.length, 0),
      location_city_entries, warnings: location_city_entries === 0 ? ['no_location_city_entries'] : [] };
  });
}
