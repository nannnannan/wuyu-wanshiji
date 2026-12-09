import { createHash } from 'node:crypto';
import { TAXONOMY } from '@wuyu/shared';
import type { CategoryCode, LoreKey, NpcTierRole, Region, SEED_CATEGORY_CODES } from '@wuyu/shared';

export const EMBEDDING_TEXT_SCHEMA_TAG = 'v22';
export const MAX_EMBEDDING_TEXT_CHARS = 1_200;
export const MAX_CORE_EXCERPT_CHARS = 600;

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

function cleanPublicProse(text: string, maxChars: number): string {
  return excerpt(text.replace(/`?\[\[ref:[^\]\n]+\]\]`?/gu, '').replace(/[*#`]/gu, '')
    .replace(/\s+/gu, ' ').trim(), maxChars);
}

function extractPublicBodyTags(category: CategoryCode, body: PublicEmbeddingSource['body_json']): string {
  const fields: readonly Selector[] = category.startsWith('canon_')
    ? ['belonging', 'categoryLabel'] : publicTags[category as keyof typeof publicTags];
  const tags: string[] = [];
  const add = (value: unknown) => {
    if (typeof value !== 'string') return;
    const text = cleanPublicProse(value, 240);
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
  return excerpt([...new Set(tags)].join('｜'), 240);
}

export interface PublicTextLimits {
  maxCoreChars?: number;
  maxTotalChars?: number;
}

export function buildPublicEmbeddingText(source: PublicEmbeddingSource, limits: PublicTextLimits = {}): string {
  const maxCore = limits.maxCoreChars ?? MAX_CORE_EXCERPT_CHARS;
  const maxTotal = limits.maxTotalChars ?? MAX_EMBEDDING_TEXT_CHARS;
  const aliases = new Set<string>();
  for (const { key, kind } of source.keys) {
    if (kind !== 'primary' && kind !== 'alias') continue;
    const label = cleanPublicProse(key, maxTotal);
    if (label) aliases.add(label);
    if (aliases.size >= 12) break;
  }
  return excerpt([
    '标题：' + cleanPublicProse(source.title, maxTotal),
    '分类：' + categoryNames.get(source.category) + '｜地域：' + regionNames[source.region],
    '别名：' + [...aliases].join('｜'),
    '特征：' + extractPublicBodyTags(source.category, source.body_json),
    '摘要：' + cleanPublicProse(source.summary_compact, maxTotal),
    '正文：' + cleanPublicProse(source.content_core, maxCore),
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
