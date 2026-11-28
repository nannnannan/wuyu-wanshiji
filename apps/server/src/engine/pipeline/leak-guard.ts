import type { LeakTerm } from './undercurrent.ts';

export interface LeakGuard {
  hits(text: string): string[];
  strip(text: string): string;
  stream(): { push(delta: string): void; refs(): string[] };
}

const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' });

/** Literal locked vocabulary only. Neither case/normalization nor semantic or fuzzy matching is used. */
export function createLeakGuard(entries: readonly LeakTerm[]): LeakGuard {
  const words = new Map<string, Set<string>>();
  for (const { loreId, term } of entries) {
    if (!term.trim()) continue;
    const ids = words.get(term) ?? new Set();
    ids.add(loreId);
    words.set(term, ids);
  }
  const literals = [...words.keys()];
  const span = literals.reduce((max, word) => Math.max(max, word.length - 1), 0);
  const include = (text: string, into: Set<string>) => {
    for (const [word, ids] of words) if (text.includes(word)) for (const id of ids) into.add(id);
  };
  return {
    hits(text) {
      const result = new Set<string>();
      include(text, result);
      return [...result].sort();
    },
    strip(text) {
      const spans: { start: number; end: number }[] = [];
      for (const word of literals) {
        for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) spans.push({ start: at, end: at + word.length });
      }
      if (!spans.length) return text;
      spans.sort((a, b) => a.start - b.start || a.end - b.end);
      let last = 0, i = 0, end = 0;
      const safe: string[] = [];
      for (const { segment, index } of sentences.segment(text)) {
        const after = index + segment.length;
        while (i < spans.length && spans[i]!.start < after) end = Math.max(end, spans[i++]!.end);
        if (end > index) { safe.push(text.slice(last, index)); last = after; }
      }
      return safe.join('') + text.slice(last);
    },
    stream() {
      const found = new Set<string>();
      let overlap = '';
      return { push(delta) {
        const text = overlap + delta;
        include(text, found);
        overlap = span ? text.slice(-span) : '';
      }, refs: () => [...found].sort() };
    },
  };
}
