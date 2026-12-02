import type { ReadonlyDb } from '../../../infra/db/read/index.ts';
import { VectorMatrix } from './vector.ts';

export interface StoredVectorIndex {
  model: string;
  matrix: VectorMatrix;
  requestDimensions?: number;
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
export function readVectorIndex(db: ReadonlyDb): StoredVectorIndex | undefined {
  const metadata = new Map(db.all("SELECT key, value FROM meta WHERE key IN ('embedding_model', 'embedding_dim', 'embedding_send_dim')")
    .map(({ key, value }) => [key, value]));
  const model = metadata.get('embedding_model');
  const rawDimension = metadata.get('embedding_dim');
  if (model === '' && rawDimension === '0') return undefined;
  if (typeof model !== 'string' || !model.trim() || typeof rawDimension !== 'string' || !/^[1-9]\d*$/u.test(rawDimension)) {
    throw new Error('Invalid stored embedding metadata');
  }
  const dim = Number(rawDimension);
  if (!Number.isSafeInteger(dim)) throw new Error('Invalid stored embedding dimension');

  const records = db.all('SELECT entry_id, vec FROM lore_embeddings WHERE model = ? AND dim = ? ORDER BY entry_id', model, dim);
  const rows: { id: string; values: Float32Array }[] = [];
  for (const { entry_id, vec } of records) {
    if (typeof entry_id !== 'string' || !(vec instanceof Uint8Array) || vec.byteLength !== dim * 4) continue;
    const bytes = new DataView(vec.buffer, vec.byteOffset, vec.byteLength);
    const values = new Float32Array(dim);
    let norm = 0;
    for (let i = 0; i < dim; i++) {
      const value = bytes.getFloat32(i * 4, true);
      values[i] = value;
      norm += value ** 2;
    }
    if (norm > 0 && Number.isFinite(norm)) rows.push({ id: entry_id, values });
  }
  if (!rows.length) {
    if (records.length) throw new Error('No usable stored embeddings');
    return undefined;
  }
  const send = shouldRequestEmbeddingDimensions(model, metadata.get('embedding_send_dim'), dim);
  return { model, matrix: new VectorMatrix(rows, dim), ...(send ? { requestDimensions: dim } : {}) };
}
