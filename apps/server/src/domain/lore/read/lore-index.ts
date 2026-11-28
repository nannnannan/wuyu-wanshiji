import { z } from 'zod';
import {
  BindRuleSchema, CanonRefSectionSchema, CategoryCodeSchema, ContextFactSchema, LoreKeySchema, LoreRelationSchema, MatchRuleSchema,
  OverlayFieldSchema, RealmVisibilitySchema, RegionSchema, ScopeMemberSchema, ScopeSchema, SecretGateSchema, TimedRuleSchema,
} from '@wuyu/shared';
import type { CanonRefSection, ContextFact, LoreRelation, ProfileId, ReadSnapshot, Region, Scope, ScopeId, ScopeMember,
  ScopeMemberRole, SecretGate } from '@wuyu/shared';
import { readLoreRevision } from '../../../infra/db/read/index.ts';
import type { DbValue, ReadonlyDb } from '../../../infra/db/read/index.ts';
import { compareText, KeywordAutomaton, normalizeKey } from './automaton.ts';
import type { IndexedKey, KeyMatch } from './automaton.ts';
import { secretGateOpens } from './secret-gate.ts';

const liteSchema = z.strictObject({
  id: z.string().min(1), category: CategoryCodeSchema, title: z.string().min(1), region: RegionSchema,
  location_id: z.string().nullable(), faction_id: z.string().nullable(),
  importance: z.enum(['S', 'A', 'B']), activation: z.enum(['constant', 'bound', 'keyword', 'vector_only', 'manual']),
  priority: z.int().min(0).max(100), realm_visibility: RealmVisibilitySchema, summary_compact: z.string(),
  bind_json: BindRuleSchema, match_json: MatchRuleSchema,
  has_secret: z.boolean(), recursion: z.enum(['normal', 'non_recursable', 'no_further', 'delay_l1', 'delay_l2']),
  group_key: z.string().nullable(), group_priority: z.int(), group_override: z.literal([0, 1]),
  group_weight: z.int().positive(), timed_json: TimedRuleSchema, flavor_prob: z.int().min(1).max(100).nullable(),
  profiles: z.string(), status: z.enum(['canon', 'deprecated']),
});
export type EntryLite = Readonly<z.infer<typeof liteSchema>> & { readonly source: 'master' | 'dynamic' };
export type LoreOverlay = Readonly<z.infer<typeof overlaySchema>>;
export type DynamicLore = Readonly<z.infer<typeof dynamicSchema>>;

const overlaySchema = z.strictObject({
  loreId: z.string().min(1), field: OverlayFieldSchema, value: z.string(), sinceSeasonIndex: z.int().nonnegative(),
});
const dynamicSchema = z.strictObject({
  id: z.string().min(1), category: CategoryCodeSchema, title: z.string().min(1), region: RegionSchema,
  summary_compact: z.string().min(1).max(240), content_core: z.string().min(1), keys: z.array(z.string().min(2)),
});
export interface SaveLore {
  readonly dynamic?: readonly DynamicLore[];
  readonly overlays?: readonly LoreOverlay[];
}
export interface BoundHit { id: string; detail: string; scene: boolean }
export interface FtsHit { id: string; raw: number }
export interface RelationEdge {
  id: string; rel: string; weight: number; direction: 'out' | 'in'; section: CanonRefSection; occurrences: number;
}
export interface Bindings {
  locationId?: string | null;
  npcIds?: readonly string[];
  factionId?: string;
  season?: number;
  solarTerm?: number;
  eventIds?: readonly string[];
  regionFactions?: Region;
}

function json(value: DbValue | undefined): unknown {
  if (typeof value !== 'string') throw new Error('Invalid stored lore JSON');
  return JSON.parse(value) as unknown;
}

// These are materialized, current-head tables. A historical head needs an already replayed SaveLore.
export function readSaveLore(db: ReadonlyDb): SaveLore {
  return {
    dynamic: db.all('SELECT id, category, title, region, summary_compact, content_core, keys_json FROM dynamic_lore ORDER BY id')
      .map(({ keys_json, ...row }) => dynamicSchema.parse({ ...row, keys: json(keys_json) })),
    overlays: db.all('SELECT lore_id AS loreId, field, value, since_season_index AS sinceSeasonIndex FROM world_overlay ORDER BY lore_id, field')
      .map((row) => overlaySchema.parse(row)),
  };
}

class Lru<K, V> {
  readonly #values = new Map<K, V>();
  readonly #capacity: number;
  constructor(capacity: number) { this.#capacity = capacity; }

  get(key: K): V | undefined {
    const value = this.#values.get(key);
    if (value !== undefined) {
      this.#values.delete(key);
      this.#values.set(key, value);
    }
    return value;
  }

  set(key: K, value: V): V {
    this.#values.delete(key);
    this.#values.set(key, value);
    if (this.#values.size > this.#capacity) this.#values.delete(this.#values.keys().next().value!);
    return value;
  }
}

const columns = `id, category, title, region, location_id, faction_id, importance, activation, priority,
  realm_visibility, summary_compact, bind_json, match_json, has_secret,
  recursion, group_key, group_priority, group_override, group_weight, timed_json, flavor_prob, profiles, status`;
const bindFields = ['locations', 'npcs', 'factions', 'seasons', 'solarTerms', 'events'] as const;
type BindField = typeof bindFields[number] | 'regionFactions';
function bindKey(field: BindField, value: string | number) { return field + ':' + value; }
function append<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const entries = map.get(key);
  if (entries) entries.push(value);
  else map.set(key, [value]);
}

export interface LoreIndexOptions {
  bodyCacheSize?: number;
  approvedRegexKeys?: ReadonlySet<string>;
}
export interface LoreView {
  readonly revision: number;
  assertRevision(): void;
  get(id: string): EntryLite | undefined;
  keys(id: string): readonly IndexedKey[];
  scan(text: string): KeyMatch[];
  constants(): readonly string[];
  bound(bindings: Bindings): BoundHit[];
  fts(phrases: readonly string[], limit?: number): FtsHit[];
  relations(id: string, sections?: readonly CanonRefSection[]): readonly RelationEdge[];
  publicBody(id: string): string | undefined;
  secretUnlocked(id: string, snap: ReadSnapshot, profile: ProfileId): boolean;
  unlockedSecret(id: string, snap: ReadSnapshot, profile: ProfileId): string | undefined;
  scope(id: ScopeId): Readonly<Scope> | undefined;
  scopeChildren(parent: ScopeId | null): readonly Readonly<Scope>[];
  scopeMembers(id: ScopeId, roles?: readonly ScopeMemberRole[]): readonly Readonly<ScopeMember>[];
  overlays(id: string): readonly LoreOverlay[];
  canonFacts(ids: readonly string[]): ContextFact[];
}

export class LoreIndex {
  readonly revision: number;
  readonly #entries = new Map<string, EntryLite>();
  readonly #keys = new Map<string, IndexedKey[]>();
  readonly #constants: string[] = [];
  readonly #bounds = new Map<string, string[]>();
  readonly #relations = new Map<string, RelationEdge[]>();
  readonly #bodyCache: Lru<string, string>;
  readonly #secretGates = new Map<string, SecretGate>();
  readonly #scopes = new Map<ScopeId, Readonly<Scope>>();
  readonly #children = new Map<ScopeId | null, Readonly<Scope>[]>();
  readonly #members = new Map<ScopeId, Readonly<ScopeMember>[]>();
  readonly #automaton: KeywordAutomaton;
  readonly #db: ReadonlyDb;
  readonly #core;
  readonly #secret;
  readonly #fts;
  readonly #ftsUnshadowed;
  readonly #facts;

  constructor(db: ReadonlyDb, options: LoreIndexOptions = {}) {
    if (db.access !== 'read') throw new Error('LoreIndex requires a read-only database');
    const capacity = options.bodyCacheSize ?? 256;
    if (!Number.isSafeInteger(capacity) || capacity < 0) throw new Error('Invalid lore body cache size');
    this.#db = db;
    this.revision = readLoreRevision(db);
    this.#bodyCache = new Lru(capacity);
    for (const { bind_json, match_json, has_secret, timed_json, ...row } of db.all(
      'SELECT ' + columns + ' FROM lore_entries ORDER BY id',
    )) {
      const entry: EntryLite = { ...liteSchema.parse({
        ...row, bind_json: json(bind_json), match_json: json(match_json), timed_json: json(timed_json),
        has_secret: has_secret === 1,
      }), source: 'master' };
      this.#entries.set(entry.id, entry);
      if (entry.activation === 'constant') this.#constants.push(entry.id);
      if (entry.category === 'sect_force') append(this.#bounds, bindKey('regionFactions', entry.region), entry.id);
      if (entry.activation === 'bound') {
        for (const field of bindFields) {
          for (const value of new Set<string | number>(entry.bind_json[field] ?? [])) append(this.#bounds, bindKey(field, value), entry.id);
        }
      }
    }
    const keys = db.all('SELECT entry_id, key, kind, weight FROM lore_keys ORDER BY entry_id, kind, key')
      .map(({ entry_id, ...row }) => ({ ...LoreKeySchema.parse(row), id: z.string().parse(entry_id) }));
    for (const { id, key, kind } of keys) append(this.#keys, id, { id, key, kind });
    this.#automaton = new KeywordAutomaton(keys, options.approvedRegexKeys);
    for (const row of db.all('SELECT src, dst, rel, weight, note FROM lore_relations ORDER BY src, dst, rel')) {
      const { src, dst, rel, weight }: LoreRelation = LoreRelationSchema.parse(row);
      if (weight <= 0) continue;
      append(this.#relations, src, { id: dst, rel, weight, direction: 'out', section: 'public', occurrences: 1 });
      if (dst !== src) append(this.#relations, dst, { id: src, rel, weight, direction: 'in', section: 'public', occurrences: 1 });
    }
    for (const { src, dst, section, occurrences } of db.all(
      "SELECT src, dst, section, occurrences FROM canon_refs WHERE section IN ('index','public') ORDER BY src, dst, section",
    )) {
      const edge = { rel: 'canon_ref', weight: 1, section: CanonRefSectionSchema.parse(section), occurrences: Number(occurrences) };
      append(this.#relations, String(src), { ...edge, id: String(dst), direction: 'out' });
      if (src !== dst) append(this.#relations, String(dst), { ...edge, id: String(src), direction: 'in' });
    }
    for (const { entry_id, gate_json } of db.all('SELECT entry_id, gate_json FROM lore_secrets')) {
      this.#secretGates.set(String(entry_id), SecretGateSchema.parse(json(gate_json)));
    }
    for (const row of db.all('SELECT * FROM scopes ORDER BY id')) {
      const scope = Object.freeze(ScopeSchema.parse(row));
      this.#scopes.set(scope.id, scope);
      append(this.#children, scope.parent, scope);
    }
    for (const row of db.all("SELECT * FROM scope_members WHERE role <> 'secret_lore' ORDER BY scope_id, lore_id, role")) {
      const member = Object.freeze(ScopeMemberSchema.parse(row));
      append(this.#members, member.scope_id, member);
    }
    this.#core = db.prepare('SELECT content_core AS core FROM lore_entries WHERE id = ?');
    this.#secret = db.prepare(`SELECT body FROM lore_secrets AS s JOIN lore_entries AS e ON e.id = s.entry_id
      WHERE s.entry_id = ? AND e.status = 'canon' AND (SELECT value FROM meta WHERE key = 'lore_revision') = ?`);
    const ftsSql = `
      SELECT e.id, -bm25(lore_fts) AS raw FROM lore_fts JOIN lore_entries AS e ON e.rowid = lore_fts.rowid
      WHERE lore_fts MATCH ? AND e.status = 'canon' AND e.activation NOT IN ('manual','vector_only')
    `;
    const rankFts = ' ORDER BY raw DESC, e.id LIMIT ?';
    this.#fts = db.prepare(ftsSql + ' AND e.id NOT IN (SELECT value FROM json_each(?))' + rankFts);
    this.#ftsUnshadowed = db.prepare(ftsSql + rankFts);
    this.#facts = db.prepare(`
      WITH focus AS (SELECT value FROM json_each(?))
      SELECT subject, predicate, object, entry_id AS entryId FROM canon_facts
      WHERE subject IN focus OR object IN focus OR entry_id IN focus ORDER BY subject, predicate, object, entry_id
    `);
    this.assertRevision();
  }

  assertRevision(): void {
    if (readLoreRevision(this.#db) !== this.revision) throw new Error('Lore revision changed; reload the index');
  }

  view(save: SaveLore = {}): LoreView {
    const dynamic = new Map<string, EntryLite>();
    const bodies = new Map<string, string>();
    const dynamicKeys = new Map<string, IndexedKey[]>();
    const overlayRows = new Map<string, LoreOverlay[]>();
    const merged = new Map<string, EntryLite>();
    for (const input of save.dynamic ?? []) {
      const row = dynamicSchema.parse(input);
      if (dynamic.has(row.id)) throw new Error('Duplicate dynamic lore ID');
      const previous = this.#entries.get(row.id);
      const { keys, content_core, ...fields } = row;
      bodies.set(row.id, content_core);
      dynamic.set(row.id, {
        ...fields, source: 'dynamic', location_id: null, faction_id: null, importance: 'B', activation: 'keyword',
        priority: 100, realm_visibility: previous?.realm_visibility ?? 0, bind_json: {}, match_json: {},
        status: previous?.status ?? 'canon', has_secret: false, recursion: 'normal',
        group_key: null, group_priority: 0, group_override: 0, group_weight: 100, timed_json: {},
        flavor_prob: null, profiles: previous?.profiles ?? '*',
      });
      const literals = new Set([row.title, ...keys].filter((key) => [...key].length >= 2).map(normalizeKey));
      const primary = normalizeKey(row.title);
      dynamicKeys.set(row.id, [...literals].map((key) => ({ id: row.id, key, kind: key === primary ? 'primary' : 'alias' })));
    }
    for (const input of save.overlays ?? []) {
      const row = overlaySchema.parse(input);
      if (overlayRows.get(row.loreId)?.some(({ field }) => field === row.field)) throw new Error('Duplicate lore overlay field');
      append(overlayRows, row.loreId, row);
    }
    for (const rows of overlayRows.values()) rows.sort((a, b) => compareText(a.field, b.field));
    const ac = new KeywordAutomaton([...dynamicKeys.values()].flat());
    const shadows = JSON.stringify([...dynamic.keys()]);
    const get = (id: string): EntryLite | undefined => {
      const base = dynamic.get(id) ?? this.#entries.get(id);
      if (!base) return undefined;
      const rows = overlayRows.get(id);
      if (!rows) return base;
      const prior = merged.get(id);
      if (prior) return prior;
      let entry = base;
      for (const row of rows) {
        if (row.field === 'location_id' || row.field === 'faction_id') entry = { ...entry, [row.field]: row.value || null };
      }
      merged.set(id, entry);
      return entry;
    };
    const secretUnlocked = (id: string, snap: ReadSnapshot, profile: ProfileId) => {
      if (snap.loreRevision !== this.revision || dynamic.has(id)) return false;
      const entry = get(id);
      const gate = this.#secretGates.get(id);
      return !!entry?.has_secret && entry.status === 'canon' && !!gate
        && (entry.profiles === '*' || entry.profiles.split(',').includes(profile))
        && secretGateOpens(id, gate, snap, profile);
    };
    return Object.freeze<LoreView>({
      revision: this.revision,
      assertRevision: () => this.assertRevision(),
      get,
      keys: (id) => dynamicKeys.get(id) ?? this.#keys.get(id) ?? [],
      scan: (text) => {
        const normalized = normalizeKey(text);
        const hits = this.#automaton.scan(normalized);
        return dynamic.size === 0 ? hits : [...ac.scan(normalized), ...hits.filter(({ id }) => !dynamic.has(id))];
      },
      constants: () => this.#constants.filter((id) => !dynamic.has(id)),
      bound: (b) => {
        const hits: BoundHit[] = [];
        const seen = new Set<string>();
        const add = (id: string, detail: string, scene: boolean) => {
          const key = JSON.stringify([id, detail]);
          if (!seen.has(key) && get(id)) {
            hits.push({ id, detail, scene });
            seen.add(key);
          }
        };
        const lookup = (field: BindField, values: readonly (string | number)[], detail: string, scene: boolean) => {
          for (const value of new Set(values)) {
            for (const id of this.#bounds.get(bindKey(field, value)) ?? []) {
              if (!dynamic.has(id)) add(id, detail + ':' + value, scene);
            }
          }
        };
        if (b.locationId) {
          add(b.locationId, 'location', true);
          lookup('locations', [b.locationId], 'location', true);
        }
        for (const id of new Set(b.npcIds)) add(id, 'scene_npc', true);
        lookup('npcs', b.npcIds ?? [], 'npc', true);
        if (b.factionId) {
          add(b.factionId, 'player_faction', true);
          lookup('factions', [b.factionId], 'faction', true);
        }
        if (b.season !== undefined) lookup('seasons', [b.season], 'season', false);
        if (b.solarTerm !== undefined) lookup('solarTerms', [b.solarTerm], 'solar_term', false);
        for (const id of new Set(b.eventIds)) add(id, 'active_event', false);
        lookup('events', b.eventIds ?? [], 'event', false);
        if (b.regionFactions) {
          lookup('regionFactions', [b.regionFactions], 'region', true);
          for (const row of dynamic.values()) {
            if (row.region === b.regionFactions && row.category === 'sect_force') add(row.id, 'region:' + row.region, true);
          }
        }
        return hits;
      },
      fts: (phrases, limit = 10) => {
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid lore FTS limit');
        const terms = [...new Set(phrases.map((phrase) => phrase.trim()))]
          .filter((phrase) => [...phrase].length >= 3 && !phrase.includes('\0'));
        if (terms.length === 0) return [];
        const query = terms.map((phrase) => '"' + phrase.replaceAll('"', '""') + '"').join(' OR ');
        const rows = dynamic.size ? this.#fts.all(query, shadows, limit) : this.#ftsUnshadowed.all(query, limit);
        return rows.map(({ id, raw }) => ({ id: z.string().parse(id), raw: z.number().parse(raw) }));
      },
      relations: (id, sections = ['index', 'public']) => dynamic.has(id) || get(id)?.status !== 'canon' ? []
        : (this.#relations.get(id) ?? []).filter((edge) => sections.includes(edge.section) && !dynamic.has(edge.id)
          && get(edge.id)?.status === 'canon'),
      publicBody: (id) => {
        const local = bodies.get(id);
        if (local !== undefined) return local;
        if (!this.#entries.has(id)) return undefined;
        const cached = this.#bodyCache.get(id);
        if (cached !== undefined) return cached;
        const row = this.#core.get(id);
        if (!row || typeof row.core !== 'string') throw new Error('Lore body is missing; reload the index');
        return this.#bodyCache.set(id, row.core);
      },
      secretUnlocked,
      unlockedSecret: (id, snap, profile) => {
        if (!secretUnlocked(id, snap, profile)) return undefined;
        const row = this.#secret.get(id, String(this.revision));
        return typeof row?.body === 'string' ? row.body : undefined;
      },
      scope: (id) => this.#scopes.get(id),
      scopeChildren: (parent) => [...(this.#children.get(parent) ?? [])],
      scopeMembers: (id, roles) => (this.#members.get(id) ?? []).filter(({ lore_id, role }) =>
        get(lore_id)?.status === 'canon' && (!roles || roles.includes(role))),
      overlays: (id) => overlayRows.get(id) ?? [],
      canonFacts: (ids) => ids.length === 0 ? [] : this.#facts.all(JSON.stringify([...new Set(ids)]))
        .filter((row) => typeof row.entryId === 'string' && !dynamic.has(row.entryId)).map((row) => ContextFactSchema.parse(row)),
    });
  }
}
