import { createHash } from 'node:crypto';

export type RngState = readonly [number, number, number, number];
const u32 = 0x1_0000_0000;

export function seedRngState(seed: string): RngState {
  const hash = createHash('sha256').update(seed, 'utf8').digest();
  const words: RngState = [hash.readUInt32LE(0), hash.readUInt32LE(4), hash.readUInt32LE(8), hash.readUInt32LE(12)];
  return words.every((word) => word === 0) ? [1, 0, 0, 0] : words;
}

function rotateLeft(word: number, bits: number): number {
  return ((word << bits) | (word >>> (32 - bits))) >>> 0;
}

export interface SeededRng {
  nextUint32(): number;
  next(): number;
  snapshot(): RngState;
}

export function createRng(seed: string | RngState): SeededRng {
  const initial = typeof seed === 'string' ? seedRngState(seed) : seed;
  if (initial.length !== 4 || [...initial].some((word) => !Number.isInteger(word) || word < 0 || word >= u32)
    || initial.every((word) => word === 0)) {
    throw new Error('xoshiro128** requires four unsigned words and a nonzero state');
  }
  let [a, b, c, d] = initial;

  function nextUint32(): number {
    const result = Math.imul(rotateLeft(Math.imul(b, 5), 7), 9) >>> 0;
    const t = b << 9;
    c ^= a;
    d ^= b;
    b ^= c;
    a ^= d;
    c ^= t;
    d = rotateLeft(d, 11);
    a >>>= 0;
    b >>>= 0;
    c >>>= 0;
    return result;
  }
  return { nextUint32, next: () => nextUint32() / u32, snapshot: () => [a, b, c, d] };
}
