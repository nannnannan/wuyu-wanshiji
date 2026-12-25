import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  OFFSTAGE_LABEL, CrisisCatalogQuerySchema, CheckpointCreateRequestSchema, isPlaceCategory, OPENING_REGIONS_META, PLACE_CATEGORIES, ROLE_SPECS, roleForProfile,
  SaveCreateRequestSchema, SaveOpeningRequestSchema, SaveOpeningResponseSchema, SaveSummarySchema, SandboxDialRequestSchema,
  StoryArcCatalogQuerySchema, formatPublicPlayerPersona, publicPlayerDetail,
  narratorExcerpt, roleWindowSettings, realmVisibility, TreeQuerySchema, TurnCreateRequestSchema, WorldRevisionSchema,
} from '@wuyu/shared';
import type {
  AgentRole, DynamicLorePatch, ObsessionUpdate, ContextPreferencePatch, CrisisCatalogQuery, CrisisConfigPatch, CrisisDraw, CrisisPatch, RevisionGuard, DailySummaryGenerate,
  DailySummaryPatch, DailySummaryQuery, DailyRestore, PresetPatch, SwipeRequest, PublicCrisisTemplate,
  ActiveStorySpine, CanonicalMessage, ContextRequest, OpeningMode, OpeningOptionsResponse, ProfileId, SaveCreateRequest, SaveCreateResponse,
  SaveOpeningRequest, SaveOpeningResponse, StoryArcCatalog, StoryArcCatalogQuery, TreeQuery, TurnCreateRequest,
} from '@wuyu/shared';
import type { DailyEvidence } from '../domain/memory/index.ts';
import type { DiagnosticInput } from '@wuyu/shared';
import { fiveSections, MEMORY_PROMPTS, ROLE_PROMPTS } from '../context/profiles/index.ts';
import { compilePack, fitPack, generationForPack, presetPrefix, presetTail, readPack, readPackOutput, weavePack } from '../context/presets/index.ts';
import { chars, clampBudget } from '../context/budget/index.ts';
import { activationTuning, inactiveOverlay } from '../context/activate/index.ts';
import { diffInspector } from '../context/inspector/index.ts';
import { backgroundPart, backgroundWindow, loreRef } from '../context/layout/index.ts';
import { compileCleaning } from '../context/render/index.ts';
import type { Cleaner } from '../context/render/index.ts';
import { loadCatalog, matches } from '../domain/crises/index.ts';
import { getPublicLore, LoreIndex, shouldRequestEmbeddingDimensions } from '../domain/lore/read/index.ts';
import type { LoreReranker, RerankOutcome, SaveLore, VectorRecall } from '../domain/lore/read/index.ts';
import { MemoryDraftSchema, safeMemoryLine } from '../domain/memory/index.ts';
import type { JadeDraft } from '../domain/memory/index.ts';
import {
  buildHeroineStageOnePromptSlice, buildOpeningOptions, buildOpeningStoryArcPromptSlice, composeCuratedOpening,
  resolveOpeningHeroine, resolveStartingLocationId, sanitizeInlineField,
} from '../domain/opening/index.ts';
import { readPace, summarizePace } from '../domain/state/read/index.ts';
import type { Pace, StoredEntity } from '../domain/state/read/index.ts';
import { buildStoryArcIndex, loadStoryArcCatalog, resolveActiveStorySpines } from '../domain/story-arcs/index.ts';
import type { StoryArcIndex } from '../domain/story-arcs/index.ts';
import { readLocalConfig } from '../infra/config.ts';
import { openReadonlyDb, openWorldMasterReadonly, readLoreRevision, SAVE_SCHEMA_VERSION } from '../infra/db/read/index.ts';
import type { ReadonlyDb } from '../infra/db/read/index.ts';
import { resolveDataDirectory, WORKSPACE_ROOT, worldMasterPath } from '../infra/paths/index.ts';
import { createModelRouter, RouterError, withModelAttempts } from '../infra/router/index.ts';
import type { ModelCall, ModelRouter, RouteOptions } from '../infra/router/index.ts';
import { CompanionTaskInput, createCompanions } from './companion/index.ts';
import type { CompanionContextRequest } from './companion/index.ts';
import { EngineError, ExtractionSchema, realClock } from './contracts/index.ts';
import type { EngineClock, Extractor, ModelClient, Run, SeasonPlugin, SelectedResponse } from './contracts/index.ts';
import { rollGate, turnSeed } from './dice.ts';
import { makeEvents } from './events.ts';
import { createLlmExtractor } from './extractor.ts';
import { classifyIntent } from './intent-gate.ts';
import { attemptGate, fallbackRuling, rule } from './judge.ts';
import { deltaWriteRejection, newStoryId, openSaveWriter } from './ledger-writer.ts';
import type { DynamicEmbedder, DynamicEmbeddingSpec } from './ledger-writer.ts';
import { tickLife } from './life/index.ts';
import { compilePlayerBook, manualPatch, publicLoreList, runScribe } from './lore-scribe.ts';
import { playerBookPrompt, PlayerBookGuardSchema, PlayerBookPatchSchema, type PlayerBookGuard, type PlayerBookPatch } from '@wuyu/shared';
import type { LoreSafety } from './lore-scribe.ts';
import { assembleNarrator, continuationContext, narrate } from './narrator/index.ts';
import { replayLeakGuard, runFront, sanitizeBriefSpines } from './pipeline/index.ts';
import { createSeasons } from './season/index.ts';
import { callTask, createTaskScheduler, inputHash, taskEnabled } from './tasks/index.ts';
import type { TaskProduct } from './tasks/index.ts';
import { createTurns } from './turn.ts';
import { createCodexReader } from './codex.ts';
import { createLens } from './prompt-lens.ts';
import { createWorldSeason, runAmbient } from './world/index.ts';

export { EngineError, ExtractionSchema, RawExtractionProposalSchema, RulingProposalSchema, SeasonProposalSchema } from './contracts/index.ts';
export type { EngineClock, ExtractionContext, ExtractionDraft, Extractor, SeasonStep, SeasonPlugin, SeasonProposal } from './contracts/index.ts';
export type { CompanionContextRequest } from './companion/index.ts';
export type { DynamicEmbedder, DynamicEmbeddingSpec } from './ledger-writer.ts';

export interface EngineOptions {
  report?: (event:DiagnosticInput)=>void;
  dataDirectory?: string;
  savesDirectory?: string;
  /** A caller-owned read-only world connection, or a file opened and closed by this engine. */
  world?: ReadonlyDb;
  worldFile?: string;
  router?: ModelClient & Partial<Pick<ModelRouter, 'contextSettings' | 'serviceSettings' | 'embeddingTarget' | 'embedBatch' | 'embed'>>;
  dynamicEmbedder?: DynamicEmbedder;
  clock?: EngineClock;
  now?: () => number;
  measure?: () => number;
  timeZone?: string;
  newId?: (ms: number) => string;
  cleaner?: Cleaner;
  z1Core?: string;
  paceTable?: unknown;
  profileTemplates?: Readonly<Record<string, string>>;
  budgetChars?: number | (() => number);
  vector?: VectorRecall;
  vectorTimeoutMs?: number | (() => number);
  reranker?: LoreReranker;
  rerankTimeoutMs?: number | (() => number);
  frozenRerank?: RerankOutcome;
  extractor?: Extractor;
  /** Debounce time after the selected narrator reply finishes. Defaults to 800 ms. */
  extractionDelayMs?: number;
  seasonPlugin?: SeasonPlugin;
  heartbeatMs?: number;
  storyArcs?: StoryArcCatalog;
  storyArcContentRoot?: string;
}

const content = (name: string): string => readFileSync(join(WORKSPACE_ROOT, 'content', name), 'utf8').replace(/^\uFEFF/u, '');
const jsonContent = (name: string): unknown => JSON.parse(content(name)) as unknown;
const safeSaveId = /^[a-zA-Z0-9_-]{1,100}$/u;
const selectedResponse = z.strictObject({ nodeId: z.string(), userNodeId: z.string(), answer: z.string(),
  dueMs: z.int(), ticket: z.int() });
const memorySegment = z.strictObject({ from: z.string().min(1), to: z.string().min(1), automatic: z.literal(true).optional() });
const missing = (kind: 'save' | 'turn' | 'node') => new EngineError(kind + '_not_found',
  { save: '没有找到这个存档。', turn: '没有找到这一回合。', node: '没有找到这一楼。' }[kind], 404);
const available = (reason: string) => new EngineError(reason, '这个存档正在处理另一项操作，请稍后再试。', 409, true);

function judgeTemplate(pace: Pace) {
  const price = jsonContent('price-table.json') as { unit: string; anchors: Array<{ item: string; min: number; max: number }> };
  return summarizePace(pace) + '\n物价（' + price.unit + '）：' + price.anchors.map(({ item, min, max }) => item + ' ' + min + '–' + max).join('、');
}

export function createEngine(options: EngineOptions = {}) {
  const data = options.dataDirectory ?? resolveDataDirectory();
  const directory = options.savesDirectory ?? join(data, 'saves');
  const clock = options.clock ?? (options.now ? { now: options.now } : realClock);
  const measure = options.measure ?? (() => performance.now());
  const timeZone = options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const nextId = options.newId ?? newStoryId;
  const cleaner = options.cleaner ?? compileCleaning(jsonContent('cleaning-rules.json'), jsonContent('banned-words.json'));
  const z1Core = options.z1Core ?? content('z1-core.md');
  const pace = readPace(options.paceTable ?? jsonContent('pace-table.json'));
  const profiles = { tiandao_judge: judgeTemplate(pace), ...options.profileTemplates };
  const router = options.router ?? createModelRouter();
  const heartbeatMs = options.heartbeatMs ?? 15_000;
  if (!Number.isSafeInteger(heartbeatMs) || heartbeatMs <= 0) throw new Error('Invalid turn heartbeat interval');
  const events = makeEvents(clock, heartbeatMs);
  const world = options.world ?? openWorldMasterReadonly(options.worldFile ?? worldMasterPath(data));
  let lore = new LoreIndex(world);
  const stores = new Map<string, ReturnType<typeof openSaveWriter>>();
  const turnOwners = new Map<string, string>();
  const nodeOwners = new Map<string, string>();
  const busy = new Set<string>();
  const lifetime = new AbortController();
  let closed = false;

  function refreshLore() {
    const revision = readLoreRevision(world);
    if (revision !== lore.revision) {
      lore = new LoreIndex(world);
      events.emitGlobal({ event: 'lore_revision', data: { loreRevision: revision } });
    }
    return lore;
  }
  const master = () => refreshLore().view();
  const readSave=(id:string)=>{
    assertOpen();
    if (!safeSaveId.test(id) || !existsSync(filename(id))) throw missing('save');
    if (isolated.has(id)) throw new EngineError('save_uninitialized','存档无法读取或升级。',422);
    return openReadonlyDb(filename(id));
  };
  function resolveSaveStoryContext(saveId: string, previewInput = '') {
    const writer = store(saveId);
    const { snap, lore } = writer.snapshot();
    const actorIds = [...new Set([
      ...snap.state.scene.npcIds,
      ...snap.state.scene.npcIds.map((id) => snap.npcMeta?.[id]?.entityId ?? id),
    ])];
    const evidence = writer.frontEvidence(snap, actorIds);
    const activeCrisisItems = evidence.activeCrises ?? [];
    const activeCrisisIds = [...new Set([
      ...(snap.activeEventIds ?? []),
      ...activeCrisisItems.map(({ templateId }) => templateId),
    ])];
    const catalogById = new Map(crisisCatalog().map((item) => [item.id, item]));
    const activeCrisisRefs = [
      ...activeCrisisItems.flatMap(({ villainNpcIds, factionIds }) => [...villainNpcIds, ...factionIds]),
      ...activeCrisisIds.flatMap((id) => {
        const template = catalogById.get(id);
        return template ? [...template.villainNpcIds, ...template.factionIds] : [];
      }),
    ];
    const activeFortuneRefs = (evidence.fortune ?? [])
      .filter(({ status }) => status === 'active')
      .map(({ sourceRef }) => sourceRef);
    const view = refreshLore().view(lore);
    const playerVisCap = realmVisibility(snap.state.player.realm) + 1;
    const scanAllowed = (text: string) => text.trim()
      ? view.scan(text).flatMap(({ id }) => {
          const entry = view.get(id);
          return entry && entry.status === 'canon' && entry.realm_visibility <= playerVisCap
            && (entry.profiles === '*' || entry.profiles.split(',').includes('narrator')) ? [id] : [];
        })
      : [];
    const inputMatchedIds = scanAllowed(previewInput);
    const pathUserMatchedIds = snap.path
      .filter((node) => node.role === 'user' && node.contentCanon)
      .slice(-16)
      .flatMap((node) => scanAllowed(node.contentCanon));
    const actSignalIds = [...new Set([
      ...(snap.state.scene.locationId ? [snap.state.scene.locationId] : []),
      ...('playerFactionId' in snap && typeof snap.playerFactionId === 'string' ? [snap.playerFactionId] : []),
      ...(snap.memory?.hooks ?? []).flatMap(({ relatedIds }) => relatedIds),
      ...(snap.memory?.commitments ?? []).filter(({ status }) => status === 'open')
        .flatMap(({ counterparty, locationId }) => locationId ? [counterparty, locationId] : [counterparty]),
      ...pathUserMatchedIds,
      ...inputMatchedIds,
    ])];
    const recentLoreIds = [...new Set([
      ...actSignalIds,
      ...(snap.turnActivations ?? []).slice(-24).map(({ loreId }) => loreId),
    ])];
    const index = storyArcState().index;
    const { spines, boostEntryIds } = resolveActiveStorySpines(index, {
      region: snap.state.scene.region,
      activeCrisisIds,
      activeFortuneRefs,
      actorIds,
      recentLoreIds,
      actSignalIds,
    });
    const arcSourceIds = [...new Set([...activeFortuneRefs, ...activeCrisisRefs, ...boostEntryIds])];
    if (!spines.length) return { spines: [] as ActiveStorySpine[], arcSourceIds };
    const fullSnap = { ...snap, loreRevision: view.revision };
    const lockedRefIds = [...new Set(spines.flatMap(({ arcId }) => {
      const arc = index.byId.get(arcId);
      return arc ? [...arc.keyNpcIds, ...arc.factionIds, ...(arc.secretRealmIds ?? []), ...arc.acts.flatMap((act) => act.entryIds)] : [];
    }))].filter((id) => {
      const entry = view.get(id);
      return entry?.has_secret && entry.status === 'canon' && !view.secretUnlocked(id, fullSnap, 'narrator');
    });
    const guard = replayLeakGuard(world, lockedRefIds);
    return { spines: sanitizeBriefSpines(spines, guard.strip), arcSourceIds };
  }
  const lens=createLens(readSave,master,loreSafety,z1Core,()=>currentBudget('narrator'),resolveSaveStoryContext);
  const codex = createCodexReader(readSave, master, view => {
    const safety = loreSafety();
    return {
      safe: text => !safety.guard.hits(text).length,
      publicEntries: (dynamic, cap) => publicLoreList({ dynamic }, view, safety, cap).entries,
    };
  });
  let regionalMenu: { revision: number; places: Map<string, string[]> } | undefined;
  function regionalPlaces(revision: number, region: string) {
    if (regionalMenu?.revision !== revision) {
      const places = new Map<string, string[]>();
      const placeholders = PLACE_CATEGORIES.map(() => '?').join(',');
      for (const row of world.all(`SELECT id, region FROM lore_entries WHERE status = 'canon' AND category IN (${placeholders})
        ORDER BY CASE category WHEN 'canon_geo' THEN 0 WHEN 'canon_rlm' THEN 1 WHEN 'secret_realm' THEN 2 ELSE 3 END, priority DESC, id`,
      ...PLACE_CATEGORIES)) {
        const region = String(row.region);
        const ids = places.get(region) ?? [];
        if (ids.length < 24) ids.push(String(row.id));
        places.set(region, ids);
      }
      regionalMenu = { revision, places };
    }
    return regionalMenu.places.get(region) ?? [];
  }
  function npc(id: string, stamp: string): StoredEntity | undefined {
    const entry = getPublicLore(world, id);
    if (!entry || entry.status !== 'canon' || (entry.category !== 'npc_core' && entry.category !== 'npc_archetype')) return undefined;
    const origin = entry.body_json;
    const obsession = 'obsession' in origin && typeof origin.obsession === 'string' ? origin.obsession : entry.summary_compact;
    return { id, loreId: id, kind: entry.category === 'npc_core' ? 'core_npc' : 'archetype_npc', name: entry.title,
      activeCircle: entry.category === 'npc_core', updatedSeq: null, updatedAt: stamp,
      state: { realm: 'lianqi', realmPhase: 'early', obsession, mood: '澄明', lifespanYears: 80, locationId: entry.location_id,
        region: entry.region, alive: true, items: [] } };
  }
  const catalog = {
    npc,
    loreExists: (id: string) => master().get(id)?.status === 'canon',
    isArt: (id: string) => {
      const entry = master().get(id);
      return entry?.status === 'canon' && entry.category === 'art_technique';
    },
    conflictsWithCanon: (subject: string, predicate: string, object: string) => Boolean(world.get(
      'SELECT id FROM canon_facts WHERE subject = ? AND predicate = ? AND object <> ? AND (locked = 1 OR functional = 1) LIMIT 1',
      subject, predicate, object)),
    locationRegion: (id: string) => {
      const entry = master().get(id);
      return entry?.status === 'canon' && isPlaceCategory(entry.category) ? entry.region : undefined;
    },
    newsRegion(id: string) {
      const view = master();
      const scope = view.scope('location:' + id);
      const parent = scope?.parent;
      return parent === 'region:waihai' ? 'waihai' : scope?.region;
    },
    npcRegion: (id: string) => master().get(id)?.region,
    itemGrade: (id: string) => {
      const item = getPublicLore(world, id);
      if (!item) return undefined;
      if (item.category === 'treasure_artifact') {
        const { grade, natal } = item.body_json;
        return { grade, ...(natal === undefined ? {} : { natal }), stackable: false };
      }
      if (['pill_medicine', 'herb_flora', 'material_ore', 'currency_trade', 'talisman_puppet_gu'].includes(item.category)) {
        return { grade: 'fanqi' as const, stackable: true };
      }
      return undefined;
    },
  };
  function resolveDynamicEmbedder(): DynamicEmbeddingSpec | undefined {
    if (closed || lifetime.signal.aborted) return undefined;
    if (options.dynamicEmbedder) return options.dynamicEmbedder();
    if (!router.embeddingTarget || (!router.embedBatch && !router.embed)) return undefined;
    const meta = new Map(
      world.all("SELECT key, value FROM meta WHERE key IN ('embedding_model', 'embedding_dim', 'embedding_send_dim')")
        .map(({ key, value }) => [String(key), String(value)]),
    );
    const svc = router.serviceSettings?.().embedding;
    const worldModel = meta.get('embedding_model')?.trim();
    const rawWorldDim = meta.get('embedding_dim');
    const worldDim = rawWorldDim && /^[1-9]\d*$/u.test(rawWorldDim) ? Number(rawWorldDim) : 0;

    let model: string;
    let dim: number;
    let sendDimensions: boolean;
    let target;
    if (worldModel && worldDim > 0) {
      target = router.embeddingTarget(worldModel);
      if (!target || target.model !== worldModel) return undefined;
      model = worldModel;
      dim = worldDim;
      sendDimensions = svc?.sendDimensions ?? shouldRequestEmbeddingDimensions(model, meta.get('embedding_send_dim'), dim);
    } else {
      target = router.embeddingTarget();
      if (!target) return undefined;
      model = target.model;
      dim = svc?.dimensions ?? target.embeddingDimensions ?? 4096;
      sendDimensions = svc?.sendDimensions ?? shouldRequestEmbeddingDimensions(model, undefined, dim);
    }
    const activeTarget = target;
    const signature = JSON.stringify([
      activeTarget.channel, activeTarget.kind, activeTarget.model, activeTarget.baseUrl ?? '', dim, sendDimensions,
    ]);
    return {
      signature,
      model,
      dim,
      sendDimensions,
      async embedBatch(texts, signal) {
        const combined = AbortSignal.any([signal, lifetime.signal]);
        const embedOpts = { priority: 3 as const, signal: combined, ...(sendDimensions ? { dimensions: dim } : {}) };
        if (router.embedBatch) return router.embedBatch(texts, activeTarget, embedOpts);
        const results: number[][] = [];
        for (const text of texts) results.push(await router.embed!(text, activeTarget, embedOpts));
        return results;
      },
    };
  }

  let crisisCache: { revision: number; rows: PublicCrisisTemplate[] } | undefined;
  function crisisCatalog() {
    const revision = refreshLore().revision;
    if (crisisCache?.revision !== revision) {
      const rows = loadCatalog(world, {
        periodic: jsonContent('crisis-pools/periodic.json'), irregular: jsonContent('crisis-pools/irregular.json'),
      });
      crisisCache = { revision, rows };
    }
    return crisisCache.rows;
  }
  let storyArcCache: { revision: number; catalog: StoryArcCatalog; index: StoryArcIndex } | undefined;
  function storyArcState() {
    const revision = refreshLore().revision;
    if (storyArcCache?.revision !== revision) {
      const catalog = options.storyArcs
        ?? loadStoryArcCatalog(options.storyArcContentRoot ?? join(WORKSPACE_ROOT, 'content'));
      storyArcCache = { revision, catalog, index: buildStoryArcIndex(catalog) };
    }
    return storyArcCache;
  }
  async function refineDaily(saveId: string, taskId: string, summaryId: string, facts: DailyEvidence, locks: string[]) {
    const role = 'memory_compactor';
    const config = readLocalConfig(data);
    if (config.roleTuning?.[role]?.enabled === false) return { reason: '记忆压实已停用，保留离线稿。' };
    const output = z.strictObject({ summaryText: z.string().trim().min(1) });
    const client = model(saveId, null);
    const budget = client.budgetFor?.(role);
    const settings = budget?.settings ?? roleWindowSettings(config.context, role);
    const limit = clampBudget(settings).effectiveWindow;
    const measureInput = budget?.estimateInputTokens ?? chars;
    const granularity = facts.granularity ?? 'compact';
    const instruction = MEMORY_PROMPTS.memory_compactor + '\n' + fiveSections(granularity)
      + '\n日录只填 summaryText。玉简只记已送达的要点。场外片段由程序另附，不代写。';
    const ids = new Set(locks);
    const names = new Set(facts.names);
    const view = master();
    const namedEvidence = [...facts.dialogue, ...facts.decisions, ...facts.promises, ...facts.relations, ...facts.jade ?? []];
    for (const { id, key } of view.scan(namedEvidence.join('\n'))) {
      const entry = view.get(id);
      if (entry?.status !== 'canon') continue;
      if (entry.has_secret) ids.add(id);
      if (entry.category.startsWith('npc_') && key === entry.title) names.add(key);
    }
    const guard = replayLeakGuard(world, [...ids]);
    const { offstage = [], ...onstage } = facts;
    const evidence = { ...onstage, names: [...names], dialogue: [...new Set(facts.dialogue)] };
    const payload = JSON.stringify(evidence);
    if (measureInput(instruction + payload) > limit) return { reason: '当日记录超出精炼窗口，保留离线稿。' };
    if (guard.hits(payload).length) return { reason: '材料含未公开信息，已取消精炼。' };
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(12_000)]);
    const result = await client.call({
      role, priority: ROLE_SPECS[role].priority, scope: 'daily:' + summaryId, taskId, stream: false, signal,
      maxOutputTokens: settings.maxOutputTokens,
      messages: [{ kind: 'system', zone: 'Z1', text: instruction }, { kind: 'turn', role: 'user', text: payload }],
      output: { type: 'json', name: 'daily_summary', schema: output },
    });
    const parsed = output.safeParse(result.json);
    if (signal.aborted || result.degradation || result.stopReason !== 'end' || !parsed.success) {
      return { reason: '精炼未完整返回，保留离线稿。' };
    }
    const clean = cleaner.output(parsed.data.summaryText);
    const text = clean.text.trim();
    if (clean.blocked || !text || !safeMemoryLine(text) || guard.hits(parsed.data.summaryText).length || guard.hits(text).length
      || /content_secret|secretHint|<\|(?:system|assistant)|(?:api[_-]?key|authorization)\s*[:=]/iu.test(text)) {
      return { reason: '精炼结果未通过公开内容检查，保留离线稿。' };
    }
    if ([...names].some(name => !text.includes(name))) return { reason: '精炼遗漏关键人名，保留离线稿。' };
    const spoken = facts.decisions.filter(line => /承诺|答应|许诺|约定|誓约|立誓|仍欠/u.test(line));
    if ([...facts.promises, ...spoken].some(p => !text.includes(p))) return { reason: '精炼遗漏或改变承诺，保留离线稿。' };
    const locked = [...facts.possessions, ...facts.relations, ...facts.obsessions];
    let remaining = [...facts.promises, ...spoken].reduce((copy, line) => copy.replace(line, ''), text);
    for (const line of locked) {
      if (!remaining.includes(line)) return { reason: '精炼更改了账本事实或数量，保留离线稿。' };
      remaining = remaining.replace(line, '');
    }
    if (/(?:获得|交出|收下|失去|赠予|得到|转交|归还|拾得|消耗)|[一二两三四五六七八九十百千万\d]+件/u.test(remaining)
      || facts.items.some(item => remaining.includes(item.name))) return { reason: '精炼新增了未经确认的物品变化，保留离线稿。' };
    const safeCuts = offstage.filter(line => line.startsWith(OFFSTAGE_LABEL) && !guard.hits(line).length);
    return { text:[text,...safeCuts].join('\n') };
  }
  // This server-only filter is built once per revision. The scribe never receives the watchwords or any private body.
  let publicFilter: { revision: number; safety: LoreSafety } | undefined;
  function loreSafety(): LoreSafety {
    const revision = refreshLore().revision;
    if (publicFilter?.revision === revision) return publicFilter.safety;
    const rows = world.all("SELECT id, title, has_secret FROM lore_entries WHERE status='canon'");
    const names = new Set(rows.map(row => String(row.title).normalize('NFKC').trim().toLowerCase()));
    const guard = replayLeakGuard(world, rows.filter(row => row.has_secret).map(row => String(row.id)));
    const safety = { guard, cleaner, knownTitle: (title: string) => names.has(title.normalize('NFKC').trim().toLowerCase()) };
    publicFilter = { revision, safety };
    return safety;
  }
  const writerOptions = {
    taskSettings: () => readLocalConfig(data),
    memoryGuard: (locks: string[]) => {
      const guard = replayLeakGuard(world,locks);
      const actors = new Map<string, ReturnType<typeof replayLeakGuard>>();
      return (text: string, npcId: string) => {
        const actor = actors.get(npcId) ?? replayLeakGuard(world, [npcId]);
        actors.set(npcId, actor);
        const clean = cleaner.output(text);
        return clean.blocked || actor.hits(text).length || guard.hits(text).length ? '' : clean.text;
      };
    },
    safeEdited: (content: string, locks: string[]) => {
      const cleaned = cleaner.output(content);
      return cleaned.blocked ? '' : replayLeakGuard(world, locks).strip(cleaned.text);
    },
    summaryUpdated: (saveId: string, headNodeId: string) => events.emitGlobal({ event: 'summary_updated', data: { saveId, headNodeId } }),
    crises: crisisCatalog, publicName: (id: string) => master().get(id)?.title,
    refineDaily: (...args: Parameters<typeof refineDaily>): ReturnType<typeof refineDaily> => tasks.daily(args[0], () => refineDaily(...args)),
    clock, catalog, pace, newId: nextId, extractionDelayMs: options.extractionDelayMs,
    memoryAliases: (input: string) => master().scan(input).filter(({ key }) => [...key].length === 2).map(({ id }) => id).slice(0, 8),
    dynamicEmbedder: resolveDynamicEmbedder,
  };
  const filename = (id: string) => join(directory, 'save_' + id + '.db');
  const isolated = new Set<string>();
  function quarantine(id: string) {
    isolated.add(id);
    console.warn('[save_scan] 已隔离无法读取或升级的存档 ' + id + '，其余存档仍可用。');
  }
  const uncheckedFiles = () => existsSync(directory) ? readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => /^save_([a-zA-Z0-9_-]{1,100})\.db$/u.exec(entry.name)?.[1])
    .filter((id): id is string => id !== undefined && !isolated.has(id)).sort() : [];
  function assertOpen() {
    if (closed) throw new EngineError('engine_closed', '游戏引擎已关闭。', 503);
  }
  function store(id: string) {
    assertOpen();
    if (!safeSaveId.test(id)) throw missing('save');
    if (isolated.has(id)) throw new EngineError('save_uninitialized', '存档无法读取或升级。', 422);
    const known = stores.get(id);
    if (known) return known;
    if (!existsSync(filename(id))) throw missing('save');
    const writer = openSaveWriter(filename(id), writerOptions);
    stores.set(id, writer);
    turns.scheduleSelected(id);
    tasks.wake(id);
    return writer;
  }
  function acquire(saveId: string) {
    assertOpen();
    if (busy.has(saveId)) throw available('save_busy');
    busy.add(saveId);
    return () => { busy.delete(saveId); };
  }
  function exclusive<T>(saveId: string, act: () => T): T {
    const release = acquire(saveId);
    try { return act(); } finally { release(); }
  }
  function findOwner(kind: 'turn' | 'node', entityId: string): string {
    assertOpen();
    const known = kind === 'turn' ? turnOwners : nodeOwners;
    const cached = known.get(entityId);
    if (cached) return cached;
    const sql = kind === 'turn' ? 'SELECT id FROM turn_runs WHERE id = ?' : 'SELECT id FROM nodes WHERE id = ?';
    for (const id of uncheckedFiles()) {
      let db;
      try {
        db = openReadonlyDb(filename(id));
        if (db.get(sql, entityId)) {
          known.set(entityId, id);
          return id;
        }
      } catch { quarantine(id); } finally { db?.close(); }
    }
    throw missing(kind);
  }
  function listSaves() {
    assertOpen();
    return uncheckedFiles().flatMap((id) => {
      let db;
      try {
        db = openReadonlyDb(filename(id));
        const meta = Object.fromEntries(db.all("SELECT key, value FROM save_meta WHERE key IN ('name','mode','created_at','save_id')")
          .map(({ key, value }) => [key, value]));
        const result = SaveSummarySchema.safeParse({ saveId: id, name: meta.name, mode: meta.mode, createdAt: meta.created_at });
        return result.success && meta.save_id === id ? [result.data] : [];
      } catch { quarantine(id); return []; } finally { db?.close(); }
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.saveId.localeCompare(b.saveId));
  }
  function openingOptions(): OpeningOptionsResponse {
    assertOpen();
    refreshLore();
    return buildOpeningOptions(world);
  }
  function persistOpeningText(
    saveId: string,
    rawText: string,
    cleanText: string,
    segments: ReturnType<Cleaner['output']>['segments'],
    requestedMode: OpeningMode,
    effectiveMode: OpeningMode,
    meta: ReturnType<typeof composeCuratedOpening>,
    region: SaveOpeningResponse['region'],
    locationId: string | null,
  ): SaveOpeningResponse {
    const writer = store(saveId);
    const { nodeId } = writer.writeOpening(rawText, cleanText, segments);
    if(effectiveMode==='curated')lens.remember(saveId,nodeId,{messages:[]});
    nodeOwners.set(nodeId, saveId);
    return SaveOpeningResponseSchema.parse({
      saveId,
      nodeId,
      content: cleanText,
      mode: requestedMode,
      effectiveMode,
      rolePosition: meta.rolePosition,
      roleLabel: meta.roleLabel,
      pathTendency: meta.pathTendency,
      pathLabel: meta.pathLabel,
      region,
      locationId,
      locationTitle: meta.locationTitle,
      heroineId: meta.heroineId,
      heroineTitle: meta.heroineTitle,
      suggestedReplies: [...meta.suggestedReplies],
    });
  }
  function resolveDraftHeroine(openingHeroineId: string | undefined) {
    if (openingHeroineId === undefined) return undefined;
    const resolved = resolveOpeningHeroine(world, openingHeroineId);
    if (!resolved) {
      throw new EngineError('invalid_opening_heroine', '所选开场结缘人物不存在或不可作为凡域入世初见对象。', 400);
    }
    return resolved;
  }
  function writeCuratedOpening(saveId: string, requestedMode: OpeningMode = 'curated'): SaveOpeningResponse {
    const writer = store(saveId);
    const character = writer.characterDraft();
    const resolvedHeroine = resolveDraftHeroine(character.openingHeroineId);
    const locationId = writer.state().scene.locationId;
    const composed = composeCuratedOpening(world, {
      name: character.name,
      originRegion: character.originRegion,
      obsession: character.obsession,
      persona: character.persona, talents: character.talents, pastLifeRefs: character.pastLifeRefs,
      rolePosition: character.rolePosition,
      customRoleLabel: character.customRoleLabel,
      pathTendency: character.pathTendency,
      locationId,
      heroine: resolvedHeroine?.heroine,
    });
    const cleaned = cleaner.output(composed.text);
    const safeText = cleaned.blocked || !cleaned.text ? composed.text : cleaned.text;
    return persistOpeningText(saveId, composed.text, safeText, cleaned.segments, requestedMode, 'curated', composed,
      character.originRegion, locationId);
  }
  async function createOpening(
    saveId: string,
    request: Partial<SaveOpeningRequest> = {},
    signal?: AbortSignal,
  ): Promise<SaveOpeningResponse> {
    assertOpen();
    const { mode } = SaveOpeningRequestSchema.parse(request);
    const release = acquire(saveId);
    try {
      const writer = store(saveId);
      writer.assertOpeningAllowed();
      const character = writer.characterDraft();
      const resolvedHeroine = resolveDraftHeroine(character.openingHeroineId);
      if (mode === 'curated') return writeCuratedOpening(saveId, 'curated');
      const locationId = writer.state().scene.locationId;
      const heroine = resolvedHeroine?.heroine;
      const curated = composeCuratedOpening(world, {
        name: character.name,
        originRegion: character.originRegion,
        obsession: character.obsession,
        persona: character.persona, talents: character.talents, pastLifeRefs: character.pastLifeRefs,
        rolePosition: character.rolePosition,
        customRoleLabel: character.customRoleLabel,
        pathTendency: character.pathTendency,
        locationId,
        heroine,
      });
      const locationLore = locationId ? getPublicLore(world, locationId) : undefined;
      const residentRows = !heroine && locationId ? world.all(
        `SELECT id FROM lore_entries WHERE status = 'canon' AND category IN ('npc_core', 'npc_archetype')
         AND location_id = ? ORDER BY CASE category WHEN 'npc_archetype' THEN 0 ELSE 1 END, id LIMIT 3`,
        locationId,
      ) : [];
      const residents = residentRows.flatMap(({ id }) => {
        const entry = typeof id === 'string' ? getPublicLore(world, id) : undefined;
        return entry ? [entry] : [];
      });
      const guardIds = [
        ...(locationId ? [locationId] : []),
        ...(heroine ? [heroine.id] : []),
        ...residents.map(({ id }) => id),
      ];
      const guard = guardIds.length ? replayLeakGuard(world, guardIds) : undefined;
      const rawOpeningArcSlice = buildOpeningStoryArcPromptSlice(storyArcState().catalog, character.originRegion, { locationId });
      const openingArcSlice = rawOpeningArcSlice && !guard?.hits(rawOpeningArcSlice).length ? rawOpeningArcSlice : '';
      const regionName = OPENING_REGIONS_META[character.originRegion].nameZh;
      const sceneLines = [
        `【起始地域】${regionName}（${OPENING_REGIONS_META[character.originRegion].epithet}）`,
        `【起始地点】${curated.locationTitle}` + (locationLore ? `\n公开简介：${sanitizeInlineField(locationLore.summary_compact)}` : ''),
        ...(openingArcSlice ? [openingArcSlice] : []),
        ...(heroine ? [buildHeroineStageOnePromptSlice(world, heroine)] : residents.map((npc) => {
          const publicRole = npc.category === 'npc_archetype' && typeof npc.body_json.occupation === 'string'
            ? sanitizeInlineField(npc.body_json.occupation)
            : sanitizeInlineField(npc.summary_compact);
          return `【本地常驻人物（仅限初见陌生分寸）】${sanitizeInlineField(npc.title)}：${publicRole}`;
        })),
      ];
      const preset = writer.preset();
      const playerPage=writer.playerPage();
      const background = playerPage?playerBookPrompt(playerPage):formatPublicPlayerPersona(character);
      const polarityLabel = { positive: '正向', neutral: '中性', negative: '负向' } as const;
      const stanceLabel = { latent: '潜伏', hostile: '敌对', withdrawn: '退隐' } as const;
      const messages: CanonicalMessage[] = [
        {
          kind: 'system',
          zone: 'Z1',
          text: [
            z1Core, ROLE_PROMPTS.narrator, presetPrefix({ preset }),
            heroine
              ? heroine.alignment === 'mo'
                ? `【入世初见魔道人物开场主笔职责】撰写玩家踏入五域并与魔道人物「${heroine.title}」初见的第一幕互动开场白。须展现「${curated.locationTitle}」的实景与戒备气氛，让${heroine.title}按魔道冷硬审视的分寸先说出一句纯对话台词（按 @人物ID「对白」 标注，说话时的动作另写），严禁软化洗白。`
                : `【入世初见女主开场主笔职责】撰写玩家踏入五域并与「${heroine.title}」初见的第一幕互动开场白。必须自然展现玩家抵达「${curated.locationTitle}」、看见${heroine.title}的当下状态，并让${heroine.title}先向玩家说出一句符合初识分寸的纯对话台词（按 @人物ID「对白」 标注，说话时的动作另写）。`
              : '【入世开场主笔职责】撰写玩家踏入五域的第一幕开场白。',
            '按初识的分寸写，只用公开材料。别串到日后关系，别替主角决定，不给反派或魔道编造苦衷。用白描，不用破折号。', presetTail({ preset }),
          ].join('\n'),
        },
        { kind: 'system', zone: 'Z2', text: sceneLines.join('\n') },
        {
          kind: 'turn',
          role: 'user',
          text: [
            `时令：天衍元年立春晨时`,
            `角色姓名：${sanitizeInlineField(publicPlayerDetail(character.name) || '旅人')}（炼气初期）`,
            `入世定位：${curated.roleLabel}`,
            `道途倾向：${curated.pathLabel}`,
            `出身地域与落脚点：${regionName} · ${curated.locationTitle}`,
            `随身执念：${sanitizeInlineField(publicPlayerDetail(character.obsession))}`
              + (character.obsessionPolarity ? `（${polarityLabel[character.obsessionPolarity]}）` : ''),
            ...(character.villainStance ? [`反派立场：${stanceLabel[character.villainStance]}`] : []),
            ...(background ? [background, '只取一两处与眼前情景相合的细节，不逐项复述。'] : []),
            ...(heroine ? [`初见在场人物：${heroine.title}（${heroine.epithet}）`] : []),
            heroine
              ? heroine.alignment === 'mo'
                ? `请直接输出开场正文，自然融入地点「${curated.locationTitle}」、角色定位、随身执念，以及「${heroine.title}」在场冷峻开口的第一句话。`
                : `请直接输出开场正文，自然融入地点「${curated.locationTitle}」、角色定位、随身执念，以及「${heroine.title}」在场主动开口的第一句问候。`
              : `请直接输出开场正文，自然融入地点「${curated.locationTitle}」、角色定位与随身执念。`,
          ].join('\n'),
        },
      ];
      const reasons: string[] = [];
      let capture:Parameters<typeof lens.remember>[2]|undefined;
      let modelName = 'unreported', stopReason = 'request_error', textChars = 0, outTokens = 0;
      try {
        const combined = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
        const client = model(saveId, null);
        const budget=client.budgetFor?.('narrator');
        const estimate=budget?.estimateInputTokens??chars;
        const openingInput=messages[2]!.text;
        const pack=compilePack(preset.pack,{user:publicPlayerDetail(character.name)||'旅人',
          char:heroine?.title??residents[0]?.title??'五域',last:openingInput,input:openingInput,generation:'normal',seed:clock.now(),
          persona:[publicPlayerDetail(character.name),playerPage?'详细人设见常驻玩家世界书。':background].filter(Boolean).join('\n'),scenario:curated.locationTitle},estimate);
        const generation=generationForPack(pack?.report,budget?.settings.maxOutputTokens);
        const limit=clampBudget({...budget?.settings,focusTokens:0, maxOutputTokens:generation.maxOutputTokens,
          windowTokens:Math.min(pack?.report.context??Infinity,budget?.settings.windowTokens??1_000_000)}).effectiveWindow;
        const tail:CanonicalMessage={kind:'injection',depth:0,label:'tail',text:presetTail({preset})};
        if(pack)fitPack(pack,Math.max(0,limit-estimate(messages.map(m=>m.text).join('')+tail.text)));
        const openingMessages=pack?weavePack(pack,{root:messages[0]!,scene:messages[1]!,past:[],current:messages[2]!,lore:[],tail:[tail]}):messages;
        capture={messages:openingMessages,pack:pack?.report};
        const result = await client.call({
          role: 'narrator',
          scope: 'scene:' + (locationId ?? character.originRegion),
          messages:openingMessages,
          stream: false,
          priority: ROLE_SPECS.narrator.priority,
          ...generation,
          output: { type: 'text' },
          signal: combined,
        });
        capture.usage=result.usage;
        const rawText = (result.text ?? '').trim();
        const packet=pack?readPackOutput(rawText,pack.report.id):undefined;
        const cleaned = cleaner.output((packet?.text??rawText).replace(/\u2014+/gu, '，'));
        const target = result.target?.model;
        if (target && /^[\w./:-]{1,200}$/u.test(target) && !/sk-|api[_-]?key|authorization|secret/iu.test(target)) modelName = target;
        stopReason = result.stopReason;
        outTokens = result.usage.outputTokens;
        textChars = chars(cleaned.text.trim());
        if (stopReason === 'refusal' || stopReason === 'safety' || stopReason === 'aborted') reasons.push('stopReason=' + stopReason);
        if (textChars < 40) reasons.push(textChars ? 'too_short' : 'empty');
        if (cleaned.blocked || cleaned.hardHits.length) reasons.push('hard_hit');
        const playerNames = new Set(['player', 'user', '玩家', '主角', character.name, character.persona?.alias]
          .map(name => name?.trim().toLowerCase()));
        if (cleaned.segments.some(part => part.type === 'dialogue' && playerNames.has(part.speaker.toLowerCase()))) {
          reasons.push('player_speech');
        }
        if (!safeMemoryLine(rawText) || /\bsk-[\w-]{8,}/iu.test(rawText)
          || (guard && (guard.hits(rawText).length || guard.hits(cleaned.text).length))) reasons.push('leaked');
        if (!reasons.length) {
          const opened=persistOpeningText(saveId, rawText, cleaned.text, cleaned.segments, 'llm', 'llm', curated,
            character.originRegion, locationId);
          lens.remember(saveId,opened.nodeId,capture);
          if(packet?.extras?.options?.length){
            const options=packet.extras.options.join('\n');
            if(!loreSafety().guard.hits(options).length&&!cleaner.output(options).blocked)opened.suggestedReplies=packet.extras.options;
          }
          return opened;
        }
        if (stopReason === 'length') reasons.unshift('stopReason=length');
      } catch {
        reasons.push('request_error');
      }
      options.report?.({source:'story',action:'开场',role:'narrator',level:'warning',code:'OPENING_FALLBACK'});
      console.warn('[opening] fallback to curated', { saveId, model: modelName, stopReason, reasons, textChars, outTokens });
      const fallback=writeCuratedOpening(saveId, 'llm');
      if(capture)lens.remember(saveId,fallback.nodeId,capture);
      return { ...fallback, fallbackReason: reasons[0]! };
    } finally {
      release();
    }
  }
  function createSave(input: SaveCreateRequest): SaveCreateResponse {
    assertOpen();
    const draft = SaveCreateRequestSchema.parse(input);
    if (draft.pack && !readPack(draft.pack.id)) throw new EngineError('preset_unavailable','预设原件不可用。',400);
    const now = clock.now();
    const saveId = nextId(now);
    if (!safeSaveId.test(saveId)) throw new Error('Invalid generated save identifier');
    const revision = WorldRevisionSchema.parse(refreshLore().revision);

    let effectiveCharacter = draft.character;
    let locationId: string | null;
    const resolvedHeroine = resolveDraftHeroine(draft.character.openingHeroineId);
    if (resolvedHeroine) {
      const { heroine, worldLocationId } = resolvedHeroine;
      if (draft.character.startingLocationId === undefined || draft.character.startingLocationId === heroine.locationId) {
        locationId = worldLocationId;
        effectiveCharacter = {
          ...draft.character,
          originRegion: heroine.region,
          ...(worldLocationId ? { startingLocationId: worldLocationId } : {}),
        };
      } else {
        let candidateRegion = draft.character.originRegion;
        let resolvedLocation = resolveStartingLocationId(world, { ...draft.character, originRegion: candidateRegion });
        if (resolvedLocation.invalid && candidateRegion !== heroine.region) {
          candidateRegion = heroine.region;
          resolvedLocation = resolveStartingLocationId(world, { ...draft.character, originRegion: candidateRegion });
        }
        if (resolvedLocation.invalid) {
          throw new EngineError('invalid_starting_location', '起始地点与所选出身地域不一致或不存在。', 400);
        }
        locationId = resolvedLocation.locationId;
        effectiveCharacter = {
          ...draft.character,
          originRegion: candidateRegion,
          ...(locationId ? { startingLocationId: locationId } : {}),
        };
      }
    } else {
      const resolvedLocation = resolveStartingLocationId(world, draft.character);
      if (resolvedLocation.invalid) {
        throw new EngineError('invalid_starting_location', '起始地点与所选出身地域不一致或不存在。', 400);
      }
      locationId = resolvedLocation.locationId;
    }

    const stamp = new Date(now).toISOString();
    const npcs = locationId ? world.all(`SELECT id FROM lore_entries WHERE status = 'canon' AND category IN ('npc_core','npc_archetype')
      AND location_id = ? ORDER BY category, id`, locationId)
      .flatMap(({ id }) => { const found = npc(String(id), stamp); return found ? [found] : []; }) : [];
    let presentNpcIds: string[] | undefined;
    if (resolvedHeroine) {
      const heroineId = resolvedHeroine.heroine.id;
      const existing = npcs.find((entity) => entity.id === heroineId);
      if (existing) {
        existing.state = { ...existing.state, locationId };
      } else {
        const loaded = npc(heroineId, stamp);
        if (loaded) {
          loaded.state = { ...loaded.state, locationId };
          npcs.unshift(loaded);
        }
      }
      presentNpcIds = [heroineId];
    }

    mkdirSync(directory, { recursive: true });
    const file = filename(saveId);
    closeSync(openSync(file, 'wx'));
    try {
      const writer = openSaveWriter(file, writerOptions, {
        id: saveId, name: draft.name, mode: draft.mode, tz: timeZone, worldRevision: revision,
        character: effectiveCharacter, locationId, npcs, presentNpcIds, ...(draft.pack?{pack:draft.pack}:{}),
      });
      stores.set(saveId, writer);
      nodeOwners.set(writer.head(), saveId);
      if (draft.generateOpening) {
        const opening = writeCuratedOpening(saveId, draft.openingMode ?? 'curated');
        return { saveId, opening };
      }
      return { saveId };
    } catch (error) {
      stores.delete(saveId);
      for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true });
      throw error;
    }
  }
  function currentBudget(role: AgentRole) {
    if (router.budgetFor) return router.budgetFor(role);
    const context = readLocalConfig(data).context;
    return { settings: roleWindowSettings(context, role),
      ...(role === 'narrator' ? { narratorExcerptTokens: narratorExcerpt(context).tokens } : {}) };
  }
  function dependencies(saveLore: SaveLore, profile: ProfileId) {
    const role = roleForProfile(profile);
    const modelBudget = role && currentBudget(role);
    const context = router.contextSettings?.();
    const rerankerService = router.serviceSettings?.().reranker;
    const vectorTimeoutMs = typeof options.vectorTimeoutMs === 'function' ? options.vectorTimeoutMs() : options.vectorTimeoutMs;
    const rerankTimeoutMs = typeof options.rerankTimeoutMs === 'function' ? options.rerankTimeoutMs() : options.rerankTimeoutMs;
    return { lore: refreshLore().view(saveLore), cleaner, z1Core, profileTemplates: profiles, measure, trustedSnapshot: true,
      ...(modelBudget ? { modelBudget } : {}),
      ...(context || rerankerService || vectorTimeoutMs !== undefined || rerankTimeoutMs !== undefined ? { activation: {
        ...(context ? activationTuning(context) : {}),
        ...(rerankerService?.topK === undefined ? {} : { rerankTopK: rerankerService.topK }),
        ...(rerankerService?.instruction === undefined ? {} : { rerankInstruction: rerankerService.instruction }),
        ...(vectorTimeoutMs === undefined ? {} : { vectorTimeoutMs }),
        ...(rerankTimeoutMs === undefined ? {} : { rerankTimeoutMs }),
      } } : {}),
      ...(options.vector ? { vector: options.vector } : {}),
      ...(options.reranker ? { reranker: options.reranker } : {}),
      ...(options.frozenRerank ? { frozenRerank: options.frozenRerank } : {}) };
  }
  function prepare(saveId: string, run: Run, profile: ProfileId, requested?: string) {
    const head = requested ?? run.userNodeId;
    const { snap, lore, lifeNo } = store(saveId).snapshot(head, run.userNodeId, run.id);
    const deps = dependencies(lore, profile);
    const budget = typeof options.budgetChars === 'function' ? options.budgetChars() : options.budgetChars;
    const req: ContextRequest = { profile, saveId, headNodeId: head,
      genType: profile === 'narrator' && run.kind === 'swipe' ? 'normal' : run.kind,
      seed: run.seed, ...(profile === 'narrator' && budget !== undefined && budget !== 15_000 ? { budgetChars: budget } : {}) };
    return { req, snap: { ...snap, loreRevision: deps.lore.revision }, deps, lifeNo };
  }
  function model(saveId: string, turnId: string | null): ModelClient {
    const { retryMaxAttempts, structuredModePreference } = store(saveId).preset().generation;
    return { budgetFor: currentBudget,
      async call<T>(call: ModelCall<T>, opts?: RouteOptions) {
      const started = measure();
      let ttftMs: number | undefined;
      let observed = false;
      const failures = new Set<string>();
      const noteFailure = (kind:string, recovered:boolean, error?:RouterError) => {
        if (closed || call.signal?.aborted || kind === 'aborted') return;
        const details = error?.details;
        const code = details?.hint==='no_model_for_role' ? 'NO_MODEL' : details?.hint==='context_window_exceeded' ? 'WINDOW'
          : details?.timeout ? 'MODEL_TIMEOUT' : kind==='auth' ? 'UPSTREAM_AUTH' : kind==='quota' ? 'UPSTREAM_QUOTA'
          : kind==='parse' ? 'MODEL_PARSE' : kind==='param' ? 'MODEL_PARAM' : kind==='refusal' ? 'MODEL_REFUSED'
          : kind==='retryable' ? 'UPSTREAM_RETRYABLE' : 'UPSTREAM_UNAVAILABLE';
        options.report?.({source:'model',level:recovered?'warning':'error',role:call.role,code,durationMs:elapsed(),
          ...(details?.status ? {status:details.status} : {})});
      };
      const elapsed = () => Math.max(0, Math.round(measure() - started));
      const identity = { profile: call.profile ?? call.role, role: call.role,
        ...(call.scope === undefined ? {} : { scope: call.scope }), ...(call.taskId === undefined ? {} : { taskId: call.taskId }) };
      const telemetry = (next: Parameters<ReturnType<typeof store>['telemetry']>[1]) => {
        if (closed) return;
        try { store(saveId).telemetry(turnId, next); } catch { /* Telemetry does not grant or withdraw a ruling. */ }
      };
      try {
        const result = await withModelAttempts((attempt) => {
          if (attempt.role !== call.role || attempt.scope !== call.scope || attempt.taskId !== call.taskId) return;
          observed = true;
          if (attempt.status.startsWith('error:')) failures.add(attempt.status.slice(6));
          if (attempt.status==='refused') failures.add('refusal');
          telemetry(attempt);
        }, () => router.call({ retryMaxAttempts, ...(call.output.type === 'json' ? { structuredModePreference } : {}), ...call }, { ...opts, ...(call.stream ? { onEvent(event) {
          if (event.type === 'text' && event.delta) ttftMs ??= elapsed();
          opts?.onEvent?.(event);
        } } : {}) }));
        const failed = result.degradation?.reason ?? (result.stopReason==='refusal'||result.stopReason==='safety'?'refusal':undefined);
        if(failed) failures.add(failed);
        for(const kind of failures) noteFailure(kind,kind!==failed);
        if (!observed) telemetry({ ...identity, channel: result.target?.channel ?? 'unreported', model: result.target?.model ?? 'unreported',
          ...(ttftMs === undefined ? {} : { ttftMs }), totalMs: elapsed(), usage: result.usage,
          status: result.degradation ? 'error:' + result.degradation.reason
            : result.stopReason === 'aborted' ? 'aborted' : result.stopReason === 'refusal' || result.stopReason === 'safety' ? 'refused' : 'ok' });
        return result;
      } catch (error) {
        noteFailure(error instanceof RouterError ? error.kind : 'unknown', false, error instanceof RouterError ? error : undefined);
        if (!observed) telemetry({ ...identity, channel: 'unreported', model: 'unreported', totalMs: elapsed(),
          ...(ttftMs === undefined ? {} : { ttftMs }),
          status: call.signal?.aborted ? 'aborted' : 'error:' + (error instanceof RouterError ? error.kind : 'unknown') });
        throw error;
      }
    } };
  }

  async function extractSelected(saveId: string, response: SelectedResponse) {
    const { scribe } = readLocalConfig(data);
    if (!scribe.enabled || !scribe.autoFillTables) return store(saveId).skipExtraction(response);
    try {
      await tasks.submit(saveId, { role: 'extractor', scope: 'turn:' + response.nodeId, input: response, baseHead: response.nodeId });
    } catch (error) {
      // A rejected proposal has already recorded its reason on the selected reply. A branch
      // switch or a reselection has its own ticket, and must never inherit this result.
      if (!closed && store(saveId).pending()?.ticket === response.ticket && store(saveId).pending()?.nodeId === response.nodeId) throw error;
    }
  }
  const turns = createTurns({ store, clock, cleaner, measure, acquire, report:options.report, extract: extractSelected, sceneChanged: (id) => tasks.wake(id),
    capture:(saveId,id,frame,storySpines)=>lens.remember(saveId,id,{messages:frame.messages,pack:frame.pack,
      stateBodyEnd:frame.stateBodyEnd,budget:frame.inspector.budget,candidates:frame.inspector.candidates,
      ...(storySpines?.length?{storySpines}:{})}),
    track: (saveId, turnId, userId) => { turnOwners.set(turnId, saveId); nodeOwners.set(userId, saveId); },
    trackNode: (saveId, nodeId) => { nodeOwners.set(nodeId, saveId); },
    prepare, model, seed: turnSeed, classify: classifyIntent, attemptGate, dice: rollGate,
    rule: (input) => rule({ ...input, pace, world }), fallbackRule: fallbackRuling,
    front(input) {
      const { context, frontPipeline: config } = readLocalConfig(data);
      return runFront({
        ...input, world, clock, context, config,
        storyArcIndex: storyArcState().index,
        crisisCatalog: crisisCatalog(),
        signal: AbortSignal.any([input.signal, lifetime.signal]),
      });
    },
    leakGuard: (ids) => replayLeakGuard(world, ids),
    assemble: assembleNarrator, continueContext: continuationContext, narrate, rejected: deltaWriteRejection, publish: events.publish,
  });
  const companions = createCompanions({ store, clock, world, emit: events.emitGlobal, router: (saveId) => model(saveId, null),
    evidence: (saveId, input) => store(saveId).actorEvidence(input.npcId, input.threadId),
    prepare(saveId, input) {
      const { snap, lore } = store(saveId).snapshot(undefined, undefined, undefined, input);
      const deps = dependencies(lore, 'npc_companion');
      return { req: { profile: 'npc_companion', saveId, headNodeId: snap.headNodeId, genType: 'background',
        seed: turnSeed(saveId, snap.headNodeId), focus: { npcId: input.npcId }, ...(input.input === undefined ? {} : { input: input.input }) },
      snap: { ...snap, loreRevision: deps.lore.revision }, deps };
    },
  });
  const tasks = createTaskScheduler({ clock, store: (id) => store(id).taskStore,
    config: () => readLocalConfig(data), isOnline: companions.isOnline, onlineRemainingMs: companions.onlineRemainingMs,
    discover(id, config) {
      const writer = store(id);
      const targets = writer.activeTargets(config);
      const view = refreshLore().view(writer.backgroundLore());
      const active = (scope: string, loreId: string) => {
        const entry = view.get(loreId);
        return (!entry || entry.status === 'canon') && !inactiveOverlay(view.overlays(loreId))
          && !inactiveOverlay(view.overlays(scope.slice(scope.indexOf(':') + 1)));
      };
      return { actors: targets.actors.filter((scope) => active(scope, writer.actorLoreId(scope.slice(6)))),
        locations: targets.locations.filter((scope) => active(scope, scope.slice(9))) };
    },
    basis: (id) => store(id).mergeBasis(),
    // Keep the branch used by a running annual simulation stable; completed online proposals stay in the merge queue.
    drain: (id, online) => seasons.isSimulating(id) ? undefined : store(id).merger.drainOnce(online),
    async execute(saveId, task, signal): Promise<TaskProduct> {
      const writer = store(saveId);
      if (task.role === 'extractor') {
        const selected = selectedResponse.parse(task.input);
        const result = (draft: unknown, failure?: string): TaskProduct => ({
          output: draft, ops: ExtractionSchema.safeParse(draft).data?.deltas ?? [],
          effects: { kind: 'extraction', selected, draft, ...(failure ? { failure } : {}) },
        });
        try {
          const active = writer.pending();
          if (active?.nodeId !== selected.nodeId || active.ticket !== selected.ticket) return result(null, 'base_superseded');
          const verdict = writer.verdict(selected.userNodeId);
          if (!verdict) return result(null, 'extraction_verdict_missing');
          if (!selected.answer || !writer.canExtract(selected.nodeId)) return result({});
          const { snap, lore: saveLore } = writer.snapshot(selected.nodeId, selected.userNodeId);
          const view = refreshLore().view(saveLore);
          const extractor = options.extractor ?? createLlmExtractor({ task, lore: view, context: readLocalConfig(data).context,
            router: model(saveId, writer.runForNode(selected.nodeId)?.id ?? null), regionalPlaces: regionalPlaces(view.revision, snap.state.scene.region) });
          return result(await extractor({ saveId, userNodeId: selected.userNodeId, nodeId: selected.nodeId,
            input: writer.node(selected.userNodeId).content, answer: selected.answer, verdict, snapshot: snap }, signal));
        } catch { return result(null, 'extraction_failed'); }
      }
      const { context } = readLocalConfig(data);
      const onViolation = (note: Parameters<typeof writer.backgroundNote>[1]) => writer.backgroundNote(task.id, note);
      const scopeId = task.scope.slice(task.scope.indexOf(':') + 1);
      if (task.role === 'lore_scribe') {
        const source = writer.scribeEvidence(task);
        const save = writer.backgroundLore();
        return runScribe(task, source, save, refreshLore().view(save), loreSafety(), model(saveId, null), context, signal);
      }
      if (task.role === 'npc_companion') return companions.generateTask(saveId, task, context, signal, onViolation);
      const view = refreshLore().view(writer.backgroundLore());
      const routed = model(saveId, null);
      if (task.role === 'npc_life') return tickLife({ world, lore: view, cleaner, context, task, model: routed, signal, onViolation,
        evidence: writer.actorEvidence(scopeId) });
      if (task.role === 'macro.location') {
        const entry = view.get(scopeId);
        if (!entry) throw new EngineError('location_not_found', '没有找到这个地点。', 404);
        return runAmbient({ world, lore: view, cleaner, context, task, model: routed, signal, onViolation, location: scopeId,
          evidence: writer.locationEvidence(scopeId, entry.region) });
      }
      const { from, to, automatic } = memorySegment.parse(task.input);
      const { snap } = writer.snapshot(to);
      const path = snap.path ?? [];
      const begin = path.findIndex(({ id }) => id === from);
      if (begin < 0) throw new EngineError('base_superseded', '这段记忆不在当前分支。');
      const floors = writer.memoryFloors(path.slice(begin));
      if (!floors.length) throw new EngineError('no_memory_sources', '这段没有可供整理的正文。');
      const ids = new Set(floors.map(({ id }) => id));
      const actors = new Set(floors.flatMap(({ speaker }) => speaker && speaker !== 'player' && view.get(speaker)?.status === 'canon' ? [speaker] : []));
      const summaries = (snap.memory?.summaries ?? []).filter(({ fromNode, toNode }) =>
        fromNode && toNode && ids.has(fromNode) && ids.has(toNode));
      const messages = backgroundWindow('memory_compactor', scopeId,
        MEMORY_PROMPTS.memory_compactor + '\n' + fiveSections(snap.preset.summary.granularity)
          + '\n场幕摘要填入 summaries 的 text，区分原话与传闻。'
          + (automatic ? '只写一条 level=1、owner=world 的场幕摘要，其他列表留空。' : ''),
        { memory: new Set([...ids, ...summaries.map(({ id }) => 'summary:' + id)]), lore: actors }, [
          ...floors.map(({ id, role, contentCanon }) => backgroundPart('segment_raw_floors', role + '：' + contentCanon, [{ kind: 'memory', id }])),
          ...summaries.map(({ id, text }) => backgroundPart('existing_summaries', text, [{ kind: 'memory', id: 'summary:' + id }])),
          ...[...actors].map((id) => backgroundPart('related_public_cards', view.publicBody(id) ?? '', [loreRef(id)], true)),
        ], cleaner, onViolation);
      const result = await callTask(routed, task, messages, { type: 'json', name: 'memory_draft', schema: MemoryDraftSchema }, context, signal);
      const draft = MemoryDraftSchema.parse(result.json);
      const locked = new Set([...actors,...floors.flatMap(n => n.role==='user' ? writer.guardLoreIds(n.id) : [])]);
      const guard = replayLeakGuard(world,[...locked]);
      const projected = JSON.stringify(draft);
      if (!safeMemoryLine(projected) || guard.hits(projected).length || cleaner.output(projected).blocked) {
        throw new EngineError('memory_unsafe','场幕摘要未通过公开内容检查。');
      }
      if (automatic && !draft.summaries.some(({ owner, level }) => owner === 'world' && level === 1)) {
        throw new EngineError('missing_l1_summary', '记忆压实未返回场幕摘要。');
      }
      return { output: draft, effects: { kind: 'memory', from, to, draft } };
    },
    onSettled(id, decision) {
      if (!decision.taskId || (decision.status !== 'applied' && decision.status !== 'rebased')) return;
      const writer = store(id);
      const task = writer.taskStore.read(decision.taskId);
      if (task?.role === 'npc_companion') companions.emit(id, writer.jade().filter((jade) => jade.id === task.id));
      if (task?.role === 'extractor') {
        const { nodeId } = selectedResponse.parse(task.input);
        if (writer.head() === nodeId) events.emitGlobal({ event: 'state_updated',
          data: { saveId: id, headNodeId: nodeId, scene: writer.state(nodeId).scene } });
      }
    },
  });
  function generateCompanion(saveId: string, request: CompanionContextRequest, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const input = CompanionTaskInput.parse(request);
    const pending = tasks.submit(saveId, { role: 'npc_companion', scope: 'actor:' + input.npcId, input,
      inputHash: inputHash([store(saveId).head(), input]) }).then(({ id, output }) => ({ id, ...z.object({ content: z.string() }).parse(output) }));
    if (!signal) return pending;
    return new Promise<Awaited<typeof pending>>((resolve, reject) => {
      // Disconnecting a caller stops waiting, not an already accepted durable task.
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      void pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  }
  const seasonPlugin = options.seasonPlugin ?? createWorldSeason({
    world, cleaner, npc, item: catalog.itemGrade, place: (id) => !!catalog.locationRegion(id),
    storyArcs: () => storyArcState().index,
    basis: (id, head) => store(id).seasonBasis(head), lore: (overlays) => refreshLore().view(overlays),
    config: () => readLocalConfig(data), model: (id) => model(id, null),
  });
  const seasons = createSeasons({ store, acquire, flush: (saveId) => turns.flushSelected(saveId), loreRevision: () => refreshLore().revision,
    plugin: seasonPlugin, maxConcurrency: () => readLocalConfig(data).concurrency.seasonMaxParallel,
    snapshot(saveId, head) { const { snap } = store(saveId).snapshot(head); return { ...snap, loreRevision: refreshLore().revision }; },
    afterCommit(id) { companions.afterSeason(id); }, afterRun: tasks.wake, emit: events.emitGlobal,
  });
  // Do not prepare queries against C5 columns until migration. A V4 marker alone cannot distinguish the addendum.
  for (const id of uncheckedFiles()) {
    try {
      const db = openReadonlyDb(filename(id));
      let resume = false;
      try {
        const version = Number(db.get('PRAGMA user_version')?.user_version);
        if (version < 1 || version > SAVE_SCHEMA_VERSION) throw new Error('Unsupported save version');
        resume = version === 4 || (version >= 2 && !!(
          db.get("SELECT 1 FROM response_effects WHERE status='pending' LIMIT 1")
          || db.get("SELECT 1 FROM turn_runs WHERE status='streaming' LIMIT 1")
          || (version >= 5 && (db.get(`SELECT 1 FROM agent_tasks WHERE kind IN ('background','daily','lore_scribe')
            AND status IN ('pending','running') AND (role <> 'memory_compactor'
            OR coalesce(json_extract(input_json, '$.waiting'), 0) = 0) LIMIT 1`)
            || db.get("SELECT 1 FROM proposal_queue WHERE status IN ('queued','deferred') LIMIT 1")))));
      } finally { db.close(); }
      if (resume) store(id);
    } catch { quarantine(id); }
  }

  function getSave(id: string) { return store(id).detail(id); }
  function getState(id: string, head?: string) { const writer = store(id); writer.observe(); return writer.publicGameState(head); }
  function getTree(id: string, query: TreeQuery = {}) {
    const writer = store(id);
    const checked = TreeQuerySchema.parse(query);
    if (checked.from) writer.node(checked.from);
    const tree=writer.tree(checked);
    const node=tree.nodes.find(n=>n.id===tree.activeHead&&n.role==='narrator'&&!n.hidden&&!n.edited);
    if(node){
      const run=writer.runForNode(node.id);
      const extra=run?.status==='done'?writer.inspector(run.id)?.output?.appendix:undefined;
      if(extra&&!loreSafety().guard.hits(JSON.stringify(extra)).length)node.appendix=extra;
    }
    return tree;
  }
  function createTurn(id: string, request: TurnCreateRequest) {
    const { headNodeId, input, arcResponses } = TurnCreateRequestSchema.parse(request);
    return turns.create(id, headNodeId, input, undefined, arcResponses);
  }
  function getRun(id: string) {
    const writer = store(findOwner('turn', id));
    const run = writer.readRun(id);
    if (!run) throw missing('turn');
    return { writer, run };
  }
  function readTurnEvents(turnId: string, after = 0) { return getRun(turnId).writer.history(turnId, after); }
  function abortTurn(turnId: string) { getRun(turnId); return turns.abort(turnId); }
  function retryTurn(turnId: string) { return turns.retry(findOwner('turn', turnId), turnId); }
  function swipe(nodeId: string, request: SwipeRequest = {}) {
    const saveId = findOwner('node',nodeId);
    const rebuild = request.rebuildContext ?? (store(saveId).preset().generation.swipeMode === 'rebuild_latest');
    return turns.regenerate(saveId,nodeId,'swipe',rebuild);
  }
  function continueTurn(nodeId: string) { return turns.regenerate(findOwner('node', nodeId), nodeId, 'continue'); }
  function select(nodeId: string) {
    const id = findOwner('node', nodeId);
    return exclusive(id, () => {
      const result = store(id).select(nodeId);
      turns.scheduleSelected(id);
      tasks.wake(id);
      return result;
    });
  }
  function edit(nodeId: string, text: string) { return turns.edit(findOwner('node', nodeId), nodeId, text); }
  function hide(nodeId: string, hidden: boolean) {
    const id = findOwner('node', nodeId);
    return exclusive(id, () => {
      const result = store(id).hide(nodeId, hidden);
      tasks.wake(id);
      return result;
    });
  }
  function switchBranch(id: string, nodeId: string) {
    return exclusive(id, () => {
      const result = store(id).switchBranch(nodeId);
      nodeOwners.set(store(id).head(), id);
      turns.scheduleSelected(id);
      companions.afterSeason(id);
      tasks.wake(id);
      return result;
    });
  }
  function checkpoint(id: string, request: { name: string; nodeId: string }) {
    const args = CheckpointCreateRequestSchema.parse(request);
    return exclusive(id, () => store(id).checkpoint(args.name, args.nodeId));
  }
  function inspector(turnId: string) { return getRun(turnId).writer.inspector(turnId); }
  function publicReceipt(nodeId: string) {
    const writer = store(findOwner('node', nodeId));
    const run = writer.runForNode(nodeId);
    const snap = run && writer.inspector(run.id);
    if (!snap || writer.node(nodeId).hidden) throw new EngineError('inspector_not_found', '这回没有公开回执。', 404);
    const { history, budget, verdict, front, contextUsage } = snap;
    const used = budget.used ?? (budget.A[0] + budget.B[0] + budget.C[0] + budget.D[0]);
    const reasons = new Set(['词条超出摘录预算','词条未通过筛选','词条改用精简版本','同一来源已带入','可选材料超出条数或空间上限','可选材料超出剩余窗口',
      '较早原文超出窗口','最近回复仅保留末段','本轮输入超出窗口','词条未通过筛选或超出预算','可选材料空间不足','续写压缩较早原文','续写截短输入或历史']);
    return { nodeId, verdict, history: { rawTurns: history.rawTurns, summariesUsed: history.summariesUsed },
      budget: { capacity: budget.capacity ?? budget.total, used, unit: budget.unit ?? 'chars' as const, legacy: budget.capacity === undefined,
        excluded: budget.excluded ?? 0, truncated: budget.truncated ?? 0, reasons: (budget.reasons ?? []).filter(v => reasons.has(v)) },
      entriesUsed: snap.candidates.filter(c => c.placed && c.placed.granularity > 0).length,
      acceptedWrites: snap.stateWrites?.filter(w => w.status === 'accepted').length ?? 0, contextUsage,
      ...(front ? { front: { waitMs: front.waitMs, lanes: front.lanes.map(({ role, outcome, settledMs }) => ({ role, outcome, settledMs })) } } : {}) };
  }
  function inspectorDiff(turnId: string, previous: string) {
    const after = inspector(turnId);
    const before = inspector(previous);
    if (!after || !before) throw new EngineError('inspector_not_found', '没有找到上下文透视快照。', 404);
    return diffInspector(after, before);
  }
  function dial(id: string, seasons: number) {
    return exclusive(id, () => {
      const result = store(id).dial(SandboxDialRequestSchema.parse({ seasons }).seasons);
      turns.scheduleSelected(id);
      companions.afterSeason(id);
      tasks.wake(id);
      return result;
    });
  }

  return {
    openingOptions, createOpening,
    ...codex.routes,
    promptLens:lens.promptLens,previewLens:lens.previewLens,
    createSave, listSaves, getSave, getState, getTree, createTurn, startTurn: createTurn, abortTurn, retryTurn,
    save: getSave, state: getState, tree: getTree, turn: createTurn, abort: abortTurn,
    swipe, select, continue: continueTurn, continueTurn, edit, hide, switchBranch, checkpoint,
    inspector, inspectorDiff, publicReceipt, advance: seasons.advance, advanceSeason: seasons.advance, advanceYear: seasons.advance, dial,
    listDailySummaries: (id: string, query: DailySummaryQuery = {}) => store(id).listDaily(query),
    // Generating the offline draft must never wake a model-bound extractor or hold a lock during refinement.
    generateDailySummary: (id: string, request: DailySummaryGenerate = {}) =>
      exclusive(id, () => store(id).generateDaily(request)),
    dailySummaryTarget: (id: string, request: DailySummaryGenerate) => store(id).dailyTarget(request),
    patchDailySummary: (id: string, key: string, patch: DailySummaryPatch) => store(id).patchDaily(key, patch, patch),
    deleteDailySummary(id: string, key: string, guard: RevisionGuard) { store(id).patchDaily(key, null, guard); return { ok: true as const }; },
    presets: (id: string) => store(id).presetView(),
    patchPresets: (id: string, input: PresetPatch) => {
      if (input.config?.pack && !readPack(input.config.pack.id)) throw new EngineError('preset_unavailable','预设原件不可用。',400);
      return store(id).patchPreset(input);
    },
    castMemory: (id: string) => store(id).castMemory(),
    dailyVersions: (id: string, key: string) => store(id).dailyVersions(key),
    restoreDaily: (id: string, key: string, input: DailyRestore) => store(id).restoreDaily(key,input),
    dynamicLore(id: string) {
      const writer = store(id);
      const result=publicLoreList(writer.backgroundLore(), master(), loreSafety(), realmVisibility(writer.state().player.realm) + 1);
      const page=writer.playerPage();
      if(page)result.player=page;
      return result;
    },
    updatePlayerBook(id:string,input:PlayerBookPatch){
      const patch=PlayerBookPatchSchema.parse(input);
      if(!safeMemoryLine(patch.supplement)||loreSafety().guard.hits(patch.supplement).length||cleaner.output(patch.supplement).blocked)
        throw new EngineError('invalid_player_note','请只填写玩家本人的普通文字。',400);
      return exclusive(id,()=>store(id).savePlayerPage(patch,{supplement:patch.supplement}));
    },
    async compilePlayerBook(id:string,input:PlayerBookGuard,signal?:AbortSignal){
      const checked=PlayerBookGuardSchema.parse(input);
      const writer=store(id);
      const page=writer.playerPage();
      if(!page)throw new EngineError('no_player_page','当前存档没有人设词条。',404);
      if(!page.enabled)throw new EngineError('task_disabled','请先在设置中启用司书。',403);
      if(checked.expectedHeadNodeId!==page.headNodeId||checked.expectedRevision!==page.revision)throw available('stale_player_page');
      const combined=AbortSignal.any([lifetime.signal,...(signal?[signal]:[])]);
      try{
        const ink=await compilePlayerBook(page,model(id,null),loreSafety(),combined);
        combined.throwIfAborted();
        return exclusive(id,()=>writer.savePlayerPage(checked,{ink}));
      }catch(error){
        if(error instanceof RouterError)throw new EngineError('player_page_failed','司书本次未能整理，原设仍常驻。',502,true);
        throw error;
      }
    },
    editDynamicLore(id: string, loreId: string, patch: DynamicLorePatch) {
      return exclusive(id, () => {
        const writer = store(id);
        return writer.editDynamicLore(loreId, manualPatch(loreId, patch, writer.backgroundLore(), loreSafety()));
      });
    },
    deleteDynamicLore: (id: string, loreId: string) => exclusive(id, () => store(id).editDynamicLore(loreId, null)),
    updateObsession: (id: string, body: ObsessionUpdate) => exclusive(id, () => store(id).updateObsession(body.obsession, body.polarity)),
    runLoreScribe(id: string, nodeId?: string) {
      if (!taskEnabled('lore_scribe', readLocalConfig(data))) throw new EngineError('task_disabled', '请先在设置中启用司书。', 403);
      const receipt = store(id).requestScribe(nodeId);
      tasks.wake(id);
      return receipt;
    },
    memoryTasks: (id: string) => {
      const config = readLocalConfig(data);
      const disabled = (['extractor','lore_scribe','memory_compactor'] as const).filter(role => !taskEnabled(role, config));
      const { running, queued, ...queue } = store(id).memoryTasks();
      return { ...queue, disabled, scribePool: { ...config.scribe, running, queued } };
    },
    contextManagement: (id: string) => store(id).management(),
    patchContextManagement: (id: string, patch: ContextPreferencePatch) => store(id).patchManagement(patch),
    crisisCatalog(query: CrisisCatalogQuery = {}) {
      const checked = CrisisCatalogQuerySchema.parse(query);
      return structuredClone(crisisCatalog().filter((item) => matches(item, checked)));
    },
    storyArcCatalog(query: StoryArcCatalogQuery = {}) {
      const checked = StoryArcCatalogQuerySchema.parse(query);
      const { catalog } = storyArcState();
      const arcs = catalog.arcs.filter((arc) =>
        (!checked.region || arc.regions.includes('global') || arc.regions.includes(checked.region))
        && (!checked.scope || arc.scope === checked.scope));
      return structuredClone({ ...catalog, arcs });
    },
    activeStorySpines: (saveId: string): ActiveStorySpine[] => resolveSaveStoryContext(saveId).spines,
    listCrises: (id: string) => store(id).crises(),
    drawCrisis: (id: string, body: CrisisDraw) => exclusive(id, () => store(id).drawCrisis(body)),
    patchCrisis: (id: string, key: string, patch: CrisisPatch) => exclusive(id, () => store(id).patchCrisis(key, patch)),
    patchCrisisConfig: (id: string, patch: CrisisConfigPatch) => exclusive(id, () => store(id).patchCrisisConfig(patch)),
    yearStatus: (id: string) => store(id).yearStatus(),
    waitForSeasonJob: seasons.wait,
    waitForTurn(turnId: string) { getRun(turnId); return turns.wait(turnId); },
    watchTurn(turnId: string, after?: string | number, signal?: AbortSignal) {
      const { writer, run } = getRun(turnId);
      return events.watch(turnId, (seq) => writer.history(turnId, seq), run.status, after, signal);
    },
    readTurnEvents, turnHistory: readTurnEvents, subscribeTurn: events.subscribeTurn,
    getTurn: (turnId: string) => getRun(turnId).run,
    turnForNode: (nodeId: string) => store(findOwner('node', nodeId)).runForNode(nodeId),
    getVerdict: (userId: string) => store(findOwner('node', userId)).verdict(userId),
    getNode: (nodeId: string) => {
      const { contentRaw: _, dayInSeason: _day, shichen: _shichen, businessDay: _business, contentRevision: _rev, sceneSeason: _scene, presentNpcIds: _cast, ...node } = store(findOwner('node', nodeId)).node(nodeId);
      return node;
    },
    segments: (nodeId: string) => store(findOwner('node', nodeId)).segments(nodeId),
    listCheckpoints: (id: string) => store(id).checkpoints(),
    clockLedger: (id: string) => store(id).clockLedger(),
    attempts: (id: string) => store(id).attempts(),
    deleteSandboxLeaf(nodeId: string) {
      const id = findOwner('node', nodeId);
      return exclusive(id, () => {
        const result = store(id).deleteSandboxLeaf(nodeId);
        turns.scheduleSelected(id);
        tasks.wake(id);
        nodeOwners.delete(nodeId);
        return result;
      });
    },
    watchEvents: events.watchGlobal, subscribeEvents: events.subscribeEvents, refreshLoreRevision: () => refreshLore().revision,
    assembleCompanion: companions.assemble, generateCompanion,
    retryMemory(id: string, taskId: string) {
      const role = store(id).taskStore.read(taskId)?.role ?? 'memory_compactor';
      if (!taskEnabled(role, readLocalConfig(data))) {
        throw new EngineError('task_disabled', '请先在设置中启用' + ROLE_SPECS[role].nameZh + '。', 403);
      }
      const result = exclusive(id, () => store(id).retryMemory(taskId));
      tasks.wake(id);
      return result;
    },
    compactMemory(id: string, input: z.input<typeof memorySegment>) {
      const range = memorySegment.parse(input);
      return tasks.submit(id, { role: 'memory_compactor', scope: 'memory_segment:' + range.from + ':' + range.to,
        input: range, baseHead: range.to }).then(({ output }) => MemoryDraftSchema.parse(output));
    },
    setArcVisibility: (id: string, visibility: Parameters<ReturnType<typeof store>['setArcVisibility']>[0]) =>
      store(id).setArcVisibility(visibility),
    openFortuneArc: (id: string, input: unknown) => store(id).openFortuneArc(input),
    wakeFortuneArc: (id: string, arcId: string) => store(id).markFortuneArc(arcId, 'wake'),
    resolveFortuneArc: (id: string, arcId: string) => store(id).markFortuneArc(arcId, 'resolve'),
    queueJade: (id: string, draft: JadeDraft) => companions.queue(id, draft),
    listJade: (id: string, threadId?: string) => store(id).jade(threadId),
    markJadeRead: (id: string, jadeId: string) => store(id).markJade(jadeId),
    listChronicle: (id: string) => store(id).chronicle(),
    beginOnline(id: string) { const result = companions.enter(id); tasks.wake(id); return result; },
    pulseOnline(id: string, sessionId?: number) { const result = companions.tick(id, sessionId); tasks.wake(id); return result; },
    endOnline(id: string, sessionId?: number) { const result = companions.tick(id, sessionId, true); tasks.wake(id); return result; },
    flushDynamicEmbeddings: (id: string) => store(id).flushDynamicEmbeddings(),
    retryDynamicEmbeddings: (id: string) => store(id).retryDynamicEmbeddings(),
    close() {
      if (closed) return;
      closed = true;
      turns.close(); lifetime.abort(); seasons.close(); tasks.close(); companions.close(); events.close();
      codex.clear();
      for (const writer of stores.values()) writer.close();
      stores.clear();lens.clear();
      if (!options.world) world.close();
    },
  };
}

export type StoryEngine = ReturnType<typeof createEngine>;
