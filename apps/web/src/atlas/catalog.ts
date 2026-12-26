import { LoreIdSchema, nextRealmStage, realmVisibility, StoryArcCatalogSchema } from '@wuyu/shared';
import type {
  ActiveStorySpine, CategoryCode, LoreGetResponse, LoreSearchRequest, LoreSearchResponse, OpeningOptionsResponse,
  RealmStage, RealmVisibility, Region, StarterLocationOption, StoryArc, StoryArcCatalog,
} from '@wuyu/shared';
import { request } from '../net/index.ts';

export type MapRegion = Exclude<Region, 'global'>;

export interface AtlasEntry {
  id: string;
  region: Region;
  title: string;
  kind: string;
  summary: string;
  atmosphere?: string;
  names?: string[];
  hospitality?: string;
  landmarks?: string[];
  location?: string;
  quote?: string;
  fetchPlace?: boolean;
  place?: boolean;
}

function starter(place: StarterLocationOption): AtlasEntry {
  return {
    id: place.id, title: place.title, region: place.region, summary: place.summary, kind: '城坊',
    atmosphere: place.atmosphere, names: place.featuredNpcs.map(({ title }) => title),
    fetchPlace: place.verifiedInWorld, place: true,
  };
}

// No fifth character origin. These are the public foothills in WY-V07-GEO-002 and B07/S05.
export const kunlun = {
  id: 'zhongtian',
  nameZh: '中天',
  epithet: '昆仑天墟 · 问道原',
  summary: '昆仑天墟耸立巨陆正中，雪冠擎天而风候清和。春雪初融，问道原野花漫坡，白石坛旁常见寒门与大宗弟子并坐分饮雪茶。',
  places: ([
    ['kunlun_foothill_lamp_tea_post', '昆仑山麓青灯茶驿'],
    ['qinglian_ancient_steps_slope', '青莲古阶外坡'],
    ['kunlun_wenxinting_stele_terrace', '昆仑半山问心亭石刻坪'],
    ['wendaoyuan_white_terrace', '问道原五十年大典白石坛'],
  ] as const).map(([id, title]): AtlasEntry => ({
    id: 'loc.zhongtian.' + id, region: 'zhongtian', title, kind: '山麓', summary: '',
    fetchPlace: true, place: true,
  })),
} as const;

export function atlasCatalog(options: Pick<OpeningOptionsResponse, 'regions' | 'heroines'>) {
  const regions = [...options.regions.map(({ id, nameZh, epithet, summary, locations }) => ({
    id, nameZh, epithet, summary, places: locations.map(starter),
  })), kunlun];
  const places = regions.flatMap(({ places }) => places);
  // Full public character entries still contain relationship stages. Only opening cards are safe here.
  const people = options.heroines.map((person): AtlasEntry => ({
    id: person.id, title: person.title, kind: '初见', region: person.region, summary: person.publicHook,
    location: person.locationTitle, quote: person.firstLine,
  }));
  return { regions, places, people };
}

// Public geographical and encyclopaedic cards only. No character dossiers, event chains or editorial notes.
const labels = {
  location_city: '城坊', sect_force: '宗门', secret_realm: '秘境', canon_geo: '山川', canon_fac: '宗门',
  calendar_custom: '风俗', canon_cal: '节令', spirit_beast: '灵兽', herb_flora: '草木', material_ore: '矿石',
  pill_medicine: '丹药', currency_trade: '商贸', treasure_artifact: '器物', formation_array: '阵法',
  art_technique: '功法', talisman_puppet_gu: '奇门', natal_talent: '天赋', realm_tribulation: '境界',
  obsession_heart: '道心', law_cosmology: '法则', rumor_lore: '传闻',
} satisfies Partial<Record<CategoryCode, string>>;
const categories = Object.keys(labels) as Array<keyof typeof labels>;
const known = (value: CategoryCode): value is keyof typeof labels => Object.hasOwn(labels, value);

export function atlasVisibility(realm: RealmStage): RealmVisibility {
  // The engine allows the player's own rank and one rank ahead, clamped at 真仙.
  return realmVisibility(nextRealmStage(realm) ?? realm);
}

export function publicCard(entry: LoreGetResponse, cap: RealmVisibility): AtlasEntry | undefined {
  if (entry.status !== 'canon' || !known(entry.category) || !(entry.realm_visibility <= cap)) return;
  if (entry.profiles !== '*' && !entry.profiles.split(',').includes('narrator')) return;
  const card: AtlasEntry = {
    id: entry.id, title: entry.title, region: entry.region, kind: labels[entry.category],
    summary: entry.summary_compact, place: entry.category === 'location_city' || entry.category === 'canon_geo',
  };
  if (entry.category === 'location_city') {
    card.landmarks = entry.body_json.landmarks;
    card.hospitality = entry.body_json.hospitality;
  }
  return card;
}

export async function readEntry(id: string, cap: RealmVisibility, signal: AbortSignal, category?: CategoryCode) {
  if (!LoreIdSchema.safeParse(id).success) return;
  const card = await request<LoreGetResponse>('/api/lore/' + encodeURIComponent(id), { signal });
  if (card.id !== id || (category && card.category !== category)) return;
  const entry = publicCard(card, cap);
  // An untyped lookup is only used to open a place or locate the current scene.
  return category || entry?.place ? entry : undefined;
}

export async function searchEntries(query: string, cap: RealmVisibility, signal: AbortSignal, localIds: Set<string>) {
  const body: LoreSearchRequest = { query, filters: { categories, realmVisibilityMax: cap } };
  const hits = await request<LoreSearchResponse>('/api/lore/search', { method: 'POST', body, signal });
  const entries: AtlasEntry[] = [];
  let partial = false;
  // The search response only carries IDs. Limit fan-out and keep the server's ranking.
  const wanted = hits.filter(hit => hit.source === 'master' && known(hit.category) && !localIds.has(hit.id));
  for (let offset = 0; offset < wanted.length; offset += 4) {
    signal.throwIfAborted();
    const page = await Promise.allSettled(wanted.slice(offset, offset + 4).map(hit =>
      readEntry(hit.id, cap, signal, hit.category)));
    signal.throwIfAborted();
    for (const row of page) {
      if (row.status === 'rejected') partial = true;
      else if (row.value) entries.push(row.value);
    }
  }
  return { entries, partial };
}

export interface RegionStoryArcItem {
  arc: StoryArc;
  spine?: ActiveStorySpine | undefined;
}

export async function readAtlasStoryArcs(signal: AbortSignal, saveId?: string): Promise<StoryArcCatalog> {
  const path = saveId
    ? '/api/story-arcs?' + new URLSearchParams({ saveId }).toString()
    : '/api/story-arcs';
  const data = await request<unknown>(path, { signal });
  return StoryArcCatalogSchema.parse(data);
}

export function regionStoryArcs(catalog: StoryArcCatalog | undefined, regionId: MapRegion): RegionStoryArcItem[] {
  if (!catalog?.arcs.length) return [];
  const spineById = new Map((catalog.activeSpines ?? []).map((spine, idx) => [spine.arcId, { spine, idx }]));
  return catalog.arcs
    .filter((arc) => arc.regions.includes(regionId))
    .map((arc, order) => ({ arc, spine: spineById.get(arc.id)?.spine, rank: spineById.get(arc.id)?.idx ?? Number.MAX_SAFE_INTEGER, order }))
    .sort((a, b) => a.rank - b.rank || (a.arc.scope === 'regional' ? 0 : 1) - (b.arc.scope === 'regional' ? 0 : 1) || a.order - b.order)
    .map(({ arc, spine }) => (spine ? { arc, spine } : { arc }));
}

const ATLAS_ARC_SECRET_RE = /(?:content_secret|secretHint|secret_gate|affinity_hidden|已解锁里层[：:]?)/giu;

function cleanAtlasArcText(text: string): string {
  return text.replace(/\u2014+/gu, '，').replace(ATLAS_ARC_SECRET_RE, '').replace(/\s+/gu, ' ').trim();
}

export function entryStoryArcs(catalog: StoryArcCatalog | undefined, entryId: string): RegionStoryArcItem[] {
  if (!catalog?.arcs.length || !entryId) return [];
  const spineById = new Map((catalog.activeSpines ?? []).map((spine, idx) => [spine.arcId, { spine, idx }]));
  return catalog.arcs
    .filter((arc) =>
      arc.keyNpcIds.includes(entryId)
      || arc.factionIds.includes(entryId)
      || (arc.secretRealmIds?.includes(entryId) ?? false)
      || arc.acts.some((act) => act.entryIds.includes(entryId)))
    .map((arc, order) => ({
      arc: {
        ...arc,
        title: cleanAtlasArcText(arc.title),
        tone: cleanAtlasArcText(arc.tone),
        premise: cleanAtlasArcText(arc.premise),
        stakes: cleanAtlasArcText(arc.stakes),
      },
      spine: spineById.get(arc.id)?.spine,
      rank: spineById.get(arc.id)?.idx ?? Number.MAX_SAFE_INTEGER,
      order,
    }))
    .sort((a, b) => a.rank - b.rank || (a.arc.scope === 'regional' ? 0 : 1) - (b.arc.scope === 'regional' ? 0 : 1) || a.order - b.order)
    .map(({ arc, spine }) => (spine ? { arc, spine } : { arc }));
}
