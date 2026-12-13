import type { CharacterDraft, OpeningHeroineOption, OpeningOptionsResponse, RolePosition, PathTendency, MortalRegion } from '@wuyu/shared';
import { CharacterDraftSchema, TreeSliceSchema } from '@wuyu/shared';

// Only a single empty starting node proves that another opening is needed.
// An incomplete tree or an older server response is not permission to generate again.
export function needsOpening(tree:unknown) {
  const parsed = TreeSliceSchema.safeParse(tree);
  if (!parsed.success || parsed.data.truncated || parsed.data.nodes.length !== 1) return false;
  const first = parsed.data.nodes[0]!;
  return first.role === 'system_note' && first.parentId === null && !first.content.trim() && first.id === parsed.data.activeHead;
}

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

export function allot(options: OpeningOptionsResponse, region: MortalRegion, role: RolePosition, path: PathTendency) {
  const list = options.randomPool.obsessions;
  const regional = list.filter(h => h.region === region);
  const ideal = regional.filter(h => h.rolePosition === role || h.pathTendency === path);
  return sample(ideal.length ? ideal : regional.length ? regional : list).text;
}

export type Draft = {
  name: string; obsession: string; role: RolePosition; path: PathTendency; custom: string;
  region: MortalRegion; location: string; gifts: string; past: string;
};

export function fresh(options: OpeningOptionsResponse, woman: OpeningHeroineOption | null): Draft {
  const region = woman?.region ?? options.regions[0]!.id;
  return {
    name: rollName(options), role: 'wandering_folk', path: 'zhongli', custom: '', region,
    obsession: allot(options,region,'wandering_folk','zhongli'), gifts: '', past: '',
    location: woman?.locationId ?? options.regions[0]!.defaultLocationId,
  };
}

export function describe(draft: Draft, woman: OpeningHeroineOption | null): CharacterDraft {
  const {name, obsession, role, path, custom, region, location, gifts, past} = draft;
  return CharacterDraftSchema.parse({
    name: name.trim(), obsession: obsession.trim(), rolePosition: role, pathTendency: path,
    ...(role === 'custom' ? {customRoleLabel: custom.trim()} : {}),
    originRegion: woman?.region ?? region,
    ...(woman ? {openingHeroineId:woman.id} : {startingLocationId:location}),
    talents: gifts.split(/[，,、\n]/u).map(s => s.trim()).filter(Boolean),
    pastLifeRefs: past.trim() ? [past.trim()] : [],
  });
}
