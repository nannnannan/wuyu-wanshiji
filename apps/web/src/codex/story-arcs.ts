import {
  API_CONTRACTS,
  LoreGetResponseSchema,
  LoreIdSchema,
  StoryArcCatalogSchema,
  StoryArcRegionSchema,
  type ActiveStorySpine,
  type PublicCrisisTemplate,
  type StoryArc,
  type StoryArcCatalog,
  type StoryArcPhase,
  type StoryArcRegion,
  type StoryArcScope,
} from '@wuyu/shared';
import { request } from '../net/index.ts';
import { regionName } from '../ui/index.ts';

export const STORY_ARC_REGIONS = StoryArcRegionSchema.options;

export const STORY_ARC_PHASE_LABELS: Record<StoryArcPhase, string> = {
  rumor: '风起初兆',
  escalation: '局势激化',
  climax: '劫难高潮',
  aftermath: '余波清算',
};

export const STORY_ARC_SCOPE_LABELS: Record<StoryArcScope, string> = {
  regional: '一域风波',
  cross_domain: '五域跨疆',
};

export interface StoryArcFilter {
  q: string;
  region: StoryArcRegion | '';
  scope: StoryArcScope | '';
  onlyActive?: boolean;
}

export function storyArcRegionName(region: StoryArcRegion): string {
  return region === 'global' ? '五域跨疆' : regionName(region);
}

export function storyArcStamp(arc: StoryArc): string {
  if (arc.scope === 'cross_domain') return '跨';
  const primary = arc.regions[0] ?? 'global';
  return ({
    dongcang: '苍',
    xihuang: '荒',
    nanman: '蛮',
    beihai: '海',
    zhongtian: '天',
    waihai: '溟',
    global: '域',
  } as const)[primary] ?? '脉';
}

export function filterStoryArcs(
  arcs: readonly StoryArc[],
  filter: StoryArcFilter,
  activeSpines: readonly ActiveStorySpine[] = [],
): StoryArc[] {
  const needle = filter.q.trim().toLowerCase();
  const rankById = new Map(activeSpines.map((spine, idx) => [spine.arcId, idx]));
  const matched = arcs.filter((arc) => {
    if (filter.onlyActive && !rankById.has(arc.id)) return false;
    if (filter.region && !arc.regions.includes(filter.region)) return false;
    if (filter.scope && arc.scope !== filter.scope) return false;
    if (!needle) return true;
    const haystack = [
      arc.title,
      arc.tone,
      arc.premise,
      arc.stakes,
      ...arc.acts.flatMap((act) => [act.title, act.summary, act.triggerHint ?? '']),
    ].join('\n').toLowerCase();
    return haystack.includes(needle);
  });
  if (!rankById.size) return matched;
  return matched
    .map((arc, index) => ({ arc, index, rank: rankById.get(arc.id) ?? Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ arc }) => arc);
}

export async function readStoryArcCatalog(signal?: AbortSignal, saveId?: string): Promise<StoryArcCatalog> {
  const path = saveId
    ? '/api/story-arcs?' + new URLSearchParams({ saveId }).toString()
    : '/api/story-arcs';
  const data = await request<unknown>(path, { signal });
  return StoryArcCatalogSchema.parse(data);
}

export async function readStoryCrisisMap(signal?: AbortSignal): Promise<ReadonlyMap<string, PublicCrisisTemplate>> {
  const data = await request<unknown>('/api/crises/catalog', { signal });
  const rows = API_CONTRACTS['GET /api/crises/catalog'].response.parse(data);
  return new Map(rows.map((item) => [item.id, item]));
}

export interface ResolvedLoreRef {
  id: string;
  title: string;
}

export async function resolvePublicLoreTitles(
  ids: readonly string[],
  signal: AbortSignal,
): Promise<ReadonlyMap<string, ResolvedLoreRef>> {
  const unique = [...new Set(ids)].filter((id) => LoreIdSchema.safeParse(id).success);
  const resolved = new Map<string, ResolvedLoreRef>();
  for (let offset = 0; offset < unique.length && !signal.aborted; offset += 4) {
    await Promise.all(unique.slice(offset, offset + 4).map(async (id) => {
      try {
        const raw = await request<unknown>('/api/lore/' + encodeURIComponent(id), { signal });
        const parsed = LoreGetResponseSchema.safeParse(raw);
        if (!parsed.success) return;
        const entry = parsed.data;
        const permitted = entry.profiles === '*' || entry.profiles.split(',').includes('narrator');
        if (entry.status === 'canon' && permitted) {
          resolved.set(id, { id: entry.id, title: entry.title });
        }
      } catch {
        // Offline or missing entry falls back to graceful display.
      }
    }));
  }
  return resolved;
}
