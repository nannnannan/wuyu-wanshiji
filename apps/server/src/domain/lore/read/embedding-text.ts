import { createHash } from 'node:crypto';
import { TAXONOMY } from '@wuyu/shared';
import type { CategoryCode, LoreKey, NpcTierRole, Region, SEED_CATEGORY_CODES } from '@wuyu/shared';

export const EMBEDDING_TEXT_SCHEMA_TAG = 'v22';

export interface PublicEmbeddingSource {
  readonly id: string;
  readonly category: CategoryCode;
  readonly title: string;
  readonly region: Region;
  readonly summary_compact: string;
  readonly content_core: string;
  readonly body_json: Readonly<Record<string, unknown>>;
  readonly keys: readonly Pick<LoreKey, 'key' | 'kind'>[];
}

const categoryNames = new Map(TAXONOMY.map(({ code, nameZh }) => [code, nameZh]));
const regionNames = {
  global: '全域', dongcang: '东苍', xihuang: '西荒', nanman: '南蛮', beihai: '北海', zhongtian: '中天',
} satisfies Record<Region, string>;
const tierNames = {
  living_legend: '当世传奇', sect_pillar: '宗门砥柱', mid_backbone: '中坚修士',
  rising_star: '新秀', wandering_hero: '游侠散修',
} satisfies Record<NpcTierRole, string>;

// A whitelist, never a generic walk or stringify of stored JSON. Each selector owns its value shape.
type Selector = string | readonly [key: string, mode: 'all' | 'first' | 'anchor' | 'tier'];
const publicTags = {
  npc_core: ['uniquenessTag', ['tierRole', 'tier'], 'obsession', 'habit', 'tenderness', 'appearance'],
  npc_archetype: ['occupation', 'surface', 'motive', 'contradiction'],
  event_adventure: [['portals', 'all'], 'trigger', ['beats', 'first']],
  event_tianmo: [['omens', 'all'], ['phases', 'first']],
  rumor_lore: ['teller', 'rumor', 'hook'],
  obsession_heart: ['motif', 'trigger', 'release'],
  location_city: ['landscape', ['landmarks', 'all'], ['livelihoods', 'all'], 'hospitality'],
  secret_realm: ['window', ['resources', 'all'], ['dangers', 'all']],
  sect_force: ['mandate', 'practice', ['customs', 'all']],
  calendar_custom: ['custom', 'etiquette'],
  herb_flora: ['habitat', 'nature', ['uses', 'all']],
  material_ore: ['origin', ['properties', 'all'], ['applications', 'all']],
  pill_medicine: [['ingredients', 'all'], 'sensation', 'preparation'],
  art_technique: ['practice', ['effects', 'all']],
  treasure_artifact: ['effect', 'care', ['materials', 'all']],
  formation_array: ['effect', 'anchor', 'exit'],
  talisman_puppet_gu: ['art', 'purpose', 'method'],
  natal_talent: ['gift', ['benefits', 'all'], 'tell'],
  spirit_beast: ['habitat', ['habits', 'all'], 'bond'],
  currency_trade: ['unit', ['anchors', 'anchor']],
  law_cosmology: ['principle', ['scope', 'all']],
  realm_tribulation: ['trial', ['signs', 'all']],
  celestial_court: ['office', ['duties', 'all']],
  underworld_reincarnation: ['office', ['procedure', 'all']],
} as const satisfies Record<typeof SEED_CATEGORY_CODES[number], readonly Selector[]>;

function excerpt(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : [...text].slice(0, maxChars).join('');
}

function cleanPublicProse(text: string, maxChars = Infinity): string {
  return excerpt(text.replace(/`?\[\[ref:[^\]\n]+\]\]`?/gu, '').replace(/[*#`]/gu, '')
    .replace(/\s+/gu, ' ').trim(), maxChars);
}

function extractPublicBodyTags(category: CategoryCode, body: PublicEmbeddingSource['body_json']): string {
  const fields: readonly Selector[] = category.startsWith('canon_')
    ? ['belonging', 'categoryLabel'] : publicTags[category as keyof typeof publicTags];
  const tags: string[] = [];
  const add = (value: unknown) => {
    if (typeof value !== 'string') return;
    const text = cleanPublicProse(value);
    if (text) tags.push(text);
  };
  for (const field of fields) {
    if (typeof field === 'string') { add(body[field]); continue; }
    const [key, mode] = field;
    const value = body[key];
    if (mode === 'tier') {
      if (typeof value === 'string' && Object.hasOwn(tierNames, value)) add(tierNames[value as NpcTierRole]);
    } else if (Array.isArray(value)) {
      if (mode === 'first') add(value[0]);
      else if (mode === 'all') for (const item of value) add(item);
      else for (const item of value) {
        if (item && typeof item === 'object' && !Array.isArray(item)) add((item as Record<string, unknown>).item);
      }
    }
  }
  return [...new Set(tags)].join('｜');
}

function charLen(text: string): number {
  return [...text].length;
}

function extractProtectedFeaturePrefix(category: CategoryCode, body: PublicEmbeddingSource['body_json']): string {
  if (category === 'npc_core') {
    const raw = body.uniquenessTag;
    return typeof raw === 'string' ? cleanPublicProse(raw, 240) : '';
  }
  if (category === 'event_adventure') {
    const raw = Array.isArray(body.portals) ? body.portals.slice(0, 2) : [];
    const items = raw.flatMap((value) => (typeof value === 'string' ? [cleanPublicProse(value, 240)] : [])).filter(Boolean);
    return [...new Set(items)].join('｜');
  }
  return '';
}

export interface PublicTextLimits {
  maxCoreChars?: number;
  maxTotalChars?: number;
}

export function buildPublicEmbeddingText(source: PublicEmbeddingSource, limits: PublicTextLimits = {}): string {
  const maxCore = limits.maxCoreChars ?? Infinity;
  const maxTotal = limits.maxTotalChars ?? Infinity;
  const aliases = new Set<string>();
  for (const { key, kind } of source.keys) {
    if (kind !== 'primary' && kind !== 'alias') continue;
    const label = cleanPublicProse(key, maxTotal);
    if (label) aliases.add(label);
  }
  const titleLine = '标题：' + cleanPublicProse(source.title, maxTotal);
  const categoryLine = '分类：' + categoryNames.get(source.category) + '｜地域：' + regionNames[source.region];
  const aliasLine = '别名：' + [...aliases].join('｜');
  let features = extractPublicBodyTags(source.category, source.body_json);
  let summary = cleanPublicProse(source.summary_compact, maxTotal);
  const core = cleanPublicProse(source.content_core, maxCore);

  if (Number.isFinite(maxTotal)) {
    const protectedPrefix = extractProtectedFeaturePrefix(source.category, source.body_json);
    const minFeatureChars = charLen(protectedPrefix);
    const minCoreReserve = Math.min(charLen(core), Math.min(maxCore, 88));
    const headerChars = charLen(titleLine) + charLen(categoryLine) + charLen(aliasLine) + 14;
    const availableForFeatures = Math.max(minFeatureChars, maxTotal - headerChars - charLen(summary) - minCoreReserve);
    if (charLen(features) > availableForFeatures) {
      features = excerpt(features, availableForFeatures).replace(/｜+$/u, '');
      if (protectedPrefix && !features.includes(protectedPrefix)) features = protectedPrefix;
    }
    const maxSummaryChars = Math.max(16, maxTotal - headerChars - charLen(features) - minCoreReserve);
    if (charLen(summary) > maxSummaryChars) {
      summary = excerpt(summary, maxSummaryChars);
    }
  }

  return excerpt([
    titleLine,
    categoryLine,
    aliasLine,
    '特征：' + features,
    '摘要：' + summary,
    '正文：' + core,
  ].join('\n'), maxTotal);
}

export function computeEmbeddingTextHash(embeddingText: string): string {
  return EMBEDDING_TEXT_SCHEMA_TAG + ':' + createHash('sha256').update(embeddingText, 'utf8').digest('hex');
}

export interface DynamicEmbeddingSource {
  readonly id: string;
  readonly category: CategoryCode;
  readonly title: string;
  readonly region: Region;
  readonly summary_compact: string;
  readonly content_core: string;
  readonly keys: readonly string[];
  readonly body_json?: Readonly<Record<string, unknown>> | undefined;
}

/** Build public-only embedding text and hash for a dynamic_lore entry (zero secret fields). */
export function buildDynamicEmbeddingText(
  source: DynamicEmbeddingSource,
  limits?: PublicTextLimits,
): { text: string; textHash: string } {
  const seen = new Set<string>();
  const keys: Array<Pick<LoreKey, 'key' | 'kind'>> = [];
  const addKey = (raw: string, kind: 'primary' | 'alias') => {
    const clean = raw.trim();
    if ([...clean].length < 2 || seen.has(clean)) return;
    seen.add(clean);
    keys.push({ key: clean, kind });
  };
  addKey(source.title, 'primary');
  for (const alias of source.keys) addKey(alias, 'alias');
  const body = source.body_json && typeof source.body_json === 'object' && !Array.isArray(source.body_json)
    ? source.body_json
    : {};
  const text = buildPublicEmbeddingText({
    id: source.id,
    category: source.category,
    title: source.title,
    region: source.region,
    summary_compact: source.summary_compact,
    content_core: source.content_core,
    body_json: body,
    keys,
  }, limits);
  return { text, textHash: computeEmbeddingTextHash(text) };
}
