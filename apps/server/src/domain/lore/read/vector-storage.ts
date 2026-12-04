import type { ReadonlyDb } from '../../../infra/db/read/index.ts';
import { HOST_IS_LITTLE_ENDIAN, VectorMatrix } from './vector.ts';

export interface StoredVectorIndex {
  model: string;
  matrix: VectorMatrix;
  requestDimensions?: number;
}

export interface ReadVectorIndexOptions {
  littleEndianHost?: boolean;
}

export const QWEN3_EMBEDDING_MODEL_PATTERN = /^Qwen\/Qwen3-(?:VL-)?Embedding-/iu;
export const DEFAULT_VECTOR_QUERY_INSTRUCTION =
  'Given a player action or dialogue in a xianxia cultivation RPG, retrieve the most relevant characters, adventures, locations, factions, items, or rumors.';

/** Stored documents stay raw. Only queries for Qwen3 or an explicitly configured model get an instruction. */
export function formatVectorQueryInput(model: string, text: string, instruction?: string): string {
  const custom = instruction?.trim();
  if (!QWEN3_EMBEDDING_MODEL_PATTERN.test(model) && !custom) return text;
  return 'Instruct: ' + (custom || DEFAULT_VECTOR_QUERY_INSTRUCTION) + '\nQuery: ' + text;
}

export function isNativeFullDimensionModel(model: string, dim: number): boolean {
  return /^Qwen\/Qwen3-(?:VL-)?Embedding-8B$/iu.test(model) && dim === 4096;
}

export function shouldRequestEmbeddingDimensions(model: string, flag: unknown, dim?: number): boolean {
  if (flag !== undefined) return flag === '1';
  if (dim !== undefined && isNativeFullDimensionModel(model, dim)) return false;
  return /^(?:Qwen\/Qwen3-(?:VL-)?Embedding-|text-embedding-3-|jinaai\/jina-embeddings-v3)/iu.test(model);
}

/** The world metadata fixes the model and dimension. Other models are separate vector spaces. */
export function readVectorIndex(db: ReadonlyDb, options?: ReadVectorIndexOptions): StoredVectorIndex | undefined {
  const metadata = new Map(db.all("SELECT key, value FROM meta WHERE key IN ('embedding_model', 'embedding_dim', 'embedding_send_dim')")
    .map(({ key, value }) => [key, value]));
  const model = metadata.get('embedding_model');
  const rawDimension = metadata.get('embedding_dim');
  if (model === '' && rawDimension === '0') return undefined;
  if (typeof model !== 'string' || !model.trim() || typeof rawDimension !== 'string' || !/^[1-9]\d*$/u.test(rawDimension)) {
    throw new Error('Invalid stored embedding metadata');
  }
  const dim = Number(rawDimension);
  if (!Number.isSafeInteger(dim) || !Number.isSafeInteger(dim * 4)) throw new Error('Invalid stored embedding dimension');

  const records = db.all('SELECT entry_id, vec FROM lore_embeddings WHERE model = ? AND dim = ? ORDER BY entry_id', model, dim);
  const matrix = VectorMatrix.fromLittleEndianRecords(records, dim, options?.littleEndianHost);
  if (!matrix) return undefined;
  const send = shouldRequestEmbeddingDimensions(model, metadata.get('embedding_send_dim'), dim);
  return { model, matrix, ...(send ? { requestDimensions: dim } : {}) };
}
