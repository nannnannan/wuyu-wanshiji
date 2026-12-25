const han = /\p{Script=Han}/u;
const latin = /[\p{Script=Latin}0-9]/u;
const whitespace = /\s/u;

export interface TextCounts {
  han: number;
  latin: number;
  whitespace: number;
  other: number;
}

const largeCountCache: [string, TextCounts][] = [];

export function countText(text: string): TextCounts {
  if (text.length >= 4096) {
    for (let i = 0; i < largeCountCache.length; i++) {
      if (largeCountCache[i]![0] === text) return { ...largeCountCache[i]![1] };
    }
  }
  let h = 0, l = 0, w = 0, o = 0;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0x4E00 && c <= 0x9FFF) { h++; continue; }
    if (c < 128) {
      if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57)) l++;
      else if (c === 32 || (c >= 9 && c <= 13)) w++;
      else o++;
      continue;
    }
    if (c >= 0x3400 && c <= 0x4DBF) { h++; continue; }
    let ch: string;
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < len) {
      const c2 = text.charCodeAt(i + 1);
      if (c2 >= 0xDC00 && c2 <= 0xDFFF) { ch = text.slice(i, i + 2); i++; }
      else ch = text[i]!;
    } else ch = text[i]!;
    if (han.test(ch)) h++;
    else if (latin.test(ch)) l++;
    else if (whitespace.test(ch)) w++;
    else o++;
  }
  const res = { han: h, latin: l, whitespace: w, other: o };
  if (len >= 4096) {
    if (largeCountCache.length >= 8) largeCountCache.shift();
    largeCountCache.push([text, res]);
  }
  return { ...res };
}

function estimateRaw(text: string): number {
  const counts = countText(text);
  return counts.han + (counts.latin + counts.whitespace) / 4 + counts.other;
}

const largeCodePointCache: [string, number][] = [];

export function countCodePoints(text: string): number {
  if (text.length >= 4096) {
    for (let i = 0; i < largeCodePointCache.length; i++) {
      if (largeCodePointCache[i]![0] === text) return largeCodePointCache[i]![1];
    }
  }
  let count: number;
  if (!/[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(text)) count = text.length;
  else {
    count = 0;
    for (const _char of text) count++;
  }
  if (text.length >= 4096) {
    if (largeCodePointCache.length >= 8) largeCodePointCache.shift();
    largeCodePointCache.push([text, count]);
  }
  return count;
}

export function estimateTokens(text: string, factor = 1): number {
  if (!Number.isFinite(factor) || factor <= 0) throw new Error('Invalid token calibration factor');
  return Math.ceil(estimateRaw(text) * factor);
}

export function createTokenEstimator(alpha = 0.2) {
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha > 1) throw new Error('Invalid calibration weight');
  const factors = new Map<string, number>();
  const factorFor = (model: string) => factors.get(model) ?? 1;
  return {
    factorFor,
    hasObservation: (model: string) => factors.has(model),
    estimate: (model: string, text: string) => estimateTokens(text, factorFor(model)),
    observe(model: string, text: string, inputTokens: number): number {
      if (!Number.isSafeInteger(inputTokens) || inputTokens < 0) throw new Error('Invalid observed token count');
      const raw = estimateRaw(text);
      const previous = factorFor(model);
      if (raw === 0 || inputTokens === 0) return previous;
      const next = previous + alpha * (inputTokens / raw - previous);
      factors.set(model, next);
      return next;
    },
  };
}
