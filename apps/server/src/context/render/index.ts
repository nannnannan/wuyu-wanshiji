import { z } from 'zod';

export { renderMacros, validateMacros } from './macros.ts';
export type { MacroSeed, MacroValues } from './macros.ts';

const depth = z.int().nonnegative();
const Rule = z.strictObject({
  id: z.string().min(1), stage: z.enum(['output', 'prompt', 'display']), pattern: z.string().min(1),
  flags: z.string(), replace: z.string(), minDepth: depth.optional(), maxDepth: depth.optional(), enabled: z.boolean(),
});
const Banned = z.strictObject({
  schemaVersion: z.literal(1), scope: z.string().optional(),
  hard: z.array(z.string().min(1)), soft: z.array(z.string().min(1)),
});
export type Segment = { type: 'narration'; text: string } | { type: 'dialogue'; speaker: string; text: string };
export interface CleanOutput {
  text: string;
  segments: Segment[];
  hardHits: string[];
  softHits: string[];
  blocked: boolean;
}
export interface Cleaner {
  prompt(text: string, depth: number): string;
  promptStable?(text: string, fromDepth: number): boolean;
  output(text: string): CleanOutput;
}

export function parseDialogue(text: string): Segment[] {
  const segments: Segment[] = [];
  let offset = 0;
  for (const match of text.matchAll(/@([\p{L}\p{N}_][\p{L}\p{N}_.-]*)[ \t]*「([^」]*)」/gu)) {
    if (match.index > offset) segments.push({ type: 'narration', text: text.slice(offset, match.index) });
    segments.push({ type: 'dialogue', speaker: match[1]!, text: match[2]! });
    offset = match.index + match[0].length;
  }
  if (offset < text.length) segments.push({ type: 'narration', text: text.slice(offset) });
  return segments;
}

// Suppress nested, repeated and unfinished private reasoning blocks, including mixed tag names.
function stripReasoning(text: string): string {
  const stack: string[] = [];
  const out: string[] = [];
  let cursor = 0;
  for (const match of text.matchAll(/<(\/?)(think|analysis)\b[^>]*(?:>|$)/giu)) {
    if (stack.length === 0) out.push(text.slice(cursor, match.index));
    const tag = match[2]!.toLowerCase();
    if (match[1]) {
      if (stack.at(-1) === tag) stack.pop();
    } else if (!match[0].endsWith('/>')) stack.push(tag);
    cursor = match.index + match[0].length;
  }
  if (stack.length === 0) out.push(text.slice(cursor));
  return out.join('');
}

export function compileCleaning(rules: unknown, bannedWords: unknown): Cleaner {
  const ruleIds = new Set<string>();
  const compiled = z.array(Rule).parse(rules).flatMap((rule) => {
    if (ruleIds.has(rule.id)) throw new Error('Duplicate cleaning rule ID');
    ruleIds.add(rule.id);
    if ((rule.minDepth ?? 0) > (rule.maxDepth ?? Infinity)) throw new Error('Invalid cleaning depth range for ' + rule.id);
    if (!rule.enabled) return [];
    return [{ ...rule, regex: new RegExp(rule.pattern, rule.flags) }];
  });
  const banned = Banned.parse(bannedWords);
  const cutoffs = [...new Set(compiled.filter(({ stage }) => stage === 'prompt').flatMap(({ minDepth, maxDepth }) => [
    ...(minDepth === undefined ? [] : [minDepth]), ...(maxDepth === undefined ? [] : [maxDepth + 1]),
  ]))];
  const run = (text: string, stage: 'prompt' | 'output', value: number) => {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid cleaning depth');
    for (const rule of compiled) {
      if (rule.stage !== stage || value < (rule.minDepth ?? 0) || value > (rule.maxDepth ?? Infinity)) continue;
      rule.regex.lastIndex = 0;
      text = text.replace(rule.regex, rule.replace);
    }
    return text;
  };
  return {
    prompt: (text, value) => run(text, 'prompt', value),
    promptStable: (text, fromDepth) => {
      const baseline = run(text, 'prompt', fromDepth);
      return cutoffs.every((point) => point <= fromDepth || run(text, 'prompt', point) === baseline);
    },
    output: (input) => {
      const text = run(stripReasoning(input).replace(/\r\n?/gu, '\n'), 'output', 0).trim();
      const hardHits = [...new Set(banned.hard.filter((term) => text.includes(term)))];
      const softHits = [...new Set(banned.soft.filter((term) => text.includes(term)))];
      return { text, segments: parseDialogue(text), hardHits, softHits, blocked: hardHits.length > 0 };
    },
  };
}
