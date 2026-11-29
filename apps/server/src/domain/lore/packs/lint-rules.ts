import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LintRuleIdSchema, LoreIdSchema } from '@wuyu/shared';
import type { LintRuleId } from '@wuyu/shared';
import { z } from 'zod';
import { WORKSPACE_ROOT } from '../../../infra/paths/index.ts';
import { compileTextCleaning, parseBannedWords } from '../../../infra/text-cleaning/index.ts';
import { normalizeLeakText } from '../write/canon-mapping.ts';
import { compileLiterals } from './leak.ts';
import type { LintAllowance } from './validation-types.ts';

const nonempty = z.string().trim().min(1);
const terms = z.array(nonempty);
const expression = nonempty.max(300);
const Patterns = z.strictObject({
  admin_division: expression, numeric_grade: expression, xuanhuang_grade: expression,
  modern_slang: expression, ascii_abbrev: expression,
});
const Rules = z.strictObject({
  schema_version: z.literal(1),
  legacyNames: terms, forbiddenThemes: terms, modernSlang: terms,
  asciiAllow: z.record(nonempty, terms),
  patterns: Patterns, themePatterns: z.array(expression).max(24), collocations: z.array(expression).max(24),
});
const Allow = z.array(z.strictObject({
  rule: LintRuleIdSchema, term: nonempty, entry_id: LoreIdSchema.optional(), reason: nonempty,
}));

export interface LintFiles { rulesDirectory?: string; bannedWordsFile?: string; cleaningRulesFile?: string }
export function readLintRules(defaultDirectory: string, files: LintFiles = {}) {
  const directory = files.rulesDirectory ?? defaultDirectory;
  const raw = [join(directory, 'lint-rules.json'), join(directory, 'lint-allow.json'),
    files.bannedWordsFile ?? join(WORKSPACE_ROOT, 'content', 'banned-words.json'),
    files.cleaningRulesFile ?? join(WORKSPACE_ROOT, 'content', 'cleaning-rules.json')].map((file) => readFileSync(file, 'utf8'));
  const [rules, allowances, banned, cleaning] = raw.map((text) => JSON.parse(text.replace(/^\uFEFF/u, '')) as unknown);
  const digest = createHash('sha256').update(JSON.stringify(raw)).digest('hex');
  return { rules: Rules.parse(rules), allowances: Allow.parse(allowances), banned: parseBannedWords(banned),
    clean: compileTextCleaning(cleaning), digest };
}
type LoadedRules = ReturnType<typeof readLintRules>;
export type LiteralRegistration = { rule: LintRuleId; term: string };

export function compileLint(rules: LoadedRules, injected: readonly LiteralRegistration[]) {
  const table = new Map<string, Map<LintRuleId, string>>();
  const normalizedTerm = (term: string) => normalizeLeakText(term.trim());
  const register = ({ rule, term }: LiteralRegistration) => {
    const key = normalizedTerm(term);
    if (!key) return;
    let bucket = table.get(key);
    if (!bucket) table.set(key, bucket = new Map());
    if (!bucket.has(rule)) bucket.set(rule, term);
  };
  for (const row of injected) register(row);
  const add = (rule: LintRuleId, terms: readonly string[]) => {
    for (const term of terms) register({ rule, term });
  };
  add('banned_hard', rules.banned.hard);
  add('banned_soft', rules.banned.soft);
  add('legacy_prototype', rules.rules.legacyNames);
  add('forbidden_theme', rules.rules.forbiddenThemes);
  add('modern_slang', rules.rules.modernSlang);
  const scan = compileLiterals(table.keys());
  const patterns: [LintRuleId, RegExp][] = Object.entries(rules.rules.patterns)
    .map(([rule, pattern]) => [rule as LintRuleId, new RegExp(pattern, 'gu')]);
  const combine = (rule: LintRuleId, sources: readonly string[]) => {
    if (sources.length) patterns.push([rule, new RegExp(sources.map((source) => '(?:' + source + ')').join('|'), 'gu')]);
  };
  combine('forbidden_theme', rules.rules.themePatterns);
  combine('disambiguation', rules.rules.collocations);
  const asciiAllow = new Map(Object.entries(rules.rules.asciiAllow).map(([field, values]) => [field, new Set(values)]));
  return {
    literals(text: string) {
      const normalized = normalizeLeakText(text);
      return { normalized, matches: scan(normalized), table };
    },
    *patterns(text: string, level: 'public' | 'secret' | 'meta', asciiMachine: boolean) {
      const normalized = text.normalize('NFKC');
      for (const [rule, pattern] of patterns) {
        if (level === 'meta' && rule !== 'modern_slang' && rule !== 'banned_hard') continue;
        if (rule === 'ascii_abbrev' && (level !== 'public' || asciiMachine)) continue;
        for (const match of normalized.matchAll(pattern)) if (match[0]) yield { rule, term: match[0] };
      }
    },
    cleaningChanged(text: string) {
      // Ignore only whitespace differences, not removed punctuation, tags or markers.
      return rules.clean.display(rules.clean.output(text)).replace(/\s/gu, '') !== text.replace(/\s/gu, '');
    },
    asciiAllowed(field: string, text: string) { return asciiAllow.get(field)?.has(text) ?? false; },
  };
}

type AllowSource = 'global' | 'batch';
export interface UsedAllowance extends LintAllowance { source: AllowSource }
export function allowanceLookup(list: readonly LintAllowance[], source: AllowSource) {
  const indexed = new Map<LintRuleId, Map<string, Map<string | undefined, UsedAllowance>>>();
  for (const row of list) {
    if (row.rule === 'leak_term' || row.rule === 'guard_term' || !row.reason.trim()) continue;
    const key = normalizeLeakText(row.term.trim());
    if (!key) continue;
    let rule = indexed.get(row.rule);
    if (!rule) indexed.set(row.rule, rule = new Map());
    let byEntry = rule.get(key);
    if (!byEntry) rule.set(key, byEntry = new Map());
    if (!byEntry.has(row.entry_id)) byEntry.set(row.entry_id, { ...row, source });
  }
  return (rule: LintRuleId, term: string, entryId?: string) => {
    const candidates = indexed.get(rule);
    if (!candidates) return;
    const key = normalizeLeakText(term.trim());
    const direct = candidates.get(key);
    const hit = direct?.get(entryId) ?? direct?.get(undefined);
    if (hit || rule !== 'admin_division') return hit;
    // The Han prefix of the region regex can absorb ordinary words before a known name.
    for (let i = 1; i < key.length; i++) {
      const suffix = candidates.get(key.slice(i));
      const allowed = suffix?.get(entryId) ?? suffix?.get(undefined);
      if (allowed) return allowed;
    }
  };
}
