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
type SimdTile3x3Scorer = (
  a0ByteOff: number, bStartByteOff: number, count3: number, dimBytes: number,
  out0ByteOff: number, out1ByteOff: number, out2ByteOff: number,
) => void;
type SimdEngine = { ensureBytes(bytes: number): Float32Array; scoreRow: SimdRowScorer; scoreTile3x3: SimdTile3x3Scorer };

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
let simdInUse = false;

function copyVectorRow(dst: Float32Array, rowIdx: number, src: Float32Array, dim: number): void {
  const base = rowIdx * dim;
  if (src.length === dim) {
    dst.set(src, base);
  } else if (src.length < dim) {
    dst.set(src, base);
    dst.fill(0, base + src.length, base + dim);
  } else {
    dst.set(src.subarray(0, dim), base);
  }
}

/**
 * Zero-dependency inline WebAssembly SIMD f32x4 kernels:
 * 1) `scoreRow`: 1x1 row dot product against `count` contiguous rows, unrolled 4x (16 floats/iter) for tail rows.
 * 2) `scoreTile3x3`: 3x3 register-blocked tile kernel (9 v128 accumulators + 3 A + 1 B = 13 XMM regs, zero spills),
 *    cutting DRAM bandwidth by 3x across the bulk of the upper triangle.
 */
function getSimdEngine(): SimdEngine | null {
  if (cachedSimd !== undefined) return cachedSimd;
  try {
    const vZero = [0xfd, 0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const fmaLane = (accLocal: number, byteOffset: number) => [
      0x20, accLocal,
      0x20, 0, 0x20, 6, 0x6a, 0xfd, 0x00, 0x02, ...lebU(byteOffset), // v128.load ($aByte + $k + offset)
      0x20, 1, 0x20, 6, 0x6a, 0xfd, 0x00, 0x02, ...lebU(byteOffset), // v128.load ($bCur + $k + offset)
      0xfd, ...lebU(0xe6), // f32x4.mul
      0xfd, ...lebU(0xe4), // f32x4.add
      0x21, accLocal,
    ];
    // Func 0: scoreRow($aByte=0, $bCur=1, $count=2, $dimBytes=3, $outCur=4)
    // Locals: $c=5, $k=6 (i32); $s0..$s3=7..10 (v128)
    const bodyRow = [
      2, 2, 0x7f, 4, 0x7b,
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
            0x20, 6, 0x41, 0xc0, 0x00, 0x6a, 0x22, 6, // $k += 64
            0x20, 3, 0x49, 0x0d, 0, // br_if ($k < $dimBytes) $inner
          0x0b,
          0x20, 7, 0x20, 8, 0xfd, ...lebU(0xe4),
          0x20, 9, 0x20, 10, 0xfd, ...lebU(0xe4),
          0xfd, ...lebU(0xe4), 0x21, 7,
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

    // Func 1: scoreTile3x3($a0=0, $b0=1, $count3=2, $dimBytes=3, $out0=4, $out1=5, $out2=6)
    // Locals: 6 x i32 ($a1=7, $a2=8, $b1=9, $b2=10, $c=11, $k=12),
    //         13 x v128 ($c00..$c22=13..21, $va0=22, $va1=23, $va2=24, $vb=25)
    const accIdx = (r: number, t: number) => 13 + r * 3 + t;
    const fmaCol = (bLocal: number, t: number) => [
      0x20, bLocal, 0x20, 12, 0x6a, 0xfd, 0x00, 0x02, 0x00, 0x21, 25, // $vb = v128.load($b + $k)
      // r = 0, 1, 2
      ...[0, 1, 2].flatMap((r) => [
        0x20, accIdx(r, t),
        0x20, 22 + r,
        0x20, 25,
        0xfd, ...lebU(0xe6), // f32x4.mul
        0xfd, ...lebU(0xe4), // f32x4.add
        0x21, accIdx(r, t),
      ]),
    ];
    const storeAcc = (r: number, t: number) => {
      const acc = accIdx(r, t);
      return [
        0x20, 4 + r, // $out_r
        0x20, acc, 0xfd, 0x1f, 0,
        0x20, acc, 0xfd, 0x1f, 1, 0x92,
        0x20, acc, 0xfd, 0x1f, 2, 0x92,
        0x20, acc, 0xfd, 0x1f, 3, 0x92,
        0x38, 0x02, ...lebU(t * 4), // f32.store offset=(t*4)
      ];
    };
    const bodyTile3x3 = [
      2, 6, 0x7f, 13, 0x7b,
      0x02, 0x40, // block $done
        0x20, 2, 0x45, 0x0d, 0, // if ($count3 == 0) br $done
        0x20, 0, 0x20, 3, 0x6a, 0x22, 7, // $a1 = $a0 + $dimBytes
        0x20, 3, 0x6a, 0x21, 8, // $a2 = $a1 + $dimBytes
        0x41, 0, 0x21, 11, // $c = 0
        0x03, 0x40, // loop $tiles
          0x20, 1, 0x20, 3, 0x6a, 0x22, 9, // $b1 = $b0 + $dimBytes
          0x20, 3, 0x6a, 0x21, 10, // $b2 = $b1 + $dimBytes
          ...[0, 1, 2, 3, 4, 5, 6, 7, 8].flatMap((idx) => [...vZero, 0x21, 13 + idx]),
          0x41, 0, 0x21, 12, // $k = 0
          0x03, 0x40, // loop $inner (16 bytes = 4 floats per step, 9 FMAs/iter)
            0x20, 0, 0x20, 12, 0x6a, 0xfd, 0x00, 0x02, 0x00, 0x21, 22, // $va0
            0x20, 7, 0x20, 12, 0x6a, 0xfd, 0x00, 0x02, 0x00, 0x21, 23, // $va1
            0x20, 8, 0x20, 12, 0x6a, 0xfd, 0x00, 0x02, 0x00, 0x21, 24, // $va2
            ...fmaCol(1, 0),
            ...fmaCol(9, 1),
            ...fmaCol(10, 2),
            0x20, 12, 0x41, 16, 0x6a, 0x22, 12, // $k += 16
            0x20, 3, 0x49, 0x0d, 0, // br_if ($k < $dimBytes) $inner
          0x0b,
          ...[0, 1, 2].flatMap((r) => [0, 1, 2].flatMap((t) => storeAcc(r, t))),
          0x20, 10, 0x20, 3, 0x6a, 0x21, 1, // $b0 = $b2 + $dimBytes
          0x20, 4, 0x41, 12, 0x6a, 0x21, 4, // $out0 += 12
          0x20, 5, 0x41, 12, 0x6a, 0x21, 5, // $out1 += 12
          0x20, 6, 0x41, 12, 0x6a, 0x21, 6, // $out2 += 12
          0x20, 11, 0x41, 1, 0x6a, 0x22, 11, // $c += 1
          0x20, 2, 0x49, 0x0d, 0, // br_if ($c < $count3) $tiles
        0x0b,
      0x0b,
      0x0b,
    ];

    const encName = (s: string) => [s.length, ...Array.from(s, (ch) => ch.charCodeAt(0))];
    const moduleBytes = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      ...wasmSection(1, [
        2,
        0x60, 5, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0,
        0x60, 7, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0,
      ]),
      ...wasmSection(2, [1, 1, 0x6d, 1, 0x6d, 0x02, 0x00, 1]),
      ...wasmSection(3, [2, 0, 1]),
      ...wasmSection(7, [
        2,
        ...encName('scoreRow'), 0x00, 0,
        ...encName('scoreTile3x3'), 0x00, 1,
      ]),
      ...wasmSection(10, [
        2,
        ...lebU(bodyRow.length), ...bodyRow,
        ...lebU(bodyTile3x3.length), ...bodyTile3x3,
      ]),
    ]);
    const memory = new WebAssembly.Memory({ initial: 1 });
    const instance = new WebAssembly.Instance(new WebAssembly.Module(moduleBytes), { m: { m: memory } });
    const scoreRow = instance.exports.scoreRow as SimdRowScorer;
    const scoreTile3x3 = instance.exports.scoreTile3x3 as SimdTile3x3Scorer;
    cachedSimd = {
      ensureBytes(required: number): Float32Array {
        const current = memory.buffer.byteLength;
        if (required > current) memory.grow(Math.ceil((required - current) / 65_536));
        return new Float32Array(memory.buffer);
      },
      scoreRow,
      scoreTile3x3,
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

  const simd = !simdInUse && dimension % 16 === 0 ? getSimdEngine() : null;
  if (simd) simdInUse = true;
  try {
  const maxN = sorted.length;
  const scratchFloats = maxN * dimension + (simd ? 3 * maxN : 0);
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

  // Exact leading same-category skip table: firstDiffCat[i] is the smallest j > i with catCode[j] !== catCode[i] (or n).
  const firstDiffCat = new Int32Array(n);
  firstDiffCat[n - 1] = n;
  for (let i = n - 2; i >= 0; i--) {
    firstDiffCat[i] = catCode[i] === catCode[i + 1] ? firstDiffCat[i + 1]! : i + 1;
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
  const out0Floats = n * dimension;
  const out1Floats = out0Floats + n;
  const out2Floats = out1Floats + n;
  const out0ByteOff = out0Floats * 4;
  const out1ByteOff = out1Floats * 4;
  const out2ByteOff = out2Floats * 4;

  const considerPair = (i: number, j: number, raw: number): void => {
    const regI = regCode[i]!;
    const regJ = regCode[j]!;
    const threshold = regI === 0 || regJ === 0 || regI === regJ ? sameRegionMinCosine : crossRegionMinCosine;
    if (raw < threshold) return;
    const outI = outbound[i]!;
    const outJ = outbound[j]!;
    const fullI = outI.length === topK && raw < outI[topK - 1]!.score;
    const fullJ = outJ.length === topK && raw < outJ[topK - 1]!.score;
    if (fullI && fullJ) return;
    if (explicitPairs.has(i * n + j)) return;
    const score = Math.min(1, raw);
    if (!fullI) insertTopK(outI, { dst: j, score }, topK);
    if (!fullJ) insertTopK(outJ, { dst: i, score }, topK);
  };

  if (simd) {
    let i = 0;
    for (; i + 2 < n - 1; i += 3) {
      const cat0 = catCode[i]!;
      const cat1 = catCode[i + 1]!;
      const cat2 = catCode[i + 2]!;
      // Intra-triple upper-triangle pairs (at most 3 dot products).
      if (cat0 !== cat1) considerPair(i, i + 1, dotJs(backing, i * dimension, (i + 1) * dimension, dimension));
      if (cat0 !== cat2) considerPair(i, i + 2, dotJs(backing, i * dimension, (i + 2) * dimension, dimension));
      if (cat1 !== cat2) considerPair(i + 1, i + 2, dotJs(backing, (i + 1) * dimension, (i + 2) * dimension, dimension));

      const jStart = Math.max(i + 3, Math.min(firstDiffCat[i]!, firstDiffCat[i + 1]!, firstDiffCat[i + 2]!));
      if (jStart >= n) continue;

      const totalCols = n - jStart;
      const count3 = Math.floor(totalCols / 3);
      const tiledCols = count3 * 3;
      if (count3 > 0) {
        simd.scoreTile3x3(i * rowBytes, jStart * rowBytes, count3, rowBytes, out0ByteOff, out1ByteOff, out2ByteOff);
      }
      const tailCols = totalCols - tiledCols;
      if (tailCols > 0) {
        const tailB = (jStart + tiledCols) * rowBytes;
        const tailOff = tiledCols * 4;
        simd.scoreRow(i * rowBytes, tailB, tailCols, rowBytes, out0ByteOff + tailOff);
        simd.scoreRow((i + 1) * rowBytes, tailB, tailCols, rowBytes, out1ByteOff + tailOff);
        simd.scoreRow((i + 2) * rowBytes, tailB, tailCols, rowBytes, out2ByteOff + tailOff);
      }

      const reg0 = regCode[i]!, reg1 = regCode[i + 1]!, reg2 = regCode[i + 2]!;
      const out0 = outbound[i]!, out1 = outbound[i + 1]!, out2 = outbound[i + 2]!;
      const minThreshold = Math.min(sameRegionMinCosine, crossRegionMinCosine);
      for (let off = 0; off < totalCols; off++) {
        const j = jStart + off;
        const catJ = catCode[j]!;
        const regJ = regCode[j]!;
        if (cat0 !== catJ) {
          const raw = backing[out0Floats + off]!;
          if (raw >= minThreshold) {
            const th = reg0 === 0 || regJ === 0 || reg0 === regJ ? sameRegionMinCosine : crossRegionMinCosine;
            if (raw >= th) {
              const outJ = outbound[j]!;
              const fullI = out0.length === topK && raw < out0[topK - 1]!.score;
              const fullJ = outJ.length === topK && raw < outJ[topK - 1]!.score;
              if ((!fullI || !fullJ) && !explicitPairs.has(i * n + j)) {
                const score = Math.min(1, raw);
                if (!fullI) insertTopK(out0, { dst: j, score }, topK);
                if (!fullJ) insertTopK(outJ, { dst: i, score }, topK);
              }
            }
          }
        }
        if (cat1 !== catJ) {
          const raw = backing[out1Floats + off]!;
          if (raw >= minThreshold) {
            const th = reg1 === 0 || regJ === 0 || reg1 === regJ ? sameRegionMinCosine : crossRegionMinCosine;
            if (raw >= th) {
              const outJ = outbound[j]!;
              const fullI = out1.length === topK && raw < out1[topK - 1]!.score;
              const fullJ = outJ.length === topK && raw < outJ[topK - 1]!.score;
              if ((!fullI || !fullJ) && !explicitPairs.has((i + 1) * n + j)) {
                const score = Math.min(1, raw);
                if (!fullI) insertTopK(out1, { dst: j, score }, topK);
                if (!fullJ) insertTopK(outJ, { dst: i + 1, score }, topK);
              }
            }
          }
        }
        if (cat2 !== catJ) {
          const raw = backing[out2Floats + off]!;
          if (raw >= minThreshold) {
            const th = reg2 === 0 || regJ === 0 || reg2 === regJ ? sameRegionMinCosine : crossRegionMinCosine;
            if (raw >= th) {
              const outJ = outbound[j]!;
              const fullI = out2.length === topK && raw < out2[topK - 1]!.score;
              const fullJ = outJ.length === topK && raw < outJ[topK - 1]!.score;
              if ((!fullI || !fullJ) && !explicitPairs.has((i + 2) * n + j)) {
                const score = Math.min(1, raw);
                if (!fullI) insertTopK(out2, { dst: j, score }, topK);
                if (!fullJ) insertTopK(outJ, { dst: i + 2, score }, topK);
              }
            }
          }
        }
      }
    }
    // Tail rows (at most 2 rows)
    for (; i < n - 1; i++) {
      const catI = catCode[i]!;
      const jStart = firstDiffCat[i]!;
      if (jStart >= n) continue;
      const count = n - jStart;
      simd.scoreRow(i * rowBytes, jStart * rowBytes, count, rowBytes, out0ByteOff);
      for (let off = 0; off < count; off++) {
        const j = jStart + off;
        if (catI === catCode[j]!) continue;
        considerPair(i, j, backing[out0Floats + off]!);
      }
    }
  } else {
    for (let i = 0; i < n - 1; i++) {
      const catI = catCode[i]!;
      const jStart = firstDiffCat[i]!;
      for (let j = jStart; j < n; j++) {
        if (catI === catCode[j]!) continue;
        considerPair(i, j, dotJs(backing, i * dimension, j * dimension, dimension));
      }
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
  } finally {
    if (simd) simdInUse = false;
  }
}

/**
 * Computes all upper-triangle dot products `(i < j)` over `vectors` in strict row-major order
 * (`i = 0..n-2`, `j = i+1..n-1`), using the 3x3 Wasm SIMD tile kernel when `dim` is a positive multiple of 16
 * and falling back to 8-way unrolled JS otherwise. Re-entrant calls automatically fall back to an isolated
 * JS buffer so nested callbacks never corrupt the outer Wasm scratch memory, and short vectors are zero-padded.
 */
export function scoreUpperTrianglePairs(
  vectors: readonly Float32Array[],
  dim: number,
  onPair: (i: number, j: number, dot: number) => void,
): void {
  const n = vectors.length;
  if (n < 2 || dim <= 0) return;

  const simd = !simdInUse && dim >= 16 && dim % 16 === 0 ? getSimdEngine() : null;
  if (simd) {
    simdInUse = true;
    try {
      const matFloats = n * dim;
      const out0Floats = matFloats;
      const out1Floats = matFloats + n;
      const out2Floats = matFloats + 2 * n;
      const backing = simd.ensureBytes((matFloats + 3 * n) * 4);
      for (let i = 0; i < n; i++) copyVectorRow(backing, i, vectors[i]!, dim);

      const rowBytes = dim * 4;
      const out0ByteOff = out0Floats * 4;
      const out1ByteOff = out1Floats * 4;
      const out2ByteOff = out2Floats * 4;

      let i = 0;
      for (; i + 2 < n; i += 3) {
        const d01 = dotJs(backing, i * dim, (i + 1) * dim, dim);
        const d02 = dotJs(backing, i * dim, (i + 2) * dim, dim);
        const d12 = dotJs(backing, (i + 1) * dim, (i + 2) * dim, dim);

        const jStart = i + 3;
        const totalCols = n - jStart;
        if (totalCols > 0) {
          const count3 = Math.floor(totalCols / 3);
          const tiledCols = count3 * 3;
          if (count3 > 0) {
            simd.scoreTile3x3(i * rowBytes, jStart * rowBytes, count3, rowBytes, out0ByteOff, out1ByteOff, out2ByteOff);
          }
          const tailCols = totalCols - tiledCols;
          if (tailCols > 0) {
            const tailB = (jStart + tiledCols) * rowBytes;
            const tailOff = tiledCols * 4;
            simd.scoreRow(i * rowBytes, tailB, tailCols, rowBytes, out0ByteOff + tailOff);
            simd.scoreRow((i + 1) * rowBytes, tailB, tailCols, rowBytes, out1ByteOff + tailOff);
            simd.scoreRow((i + 2) * rowBytes, tailB, tailCols, rowBytes, out2ByteOff + tailOff);
          }
        }

        onPair(i, i + 1, d01);
        onPair(i, i + 2, d02);
        for (let off = 0; off < totalCols; off++) onPair(i, jStart + off, backing[out0Floats + off]!);

        onPair(i + 1, i + 2, d12);
        for (let off = 0; off < totalCols; off++) onPair(i + 1, jStart + off, backing[out1Floats + off]!);

        for (let off = 0; off < totalCols; off++) onPair(i + 2, jStart + off, backing[out2Floats + off]!);
      }

      for (; i < n - 1; i++) {
        const jStart = i + 1;
        const count = n - jStart;
        simd.scoreRow(i * rowBytes, jStart * rowBytes, count, rowBytes, out0ByteOff);
        for (let off = 0; off < count; off++) onPair(i, jStart + off, backing[out0Floats + off]!);
      }
    } finally {
      simdInUse = false;
    }
    return;
  }

  const backing = new Float32Array(n * dim);
  for (let i = 0; i < n; i++) copyVectorRow(backing, i, vectors[i]!, dim);
  for (let i = 0; i < n - 1; i++) {
    for (let j = i + 1; j < n; j++) {
      onPair(i, j, dotJs(backing, i * dim, j * dim, dim));
    }
  }
}

