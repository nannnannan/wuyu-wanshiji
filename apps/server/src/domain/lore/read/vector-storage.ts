import type { ReadonlyDb } from '../../../infra/db/read/index.ts';
import { VectorMatrix } from './vector.ts';

export interface StoredVectorIndex {
  model: string;
  matrix: VectorMatrix;
}

/** The world metadata fixes the model and dimension. Other models are separate vector spaces. */
export function readVectorIndex(db: ReadonlyDb): StoredVectorIndex | undefined {
  const metadata = new Map(db.all("SELECT key, value FROM meta WHERE key IN ('embedding_model', 'embedding_dim')")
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
  return { model, matrix: new VectorMatrix(rows, dim) };
}
