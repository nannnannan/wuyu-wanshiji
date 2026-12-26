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

function measureInvNorm(vector: ArrayLike<number>, dim: number): number {
  if (vector.length !== dim) return -1;
  let norm = 0;
  for (let i = 0; i < dim; i++) {
    const v = vector[i]!;
    if (!Number.isFinite(v)) return -1;
    norm += v * v;
  }
  if (!(norm > 0) || !Number.isFinite(norm)) return -1;
  // Vectors stored in lore_embeddings are already normalized; avoid re-scaling drift when |norm - 1| <= 1e-5.
  if (Math.abs(norm - 1) <= 1e-5 && vector instanceof Float32Array) return 0;
  return 1 / Math.sqrt(norm);
}

function writeNormalizedRow(vector: ArrayLike<number>, dim: number, inv: number, target: Float32Array, offset: number): void {
  if (inv === 0) {
    target.set(vector as Float32Array, offset);
    return;
  }
  for (let i = 0; i < dim; i++) target[offset + i] = vector[i]! * inv;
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

type SimdScorer = (aByteOff: number, bStartByteOff: number, bCount: number, dimBytes: number, outByteOff: number) => void;
type SimdEngine = {
  ensureBytes(bytes: number): Float32Array;
  scoreBlock3: SimdScorer;
  scoreRow: SimdScorer;
};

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

function lebS(n: number): number[] {
  const out: number[] = [];
  let v = n;
  let more = true;
  while (more) {
    let b = v & 0x7f;
    v >>= 7;
    if ((v === 0 && (b & 0x40) === 0) || (v === -1 && (b & 0x40) !== 0)) more = false;
    else b |= 0x80;
    out.push(b);
  }
  return out;
}

function wasmSection(id: number, payload: readonly number[]): number[] {
  return [id, ...lebU(payload.length), ...payload];
}

function wasmName(name: string): number[] {
  return [name.length, ...[...name].map((ch) => ch.charCodeAt(0))];
}

let cachedSimd: SimdEngine | null | undefined;

/**
 * Zero-dependency inline WebAssembly SIMD f32x4 multi-row cache-blocked kernel:
 * - `scoreBlock3` scores 3 contiguous rows of A against `bCount` contiguous rows of B (3x3 register tile, 13 XMM regs,
 *   zero register spills, inline 3x1 column tail) in one Wasm call.
 * - `scoreRow` scores 1 row of A against `bCount` contiguous rows of B using the identical sequential 1-v128
 *   f32x4 accumulation order so 3x3 tiles, 3x1 column tails, and 1xN row tails are bit-for-bit IEEE-754 identical.
 */
function getSimdEngine(): SimdEngine | null {
  if (cachedSimd !== undefined) return cachedSimd;
  try {
    const vZero = [0xfd, 0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const loadV = (ptrLocal: number, kLocal: number, byteOffset: number) => [
      0x20, ptrLocal, 0x20, kLocal, 0x6a, 0xfd, 0x00, 0x02, ...lebU(byteOffset),
    ];
    const mulAdd = (accLocal: number, vaLocal: number, vbLocal: number) => [
      0x20, accLocal, 0x20, vaLocal, 0x20, vbLocal,
      0xfd, ...lebU(0xe6), // f32x4.mul
      0xfd, ...lebU(0xe4), // f32x4.add
      0x21, accLocal,
    ];
    const hsumStore = (ptrLocal: number, byteOffset: number, accLocal: number) => [
      0x20, ptrLocal,
      0x20, accLocal, 0xfd, 0x1f, 0,
      0x20, accLocal, 0xfd, 0x1f, 1, 0x92,
      0x20, accLocal, 0xfd, 0x1f, 2, 0x92,
      0x20, accLocal, 0xfd, 0x1f, 3, 0x92,
      0x38, 0x02, ...lebU(byteOffset),
    ];

    // scoreBlock3 params: 0:$a0, 1:$bCur, 2:$bCount, 3:$dimBytes, 4:$out0
    // i32 locals: 5:$c, 6:$k, 7:$a1, 8:$a2, 9:$b1, 10:$b2, 11:$stride, 12:$out1, 13:$out2
    // v128 locals: 14..22 ($s00..$s22), 23..25 ($vb0..$vb2), 26 ($va)
    const step3x3 = (off: number) => [
      ...loadV(1, 6, off), 0x21, 23,
      ...loadV(9, 6, off), 0x21, 24,
      ...loadV(10, 6, off), 0x21, 25,
      ...loadV(0, 6, off), 0x21, 26, ...mulAdd(14, 26, 23), ...mulAdd(15, 26, 24), ...mulAdd(16, 26, 25),
      ...loadV(7, 6, off), 0x21, 26, ...mulAdd(17, 26, 23), ...mulAdd(18, 26, 24), ...mulAdd(19, 26, 25),
      ...loadV(8, 6, off), 0x21, 26, ...mulAdd(20, 26, 23), ...mulAdd(21, 26, 24), ...mulAdd(22, 26, 25),
    ];
    const step3x1 = (off: number) => [
      ...loadV(1, 6, off), 0x21, 23,
      ...loadV(0, 6, off), 0x21, 26, ...mulAdd(14, 26, 23),
      ...loadV(7, 6, off), 0x21, 26, ...mulAdd(17, 26, 23),
      ...loadV(8, 6, off), 0x21, 26, ...mulAdd(20, 26, 23),
    ];
    const bodyBlock3 = [
      2, 9, 0x7f, 13, 0x7b,
      0x02, 0x40, // block $done
        0x20, 2, 0x45, 0x0d, 0, // if ($bCount == 0) br $done
        0x20, 0, 0x20, 3, 0x6a, 0x22, 7, 0x20, 3, 0x6a, 0x21, 8, // $a1, $a2
        0x20, 2, 0x41, 2, 0x74, 0x22, 11, // $stride = $bCount * 4
        0x20, 4, 0x6a, 0x22, 12, 0x20, 11, 0x6a, 0x21, 13, // $out1, $out2
        0x41, 0, 0x21, 5, // $c = 0
        0x02, 0x40, // block $after3
          0x20, 5, 0x41, 2, 0x6a, 0x20, 2, 0x4f, 0x0d, 0, // if ($c + 2 >= $bCount) br $after3
          0x03, 0x40, // loop $triples
            0x20, 1, 0x20, 3, 0x6a, 0x22, 9, 0x20, 3, 0x6a, 0x21, 10, // $b1, $b2
            ...[0, 1, 2, 3, 4, 5, 6, 7, 8].flatMap((r) => [...vZero, 0x21, 14 + r]),
            0x41, 0, 0x21, 6,
            0x03, 0x40,
              ...step3x3(0), ...step3x3(16), ...step3x3(32), ...step3x3(48),
              0x20, 6, 0x41, ...lebS(64), 0x6a, 0x22, 6, 0x20, 3, 0x49, 0x0d, 0,
            0x0b,
            ...hsumStore(4, 0, 14), ...hsumStore(4, 4, 15), ...hsumStore(4, 8, 16),
            ...hsumStore(12, 0, 17), ...hsumStore(12, 4, 18), ...hsumStore(12, 8, 19),
            ...hsumStore(13, 0, 20), ...hsumStore(13, 4, 21), ...hsumStore(13, 8, 22),
            0x20, 10, 0x20, 3, 0x6a, 0x21, 1,
            0x20, 4, 0x41, 12, 0x6a, 0x21, 4,
            0x20, 12, 0x41, 12, 0x6a, 0x21, 12,
            0x20, 13, 0x41, 12, 0x6a, 0x21, 13,
            0x20, 5, 0x41, 3, 0x6a, 0x22, 5,
            0x41, 2, 0x6a, 0x20, 2, 0x49, 0x0d, 0,
          0x0b,
        0x0b,
        0x02, 0x40, // block $after1
          0x20, 5, 0x20, 2, 0x4f, 0x0d, 0, // if ($c >= $bCount) br $after1
          0x03, 0x40, // loop $singles
            ...vZero, 0x21, 14, ...vZero, 0x21, 17, ...vZero, 0x21, 20,
            0x41, 0, 0x21, 6,
            0x03, 0x40,
              ...step3x1(0), ...step3x1(16), ...step3x1(32), ...step3x1(48),
              0x20, 6, 0x41, ...lebS(64), 0x6a, 0x22, 6, 0x20, 3, 0x49, 0x0d, 0,
            0x0b,
            ...hsumStore(4, 0, 14), ...hsumStore(12, 0, 17), ...hsumStore(13, 0, 20),
            0x20, 1, 0x20, 3, 0x6a, 0x21, 1,
            0x20, 4, 0x41, 4, 0x6a, 0x21, 4,
            0x20, 12, 0x41, 4, 0x6a, 0x21, 12,
            0x20, 13, 0x41, 4, 0x6a, 0x21, 13,
            0x20, 5, 0x41, 1, 0x6a, 0x22, 5,
            0x20, 2, 0x49, 0x0d, 0,
          0x0b,
        0x0b,
      0x0b,
      0x0b,
    ];

    // scoreRow params: 0:$a0, 1:$bCur, 2:$bCount, 3:$dimBytes, 4:$out0
    // Locals: 5:$c (i32), 6:$k (i32), 7:$s0 (v128)
    const step1x1 = (off: number) => [
      0x20, 7,
      ...loadV(0, 6, off),
      ...loadV(1, 6, off),
      0xfd, ...lebU(0xe6),
      0xfd, ...lebU(0xe4),
      0x21, 7,
    ];
    const bodyRow = [
      2, 2, 0x7f, 1, 0x7b,
      0x02, 0x40,
        0x20, 2, 0x45, 0x0d, 0,
        0x41, 0, 0x21, 5,
        0x03, 0x40,
          ...vZero, 0x21, 7,
          0x41, 0, 0x21, 6,
          0x03, 0x40,
            ...step1x1(0), ...step1x1(16), ...step1x1(32), ...step1x1(48),
            0x20, 6, 0x41, ...lebS(64), 0x6a, 0x22, 6,
            0x20, 3, 0x49, 0x0d, 0,
          0x0b,
          ...hsumStore(4, 0, 7),
          0x20, 1, 0x20, 3, 0x6a, 0x21, 1,
          0x20, 4, 0x41, 4, 0x6a, 0x21, 4,
          0x20, 5, 0x41, 1, 0x6a, 0x22, 5,
          0x20, 2, 0x49, 0x0d, 0,
        0x0b,
      0x0b,
      0x0b,
    ];

    const moduleBytes = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      ...wasmSection(1, [1, 0x60, 5, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0]),
      ...wasmSection(2, [1, 1, 0x6d, 1, 0x6d, 0x02, 0x00, 1]),
      ...wasmSection(3, [2, 0, 0]),
      ...wasmSection(7, [2, ...wasmName('scoreBlock3'), 0x00, 0, ...wasmName('scoreRow'), 0x00, 1]),
      ...wasmSection(10, [2, ...lebU(bodyBlock3.length), ...bodyBlock3, ...lebU(bodyRow.length), ...bodyRow]),
    ]);
    const memory = new WebAssembly.Memory({ initial: 1 });
    const instance = new WebAssembly.Instance(new WebAssembly.Module(moduleBytes), { m: { m: memory } });
    const scoreBlock3 = instance.exports.scoreBlock3 as SimdScorer;
    const scoreRow = instance.exports.scoreRow as SimdScorer;
    cachedSimd = {
      ensureBytes(required: number): Float32Array {
        const current = memory.buffer.byteLength;
        if (required > current) memory.grow(Math.ceil((required - current) / 65_536));
        return new Float32Array(memory.buffer);
      },
      scoreBlock3,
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

const L2_PANEL_TARGET_BYTES = 576 * 1024;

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

  const eligible: VectorBridgeNode[] = [];
  const invNorms: number[] = [];
  const catBuckets = new Map<CategoryCode, number[]>();
  const idToOrig = new Map<string, number>();

  for (const node of sorted) {
    const inv = measureInvNorm(node.values, dimension);
    if (inv < 0) continue;
    const origIdx = eligible.length;
    eligible.push(node);
    invNorms.push(inv);
    idToOrig.set(node.id, origIdx);
    let bucket = catBuckets.get(node.category);
    if (!bucket) catBuckets.set(node.category, bucket = []);
    bucket.push(origIdx);
  }
  const n = eligible.length;
  if (n < 2 || catBuckets.size < 2) return [];

  const rowBytes = dimension * 4;
  const panelCols = Math.max(12, Math.floor(L2_PANEL_TARGET_BYTES / rowBytes / 3) * 3);
  const simd = dimension % 16 === 0 ? getSimdEngine() : null;
  const scratchFloats = n * dimension + (simd ? 3 * Math.min(n, panelCols) : 0);
  const backing = simd ? simd.ensureBytes(scratchFloats * 4) : new Float32Array(n * dimension);

  const regIds = new Map<Region, number>([['global', 0]]);
  const physToOrig = new Int32Array(n);
  const physReg = new Uint8Array(n);
  const groupCount = catBuckets.size;
  const groupStart = new Int32Array(groupCount);
  const groupEnd = new Int32Array(groupCount);

  let physCursor = 0;
  let gIdx = 0;
  for (const members of catBuckets.values()) {
    groupStart[gIdx] = physCursor;
    for (let m = 0; m < members.length; m++) {
      const origIdx = members[m]!;
      const item = eligible[origIdx]!;
      writeNormalizedRow(item.values, dimension, invNorms[origIdx]!, backing, physCursor * dimension);
      physToOrig[physCursor] = origIdx;
      let r = regIds.get(item.region);
      if (r === undefined) { r = regIds.size; regIds.set(item.region, r); }
      physReg[physCursor] = r;
      physCursor++;
    }
    groupEnd[gIdx] = physCursor;
    gIdx++;
  }

  const explicitPairs = new Set<number>();
  for (const link of explicitLinks) {
    const [src, dst] = 'src' in link ? [link.src, link.dst] : link;
    const u = idToOrig.get(src);
    const v = idToOrig.get(dst);
    if (u !== undefined && v !== undefined && u !== v) {
      explicitPairs.add(u < v ? u * n + v : v * n + u);
    }
  }
  const hasExplicit = explicitPairs.size > 0;
  const minThreshold = Math.min(sameRegionMinCosine, crossRegionMinCosine);

  // Indexed by canonical origIdx (0..n-1) so tie-breaking matches lexicographical ID rank.
  const outbound: Candidate[][] = Array.from({ length: n }, () => []);
  const outFloatsIdx = n * dimension;
  const outByteOff = outFloatsIdx * 4;

  const considerHit = (pA: number, pB: number, raw: number): void => {
    const regA = physReg[pA]!;
    const regB = physReg[pB]!;
    const threshold = regA === 0 || regB === 0 || regA === regB ? sameRegionMinCosine : crossRegionMinCosine;
    if (raw < threshold) return;
    const origA = physToOrig[pA]!;
    const origB = physToOrig[pB]!;
    const outA = outbound[origA]!;
    const outB = outbound[origB]!;
    const fullA = outA.length === topK && raw < outA[topK - 1]!.score;
    const fullB = outB.length === topK && raw < outB[topK - 1]!.score;
    if (fullA && fullB) return;
    if (hasExplicit) {
      const key = origA < origB ? origA * n + origB : origB * n + origA;
      if (explicitPairs.has(key)) return;
    }
    const score = Math.min(1, raw);
    if (!fullA) insertTopK(outA, { dst: origB, score }, topK);
    if (!fullB) insertTopK(outB, { dst: origA, score }, topK);
  };

  for (let gA = 0; gA < groupCount - 1; gA++) {
    const s1 = groupStart[gA]!, e1 = groupEnd[gA]!;
    for (let gB = gA + 1; gB < groupCount; gB++) {
      const s2 = groupStart[gB]!, e2 = groupEnd[gB]!;
      // Stream the larger category across L2-resident panels of the smaller category for maximum 3x3 reuse.
      const swap = (e1 - s1) < (e2 - s2);
      const aStart = swap ? s2 : s1;
      const aEnd = swap ? e2 : e1;
      const bStart = swap ? s1 : s2;
      const bEnd = swap ? e1 : e2;

      if (simd) {
        for (let j0 = bStart; j0 < bEnd; j0 += panelCols) {
          const bLen = Math.min(bEnd, j0 + panelCols) - j0;
          const bByte = j0 * rowBytes;
          let i = aStart;
          for (; i + 3 <= aEnd; i += 3) {
            simd.scoreBlock3(i * rowBytes, bByte, bLen, rowBytes, outByteOff);
            for (let r = 0; r < 3; r++) {
              const pA = i + r;
              const rowOut = outFloatsIdx + r * bLen;
              for (let c = 0; c < bLen; c++) {
                const raw = backing[rowOut + c]!;
                if (raw >= minThreshold) considerHit(pA, j0 + c, raw);
              }
            }
          }
          for (; i < aEnd; i++) {
            simd.scoreRow(i * rowBytes, bByte, bLen, rowBytes, outByteOff);
            for (let c = 0; c < bLen; c++) {
              const raw = backing[outFloatsIdx + c]!;
              if (raw >= minThreshold) considerHit(i, j0 + c, raw);
            }
          }
        }
      } else {
        for (let i = aStart; i < aEnd; i++) {
          const iOff = i * dimension;
          for (let j = bStart; j < bEnd; j++) {
            const raw = dotJs(backing, iOff, j * dimension, dimension);
            if (raw >= minThreshold) considerHit(i, j, raw);
          }
        }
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
}
