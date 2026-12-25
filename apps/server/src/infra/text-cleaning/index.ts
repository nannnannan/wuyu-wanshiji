import { z } from 'zod';

const depth = z.int().nonnegative();
const Rule = z.strictObject({
  id: z.string().min(1), stage: z.enum(['output', 'prompt', 'display']), pattern: z.string().min(1),
  flags: z.string(), replace: z.string(), minDepth: depth.optional(), maxDepth: depth.optional(), enabled: z.boolean(),
});
const Banned = z.strictObject({
  schemaVersion: z.literal(1), scope: z.string().optional(),
  hard: z.array(z.string().min(1)), soft: z.array(z.string().min(1)),
});
export const parseBannedWords = (source: unknown) => Banned.parse(source);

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

/** Shared stage transforms. Consumers decide how to report changes or banned-word hits. */
export function compileTextCleaning(rules: unknown) {
  const ruleIds = new Set<string>();
  const compiled = z.array(Rule).parse(rules).flatMap((rule) => {
    if (ruleIds.has(rule.id)) throw new Error('Duplicate cleaning rule ID');
    ruleIds.add(rule.id);
    if ((rule.minDepth ?? 0) > (rule.maxDepth ?? Infinity)) throw new Error('Invalid cleaning depth range for ' + rule.id);
    return rule.enabled ? [{ ...rule, regex: new RegExp(rule.pattern, rule.flags) }] : [];
  });
  const cutoffs = [...new Set(compiled.filter(({ stage }) => stage === 'prompt').flatMap(({ minDepth, maxDepth }) => [
    ...(minDepth === undefined ? [] : [minDepth]), ...(maxDepth === undefined ? [] : [maxDepth + 1]),
  ]))];
  const run = (text: string, stage: z.infer<typeof Rule>['stage'], value: number) => {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid cleaning depth');
    for (const rule of compiled) {
      if (rule.stage !== stage || value < (rule.minDepth ?? 0) || value > (rule.maxDepth ?? Infinity)) continue;
      rule.regex.lastIndex = 0;
      text = text.replace(rule.regex, rule.replace);
    }
    return text;
  };
  const largePromptCache: [string, number, string][] = [];
  return {
    prompt: (text: string, value: number) => {
      if (text.length >= 4096) {
        for (let i = 0; i < largePromptCache.length; i++) {
          const hit = largePromptCache[i]!;
          if (hit[0] === text && hit[1] === value) return hit[2];
        }
        const out = run(text, 'prompt', value);
        if (largePromptCache.length >= 8) largePromptCache.shift();
        largePromptCache.push([text, value, out]);
        return out;
      }
      return run(text, 'prompt', value);
    },
    promptStable: (text: string, fromDepth: number) => {
      if (cutoffs.every((point) => point <= fromDepth)) return true;
      const baseline = run(text, 'prompt', fromDepth);
      return cutoffs.every((point) => point <= fromDepth || run(text, 'prompt', point) === baseline);
    },
    output: (input: string) => run(stripReasoning(input).replace(/\r\n?/gu, '\n'), 'output', 0).trim(),
    display: (input: string) => run(input, 'display', 0),
  };
}
