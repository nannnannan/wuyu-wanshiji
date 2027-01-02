import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  PublicStoryArcCatalogItemSchema, PublicStoryArcTemplateSchema, realmRank, SaveStoryArcSchema, SaveStoryArcStateSchema,
  StoryArcStatusSchema, StoryArcTemplateSchema, StoryBranchStanceSchema,
} from '@wuyu/shared';
import type {
  DeltaOp, FlagValue, PublicStoryArcCatalogItem, PublicStoryArcTemplate, SaveStoryArc, SaveStoryArcState,
  StateSnapshot, StoryArcCatalogQuery, StoryArcPatch, StoryArcStatus, StoryBranchStance,
} from '@wuyu/shared';
import { WORKSPACE_ROOT } from '../../infra/paths/index.ts';
import type { LoreView } from '../lore/read/index.ts';

export const STORY_ARC_FLAG_PREFIX = 'story_arc.';
const DEFAULT_SPINES_PATH = join(WORKSPACE_ROOT, 'content', 'story-arcs', 'v4-story-spines.json');

const PHASE_LABELS = {
  qi: '起 · 烟火微澜',
  cheng: '承 · 暗潮试锋',
  zhuan: '转 · 血火抉择',
  he: '合 · 因果余韵',
} as const;

const STANCE_LABELS: Record<StoryBranchStance, string> = {
  warmth: '温情守护',
  pragmatic: '权衡谋定',
  ruthless: '狠辣夺利',
  drift: '抽身旁观',
};

export function storyArcFlagKey(arcId: string, field: 'status' | 'stage' | 'stance' | 'note' | 'pinned' | 'year'): string {
  return `${STORY_ARC_FLAG_PREFIX}${arcId}.${field}`;
}

export interface StoredArcProgress {
  readonly explicit: boolean;
  readonly status: StoryArcStatus;
  readonly stage: number;
  readonly pinned: boolean;
  readonly stance: StoryBranchStance | null;
  readonly note: string | null;
  readonly updatedYear: number | null;
}

export function readStoredArcProgress(flags: Readonly<Record<string, FlagValue>>, arcId: string): StoredArcProgress {
  const rawStatus = flags[storyArcFlagKey(arcId, 'status')];
  const rawStage = flags[storyArcFlagKey(arcId, 'stage')];
  const rawStance = flags[storyArcFlagKey(arcId, 'stance')];
  const rawNote = flags[storyArcFlagKey(arcId, 'note')];
  const rawPinned = flags[storyArcFlagKey(arcId, 'pinned')];
  const rawYear = flags[storyArcFlagKey(arcId, 'year')];

  const parsedStatus = StoryArcStatusSchema.safeParse(rawStatus);
  const status: StoryArcStatus = parsedStatus.success ? parsedStatus.data : 'dormant';
  const stageNum = typeof rawStage === 'number' && Number.isInteger(rawStage) ? Math.max(0, Math.min(4, rawStage)) : 0;
  const stage = status === 'resolved' ? 4 : status === 'active' ? Math.max(1, stageNum) : stageNum;
  const parsedStance = StoryBranchStanceSchema.safeParse(rawStance);
  const stance = parsedStance.success ? parsedStance.data : null;
  const note = typeof rawNote === 'string' && rawNote.trim().length > 0 ? rawNote.trim().slice(0, 240) : null;
  const pinned = rawPinned === true;
  const updatedYear = typeof rawYear === 'number' && Number.isInteger(rawYear) && rawYear > 0 ? rawYear : null;

  return { explicit: parsedStatus.success, status, stage, pinned, stance, note, updatedYear };
}

/**
 * Loads the V4.0 story-spine catalog and strictly strips `secretUndercurrent` at the read boundary.
 * Never returns raw private fields across public HTTP, UI, or Narrator surfaces.
 */
export function loadStoryArcCatalog(raw?: unknown): PublicStoryArcTemplate[] {
  let source = raw;
  if (source === undefined) {
    if (!existsSync(DEFAULT_SPINES_PATH)) return [];
    const parsed: unknown = JSON.parse(readFileSync(DEFAULT_SPINES_PATH, 'utf8').replace(/^\uFEFF/u, ''));
    source = Array.isArray(parsed) ? parsed : (parsed as { spines?: unknown })?.spines ?? [];
  }
  const templates = new Map<string, PublicStoryArcTemplate>();
  for (const item of z.array(StoryArcTemplateSchema).parse(source)) {
    const { secretUndercurrent: _private, ...publicFields } = item;
    if (templates.has(publicFields.id)) throw new Error('Duplicate story arc id: ' + publicFields.id);
    templates.set(publicFields.id, PublicStoryArcTemplateSchema.parse(publicFields));
  }
  return [...templates.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

let cachedCatalog: { mtimeMs: number; items: PublicStoryArcTemplate[] } | undefined;

export function readDefaultStoryArcCatalog(): readonly PublicStoryArcTemplate[] {
  if (!existsSync(DEFAULT_SPINES_PATH)) return [];
  if (!cachedCatalog) {
    cachedCatalog = { mtimeMs: 0, items: loadStoryArcCatalog() };
  }
  return cachedCatalog.items;
}

export function clearStoryArcCatalogCache(): void {
  cachedCatalog = undefined;
}

export function matchesStoryArcCatalog(item: PublicStoryArcTemplate, query: StoryArcCatalogQuery): boolean {
  return (!query.region || item.region === 'global' || item.region === query.region)
    && (!query.realm || (realmRank(item.realmRange.min) <= realmRank(query.realm) && realmRank(query.realm) <= realmRank(item.realmRange.max)));
}

export function toCatalogItem(item: PublicStoryArcTemplate): PublicStoryArcCatalogItem {
  return PublicStoryArcCatalogItemSchema.parse({
    id: item.id,
    title: item.title,
    region: item.region,
    ...(item.subRegion ? { subRegion: item.subRegion } : {}),
    realmRange: item.realmRange,
    theme: item.theme,
    warmthCore: item.warmthCore,
    darkEdge: item.darkEdge,
    anchorIds: item.anchorIds,
    linkedCrisisIds: item.linkedCrisisIds,
    openingAct: item.acts[0]!,
    actCount: 4,
  });
}

export function projectSingleStoryArc(
  template: PublicStoryArcTemplate,
  state: StateSnapshot,
  flags: Readonly<Record<string, FlagValue>>,
  activeCrisisTemplateIds: ReadonlySet<string>,
  lore?: Pick<LoreView, 'get'>,
): SaveStoryArc {
  const stored = readStoredArcProgress(flags, template.id);
  const regionMatch = template.region === 'global' || template.region === state.scene.region;
  const realmMatch = realmRank(template.realmRange.min) <= realmRank(state.player.realm)
    && realmRank(state.player.realm) <= realmRank(template.realmRange.max);
  const crisisActive = template.linkedCrisisIds.some((id) => activeCrisisTemplateIds.has(id));

  // Auto-discover local Turn-0 or active-crisis arcs as `noticed` without mutating legacy saves.
  const status: StoryArcStatus = stored.explicit
    ? stored.status
    : (crisisActive || (template.region === state.scene.region && realmMatch)) ? 'noticed' : 'dormant';
  const stage = status === 'resolved' ? 4 : status === 'active' ? Math.max(1, stored.stage) : 0;
  const visibleCount = status === 'resolved' ? 4 : Math.max(1, stage);
  const visibleActs = template.acts.slice(0, visibleCount);
  const finalEcho = status === 'resolved' ? template.echoes[stored.stance ?? 'warmth'] : null;

  const anchors = template.anchorIds.map((id) => {
    const entry = lore?.get(id);
    return {
      id,
      title: entry?.title ?? id,
      category: entry?.category ?? 'canon',
    };
  });

  return SaveStoryArcSchema.parse({
    id: template.id,
    title: template.title,
    region: template.region,
    ...(template.subRegion ? { subRegion: template.subRegion } : {}),
    realmRange: template.realmRange,
    theme: template.theme,
    warmthCore: template.warmthCore,
    darkEdge: template.darkEdge,
    status,
    stage,
    pinned: status === 'active' && stored.pinned,
    stance: stored.stance,
    note: stored.note,
    updatedYear: stored.updatedYear,
    linkedCrisisIds: template.linkedCrisisIds,
    anchors,
    visibleActs,
    finalEcho,
    regionMatch,
    realmMatch,
    crisisActive,
  });
}

export function projectSaveStoryArcs(
  catalog: readonly PublicStoryArcTemplate[],
  state: StateSnapshot,
  flags: Readonly<Record<string, FlagValue>>,
  activeCrisisTemplateIds: ReadonlySet<string>,
  lore?: Pick<LoreView, 'get'>,
): SaveStoryArcState {
  const projected = catalog.map((item) => projectSingleStoryArc(item, state, flags, activeCrisisTemplateIds, lore));
  const byRelevance = (a: SaveStoryArc, b: SaveStoryArc) =>
    Number(b.pinned) - Number(a.pinned)
    || Number(b.crisisActive) - Number(a.crisisActive)
    || Number(b.regionMatch && b.region !== 'global') - Number(a.regionMatch && a.region !== 'global')
    || Number(b.realmMatch) - Number(a.realmMatch)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  return SaveStoryArcStateSchema.parse({
    region: state.scene.region,
    realm: state.player.realm,
    active: projected.filter((item) => item.status === 'active').sort(byRelevance),
    noticed: projected.filter((item) => item.status === 'noticed').sort(byRelevance),
    dormant: projected.filter((item) => item.status === 'dormant').sort(byRelevance),
    resolved: projected.filter((item) => item.status === 'resolved').sort((a, b) =>
      (b.updatedYear ?? 0) - (a.updatedYear ?? 0) || (a.id < b.id ? -1 : 1)),
    totalCatalog: catalog.length,
  });
}

export type PlannedArcTransition =
  | { readonly ok: true; readonly ops: readonly Extract<DeltaOp, { op: 'flag.set' }>[] }
  | { readonly ok: false; readonly reason: string };

/** Pure state-machine planner emitting branch-scoped `flag.set` DeltaOps for ledger-writer. */
export function planStoryArcTransition(
  template: PublicStoryArcTemplate,
  flags: Readonly<Record<string, FlagValue>>,
  patch: StoryArcPatch,
  currentYear: number,
): PlannedArcTransition {
  const current = readStoredArcProgress(flags, template.id);
  const ops: Extract<DeltaOp, { op: 'flag.set' }>[] = [];
  const set = (field: 'status' | 'stage' | 'stance' | 'note' | 'pinned' | 'year', value: FlagValue) => {
    ops.push({ op: 'flag.set', key: storyArcFlagKey(template.id, field), value });
  };

  switch (patch.action) {
    case 'notice':
      if (current.status === 'active' || current.status === 'resolved') {
        return { ok: false, reason: 'arc_already_progressed' };
      }
      set('status', 'noticed');
      set('stage', 0);
      set('year', currentYear);
      break;
    case 'activate':
      if (current.status === 'resolved') return { ok: false, reason: 'arc_already_resolved' };
      set('status', 'active');
      set('stage', Math.max(1, current.stage));
      set('pinned', true);
      set('year', currentYear);
      break;
    case 'advance':
      if (current.status !== 'active') return { ok: false, reason: 'arc_not_active' };
      if (current.stage >= 4) return { ok: false, reason: 'arc_at_final_act' };
      set('status', 'active');
      set('stage', current.stage + 1);
      set('year', currentYear);
      break;
    case 'resolve':
      if (current.status !== 'active') return { ok: false, reason: 'arc_not_active' };
      set('status', 'resolved');
      set('stage', 4);
      set('pinned', false);
      set('stance', patch.stance ?? current.stance ?? 'warmth');
      set('year', currentYear);
      break;
    case 'pin':
      if (current.status === 'resolved') return { ok: false, reason: 'arc_already_resolved' };
      set('status', 'active');
      set('stage', Math.max(1, current.stage));
      set('pinned', true);
      set('year', currentYear);
      break;
    case 'unpin':
      if (current.status !== 'active') return { ok: false, reason: 'arc_not_active' };
      set('pinned', false);
      set('year', currentYear);
      break;
    case 'record':
      if (current.status !== 'active' && current.status !== 'resolved') return { ok: false, reason: 'arc_not_active' };
      if (!patch.stance && !patch.note) return { ok: false, reason: 'empty_record_patch' };
      set('year', currentYear);
      break;
  }

  if (patch.stance && patch.action !== 'resolve') set('stance', patch.stance);
  if (patch.note) set('note', patch.note.trim());
  return { ok: true, ops };
}

/**
 * Returns the current act's canonical anchor IDs for explicitly active story arcs.
 * Returns `[]` when no `story_arc.*` flags exist so legacy tests stay byte-identical.
 */
export function activeStoryArcAnchorIds(
  catalog: readonly PublicStoryArcTemplate[],
  flags: Readonly<Record<string, FlagValue>>,
): string[] {
  if (!catalog.length) return [];
  const hasAny = Object.keys(flags).some((key) => key.startsWith(STORY_ARC_FLAG_PREFIX));
  if (!hasAny) return [];
  const refs = new Set<string>();
  for (const template of catalog) {
    const progress = readStoredArcProgress(flags, template.id);
    if (!progress.explicit || progress.status !== 'active') continue;
    const act = template.acts[Math.max(0, Math.min(3, progress.stage - 1))];
    if (!act) continue;
    for (const id of act.activeAnchorIds) refs.add(id);
  }
  return [...refs];
}

/**
 * Renders a concise, strictly spoiler-free prompt slice of up to 2 explicitly active/pinned story arcs
 * for Narrator context injection. Never leaks unreached future acts or `secretUndercurrent`.
 */
export function formatActiveStoryArcPrompt(
  catalog: readonly PublicStoryArcTemplate[],
  flags: Readonly<Record<string, FlagValue>>,
  lore?: Pick<LoreView, 'get'>,
): string {
  if (!catalog.length) return '';
  const hasAny = Object.keys(flags).some((key) => key.startsWith(STORY_ARC_FLAG_PREFIX));
  if (!hasAny) return '';
  const active: Array<{ template: PublicStoryArcTemplate; progress: StoredArcProgress }> = [];
  for (const template of catalog) {
    const progress = readStoredArcProgress(flags, template.id);
    if (progress.explicit && progress.status === 'active') active.push({ template, progress });
  }
  if (!active.length) return '';
  active.sort((a, b) => Number(b.progress.pinned) - Number(a.progress.pinned) || (a.template.id < b.template.id ? -1 : 1));

  const lines: string[] = ['【山海纪事·当前脉络（仅作当下可感知背景，严禁剧透未至后幕）】'];
  for (const { template, progress } of active.slice(0, 2)) {
    const act = template.acts[Math.max(0, Math.min(3, progress.stage - 1))]!;
    const anchorNames = act.activeAnchorIds.map((id) => lore?.get(id)?.title ?? id).join('、');
    const stanceText = progress.stance ? '｜倾向：' + STANCE_LABELS[progress.stance] : '';
    const noteText = progress.note ? '｜手记：' + progress.note : '';
    lines.push(
      `· 《${template.title}》第${act.stage}/4幕（${PHASE_LABELS[act.phase]} · ${act.title}${stanceText}${noteText}）`,
      `  当下征兆：${act.publicOmen}`,
      `  真实代价：${act.stakes}`,
      `  涉事锚点：${anchorNames}`,
    );
  }
  return lines.join('\n') + '\n';
}
