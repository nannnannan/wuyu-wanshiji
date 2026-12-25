import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  ActiveStorySpineSchema, StoryArcCatalogSchema,
} from '@wuyu/shared';
import type {
  ActiveStorySpine, StoryArc, StoryArcAct, StoryArcCatalog, StoryArcPhase, StoryArcRegion,
} from '@wuyu/shared';

const EMPTY_CATALOG: StoryArcCatalog = { schemaVersion: 1, updatedAt: '', arcs: [] };
const SECRET_FIELD_MARKER_RE = /(?:content_secret|secretHint|secret_gate|affinity_hidden|已解锁里层[：:]?|<\|(?:system|assistant)[^>]*\|?>)/giu;

const PHASE_LABELS: Record<StoryArcPhase, string> = {
  rumor: '风起初兆',
  escalation: '局势激化',
  climax: '劫难高潮',
  aftermath: '余波清算',
};

export function sanitizePublicStoryText(value: string): string {
  return value
    .replace(/\u2014+/gu, '，')
    .replace(SECRET_FIELD_MARKER_RE, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function clipPoints(text: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  const points = [...text];
  if (points.length <= maxChars && text.length <= maxChars) return text;
  if (maxChars === 1) return points[0]!.length <= 1 ? points[0]! : '';
  let end = Math.min(points.length, maxChars - 1);
  while (end > 0 && points.slice(0, end).join('').length + 1 > maxChars) end--;
  return end > 0 ? points.slice(0, end).join('') + '…' : '';
}

function resolveCatalogPath(contentRoot: string): string | undefined {
  if (contentRoot.endsWith('.json') && existsSync(contentRoot)) return contentRoot;
  const direct = join(contentRoot, 'story-arcs', 'arcs.json');
  if (existsSync(direct)) return direct;
  if (basename(contentRoot) !== 'content') {
    const nested = join(contentRoot, 'content', 'story-arcs', 'arcs.json');
    if (existsSync(nested)) return nested;
  }
  return undefined;
}

export function loadStoryArcCatalog(contentRoot: string): StoryArcCatalog {
  const file = resolveCatalogPath(contentRoot);
  if (!file) return { ...EMPTY_CATALOG, arcs: [] };
  const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/u, '');
  return StoryArcCatalogSchema.parse(JSON.parse(raw) as unknown);
}

export interface StoryArcIndex {
  readonly catalog: StoryArcCatalog;
  readonly byId: ReadonlyMap<string, StoryArc>;
  readonly byCrisis: ReadonlyMap<string, readonly StoryArc[]>;
  readonly byNpc: ReadonlyMap<string, readonly StoryArc[]>;
  readonly byFaction: ReadonlyMap<string, readonly StoryArc[]>;
  readonly byEntry: ReadonlyMap<string, readonly StoryArc[]>;
  readonly bySecretRealm: ReadonlyMap<string, readonly StoryArc[]>;
  readonly byRegion: ReadonlyMap<string, readonly StoryArc[]>;
}

function appendUniqueArc(map: Map<string, StoryArc[]>, key: string, arc: StoryArc): void {
  if (!key) return;
  const list = map.get(key);
  if (!list) {
    map.set(key, [arc]);
    return;
  }
  if (!list.includes(arc)) list.push(arc);
}

export function buildStoryArcIndex(catalog: StoryArcCatalog): StoryArcIndex {
  const validated = StoryArcCatalogSchema.parse(catalog);
  const byId = new Map<string, StoryArc>();
  const byCrisis = new Map<string, StoryArc[]>();
  const byNpc = new Map<string, StoryArc[]>();
  const byFaction = new Map<string, StoryArc[]>();
  const byEntry = new Map<string, StoryArc[]>();
  const bySecretRealm = new Map<string, StoryArc[]>();
  const byRegion = new Map<string, StoryArc[]>();

  for (const arc of validated.arcs) {
    byId.set(arc.id, arc);
    for (const crisisId of arc.relatedCrisisIds) appendUniqueArc(byCrisis, crisisId, arc);
    for (const npcId of arc.keyNpcIds) appendUniqueArc(byNpc, npcId, arc);
    for (const factionId of arc.factionIds) appendUniqueArc(byFaction, factionId, arc);
    for (const realmId of arc.secretRealmIds ?? []) appendUniqueArc(bySecretRealm, realmId, arc);
    for (const region of arc.regions) appendUniqueArc(byRegion, region, arc);
    for (const act of arc.acts) {
      for (const entryId of act.entryIds) appendUniqueArc(byEntry, entryId, arc);
    }
  }

  return {
    catalog: validated,
    byId,
    byCrisis,
    byNpc,
    byFaction,
    byEntry,
    bySecretRealm,
    byRegion,
  };
}

export interface StoryArcQuery {
  region?: StoryArcRegion | string;
  activeCrisisIds?: readonly string[];
  activeFortuneRefs?: readonly string[];
  actorIds?: readonly string[];
  recentLoreIds?: readonly string[];
  actSignalIds?: readonly string[];
  factionIds?: readonly string[];
  maxSpines?: number;
  maxBoostIds?: number;
}

export interface StoryArcResolution {
  spines: ActiveStorySpine[];
  boostEntryIds: string[];
}

function inferCurrentAct(
  arc: StoryArc,
  matchedCrises: readonly string[],
  actSignals: ReadonlySet<string>,
): { currentAct: StoryArcAct; nextAct: StoryArcAct | undefined } {
  const acts = [...arc.acts].sort((a, b) => a.stage - b.stage);
  let currentAct: StoryArcAct | undefined;
  if (matchedCrises.length > 0) {
    currentAct = acts.find((act) => act.phase === 'climax')
      ?? acts.find((act) => act.stage === 3)
      ?? acts.at(-1);
  } else {
    currentAct = acts.find((act) => (act.stage === 4 || act.phase === 'aftermath')
      && act.entryIds.some((id) => actSignals.has(id)))
      ?? acts.find((act) => (act.stage === 3 || act.phase === 'climax')
        && act.entryIds.some((id) => actSignals.has(id)))
      ?? acts.find((act) => (act.stage === 2 || act.phase === 'escalation')
        && act.entryIds.some((id) => actSignals.has(id)))
      ?? acts.find((act) => act.phase === 'rumor')
      ?? acts.find((act) => act.stage === 1)
      ?? acts[0];
  }
  const chosen = currentAct!;
  const index = acts.indexOf(chosen);
  const nextAct = index >= 0 && index + 1 < acts.length ? acts[index + 1] : undefined;
  return { currentAct: chosen, nextAct };
}

function sharesRegion(a: StoryArc, b: StoryArc, queryRegion?: string): boolean {
  if (queryRegion) {
    return (b.regions.includes(queryRegion as StoryArcRegion) || b.regions.includes('global'))
      && (a.regions.includes(queryRegion as StoryArcRegion) || a.regions.includes('global'));
  }
  return b.regions.some((region) => region === 'global' || a.regions.includes(region));
}

export function resolveActiveStorySpines(index: StoryArcIndex, query: StoryArcQuery): StoryArcResolution {
  const maxSpines = Math.max(0, Math.floor(query.maxSpines ?? 2));
  const maxBoostIds = Math.max(0, Math.floor(query.maxBoostIds ?? 12));
  if (maxSpines === 0 || index.byId.size === 0) {
    return { spines: [], boostEntryIds: [] };
  }

  const region = query.region;
  const activeCrisisSet = new Set(query.activeCrisisIds ?? []);
  const fortuneSet = new Set(query.activeFortuneRefs ?? []);
  const actorSet = new Set(query.actorIds ?? []);
  const recentSet = new Set(query.recentLoreIds ?? []);
  const factionSignalSet = new Set([...(query.factionIds ?? []), ...recentSet, ...fortuneSet, ...actorSet]);
  const directSignalSet = new Set([...actorSet, ...recentSet, ...fortuneSet]);

  const candidateSet = new Set<StoryArc>();
  const addAll = (list: readonly StoryArc[] | undefined) => {
    if (!list) return;
    for (const arc of list) candidateSet.add(arc);
  };
  for (const crisisId of activeCrisisSet) addAll(index.byCrisis.get(crisisId));
  for (const id of directSignalSet) {
    addAll(index.byNpc.get(id));
    addAll(index.byEntry.get(id));
    addAll(index.bySecretRealm.get(id));
    const directArc = index.byId.get(id);
    if (directArc) candidateSet.add(directArc);
  }
  for (const id of factionSignalSet) {
    addAll(index.byFaction.get(id));
    addAll(index.bySecretRealm.get(id));
  }
  if (region) {
    addAll(index.byRegion.get(region));
    addAll(index.byRegion.get('global'));
  }

  // Expand candidate pool with same-region cross-arc links from matched candidates.
  for (const arc of [...candidateSet]) {
    for (const linkedId of arc.crossArcLinks ?? []) {
      const target = index.byId.get(linkedId);
      if (target && sharesRegion(arc, target, region)) candidateSet.add(target);
    }
  }

  interface ScoredArc {
    arc: StoryArc;
    score: number;
    hasContentHit: boolean;
    crisisHits: string[];
    directHits: number;
    matchedBy: string[];
  }

  const scored = new Map<string, ScoredArc>();
  for (const arc of candidateSet) {
    const matchedBy: string[] = [];
    const crisisHits = arc.relatedCrisisIds.filter((id) => activeCrisisSet.has(id));
    for (const id of crisisHits) matchedBy.push('crisis:' + id);

    const npcHits = arc.keyNpcIds.filter((id) => directSignalSet.has(id));
    for (const id of npcHits) matchedBy.push('npc:' + id);

    const actEntrySet = new Set<string>();
    for (const act of arc.acts) {
      for (const id of act.entryIds) {
        if (directSignalSet.has(id)) actEntrySet.add(id);
      }
    }
    const entryHits = [...actEntrySet];
    for (const id of entryHits) matchedBy.push('entry:' + id);

    const fortuneHits = [...fortuneSet].filter((ref) =>
      ref === arc.id || arc.keyNpcIds.includes(ref) || arc.factionIds.includes(ref)
      || (arc.secretRealmIds ?? []).includes(ref) || arc.acts.some((act) => act.entryIds.includes(ref)));
    for (const ref of fortuneHits) matchedBy.push('fortune:' + ref);

    const factionHits = arc.factionIds.filter((id) => factionSignalSet.has(id));
    for (const id of factionHits) matchedBy.push('faction:' + id);

    const realmHits = (arc.secretRealmIds ?? []).filter((id) => factionSignalSet.has(id));
    for (const id of realmHits) matchedBy.push('realm:' + id);

    const exactRegionHit = !!region && arc.regions.includes(region as StoryArcRegion);
    const globalRegionHit = !!region && !exactRegionHit && arc.regions.includes('global');
    if (exactRegionHit) matchedBy.push('region:' + region);
    else if (globalRegionHit) matchedBy.push('region:global');

    const directHits = new Set([...npcHits, ...entryHits, ...fortuneHits]).size;
    const hasDirectHit = directHits > 0;
    const hasAffiliationHit = factionHits.length > 0 || realmHits.length > 0;
    const hasContentHit = crisisHits.length > 0 || hasDirectHit || hasAffiliationHit;

    const score = (crisisHits.length > 0 ? 100 : 0)
      + (hasDirectHit ? 35 : 0)
      + (hasAffiliationHit ? 25 : 0)
      + (exactRegionHit ? 12 : globalRegionHit ? 6 : 0);

    if (score > 0 || hasContentHit) {
      scored.set(arc.id, {
        arc,
        score,
        hasContentHit,
        crisisHits,
        directHits,
        matchedBy: [...new Set(matchedBy)],
      });
    }
  }

  // Add +8 bonus for same-region cross-arc links from arcs with active content hits.
  const crossBonusFrom = new Map<string, Set<string>>();
  for (const source of scored.values()) {
    if (!source.hasContentHit) continue;
    for (const linkedId of source.arc.crossArcLinks ?? []) {
      if (linkedId === source.arc.id) continue;
      const target = index.byId.get(linkedId);
      if (!target || !sharesRegion(source.arc, target, region)) continue;
      let origins = crossBonusFrom.get(linkedId);
      if (!origins) crossBonusFrom.set(linkedId, origins = new Set());
      origins.add(source.arc.id);
    }
  }
  for (const [targetId, origins] of crossBonusFrom) {
    const entry = scored.get(targetId);
    if (!entry) continue;
    entry.score += 8;
    for (const originId of [...origins].sort()) {
      entry.matchedBy.push('cross_arc:' + originId);
    }
    entry.matchedBy = [...new Set(entry.matchedBy)];
  }

  const ordered = [...scored.values()]
    .filter((item) => item.score > 0)
    .sort((a, b) =>
      b.score - a.score
      || b.crisisHits.length - a.crisisHits.length
      || b.directHits - a.directHits
      || b.matchedBy.length - a.matchedBy.length
      || (a.arc.id < b.arc.id ? -1 : a.arc.id > b.arc.id ? 1 : 0))
    .slice(0, maxSpines);

  const actSignalSet = query.actSignalIds !== undefined
    ? new Set([...actorSet, ...fortuneSet, ...query.actSignalIds])
    : directSignalSet;
  const resolved = ordered.map((item) => {
    const { currentAct, nextAct } = inferCurrentAct(item.arc, item.crisisHits, actSignalSet);
    const title = sanitizePublicStoryText(item.arc.title) || item.arc.id;
    const currentActTitle = sanitizePublicStoryText(currentAct.title) || ('第' + currentAct.stage + '幕');
    const currentActSummary = sanitizePublicStoryText(currentAct.summary) || sanitizePublicStoryText(item.arc.premise);
    const stakes = sanitizePublicStoryText(item.arc.stakes) || '势局暗流仍在演进。';
    const nextActTitle = nextAct ? sanitizePublicStoryText(nextAct.title) : '';
    const nextActHint = nextAct?.triggerHint ? sanitizePublicStoryText(nextAct.triggerHint) : '';
    const spine = ActiveStorySpineSchema.parse({
      arcId: item.arc.id,
      title,
      scope: item.arc.scope,
      regions: [...item.arc.regions],
      currentStage: currentAct.stage,
      currentPhase: currentAct.phase,
      currentActTitle,
      currentActSummary,
      ...(nextActTitle ? { nextActTitle } : {}),
      ...(nextActHint ? { nextActHint } : {}),
      stakes,
      matchedBy: item.matchedBy,
    });
    return { spine, arc: item.arc, currentAct, nextAct };
  });

  const boostSet = new Set<string>();
  const pushBoost = (ids: readonly string[] | undefined) => {
    if (!ids) return;
    for (const id of ids) {
      if (boostSet.size >= maxBoostIds) return;
      if (id && !boostSet.has(id)) boostSet.add(id);
    }
  };
  if (maxBoostIds > 0) {
    for (const { currentAct } of resolved) pushBoost(currentAct.entryIds);
    for (const { nextAct } of resolved) pushBoost(nextAct?.entryIds);
    for (const { arc } of resolved) pushBoost(arc.keyNpcIds);
    for (const { arc } of resolved) pushBoost(arc.factionIds);
    for (const { arc } of resolved) pushBoost(arc.secretRealmIds);
  }

  return {
    spines: resolved.map(({ spine }) => spine),
    boostEntryIds: [...boostSet],
  };
}

export function formatStorySpinePrompt(spines: readonly ActiveStorySpine[], maxChars = 420): string {
  if (!spines.length || maxChars <= 0) return '';
  const header = '【当前因果主线与势局脉络】';
  const clean = (value: string) => sanitizePublicStoryText(value);
  const fullLines = spines.map((spine) => {
    const title = clean(spine.title);
    const phase = PHASE_LABELS[spine.currentPhase];
    const actTitle = clean(spine.currentActTitle);
    const summary = clean(spine.currentActSummary);
    const stakes = clean(spine.stakes);
    const nextTitle = spine.nextActTitle ? clean(spine.nextActTitle) : '';
    const nextHint = spine.nextActHint ? clean(spine.nextActHint) : '';
    const nextPart = nextTitle ? '；后续动向：' + nextTitle + (nextHint ? '（' + nextHint + '）' : '') : '';
    return `·《${title}》（第${spine.currentStage}幕·${phase}｜${actTitle}）：${summary} 势局代价：${stakes}${nextPart}`;
  });

  const fullText = sanitizePublicStoryText(header) + '\n' + fullLines.join('\n');
  if ([...fullText].length <= maxChars && fullText.length <= maxChars) return fullText;

  const compactLines = spines.map((spine) => {
    const title = clean(spine.title);
    const phase = PHASE_LABELS[spine.currentPhase];
    const actTitle = clean(spine.currentActTitle);
    const summary = clean(spine.currentActSummary);
    const stakes = clean(spine.stakes);
    return `·《${title}》（第${spine.currentStage}幕·${phase}｜${actTitle}）：${summary} 势局代价：${stakes}`;
  });
  const compactText = header + '\n' + compactLines.join('\n');
  if ([...compactText].length <= maxChars && compactText.length <= maxChars) return compactText;

  if (maxChars <= [...header].length + 8) {
    return clipPoints(compactText, maxChars);
  }

  const bodyBudget = maxChars - [...header].length - 1;
  const minPerLine = 32;
  const count = bodyBudget < minPerLine * spines.length ? 1 : spines.length;
  const perLine = Math.floor((bodyBudget - (count - 1)) / count);
  const tightLines = spines.slice(0, count).map((spine) => {
    const prefix = `·《${clean(spine.title)}》（第${spine.currentStage}幕·${clean(spine.currentActTitle)}）：`;
    const room = Math.max(0, perLine - [...prefix].length);
    if (room <= 8) return clipPoints(prefix, perLine);
    const summary = clean(spine.currentActSummary);
    const stakes = clean(spine.stakes);
    const summaryBudget = Math.max(8, Math.floor(room * 0.6));
    const stakesBudget = Math.max(0, room - summaryBudget - 4);
    const summaryPart = clipPoints(summary, summaryBudget);
    const stakesPart = stakesBudget >= 6 ? ' 代价：' + clipPoints(stakes, stakesBudget) : '';
    return clipPoints(prefix + summaryPart + stakesPart, perLine);
  }).filter(Boolean);

  return clipPoints(header + '\n' + tightLines.join('\n'), maxChars);
}
