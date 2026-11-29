export type IndexedKey = { id: string; key: string; kind: 'primary' | 'alias' | 'regex' };
export type KeyMatch = IndexedKey & { offset: number; length: number };

export const normalizeKey = (text: string): string => text.normalize('NFC').toLowerCase();
export const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

interface State {
  next: Map<string, number>;
  fail: number;
  suffix: number;
  keys: IndexedKey[];
}

// Allow literal atoms, classes, anchors, non-capturing alternatives and one bounded repeat.
// No lookaround, backreferences, unlimited repeats, quantified groups or ambiguous repeat chains.
function compileApprovedPattern(pattern: string): RegExp {
  if (pattern.length > 128) throw new Error('Lore regex exceeds the whitelist size limit');
  const atom = /(?:\(\?:|[)|^$]|\[(?:\\[dwsDWS]|\\[\\\[\]\-]|[^\[\]\\])+\]|\\[dwsDWS\\.\[\]{}()*+?|^$-]|[^\\()[\]{}*+?|^$])(?:\?|\{[1-8](?:,[1-8])?\}|\{0,[1-8]\})?/uy;
  let position = 0;
  let repeats = 0;
  let nesting = 0;
  let hasRequired = false;
  const invalid = () => new Error('Lore regex is outside the approved syntax');
  while (position < pattern.length) {
    atom.lastIndex = position;
    const token = atom.exec(pattern)?.[0];
    if (!token) throw invalid();
    position += token.length;
    if (token === '(?:') {
      if (++nesting > 4) throw invalid();
      hasRequired = false;
    } else if (token === '|') {
      if (!hasRequired) throw invalid();
      hasRequired = false;
    } else if (token === ')') {
      if (--nesting < 0 || !hasRequired) throw invalid();
      hasRequired = true;
    } else if (token !== '^' && token !== '$') {
      const base = token.replace(/(?<!\\)(?:\?|\{\d(?:,\d)?\})$/u, '');
      if (token !== base && (++repeats > 1 || !base || '()|^$'.includes(base))) throw invalid();
      if (base === token || !/(?:\?|\{0,\d\})$/u.test(token) || /\\\?$/u.test(token)) hasRequired = true;
    }
  }
  if (nesting !== 0 || !hasRequired) throw invalid();
  try {
    return new RegExp(pattern, 'giu');
  } catch {
    throw invalid();
  }
}

export class KeywordAutomaton {
  readonly #states: State[] = [{ next: new Map(), fail: 0, suffix: 0, keys: [] }];
  readonly #regex: { key: IndexedKey; pattern: RegExp }[] = [];

  constructor(keys: readonly IndexedKey[], approvedRegex?: ReadonlySet<string>, minLiteralLength: 1 | 2 = 2) {
    for (const key of keys) {
      if (key.kind === 'regex') {
        if (this.#regex.length >= 50) throw new Error('Lore index supports at most 50 regex keys');
        if (approvedRegex && !approvedRegex.has(key.key)) throw new Error('Lore regex is not on the editorial whitelist');
        this.#regex.push({ key, pattern: compileApprovedPattern(key.key) });
        continue;
      }
      const literal = normalizeKey(key.key);
      if ([...literal].length < minLiteralLength) throw new Error('Indexed literal lore keys need at least two characters');
      let node = 0;
      for (let i = 0; i < literal.length; i++) {
        const char = literal[i]!;
        let next = this.#states[node]!.next.get(char);
        if (next === undefined) {
          next = this.#states.length;
          this.#states[node]!.next.set(char, next);
          this.#states.push({ next: new Map(), fail: 0, suffix: 0, keys: [] });
        }
        node = next;
      }
      this.#states[node]!.keys.push({ ...key, key: literal });
    }
    const queue = [...this.#states[0]!.next.values()];
    for (let i = 0; i < queue.length; i++) {
      const state = this.#states[queue[i]!]!;
      for (const [char, target] of state.next) {
        let fallback = state.fail;
        while (fallback && !this.#states[fallback]!.next.has(char)) fallback = this.#states[fallback]!.fail;
        const fail = this.#states[fallback]!.next.get(char) ?? 0;
        this.#states[target]!.fail = fail;
        this.#states[target]!.suffix = this.#states[fail]!.keys.length > 0 ? fail : this.#states[fail]!.suffix;
        queue.push(target);
      }
    }
  }

  scan(normalizedText: string): KeyMatch[] {
    const hits: KeyMatch[] = [];
    let node = 0;
    for (let i = 0; i < normalizedText.length; i++) {
      const char = normalizedText[i]!;
      while (node && !this.#states[node]!.next.has(char)) node = this.#states[node]!.fail;
      node = this.#states[node]!.next.get(char) ?? 0;
      for (let current = node; current; current = this.#states[current]!.suffix) {
        for (const key of this.#states[current]!.keys) {
          hits.push({ ...key, offset: i + 1 - key.key.length, length: key.key.length });
        }
      }
    }
    for (const { key, pattern } of this.#regex) {
      for (const match of normalizedText.matchAll(pattern)) {
        if (match[0].length) hits.push({ ...key, offset: match.index, length: match[0].length });
      }
    }
    return hits;
  }
}
