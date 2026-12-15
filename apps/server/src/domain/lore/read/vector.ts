import { crc32 } from 'node:zlib';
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
export const HOST_IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

const UNIT_NORM_TOLERANCE = 1e-5;

export interface StoredVectorBlobRecord {
  readonly entry_id?: unknown;
  readonly vec?: unknown;
}

interface PrepackedVectorMatrix {
  readonly ids: readonly string[];
  readonly rows: Float32Array;
  readonly prefix: number;
  readonly tailNorms: Float32Array;
}

let pendingPrepacked: PrepackedVectorMatrix | undefined;

function validateTimeout(timeoutMs: number): void {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_VECTOR_TIMEOUT_MS) {
    throw new Error('Invalid embedding timeout');
  }
}

function prefixForDimension(dimension: number): number {
  return dimension >= 256 ? Math.floor(dimension * 11 / 128) * 8 : dimension;
}

function sumSquares(values: Float32Array, start: number, end: number): number {
  const unrolled = end - (end - start) % 8;
  let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0;
  let i = start;
  for (; i < unrolled; i += 8) {
    const v0 = values[i]!, v1 = values[i + 1]!, v2 = values[i + 2]!, v3 = values[i + 3]!;
    const v4 = values[i + 4]!, v5 = values[i + 5]!, v6 = values[i + 6]!, v7 = values[i + 7]!;
    a += v0 * v0; b += v1 * v1; c += v2 * v2; d += v3 * v3;
    e += v4 * v4; f += v5 * v5; g += v6 * v6; h += v7 * v7;
  }
  let sum = (a + b) + (c + d) + (e + f) + (g + h);
  for (; i < end; i++) {
    const v = values[i]!;
    sum += v * v;
  }
  return sum;
}

function finalizePackedRow(target: Float32Array, offset: number, dimension: number, prefix: number): number | null {
  const split = offset + prefix;
  const end = offset + dimension;
  const headSq = sumSquares(target, offset, split);
  const tailSq = prefix < dimension ? sumSquares(target, split, end) : 0;
  const normSq = headSq + tailSq;
  if (!Number.isFinite(normSq) || normSq <= 0) return null;
  const norm = Math.sqrt(normSq);
  if (Math.abs(norm - 1) <= UNIT_NORM_TOLERANCE) {
    return prefix < dimension ? Math.sqrt(tailSq) : 0;
  }
  for (let i = offset; i < end; i++) target[i] = target[i]! / norm;
  return prefix < dimension ? Math.sqrt(sumSquares(target, split, end)) : 0;
}

function packArrayLikeRow(source: ArrayLike<number>, dimension: number, prefix: number, target: Float32Array, offset: number): number {
  if (source.length !== dimension) throw new Error('Embedding dimension mismatch');
  if (source instanceof Float32Array) {
    target.set(source, offset);
    const tail = finalizePackedRow(target, offset, dimension, prefix);
    if (tail === null) throw new Error('Invalid embedding norm');
    return tail;
  }
  let normSq = 0;
  for (let i = 0; i < dimension; i++) {
    const v = source[i]!;
    normSq += v * v;
  }
  if (!Number.isFinite(normSq) || normSq <= 0) throw new Error('Invalid embedding norm');
  const norm = Math.sqrt(normSq);
  if (Math.abs(norm - 1) <= UNIT_NORM_TOLERANCE) {
    for (let i = 0; i < dimension; i++) target[offset + i] = source[i]!;
  } else {
    for (let i = 0; i < dimension; i++) target[offset + i] = source[i]! / norm;
  }
  return prefix < dimension ? Math.sqrt(sumSquares(target, offset + prefix, offset + dimension)) : 0;
}

function normalize(vector: ArrayLike<number>, dimension: number, copyIfUnit = true): Float32Array {
  if (vector.length !== dimension) throw new Error('Embedding dimension mismatch');
  let normSq = 0;
  if (vector instanceof Float32Array) {
    normSq = sumSquares(vector, 0, dimension);
  } else {
    for (let i = 0; i < dimension; i++) {
      const v = vector[i]!;
      normSq += v * v;
    }
  }
  if (!Number.isFinite(normSq) || normSq <= 0) throw new Error('Invalid embedding norm');
  const norm = Math.sqrt(normSq);
  if (Math.abs(norm - 1) <= UNIT_NORM_TOLERANCE) {
    if (vector instanceof Float32Array) return copyIfUnit ? new Float32Array(vector) : vector;
    const out = new Float32Array(dimension);
    for (let i = 0; i < dimension; i++) out[i] = vector[i]!;
    return out;
  }
  const normalized = new Float32Array(dimension);
  for (let i = 0; i < dimension; i++) normalized[i] = vector[i]! / norm;
  return normalized;
}

function tailNorm(vector: Float32Array, from: number): number {
  return from < vector.length ? Math.sqrt(sumSquares(vector, from, vector.length)) : 0;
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

// Several public records can have identical embeddings. Share only the arithmetic,
// never the record identity, eligibility mask or rank. The hash just narrows
// candidates. A byte-for-byte comparison is required before reusing a score.
function identicalRows(rows: Float32Array, dimension: number): Uint32Array | undefined {
  const bytes = Buffer.from(rows.buffer, rows.byteOffset, rows.byteLength);
  const width = dimension * Float32Array.BYTES_PER_ELEMENT;
  const first = new Map<number, number>();
  let aliases: Uint32Array | undefined;
  for (let start = 0, i = 0; start < bytes.length; start += width, i++) {
    const row = bytes.subarray(start, start + width);
    const hash = crc32(row);
    const prior = first.get(hash);
    if (prior === undefined) first.set(hash, i);
    else if (row.equals(bytes.subarray(prior * width, (prior + 1) * width))) {
      aliases ??= new Uint32Array(rows.length / dimension);
      aliases[i] = prior + 1;
    }
  }
  return aliases;
}

// A contiguous, normalized Float32 matrix. The one-byte mask excludes rows before cosine scoring.
export class VectorMatrix {
  readonly #ids: readonly string[];
  readonly #rows: Float32Array;
  readonly #aliases: Uint32Array | undefined;
  readonly #prefix: number;
  readonly #tailNorms: Float32Array;
  readonly dimension: number;

  constructor(rows: readonly { id: string; values: ArrayLike<number> }[], dimension: number) {
    if (!Number.isSafeInteger(dimension) || dimension < 1) throw new Error('Invalid embedding dimension');
    this.dimension = dimension;
    const packed = pendingPrepacked;
    if (packed) {
      pendingPrepacked = undefined;
      this.#ids = packed.ids;
      this.#rows = packed.rows;
      this.#aliases = identicalRows(this.#rows, dimension);
      this.#prefix = packed.prefix;
      this.#tailNorms = packed.tailNorms;
      return;
    }
    let ordered = true;
    for (let i = 1; i < rows.length; i++) {
      if (compareText(rows[i - 1]!.id, rows[i]!.id) > 0) {
        ordered = false;
        break;
      }
    }
    const sorted = ordered ? rows : [...rows].sort((a, b) => compareText(a.id, b.id));
    const count = sorted.length;
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const id = sorted[i]!.id;
      if (i > 0 && id === ids[i - 1]) throw new Error('Duplicate embedding ID');
      ids.push(id);
    }
    this.#ids = ids;
    this.#rows = new Float32Array(dimension * count);
    this.#prefix = prefixForDimension(dimension);
    this.#tailNorms = new Float32Array(this.#prefix < dimension ? count : 0);
    for (let i = 0; i < count; i++) {
      const tail = packArrayLikeRow(sorted[i]!.values, dimension, this.#prefix, this.#rows, i * dimension);
      if (this.#prefix < dimension) this.#tailNorms[i] = tail;
    }
    this.#aliases = identicalRows(this.#rows, dimension);
  }

  static fromLittleEndianRecords(
    records: readonly StoredVectorBlobRecord[],
    dimension: number,
    littleEndianHost = HOST_IS_LITTLE_ENDIAN,
  ): VectorMatrix | undefined {
    if (!Number.isSafeInteger(dimension) || dimension < 1 || !Number.isSafeInteger(dimension * 4)) {
      throw new Error('Invalid embedding dimension');
    }
    if (!records.length) return undefined;
    const rowBytes = dimension * 4;
    let candidatesCount = 0;
    let ordered = true;
    let prevCandidateId: string | undefined;
    for (let i = 0; i < records.length; i++) {
      const record = records[i]!;
      const id = record.entry_id;
      const vec = record.vec;
      if (typeof id !== 'string' || !(vec instanceof Uint8Array) || vec.byteLength !== rowBytes) continue;
      if (ordered && prevCandidateId !== undefined && compareText(prevCandidateId, id) > 0) ordered = false;
      prevCandidateId = id;
      candidatesCount++;
    }
    if (!candidatesCount) throw new Error('No usable stored embeddings');

    const source = ordered
      ? records
      : records
          .filter((r): r is { readonly entry_id: string; readonly vec: Uint8Array } =>
            typeof r.entry_id === 'string' && r.vec instanceof Uint8Array && r.vec.byteLength === rowBytes)
          .sort((a, b) => compareText(a.entry_id, b.entry_id));

    const prefix = prefixForDimension(dimension);
    let rowsBuffer = new Float32Array(candidatesCount * dimension);
    const rowsBytes = littleEndianHost
      ? new Uint8Array(rowsBuffer.buffer, rowsBuffer.byteOffset, rowsBuffer.byteLength)
      : undefined;
    let tailNorms = new Float32Array(prefix < dimension ? candidatesCount : 0);
    const ids: string[] = [];
    let writeRow = 0;

    for (let i = 0; i < source.length; i++) {
      const record = source[i]!;
      const id = record.entry_id;
      const vec = record.vec;
      if (typeof id !== 'string' || !(vec instanceof Uint8Array) || vec.byteLength !== rowBytes) continue;
      const offset = writeRow * dimension;
      if (rowsBytes) {
        rowsBytes.set(vec, writeRow * rowBytes);
      } else {
        const bytes = new DataView(vec.buffer, vec.byteOffset, rowBytes);
        for (let j = 0; j < dimension; j++) rowsBuffer[offset + j] = bytes.getFloat32(j * 4, true);
      }
      const tail = finalizePackedRow(rowsBuffer, offset, dimension, prefix);
      if (tail === null) continue;
      if (writeRow > 0 && id === ids[writeRow - 1]) throw new Error('Duplicate embedding ID');
      if (prefix < dimension) tailNorms[writeRow] = tail;
      ids.push(id);
      writeRow++;
    }
    if (!writeRow) throw new Error('No usable stored embeddings');
    if (writeRow < candidatesCount) {
      rowsBuffer = rowsBuffer.slice(0, writeRow * dimension);
      if (prefix < dimension) tailNorms = tailNorms.slice(0, writeRow);
    }
    pendingPrepacked = { ids, rows: rowsBuffer, prefix, tailNorms };
    try {
      return new VectorMatrix([], dimension);
    } finally {
      pendingPrepacked = undefined;
    }
  }

  mask(eligible: (id: string) => boolean): Uint8Array {
    return Uint8Array.from(this.#ids, (id) => Number(eligible(id)));
  }

  topK(query: ArrayLike<number>, mask: Uint8Array, k = 12, min = 0.35): FtsHit[] {
    if (mask.length !== this.#ids.length) throw new Error('Embedding mask is not aligned to the matrix');
    const dim = this.dimension;
    const needle = normalize(query, dim, false);
    const rows = this.#rows;
    const prefix = this.#prefix;
    const tail = tailNorm(needle, prefix);
    const hits: FtsHit[] = [];
    const aliases = this.#aliases;
    const scores = aliases && new Float64Array(aliases.length).fill(NaN);
    let cutoff = min;
    for (let row = 0; row < this.#ids.length; row++) {
      if (!mask[row]) continue;
      const key = aliases?.[row] ? aliases[row]! - 1 : row;
      let raw = scores?.[key] ?? NaN;
      if (Number.isNaN(raw)) {
        const from = row * dim;
        raw = dot(rows, needle, from, 0, prefix);
        if (prefix < dim) {
          // The cutoff only increases, so a pruned row also rules out its exact copies.
          if (raw + this.#tailNorms[row]! * tail + 1e-6 < cutoff) {
            if (scores) scores[key] = -Infinity;
            continue;
          }
          raw += dot(rows, needle, from, prefix, dim);
        }
        if (scores) scores[key] = raw;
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

export interface VectorRecallOptions {
  model?: string;
  dimension?: number;
}

// Do not retry an already observed embedding or timeout during a replay in this process.
// S6 can freeze the observed outcome with the turn when it adds persisted replays.
export function createVectorRecall(
  matrix: VectorMatrix | undefined,
  embed: EmbeddingProvider,
  timeoutMs = DEFAULT_VECTOR_TIMEOUT_MS,
  options: VectorRecallOptions = {},
): VectorRecall {
  validateTimeout(timeoutMs);
  const rawDimension = matrix?.dimension ?? options.dimension;
  if (rawDimension === undefined || !Number.isSafeInteger(rawDimension) || rawDimension < 1) {
    throw new Error('Invalid embedding dimension');
  }
  const dimension: number = rawDimension;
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
        : { status: 'ok', value: normalize(value, dimension) } as const)
      .catch(() => ({ status: 'unavailable' } as const));
    const settled = Promise.race([expiry, work]).finally(() => clearTimeout(timer));
    results.set(text, settled);
    if (results.size > 512) results.delete(results.keys().next().value!);
    return settled;
  }
  const eligibleFor = (view: LoreView, query: VectorQuery, source: 'master' | 'dynamic') => (id: string) => {
    const entry = view.get(id);
    return !!entry && entry.source === source && entry.status === 'canon' && entry.activation !== 'manual'
      && (entry.region === query.region || entry.region === 'global') && entry.realm_visibility <= query.visibility
      && (entry.profiles === '*' || entry.profiles.split(',').includes(query.profile));
  };
  return async (query, view) => {
    if (!query.text.trim()) return { status: 'disabled', ...empty };
    let mask: Uint8Array | undefined;
    if (matrix) {
      let viewMasks = masks.get(view);
      if (!viewMasks) masks.set(view, viewMasks = new Map());
      const key = query.region + ':' + query.visibility + ':' + query.profile;
      mask = viewMasks.get(key);
      if (!mask) {
        mask = matrix.mask(eligibleFor(view, query, 'master'));
        if (viewMasks.size >= 16) viewMasks.delete(viewMasks.keys().next().value!);
        viewMasks.set(key, mask);
      }
    }
    const dynMatrix = options.model ? view.dynamicVectors?.(options.model, dimension) : undefined;
    const dynMask = dynMatrix?.mask(eligibleFor(view, query, 'dynamic'));
    const hasMaster = Boolean(mask && mask.some(Boolean));
    const hasDynamic = Boolean(dynMask && dynMask.some(Boolean));
    if (!hasMaster && !hasDynamic) {
      return { status: matrix || dynMatrix ? 'ok' : 'disabled', ...empty };
    }
    const result = await resolve(query.text);
    if (result.status !== 'ok') return { status: result.status, ...empty };
    const masterHits = hasMaster ? matrix!.topK(result.value, mask!) : [];
    const dynHits = hasDynamic ? dynMatrix!.topK(result.value, dynMask!) : [];
    if (!dynHits.length) return { status: 'ok', hits: masterHits };
    if (!masterHits.length) return { status: 'ok', hits: dynHits };
    const merged = [
      ...dynHits.map((hit) => ({ hit, dyn: 1 })),
      ...masterHits.map((hit) => ({ hit, dyn: 0 })),
    ].sort((a, b) => b.hit.raw - a.hit.raw || b.dyn - a.dyn || compareText(a.hit.id, b.hit.id))
      .slice(0, 12)
      .map(({ hit }) => hit);
    return { status: 'ok', hits: merged };
  };
}
