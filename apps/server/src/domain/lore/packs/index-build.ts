import {
  canonicalize, compareUtf16, expandSlotOwnership, normTitle, SlotProgressSchema, TitleRegistrySchema, UpstreamIdsSchema,
} from '@wuyu/shared';
import type { LoreKey, SeedEntry, SlotProgress, TitleRegistry, UpstreamIds } from '@wuyu/shared';
import { draftCanon } from '../write/canon-mapping.ts';
import type { CanonMapping } from '../write/canon-mapping.ts';
import { sha256 } from '../write/canon-source.ts';
import type { CanonSource } from '../write/canon-source.ts';
import { deriveScopes } from '../write/scope-tree.ts';
import type { ScopeTreeRules } from '../write/scope-tree.ts';
import { canonLeakTerms, directionMasker, packLeakTerms } from './leak.ts';
import type { LoadedPack } from './load.ts';
import { PackDataError, packSchemaError } from './merge.ts';

export interface PackIndexInput {
  source: CanonSource;
  mapping: CanonMapping;
  scopeRules: ScopeTreeRules;
  legacySeeds: readonly SeedEntry[];
  packs: readonly LoadedPack[];
}
export interface PackIndex {
  upstreamIds: UpstreamIds;
  titleRegistry: TitleRegistry;
  slotProgress: SlotProgress;
  files: Readonly<Record<'upstream-ids.json' | 'title-registry.json' | 'slot-progress.json', string>>;
}

type Row = Omit<UpstreamIds['entries'][number], 'scope_id'> & { keys: readonly LoreKey[] };
const byId = (a: { id: string }, b: { id: string }) => compareUtf16(a.id, b.id);
const byNorm = (a: { norm: string; id: string }, b: { norm: string; id: string }) => compareUtf16(a.norm, b.norm) || byId(a, b);

/** Projects only public lookup fields. Canon and package prose never enter the output objects. */
export function buildPackIndex({ source, mapping, scopeRules, legacySeeds, packs: inputPacks }: PackIndexInput): PackIndex {
  const packs = [...inputPacks].sort((a, b) => compareUtf16(a.batch.code, b.batch.code));
  const header = {
    schema_version: 1 as const,
    canon_index_sha256: source.indexSha256,
    packs_digest: sha256(packs.map((pack) => pack.bundleSha256 + pack.metaSha256).join('')),
  };
  const canon = draftCanon(source, mapping).entries;
  const rows: Row[] = canon.map(({ id, title, category, region, location_id, faction_id, keys }) => ({
    id, title, category, source: 'canon', batch_code: null, milestone: null,
    region, alignment: null, location_id, faction_id, keys,
  }));
  const batches: UpstreamIds['batches'] = [];
  const activeByBatch = new Map<string, Set<string>>();
  for (const { batch, bundle, meta, entryOrigins } of packs) {
    const active = new Set<string>();
    for (const { id, title, category, region, alignment, location_id, faction_id, status, keys } of bundle.entries) {
      if (status !== 'canon') continue;
      const origin = entryOrigins.get(id);
      if (!origin) throw new PackDataError('index.entry_origin', batch.code + ' entry is missing shard provenance');
      active.add(id);
      rows.push({ id, title, category, source: 'pack', batch_code: batch.code, milestone: origin.milestone,
        region, alignment, location_id, faction_id, keys });
    }
    activeByBatch.set(batch.code, active);
    batches.push({ batch_code: batch.code, milestones_completed: meta.milestones_completed, entries: active.size });
  }
  if (new Set(rows.map(({ id }) => id)).size !== rows.length) {
    throw new PackDataError('index.duplicate_id', 'Multiple active entries have the same ID');
  }
  rows.sort(byId);
  const scopes = deriveScopes(rows.map((row) => ({ ...row, fromPack: row.source === 'pack' })),
    canon.flatMap(({ refs }) => refs), scopeRules, packs.flatMap(({ meta }) => meta.scope_members));
  const l2 = new Map(scopes.nodes.filter(({ level }) => level === 2).map(({ id, lore_id }) => [lore_id, id]));

  const upstreamIds: UpstreamIds = {
    ...header, entries: rows.map(({ keys: _keys, ...row }) => ({ ...row, scope_id: l2.get(row.id) ?? null })), batches,
  };
  const titleRegistry: TitleRegistry = {
    ...header,
    ids: rows.map(({ id }) => id),
    titles: rows.map(({ title, id }) => ({ norm: normTitle(title), title, id })).sort(byNorm),
    primary_keys: rows.flatMap(({ keys, id }) => keys
      .filter(({ kind }) => kind === 'primary').map(({ key }) => ({ norm: normTitle(key), key, id })))
      .sort((a, b) => byNorm(a, b) || compareUtf16(a.key, b.key)),
    person_names: rows.filter(({ category }) => category === 'canon_fig' || category === 'npc_core' || category === 'npc_archetype')
      .map(({ title, id }) => ({ norm: normTitle(title), name: title, id })).sort(byNorm),
    reserved: [...new Set(legacySeeds.map(({ title }) => title))]
      .map((name) => ({ norm: normTitle(name), name, reason: 'legacy_seed' as const }))
      .sort((a, b) => compareUtf16(a.norm, b.norm) || compareUtf16(a.name, b.name)),
  };

  const owner = expandSlotOwnership();
  if (canon.length !== owner.size || canon.some(({ canon_id, slots }) => !owner.has(canon_id) || slots.length !== 1)) {
    throw new PackDataError('index.slot_registry', 'Canon and the slot ownership table do not match');
  }
  const slotRefs = new Map(canon.flatMap(({ canon_id, slots }) => slots.map(({ slot_id }) => [slot_id, canon_id] as const)));
  if (slotRefs.size !== 262) throw new PackDataError('index.slot_registry', 'Expected 262 distinct canon slots');
  const bound = new Map<string, string>();
  for (const pack of packs) for (const { fills_slot, canon_ref, entry_id } of pack.meta.slot_bindings) {
    if (slotRefs.get(fills_slot) !== canon_ref || owner.get(canon_ref) !== pack.batch.code
      || !activeByBatch.get(pack.batch.code)?.has(entry_id) || bound.has(fills_slot)) {
      throw new PackDataError('index.slot_binding', pack.batch.code + ' has an invalid or duplicate slot binding');
    }
    bound.set(fills_slot, entry_id);
  }
  const canonTerms = canonLeakTerms(canon, legacySeeds);
  const packTerms = packLeakTerms(packs, canon, legacySeeds, mapping.leakTerms.deny);
  const maskDirection = directionMasker([...canonTerms.values(), ...packTerms.values()].flat());
  const slotProgress: SlotProgress = {
    ...header, total: 262, bound: bound.size,
    slots: canon.flatMap(({ canon_id, slots }): SlotProgress['slots'] => slots.map(({ slot_id, direction }) => {
      const entry = bound.get(slot_id) ?? null;
      return {
        slot_id, canon_ref: canon_id, owner_batch: owner.get(canon_id)!, ...maskDirection(direction),
        status: entry === null ? 'open' : 'bound', entry_id: entry,
      };
    })).sort((a, b) => compareUtf16(a.slot_id, b.slot_id)),
  };

  const writeIndex = (name: string, schema: typeof UpstreamIdsSchema | typeof TitleRegistrySchema | typeof SlotProgressSchema, value: unknown) => {
    const result = schema.safeParse(value);
    if (!result.success) throw packSchemaError('index.schema', name, result.error.issues);
    return canonicalize(value, schema);
  };
  return {
    upstreamIds, titleRegistry, slotProgress,
    files: {
      'upstream-ids.json': writeIndex('upstream-ids.json', UpstreamIdsSchema, upstreamIds),
      'title-registry.json': writeIndex('title-registry.json', TitleRegistrySchema, titleRegistry),
      'slot-progress.json': writeIndex('slot-progress.json', SlotProgressSchema, slotProgress),
    },
  };
}
