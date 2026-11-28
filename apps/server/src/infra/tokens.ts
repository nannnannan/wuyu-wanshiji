const han = /\p{Script=Han}/u;
const latin = /[\p{Script=Latin}0-9]/u;
const whitespace = /\s/u;

export interface TextCounts {
  han: number;
  latin: number;
  whitespace: number;
  other: number;
}

export function countText(text: string): TextCounts {
  const counts = { han: 0, latin: 0, whitespace: 0, other: 0 };
  for (const char of text) {
    if (han.test(char)) counts.han++;
    else if (latin.test(char)) counts.latin++;
    else if (whitespace.test(char)) counts.whitespace++;
    else counts.other++;
  }
  return counts;
}

function estimateRaw(text: string): number {
  const counts = countText(text);
  return counts.han + (counts.latin + counts.whitespace) / 4 + counts.other;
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
