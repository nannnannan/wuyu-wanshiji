import { compileTextCleaning, parseBannedWords } from '../../infra/text-cleaning/index.ts';

export { renderMacros, validateMacros } from './macros.ts';
export type { MacroSeed, MacroValues } from './macros.ts';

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

export function compileCleaning(rules: unknown, bannedWords: unknown): Cleaner {
  const transform = compileTextCleaning(rules);
  const banned = parseBannedWords(bannedWords);
  return {
    prompt: transform.prompt,
    promptStable: transform.promptStable,
    output: (input) => {
      const text = transform.output(input);
      const hardHits = [...new Set(banned.hard.filter((term) => text.includes(term)))];
      const softHits = [...new Set(banned.soft.filter((term) => text.includes(term)))];
      return { text, segments: parseDialogue(text), hardHits, softHits, blocked: hardHits.length > 0 };
    },
  };
}
