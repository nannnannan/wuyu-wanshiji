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
  crisisType?: '' | 'periodic' | 'irregular';
}

const SECRET_MARKER_RE = /(?:content_secret|secretHint|secret_gate|affinity_hidden|已解锁里层[：:]?|<\|(?:system|assistant)[^>]*\|?>)/giu;

export function sanitizePublicExcerpt(value: string): string {
  return value
    .replace(/\u2014+/gu, '，')
    .replace(SECRET_MARKER_RE, '')
    .replace(/\s+/gu, ' ')
    .trim();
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

export function matchesCrisisType(
  arc: StoryArc,
  crisisType: '' | 'periodic' | 'irregular' | undefined,
  crises?: ReadonlyMap<string, PublicCrisisTemplate>,
): boolean {
  if (!crisisType) return true;
  return arc.relatedCrisisIds.some((id) => {
    const resolved = crises?.get(id)?.poolType ?? (id.startsWith('p-') ? 'periodic' : id.startsWith('i-') ? 'irregular' : undefined);
    return resolved === crisisType;
  });
}

export interface StoryArcCatalogProgress {
  totalArcs: number;
  activeArcCount: number;
  advancedStages: number;
  maxStage: number;
  totalCrisisCount: number;
  activeCrisisCount: number;
  hottestArcId?: string | undefined;
  hottestArcTitle?: string | undefined;
}

export function summarizeStoryArcProgress(
  arcs: readonly StoryArc[],
  activeSpines: readonly ActiveStorySpine[] = [],
  crises?: ReadonlyMap<string, PublicCrisisTemplate>,
): StoryArcCatalogProgress {
  const byId = new Map(arcs.map((a) => [a.id, a]));
  const totalCrisisIds = new Set(arcs.flatMap((a) => a.relatedCrisisIds));
  const activeCrisisIds = new Set<string>();
  let advancedStages = 0;
  let maxStage = 0;
  let hottest: ActiveStorySpine | undefined;

  for (const spine of activeSpines) {
    advancedStages += spine.currentStage;
    if (spine.currentStage > maxStage) {
      maxStage = spine.currentStage;
      hottest = spine;
    } else if (!hottest) {
      hottest = spine;
    }
    const arc = byId.get(spine.arcId);
    for (const cid of arc?.relatedCrisisIds ?? []) activeCrisisIds.add(cid);
    for (const m of spine.matchedBy) {
      if (m.startsWith('crisis:')) activeCrisisIds.add(m.slice(7));
    }
  }

  return {
    totalArcs: arcs.length,
    activeArcCount: activeSpines.length,
    advancedStages,
    maxStage,
    totalCrisisCount: Math.max(totalCrisisIds.size, crises?.size ?? 0),
    activeCrisisCount: activeCrisisIds.size,
    ...(hottest ? { hottestArcId: hottest.arcId, hottestArcTitle: sanitizePublicExcerpt(hottest.title) } : {}),
  };
}

export function collectStoryArcAnchorIds(arcs: readonly StoryArc[]): string[] {
  return [...new Set(arcs.flatMap((a) => [...a.keyNpcIds, ...a.factionIds, ...(a.secretRealmIds ?? [])]))];
}

export function findLinkedStoryArcsForLore(arcs: readonly StoryArc[], loreId: string): StoryArc[] {
  if (!loreId) return [];
  return arcs.filter((arc) =>
    arc.keyNpcIds.includes(loreId)
    || arc.factionIds.includes(loreId)
    || (arc.secretRealmIds?.includes(loreId) ?? false)
    || arc.acts.some((act) => act.entryIds.includes(loreId)),
  );
}

export function filterStoryArcs(
  arcs: readonly StoryArc[],
  filter: StoryArcFilter,
  activeSpines: readonly ActiveStorySpine[] = [],
  crises?: ReadonlyMap<string, PublicCrisisTemplate>,
  loreTitles?: ReadonlyMap<string, ResolvedLoreRef>,
): StoryArc[] {
  const needle = filter.q.trim().toLowerCase();
  const rankById = new Map(activeSpines.map((spine, idx) => [spine.arcId, idx]));
  const matched = arcs.filter((arc) => {
    if (filter.onlyActive && !rankById.has(arc.id)) return false;
    if (filter.region && !arc.regions.includes(filter.region)) return false;
    if (filter.scope && arc.scope !== filter.scope) return false;
    if (filter.crisisType && !matchesCrisisType(arc, filter.crisisType, crises)) return false;
    if (!needle) return true;
    const anchorNames = [
      ...arc.keyNpcIds,
      ...arc.factionIds,
      ...(arc.secretRealmIds ?? []),
    ].flatMap((id) => {
      const title = loreTitles?.get(id)?.title;
      return title ? [id, title] : [id];
    });
    const crisisNames = arc.relatedCrisisIds.flatMap((cid) => {
      const c = crises?.get(cid);
      return c ? [cid, c.title, c.category] : [cid];
    });
    const actEntryTitles = arc.acts.flatMap((act) =>
      act.entryIds.flatMap((eid) => {
        const title = loreTitles?.get(eid)?.title;
        return title ? [eid, title] : [eid];
      }),
    );
    const haystack = [
      arc.title,
      arc.tone,
      arc.premise,
      arc.stakes,
      ...arc.regions,
      ...arc.regions.map(storyArcRegionName),
      ...anchorNames,
      ...crisisNames,
      ...actEntryTitles,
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

export function formatStoryArcChronicleMarkdown(
  arc: StoryArc,
  activeState?: ActiveStorySpine,
  options?: {
    crises?: ReadonlyMap<string, PublicCrisisTemplate>;
    loreTitles?: ReadonlyMap<string, ResolvedLoreRef>;
  },
): string {
  const clean = sanitizePublicExcerpt;
  const lines: string[] = [
    `# 《${clean(arc.title)}》`,
    '',
    `> 格局：${STORY_ARC_SCOPE_LABELS[arc.scope]} ｜ 地域：${arc.regions.map(storyArcRegionName).join(' · ')} ｜ 基调：${clean(arc.tone)}`,
    '',
  ];
  if (activeState) {
    lines.push(`- **当前入局**：第 ${activeState.currentStage} 幕 · ${STORY_ARC_PHASE_LABELS[activeState.currentPhase]}（${clean(activeState.currentActTitle)}）`);
    if (activeState.nextActTitle) {
      lines.push(`- **后续动向**：${clean(activeState.nextActTitle)}${activeState.nextActHint ? `（${clean(activeState.nextActHint)}）` : ''}`);
    }
  }
  lines.push(`- **主线缘起**：${clean(arc.premise)}`);
  lines.push(`- **势局代价**：${clean(arc.stakes)}`);
  lines.push('', '## 四幕因果脉络');

  const sortedActs = [...arc.acts].sort((a, b) => a.stage - b.stage);
  for (const act of sortedActs) {
    const marker = activeState?.currentStage === act.stage ? '（当前所处）' : '';
    lines.push('', `### 第 ${act.stage} 幕 · ${STORY_ARC_PHASE_LABELS[act.phase]}｜${clean(act.title)}${marker}`);
    lines.push(clean(act.summary));
    if (act.triggerHint) lines.push(`- 触发机缘：${clean(act.triggerHint)}`);
    const resolvedEntries = act.entryIds
      .map((id) => options?.loreTitles?.get(id)?.title)
      .filter((title): title is string => !!title)
      .map(clean);
    if (resolvedEntries.length) {
      lines.push(`- 已见卷宗：${resolvedEntries.join('、')}`);
    }
  }

  if (arc.relatedCrisisIds.length) {
    lines.push('', '## 关联危机');
    for (const crisisId of arc.relatedCrisisIds) {
      const crisis = options?.crises?.get(crisisId);
      if (crisis) {
        const kind = crisis.poolType === 'periodic' ? '定期劫数' : '不定期变局';
        lines.push(`- ${clean(crisis.title)}（${kind}）`);
      } else {
        const fallback = crisisId.startsWith('p-') ? '定期劫数' : crisisId.startsWith('i-') ? '不定期变局' : '关联危机';
        lines.push(`- ${clean(crisisId)}（${fallback}）`);
      }
    }
  }

  return lines.join('\n').replace(/\u2014+/gu, '，');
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
