import { compareText } from './automaton.ts';
import type { FtsHit, LoreView } from './lore-index.ts';
import type { ProfileId, Region } from '@wuyu/shared';

export type EmbeddingProvider = (input: string, signal: AbortSignal) => Promise<ArrayLike<number> | null>;
export type VectorOutcome = { status: 'ok' | 'disabled' | 'timeout' | 'unavailable'; hits: readonly FtsHit[] };
export interface VectorQuery {
  text: string;
  region: Region;
  visibility: number;
  profile: ProfileId;
}
export type VectorRecall = (query: VectorQuery, view: LoreView) => Promise<VectorOutcome>;

function normalize(vector: ArrayLike<number>, dimension: number): Float32Array {
  if (vector.length !== dimension) throw new Error('Embedding dimension mismatch');
  let norm = 0;
  for (let i = 0; i < dimension; i++) norm += vector[i]! ** 2;
  if (!Number.isFinite(norm) || norm <= 0) throw new Error('Invalid embedding norm');
  const base = Math.sqrt(norm);
  return Float32Array.from(vector, (value) => value / base);
}

// A contiguous, normalized Float32 matrix. The one-byte mask excludes rows before cosine scoring.
export class VectorMatrix {
  readonly #ids: readonly string[];
  readonly #rows: Float32Array;
  readonly dimension: number;

  constructor(rows: readonly { id: string; values: ArrayLike<number> }[], dimension: number) {
    if (!Number.isSafeInteger(dimension) || dimension < 1) throw new Error('Invalid embedding dimension');
    this.dimension = dimension;
    const sorted = [...rows].sort((a, b) => compareText(a.id, b.id));
    this.#ids = sorted.map((row) => row.id);
    if (new Set(this.#ids).size !== sorted.length) throw new Error('Duplicate embedding ID');
    this.#rows = new Float32Array(dimension * sorted.length);
    for (const [i, row] of sorted.entries()) this.#rows.set(normalize(row.values, dimension), i * dimension);
  }

  mask(eligible: (id: string) => boolean): Uint8Array {
    return Uint8Array.from(this.#ids, (id) => Number(eligible(id)));
  }

  topK(query: ArrayLike<number>, mask: Uint8Array, k = 8, min = 0.35): FtsHit[] {
    if (mask.length !== this.#ids.length) throw new Error('Embedding mask is not aligned to the matrix');
    const needle = normalize(query, this.dimension);
    const hits: FtsHit[] = [];
    for (let row = 0; row < this.#ids.length; row++) {
      if (!mask[row]) continue;
      let raw = 0;
      const from = row * this.dimension;
      for (let i = 0; i < this.dimension; i++) raw += this.#rows[from + i]! * needle[i]!;
      if (raw >= min) {
        const next = { id: this.#ids[row]!, raw: Math.min(1, raw) };
        const insert = hits.findIndex((hit) => next.raw > hit.raw);
        if (insert >= 0) hits.splice(insert, 0, next);
        else if (hits.length < k) hits.push(next);
        if (hits.length > k) hits.pop();
      }
    }
    return hits;
  }
}

const empty = { hits: [] } as const;
const observed = new WeakMap<VectorRecall, WeakMap<LoreView, Map<string, Promise<VectorOutcome>>>>();

export function requestVector(recall: VectorRecall, query: VectorQuery, view: LoreView): Promise<VectorOutcome> {
  let views = observed.get(recall);
  if (!views) { views = new WeakMap(); observed.set(recall, views); }
  let queries = views.get(view);
  if (!queries) { queries = new Map(); views.set(view, queries); }
  const key = JSON.stringify([query.text, query.region, query.visibility, query.profile]);
  const previous = queries.get(key);
  if (previous) {
    queries.delete(key);
    queries.set(key, previous);
    return previous;
  }
  let timer: ReturnType<typeof setTimeout>;
  const expiry = new Promise<VectorOutcome>((done) => {
    timer = setTimeout(() => done({ status: 'timeout', ...empty }), 600);
  });
  let work: Promise<VectorOutcome>;
  try {
    work = Promise.resolve(recall(query, view)).then(({ status, hits }) => ({
      status, hits: status === 'ok' ? hits.map(({ id, raw }) => ({ id, raw })) : [],
    })).catch(() => ({ status: 'unavailable', ...empty }));
  } catch {
    work = Promise.resolve({ status: 'unavailable', ...empty });
  }
  const result = Promise.race([expiry, work]).finally(() => clearTimeout(timer));
  queries.set(key, result);
  if (queries.size > 512) queries.delete(queries.keys().next().value!);
  return result;
}

// Do not retry an already observed embedding or timeout during a replay in this process.
// S6 can freeze the observed outcome with the turn when it adds persisted replays.
export function createVectorRecall(matrix: VectorMatrix, embed: EmbeddingProvider, timeoutMs = 600): VectorRecall {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600) throw new Error('Invalid embedding timeout');
  const results = new Map<string, Promise<{ status: 'ok'; value: Float32Array } | { status: 'timeout' | 'unavailable' }>>();
  function resolve(text: string) {
    const previous = results.get(text);
    if (previous) {
      results.delete(text);
      results.set(text, previous);
      return previous;
    }
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const expiry = new Promise<{ status: 'timeout' }>((done) => {
      timer = setTimeout(() => {
        done({ status: 'timeout' });
        abort.abort();
      }, timeoutMs);
    });
    let embedding: Promise<ArrayLike<number> | null>;
    try { embedding = Promise.resolve(embed(text, abort.signal)); }
    catch { embedding = Promise.resolve(null); }
    const work = embedding
      .then((value) => value === null
        ? { status: 'unavailable' } as const
        : { status: 'ok', value: normalize(value, matrix.dimension) } as const)
      .catch(() => ({ status: 'unavailable' } as const));
    const settled = Promise.race([expiry, work]).finally(() => clearTimeout(timer));
    results.set(text, settled);
    if (results.size > 512) results.delete(results.keys().next().value!);
    return settled;
  }
  return async (query, view) => {
    if (!query.text.trim()) return { status: 'disabled', ...empty };
    const mask = matrix.mask((id) => {
      const entry = view.get(id);
      return !!entry && entry.source === 'master' && entry.status === 'canon' && entry.activation !== 'manual'
        && (entry.region === query.region || entry.region === 'global') && entry.realm_visibility <= query.visibility
        && (entry.profiles === '*' || entry.profiles.split(',').includes(query.profile));
    });
    if (!mask.some(Boolean)) return { status: 'ok', ...empty };
    const result = await resolve(query.text);
    if (result.status !== 'ok') return { status: result.status, ...empty };
    return { status: 'ok', hits: matrix.topK(result.value, mask) };
  };
}
