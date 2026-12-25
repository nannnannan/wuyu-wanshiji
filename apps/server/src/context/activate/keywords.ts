import { compareText, normalizeKey } from '../../domain/lore/read/index.ts';
import type { EntryLite, KeyMatch, LoreView } from '../../domain/lore/read/index.ts';
import type { ScanSegment } from './path.ts';

const base = { primary: 1, alias: 0.8, regex: 1 } as const;

export function matchesSpeaker(entry: EntryLite, segment: ScanSegment): boolean {
  const speaker = entry.match_json.speaker ?? 'any';
  return speaker === 'any' || speaker === segment.kind;
}

function withinDepth(entry: EntryLite, segment: ScanSegment): boolean {
  return segment.depth <= (entry.match_json.scanDepth ?? 4) && matchesSpeaker(entry, segment);
}

export function matchesSecondary(entry: EntryLite, buffer: readonly ScanSegment[]): boolean {
  const secondary = entry.match_json.secondary;
  if (!secondary) return true;
  const eligible = buffer.filter((segment) => withinDepth(entry, segment)).map(({ text }) => text);
  const has = (key: string) => {
    const literal = normalizeKey(key);
    return eligible.some((text) => text.includes(literal));
  };
  switch (secondary.logic) {
    case 'AND_ANY': return secondary.keys.some(has);
    case 'AND_ALL': return secondary.keys.every(has);
    case 'NOT_ANY': return !secondary.keys.some(has);
    case 'NOT_ALL': return !secondary.keys.every(has);
  }
}

export interface KeywordEvidence { id: string; raw: number; primary: boolean; generic: boolean; detail: string }
const noPreference = new Set<string>();

export function keywordMatches(
  view: LoreView,
  segments: readonly ScanSegment[],
  preferred: ReadonlySet<string> = noPreference,
  alreadyNormalized = false,
): KeywordEvidence[] {
  const byId = new Map<string, Map<string, { match: KeyMatch; segment: ScanSegment; weight: number }>>();
  const normalized = alreadyNormalized ? segments : segments.map((segment) => ({ ...segment, text: normalizeKey(segment.text) }));
  const scope = { preferred, commonLimit: 16 };
  for (const [i, segment] of normalized.entries()) {
    for (const match of view.scan(segment.text, scope)) {
      const entry = view.get(match.id);
      if (!entry || entry.activation === 'manual' || entry.activation === 'vector_only' || !withinDepth(entry, segment)) continue;
      let spans = byId.get(match.id);
      if (!spans) {
        spans = new Map();
        byId.set(match.id, spans);
      }
      const span = i + ':' + match.offset + ':' + match.length;
      const previous = spans.get(span);
      const weight = match.kind === 'regex' ? 1 : view.keywordWeight(match.key);
      if (!previous || match.kind === 'primary' || base[match.kind] * weight > base[previous.match.kind] * previous.weight) {
        spans.set(span, { match, segment, weight });
      }
    }
  }
  const result: KeywordEvidence[] = [];
  for (const [id, spans] of byId) {
    if (!matchesSecondary(view.get(id)!, normalized)) continue;
    let raw = 0;
    let weights = 0;
    let strongestWeight = 0;
    let primary = false;
    let generic = true;
    const details: string[] = [];
    for (const { match, segment, weight } of spans.values()) {
      const strength = base[match.kind] * weight;
      if (strength > raw) { raw = strength; strongestWeight = weight; }
      weights += weight;
      generic &&= weight < 1;
      primary ||= match.kind === 'primary';
      if (details.length < 6) details.push(match.key + '@' + (segment.speaker ?? segment.kind) + '#' + segment.depth + ':' + match.offset);
    }
    const score = raw + Math.max(0, weights - strongestWeight) * 0.1;
    result.push({
      id, raw: Math.min(1.3, weights === spans.size ? Math.round(score * 100) / 100 : score), primary, generic,
      detail: details.join(', ') + (spans.size > details.length ? ' (+' + (spans.size - details.length) + ')' : ''),
    });
  }
  return result.sort((a, b) => b.raw - a.raw || compareText(a.id, b.id));
}

export function matchesPrimaryTitle(entry: EntryLite, normalized: readonly ScanSegment[]): boolean {
  const title = normalizeKey(entry.title);
  return normalized.some((segment) => withinDepth(entry, segment) && segment.text.includes(title));
}

// The SQLite index tokenizes trigrams. Never send two-character words or user FTS syntax.
export function phrasesForFts(input: string): string[] {
  const terms = new Set<string>();
  const normalized = normalizeKey(input);
  for (const token of normalized.matchAll(/[\p{L}\p{N}]+/gu)) {
    const chars = [...token[0]];
    if (chars.length < 3) continue;
    if (chars.length <= 32) terms.add(token[0]);
    for (const part of token[0].matchAll(/\p{Script=Han}{3,}/gu)) {
      const han = [...part[0]];
      for (let i = 0; i + 2 < han.length && terms.size < 32; i++) terms.add(han.slice(i, i + 3).join(''));
    }
    if (terms.size >= 32) break;
  }
  return [...terms];
}
