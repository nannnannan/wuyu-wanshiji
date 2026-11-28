import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  CheckpointCreateRequestSchema, roleForProfile, SaveCreateRequestSchema, SaveSummarySchema, SandboxDialRequestSchema,
  TreeQuerySchema, TurnCreateRequestSchema, WorldRevisionSchema,
} from '@wuyu/shared';
import type { ContextRequest, ProfileId, SaveCreateRequest, TreeQuery, TurnCreateRequest } from '@wuyu/shared';
import { diffInspector } from '../context/inspector/index.ts';
import { compileCleaning } from '../context/render/index.ts';
import type { Cleaner } from '../context/render/index.ts';
import { getPublicLore, LoreIndex } from '../domain/lore/read/index.ts';
import type { SaveLore, VectorRecall } from '../domain/lore/read/index.ts';
import type { JadeDraft } from '../domain/memory/index.ts';
import { readPace, summarizePace } from '../domain/state/read/index.ts';
import type { Pace, StoredEntity } from '../domain/state/read/index.ts';
import { readLocalConfig } from '../infra/config.ts';
import { openReadonlyDb, openWorldMasterReadonly, readLoreRevision, SAVE_SCHEMA_VERSION } from '../infra/db/read/index.ts';
import type { ReadonlyDb } from '../infra/db/read/index.ts';
import { resolveDataDirectory, WORKSPACE_ROOT, worldMasterPath } from '../infra/paths/index.ts';
import { createModelRouter, RouterError, withModelAttempts } from '../infra/router/index.ts';
import type { ModelCall, RouteOptions } from '../infra/router/index.ts';
import { createCompanions } from './companion/index.ts';
import type { CompanionContextRequest } from './companion/index.ts';
import { EngineError, realClock } from './contracts/index.ts';
import type { EngineClock, Extractor, ModelClient, Run, SeasonPlugin } from './contracts/index.ts';
import { rollGate, turnSeed } from './dice.ts';
import { makeEvents } from './events.ts';
import { editReason } from './edit-gate.ts';
import { defaultExtractor } from './extractor.ts';
import { classifyIntent } from './intent-gate.ts';
import { attemptGate, fallbackRuling, rule } from './judge.ts';
import { deltaWriteRejection, newStoryId, openSaveWriter } from './ledger-writer.ts';
import { assembleNarrator, continuationContext, narrate } from './narrator/index.ts';
import { replayLeakGuard, runFront } from './pipeline/index.ts';
import { createSeasons } from './season/index.ts';
import { createTurns } from './turn.ts';

export { EngineError, ExtractionSchema, RulingProposalSchema, SeasonProposalSchema } from './contracts/index.ts';
export type { EngineClock, ExtractionContext, ExtractionDraft, Extractor, SeasonStep, SeasonPlugin, SeasonProposal } from './contracts/index.ts';
export type { CompanionContextRequest } from './companion/index.ts';

export interface EngineOptions {
  dataDirectory?: string;
  savesDirectory?: string;
  /** A caller-owned read-only world connection, or a file opened and closed by this engine. */
  world?: ReadonlyDb;
  worldFile?: string;
  router?: ModelClient;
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
  extractor?: Extractor;
  seasonPlugin?: SeasonPlugin;
  heartbeatMs?: number;
}

const content = (name: string): string => readFileSync(join(WORKSPACE_ROOT, 'content', name), 'utf8').replace(/^\uFEFF/u, '');
const jsonContent = (name: string): unknown => JSON.parse(content(name)) as unknown;
const safeSaveId = /^[a-zA-Z0-9_-]{1,100}$/u;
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
  function npc(id: string, stamp: string): StoredEntity | undefined {
    const entry = getPublicLore(world, id);
    if (!entry || (entry.category !== 'npc_core' && entry.category !== 'npc_archetype')) return undefined;
    const origin = entry.body_json;
    const obsession = 'obsession' in origin && typeof origin.obsession === 'string' ? origin.obsession : entry.summary_compact;
    return { id, loreId: id, kind: entry.category === 'npc_core' ? 'core_npc' : 'archetype_npc', name: entry.title,
      activeCircle: entry.category === 'npc_core', updatedSeq: null, updatedAt: stamp,
      state: { realm: 'lianqi', realmPhase: 'early', obsession, mood: '澄明', lifespanYears: 80, locationId: entry.location_id, items: [] } };
  }
  const catalog = {
    npc,
    loreExists: (id: string) => master().get(id)?.status === 'canon',
    conflictsWithCanon: (subject: string, predicate: string, object: string) => Boolean(world.get(
      'SELECT id FROM canon_facts WHERE subject = ? AND predicate = ? AND object <> ? AND (locked = 1 OR functional = 1) LIMIT 1',
      subject, predicate, object)),
    locationRegion: (id: string) => {
      const entry = master().get(id);
      return entry?.category === 'location_city' && entry.status === 'canon' ? entry.region : undefined;
    },
    itemGrade: (id: string) => {
      const item = getPublicLore(world, id);
      if (!item) return undefined;
      if (item.category === 'treasure_artifact') {
        const { grade, natal } = item.body_json;
        return { grade, ...(natal === undefined ? {} : { natal }) };
      }
      if (['pill_medicine', 'herb_flora', 'material_ore', 'currency_trade', 'talisman_puppet_gu'].includes(item.category)) {
        return { grade: 'fanqi' as const };
      }
      return undefined;
    },
  };
  const filename = (id: string) => join(directory, 'save_' + id + '.db');
  const uncheckedFiles = () => existsSync(directory) ? readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => /^save_([a-zA-Z0-9_-]{1,100})\.db$/u.exec(entry.name)?.[1])
    .filter((id): id is string => id !== undefined).sort() : [];
  function assertOpen() {
    if (closed) throw new EngineError('engine_closed', '游戏引擎已关闭。', 503);
  }
  function store(id: string) {
    assertOpen();
    if (!safeSaveId.test(id)) throw missing('save');
    const known = stores.get(id);
    if (known) return known;
    if (!existsSync(filename(id))) throw missing('save');
    const writer = openSaveWriter(filename(id), { clock, catalog, pace, newId: nextId });
    stores.set(id, writer);
    turns.scheduleSelected(id);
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
      const db = openReadonlyDb(filename(id));
      try {
        if (db.get(sql, entityId)) {
          known.set(entityId, id);
          return id;
        }
      } finally { db.close(); }
    }
    throw missing(kind);
  }
  function listSaves() {
    assertOpen();
    return uncheckedFiles().flatMap((id) => {
      const db = openReadonlyDb(filename(id));
      try {
        const meta = Object.fromEntries(db.all("SELECT key, value FROM save_meta WHERE key IN ('name','mode','created_at','save_id')")
          .map(({ key, value }) => [key, value]));
        const result = SaveSummarySchema.safeParse({ saveId: id, name: meta.name, mode: meta.mode, createdAt: meta.created_at });
        return result.success && meta.save_id === id ? [result.data] : [];
      } finally { db.close(); }
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.saveId.localeCompare(b.saveId));
  }
  function createSave(input: SaveCreateRequest) {
    assertOpen();
    const draft = SaveCreateRequestSchema.parse(input);
    const now = clock.now();
    const saveId = nextId(now);
    if (!safeSaveId.test(saveId)) throw new Error('Invalid generated save identifier');
    const revision = WorldRevisionSchema.parse(refreshLore().revision);
    const start = world.get(`SELECT id FROM lore_entries WHERE category = 'location_city' AND region = ? AND status = 'canon'
      ORDER BY CASE importance WHEN 'S' THEN 0 WHEN 'A' THEN 1 ELSE 2 END, id LIMIT 1`, draft.character.originRegion)?.id;
    const locationId = typeof start === 'string' ? start : null;
    const stamp = new Date(now).toISOString();
    const npcs = locationId ? world.all(`SELECT id FROM lore_entries WHERE status = 'canon' AND category IN ('npc_core','npc_archetype')
      AND location_id = ? ORDER BY category, id`, locationId)
      .flatMap(({ id }) => { const found = npc(String(id), stamp); return found ? [found] : []; }) : [];
    mkdirSync(directory, { recursive: true });
    const file = filename(saveId);
    closeSync(openSync(file, 'wx'));
    try {
      const writer = openSaveWriter(file, { clock, catalog, pace, newId: nextId }, {
        id: saveId, name: draft.name, mode: draft.mode, tz: timeZone, worldRevision: revision, character: draft.character, locationId, npcs,
      });
      stores.set(saveId, writer);
      nodeOwners.set(writer.head(), saveId);
      return { saveId };
    } catch (error) {
      for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true });
      throw error;
    }
  }
  function dependencies(saveLore: SaveLore, profile: ProfileId) {
    const role = roleForProfile(profile);
    const modelBudget = role && router.budgetFor?.(role);
    return { lore: refreshLore().view(saveLore), cleaner, z1Core, profileTemplates: profiles, measure,
      ...(modelBudget ? { modelBudget } : {}),
      ...(options.vector ? { vector: options.vector } : {}) };
  }
  function prepare(saveId: string, run: Run, profile: ProfileId, requested?: string) {
    const head = requested ?? run.userNodeId;
    const { snap, lore, lifeNo } = store(saveId).snapshot(head, run.userNodeId, run.id);
    const deps = dependencies(lore, profile);
    const budget = typeof options.budgetChars === 'function' ? options.budgetChars() : options.budgetChars;
    const req: ContextRequest = { profile, saveId, headNodeId: head,
      genType: profile === 'narrator' && run.kind === 'swipe' ? 'normal' : run.kind,
      seed: run.seed, ...(profile === 'narrator' && budget !== undefined ? { budgetChars: budget } : {}) };
    return { req, snap: { ...snap, loreRevision: deps.lore.revision }, deps, lifeNo };
  }
  function model(saveId: string, turnId: string | null): ModelClient {
    return { ...(router.budgetFor ? { budgetFor: (role: Parameters<NonNullable<ModelClient['budgetFor']>>[0]) => router.budgetFor!(role) } : {}),
      async call<T>(call: ModelCall<T>, opts?: RouteOptions) {
      const started = measure();
      let ttftMs: number | undefined;
      let observed = false;
      const elapsed = () => Math.max(0, Math.round(measure() - started));
      const identity = { profile: call.profile ?? call.role, role: call.role,
        ...(call.scope === undefined ? {} : { scope: call.scope }), ...(call.taskId === undefined ? {} : { taskId: call.taskId }) };
      const telemetry = (next: Parameters<ReturnType<typeof store>['telemetry']>[1]) => {
        if (closed) return;
        try { store(saveId).telemetry(turnId, next); } catch { /* Telemetry does not grant or withdraw a ruling. */ }
      };
      try {
        const result = await withModelAttempts((attempt) => {
          observed = true;
          telemetry(attempt);
        }, () => router.call(call, { ...opts, ...(call.stream ? { onEvent(event) {
          if (event.type === 'text' && event.delta) ttftMs ??= elapsed();
          opts?.onEvent?.(event);
        } } : {}) }));
        if (!observed) telemetry({ ...identity, channel: result.target?.channel ?? 'unreported', model: result.target?.model ?? 'unreported',
          ...(ttftMs === undefined ? {} : { ttftMs }), totalMs: elapsed(), usage: result.usage,
          status: result.degradation ? 'error:' + result.degradation.reason
            : result.stopReason === 'aborted' ? 'aborted' : result.stopReason === 'refusal' || result.stopReason === 'safety' ? 'refused' : 'ok' });
        return result;
      } catch (error) {
        if (!observed) telemetry({ ...identity, channel: 'unreported', model: 'unreported', totalMs: elapsed(),
          ...(ttftMs === undefined ? {} : { ttftMs }),
          status: call.signal?.aborted ? 'aborted' : 'error:' + (error instanceof RouterError ? error.kind : 'unknown') });
        throw error;
      }
    } };
  }

  const turns = createTurns({ store, clock, cleaner, measure, extractor: options.extractor ?? defaultExtractor, acquire,
    track: (saveId, turnId, userId) => { turnOwners.set(turnId, saveId); nodeOwners.set(userId, saveId); },
    trackNode: (saveId, nodeId) => { nodeOwners.set(nodeId, saveId); },
    prepare, model, seed: turnSeed, classify: classifyIntent, attemptGate, dice: rollGate,
    rule: (input) => rule({ ...input, pace, world }), fallbackRule: fallbackRuling,
    front(input) {
      const { context, frontPipeline: config } = readLocalConfig(data);
      return runFront({ ...input, world, clock, context, config, signal: AbortSignal.any([input.signal, lifetime.signal]) });
    },
    leakGuard: (ids) => replayLeakGuard(world, ids), editReason,
    assemble: assembleNarrator, continueContext: continuationContext, narrate, rejected: deltaWriteRejection, publish: events.publish,
  });
  const companions = createCompanions({ store, clock, emit: events.emitGlobal, router: (saveId) => model(saveId, null),
    prepare(saveId, input) {
      const { snap, lore } = store(saveId).snapshot(undefined, undefined, undefined, input);
      const deps = dependencies(lore, 'npc_companion');
      return { req: { profile: 'npc_companion', saveId, headNodeId: snap.headNodeId, genType: 'background',
        seed: turnSeed(saveId, snap.headNodeId), focus: { npcId: input.npcId }, ...(input.input === undefined ? {} : { input: input.input }) },
      snap: { ...snap, loreRevision: deps.lore.revision }, deps };
    },
  });
  const seasons = createSeasons({ store, acquire, flush: (saveId) => turns.flushSelected(saveId, false),
    ...(options.seasonPlugin ? { plugin: options.seasonPlugin } : {}),
    snapshot(saveId, head) { const { snap } = store(saveId).snapshot(head); return { ...snap, loreRevision: refreshLore().revision }; },
    afterCommit: companions.afterSeason, emit: events.emitGlobal,
  });
  // A restarted process resumes the selected-answer timer, but never restarts a model stream automatically.
  for (const id of uncheckedFiles()) {
    const db = openReadonlyDb(filename(id));
    try {
      const version = db.get('PRAGMA user_version')?.user_version;
      if (typeof version === 'number' && version >= 2 && version <= SAVE_SCHEMA_VERSION
        && (db.get("SELECT node_id FROM response_effects WHERE status = 'pending' LIMIT 1")
        || db.get("SELECT id FROM turn_runs WHERE status = 'streaming' LIMIT 1"))) store(id);
    } finally { db.close(); }
  }

  function getSave(id: string) { const writer = store(id); writer.observe(); return writer.detail(id); }
  function getState(id: string, head?: string) { const writer = store(id); writer.observe(); return writer.state(head); }
  function getTree(id: string, query: TreeQuery = {}) {
    const writer = store(id);
    const checked = TreeQuerySchema.parse(query);
    if (checked.from) writer.node(checked.from);
    return writer.tree(checked);
  }
  function createTurn(id: string, request: TurnCreateRequest) {
    const { headNodeId, input } = TurnCreateRequestSchema.parse(request);
    return turns.create(id, headNodeId, input);
  }
  function getRun(id: string) {
    const writer = store(findOwner('turn', id));
    const run = writer.readRun(id);
    if (!run) throw missing('turn');
    return { writer, run };
  }
  function readTurnEvents(turnId: string, after = 0) { return getRun(turnId).writer.history(turnId, after); }
  function abortTurn(turnId: string) { getRun(turnId); return turns.abort(turnId); }
  function swipe(nodeId: string) { return turns.regenerate(findOwner('node', nodeId), nodeId, 'swipe'); }
  function continueTurn(nodeId: string) { return turns.regenerate(findOwner('node', nodeId), nodeId, 'continue'); }
  function select(nodeId: string) {
    const id = findOwner('node', nodeId);
    return exclusive(id, () => {
      const result = store(id).select(nodeId);
      turns.scheduleSelected(id);
      return result;
    });
  }
  function edit(nodeId: string, text: string) { return turns.edit(findOwner('node', nodeId), nodeId, text); }
  function hide(nodeId: string, hidden: boolean) {
    const id = findOwner('node', nodeId);
    return exclusive(id, () => store(id).hide(nodeId, hidden));
  }
  function switchBranch(id: string, nodeId: string) {
    return exclusive(id, () => {
      const result = store(id).switchBranch(nodeId);
      nodeOwners.set(store(id).head(), id);
      turns.scheduleSelected(id);
      companions.afterSeason(id);
      return result;
    });
  }
  function checkpoint(id: string, request: { name: string; nodeId: string }) {
    const args = CheckpointCreateRequestSchema.parse(request);
    return exclusive(id, () => store(id).checkpoint(args.name, args.nodeId));
  }
  function inspector(turnId: string) { return getRun(turnId).writer.inspector(turnId); }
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
      return result;
    });
  }

  return {
    createSave, listSaves, getSave, getState, getTree, createTurn, startTurn: createTurn, abortTurn,
    save: getSave, state: getState, tree: getTree, turn: createTurn, abort: abortTurn,
    swipe, select, continue: continueTurn, continueTurn, edit, hide, switchBranch, checkpoint,
    inspector, inspectorDiff, advance: seasons.advance, advanceSeason: seasons.advance, dial,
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
      const { contentRaw: _, dayInSeason: _day, shichen: _shichen, ...node } = store(findOwner('node', nodeId)).node(nodeId);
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
        nodeOwners.delete(nodeId);
        return result;
      });
    },
    watchEvents: events.watchGlobal, subscribeEvents: events.subscribeEvents, refreshLoreRevision: () => refreshLore().revision,
    assembleCompanion: companions.assemble, generateCompanion: companions.generate,
    queueJade: (id: string, draft: JadeDraft) => companions.queue(id, draft),
    listJade: (id: string, threadId?: string) => store(id).jade(threadId),
    markJadeRead: (id: string, jadeId: string) => store(id).markJade(jadeId),
    listChronicle: (id: string) => store(id).chronicle(),
    beginOnline: companions.enter, pulseOnline: companions.tick,
    endOnline: (id: string, sessionId?: number) => companions.tick(id, sessionId, true),
    close() {
      if (closed) return;
      closed = true;
      turns.close(); lifetime.abort(); seasons.close(); companions.close(); events.close();
      for (const writer of stores.values()) writer.close();
      stores.clear();
      if (!options.world) world.close();
    },
  };
}

export type StoryEngine = ReturnType<typeof createEngine>;
