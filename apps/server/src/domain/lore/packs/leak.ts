import type { SeedEntry } from '@wuyu/shared';
import { KeywordAutomaton } from '../read/automaton.ts';
import { collectLeakCandidates, extractLeakTerms, normalizeLeakText } from '../write/canon-mapping.ts';
import type { CanonDraft } from '../write/canon-mapping.ts';
import { sha256 } from '../write/canon-source.ts';
import type { LoadedPack } from './load.ts';
import type { MaskedTerm } from './validation-types.ts';

export const MASKED_DIRECTION = '（方向含未解锁密辛，向批次编审索取）';

/** Same baseline as the canon importer: packs cannot cause a canon term to be reclassified as public. */
export function canonLeakTerms(canon: readonly CanonDraft[], legacy: readonly SeedEntry[]) {
  return extractLeakTerms(canon, legacy.filter(({ status }) => status === 'canon').map((row) => ({
    publicText: [row.title, row.summary_compact, row.content_core, JSON.stringify(row.body_json),
      ...row.keys.filter(({ kind }) => kind !== 'regex').map(({ key }) => key)].join('\n'),
    hiddenText: row.content_secret ?? '',
  })));
}

/** Input keys are already normalized. One automaton also handles single-codepoint guard terms. */
export function compileLiterals(keys: Iterable<string>) {
  const literals = [...new Set(keys)].filter(Boolean).map((key) => ({ id: key, key, kind: 'primary' as const }));
  const ac = new KeywordAutomaton(literals, undefined, 1);
  return (normalized: string) => ac.scan(normalized);
}
function scanTerms(terms: Iterable<string>): (text: string) => string[] {
  const scan = compileLiterals([...terms].map(normalizeLeakText));
  return (text) => scan(normalizeLeakText(text)).map(({ id }) => id);
}

export const fingerprint = (term: string): MaskedTerm => ({ len: [...term].length, sha8: sha256(term).slice(0, 8) });
export const maskLabel = ({ len, sha8 }: MaskedTerm): string => '「██」(len=' + len + ', sha8=' + sha8 + ')';
export const mask = (term: string): string => maskLabel(fingerprint(term));

const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' });
/** Resolve normalized UTF-16 offsets back to the author's field, even after expanding fullwidth/compatibility forms. */
export function originalSpans(input: string, normalized: string) {
  if (input === normalized) return (start: number, end: number) => [start, end] as const;
  const starts: number[] = [];
  const ends: number[] = [];
  for (const { segment, index } of graphemes.segment(input)) {
    for (let i = 0, n = normalizeLeakText(segment).length; i < n; i++) {
      starts.push(index);
      ends.push(index + segment.length);
    }
  }
  if (starts.length !== normalized.length) return null;
  return (start: number, end: number) => [starts[start]!, ends[end - 1]!] as const;
}

/** For author-controlled fields that are not meant to echo secrets in diagnostics or audit. */
export function makeRedactor(terms: Iterable<string>) {
  const keys = new Set([...terms].map((term) => normalizeLeakText(term.trim())).filter(Boolean));
  if (!keys.size) return (input: string) => input;
  const scan = compileLiterals(keys);
  return (input: string) => {
    const normalized = normalizeLeakText(input);
    const hits = scan(normalized);
    if (!hits.length) return input;
    const spans = originalSpans(input, normalized);
    if (!spans) return mask(input);
    const ranges = hits.map(({ offset, length }) => spans(offset, offset + length))
      .sort(([a, b], [c, d]) => a - c || b - d);
    const merged: [number, number][] = [];
    for (const [start, end] of ranges) {
      const last = merged.at(-1);
      if (last && last[1] > start) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    let cursor = 0;
    const parts: string[] = [];
    for (const [start, end] of merged) {
      parts.push(input.slice(cursor, start), mask(input.slice(start, end)));
      cursor = end;
    }
    parts.push(input.slice(cursor));
    return parts.join('');
  };
}

export function *namedText(value: unknown, field: string): Iterable<{ text: string; field: string }> {
  if (typeof value === 'string') yield { text: value, field };
  else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) yield* namedText(child, field + '.' + key);
  }
}
export function *publicFields(entry: SeedEntry | CanonDraft): Iterable<{ text: string; field: string }> {
  for (const field of ['title', 'summary_compact', 'content_core'] as const) yield { text: entry[field], field };
  for (const [i, { key }] of entry.keys.entries()) yield { text: key, field: 'keys.' + i + '.key' };
  yield* namedText(entry.body_json, 'body_json');
  if ('group_key' in entry && entry.group_key !== null) yield { text: entry.group_key, field: 'group_key' };
}

/** Guard terms take precedence over automatic candidates. Only private, non-denied terms are retained. */
export function packLeakTerms(
  packs: readonly LoadedPack[], canon: readonly CanonDraft[], legacy: readonly SeedEntry[], deny: readonly string[],
  otherPublic: Iterable<string> = [],
): ReadonlyMap<string, readonly string[]> {
  const blocked = new Set(deny.map(normalizeLeakText));
  const candidates = new Map<string, Map<string, string>>();
  const universe = new Set<string>();
  for (const pack of packs) {
    const guard = new Map<string, string[]>();
    for (const { entry_id, terms } of pack.meta.leak_terms_guard) {
      const existing = guard.get(entry_id);
      if (existing) existing.push(...terms);
      else guard.set(entry_id, [...terms]);
    }
    for (const entry of pack.bundle.entries) {
      const hidden = entry.content_secret;
      if (!hidden) continue;
      const possible = new Map<string, string>();
      const normalized = normalizeLeakText(hidden);
      const add = (key: string, term: string) => {
        if (key && !blocked.has(key) && !possible.has(key)) {
          possible.set(key, term);
          universe.add(key);
        }
      };
      for (const term of guard.get(entry.id) ?? []) {
        const key = normalizeLeakText(term.trim());
        if (key && normalized.includes(key)) add(key, term.trim());
      }
      for (const [key, term] of collectLeakCandidates(hidden, { allow: [], deny: [] })) add(key, term);
      if (possible.size) candidates.set(entry.id, possible);
    }
  }
  if (!universe.size) return new Map();
  const scan = scanTerms(universe);
  const seen = new Set<string>();
  const mark = (text: string) => { for (const term of scan(text)) seen.add(term); };
  const markEntry = (entry: SeedEntry | CanonDraft) => { for (const { text } of publicFields(entry)) mark(text); };
  for (const entry of canon) markEntry(entry);
  for (const entry of legacy) markEntry(entry);
  for (const text of otherPublic) mark(text);
  for (const { bundle } of packs) {
    for (const entry of bundle.entries) markEntry(entry);
    for (const { note } of bundle.lore_relations) if (note !== null) mark(note);
    for (const { subject, predicate, object } of bundle.canon_facts) {
      mark(subject);
      mark(predicate);
      mark(object);
    }
  }
  const result = new Map<string, readonly string[]>();
  for (const [id, terms] of candidates) {
    const eligible = [...terms].filter(([term]) => !seen.has(term)).slice(0, 12).map(([, original]) => original);
    if (eligible.length) result.set(id, eligible);
  }
  return result;
}

export function directionMasker(terms: Iterable<string>) {
  const scan = scanTerms(terms);
  return (text: string) => scan(text).length
    ? { direction: MASKED_DIRECTION, direction_masked: true }
    : { direction: text, direction_masked: false };
}
