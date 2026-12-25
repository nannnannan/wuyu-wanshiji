import type {
  CharacterDraft,
  MortalRegion,
  ObsessionPolarity,
  OpeningHeroineOption,
  OpeningOptionsResponse,
  PathTendency,
  Region,
  RolePosition,
  StoryArc,
  StoryArcCatalog,
  VillainStance,
} from '@wuyu/shared';
import { CharacterDraftSchema, PlayerPersonaSchema, StoryArcCatalogSchema, type PlayerPersona } from '@wuyu/shared';
import { request } from '../net/index.ts';
export { needsOpening } from '../net/index.ts';

export function selectMatches(heroines: OpeningHeroineOption[], filter: string, search: string) {
  const q = search.normalize('NFKC').replace(/\s/gu,'');
  return heroines.filter(h =>
    (filter === '' || (filter === 'featured' ? h.featured : h.region === filter)) &&
    (h.title + h.epithet + h.locationTitle + h.publicHook).replace(/\s/gu,'').includes(q));
}

export function rotate<T>(list: T[], first: number, count: number) {
  return Array.from({length: Math.min(list.length,count)}, (_,i) => list[(first + i + list.length) % list.length]!);
}

export function sample<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random()*items.length)]!;
}

export function rollName({randomPool}: OpeningOptionsResponse) {
  return sample(randomPool.surnames) + sample(randomPool.givenNames);
}

// Editable writing prompts for the player, never assertions about the world or an NPC.
export const inclinations: { id: ObsessionPolarity; title:string; note:string; prompts:string[] }[] = [
  { id:'positive',title:'正向',note:'守护 · 长情',prompts:[
    '我想活得比师父久些，给他送最后一程。',
    '等她从海上回来，我还要在这儿等她。',
    '我要在故乡留一处渡口，穷人也能过河。',
  ] },
  { id:'neutral',title:'中性',note:'求真 · 长生',prompts:[
    '我想活到下一次星河倒转，亲眼看个究竟。',
    '我只想知道，凡人这一生能把一招剑练到什么地步。',
    '我要走到五域的尽头，看看海那边还有什么。',
  ] },
  { id:'negative',title:'负向',note:'贪欲 · 复仇',prompts:[
    '我要亲手讨回那笔血债，谁来求情也没用。',
    '我要登上最高的位置，让从前发号施令的人跪下来听我说话。',
    '我想要长生，哪怕拿旁人的寿数来换。',
  ] },
];

export function allot(polarity:ObsessionPolarity, previous = '') {
  const choices = inclinations.find(p=>p.id===polarity)!.prompts;
  return sample(choices.filter(s=>s!==previous));
}

export type Draft = {
  persona?:PlayerPersona;
  name: string; obsession: string; role: RolePosition; path: PathTendency; custom: string;
  region: MortalRegion; location: string; gifts: string; past: string;
  polarity?: ObsessionPolarity;
  stance?: VillainStance | '';
};

export function fresh(options: OpeningOptionsResponse, woman: OpeningHeroineOption | null): Draft {
  const region = woman?.region ?? options.regions[0]!.id;
  return {
    name: rollName(options), role: 'wandering_folk', path: 'zhongli', custom: '', region,
    polarity:'neutral', stance:'', obsession:allot('neutral'), gifts:'', past:'',
    location: woman?.locationId ?? options.regions[0]!.defaultLocationId,
  };
}

export function describe(draft: Draft, woman: OpeningHeroineOption | null): CharacterDraft {
  const {name, obsession, role, path, custom, region, location, gifts, past} = draft;
  const persona=PlayerPersonaSchema.parse(draft.persona??{});
  return CharacterDraftSchema.parse({
    ...(Object.keys(persona).length?{persona}:{}),
    name: name.trim(), obsession: obsession.trim(), rolePosition: role, pathTendency: path,
    ...(draft.polarity ? {obsessionPolarity:draft.polarity} : {}),
    ...(draft.stance ? {villainStance:draft.stance} : {}),
    ...(role === 'custom' ? {customRoleLabel: custom.trim()} : {}),
    originRegion: woman?.region ?? region,
    ...(woman ? {openingHeroineId:woman.id} : {startingLocationId:location}),
    talents: gifts.split(/[，,、\n]/u).map(s => s.trim()).filter(Boolean),
    pastLifeRefs: past.trim() ? [past.trim()] : [],
  });
}

const SECRET_RE = /(?:content_secret|secretHint|secret_gate|affinity_hidden|已解锁里层[：:]?)/giu;

export function sanitizeOpeningArcText(text: string): string {
  return text.replace(/\u2014+/gu, '，').replace(SECRET_RE, '').replace(/\s+/gu, ' ').trim();
}

export function selectOpeningArcPreview(catalog: StoryArcCatalog, region: MortalRegion | Region, max = 3): StoryArc[] {
  return catalog.arcs
    .filter((arc) => arc.regions.includes(region))
    .sort((a, b) => (a.scope === 'regional' ? 0 : 1) - (b.scope === 'regional' ? 0 : 1))
    .slice(0, max)
    .map((arc) => ({
      ...arc,
      title: sanitizeOpeningArcText(arc.title),
      tone: sanitizeOpeningArcText(arc.tone),
      premise: sanitizeOpeningArcText(arc.premise),
      stakes: sanitizeOpeningArcText(arc.stakes),
    }));
}

export async function readRegionStoryPreview(region: MortalRegion | Region, signal: AbortSignal, max = 3): Promise<StoryArc[]> {
  const data = await request<unknown>('/api/story-arcs?' + new URLSearchParams({ region }).toString(), { signal });
  const parsed = StoryArcCatalogSchema.parse(data);
  return selectOpeningArcPreview(parsed, region, max);
}
