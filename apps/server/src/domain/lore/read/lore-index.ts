import { z } from 'zod';
import {
  BindRuleSchema, CanonRefSectionSchema, CategoryCodeSchema, ContextFactSchema, DynamicLoreMetadataSchema, LoreKeySchema, LoreRelationSchema, MatchRuleSchema, PLAYER_BOOK_ID,
  isStandardRelationPredicate, OverlayFieldSchema, RealmVisibilitySchema, RegionSchema, ScopeMemberSchema, ScopeSchema, SecretGateSchema, TimedRuleSchema,
} from '@wuyu/shared';
import type { CanonRefSection, ContextFact, LoreRelation, ProfileId, ReadSnapshot, Region, Scope, ScopeId, ScopeMember,
  ScopeMemberRole, SecretGate } from '@wuyu/shared';
import {
  literalFtsQuery, literalTrigramTerms, readDynamicLoreVectors, readLoreRevision, searchDynamicLore,
} from '../../../infra/db/read/index.ts';
import type { DbReader, DbRow, DbValue, DynamicLoreSearch, DynamicLoreVectorReader, ReadonlyDb } from '../../../infra/db/read/index.ts';
import { commonTermWeights, compareText, KeywordAutomaton, MIN_FREQUENCY_CORPUS, normalizeKey, trigrams } from './automaton.ts';
import type { IndexedKey, KeyMatch, KeywordScanScope } from './automaton.ts';
import { buildDynamicEmbeddingText } from './embedding-text.ts';
import { secretGateOpens } from './secret-gate.ts';
import { VectorMatrix } from './vector.ts';
import { DEFAULT_VECTOR_BRIDGE_FACTOR } from './vector-bridge.ts';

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
const dynamicSchema = DynamicLoreMetadataSchema.extend({
  id: z.string().min(1), category: CategoryCodeSchema, title: z.string().min(1), region: RegionSchema,
  summary_compact: z.string().min(1).max(240), content_core: z.string().min(1), keys: z.array(z.string().min(2)),
});
export interface SaveLore {
  readonly dynamic?: readonly DynamicLore[];
  readonly overlays?: readonly LoreOverlay[];
  /** Narrow save capability, optionally pinned to the projection this view was made from. */
  readonly search?: DynamicLoreSearch;
  readonly vectors?: DynamicLoreVectorReader;
}
export interface BoundHit { id: string; detail: string; scene: boolean }
export interface FtsHit { id: string; raw: number }
export interface RelationEdge {
  id: string; rel: string; weight: number; direction: 'out' | 'in'; section: CanonRefSection; occurrences: number;
}
export const EDGE_DIR_OUT = 1;
export const EDGE_RUMOR_OK = 2;
export const EDGE_MULTIHOP_OK = 4;
export const EDGE_CONTAINER_REL = 8;
export const EDGE_VEC_BRIDGE = 16;

type BridgeEdge = { id: string; score: number; direction: 'out' | 'in' };
type ReadonlyLane<T> = { readonly [index: number]: T; readonly length: number };
export interface PublicGraphView {
  readonly nodeCount: number;
  nodeIndex(id: string): number;
  nodeId(index: number): string;
  degree(index: number): number;
  invSqrtDegree(index: number): number;
  bridgeDegree(index: number): number;
  readonly offsets: ReadonlyLane<number>;
  readonly targets: ReadonlyLane<number>;
  readonly weights: ReadonlyLane<number>;
  readonly relFactors: ReadonlyLane<number>;
  readonly flags: ReadonlyLane<number>;
  readonly rels: readonly string[];
  /** Retain the original double-precision V2.1 score on the first hop. */
  firstHopFlow(edge: number, score: number): number;
}

// The same factors apply to both the original single hop and the compact graph.
const relationFactors: ReadonlyMap<string, number> = new Map([
  ...['master_of', 'disciple_of', 'sworn', 'rival', 'daolv'].map((rel) => [rel, 1] as const),
  ['obsession_anchor', 0.95], ['seeds_event', 0.9],
  ...['involves_actor', 'branches_to', 'verifies'].map((rel) => [rel, 0.85] as const),
  ...['seasonal_echo', 'rumor_of', 'omen_of', 'ripples_to'].map((rel) => [rel, 0.8] as const),
  ...['produces', 'hinges_on'].map((rel) => [rel, 0.75] as const),
  ...['located_in', 'member_of', 'belongs_to', 'faction_of'].map((rel) => [rel, 0.7] as const),
  ...['expands', 'veils_canon'].map((rel) => [rel, 0.6] as const),
]);
export function relationFactor(rel: string): number { return relationFactors.get(rel) ?? 0.6; }

function compilePublicGraphCsr(
  entries: ReadonlyMap<string, EntryLite>,
  relations: ReadonlyMap<string, readonly RelationEdge[]>,
  bridges: ReadonlyMap<string, readonly BridgeEdge[]>,
): PublicGraphView {
  const ids = [...entries.values()].filter(({ status }) => status === 'canon').map(({ id }) => id).sort(compareText);
  const index = new Map(ids.map((id, i) => [id, i]));
  const offsets = new Int32Array(ids.length + 1);
  const explicitDegrees = new Int32Array(ids.length);
  const bridgeDegrees = new Int32Array(ids.length);
  const invRoots = new Float32Array(ids.length);
  let count = 0;
  for (const [i, id] of ids.entries()) {
    let degree = 0;
    for (const edge of relations.get(id) ?? []) if (index.has(edge.id)) degree++;
    let bDegree = 0;
    for (const edge of bridges.get(id) ?? []) if (index.has(edge.id)) bDegree++;
    explicitDegrees[i] = degree;
    bridgeDegrees[i] = bDegree;
    count += degree + bDegree;
    offsets[i + 1] = count;
    invRoots[i] = degree ? 1 / Math.sqrt(degree) : 0;
  }
  const targets = new Int32Array(count);
  const weights = new Float32Array(count);
  const exactWeights = new Float64Array(count);
  const relFactors = new Float32Array(count);
  const flags = new Uint8Array(count);
  const rels = new Array<string>(count);
  let at = 0;
  for (const id of ids) {
    for (const { id: target, rel, direction, weight } of relations.get(id) ?? []) {
      const dst = index.get(target);
      if (dst === undefined) continue;
      targets[at] = dst;
      exactWeights[at] = weights[at] = weight;
      relFactors[at] = relationFactor(rel);
      flags[at] = (direction === 'out' ? EDGE_DIR_OUT : 0)
        | ((rel === 'seeds_event' || rel === 'rumor_of') ? EDGE_RUMOR_OK : 0)
        | (isStandardRelationPredicate(rel) && rel !== 'veils_canon' && rel !== 'expands' ? EDGE_MULTIHOP_OK : 0)
        | (rel === 'located_in' || rel === 'member_of' || rel === 'belongs_to' || rel === 'faction_of' ? EDGE_CONTAINER_REL : 0);
      rels[at++] = rel;
    }
    for (const { id: target, direction, score } of bridges.get(id) ?? []) {
      const dst = index.get(target);
      if (dst === undefined) continue;
      targets[at] = dst;
      exactWeights[at] = weights[at] = score;
      relFactors[at] = DEFAULT_VECTOR_BRIDGE_FACTOR;
      // Strictly 1-hop: EDGE_MULTIHOP_OK = 0 and EDGE_RUMOR_OK = 0.
      flags[at] = (direction === 'out' ? EDGE_DIR_OUT : 0) | EDGE_VEC_BRIDGE;
      rels[at++] = 'vec_bridge';
    }
  }
  return Object.freeze<PublicGraphView>({
    nodeCount: ids.length, nodeIndex: (id) => index.get(id) ?? -1, nodeId: (i) => ids[i]!,
    degree: (i) => explicitDegrees[i]!, invSqrtDegree: (i) => invRoots[i]!,
    bridgeDegree: (i) => bridgeDegrees[i]!,
    offsets, targets, weights, relFactors, flags, rels: Object.freeze(rels),
    firstHopFlow: (edge, score) => score * exactWeights[edge]!
      * (flags[edge]! & EDGE_VEC_BRIDGE ? DEFAULT_VECTOR_BRIDGE_FACTOR : relationFactor(rels[edge]!)),
  });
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
export function readSaveLore(db: DbReader): SaveLore {
  const version = Number(db.get('PRAGMA user_version')?.user_version ?? 0);
  const indexed = version >= 5;
  const vectorized = version >= 6;
  const metadata = indexed ? ', location_id, faction_id, importance, activation, bind_json, body_json' : '';
  return {
    dynamic: db.all('SELECT id, category, title, region, summary_compact, content_core, keys_json' + metadata + ' FROM dynamic_lore WHERE id<>? ORDER BY id',PLAYER_BOOK_ID)
      .map(({ keys_json, bind_json, body_json, ...row }) => dynamicSchema.parse({ ...row, keys: json(keys_json),
        ...(indexed ? { bind_json: json(bind_json), body_json: json(body_json) } : {}) })),
    overlays: db.all('SELECT lore_id AS loreId, field, value, since_season_index AS sinceSeasonIndex FROM world_overlay ORDER BY lore_id, field')
      .map((row) => overlaySchema.parse(row)),
    ...(indexed ? { search: (query, limit) => searchDynamicLore(db, query, limit) } : {}),
    ...(vectorized ? { vectors: (model, dim) => readDynamicLoreVectors(db, model, dim) } : {}),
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

const activeBuckets = () => ({ locations: new Map<string, string[]>(), calendar: new Map<string, string[]>(),
  rumors: new Map<Region, string[]>() });
const calendarKey = (region: Region, kind: 'season' | 'term', value: number) => `${region}:${kind}:${value}`;

function bucketActive(index: ReturnType<typeof activeBuckets>, entry: EntryLite): void {
  if (entry.status !== 'canon' || entry.activation === 'manual' || entry.activation === 'vector_only') return;
  const { id, category, region, location_id, bind_json: { seasons, solarTerms } } = entry;
  if (location_id !== null) append(index.locations, location_id, id);
  if (category === 'rumor_lore' || category === 'canon_prv') append(index.rumors, region, id);
  if (category !== 'calendar_custom' && category !== 'secret_realm') return;
  if (solarTerms?.length) {
    for (const term of new Set(solarTerms)) append(index.calendar, calendarKey(region, 'term', term), id);
  } else if (category === 'calendar_custom') {
    for (const season of new Set(seasons)) append(index.calendar, calendarKey(region, 'season', season), id);
  }
}

function* bodyTrigrams(db: ReadonlyDb): Iterable<Iterable<string>> {
  // Read only what the public FTS index sees. Page the bodies so index construction does not retain the corpus prose.
  for (let from: DbValue = null; ;) {
    const page: DbRow[] = from === null
      ? db.all('SELECT rowid, content_core FROM lore_fts_public_documents ORDER BY rowid LIMIT 256')
      : db.all('SELECT rowid, content_core FROM lore_fts_public_documents WHERE rowid > ? ORDER BY rowid LIMIT 256', from);
    for (const { content_core } of page) yield trigrams(String(content_core));
    if (page.length < 256) break;
    from = page.at(-1)!.rowid!;
  }
}

function aliases(value: string): string[] {
  let decoded: unknown = value;
  if (value.startsWith('"') || value.startsWith('[')) {
    try { decoded = JSON.parse(value); } catch { /* A plain title is also valid. */ }
  }
  return (Array.isArray(decoded) ? decoded : [decoded]).flatMap((key) => {
    if (typeof key !== 'string') return [];
    const text = normalizeKey(key.trim());
    return [...text].length >= 2 && text.length <= 120 && !text.includes('\0') ? [text] : [];
  }).slice(0, 8);
}

export interface LoreIndexOptions {
  bodyCacheSize?: number;
  approvedRegexKeys?: ReadonlySet<string>;
}
type PublicBody = { core: string; fields: Readonly<Record<string, unknown>> | undefined };
export interface LoreView {
  readonly revision: number;
  readonly graph: PublicGraphView;
  assertRevision(): void;
  get(id: string): EntryLite | undefined;
  keys(id: string): readonly IndexedKey[];
  scan(text: string, scope?: KeywordScanScope): KeyMatch[];
  keywordWeight(term: string): number;
  constants(): readonly string[];
  bound(bindings: Bindings): BoundHit[];
  atLocation(locationId: string): readonly string[];
  calendar(region: Region, season: number, solarTerm: number): readonly string[];
  rumors(region: Region): readonly string[];
  fts(phrases: readonly string[], limit?: number): FtsHit[];
  relations(id: string, sections?: readonly CanonRefSection[]): readonly RelationEdge[];
  publicBody(id: string): string | undefined;
  publicBodyFields(id: string): Readonly<Record<string, unknown>> | undefined;
  secretUnlocked(id: string, snap: ReadSnapshot, profile: ProfileId): boolean;
  unlockedSecret(id: string, snap: ReadSnapshot, profile: ProfileId): string | undefined;
  scope(id: ScopeId): Readonly<Scope> | undefined;
  scopeChildren(parent: ScopeId | null): readonly Readonly<Scope>[];
  scopeMembers(id: ScopeId, roles?: readonly ScopeMemberRole[]): readonly Readonly<ScopeMember>[];
  overlays(id: string): readonly LoreOverlay[];
  canonFacts(ids: readonly string[]): ContextFact[];
  dynamicVectors?(model: string, dim: number): VectorMatrix | undefined;
}

export class LoreIndex {
  readonly revision: number;
  readonly #entries = new Map<string, EntryLite>();
  readonly #keys = new Map<string, IndexedKey[]>();
  readonly #constants: string[] = [];
  readonly #bounds = new Map<string, string[]>();
  readonly #active = activeBuckets();
  readonly #relations = new Map<string, RelationEdge[]>();
  readonly #graph: PublicGraphView;
  readonly #bodyCache: Lru<string, PublicBody>;
  readonly #secretGates = new Map<string, SecretGate>();
  readonly #scopes = new Map<ScopeId, Readonly<Scope>>();
  readonly #children = new Map<ScopeId | null, Readonly<Scope>[]>();
  readonly #members = new Map<ScopeId, Readonly<ScopeMember>[]>();
  readonly #automaton: KeywordAutomaton;
  readonly #keywordWeights: ReadonlyMap<string, number>;
  readonly #trigramWeights: ReadonlyMap<string, number>;
  readonly #db: ReadonlyDb;
  readonly #core;
  readonly #secret;
  readonly #fts;
  readonly #ftsUnshadowed;
  readonly #ftsCommon;
  readonly #ftsCommonUnshadowed;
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
      bucketActive(this.#active, entry);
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
    this.#keywordWeights = commonTermWeights(this.#entries.size, this.#entries.size < MIN_FREQUENCY_CORPUS ? []
      : [...this.#keys].filter(([id]) => this.#entries.get(id)?.status === 'canon')
        .map(([, terms]) => terms.filter(({ kind }) => kind !== 'regex').map(({ key }) => normalizeKey(key))));
    this.#trigramWeights = commonTermWeights(this.#entries.size, bodyTrigrams(db));
    this.#automaton = new KeywordAutomaton(keys, options.approvedRegexKeys, 2, this.#keywordWeights);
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
    const bridges = new Map<string, BridgeEdge[]>();
    if (db.get("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'lore_vector_bridges'")) {
      const embMeta = new Map(db.all("SELECT key, value FROM meta WHERE key IN ('embedding_model', 'embedding_dim')")
        .map(({ key, value }) => [key, value]));
      const embModel = embMeta.get('embedding_model');
      const rawDim = embMeta.get('embedding_dim');
      if (typeof embModel === 'string' && embModel.trim() && typeof rawDim === 'string' && /^[1-9]\d*$/u.test(rawDim)) {
        const bridgeRows = db.all(
          'SELECT src, dst, score FROM lore_vector_bridges WHERE model = ? AND dim = ? ORDER BY src, dst',
          embModel, Number(rawDim),
        );
        const directed = new Set<string>();
        const parsed: Array<{ src: string; dst: string; score: number }> = [];
        for (const { src, dst, score } of bridgeRows) {
          if (typeof src !== 'string' || typeof dst !== 'string' || src === dst
            || typeof score !== 'number' || !Number.isFinite(score) || score <= 0 || score > 1) continue;
          const a = this.#entries.get(src);
          const b = this.#entries.get(dst);
          if (!a || !b || a.category === b.category || a.status !== 'canon' || b.status !== 'canon') continue;
          if (this.#relations.get(src)?.some(({ id }) => id === dst)) continue;
          directed.add(src + '\0' + dst);
          parsed.push({ src, dst, score });
        }
        for (const { src, dst, score } of parsed) {
          append(bridges, src, { id: dst, score, direction: 'out' });
          if (!directed.has(dst + '\0' + src)) append(bridges, dst, { id: src, score, direction: 'in' });
        }
      }
    }
    this.#graph = compilePublicGraphCsr(this.#entries, this.#relations, bridges);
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
    this.#core = db.prepare('SELECT content_core AS core, body_json FROM lore_entries WHERE id = ?');
    this.#secret = db.prepare(`SELECT body FROM lore_secrets AS s JOIN lore_entries AS e ON e.id = s.entry_id
      WHERE s.entry_id = ? AND e.status = 'canon' AND (SELECT value FROM meta WHERE key = 'lore_revision') = ?`);
    const ftsSql = `
      SELECT e.id, -bm25(lore_fts) AS raw FROM lore_fts JOIN lore_entries AS e ON e.rowid = lore_fts.rowid
      WHERE lore_fts MATCH ? AND e.status = 'canon' AND e.activation NOT IN ('manual','vector_only')
    `;
    const rankFts = ' ORDER BY raw DESC, e.id LIMIT ?';
    this.#fts = db.prepare(ftsSql + ' AND e.id NOT IN (SELECT value FROM json_each(?))' + rankFts);
    this.#ftsUnshadowed = db.prepare(ftsSql + rankFts);
    // Very common trigrams must not force SQLite to BM25-sort their entire posting list on every turn.
    const boundedFts = ' ORDER BY lore_fts.rowid LIMIT ?';
    this.#ftsCommon = db.prepare(ftsSql + ' AND e.id NOT IN (SELECT value FROM json_each(?))' + boundedFts);
    this.#ftsCommonUnshadowed = db.prepare(ftsSql + boundedFts);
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

  #readPublicBody(id: string): PublicBody | undefined {
    if (!this.#entries.has(id)) return undefined;
    const cached = this.#bodyCache.get(id);
    if (cached) return cached;
    const row = this.#core.get(id);
    if (!row || typeof row.core !== 'string') throw new Error('Lore body is missing; reload the index');
    const value = json(row.body_json);
    const fields = value && typeof value === 'object' && !Array.isArray(value)
      ? Object.freeze(value as Record<string, unknown>) : undefined;
    return this.#bodyCache.set(id, { core: row.core, fields });
  }

  view(save: SaveLore = {}, saveDbReader?: DbReader): LoreView {
    const dynamic = new Map<string, EntryLite>();
    const rawDynamic = new Map<string, DynamicLore>();
    const dynamicHashes = new Map<string, string>();
    const bodies = new Map<string, PublicBody>();
    const dynamicKeys = new Map<string, IndexedKey[]>();
    const extraKeys = new Map<string, IndexedKey[]>();
    const localBounds = new Map<string, string[]>();
    const overlayRows = new Map<string, LoreOverlay[]>();
    const merged = new Map<string, EntryLite>();
    for (const input of save.dynamic ?? []) {
      const row = dynamicSchema.parse(input);
      if (dynamic.has(row.id)) throw new Error('Duplicate dynamic lore ID');
      rawDynamic.set(row.id, row);
      const previous = this.#entries.get(row.id);
      const { keys, content_core, body_json, ...fields } = row;
      bodies.set(row.id, { core: content_core, fields: body_json && Object.keys(body_json).length ? Object.freeze(body_json) : undefined });
      dynamic.set(row.id, {
        ...fields, source: 'dynamic', location_id: row.location_id ?? null, faction_id: row.faction_id ?? null,
        importance: row.importance ?? 'B', activation: row.activation ?? 'keyword',
        priority: 100, realm_visibility: previous?.realm_visibility ?? 0, bind_json: row.bind_json ?? {}, match_json: {},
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
      if (row.field === 'title_alias' && (dynamic.has(row.loreId) || this.#entries.has(row.loreId))) {
        const existing = new Set((dynamicKeys.get(row.loreId) ?? this.#keys.get(row.loreId) ?? []).map(({ key }) => normalizeKey(key)));
        extraKeys.set(row.loreId, [...new Set(aliases(row.value))].filter((key) => !existing.has(key))
          .map((key) => ({ id: row.loreId, key, kind: 'alias' })));
      }
    }
    for (const rows of overlayRows.values()) rows.sort((a, b) => compareText(a.field, b.field));
    const ac = new KeywordAutomaton([...dynamicKeys.values(), ...extraKeys.values()].flat(), undefined, 2, this.#keywordWeights);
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
    for (const id of dynamic.keys()) {
      const entry = get(id)!;
      if (entry.category === 'sect_force') append(localBounds, bindKey('regionFactions', entry.region), id);
      if (entry.activation !== 'bound') continue;
      for (const field of bindFields) {
        const values = new Set<string | number>(entry.bind_json[field] ?? []);
        const column = field === 'locations' ? entry.location_id : field === 'factions' ? entry.faction_id : null;
        if (column) values.add(column);
        for (const value of values) append(localBounds, bindKey(field, value), id);
      }
    }
    const active = activeBuckets();
    const reprojected = new Set([...dynamic.keys(), ...overlayRows.keys()]);
    for (const id of reprojected) {
      const entry = get(id);
      if (entry) bucketActive(active, entry);
    }
    const bucket = <K>(key: K, master: ReadonlyMap<K, string[]>, local: ReadonlyMap<K, string[]>): readonly string[] => {
      const fromMaster = master.get(key) ?? [];
      return reprojected.size ? [...fromMaster.filter((id) => !reprojected.has(id)), ...(local.get(key) ?? [])] : fromMaster;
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
      graph: dynamic.size === 0 ? this.#graph : Object.freeze({
        ...this.#graph, nodeIndex: (id: string) => dynamic.has(id) ? -1 : this.#graph.nodeIndex(id),
      }),
      assertRevision: () => this.assertRevision(),
      get,
      keys: (id) => [...(dynamicKeys.get(id) ?? this.#keys.get(id) ?? []), ...(extraKeys.get(id) ?? [])],
      scan: (text, scope) => {
        const normalized = normalizeKey(text);
        const hits = this.#automaton.scan(normalized, scope);
        return dynamic.size === 0 && extraKeys.size === 0 ? hits : [...ac.scan(normalized, scope), ...hits.filter(({ id }) => !dynamic.has(id))];
      },
      keywordWeight: (term) => this.#keywordWeights.get(term) ?? 1,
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
            for (const id of localBounds.get(bindKey(field, value)) ?? []) add(id, detail + ':' + value, scene);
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
        }
        return hits;
      },
      atLocation: (id) => bucket(id, this.#active.locations, active.locations),
      calendar: (region, season, solarTerm) => [
        ...bucket(calendarKey(region, 'term', solarTerm), this.#active.calendar, active.calendar),
        ...bucket(calendarKey(region, 'season', season), this.#active.calendar, active.calendar),
      ],
      rumors: (region) => bucket(region, this.#active.rumors, active.rumors),
      fts: (phrases, limit = 10) => {
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid lore FTS limit');
        const terms = literalTrigramTerms(phrases);
        if (terms.length === 0) return [];
        const byScore = (a: FtsHit, b: FtsHit) => b.raw - a.raw || compareText(a.id, b.id);
        const search = (needles: readonly string[], common = false): FtsHit[] => {
          const query = literalFtsQuery(needles);
          const shadowed = common ? this.#ftsCommon : this.#fts;
          const unshadowed = common ? this.#ftsCommonUnshadowed : this.#ftsUnshadowed;
          const rows = dynamic.size ? shadowed.all(query, shadows, limit) : unshadowed.all(query, limit);
          const master = rows.map(({ id, raw }) => ({ id: z.string().parse(id), raw: z.number().parse(raw) }));
          if (common) master.sort(byScore);
          if (dynamic.size === 0 && extraKeys.size === 0) return master;
          const indexed = !dynamic.size ? [] : saveDbReader ? searchDynamicLore(saveDbReader, query, limit) : save.search?.(query, limit);
          const normalized = needles.map(normalizeKey);
          // Historical views search their own replayed cards, never the active branch's bodies.
          const local = (indexed ?? [...dynamic.values()].flatMap((entry) => {
            const fields = normalizeKey([entry.title, entry.summary_compact, bodies.get(entry.id)!.core,
              ...(dynamicKeys.get(entry.id) ?? []).map(({ key }) => key)].join('\n'));
            const raw = normalized.filter((needle) => fields.includes(needle)).length;
            return raw ? [{ id: entry.id, raw }] : [];
          }).sort(byScore)).filter(({ id }) => dynamic.get(id)?.status === 'canon');
          const aliasHits = [...extraKeys].flatMap(([id, keys]) => get(id)?.status === 'canon'
            && normalized.some((needle) => keys.some(({ key }) => key.includes(needle))) ? [{ id, raw: 1 }] : []);
          if (!local.length && !aliasHits.length) return master;
          // BM25 scores from different databases are not comparable. Favor save-local equal ranks.
          const seen = new Set<string>();
          return [aliasHits, local, master].flatMap((lane, source) => lane.map(({ id }, i) => ({ id, rank: i, source })))
            .sort((a, b) => a.rank - b.rank || a.source - b.source || compareText(a.id, b.id))
            .filter(({ id }) => !seen.has(id) && seen.add(id)).slice(0, limit).map(({ id, rank }) => ({ id, raw: 1 / (rank + 1) }));
        };
        if (!this.#trigramWeights.size) return search(terms);
        const specific: string[] = [];
        const broad: [string, number][] = [];
        for (const term of terms) {
          // A long phrase can be selective even if it includes a hot trigram. Its rarest trigram bounds its DF.
          let weight = 0;
          for (const gram of trigrams(term)) {
            weight = Math.max(weight, this.#trigramWeights.get(gram) ?? 1);
            if (weight === 1) break;
          }
          if (weight === 1) specific.push(term);
          else broad.push([term, weight]);
        }
        if (!broad.length) return search(terms);
        const best = new Map<string, FtsHit>();
        for (const hit of specific.length ? search(specific) : []) best.set(hit.id, hit);
        for (const [term, weight] of broad) for (const { id, raw } of search([term], true)) {
          const weighted = raw * weight;
          if (weighted > (best.get(id)?.raw ?? -Infinity)) best.set(id, { id, raw: weighted });
        }
        return [...best.values()].sort(byScore).slice(0, limit);
      },
      relations: (id, sections = ['index', 'public']) => dynamic.has(id) || get(id)?.status !== 'canon' ? []
        : (this.#relations.get(id) ?? []).filter((edge) => sections.includes(edge.section) && !dynamic.has(edge.id)
          && get(edge.id)?.status === 'canon'),
      publicBody: (id) => bodies.get(id)?.core ?? this.#readPublicBody(id)?.core,
      // A save-local override owns its whole public projection, not the shadowed master's fields.
      publicBodyFields: (id) => dynamic.has(id) ? bodies.get(id)?.fields : this.#readPublicBody(id)?.fields,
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
      dynamicVectors: (model, dim) => {
        if (dynamic.size === 0 || !model.trim() || !Number.isSafeInteger(dim) || dim < 1) return undefined;
        const rows = saveDbReader ? readDynamicLoreVectors(saveDbReader, model, dim) : save.vectors?.(model, dim);
        if (!rows?.length) return undefined;
        const expectedHash = (id: string): string | undefined => {
          const cached = dynamicHashes.get(id);
          if (cached !== undefined) return cached;
          const row = rawDynamic.get(id);
          if (!row) return undefined;
          const { textHash } = buildDynamicEmbeddingText(row);
          dynamicHashes.set(id, textHash);
          return textHash;
        };
        const matched = rows.filter(({ id, textHash }) =>
          rawDynamic.has(id) && get(id)?.status === 'canon' && expectedHash(id) === textHash);
        if (!matched.length) return undefined;
        try {
          return VectorMatrix.fromLittleEndianRecords(matched.map(({ id, vec }) => ({ entry_id: id, vec })), dim);
        } catch {
          return undefined;
        }
      },
    });
  }
}
