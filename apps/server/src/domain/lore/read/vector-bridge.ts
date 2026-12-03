import type { CategoryCode, Region } from '@wuyu/shared';
import { compareText } from './automaton.ts';

export const DEFAULT_BRIDGE_SAME_REGION_MIN_COSINE = 0.64;
export const DEFAULT_BRIDGE_CROSS_REGION_MIN_COSINE = 0.69;
export const DEFAULT_BRIDGE_TOP_K = 3;
export const DEFAULT_BRIDGE_MAX_INBOUND = 12;
export const DEFAULT_VECTOR_BRIDGE_FACTOR = 0.48;

export interface VectorBridgeNode {
  readonly id: string;
  readonly category: CategoryCode;
  readonly region: Region;
  readonly activation?: 'constant' | 'bound' | 'keyword' | 'vector_only' | 'manual';
  readonly status?: 'canon' | 'deprecated';
  readonly values: ArrayLike<number>;
}

export interface VectorBridgeRow {
  readonly src: string;
  readonly dst: string;
  readonly score: number;
}

export interface BuildVectorBridgesOptions {
  readonly dimension: number;
  readonly sameRegionMinCosine?: number;
  readonly crossRegionMinCosine?: number;
  readonly topK?: number;
  readonly maxInbound?: number;
  readonly includeCanon?: boolean;
}

function normalizeUnit(vector: ArrayLike<number>, dim: number, target: Float32Array, offset: number): boolean {
  if (vector.length !== dim) return false;
  let norm = 0;
  for (let i = 0; i < dim; i++) {
    const v = vector[i]!;
    if (!Number.isFinite(v)) return false;
    norm += v * v;
  }
  if (!(norm > 0) || !Number.isFinite(norm)) return false;
  // Vectors stored in lore_embeddings are already normalized; avoid re-scaling drift when |norm - 1| < 1e-5.
  if (Math.abs(norm - 1) <= 1e-5 && vector instanceof Float32Array) {
    target.set(vector, offset);
    return true;
  }
  const inv = 1 / Math.sqrt(norm);
  for (let i = 0; i < dim; i++) target[offset + i] = vector[i]! * inv;
  return true;
}

function dotJs(mat: Float32Array, aOff: number, bOff: number, dim: number): number {
  const unrolled = dim - (dim % 8);
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, s5 = 0, s6 = 0, s7 = 0;
  let k = 0;
  for (; k < unrolled; k += 8) {
    s0 += mat[aOff + k]! * mat[bOff + k]!;
    s1 += mat[aOff + k + 1]! * mat[bOff + k + 1]!;
    s2 += mat[aOff + k + 2]! * mat[bOff + k + 2]!;
    s3 += mat[aOff + k + 3]! * mat[bOff + k + 3]!;
    s4 += mat[aOff + k + 4]! * mat[bOff + k + 4]!;
    s5 += mat[aOff + k + 5]! * mat[bOff + k + 5]!;
    s6 += mat[aOff + k + 6]! * mat[bOff + k + 6]!;
    s7 += mat[aOff + k + 7]! * mat[bOff + k + 7]!;
  }
  let total = (s0 + s1) + (s2 + s3) + (s4 + s5) + (s6 + s7);
  for (; k < dim; k++) total += mat[aOff + k]! * mat[bOff + k]!;
  return total;
}

type SimdRowScorer = (aByteOff: number, bStartByteOff: number, count: number, dimBytes: number, outByteOff: number) => void;
type SimdEngine = { ensureBytes(bytes: number): Float32Array; scoreRow: SimdRowScorer };

function lebU(n: number): number[] {
  const out: number[] = [];
  let v = n;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return out;
}

function wasmSection(id: number, payload: readonly number[]): number[] {
  return [id, ...lebU(payload.length), ...payload];
}

let cachedSimd: SimdEngine | null | undefined;

/**
 * Zero-dependency inline WebAssembly SIMD f32x4 kernel that computes `count` consecutive dot products
 * (row `a` against `count` contiguous rows starting at `bStart`) in a single Wasm call, unrolled 4x (16 floats/iter).
 */
function getSimdEngine(): SimdEngine | null {
  if (cachedSimd !== undefined) return cachedSimd;
  try {
    // Params: 0:$aByte, 1:$bCur, 2:$count, 3:$dimBytes, 4:$outCur
    // Locals: 5:$c (i32), 6:$k (i32), 7:$s0 (v128), 8:$s1 (v128), 9:$s2 (v128), 10:$s3 (v128)
    const vZero = [0xfd, 0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const fmaLane = (accLocal: number, byteOffset: number) => [
      0x20, accLocal,
      0x20, 0, 0x20, 6, 0x6a, 0xfd, 0x00, 0x02, ...lebU(byteOffset), // v128.load ($aByte + $k + offset)
      0x20, 1, 0x20, 6, 0x6a, 0xfd, 0x00, 0x02, ...lebU(byteOffset), // v128.load ($bCur + $k + offset)
      0xfd, ...lebU(0xe6), // f32x4.mul
      0xfd, ...lebU(0xe4), // f32x4.add
      0x21, accLocal,
    ];
    const body = [
      2, 2, 0x7f, 4, 0x7b, // locals: 2 x i32 ($c=5, $k=6), 4 x v128 ($s0..$s3=7..10)
      0x02, 0x40, // block $done
        0x20, 2, 0x45, 0x0d, 0, // if ($count == 0) br $done
        0x41, 0, 0x21, 5, // $c = 0
        0x03, 0x40, // loop $rows
          ...vZero, 0x21, 7,
          ...vZero, 0x21, 8,
          ...vZero, 0x21, 9,
          ...vZero, 0x21, 10,
          0x41, 0, 0x21, 6, // $k = 0
          0x03, 0x40, // loop $inner (64 bytes = 16 floats per step)
            ...fmaLane(7, 0),
            ...fmaLane(8, 16),
            ...fmaLane(9, 32),
            ...fmaLane(10, 48),
            0x20, 6, 0x41, 0xc0, 0x00, 0x6a, 0x22, 6, // $k += 64 (signed LEB128 +64 = 0xc0 0x00)
            0x20, 3, 0x49, 0x0d, 0, // br_if ($k < $dimBytes) $inner
          0x0b,
          // $s0 = ($s0 + $s1) + ($s2 + $s3)
          0x20, 7, 0x20, 8, 0xfd, ...lebU(0xe4),
          0x20, 9, 0x20, 10, 0xfd, ...lebU(0xe4),
          0xfd, ...lebU(0xe4), 0x21, 7,
          // Store horizontal sum to $outCur
          0x20, 4,
          0x20, 7, 0xfd, 0x1f, 0,
          0x20, 7, 0xfd, 0x1f, 1, 0x92,
          0x20, 7, 0xfd, 0x1f, 2, 0x92,
          0x20, 7, 0xfd, 0x1f, 3, 0x92,
          0x38, 0x02, 0, // f32.store
          0x20, 1, 0x20, 3, 0x6a, 0x21, 1, // $bCur += $dimBytes
          0x20, 4, 0x41, 4, 0x6a, 0x21, 4, // $outCur += 4
          0x20, 5, 0x41, 1, 0x6a, 0x22, 5, // $c += 1
          0x20, 2, 0x49, 0x0d, 0, // br_if ($c < $count) $rows
        0x0b,
      0x0b,
      0x0b,
    ];
    const moduleBytes = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      ...wasmSection(1, [1, 0x60, 5, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0]),
      ...wasmSection(2, [1, 1, 0x6d, 1, 0x6d, 0x02, 0x00, 1]),
      ...wasmSection(3, [1, 0]),
      ...wasmSection(7, [1, 8, 0x73, 0x63, 0x6f, 0x72, 0x65, 0x52, 0x6f, 0x77, 0x00, 0]),
      ...wasmSection(10, [1, ...lebU(body.length), ...body]),
    ]);
    const memory = new WebAssembly.Memory({ initial: 1 });
    const instance = new WebAssembly.Instance(new WebAssembly.Module(moduleBytes), { m: { m: memory } });
    const scoreRow = instance.exports.scoreRow as SimdRowScorer;
    cachedSimd = {
      ensureBytes(required: number): Float32Array {
        const current = memory.buffer.byteLength;
        if (required > current) memory.grow(Math.ceil((required - current) / 65_536));
        return new Float32Array(memory.buffer);
      },
      scoreRow,
    };
  } catch {
    cachedSimd = null;
  }
  return cachedSimd;
}

type Candidate = { dst: number; score: number };

function insertTopK(list: Candidate[], candidate: Candidate, k: number): void {
  let pos = list.length;
  while (pos > 0) {
    const prev = list[pos - 1]!;
    if (candidate.score > prev.score || (candidate.score === prev.score && candidate.dst < prev.dst)) pos--;
    else break;
  }
  if (pos >= k) return;
  if (list.length < k) list.push(candidate);
  for (let m = list.length - 1; m > pos; m--) list[m] = list[m - 1]!;
  list[pos] = candidate;
}

export function buildVectorBridges(
  nodes: readonly VectorBridgeNode[],
  explicitLinks: Iterable<readonly [string, string] | { readonly src: string; readonly dst: string }>,
  options: BuildVectorBridgesOptions,
): VectorBridgeRow[] {
  const {
    dimension,
    sameRegionMinCosine = DEFAULT_BRIDGE_SAME_REGION_MIN_COSINE,
    crossRegionMinCosine = DEFAULT_BRIDGE_CROSS_REGION_MIN_COSINE,
    topK = DEFAULT_BRIDGE_TOP_K,
    maxInbound = DEFAULT_BRIDGE_MAX_INBOUND,
    includeCanon = false,
  } = options;

  if (!Number.isSafeInteger(dimension) || dimension < 1) throw new Error('Invalid vector bridge dimension');
  if (!Number.isSafeInteger(topK) || topK < 0 || !Number.isSafeInteger(maxInbound) || maxInbound < 0) {
    throw new Error('Invalid vector bridge degree limits');
  }
  if (!Number.isFinite(sameRegionMinCosine) || sameRegionMinCosine <= 0 || sameRegionMinCosine > 1
    || !Number.isFinite(crossRegionMinCosine) || crossRegionMinCosine <= 0 || crossRegionMinCosine > 1) {
    throw new Error('Invalid vector bridge cosine thresholds');
  }
  if (topK === 0 || maxInbound === 0 || nodes.length < 2) return [];

  const sorted = [...nodes].filter((node) => (node.status ?? 'canon') === 'canon'
    && (node.activation ?? 'keyword') !== 'manual'
    && (includeCanon || !node.category.startsWith('canon_'))).sort((a, b) => compareText(a.id, b.id));
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.id === sorted[i - 1]!.id) throw new Error('Duplicate vector bridge node ID: ' + sorted[i]!.id);
  }
  if (sorted.length < 2) return [];

  const simd = dimension % 16 === 0 ? getSimdEngine() : null;
  const maxN = sorted.length;
  const scratchFloats = maxN * dimension + (simd ? maxN : 0);
  const backing = simd ? simd.ensureBytes(scratchFloats * 4) : new Float32Array(maxN * dimension);
  const eligible: VectorBridgeNode[] = [];
  for (const node of sorted) {
    if (normalizeUnit(node.values, dimension, backing, eligible.length * dimension)) eligible.push(node);
  }
  const n = eligible.length;
  if (n < 2) return [];

  const idToIndex = new Map<string, number>();
  const catIds = new Map<CategoryCode, number>();
  const regIds = new Map<Region, number>([['global', 0]]);
  const catCode = new Int16Array(n);
  const regCode = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const item = eligible[i]!;
    idToIndex.set(item.id, i);
    let c = catIds.get(item.category);
    if (c === undefined) { c = catIds.size + 1; catIds.set(item.category, c); }
    catCode[i] = c;
    let r = regIds.get(item.region);
    if (r === undefined) { r = regIds.size; regIds.set(item.region, r); }
    regCode[i] = r;
  }

  const explicitPairs = new Set<number>();
  for (const link of explicitLinks) {
    const [src, dst] = 'src' in link ? [link.src, link.dst] : link;
    const u = idToIndex.get(src);
    const v = idToIndex.get(dst);
    if (u !== undefined && v !== undefined && u !== v) {
      explicitPairs.add(u < v ? u * n + v : v * n + u);
    }
  }

  const outbound: Candidate[][] = Array.from({ length: n }, () => []);
  const rowBytes = dimension * 4;
  const outFloatsIdx = n * dimension;
  const outByteOff = outFloatsIdx * 4;

  for (let i = 0; i < n - 1; i++) {
    const catI = catCode[i]!;
    const regI = regCode[i]!;
    const outI = outbound[i]!;
    const count = n - 1 - i;
    if (simd) {
      simd.scoreRow(i * rowBytes, (i + 1) * rowBytes, count, rowBytes, outByteOff);
    }
    for (let j = i + 1; j < n; j++) {
      if (catI === catCode[j]!) continue;
      const regJ = regCode[j]!;
      const threshold = regI === 0 || regJ === 0 || regI === regJ ? sameRegionMinCosine : crossRegionMinCosine;
      const raw = simd ? backing[outFloatsIdx + (j - i - 1)]! : dotJs(backing, i * dimension, j * dimension, dimension);
      if (raw < threshold) continue;
      const outJ = outbound[j]!;
      const fullI = outI.length === topK && raw < outI[topK - 1]!.score;
      const fullJ = outJ.length === topK && raw < outJ[topK - 1]!.score;
      if (fullI && fullJ) continue;
      if (explicitPairs.has(i * n + j)) continue;
      const score = Math.min(1, raw);
      if (!fullI) insertTopK(outI, { dst: j, score }, topK);
      if (!fullJ) insertTopK(outJ, { dst: i, score }, topK);
    }
  }

  const inbound = new Map<number, Array<{ src: number; score: number }>>();
  for (let src = 0; src < n; src++) {
    for (const { dst, score } of outbound[src]!) {
      let bucket = inbound.get(dst);
      if (!bucket) inbound.set(dst, bucket = []);
      bucket.push({ src, score });
    }
  }

  const result: VectorBridgeRow[] = [];
  for (const [dst, incoming] of inbound) {
    incoming.sort((a, b) => b.score - a.score || a.src - b.src);
    const limit = Math.min(maxInbound, incoming.length);
    const dstId = eligible[dst]!.id;
    for (let k = 0; k < limit; k++) {
      const { src, score } = incoming[k]!;
      result.push({ src: eligible[src]!.id, dst: dstId, score });
    }
  }
  result.sort((a, b) => compareText(a.src, b.src) || compareText(a.dst, b.dst));
  return result;
}
