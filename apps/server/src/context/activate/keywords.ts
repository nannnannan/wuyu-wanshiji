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

export interface KeywordEvidence { id: string; raw: number; primary: boolean; detail: string }

export function keywordMatches(view: LoreView, segments: readonly ScanSegment[]): KeywordEvidence[] {
  const byId = new Map<string, Map<string, { match: KeyMatch; segment: ScanSegment }>>();
  const normalized = segments.map((segment) => ({ ...segment, text: normalizeKey(segment.text) }));
  for (const [i, segment] of normalized.entries()) {
    for (const match of view.scan(segment.text)) {
      const entry = view.get(match.id);
      if (!entry || entry.activation === 'manual' || entry.activation === 'vector_only' || !withinDepth(entry, segment)) continue;
      let spans = byId.get(match.id);
      if (!spans) {
        spans = new Map();
        byId.set(match.id, spans);
      }
      const span = i + ':' + match.offset + ':' + match.length;
      const previous = spans.get(span);
      if (!previous || base[match.kind] > base[previous.match.kind] || match.kind === 'primary') spans.set(span, { match, segment });
    }
  }
  const result: KeywordEvidence[] = [];
  for (const [id, spans] of byId) {
    if (!matchesSecondary(view.get(id)!, normalized)) continue;
    let raw = 0;
    let primary = false;
    const details: string[] = [];
    for (const { match, segment } of spans.values()) {
      raw = Math.max(raw, base[match.kind]);
      primary ||= match.kind === 'primary';
      if (details.length < 6) details.push(match.key + '@' + (segment.speaker ?? segment.kind) + '#' + segment.depth + ':' + match.offset);
    }
    result.push({
      id, raw: Math.min(1.3, Math.round((raw + (spans.size - 1) * 0.1) * 100) / 100), primary,
      detail: details.join(', ') + (spans.size > details.length ? ' (+' + (spans.size - details.length) + ')' : ''),
    });
  }
  return result.sort((a, b) => b.raw - a.raw || compareText(a.id, b.id));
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
