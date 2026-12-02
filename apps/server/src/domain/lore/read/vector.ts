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
export const DEFAULT_VECTOR_TIMEOUT_MS = 600;
export const MAX_VECTOR_TIMEOUT_MS = 10_000;
export const PRODUCTION_VECTOR_TIMEOUT_MS = 1_500;

function validateTimeout(timeoutMs: number): void {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_VECTOR_TIMEOUT_MS) {
    throw new Error('Invalid embedding timeout');
  }
}

function normalize(vector: ArrayLike<number>, dimension: number): Float32Array {
  if (vector.length !== dimension) throw new Error('Embedding dimension mismatch');
  let norm = 0;
  for (let i = 0; i < dimension; i++) norm += vector[i]! ** 2;
  if (!Number.isFinite(norm) || norm <= 0) throw new Error('Invalid embedding norm');
  const base = Math.sqrt(norm);
  const normalized = new Float32Array(dimension);
  for (let i = 0; i < dimension; i++) normalized[i] = vector[i]! / base;
  return normalized;
}

function tailNorm(vector: Float32Array, from: number): number {
  let norm = 0;
  for (let i = from; i < vector.length; i++) norm += vector[i]! ** 2;
  return Math.sqrt(norm);
}

function dot(rows: Float32Array, query: Float32Array, from: number, start: number, end: number): number {
  const unrolled = end - (end - start) % 8;
  // Independent double-precision accumulators avoid a long serial addition chain in the hot path.
  let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0;
  let i = start;
  for (; i < unrolled; i += 8) {
    const at = from + i;
    a += rows[at]! * query[i]!;
    b += rows[at + 1]! * query[i + 1]!;
    c += rows[at + 2]! * query[i + 2]!;
    d += rows[at + 3]! * query[i + 3]!;
    e += rows[at + 4]! * query[i + 4]!;
    f += rows[at + 5]! * query[i + 5]!;
    g += rows[at + 6]! * query[i + 6]!;
    h += rows[at + 7]! * query[i + 7]!;
  }
  let raw = (a + b) + (c + d) + (e + f) + (g + h);
  for (; i < end; i++) raw += rows[from + i]! * query[i]!;
  return raw;
}

// A contiguous, normalized Float32 matrix. The one-byte mask excludes rows before cosine scoring.
export class VectorMatrix {
  readonly #ids: readonly string[];
  readonly #rows: Float32Array;
  readonly #prefix: number;
  readonly #tailNorms: Float32Array;
  readonly dimension: number;

  constructor(rows: readonly { id: string; values: ArrayLike<number> }[], dimension: number) {
    if (!Number.isSafeInteger(dimension) || dimension < 1) throw new Error('Invalid embedding dimension');
    this.dimension = dimension;
    const sorted = [...rows].sort((a, b) => compareText(a.id, b.id));
    this.#ids = sorted.map((row) => row.id);
    if (new Set(this.#ids).size !== sorted.length) throw new Error('Duplicate embedding ID');
    this.#rows = new Float32Array(dimension * sorted.length);
    this.#prefix = dimension >= 256 ? Math.floor(dimension * 11 / 128) * 8 : dimension;
    this.#tailNorms = new Float32Array(this.#prefix < dimension ? sorted.length : 0);
    for (const [i, row] of sorted.entries()) {
      const values = normalize(row.values, dimension);
      this.#rows.set(values, i * dimension);
      if (this.#prefix < dimension) this.#tailNorms[i] = tailNorm(values, this.#prefix);
    }
  }

  mask(eligible: (id: string) => boolean): Uint8Array {
    return Uint8Array.from(this.#ids, (id) => Number(eligible(id)));
  }

  topK(query: ArrayLike<number>, mask: Uint8Array, k = 12, min = 0.35): FtsHit[] {
    if (mask.length !== this.#ids.length) throw new Error('Embedding mask is not aligned to the matrix');
    const dim = this.dimension;
    const needle = normalize(query, dim);
    const rows = this.#rows;
    const prefix = this.#prefix;
    const tail = tailNorm(needle, prefix);
    const hits: FtsHit[] = [];
    let cutoff = min;
    for (let row = 0; row < this.#ids.length; row++) {
      if (!mask[row]) continue;
      const from = row * dim;
      let raw = dot(rows, needle, from, 0, prefix);
      if (prefix < dim) {
        // Cauchy–Schwarz bounds the unseen dot product. The slack covers Float32 norm rounding.
        if (raw + this.#tailNorms[row]! * tail + 1e-6 < cutoff) continue;
        raw += dot(rows, needle, from, prefix, dim);
      }
      if (raw >= cutoff) {
        const next = { id: this.#ids[row]!, raw: Math.min(1, raw) };
        const insert = hits.findIndex((hit) => next.raw > hit.raw);
        if (insert >= 0) hits.splice(insert, 0, next);
        else if (hits.length < k) hits.push(next);
        if (hits.length > k) hits.pop();
        if (hits.length === k && k > 0) cutoff = Math.max(min, hits[k - 1]!.raw);
      }
    }
    return hits;
  }
}

const empty = { hits: [] } as const;
const observed = new WeakMap<VectorRecall, WeakMap<LoreView, Map<string, Promise<VectorOutcome>>>>();

export function requestVector(recall: VectorRecall, query: VectorQuery, view: LoreView,
  timeoutMs = DEFAULT_VECTOR_TIMEOUT_MS): Promise<VectorOutcome> {
  validateTimeout(timeoutMs);
  let views = observed.get(recall);
  if (!views) { views = new WeakMap(); observed.set(recall, views); }
  let queries = views.get(view);
  if (!queries) { queries = new Map(); views.set(view, queries); }
  const key = JSON.stringify([query.text, query.region, query.visibility, query.profile, timeoutMs]);
  const previous = queries.get(key);
  if (previous) {
    queries.delete(key);
    queries.set(key, previous);
    return previous;
  }
  let timer: ReturnType<typeof setTimeout>;
  const expiry = new Promise<VectorOutcome>((done) => {
    timer = setTimeout(() => done({ status: 'timeout', ...empty }), timeoutMs);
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
export function createVectorRecall(matrix: VectorMatrix, embed: EmbeddingProvider, timeoutMs = DEFAULT_VECTOR_TIMEOUT_MS): VectorRecall {
  validateTimeout(timeoutMs);
  const results = new Map<string, Promise<{ status: 'ok'; value: Float32Array } | { status: 'timeout' | 'unavailable' }>>();
  const masks = new WeakMap<LoreView, Map<string, Uint8Array>>();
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
    let viewMasks = masks.get(view);
    if (!viewMasks) masks.set(view, viewMasks = new Map());
    const key = query.region + ':' + query.visibility + ':' + query.profile;
    let mask = viewMasks.get(key);
    if (!mask) {
      mask = matrix.mask((id) => {
        const entry = view.get(id);
        return !!entry && entry.source === 'master' && entry.status === 'canon' && entry.activation !== 'manual'
          && (entry.region === query.region || entry.region === 'global') && entry.realm_visibility <= query.visibility
          && (entry.profiles === '*' || entry.profiles.split(',').includes(query.profile));
      });
      if (viewMasks.size >= 16) viewMasks.delete(viewMasks.keys().next().value!);
      viewMasks.set(key, mask);
    }
    if (!mask.some(Boolean)) return { status: 'ok', ...empty };
    const result = await resolve(query.text);
    if (result.status !== 'ok') return { status: result.status, ...empty };
    return { status: 'ok', hits: matrix.topK(result.value, mask) };
  };
}
