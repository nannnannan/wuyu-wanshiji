import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CanonBodySchema, CanonFamilySchema, CanonIdSchema, LoreIdSchema, LoreKeySchema, RegionSchema, RealmVisibilitySchema } from '@wuyu/shared';
import type { CanonBody, CanonCategory, CanonId, CanonRefSection, LoreKey, Region } from '@wuyu/shared';
import { z } from 'zod';
import { estimateTokens } from '../../../infra/index.ts';
import { WORKSPACE_ROOT } from '../../../infra/paths/index.ts';
import { KeywordAutomaton, normalizeKey } from '../read/automaton.ts';
import { CANON_HEADINGS, CanonImportError, canonRefsIn } from './canon-source.ts';
import type { CanonHeading, CanonSlot, CanonSource } from './canon-source.ts';

const nonempty = z.string().trim().min(1);
const termList = z.array(nonempty);
const terms = z.strictObject({ allow: termList.default([]), deny: termList.default([]) });
const settings = z.strictObject({
  region: RegionSchema,
  importance: z.enum(['S', 'A', 'B']),
  activation: z.enum(['constant', 'bound', 'keyword', 'vector_only', 'manual']),
  realm_visibility: RealmVisibilitySchema,
});
const override = settings.partial().extend({
  detailSection: z.enum(['public', 'secret']).optional(),
  aliases: termList.optional(),
  location_id: LoreIdSchema.nullable().optional(),
  faction_id: LoreIdSchema.nullable().optional(),
  normative: z.boolean().optional(),
  leakTerms: terms.optional(),
});
export const CanonMappingSchema = z.strictObject({
  defaults: settings,
  regionPrefixes: z.record(nonempty, RegionSchema),
  realmVisibilityByRegion: z.partialRecord(RegionSchema, RealmVisibilitySchema),
  families: z.partialRecord(CanonFamilySchema, settings.partial()),
  labels: z.record(nonempty, settings.partial()),
  entries: z.record(CanonIdSchema, override),
  leakTerms: terms,
});
export type CanonMapping = z.infer<typeof CanonMappingSchema>;
export const DEFAULT_CANON_MAPPING = join(WORKSPACE_ROOT, 'content', 'canon-mapping.json');
export function readCanonMapping(file = DEFAULT_CANON_MAPPING): CanonMapping {
  return CanonMappingSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
}

export interface CanonRef {
  src: string; dst: string; section: CanonRefSection; occurrences: number;
}
export type DowngradedRef = Omit<CanonRef, 'section'>;
export type Sections<T> = Record<CanonRefSection, T>;
export interface CanonDraft {
  id: string;
  canon_id: CanonId;
  category: CanonCategory;
  title: string;
  region: Region;
  location_id: string | null;
  faction_id: string | null;
  importance: 'S' | 'A' | 'B';
  activation: 'constant' | 'bound' | 'keyword' | 'vector_only' | 'manual';
  realm_visibility: number;
  normative: 0 | 1;
  content_hash: string;
  summary_compact: string;
  content_core: string;
  public_tokens: number;
  body_json: CanonBody;
  keys: readonly LoreKey[];
  secret: string;
  meta: string;
  slots: readonly CanonSlot[];
  refs: readonly CanonRef[];
  termRules: { allow: readonly string[]; deny: readonly string[] };
}
export interface CanonDrafts {
  entries: readonly CanonDraft[];
  headings: Readonly<Record<CanonHeading, number>>;
  downgradedIndexRefs: readonly DowngradedRef[];
}

const readable = (text: string): string => text.replace(/`?\[\[ref:[^\]\n]+\]\]`?/gu, '')
  .replace(/[*`#]/gu, '').replace(/\s+/gu, ' ').trim();
function card(publicBody: string, fallback: string): string {
  const front = [...readable(publicBody)];
  const text = front.length >= 10 ? front.slice(0, 120).join('') : (readable(fallback) + ' · 正典记载');
  return [...text].slice(0, 120).join('');
}
function joined(blocks: readonly { heading: CanonHeading; text: string }[]): string {
  return blocks.filter(({ text }) => text).map(({ heading, text }) => blocks.length > 1 ? heading + '\n' + text : text).join('\n\n');
}

export function draftCanon(source: CanonSource, mapping: CanonMapping): CanonDrafts {
  const headings = Object.fromEntries(Object.keys(CANON_HEADINGS).map((heading) => [heading, 0])) as Record<CanonHeading, number>;
  const downgradedIndexRefs: DowngradedRef[] = [];
  const prefixes = Object.entries(mapping.regionPrefixes).sort(([a], [b]) => b.length - a.length);
  const entries = source.entries.map(({ index, indexRefs, sections, slots }): CanonDraft => {
    const id = index.id.toLowerCase();
    const single = mapping.entries[index.id];
    const family = mapping.families[index.category];
    const label = mapping.labels[index.category_label];
    const region = single?.region ?? label?.region ?? family?.region
      ?? prefixes.find(([prefix]) => index.category_label.startsWith(prefix))?.[1] ?? mapping.defaults.region;
    const normallyPublic = index.layer_mode === '规范词条' || index.layer_mode.startsWith('正文实录');
    const defaultSection = single?.detailSection ?? (normallyPublic ? 'public' : 'secret');
    const bySection: Record<'public' | 'secret' | 'meta', Array<{ heading: CanonHeading; text: string }>> =
      { public: [], secret: [], meta: [] };
    for (const { heading, text } of sections) {
      if (!Object.hasOwn(CANON_HEADINGS, heading)) throw new CanonImportError(index.id + ': unknown chapter heading ' + heading);
      const name = heading as CanonHeading;
      headings[name]++;
      const exact = CANON_HEADINGS[name];
      bySection[exact === 'mapped' ? defaultSection : exact].push({ heading: name, text });
    }
    const fallback = index.title + ' · ' + index.belonging;
    const content_core = joined(bySection.public) || fallback;
    const secret = joined(bySection.secret);
    const meta = joined(bySection.meta);
    const citations: Sections<Map<string, number>> = { index: new Map(), public: new Map(), secret: new Map(), meta: new Map() };
    const add = (section: CanonRefSection, target: string) => {
      const dst = target.toLowerCase();
      const counts = citations[section];
      counts.set(dst, (counts.get(dst) ?? 0) + 1);
    };
    for (const section of ['public', 'secret', 'meta'] as const) {
      for (const block of bySection[section]) for (const target of canonRefsIn(block.text)) add(section, target);
    }
    const downgraded = new Map<string, number>();
    for (const target of indexRefs) {
      const dst = target.toLowerCase();
      if (citations.public.has(dst)) add('index', dst);
      else {
        add('secret', dst);
        downgraded.set(dst, (downgraded.get(dst) ?? 0) + 1);
      }
    }
    for (const [dst, occurrences] of downgraded) downgradedIndexRefs.push({ src: id, dst, occurrences });
    const refs = (Object.keys(citations) as CanonRefSection[]).flatMap((section) =>
      [...citations[section]].map(([dst, occurrences]) => ({ src: id, dst, section, occurrences })));
    const keys = [LoreKeySchema.parse({ key: index.title, kind: 'primary' })];
    for (const key of new Set(single?.aliases ?? [])) {
      if (key !== index.title) keys.push(LoreKeySchema.parse({ key, kind: 'alias' }));
    }
    return {
      id, canon_id: index.id, category: ('canon_' + index.category.toLowerCase()) as CanonCategory,
      region, title: index.title, location_id: single?.location_id ?? null, faction_id: single?.faction_id ?? null,
      importance: single?.importance ?? label?.importance ?? family?.importance ?? mapping.defaults.importance,
      activation: single?.activation ?? label?.activation ?? family?.activation ?? mapping.defaults.activation,
      realm_visibility: single?.realm_visibility ?? label?.realm_visibility ?? family?.realm_visibility
        ?? mapping.realmVisibilityByRegion[region] ?? mapping.defaults.realm_visibility,
      normative: (single?.normative ?? normallyPublic) ? 1 : 0, content_hash: index.entry_sha256,
      summary_compact: card(content_core, fallback), content_core, public_tokens: estimateTokens(content_core),
      body_json: CanonBodySchema.parse({ volume: index.volume, belonging: index.belonging,
        categoryLabel: index.category_label, layerMode: index.layer_mode }),
      keys, secret, meta, slots, refs,
      termRules: { allow: [...mapping.leakTerms.allow, ...single?.leakTerms?.allow ?? []],
        deny: [...mapping.leakTerms.deny, ...single?.leakTerms?.deny ?? []] },
    };
  });
  return { entries, headings, downgradedIndexRefs };
}

export type LeakDocument = { publicText: string; hiddenText: string };
const termPattern = /^[\p{L}\p{N}][\p{L}\p{N}·\-]*$/u;
const ordinarySentence = /^(?:严禁|绝不|绝无|不得|不许|不应|从不|每[一二三四五六七八九十百千0-9]+年)/u;
export const normalizeLeakText = (s: string) => normalizeKey(s.normalize('NFKC').replace(/[*`「」《》]/gu, ''));
export function collectLeakCandidates(secret: string, rules: CanonDraft['termRules']): Map<string, string> {
  const blocked = new Set(rules.deny.map(normalizeLeakText));
  const allowed = new Map<string, string>();
  const add = (raw: string, editorial = false) => {
    const value = raw.trim().replace(/^[「《]|[」》]$/gu, '').trim();
    const key = normalizeLeakText(value);
    if (termPattern.test(value) && [...key].length >= 3 && (editorial || !ordinarySentence.test(value))
      && !blocked.has(key) && !allowed.has(key)) allowed.set(key, value);
  };
  const hidden = normalizeLeakText(secret);
  for (const term of rules.allow) if (hidden.includes(normalizeLeakText(term))) add(term, true);
  for (const mark of [/\*\*([^\n*]+)\*\*/gu, /「([^」\n]+)」/gu, /《([^》\n]+)》/gu]) {
    for (const match of secret.matchAll(mark)) add(match[1]!);
  }
  return allowed;
}

/** One automaton makes document-frequency and public-overlap checks linear in the corpus, not entries × terms. */
export function extractLeakTerms(entries: readonly CanonDraft[], leakCorpus: readonly LeakDocument[]): Map<string, string[]> {
  const perEntry = entries.map(({ secret, termRules }) => collectLeakCandidates(secret, termRules));
  const universe = new Set(perEntry.flatMap((terms) => [...terms.keys()]));
  const result = new Map<string, string[]>();
  if (!universe.size) return result;
  const ac = new KeywordAutomaton([...universe].map((term) => ({ id: term, key: term, kind: 'primary', weight: 1 })));
  const publiclySeen = new Set<string>();
  const documentCounts = new Map<string, number>();
  const scan = (publicText: string, hiddenText: string) => {
    const seen = new Set<string>();
    for (const { id } of ac.scan(normalizeLeakText(publicText))) { publiclySeen.add(id); seen.add(id); }
    for (const { id } of ac.scan(normalizeLeakText(hiddenText))) seen.add(id);
    for (const id of seen) documentCounts.set(id, (documentCounts.get(id) ?? 0) + 1);
  };
  for (const entry of entries) scan(
    [entry.title, entry.summary_compact, entry.content_core, ...entry.keys.map(({ key }) => key),
      entry.body_json.belonging, entry.body_json.categoryLabel].join('\n'),
    entry.secret + '\n' + entry.meta,
  );
  for (const document of leakCorpus) scan(document.publicText, document.hiddenText);
  const size = entries.length + leakCorpus.length;
  entries.forEach(({ id }, i) => {
    const eligible = [...perEntry[i]!].filter(([term]) => !publiclySeen.has(term) && (documentCounts.get(term) ?? 0) * 20 < size);
    if (eligible.length) result.set(id, eligible.slice(0, 12).map(([, term]) => term));
  });
  return result;
}
