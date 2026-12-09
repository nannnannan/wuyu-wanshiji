import { LoreIdSchema, PublicLoreEntrySchema } from '@wuyu/shared';
import type { PublicLoreEntry } from '@wuyu/shared';
import type { DbValue, ReadonlyDb } from '../../../infra/db/read/index.ts';

export { compareText, normalizeKey } from './automaton.ts';
export type { IndexedKey, KeyMatch } from './automaton.ts';
export {
  EDGE_CONTAINER_REL, EDGE_DIR_OUT, EDGE_MULTIHOP_OK, EDGE_RUMOR_OK, EDGE_VEC_BRIDGE, LoreIndex, readSaveLore, relationFactor,
} from './lore-index.ts';
export type {
  Bindings, BoundHit, DynamicLore, EntryLite, FtsHit, LoreIndexOptions, LoreOverlay, LoreView, PublicGraphView, RelationEdge, SaveLore,
} from './lore-index.ts';
export { expandPersona, parsePersona, personaNamecard, personaPaletteStage, relationStageForActor, slicePersonaDynamic, slicePersonaStatic } from './persona-slicer.ts';
export type { ParsedPersona, PersonaSlice } from './persona-slicer.ts';
export { readSavePath } from './save-context.ts';
export {
  createVectorRecall, DEFAULT_VECTOR_TIMEOUT_MS, HOST_IS_LITTLE_ENDIAN, MAX_VECTOR_TIMEOUT_MS, PRODUCTION_VECTOR_TIMEOUT_MS,
  requestVector, VectorMatrix,
} from './vector.ts';
export type { EmbeddingProvider, StoredVectorBlobRecord, VectorOutcome, VectorQuery, VectorRecall, VectorRecallOptions } from './vector.ts';
export {
  DEFAULT_VECTOR_QUERY_INSTRUCTION, formatVectorQueryInput, isNativeFullDimensionModel, QWEN3_EMBEDDING_MODEL_PATTERN,
  readVectorIndex, shouldRequestEmbeddingDimensions,
} from './vector-storage.ts';
export type { ReadVectorIndexOptions, StoredVectorIndex } from './vector-storage.ts';
export { buildDynamicEmbeddingText, buildPublicEmbeddingText, computeEmbeddingTextHash } from './embedding-text.ts';
export type { DynamicEmbeddingSource, PublicEmbeddingSource, PublicTextLimits } from './embedding-text.ts';
export {
  buildPublicRerankText, createLoreReranker, DEFAULT_RERANK_INSTRUCTION, DEFAULT_RERANK_TIMEOUT_MS, DEFAULT_RERANK_TOP_K,
  MAX_RERANK_CORE_EXCERPT_CHARS, MAX_RERANK_DOC_CHARS, MAX_RERANK_TIMEOUT_MS, requestRerank,
} from './rerank.ts';
export type { LoreReranker, RerankOutcome, RerankProvider, RerankQuery, RerankStatus } from './rerank.ts';
export {
  buildVectorBridges, DEFAULT_BRIDGE_CROSS_REGION_MIN_COSINE, DEFAULT_BRIDGE_MAX_INBOUND,
  DEFAULT_BRIDGE_SAME_REGION_MIN_COSINE, DEFAULT_BRIDGE_TOP_K, DEFAULT_VECTOR_BRIDGE_FACTOR,
} from './vector-bridge.ts';
export type { BuildVectorBridgesOptions, VectorBridgeNode, VectorBridgeRow } from './vector-bridge.ts';

// Select the public projection in SQL. No secret-related column or metadata is read here.
const publicColumns = [
  'id', 'category', 'title', 'region', 'location_id', 'faction_id', 'alignment', 'importance',
  'activation', 'priority', 'realm_visibility', 'summary_compact', 'content_core',
  'body_json', 'bind_json', 'match_json', 'recursion', 'group_key', 'group_priority', 'group_override',
  'group_weight', 'timed_json', 'flavor_prob', 'profiles', 'status', 'version', 'schema_version', 'batch_id', 'updated_at',
  'source', 'canon_id', 'normative', 'content_hash', 'public_tokens',
].join(', ');

function json(value: DbValue | undefined): unknown {
  if (typeof value !== 'string') throw new Error('Invalid stored lore JSON column');
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new Error('Invalid stored lore JSON column');
  }
}

export function getPublicLore(db: ReadonlyDb, id: string): PublicLoreEntry | undefined {
  if (!LoreIdSchema.safeParse(id).success) return undefined;
  const row = db.get('SELECT ' + publicColumns + " FROM lore_entries WHERE id = ? AND status = 'canon'", id);
  if (!row) return undefined;
  const parsed = PublicLoreEntrySchema.safeParse({
    ...row,
    body_json: json(row.body_json), bind_json: json(row.bind_json),
    match_json: json(row.match_json), timed_json: json(row.timed_json),
    keys: db.all('SELECT key, kind, weight FROM lore_keys WHERE entry_id = ? ORDER BY kind, key', id),
  });
  if (!parsed.success) throw new Error('Invalid stored public lore entry');
  return parsed.data;
}

export function searchPublicLore(db: ReadonlyDb, input: string, limit = 20): PublicLoreEntry[] {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid lore query limit');
  const query = input.trim();
  if (query.includes('\0')) return [];
  const length = [...query].length;
  if (length < 2) return [];

  // Titles and editorial aliases are exact lookups, not documents in the body-only FTS index.
  const byKey = db.all(`
    SELECT e.id FROM lore_keys AS k JOIN lore_entries AS e ON e.id = k.entry_id
    WHERE e.status = 'canon' AND k.key = ? AND k.kind IN ('primary', 'alias')
    GROUP BY e.id ORDER BY max(k.weight) DESC, e.id LIMIT ?
  `, query, limit);
  const byBody = length === 2 || byKey.length >= limit ? [] : db.all(`
    SELECT e.id FROM lore_fts JOIN lore_entries AS e ON e.rowid = lore_fts.rowid
    WHERE lore_fts MATCH ? AND e.status = 'canon' AND e.id NOT IN (SELECT value FROM json_each(?))
    ORDER BY bm25(lore_fts), e.id LIMIT ?
  `, '"' + query.replaceAll('"', '""') + '"', JSON.stringify(byKey.map(({ id }) => id)), limit - byKey.length);
  const rows = [...byKey, ...byBody];
  return rows.flatMap(({ id }) => {
    const entry = typeof id === 'string' ? getPublicLore(db, id) : undefined;
    return entry ? [entry] : [];
  });
}
