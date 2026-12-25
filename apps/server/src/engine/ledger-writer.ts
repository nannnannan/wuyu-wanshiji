import { gzipSync, gunzipSync } from 'node:zlib';
import { z } from 'zod';
import { PLAYER_BOOK_ID, PlayerBookContextSchema, type PlayerBookGuard, type PlayerInk } from '@wuyu/shared';
import { playerWorldbook, readPlayerPage } from '../domain/memory/index.ts';
import { ensurePlayerBook, writePlayerPage } from '../domain/state/write/index.ts';
import {
  ArcVisibilitySchema, AssembledContextSchema, CategoryCodeSchema, CharacterDraftSchema, DELTA_POLICY, DeltaOpSchema, EntityStateSchema,
  InspectorSnapshotSchema, isPlaceCategory, publicPlayerDetail, realmVisibility, LoreIdSchema, mergeKind, MortalRegionSchema, NarratorBriefSchema, RegionSchema, ROLE_SPECS,
  contextUsage, CrisisConfigPatchSchema, CrisisDrawSchema, CrisisPatchSchema, ContextPreferencePatchSchema,
  DailyRestoreSchema, PresetPatchSchema, NarrativePresetConfigSchema, isBlankDay, DailySummaryGenerateSchema, DailySummaryPatchSchema, DailySummaryQuerySchema, yearAtSeason,
  SCOPE_POLICY, SEASONS_PER_YEAR, YEAR_FLOW, YearStatusSchema, SaveDetailSchema, SourceSchema, TurnStreamEventSchema,
} from '@wuyu/shared';
import type {
  ContextPreferencePatch, CrisisConfigPatch, CrisisDraw, CrisisPatch, DailySummary, DailySummaryGenerate, DailySummaryPatch,
  DailySummaryQuery, DailyRestore, PresetPatch, PublicCrisisTemplate, RevisionGuard, MemoryTask, DynamicLorePatch, ObsessionPolarity,
} from '@wuyu/shared';
import { activeSignals, readCrises } from '../domain/crises/index.ts';
import type { DailyEvidence } from '../domain/memory/index.ts';
import { deliveredLetters, narrativePreset, npcPatches, readCastMemory, versionsForDay, activeSummary, managedEntries, preferences, summarizeDay, summaryLines, visibleSummaries } from '../domain/memory/index.ts';
import { configureCrises, crisisActions, keepVersion, editSummary, refineSummary, saveSummary, setPreferences } from '../domain/state/write/index.ts';
import type { AgentRole, ArcVisibility, AssembledContext, CharacterDraft, DeltaOp, InspectorSnapshot, NarratorBrief, PathNode, ReadSnapshot, SaveMode, Source, StateSnapshot, TreeQuery, TurnActivation, Uncertainty, WorldClock } from '@wuyu/shared';
import { phrasesForFts } from '../context/activate/index.ts';
import { addUncertainty, gzipInspector, hashText, readInspector } from '../context/inspector/index.ts';
import type { Segment } from '../context/render/index.ts';
import { clockAtSeason, nextDayBoundary, observeClock, worldDay } from '../domain/clock/index.ts';
import { FrozenVerdictSchema, normalizeAttemptKey, readAttempts, readClockLedger, readVerdict } from '../domain/ledger/index.ts';
import type { AttemptOutcome, FrozenVerdict } from '../domain/ledger/index.ts';
import { buildDynamicEmbeddingText } from '../domain/lore/read/index.ts';
import { JadeDraftSchema, MemoryDraftSchema, jadeThread, memoryVisibility, readChronicle, readJade, readMemory } from '../domain/memory/index.ts';
import { ineligibleMemoryNodes, isMemoryEligibleNode } from '../domain/memory/index.ts';
import type { JadeDraft } from '../domain/memory/index.ts';
import { baselineForReplay, entity, lastDeltaSeq, packState, presentNpcEntityIds, publicState, readMaterializedLore, readMaterializedState, readWorldClock, replayState, stateBonds, stateLore } from '../domain/state/read/index.ts';
import type { Pace, ReplayState, StoredDelta, StoredEntity } from '../domain/state/read/index.ts';
import { appendDeltas, appendMemory, deltaEntityIds, materialize, materializeAcceptedDeltas, storyId, writeSceneProjection, WriteRejected } from '../domain/state/write/index.ts';
import type { CatalogLookup } from '../domain/state/write/index.ts';
import { activeHead, promptPath, readActivations, readCheckpoints, readNode, readTree, readTreePath } from '../domain/tree/index.ts';
import type { StoryNode } from '../domain/tree/index.ts';
import { advanceArc, FortuneArcDraftSchema, publicArcs, readArcs, readNews, realmRank } from '../domain/world/index.ts';
import type { ArcEvent, FortuneArc } from '../domain/world/index.ts';
import { migrateSave, openWritableDb, upgradeSaveV2, upgradeSaveV3, upgradeSaveV4, upgradeSaveV5, upgradeSaveV6, upgradeSaveV7, upgradeSaveV8, upgradeSaveV9 } from '../infra/db/index.ts';
import type { Db, DbRow } from '../infra/db/index.ts';
import { readDynamicLoreVectors, searchDynamicLore } from '../infra/db/read/index.ts';
import { ActivityScoreSchema, EngineError, ExtractionSchema, SeasonGraphSchema, SeasonProposalSchema, seasonWarnings } from './contracts/index.ts';
import { annualEvidence } from './season/index.ts';
import type {
  CompletedProse, DurableEvent, EngineClock, ReservedRun, Run, RunKind, RunStatus, SeasonBasis, SeasonGraph, SeasonJob, SeasonJobStatus,
  SeasonResult, SelectedResponse, StateWrite, StreamPayload, VerdictDraft,
} from './contracts/index.ts';
import type { FrontEvidence, FrontTaskStore } from './pipeline/index.ts';
import { inputHash, isScribe, leaseMs, onlineOnly, taskEnabled, taskKey, taskScopeKey } from './tasks/index.ts';
import type { BackgroundRole, MergeDecision, MergeProposal, Task, TaskBasis, TaskEffects, TaskInput, TaskProduct, TaskSettings, TaskStore } from './tasks/index.ts';

const defaultExtractionDelayMs = 800;
const iso = (now: number) => new Date(now).toISOString();
const ok = { ok: true } as const;
const noNode = () => new EngineError('node_not_found', '没有找到这一楼。', 404);
const noTurn = () => new EngineError('turn_not_found', '没有找到这一回合。', 404);
const moved = () => new EngineError('head_changed', '当前剧情位置已变化，请刷新后再试。');
const sealed = () => new EngineError('season_sealed', '这一年已经落定，不能改写这一楼。');
const nodeStamp = ({ dayInSeason, shichen, season }: WorldClock) => ({ day: dayInSeason, shichen, season });
const runMap = (row: DbRow): Run => ({
  id: String(row.id), userNodeId: String(row.user_node), outputNodeId: row.output_node === null ? null : String(row.output_node),
  kind: row.gen_type as RunKind, seed: Number(row.seed), status: row.status as RunStatus,
});

export interface DynamicEmbeddingSpec {
  readonly signature: string;
  readonly model: string;
  readonly dim: number;
  readonly sendDimensions: boolean;
  embedBatch(texts: readonly string[], signal: AbortSignal): Promise<readonly ArrayLike<number>[]>;
}
export type DynamicEmbedder = () => DynamicEmbeddingSpec | undefined;

const DYNAMIC_EMBED_BATCH_SIZE = 16;
const DYNAMIC_EMBED_MAX_QUEUE = 128;
const DYNAMIC_EMBED_TIMEOUT_MS = 10_000;
const DYNAMIC_EMBED_MAX_ATTEMPTS = 2;

function usableDynamicVectorBlob(blob: unknown, dim: number): blob is Uint8Array {
  if (!(blob instanceof Uint8Array) || blob.byteLength !== dim * 4) return false;
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  let normSq = 0;
  for (let i = 0; i < dim; i++) normSq += view.getFloat32(i * 4, true) ** 2;
  return Number.isFinite(normSq) && normSq > 0;
}

function encodeDynamicVectorBlob(vector: ArrayLike<number>, dim: number): Uint8Array | undefined {
  if (!vector || vector.length !== dim) return undefined;
  let normSq = 0;
  for (let i = 0; i < dim; i++) {
    const val = vector[i]!;
    if (!Number.isFinite(val)) return undefined;
    normSq += val * val;
  }
  if (!Number.isFinite(normSq) || normSq <= 0) return undefined;
  const norm = Math.sqrt(normSq);
  const out = new Uint8Array(dim * 4);
  const view = new DataView(out.buffer);
  for (let i = 0; i < dim; i++) view.setFloat32(i * 4, vector[i]! / norm, true);
  return out;
}

interface WriterOptions {
  taskSettings?: () => TaskSettings;
  memoryAliases?: (input: string) => readonly string[];
  crises?: () => readonly PublicCrisisTemplate[];
  publicName?: (id: string) => string | undefined;
  refineDaily?: (saveId: string, taskId: string, summaryId: string, evidence: DailyEvidence, locks: string[]) =>
    Promise<{ text?: string; reason?: string }>;
  memoryGuard?: (locks: string[]) => (text:string, npcId:string) => string;
  safeEdited?: (content: string, locks: string[]) => string;
  summaryUpdated?: (saveId: string, headNodeId: string) => void;
  clock: EngineClock; catalog: CatalogLookup; pace: Pace;
  newId?: (ms: number) => string;
  extractionDelayMs?: number | undefined;
  dynamicEmbedder?: DynamicEmbedder | undefined;
}
interface Initialization {
  pack?: import('@wuyu/shared').PackChoice;
  id: string; name: string; mode: SaveMode; tz: string; worldRevision: number;
  character: CharacterDraft; locationId: string | null; npcs: StoredEntity[];
  presentNpcIds?: readonly string[] | undefined;
}
type SeasonLock = Extract<import('@wuyu/shared').SeasonAdvanceResponse, { locked: true }>;

const DeltaBatchSchema = z.strictObject({
  source: SourceSchema,
  ops: z.array(DeltaOpSchema),
  nodeId: z.string().min(1),
  verdictId: FrozenVerdictSchema.shape.id.optional(),
});
const mergeOps = z.array(DeltaOpSchema).max(32);
const roleToSource = { npc_life: 'npc_life', 'macro.location': 'steward', npc_companion: 'system',
  extractor: 'extractor', lore_scribe: 'system', memory_compactor: 'system' } as const;
const roleToEffect = { npc_life: 'life', 'macro.location': 'ambient', npc_companion: 'companion',
  extractor: 'extraction', lore_scribe: 'lore_scribe', memory_compactor: 'memory' } as const;
type Effects = { task?: TaskEffects; released?: { scope: string; actorId: string; arriving?: string }[] };
const changed = (row: { changes: number | bigint }) => Number(row.changes) > 0;

function deltaBatchFor(trusted: Parameters<typeof appendDeltas>[0]) {
  const { nodeId, provenance } = trusted;
  const verdictId = 'verdict' in provenance ? provenance.verdict.id : undefined;
  return function writeDeltaBatch(input: unknown) {
    const parsed = DeltaBatchSchema.safeParse(input);
    if (!parsed.success) throw new WriteRejected('invalid_delta_shape');
    const batch = parsed.data;
    if (batch.source !== provenance.kind || batch.nodeId !== nodeId || batch.verdictId !== verdictId
      || (verdictId === undefined && Object.hasOwn(batch, 'verdictId'))) {
      throw new WriteRejected('delta_batch_context_mismatch');
    }
    return appendDeltas(trusted, batch.ops);
  };
}

// This is the only engine file that opens a writable save or imports its state writer.
export function openSaveWriter(file: string, options: WriterOptions, init?: Initialization) {
  const { clock, catalog, pace } = options;
  const extractionDelayMs = options.extractionDelayMs ?? defaultExtractionDelayMs;
  if (!Number.isSafeInteger(extractionDelayMs) || extractionDelayMs < 0) throw new Error('Invalid extraction delay');
  const newId = options.newId ?? storyId;
  const id = () => newId(clock.now());
  const at = () => iso(clock.now());
  const db = openWritableDb(file);
  let meta: ReturnType<typeof upgradeSaveV9>;
  let cachedPath: { nodes: readonly StoryNode[]; positions: Map<string, number> } | undefined;
  let activationCache: { head: string; length: number; rows: TurnActivation[] } | undefined;
  let writerClosed = false;
  const embedAbort = new AbortController();
  let embedScheduled = false;
  let embedRunning: Promise<void> | undefined;
  let embedDirty = false;
  let lastEmbedSignature: string | undefined;
  const failedEmbedHashes = new Map<string, number>();

  function parseDynamicSourceRow(row: DbRow) {
    let keys: string[] = [];
    let bodyJson: Record<string, unknown> = {};
    try {
      const parsedKeys: unknown = JSON.parse(String(row.keys_json ?? '[]'));
      if (Array.isArray(parsedKeys)) keys = parsedKeys.filter((k): k is string => typeof k === 'string');
    } catch { /* Keep empty keys on malformed row. */ }
    try {
      const parsedBody: unknown = JSON.parse(String(row.body_json ?? '{}'));
      if (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
        bodyJson = parsedBody as Record<string, unknown>;
      }
    } catch { /* Keep empty body_json on malformed row. */ }
    const category = CategoryCodeSchema.safeParse(row.category);
    const region = RegionSchema.safeParse(row.region);
    if (!category.success || !region.success || typeof row.id !== 'string') return undefined;
    const { text, textHash } = buildDynamicEmbeddingText({
      id: row.id,
      category: category.data,
      title: String(row.title ?? ''),
      region: region.data,
      summary_compact: String(row.summary_compact ?? ''),
      content_core: String(row.content_core ?? ''),
      keys,
      body_json: bodyJson,
    });
    return { id: row.id, text, textHash };
  }

  function refreshTargetSignature(spec: DynamicEmbeddingSpec): void {
    if (lastEmbedSignature !== spec.signature) {
      lastEmbedSignature = spec.signature;
      failedEmbedHashes.clear();
    }
  }

  function restoreAndCollectMissingDynamicVectors(model: string, dim: number): Array<{ id: string; text: string; textHash: string }> {
    const rows = db.all(
      'SELECT id, category, title, region, summary_compact, content_core, keys_json, body_json FROM dynamic_lore WHERE id<>? ORDER BY id',PLAYER_BOOK_ID,
    );
    if (!rows.length) return [];
    const existing = new Map(
      db.all('SELECT lore_id, text_hash FROM dynamic_lore_vectors WHERE model = ? AND dim = ? AND length(vec) = ?', model, dim, dim * 4)
        .map((r) => [String(r.lore_id), String(r.text_hash)]),
    );
    const findCache = db.prepare('SELECT vec FROM dynamic_lore_vector_cache WHERE text_hash = ? AND model = ? AND dim = ?');
    const putActive = db.prepare(
      'INSERT OR REPLACE INTO dynamic_lore_vectors(lore_id, model, dim, text_hash, vec, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const missing: Array<{ id: string; text: string; textHash: string }> = [];
    const stamp = at();
    for (const raw of rows) {
      const parsed = parseDynamicSourceRow(raw);
      if (!parsed) continue;
      if (existing.get(parsed.id) === parsed.textHash) continue;
      const cachedVec = findCache.get(parsed.textHash, model, dim)?.vec;
      if (usableDynamicVectorBlob(cachedVec, dim)) {
        putActive.run(parsed.id, model, dim, parsed.textHash, cachedVec, stamp);
        continue;
      }
      const failKey = `${model}:${dim}:${parsed.textHash}`;
      if ((failedEmbedHashes.get(failKey) ?? 0) >= DYNAMIC_EMBED_MAX_ATTEMPTS) continue;
      if (missing.length < DYNAMIC_EMBED_MAX_QUEUE) missing.push(parsed);
    }
    return missing;
  }

  function recordEmbedFailure(failKey: string): void {
    failedEmbedHashes.set(failKey, (failedEmbedHashes.get(failKey) ?? 0) + 1);
    if (failedEmbedHashes.size > 512) failedEmbedHashes.delete(failedEmbedHashes.keys().next().value!);
  }

  async function pumpDynamicEmbed(): Promise<void> {
    if (embedRunning) {
      embedDirty = true;
      return;
    }
    const task = (async () => {
      while (embedDirty && !writerClosed && !embedAbort.signal.aborted) {
        embedDirty = false;
        let spec: DynamicEmbeddingSpec | undefined;
        try { spec = options.dynamicEmbedder?.(); } catch { spec = undefined; }
        if (!spec || !spec.model.trim() || !Number.isSafeInteger(spec.dim) || spec.dim < 1 || spec.dim > 8_192) break;
        refreshTargetSignature(spec);
        let missing: Array<{ id: string; text: string; textHash: string }>;
        try {
          missing = db.isTransaction
            ? restoreAndCollectMissingDynamicVectors(spec.model, spec.dim)
            : db.transaction(() => restoreAndCollectMissingDynamicVectors(spec.model, spec.dim));
        } catch { break; }
        if (!missing.length) break;

        const byHash = new Map<string, { text: string; textHash: string; ids: string[] }>();
        for (const item of missing) {
          const group = byHash.get(item.textHash);
          if (group) group.ids.push(item.id);
          else byHash.set(item.textHash, { text: item.text, textHash: item.textHash, ids: [item.id] });
        }
        const unique = [...byHash.values()];
        for (let offset = 0; offset < unique.length; offset += DYNAMIC_EMBED_BATCH_SIZE) {
          if (writerClosed || embedAbort.signal.aborted) break;
          const chunk = unique.slice(offset, offset + DYNAMIC_EMBED_BATCH_SIZE);
          let vectors: readonly ArrayLike<number>[] | undefined;
          try {
            const batchSignal = AbortSignal.any([embedAbort.signal, AbortSignal.timeout(DYNAMIC_EMBED_TIMEOUT_MS)]);
            vectors = await spec.embedBatch(chunk.map((item) => item.text), batchSignal);
          } catch {
            if (!writerClosed && !embedAbort.signal.aborted) {
              for (const item of chunk) recordEmbedFailure(`${spec.model}:${spec.dim}:${item.textHash}`);
            }
            continue;
          }
          if (writerClosed || embedAbort.signal.aborted) break;
          if (!Array.isArray(vectors) || vectors.length !== chunk.length) {
            for (const item of chunk) recordEmbedFailure(`${spec.model}:${spec.dim}:${item.textHash}`);
            continue;
          }
          const encoded = chunk.map((item, idx) => {
            const blob = encodeDynamicVectorBlob(vectors[idx]!, spec.dim);
            if (!blob) recordEmbedFailure(`${spec.model}:${spec.dim}:${item.textHash}`);
            return blob;
          });
          try {
            db.transaction(() => {
              const stamp = at();
              const putCache = db.prepare(
                'INSERT OR REPLACE INTO dynamic_lore_vector_cache(text_hash, model, dim, vec, updated_at) VALUES (?, ?, ?, ?, ?)',
              );
              const readRow = db.prepare(
                'SELECT id, category, title, region, summary_compact, content_core, keys_json, body_json FROM dynamic_lore WHERE id = ?',
              );
              const putActive = db.prepare(
                'INSERT OR REPLACE INTO dynamic_lore_vectors(lore_id, model, dim, text_hash, vec, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
              );
              for (let i = 0; i < chunk.length; i++) {
                const blob = encoded[i];
                const item = chunk[i]!;
                if (!blob) continue;
                failedEmbedHashes.delete(`${spec.model}:${spec.dim}:${item.textHash}`);
                putCache.run(item.textHash, spec.model, spec.dim, blob, stamp);
                for (const loreId of item.ids) {
                  const current = readRow.get(loreId);
                  if (!current) continue;
                  const parsed = parseDynamicSourceRow(current);
                  if (parsed && parsed.textHash === item.textHash) {
                    putActive.run(loreId, spec.model, spec.dim, item.textHash, blob, stamp);
                  }
                }
              }
            });
          } catch { /* Never let background embedding fail or crash the save writer. */ }
        }
      }
    })().finally(() => {
      embedRunning = undefined;
      if (embedDirty && !writerClosed && !embedAbort.signal.aborted) scheduleDynamicEmbed();
    });
    embedRunning = task;
    await task;
  }

  function scheduleDynamicEmbed(): void {
    if (writerClosed || embedAbort.signal.aborted || !options.dynamicEmbedder) return;
    embedDirty = true;
    if (embedScheduled || embedRunning) return;
    embedScheduled = true;
    queueMicrotask(() => {
      embedScheduled = false;
      if (!writerClosed && !embedAbort.signal.aborted) void pumpDynamicEmbed();
    });
  }

  function syncAndScheduleDynamicEmbed(): void {
    if (writerClosed || embedAbort.signal.aborted || !options.dynamicEmbedder) return;
    let spec: DynamicEmbeddingSpec | undefined;
    try { spec = options.dynamicEmbedder(); } catch { spec = undefined; }
    if (!spec || !spec.model.trim() || !Number.isSafeInteger(spec.dim) || spec.dim < 1 || spec.dim > 8_192) return;
    refreshTargetSignature(spec);
    try {
      const missing = db.isTransaction
        ? restoreAndCollectMissingDynamicVectors(spec.model, spec.dim)
        : db.transaction(() => restoreAndCollectMissingDynamicVectors(spec.model, spec.dim));
      if (missing.length > 0) scheduleDynamicEmbed();
    } catch { /* Non-fatal fallback to FTS/keyword recall. */ }
  }

  async function flushDynamicEmbeddings(): Promise<void> {
    while (!writerClosed && (embedScheduled || embedRunning)) {
      if (embedRunning) await embedRunning;
      else await new Promise<void>((resolve) => queueMicrotask(resolve));
    }
  }

  function retryDynamicEmbeddings(): void {
    failedEmbedHashes.clear();
    syncAndScheduleDynamicEmbed();
  }

  function materializeState(nextState: ReplayState): void {
    materialize(db, nextState);
    if (nextState.dynamic.length > 0) syncAndScheduleDynamicEmbed();
  }

  function materializeDeltas(nextState: ReplayState, written: readonly StoredDelta[]): void {
    materializeAcceptedDeltas(db, nextState, written);
    if (written.some(({ op }) => op.op === 'entity.spawn' || op.op === 'lore.create' || op.op === 'lore.evolve')) {
      syncAndScheduleDynamicEmbed();
    }
  }

  try {
    if (init) migrateSave(db, { mode: init.mode, tz: init.tz, worldMasterRevision: init.worldRevision, createdAt: at() });
    upgradeSaveV2(db, at());
    upgradeSaveV3(db, at());
    upgradeSaveV4(db, at());
    upgradeSaveV5(db, at());
    upgradeSaveV6(db, at());
    upgradeSaveV7(db, at());
    upgradeSaveV8(db, at());
    meta = upgradeSaveV9(db, at());
    if (init) db.transaction(() => initialize(db, init, clock.now(), id()));
    const missing = !activeHead(db) || !db.get('SELECT season_index FROM world_clock WHERE id = 1');
    if (missing) throw new EngineError('save_uninitialized', '该档没有 S5 起始基线。', 422);
    if (!db.get("SELECT 1 FROM save_meta WHERE key = 'scene_projection_kind'")) {
      db.transaction(() => writeSceneProjection(db, replay().state));
    }
    for (const row of db.all("SELECT * FROM turn_runs WHERE status = 'streaming'")) {
      fail(runMap(row), { code: 'turn_interrupted', message: '生成中断，可以重试。', retryable: true });
    }
    db.run("UPDATE agent_tasks SET status = 'abandoned', error = 'interrupted', updated_at = ?, finished_at_ms = ? WHERE kind = 'front' AND status = 'running'", at(), clock.now());
    observe();
    // Old saves already have the character draft. Build its native, private page on first open.
    if(!init&&!db.get('SELECT 1 FROM dynamic_lore WHERE id=?',PLAYER_BOOK_ID)){
      const draft=characterDraft();
      db.transaction(()=>ensurePlayerBook(db,draft,String(
        db.get('SELECT id FROM nodes WHERE parent_id IS NULL ORDER BY rowid LIMIT 1')?.id??activeHead(db))));
    }
    if (db.get('SELECT 1 FROM dynamic_lore WHERE id<>? LIMIT 1',PLAYER_BOOK_ID)) syncAndScheduleDynamicEmbed();
  } catch (error) {
    writerClosed = true;
    embedAbort.abort();
    db.close();
    throw error;
  }

  const saveId = String(db.get("SELECT value FROM save_meta WHERE key='save_id'")?.value ?? init?.id ?? '');
  function node(nodeId: string): StoryNode {
    const row = readNode(db, nodeId);
    if (!row) throw noNode();
    return row;
  }
  function head() {
    const current = activeHead(db);
    if (!current) throw new Error('Save has no active head');
    return current;
  }
  let pathPrefixVersion = 0;
  function pathFor(nodeId: string): readonly StoryNode[] {
    // In normal play almost the whole path is immutable during a turn. Walk only the new
    // suffix, but never publish an uncommitted path or reuse cached content after an edit.
    const cache = cachedPath;
    if (!cache) node(nodeId); // Keep the engine's typed 404 for unknown or retired heads.
    let current = nodeId;
    const suffix: StoryNode[] = [];
    while (cache && suffix.length < 4) {
      const known = cache.positions.get(current);
      if (known !== undefined) {
        if (!suffix.length && known === cache.nodes.length - 1) return cache.nodes;
        const nodes = cache.nodes.slice(0, known + 1).concat(suffix.reverse());
        if (!db.isTransaction && suffix.length) {
          if (known === cache.nodes.length - 1) {
            for (const [i, floor] of suffix.entries()) cache.positions.set(floor.id, known + 1 + i);
            cachedPath = { nodes, positions: cache.positions };
          } else cachePath(nodes);
        }
        return nodes;
      }
      const next = node(current);
      suffix.push(next);
      if (!next.parentId) break;
      current = next.parentId;
    }
    const nodes = readTreePath(db, nodeId);
    if (!db.isTransaction) cachePath(nodes);
    return nodes;
  }
  function cachePath(nodes: readonly StoryNode[]) {
    pathPrefixVersion++;
    cachedPath = { nodes, positions: new Map(nodes.map(({ id }, i) => [id, i])) };
  }
  function pathActivations(path: readonly StoryNode[]): TurnActivation[] {
    const previous = activationCache;
    const extendsPrefix = previous && path[previous.length - 1]?.id === previous.head;
    if (extendsPrefix && previous.length === path.length) return previous.rows.slice();
    const added = readActivations(db, extendsPrefix ? path.slice(previous.length) : path);
    const cmp = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
    const compareRow = (a: TurnActivation, b: TurnActivation) => cmp(a.loreId, b.loreId)
      || cmp(a.userNodeId, b.userNodeId) || cmp(a.outputNodeId, b.outputNodeId);
    let rows: TurnActivation[];
    let fresh = false;
    if (!extendsPrefix) { rows = added; fresh = true; }
    else if (added.length === 0) rows = previous.rows;
    else {
      rows = new Array<TurnActivation>(previous.rows.length + added.length);
      fresh = true;
      let i = 0, j = 0, k = 0;
      while (i < previous.rows.length && j < added.length) {
        rows[k++] = compareRow(previous.rows[i]!, added[j]!) <= 0 ? previous.rows[i++]! : added[j++]!;
      }
      while (i < previous.rows.length) rows[k++] = previous.rows[i++]!;
      while (j < added.length) rows[k++] = added[j++]!;
    }
    // A completed run's output and activations are frozen. Retain the prefix and seek just
    // newly accepted replies on the next turn. A sibling path can't reuse the wrong suffix.
    if (!db.isTransaction) activationCache = { head: path.at(-1)!.id, length: path.length, rows };
    return fresh ? rows : rows.slice();
  }
  function replay(nodeId = head()) {
    return replayState(db, nodeId, pathFor(nodeId));
  }
  function currentNode(nodeId: string) {
    const row = node(nodeId);
    if (row.sealed || replay(nodeId).baseId !== replay().baseId) throw sealed();
    return row;
  }
  function readClock() { return readWorldClock(db); }
  const activePathIds = (nodeId = head()) => new Set(pathFor(nodeId).map(({ id }) => id));
  const lastSeq = () => lastDeltaSeq(db);
  function mergeBasis(): TaskBasis {
    return { head: head(), seq: lastSeq(), season: readClock().clock.seasonIndex,
      versions: Object.fromEntries(db.all('SELECT id, version FROM entities').map(({ id, version }) => [String(id), Number(version)])) };
  }
  function realLocalDay(now: number) { return worldDay(now, meta.tz, meta.dayBoundaryHour); }
  const businessDay = () => realLocalDay(Math.max(clock.now(), readClock().anchorMs));
  function observe() {
    return db.transaction(() => {
      const now = clock.now();
      const current = readClock();
      const observed = observeClock(now, current.anchorMs);
      const day = realLocalDay(observed.anchorMs);
      if (observed.anchorMs !== current.anchorMs || observed.locked !== current.rollbackLocked) {
        db.run('UPDATE world_clock SET monotonic_anchor_ms = ?, rollback_locked = ? WHERE id = 1', observed.anchorMs, Number(observed.locked));
      }
      if (observed.locked && !current.rollbackLocked) {
        db.run(`INSERT INTO clock_ledger(kind, from_season_index, to_season_index, real_local_day, real_ts_ms)
          VALUES ('rollback_detected', ?, ?, ?, ?)`, current.clock.seasonIndex, current.clock.seasonIndex, day, now);
      }
      return { ...observed, day, now };
    });
  }
  function state(nodeId?: string): StateSnapshot {
    const active = head();
    if (nodeId === undefined || nodeId === active) {
      return readMaterializedState(db, catalog.locationRegion);
    }
    const chosen = replay(nodeId).state;
    chosen.clock.lastAdvanceLocalDay = readClock().clock.lastAdvanceLocalDay;
    return branchPublicState(chosen);
  }
  function branchPublicState(replayed: ReplayState) {
    return publicState(replayed, (loc) => replayed.dynamic.find(({ id, category }) => id === loc && isPlaceCategory(category))?.region
      ?? catalog.locationRegion(loc), false);
  }
  function publicGameState(nodeId?: string): StateSnapshot {
    const game = state(nodeId);
    const visibility = ArcVisibilitySchema.parse(db.get("SELECT value FROM save_meta WHERE key = 'arc_visibility'")?.value ?? 'blind');
    const arcs = publicArcs(readArcs(db, game.clock.seasonIndex), visibility);
    return arcs.length ? { ...game, fortuneArcs: arcs } : game;
  }
  function setArcVisibility(value: ArcVisibility) {
    db.run("UPDATE save_meta SET value = ? WHERE key = 'arc_visibility'", ArcVisibilitySchema.parse(value));
    return ok;
  }
  function openFortuneArc(input: unknown) {
    const draft = FortuneArcDraftSchema.parse(input);
    db.run(`INSERT INTO fortune_arcs(id, source_ref, clues_json, created_season, status) VALUES (?, ?, ?, ?, 'latent')
      ON CONFLICT(id) DO NOTHING`,
      draft.id, draft.sourceRef, JSON.stringify(draft.clues), readClock().clock.seasonIndex);
    return draft.id;
  }
  function writeArc(arc: FortuneArc, event: ArcEvent) {
    const next = advanceArc(arc, event);
    if (next !== arc) db.run('UPDATE fortune_arcs SET status = ?, stage = ?, ignored_count = ?, updated_seq = ? WHERE id = ?',
      next.status, next.stage, next.ignoredCount, lastSeq(), arc.id);
    return next;
  }
  function markFortuneArc(id: string, event: 'wake' | 'resolve') {
    const arc = readArcs(db, readClock().clock.seasonIndex).find((row) => row.id === id);
    if (!arc) throw new EngineError('arc_not_found', '没找到这条机缘线索。', 404);
    writeArc(arc, event);
    return ok;
  }
  function respondToBrief(parent: StoryNode, text: string, responses: readonly string[], season: number) {
    const shown = parent.role === 'narrator' && parent.parentId && runForNode(parent.id)?.status === 'done' ? briefFor(parent.parentId,parent.id) : undefined;
    const clueByArc = new Map<string, string[]>();
    for (const { arcId, clue } of shown?.arcClues ?? []) clueByArc.set(arcId, [...clueByArc.get(arcId) ?? [], clue]);
    if (!clueByArc.size && !responses.length) return;
    const explicit = new Set(responses);
    const input = text.normalize('NFKC');
    for (const arc of readArcs(db, season)) {
      if (arc.status === 'latent' || arc.status === 'resolved') continue;
      const hints = clueByArc.get(arc.id);
      const answered = explicit.has(arc.id) || hints?.some((hint) => input.includes(hint.normalize('NFKC')));
      if (answered) writeArc(arc, arc.status === 'dormant' ? 'wake' : 'respond');
      if (!hints?.length || !shown || !changed(db.run('INSERT OR IGNORE INTO fortune_arc_responses VALUES (?, ?)', arc.id, shown.userNodeId))) continue;
      if (!answered) writeArc(arc, 'ignore');
    }
  }
  function noticeBrief(userNodeId: string, season: number) {
    const shown = briefFor(userNodeId,head())?.arcClues ?? [];
    if (!shown.length) return;
    for (const arc of readArcs(db, season)) {
      const hints = shown.filter(({ arcId }) => arcId === arc.id).map(({ clue }) => clue);
      if (!hints.length || arc.status === 'dormant' || arc.status === 'resolved') continue;
      writeArc(arc, 'show');
      db.run('UPDATE fortune_arcs SET clues_json = ? WHERE id = ?', JSON.stringify([...new Set([...arc.clues, ...hints])]), arc.id);
    }
  }
  const loreSearchAt = (base: string, seq: number) => (query: string, limit: number) =>
    head() === base && lastSeq() === seq ? searchDynamicLore(db, query, limit) : undefined;
  const loreVectorsAt = (base: string, seq: number) => (model: string, dim: number) =>
    head() === base && lastSeq() === seq ? readDynamicLoreVectors(db, model, dim) : undefined;
  const memoryAliases = options.memoryAliases;
  function memorySceneKeys(state: ReplayState): string[] {
    const cast = presentNpcEntityIds(state);
    const location = entity(state, 'player')?.state.locationId;
    return [...new Set([...location ? [location] : [], ...cast.flatMap((id) => [id, entity(state, id)?.loreId ?? id])])];
  }
  // V4–V8 replies did not stamp silent participants. Recover IDs only from the matching frozen public cast.
  const legacyCasts = new Map<string, string[]>();
  const needsLegacyCast = !!db.get(`SELECT 1 FROM nodes n JOIN turn_briefs b ON n.parent_id=b.user_node
    WHERE n.role='narrator' AND n.present_npcs_json IS NULL LIMIT 1`);
  let cachedFloors: { version: number; length: number; userNodeId?: string; floors: PathNode[] } | undefined;
  function visiblePath(path: readonly StoryNode[], userNodeId?:string) {
    if (!needsLegacyCast && cachedFloors && cachedFloors.version === pathPrefixVersion && cachedFloors.length <= path.length
      && cachedPath?.nodes === path && cachedFloors.length >= 4) {
      const prevLen = cachedFloors.length;
      const oldUserIdx = cachedFloors.userNodeId ? cachedPath.positions.get(cachedFloors.userNodeId) ?? prevLen : prevLen;
      const newUserIdx = userNodeId ? cachedPath.positions.get(userNodeId) ?? prevLen : prevLen;
      const recomputeFrom = Math.max(0, Math.min(prevLen - 2, oldUserIdx, newUserIdx));
      const tail = promptPath(path.slice(recomputeFrom), userNodeId);
      const floors = cachedFloors.floors.slice(0, recomputeFrom).concat(tail);
      if (!db.isTransaction) cachedFloors = { version: pathPrefixVersion, length: path.length, ...(userNodeId ? { userNodeId } : {}), floors };
      return floors;
    }
    const floors=promptPath(path,userNodeId);
    if (!needsLegacyCast) {
      if (!db.isTransaction && cachedPath?.nodes === path) {
        cachedFloors = { version: pathPrefixVersion, length: path.length, ...(userNodeId ? { userNodeId } : {}), floors };
      }
      return floors;
    }
    return floors.map((floor,index) => {
      const parent=path[index-1];
      if (floor.role!=='narrator' || floor.presentNpcIds || parent?.role!=='user' || parent.hidden) return floor;
      let ids=legacyCasts.get(parent.id);
      if (!ids) {
        try { ids=frozenBrief(parent.id)?.cast.map(actor=>actor.npcId) ?? []; }
        catch { ids=[]; } // An unreadable old receipt is not evidence of a meeting.
        legacyCasts.set(parent.id,ids);
      }
      return ids.length ? {...floor,presentNpcIds:ids} : floor;
    });
  }
  function actorRecall(groups: readonly (readonly string[])[], preset = narrativePreset(db, saveId)) {
    const { memoryPerCharMin:min, memoryPerCharMax:max } = preset.summary;
    return { min, max, groups };
  }
  function visibleBonds(branch: ReplayState, path: readonly StoryNode[]) {
    const bonds = stateBonds(branch);
    if (!bonds.length || bonds.every(b => !b.sourceNode)) return bonds;
    const hidden = new Set(path.filter(n => n.hidden).map(n => n.id));
    return bonds.filter(b => !b.sourceNode || !hidden.has(b.sourceNode));
  }
  function playerPage(){
    const config=options.taskSettings?.();
    const enabled=!!config&&taskEnabled('lore_scribe',config);
    return playerWorldbook(db,pathFor(head()),enabled,enabled&&!!config?.scribe.autoFillLore);
  }
  function savePlayerPage(guard:PlayerBookGuard,change:{ink:PlayerInk}|{supplement:string}){
    return db.transaction(()=>{
      const current=readPlayerPage(db);
      if(!current)throw new EngineError('no_player_page','当前存档没有人设词条。',404);
      if(head()!==guard.expectedHeadNodeId||current.page.revision!==guard.expectedRevision)throw moved();
      writePlayerPage(db,change);
      return playerPage()!;
    });
  }
  const spoilerCheck = db.prepare("SELECT 1 FROM nodes WHERE taint = 'spoiler_risk' LIMIT 1");
  const lastAdvanceDayCheck = db.prepare('SELECT last_advance_local_day FROM world_clock WHERE id = 1');
  const recentFtsCache = new Map<string, string[]>();
  const recentPhrases = (text: string) => {
    let hit = recentFtsCache.get(text);
    if (!hit) {
      hit = phrasesForFts(text).slice(0, 3);
      if (recentFtsCache.size >= 64) recentFtsCache.clear();
      recentFtsCache.set(text, hit);
    }
    return hit;
  };
  function snapshot(nodeId?: string, userNodeId?: string, turnId?: string, options?: { npcId: string; threadId: string; input?: string | undefined }) {
    const currentHead = head();
    const targetNodeId = nodeId ?? currentHead;
    const branch = replay(targetNodeId);
    const { state: replayed, path } = branch;
    const game = branchPublicState(replayed);
    const lastDay = lastAdvanceDayCheck.get()?.last_advance_local_day;
    game.clock.lastAdvanceLocalDay = typeof lastDay === 'string' ? lastDay : null;
    const player = entity(replayed, 'player')!;
    const page=options?undefined:playerWorldbook(db,path,false,false);
    // Legacy inline fields also feed the judge, NPC namecards and macros. Only change
    // this model snapshot, never the replay, persisted values or the player's state API.
    const profile = game.player;
    profile.obsession = publicPlayerDetail(profile.obsession) || '未详';
    if (profile.customRoleLabel) profile.customRoleLabel = publicPlayerDetail(profile.customRoleLabel) || undefined;
    for (const shift of profile.obsessionHistory ?? []) {
      shift.from = publicPlayerDetail(shift.from) || '未详';
      shift.to = publicPlayerDetail(shift.to) || '未详';
    }
    const verdict = userNodeId ? readVerdict(db, userNodeId) : undefined;
    const active = targetNodeId === currentHead;
    const currentSeq = active ? lastSeq() : 0;
    const npcMeta = Object.fromEntries(replayed.entities.filter(({ id }) => id !== 'player').map((row) => [
      row.loreId ?? row.id, { entityId: row.id, state: row.state },
    ]));
    const visible = visiblePath(path, userNodeId);
    const hasSpoiler = !!spoilerCheck.get();
    const prompt = hasSpoiler
      ? visible.map((floor, i) => path[i]?.taint === 'spoiler_risk' && floor.role === 'narrator'
        ? { ...floor, contentCanon: acceptedText(floor.id), summary: null } : floor)
      : visible;
    const recent: string[] = [];
    for (let i = prompt.length - 1; i >= 0 && recent.length < 6; i--) {
      if (prompt[i]!.role !== 'system_note' && prompt[i]!.id !== userNodeId) recent.push(prompt[i]!.contentCanon);
    }
    const input = options?.input ?? (userNodeId ? prompt.findLast(({ id }) => id === userNodeId)?.contentCanon : undefined);
    const terms = [...new Set([...phrasesForFts(input ?? '').slice(0, 10),
      ...recent.flatMap(recentPhrases)])].slice(0, 16);
    const actorIds = (options ? [options.npcId] : game.scene.npcIds).flatMap((id) => [id, npcMeta[id]?.entityId ?? id]);
    const signals = activeSignals(db, path);
    const prefs = preferences(db, saveId);
    const preset = narrativePreset(db, saveId);
    const positions = cachedPath?.nodes === path ? cachedPath.positions : undefined;
    const memory = readMemory(db, positions ?? path, game.clock.seasonIndex,
      { locationId: options ? npcMeta[options.npcId]?.state.locationId ?? null : game.scene.locationId,
      actorIds, actorRecall:actorRecall((options ? [options.npcId] : game.scene.npcIds).map(id => [id,npcMeta[id]?.entityId ?? id]), preset), terms: input?.trim().length === 2 ? [input.trim(), ...terms] : terms,
      entityMatches: input ? memoryAliases?.(input) ?? [] : [],
      ...(active ? {} : { commitments: replayed.commitments ?? [] }) });
    return {
      snap: {
        headNodeId: targetNodeId, loreRevision: meta.worldMasterRevision, state: game, messages: [], flags: replayed.flags,
        path: prompt, ...(userNodeId ? { currentUserNodeId: userNodeId } : {}),
        turnActivations: pathActivations(path), playerName: publicPlayerDetail(player.name) || '旅人',
        ...(page?{playerBook:PlayerBookContextSchema.parse({content:page.content,summary:page.summary,
          highlights:page.highlights,supplement:page.supplement,recent:page.recent})}:{}),
        activeEventIds: signals.map((item) => item.templateId),
        npcMeta, preset, npcPatches: npcPatches(db, saveId, actorIds),
        memory: { ...memory, bonds: visibleBonds(replayed, path),
          managed: managedEntries(prefs, summaryLines(db, saveId, path, prefs, positions), signals),
          ...(options ? { thread: jadeThread(db, options.threadId, options.npcId, game.clock.seasonIndex, new Set(path.filter(n => !n.hidden).map(n => n.id))) } : {}) },
        ...(verdict ? { verdict: { intent: verdict.intent, verdict: verdict.ruling.verdict, id: verdict.id, guidance: verdict.ruling.guidance } } : {}),
        ...(turnId ? { turnId } : {}),
      },
      lore: {
        ...stateLore(replayed),
        ...(active ? { search: loreSearchAt(targetNodeId, currentSeq), vectors: loreVectorsAt(targetNodeId, currentSeq) } : {}),
      }, lifeNo: replayed.life.no,
    };
  }
  function yearStatus() {
    const seen = observe();
    const lock = seasonLock(seen);
    const { year, season, seasonIndex, lastAdvanceLocalDay } = readClock().clock;
    const latest = db.get("SELECT job_id FROM clock_ledger WHERE kind = 'season_advance' ORDER BY seq DESC LIMIT 1");
    const lastAdvanceWarnings = latest?.job_id ? seasonWarnings(db.all(`SELECT json_extract(output_json, '$.warning') AS warning
      FROM sim_steps WHERE job_id = ? AND status='done' AND json_type(output_json, '$.warning') = 'object' ORDER BY step`,
    latest.job_id).map(({ warning }) => JSON.parse(String(warning)))) : [];
    return YearStatusSchema.parse({ ...YEAR_FLOW, mode: meta.mode, year, season, seasonIndex, nextYear: year + 1,
      ...(lastAdvanceWarnings.length ? { lastAdvanceWarnings } : {}),
      tz: meta.tz, dayBoundaryHour: meta.dayBoundaryHour, realDayKey: realLocalDay(seen.anchorMs), lastAdvanceLocalDay,
      lastAdvanceJobId: latest?.job_id ?? null, locked: !!lock, reason: lock?.reason ?? null, nextUnlockAt: lock?.nextUnlockAt ?? null });
  }
  function crises(path = pathFor(head()), year = readClock().clock.year) {
    return readCrises(db, saveId, path.map((n) => n.id), year);
  }
  function crisisLedger(path = pathFor(head()), game = state()) {
    const stamp = at();
    return crisisActions(db, saveId, path.map((n) => n.id), game, stamp, businessDay(), id, options.crises ?? (() => []));
  }
  function drawCrisis(draw: CrisisDraw) {
    observe();
    return db.transaction(() => {
      closeDay(pathFor(head()), readClock().clock, false);
      return crisisLedger().draw(CrisisDrawSchema.parse(draw));
    });
  }
  function patchCrisis(crisisId: string, patch: CrisisPatch) {
    observe();
    return db.transaction(() => {
      closeDay(pathFor(head()), readClock().clock, false);
      const ledger = crisisLedger();
      const item = ledger.current().active.find((c) => c.id === crisisId);
      if (!item) throw new EngineError('missing_crisis', '没有找到活跃危机。', 404);
      if (!ledger.change(item, CrisisPatchSchema.parse(patch))) throw new EngineError('invalid_stage', '危机阶段不能跳跃或倒退。');
      const next = ledger.current();
      return [...next.active, ...next.history].find((c) => c.id === crisisId)!;
    });
  }
  function listDaily(query: DailySummaryQuery = {}) {
    const q = DailySummaryQuerySchema.parse(query);
    return visibleSummaries(db, saveId, pathFor(q.branchId ?? head()), q);
  }
  // A new swipe may lock a different set of sources. Never replace an earlier lock with the last run's list.
  function lockedSourceIds(nodes: readonly string[]) {
    if (!nodes.length) return [];
    return db.all(`SELECT DISTINCT j.value AS lore FROM agent_tasks t, json_each(t.output_json,'$.lockedLoreIds') j
      WHERE t.kind='front' AND t.role='probe.undercurrent' AND base_head IN (SELECT value FROM json_each(?))`,
    JSON.stringify(nodes)).map(row => LoreIdSchema.parse(row.lore));
  }
  function castMemory() {
    const path = pathFor(head());
    const guard = options.memoryGuard?.(lockedSourceIds(path.map(n => n.id)));
    return { headNodeId: head(), members: readCastMemory(db, state(), visiblePath(path),
      (text, npcId) => guard ? guard(text, npcId) : text) };
  }
  function presetView() {
    return { headNodeId: head(), revision: preferenceRevision(), config: narrativePreset(db, saveId), patches: npcPatches(db, saveId) };
  }
  function patchPreset(input: PresetPatch) {
    const changes = PresetPatchSchema.parse(input);
    return db.transaction(() => {
      const { expectedRevision, expectedHeadNodeId } = changes;
      if (expectedHeadNodeId !== head() || expectedRevision !== preferenceRevision()) conflict(undefined,true);
      if (changes.patches) {
        const known = new Set(castMemory().members.map(m => m.npcId));
        for (const patch of changes.patches) if (!known.delete(patch.npcId)) {
          throw new EngineError('npc_not_found','只能校准当前分支已结识的人物，每人一次。',400);
        }
      }
      if (!setPreferences(db,saveId,{ expectedRevision, expectedHeadNodeId },{ changes, stamp: at() })) conflict(undefined,true);
      summaryChanged();
      return presetView();
    });
  }
  function dailyVersions(summaryId: string) {
    const day = listDaily().find(s => s.id === summaryId);
    if (!day) throw new EngineError('day_not_found','当前分支找不到这卷日录。',404);
    return versionsForDay(db,day,pathFor(head()));
  }
  function restoreDaily(summaryId: string, input: DailyRestore) {
    const { versionId, ...stamp } = DailyRestoreSchema.parse(input);
    const restored = db.transaction(() => {
      const day = listDaily().find(s => s.id === summaryId);
      if (!day || day.stale || stamp.expectedHeadNodeId !== head() || stamp.expectedRevision !== day.revision) conflict(day);
      const version = dailyVersions(summaryId).find(v => v.versionId === versionId);
      if (!version) conflict(day);
      return editSummary(db,day,{ ...stamp, title:version.title, summaryText:version.summaryText },at(),stamp.expectedHeadNodeId) ?? conflict(day);
    });
    summaryChanged(restored);
    return restored;
  }
  function management() {
    const prefs = preferences(db, saveId);
    const all = listDaily();
    const draft = managedEntries(prefs, all, activeSignals(db, pathFor(head())));
    const sizes = new Map(draft.entries.map((e) => [e.slot + ':' + e.id, [...e.text].length]));
    const ids = (rows: DailySummary[]) => rows.map((s) => s.id);
    const latest = pathFor(head()).findLast(n => n.role === 'narrator' && !n.hidden);
    const run = latest && runForNode(latest.id);
    const actual = run && inspector(run.id)?.contextUsage;
    return { preferences: prefs, revision: preferenceRevision(), headNodeId: head(),
      preset: narrativePreset(db, saveId), patches: npcPatches(db, saveId), ...(actual ? { actual } : {}),
      memoryFailures: [...memoryFailures(), ...dailyFailures(all)],
      active: ids(all.filter(activeSummary)), archived: ids(all.filter((s) => s.archived)),
      pinned: ids(all.filter((s) => s.pinned)), muted: ids(all.filter((s) => !s.includedInContext)),
      preview: contextUsage(draft, (key) => sizes.get(key)) };
  }
  function preferenceRevision() {
    return Number(db.get('SELECT revision FROM context_preferences WHERE save_id=?', saveId)?.revision ?? 0);
  }
  function conflict(current?: DailySummary, prefs = false): never {
    throw Object.assign(new EngineError('archive_conflict', '另一个页面已有更新，请对照后保存。'), {
      latest: { headNodeId: head(), ...(prefs ? { preferences: preferences(db, saveId), revision: preferenceRevision(),
        preset: narrativePreset(db,saveId), patches: npcPatches(db,saveId) }
        : { summary: current ?? null, revision: current?.revision ?? 0 }) },
    });
  }
  function summaryChanged(draft?: DailySummary) {
    // A failed turn or annual settlement can still roll back a draft after it was prepared.
    if (!options.summaryUpdated) return;
    setImmediate(() => {
      if (writerClosed || (draft && !db.get('SELECT 1 FROM daily_summaries WHERE id=? AND revision>=?', draft.id, draft.revision))) return;
      options.summaryUpdated?.(saveId, head());
    });
  }
  function patchDaily(summaryId: string, patch: DailySummaryPatch | null, guard: RevisionGuard) {
    const result = db.transaction(() => {
      const current = listDaily().find(s => s.id === summaryId);
      if (!current || guard.expectedHeadNodeId !== head() || current.revision !== guard.expectedRevision) conflict(current);
      const fields = patch && DailySummaryPatchSchema.parse(patch);
      if (fields?.pendingAction && !current.pendingAuto) conflict(current);
      const changed = editSummary(db, current, fields, at(), guard.expectedHeadNodeId) ?? conflict(current);
      // Do not send stale auto-derived evidence back through the mutation response.
      return changed.stale && fields ? listDaily().find(s => s.id === summaryId)! : changed;
    });
    summaryChanged();
    return result;
  }
  function dailyTarget(request: DailySummaryGenerate, path = pathFor(head()), current = readClock().clock) {
    const realDayKey = request.realDayKey ?? businessDay();
    const latest = request.realDayKey && path.findLast(n => !n.hidden && (n.businessDay ?? realLocalDay(Date.parse(n.createdAt))) === realDayKey);
    const gameYear = request.gameYear ?? (latest ? yearAtSeason(latest.seasonIndex) : current.year);
    return { realDayKey, gameYear };
  }
  function safeProse(n: StoryNode) {
    if (n.taint !== 'spoiler_risk' && !n.edited) return n.content;
    return acceptedText(n.id);
  }
  type DailyJob = { summaryId: string; contentRevision: number; fingerprint: string; evidence: DailyEvidence };
  function queueRefinement(draft: DailySummary, evidence: DailyEvidence) {
    const taskId = id(), scope = 'daily:' + draft.id;
    const input: DailyJob = { summaryId: draft.id, contentRevision: draft.contentRevision!,
      fingerprint: draft.sourceFingerprint!, evidence };
    const hash = inputHash([input.summaryId, input.contentRevision, input.fingerprint]);
    db.run(`INSERT INTO agent_tasks(id,role,scope,kind,scope_key,idempotency_key,input_hash,base_head,priority,status,input_json,created_at,updated_at)
      VALUES (?,'memory_compactor',?,'daily',?,?,?,?,?,'pending',?,?,?)`, taskId, scope, scope, 'daily:' + hash,
    hash, draft.branchId, ROLE_SPECS.memory_compactor.priority, JSON.stringify(input), at(), at());
    return taskId;
  }
  async function refine(taskId: string): Promise<DailySummary['refinementStatus']> {
    if (writerClosed) return;
    const job = db.get(`UPDATE agent_tasks SET status='running', attempts=attempts+1,updated_at=?
      WHERE id=? AND kind='daily' AND status='pending' RETURNING input_json`, at(), taskId);
    if (!job) return;
    const { summaryId, contentRevision, fingerprint, evidence } = JSON.parse(String(job.input_json)) as DailyJob;
    const draft = listDaily().find(d => d.id === summaryId);
    let text: string | undefined, reason: string | null = null;
    const eligible = draft && !draft.stale && !draft.editedByUser && draft.contentRevision === contentRevision
      && draft.sourceFingerprint === fingerprint;
    if (eligible) {
      const locks = lockedSourceIds(draft.sourceNodeIds);
      try {
        const result = await options.refineDaily?.(saveId, taskId, draft.id, evidence, locks);
        text = result?.text;
        reason = result?.reason ?? (text ? null : '记忆压实未返回可用日录，已保留离线稿。');
      } catch { reason = '记忆压实调用失败，已保留离线稿，可重新精炼。'; }
    }
    if (writerClosed) return;
    return db.transaction<DailySummary['refinementStatus']>(() => {
      const active = listDaily().find(d => d.id === summaryId);
      const status = active ? refineSummary(db, summaryId, contentRevision, fingerprint, text, reason, at())
        : db.get('SELECT 1 FROM daily_summaries WHERE id=? AND deleted=0', summaryId) ? 'stale' : 'deleted';
      const state = status === 'applied' ? 'done' : status === 'fallback' ? 'failed' : 'superseded';
      db.run(`UPDATE agent_tasks SET status=?,error=?,output_json=?,updated_at=?,finished_at_ms=? WHERE id=? AND kind='daily'`,
        state, reason, JSON.stringify({ status }), at(), clock.now(), taskId);
      if (status === 'applied' || status === 'fallback') summaryChanged();
      return status;
    });
  }
  function scheduleRefinement(taskId: string) {
    setImmediate(() => {
      if (writerClosed) return;
      void refine(taskId).catch(() => {
        if (!writerClosed) db.run(`UPDATE agent_tasks SET status='failed',error='日录整理中断，请重新精炼。',updated_at=?
          WHERE id=? AND kind='daily' AND status='running'`, at(), taskId);
      });
    });
  }
  // Nothing outside the transaction runs until the persisted job is visible. A restart can reclaim a lost call.
  db.run("UPDATE agent_tasks SET status='pending' WHERE kind='daily' AND status='running'");
  for (const row of db.all("SELECT id FROM agent_tasks WHERE kind='daily' AND status='pending' ORDER BY rowid")) {
    scheduleRefinement(String(row.id));
  }
  function persistDay(path: readonly StoryNode[], current: WorldClock, request: DailySummaryGenerate, automatic: boolean) {
    const target = dailyTarget(request, path, current);
    const branchId = path.at(-1)!.id;
    const old = visibleSummaries(db, saveId, path, target)[0];
    if (!automatic && ((request.expectedHeadNodeId !== undefined && request.expectedHeadNodeId !== head())
      || (old && (request.expectedHeadNodeId !== head() || request.expectedRevision !== old.revision))
      || ((request.overwriteEdited || request.expectedSummaryId !== undefined) && request.expectedSummaryId !== old?.id)
      || (!old && ((request.expectedRevision ?? 0) !== 0 || request.overwriteEdited)))) conflict(old);
    if (old?.editedByUser && !request.overwriteEdited && !automatic) return { draft: old };
    const label = (key: string) => String(db.get('SELECT name FROM entities WHERE id=?', key)?.name ?? options.publicName?.(key) ?? key);
    const summary = narrativePreset(db,saveId).summary;
    const letters = summary.includeConfirmedJade ? deliveredLetters(db,path,target.gameYear,realLocalDay,clock.now()) : [];
    const locks = lockedSourceIds(path.filter(n=>n.role==='user' && !n.hidden && yearAtSeason(n.seasonIndex)===target.gameYear).map(n=>n.id));
    const extras = { letters,structuredSceneBeat:summary.structuredSceneBeat,longInputDigest:summary.longInputDigest,
      granularity:request.granularity ?? summary.granularity,
      safe:options.memoryGuard?.(locks) ?? ((text:string) => text),
      ...(summary.offstageSliceEnabled ? { offstage:(n:StoryNode) => n.parentId ? briefFor(n.parentId,n.id)?.ambience?.offstage ?? [] : [] } : {}) };
    const { facts, jadeIds, ...day } = summarizeDay(db, path, current, target, realLocalDay, safeProse, label,extras);
    const stamp = at();
    const sources = new Set(day.sourceNodeIds);
    const sourceFingerprint = inputHash([path.filter(n => sources.has(n.id)).map(n => [n.id, n.contentRevision]), facts]);
    if (automatic && old && (old.sourceFingerprint === sourceFingerprint || old.stale)) return { draft: old };
    const preserve = !!old?.editedByUser && !request.overwriteEdited;
    let pendingAuto: DailySummary['pendingAuto'] = null;
    if (preserve && old) {
      const recorded = db.get('SELECT covered_jade_ids_json FROM daily_summaries WHERE id=?',old.id);
      const extra = summarizeDay(db, path, current, target, realLocalDay, safeProse, label,extras,
        { ids: new Set(old.sourceNodeIds), jadeIds:new Set(JSON.parse(String(recorded?.covered_jade_ids_json ?? '[]')) as string[]), crisisSeq: old.coveredCrisisSeq ?? 0, deltaSeq: old.coveredDeltaSeq ?? 0 });
      if (isBlankDay({ ...extra, editedByUser: false })) return { draft: old };
      pendingAuto = { text: [old.pendingAuto?.text, extra.summaryText].filter(Boolean).join('\n'),
        sourceNodeIds: [...new Set([...(old.pendingAuto?.sourceNodeIds ?? []), ...extra.sourceNodeIds])],
        sourceTurnCount: (old.pendingAuto?.sourceTurnCount ?? 0) + extra.sourceTurnCount };
    }
    const same = old?.branchId === branchId;
    const blank = isBlankDay({ ...day, editedByUser: false });
    const draft = saveSummary(db, {
      ...day, id: same ? old.id : id(), saveId, branchId, pendingAuto, sourceFingerprint,
      pinned: old?.pinned ?? false, archived: old?.archived ?? false,
      includedInContext: !blank && (!old || isBlankDay(old) || old.includedInContext), priority: old?.priority ?? 50,
      ...(preserve && old ? { title: old.title, summaryText: old.summaryText } : {}),
      generationMode: preserve ? 'manual' : 'deterministic', editedByUser: preserve, revision: 1,
      createdAt: stamp, updatedAt: stamp,
    }, same ? old.revision : 0) ?? conflict(old);
    db.run('UPDATE daily_summaries SET covered_jade_ids_json=? WHERE id=?',JSON.stringify(jadeIds),draft.id);
    if (old && (!same || !preserve)) keepVersion(db, old, draft.id, preserve);
    summaryChanged(draft);
    if (!preserve && !blank && (request.mode ?? preferences(db, saveId).summaryMode) === 'llm') {
      const job = queueRefinement(draft, facts);
      if (automatic) scheduleRefinement(job);
      return { draft, job };
    }
    return { draft };
  }
  async function generateDaily(input: DailySummaryGenerate) {
    const request = DailySummaryGenerateSchema.parse(input);
    observe();
    const { draft, job } = db.transaction(() => persistDay(pathFor(head()), readClock().clock, request, false));
    if (!job) return draft;
    const refinementStatus = await refine(job);
    if (writerClosed) return draft;
    const current = listDaily().find(d => d.id === draft.id);
    if (!current) conflict();
    return { ...current, refinementStatus };
  }
  function closeDay(path: readonly StoryNode[], current: WorldClock, annual: boolean) {
    const prefs = preferences(db, saveId);
    if (!prefs.autoSummaries) return;
    const today = businessDay();
    const days = new Map<string, { nodeId?: string; crisisSeq: number; jade?:string[] }>();
    if (annual) days.set(today, { crisisSeq: 0 });
    const cutoff = (day: string) => day < today || (annual && day === today);
    const stopped = ineligibleMemoryNodes(db);
    for (const n of path) {
      if (n.role !== 'narrator' || !isMemoryEligibleNode(n, stopped) || yearAtSeason(n.seasonIndex) !== current.year) continue;
      const day = n.businessDay ?? realLocalDay(Date.parse(n.createdAt));
      if (cutoff(day)) days.set(day, { nodeId: n.id, crisisSeq: 0 });
    }
    if (db.get('SELECT 1 FROM crisis_events WHERE game_year=? LIMIT 1', current.year)) {
      for (const event of db.all(`SELECT real_day_key, max(seq) AS seq FROM crisis_events WHERE game_year=?
        AND node_id IN (SELECT value FROM json_each(?)) GROUP BY real_day_key`, current.year, JSON.stringify(path.filter(n => !n.hidden).map(n => n.id)))) {
        const day = String(event.real_day_key);
        if (cutoff(day)) days.set(day, { ...days.get(day), crisisSeq: Number(event.seq) });
      }
    }
    if (narrativePreset(db,saveId).summary.includeConfirmedJade) {
      for (const letter of deliveredLetters(db,path,current.year,realLocalDay,clock.now())) {
        if (!cutoff(letter.day)) continue;
        const prior = days.get(letter.day) ?? { crisisSeq:0 };
        days.set(letter.day,{...prior,jade:[...prior.jade ?? [],letter.id]});
      }
    }
    if (!days.size) return;
    const positions = new Map(path.map((n, i) => [n.id, i]));
    const prior = new Map<string, DbRow>();
    for (const row of db.all(`SELECT branch_id,real_day_key,deleted,stale,covered_through_node_id,covered_crisis_seq,covered_jade_ids_json
      FROM daily_summaries WHERE game_year=?`, current.year)) {
      const index = positions.get(String(row.branch_id));
      const previous = prior.get(String(row.real_day_key));
      if (index !== undefined && (!previous || index > positions.get(String(previous.branch_id))!)) prior.set(String(row.real_day_key), row);
    }
    for (const [realDayKey, last] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
      const seen = prior.get(realDayKey);
      if (seen?.deleted || seen?.stale) continue;
      const knownJade = new Set(JSON.parse(String(seen?.covered_jade_ids_json ?? '[]')) as string[]);
      if (seen && !annual && !last.jade?.some(key => !knownJade.has(key)) && Number(seen.covered_crisis_seq) >= last.crisisSeq &&
        (!last.nodeId || (positions.get(String(seen.covered_through_node_id)) ?? -1) >= positions.get(last.nodeId)!)) continue;
      persistDay(path, current, { realDayKey, gameYear: current.year, mode: prefs.summaryMode }, true);
    }
  }
  function detail(saveId: string) {
    const name = db.get("SELECT value FROM save_meta WHERE key = 'name'")?.value ?? saveId;
    return SaveDetailSchema.parse({ saveId, name, mode: meta.mode, createdAt: meta.createdAt, worldMasterRevision: meta.worldMasterRevision,
      activeHead: head(), yearStatus: yearStatus(), clock: readClock().clock });
  }

  function setHead(nodeId: string, now: number, defer = true) {
    const old = head();
    if (old !== nodeId) {
      db.run("UPDATE response_effects SET status = 'unselected', due_ms = NULL, ticket = ticket + 1 WHERE node_id = ? AND status = 'pending'", old);
      db.run('UPDATE heads SET node_id = ? WHERE is_active = 1', nodeId);
      if (defer) db.run("UPDATE response_effects SET status = 'pending', due_ms = ?, ticket = ticket + 1 WHERE node_id = ? AND status = 'unselected'",
        now + extractionDelayMs, nodeId);
    }
    const branch = replay(nodeId);
    if (old !== nodeId) releaseMissingLocks(branch);
    if (old !== nodeId && defer && branch.path.at(-1)?.role === 'narrator') autoScribe(nodeId);
    return branch;
  }
  function releaseSceneLocks(keep: ReadonlySet<string>, newLocation?: string | null, seasonCommit = false) {
    const departed = db.all('SELECT entity_id, scene_scope FROM scene_locks').filter(({ entity_id }) => !keep.has(String(entity_id)));
    for (const row of departed) {
      const actorId = String(row.entity_id);
      const pending = db.all(`SELECT e.proposal_seq, q.effects_json FROM deferred_effects e JOIN proposal_queue q ON q.seq = e.proposal_seq
        WHERE e.entity_id = ? AND (e.release_on = 'scene_exit' OR ?) AND q.status = 'deferred'`, actorId, Number(seasonCommit));
      db.run('DELETE FROM scene_locks WHERE entity_id = ?', actorId);
      for (const { proposal_seq: seq, effects_json } of pending) {
        db.run("DELETE FROM deferred_effects WHERE entity_id = ? AND proposal_seq = ? AND (release_on = 'scene_exit' OR ?)",
          actorId, seq!, Number(seasonCommit));
        const effects = decodeEffects(effects_json);
        if (typeof row.scene_scope === 'string' && !effects.released?.some((x) => x.actorId === actorId && x.scope === row.scene_scope)) {
          const from = placeRegion(row.scene_scope.slice('location:'.length));
          const arriving = newLocation && from && placeRegion(newLocation) === from ? sceneKey(newLocation) : null;
          effects.released = [...effects.released ?? [], { scope: row.scene_scope, actorId, ...(arriving ? { arriving } : {}) }];
        }
        db.run(`UPDATE proposal_queue SET effects_json = ?, status = CASE WHEN NOT EXISTS
          (SELECT 1 FROM deferred_effects WHERE proposal_seq = ?2) THEN 'queued' ELSE 'deferred' END,
          reason = NULL, decided_at = NULL WHERE seq = ?2`, JSON.stringify(effects), seq!);
      }
    }
  }
  function releaseMissingLocks(branch: ReturnType<typeof replay>) {
    if (!db.get('SELECT entity_id FROM scene_locks LIMIT 1')) return;
    const location = entity(branch.state, 'player')?.state.locationId;
    const path = new Set(branch.path.map(({ id }) => id));
    const present = branch.state.scene && new Set(presentNpcEntityIds(branch.state));
    const keep = new Set(db.all('SELECT entity_id, head_at_lock, scene_scope FROM scene_locks')
      .filter(({ entity_id, head_at_lock, scene_scope }) => {
        if (!path.has(String(head_at_lock))) return false;
        if (entity_id === 'player') return scene_scope === sceneKey(location);
        return scene_scope === sceneKey(location) && (present ? present.has(String(entity_id))
          : !!location && entity(branch.state, String(entity_id))?.state.locationId === location);
      }).map(({ entity_id }) => String(entity_id)));
    releaseSceneLocks(keep, location);
  }
  function sceneKey(location: string | null | undefined) { return location ? 'location:' + location : null; }
  function writeSceneLocks(sceneEpoch: number, locationId: string | null, actorIds: readonly string[]) {
    const keep = new Set(['player', ...actorIds]);
    releaseSceneLocks(keep, locationId);
    const now = at(), active = head();
    for (const actorId of keep) db.run(`INSERT INTO scene_locks(entity_id, scene_epoch, head_at_lock, locked_at, scene_scope)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(entity_id) DO UPDATE SET scene_epoch=excluded.scene_epoch,
      head_at_lock=excluded.head_at_lock, locked_at=excluded.locked_at, scene_scope=excluded.scene_scope`,
    actorId, sceneEpoch, active, now, sceneKey(locationId));
  }
  function lockScene(sceneEpoch: number, locationId: string | null, actorIds: readonly string[]) {
    db.transaction(() => writeSceneLocks(sceneEpoch, locationId, actorIds));
  }
  function refreshShiftLocks(state: ReplayState) {
    const location = entity(state, 'player')!.state.locationId;
    const cast = presentNpcEntityIds(state).sort();
    const epoch = Number.parseInt(hashText(JSON.stringify([location, state.scene?.subLocation, cast])).slice(7, 19), 16);
    writeSceneLocks(epoch, location, cast);
  }
  function addNode(nodeId: string, parentId: string | null, role: StoryNode['role'], season: number, createdAt: string,
    stamp?: { day: number; shichen: number; season: number }, raw = '', canon = raw, speaker: string | null = null, swipe?: { group: string; index: number }) {
    db.run(`INSERT INTO nodes(id, parent_id, role, speaker, season_index, content_raw, content_canon, swipe_group, swipe_index, created_at,
      day_in_season, shichen, scene_season, business_day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, nodeId, parentId, role, speaker, season, raw, canon,
    swipe?.group ?? null, swipe?.index ?? null, createdAt, stamp?.day ?? null, stamp?.shichen ?? null, stamp?.season ?? null, businessDay());
  }
  function hasNarration(userId: string) {
    return !!db.get("SELECT id FROM nodes WHERE parent_id = ? AND role = 'narrator' AND taint IS NOT 'sandbox_retired' LIMIT 1", userId);
  }

  function reserveAtUser(user: StoryNode, kind: RunKind, seed: number): ReservedRun {
    const turnId = id();
    if (user.hidden) { cachedPath = undefined; db.run("UPDATE nodes SET hidden = 0, taint = nullif(taint, 'turn_failed') WHERE id = ?", user.id); }
    if (head() !== user.id) materializeState(setHead(user.id, clock.now()).state);
    insertRun(turnId, user.id, kind, seed, at());
    return { id: turnId, userNodeId: user.id, outputNodeId: null, status: 'streaming', kind, seed, fromHead: user.id };
  }
  function reserveNew(fromHead: string, input: string, seedFor: (userNodeId: string) => number, editOf?: string,
    arcResponses: readonly string[] = []): ReservedRun {
    observe();
    return db.transaction(() => {
      if (head() !== fromHead) throw moved();
      const source = editOf ? currentNode(editOf) : undefined;
      if (source && (source.role !== 'user' || source.parentId === null)) throw new EngineError('not_player_node', '这不是可编辑的玩家发言。');
      const active = node(fromHead);
      const dangling = active.role === 'user' && !hasNarration(active.id);
      if (!source && dangling && input.trim() === active.content.trim() && readVerdict(db, active.id)) {
        const first = db.get('SELECT * FROM turn_runs WHERE user_node = ? ORDER BY rowid LIMIT 1', active.id);
        if (!first) throw noTurn();
        const original = runMap(first);
        return reserveAtUser(currentNode(active.id), original.kind === 'after_edit' ? 'after_edit' : 'normal', original.seed);
      }
      let parentNode = source?.parentId ? node(source.parentId) : active;
      // Older saves can already have several unanswered user nodes in a row.
      while (parentNode.role === 'user' && parentNode.parentId) parentNode = node(parentNode.parentId);
      if (parentNode.role === 'user') throw moved();
      const parent = parentNode.id;
      const storyline = replay(parent);
      if (storyline.state.life.end) throw new EngineError('life_ended', '此世已结束。');
      const stamp = at();
      const userNodeId = id();
      const turnId = id();
      const seed = seedFor(userNodeId);
      const kind = source ? 'after_edit' : 'normal';
      closeDay(storyline.path, storyline.state.clock, false);
      if (!editOf) respondToBrief(parentNode, input, arcResponses, storyline.state.clock.seasonIndex);
      if (dangling && (!source || source.id === active.id)) {
        cachedPath = undefined;
        db.run('UPDATE nodes SET hidden = 1 WHERE id = ?', active.id);
      }
      addNode(userNodeId, parent, 'user', storyline.state.clock.seasonIndex, stamp, nodeStamp(storyline.state.clock), input, input, 'player');
      const selected = setHead(userNodeId, clock.now());
      materializeState(selected.state);
      insertRun(turnId, userNodeId, kind, seed, stamp);
      return { id: turnId, userNodeId, outputNodeId: null, status: 'streaming', kind, seed, fromHead: userNodeId };
    });
  }
  function reserveRetry(turnId: string): ReservedRun {
    observe();
    return db.transaction(() => {
      const run = readRun(turnId);
      if (!run) throw noTurn();
      const notRetryable = () => new EngineError('turn_not_retryable', '只能原位重试尚未获得回复的失败回合。');
      if (run.status !== 'failed' || run.outputNodeId || (run.kind !== 'normal' && run.kind !== 'after_edit')) throw notRetryable();
      const user = currentNode(run.userNodeId);
      if (user.role !== 'user' || !user.parentId || hasNarration(user.id)) throw notRetryable();
      const active = head();
      if (active !== user.id && active !== user.parentId) throw moved();
      return reserveAtUser(user, run.kind, run.seed);
    });
  }
  function insertRun(turnId: string, userId: string, kind: RunKind, seed: number, stamp: string) {
    db.run(`INSERT INTO turn_runs(id, user_node, gen_type, seed, context_hash, status, created_at)
      VALUES (?, ?, ?, ?, '', 'streaming', ?)`, turnId, userId, kind, seed, stamp);
  }
  function reserveReplay(nodeId: string, kind: 'swipe' | 'continue'): ReservedRun {
    observe();
    return db.transaction(() => {
      const original = currentNode(nodeId);
      const user = original.role === 'user' ? original : original.role === 'narrator' && original.parentId ? node(original.parentId) : null;
      if (!user || user.role !== 'user') throw new EngineError('not_a_reply', '这一楼没有可复用的玩家发言。');
      const verdict = readVerdict(db, user.id);
      if (!verdict) throw new EngineError('verdict_missing', '这一楼尚未完成裁定。');
      if (kind === 'continue' && (original.role !== 'narrator' || head() !== original.id)) {
        throw new EngineError('continue_not_selected', '只能续写当前选中的回复。');
      }
      const first = db.get('SELECT seed FROM turn_runs WHERE user_node = ? ORDER BY rowid LIMIT 1', user.id);
      if (!first) throw noTurn();
      const seed = Number(first.seed);
      const turnId = id();
      insertRun(turnId, user.id, kind, seed, at());
      return { id: turnId, userNodeId: user.id, outputNodeId: null, status: 'streaming', kind, seed, fromHead: head(),
        ...(kind === 'continue' ? { continuationOf: original.id } : {}) };
    });
  }
  function freeze(run: ReservedRun, draft: VerdictDraft, makeBrief?: (verdict: FrozenVerdict) => NarratorBrief): FrozenVerdict {
    return db.transaction(() => {
      const user = currentNode(run.userNodeId);
      if (user.role !== 'user') throw noNode();
      const old = readVerdict(db, user.id);
      if (old) {
        db.run('UPDATE turn_runs SET verdict_id = ? WHERE id = ?', old.id, run.id);
        return old;
      }
      if (run.kind !== 'normal' && run.kind !== 'after_edit') throw new EngineError('verdict_missing', '不能在重生成时重新裁定。');
      const branch = replay(user.id);
      const stamp = at();
      const ruling = FrozenVerdictSchema.shape.ruling.parse(draft.ruling);
      if (ruling.deltas.some((op) => op.op === 'flag.set' && op.key.startsWith('secret.'))) throw new WriteRejected('unverified_secret_unlock');
      const grants: DeltaOp[] = [...new Set(ruling.unlock?.map(({ loreId }) => loreId))].map((loreId) =>
        ({ op: 'flag.set', key: 'secret.' + loreId, value: 'full' }));
      const inserted = db.run(`INSERT INTO verdicts(user_node, intent, verdict, dice_json, ruling_json, model, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`, user.id, draft.intent, ruling.verdict, JSON.stringify(draft.dice ?? {}),
      JSON.stringify(ruling), draft.model, stamp);
      const choice = readVerdict(db, user.id)!;
      const writeBatch = deltaBatchFor({ ...branch, pathDeltas: branch.deltas, db, nodeId: user.id, userNodeId: user.id,
        at: stamp, catalog, pace, provenance: { kind: 'judge', verdict: choice, gate: draft.gate } });
      const written = writeBatch({ source: 'judge', ops: [...ruling.deltas, ...grants], nodeId: user.id, verdictId: choice.id });
      if (draft.gate) {
        const outcome: AttemptOutcome = draft.dice ? (draft.dice.won ? 'success' : 'fail')
          : draft.gate.kind === 'breakthrough' && !written.some(({ op }) => op.op === 'realm.set' && op.target === 'player')
            ? 'deferred' : choice.ruling.verdict === 'allow' ? 'success' : 'deferred';
        db.run(`INSERT INTO attempt_ledger(kind, subject, key, season_index, outcome, verdict_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`, draft.gate.kind, draft.gate.subject,
        normalizeAttemptKey(draft.gate.key, draft.gate.kind), branch.state.clock.seasonIndex,
        outcome, Number(inserted.lastInsertRowid), stamp);
      }
      db.run('UPDATE turn_runs SET verdict_id = ? WHERE id = ?', choice.id, run.id);
      if (written.length && head() === user.id) {
        materializeState(branch.state);
        if (written.some(({ op }) => op.op === 'scene.shift')) refreshShiftLocks(branch.state);
      }
      if (makeBrief) {
        const frozen = NarratorBriefSchema.parse(makeBrief(choice));
        if (frozen.userNodeId !== run.userNodeId) throw new Error('Brief does not belong to this turn');
        db.run('INSERT INTO turn_briefs (user_node, brief_gz, created_at) VALUES (?, ?, ?)', user.id, gzipSync(JSON.stringify(frozen)), stamp);
      }
      return choice;
    });
  }

  function frozenBrief(userId: string): NarratorBrief | undefined {
    const bytes = db.get('SELECT brief_gz FROM turn_briefs WHERE user_node = ?', userId)?.brief_gz;
    return bytes instanceof Uint8Array ? NarratorBriefSchema.parse(JSON.parse(gunzipSync(bytes,{maxOutputLength:8*1024*1024}).toString('utf8'))) : undefined;
  }
  function briefFor(userId: string, nodeId: string) {
    const row = db.get(`SELECT b.brief_gz FROM rebuilt_turn_contexts b JOIN turn_runs r ON b.turn_id=r.id
      WHERE r.output_node=? AND r.user_node=?`,nodeId,userId);
    return row?.brief_gz instanceof Uint8Array ? NarratorBriefSchema.parse(JSON.parse(gunzipSync(row.brief_gz,{maxOutputLength:8*1024*1024}).toString('utf8')))
      : frozenBrief(userId);
  }
  function rebuiltFor(nodeId: string) {
    const row = db.get(`SELECT b.context_gz,b.brief_gz FROM rebuilt_turn_contexts b JOIN turn_runs r ON b.turn_id=r.id
      WHERE r.output_node=?`,nodeId);
    if (!(row?.context_gz instanceof Uint8Array && row.brief_gz instanceof Uint8Array)) return;
    const decode = (data: Uint8Array) => JSON.parse(gunzipSync(data,{ maxOutputLength:32*1024*1024 }).toString('utf8'));
    return { context:AssembledContextSchema.parse(decode(row.context_gz)),brief:NarratorBriefSchema.parse(decode(row.brief_gz)) };
  }
  function frontTasks(run: Run): FrontTaskStore {
    const payload = (value: unknown, lockedLoreIds?: readonly string[]) => lockedLoreIds === undefined
      ? value === undefined ? null : JSON.stringify(value)
      : JSON.stringify({ lockedLoreIds, ...(value === undefined ? {} : { result: value }) });
    return {
      start(plan, lockedLoreIds) {
        const key = JSON.stringify(['front', run.id, plan.role, plan.scope]);
        const taskId = id();
        const stamp = at();
        db.run(`INSERT INTO agent_tasks(id, role, scope, kind, scope_key, idempotency_key, input_hash, base_head,
          priority, status, attempts, output_json, created_at, updated_at) VALUES (?, ?, ?, 'front', ?, ?, ?, ?, ?, 'running', 1, ?, ?, ?)`,
        taskId, plan.role, plan.scope, plan.scope, key, hashText(key + '\n' + node(run.userNodeId).content), run.userNodeId,
        ROLE_SPECS[plan.role].priority, payload(undefined, lockedLoreIds), stamp, stamp);
        return taskId;
      },
      settle(taskId, outcome, value, lockedLoreIds) {
        const status = outcome === 'ok' ? 'done' : outcome === 'aborted' ? 'abandoned' : 'failed';
        db.run(`UPDATE agent_tasks SET status = ?, output_json = ?, error = ?, updated_at = ?, finished_at_ms = ?
          WHERE id = ? AND kind = 'front' AND (status = 'running' OR (error IN ('timeout','straggler_cutoff') AND ? = 'done'))`,
        status, payload(value, lockedLoreIds), outcome === 'ok' ? null : outcome, at(), clock.now(), taskId, status);
      },
    };
  }
  function readTask(taskId: string): Task | undefined {
    const row = db.get("SELECT * FROM agent_tasks WHERE id = ? AND kind IN ('background','lore_scribe')", taskId);
    if (!row) return undefined;
    return { id: String(row.id), role: row.role as BackgroundRole, scope: String(row.scope), baseHead: String(row.base_head),
      input: JSON.parse(String(row.input_json)), attempt: Number(row.attempts), status: row.status as Task['status'],
      output: row.output_json === null ? null : JSON.parse(String(row.output_json)), error: row.error === null ? null : String(row.error) };
  }
  function backgroundNote(taskId: string, note: Uncertainty) {
    db.run(`UPDATE agent_tasks SET notes_json = json_insert(coalesce(notes_json, '[]'), '$[#]', json(?))
      WHERE id = ? AND kind IN ('background','lore_scribe')`, JSON.stringify(note), taskId);
  }
  function memoryFloors<T extends { id: string; role: string; hidden?: boolean }>(floors: readonly T[]) {
    const excluded = ineligibleMemoryNodes(db);
    return floors.filter((floor) => isMemoryEligibleNode(floor, excluded));
  }
  function canExtract(nodeId: string) {
    const reply = node(nodeId);
    return reply.role === 'narrator' && !!reply.parentId && memoryFloors([node(reply.parentId), reply]).length === 2;
  }
  // Only a revision and a branch-local node reference enter the durable job. Read public text at execution time.
  function scribeRevision(nodeId: string) {
    const reply = node(nodeId);
    if (!reply.parentId || reply.role !== 'narrator' || node(reply.parentId).role !== 'user' || !canExtract(nodeId)) return;
    return reply.contentRevision ?? 1;
  }
  function queueScribe(nodeId: string, revision: number, manual: boolean) {
    const scope = 'turn:' + nodeId;
    const hash = inputHash([nodeId, revision]);
    const key = taskKey('lore_scribe', scope, hash);
    const prior = db.get(`SELECT t.id, t.status, q.status AS proposal FROM agent_tasks t LEFT JOIN proposal_queue q ON q.task_id=t.id
      WHERE t.idempotency_key=?`, key);
    if (prior) {
      if (prior.status === 'running' || prior.status === 'pending' || prior.proposal === 'queued'
        || (!manual && prior.status !== 'superseded')) return String(prior.id);
      db.run("UPDATE agent_tasks SET idempotency_key='retired:' || id WHERE id=?", prior.id!);
    }
    return enqueueTask({ role: 'lore_scribe', scope, baseHead: nodeId, inputHash: hash, input: { revision, manual } }).id;
  }
  function autoScribe(nodeId: string) {
    const config = options.taskSettings?.();
    if (!config?.scribe.autoFillLore || !taskEnabled('lore_scribe', config)) return;
    const revision = scribeRevision(nodeId);
    if (revision !== undefined) queueScribe(nodeId, revision, false);
  }
  function requestScribe(requested?: string) {
    return db.transaction(() => {
      const path = pathFor(head());
      const reply = requested ? path.find(n => n.id === requested) : path.findLast(n => n.role === 'narrator');
      const revision = reply && scribeRevision(reply.id);
      if (!reply || revision === undefined) throw new EngineError('invalid_scribe_node', '请选择当前分支已完成且可见的回复。', 400);
      return { taskId: queueScribe(reply.id, revision, true), nodeId: reply.id };
    });
  }
  function scribeEvidence(task: Task) {
    const nodeId = task.baseHead;
    const { revision } = z.object({ revision: z.int().positive() }).parse(task.input);
    if (!activePathIds().has(nodeId) || scribeRevision(nodeId) !== revision) throw moved();
    const userId = node(nodeId).parentId!;
    const hits = db.all(`SELECT a.lore_id FROM turn_activations a JOIN turn_runs r ON r.id=a.turn_id
      WHERE r.output_node=? AND a.granularity>0 ORDER BY a.lore_id`, nodeId).map(r => String(r.lore_id));
    const { scene, player } = branchPublicState(replay(nodeId).state);
    const page=readPlayerPage(db)?.page;
    return { revision, hits, input: node(userId).content, answer: acceptedText(nodeId), scene, visibility: realmVisibility(player.realm) + 1,
      ...(page?{player:{facts:page.facts,supplement:page.supplement,hasSummary:!!page.highlights.length}}:{}) };
  }
  function editDynamicLore(loreId: string, patch: DynamicLorePatch | null) {
    return db.transaction(() => {
      const active = head();
      const branch = replay(active);
      if (!branch.state.dynamic.some(row => row.id === loreId)) throw new EngineError('lore_not_found', '本卷中已没有这条记录。', 404);
      const op: DeltaOp = patch ? { op: 'lore.evolve', loreId, patch } : { op: 'lore.delete', loreId };
      const batch = deltaBatchFor({ ...branch, db, pathDeltas: branch.deltas, catalog, pace, at: at(),
        nodeId: active, userNodeId: active, provenance: { kind: 'system', publicLore: true } });
      const written = batch({ source: 'system', nodeId: active, ops: [op] });
      materializeDeltas(branch.state, written);
      mergeView = undefined;
      return ok;
    });
  }
  function updateObsession(to: string, polarity?: ObsessionPolarity) {
    const trimmed = to.trim();
    if (!trimmed) throw new EngineError('invalid_obsession', '执念内容不能为空。', 400);
    return db.transaction(() => {
      const active = head();
      const branch = replay(active);
      const player = entity(branch.state, 'player');
      if (!player) throw new EngineError('save_uninitialized', '该档缺少玩家状态。', 404);
      if (player.state.obsession === trimmed && (!polarity || player.state.obsessionPolarity === polarity)) return ok;
      const op: DeltaOp = {
        op: 'obsession.shift', target: 'player', to: trimmed,
        ...(polarity ? { polarity } : {}), why: '玩家亲笔改写当下执念',
      };
      const batch = deltaBatchFor({ ...branch, db, pathDeltas: branch.deltas, catalog, pace, at: at(),
        nodeId: active, userNodeId: active, provenance: { kind: 'system', publicLore: true } });
      const written = batch({ source: 'system', nodeId: active, ops: [op] });
      materializeDeltas(branch.state, written);
      mergeView = undefined;
      return ok;
    });
  }
  function invalidateNarrativeMemory(nodeId: string) {
    mergeView = undefined;
    db.run(`UPDATE memory_provenance SET stale=1 WHERE stale=0 AND EXISTS
      (SELECT 1 FROM json_each(source_nodes_json) WHERE value=?)`, nodeId);
    // A queued result may have been generated from the old interior of a still-active segment.
    const jobs = db.all(`SELECT t.id, t.base_head, json_extract(t.input_json,'$.from') AS first
      FROM agent_tasks t LEFT JOIN proposal_queue q ON q.task_id=t.id
      WHERE t.role='memory_compactor' AND t.kind='background' AND t.scope LIKE 'memory_segment:%'
        AND (t.status IN ('pending','running') OR q.status='queued')`);
    for (const job of jobs) {
      const path = pathFor(String(job.base_head));
      const start = path.findIndex((floor) => floor.id === job.first);
      if (start < 0 || !path.slice(start).some(({ id }) => id === nodeId)) continue;
      db.run(`UPDATE agent_tasks SET status='superseded', error='source_changed', lease_until_ms=NULL, updated_at=? WHERE id=?`, at(), job.id!);
      db.run(`UPDATE proposal_queue SET status='rejected', reason='source_changed', decided_at=? WHERE task_id=? AND status='queued'`, at(), job.id!);
    }
  }
  function enqueueTask(input: TaskInput): Task {
    const { role, scope } = input;
    const base = input.baseHead ?? head();
    const hash = input.inputHash ?? inputHash(input.input);
    const key = taskKey(role, scope, hash);
    const existing = db.get('SELECT id FROM agent_tasks WHERE idempotency_key = ?', key);
    if (existing) {
      const prior = readTask(String(existing.id))!;
      if (role !== 'memory_compactor' || prior.status === 'pending' || prior.status === 'running') return prior;
      const decision = db.get('SELECT status FROM proposal_queue WHERE task_id=?', prior.id);
      if (decision?.status === 'queued' || decision?.status === 'deferred') return prior;
      const range = input.input as { from?: string; to?: string };
      if (prior.status === 'done' && (decision?.status === 'applied' || decision?.status === 'rebased')
        && range.from && range.to && db.get(`SELECT 1 FROM memory_summaries d
          LEFT JOIN memory_provenance p ON p.doc_ref='summary:' || d.id
          WHERE d.from_node=? AND d.to_node=? AND p.compacted=1 AND p.stale=0 LIMIT 1`, range.from, range.to)) return prior;
      // Keep the failed receipt and its unique proposal link. Only the new attempt owns the live key.
      db.run("UPDATE agent_tasks SET idempotency_key='retired:' || id WHERE id=?", prior.id);
    }
    const taskId = id();
    const stamp = at();
    db.run(`INSERT INTO agent_tasks(id, role, scope, kind, scope_key, idempotency_key, input_hash, base_head, base_seq,
      priority, status, input_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    taskId, role, scope, role === 'lore_scribe' ? role : 'background', scope, key, hash, base, lastSeq(), ROLE_SPECS[role].priority,
    JSON.stringify(input.input), stamp, stamp);
    return readTask(taskId)!;
  }
  const maxMemoryAttempts = 4;
  function completedPairs(path: readonly StoryNode[], excluded = ineligibleMemoryNodes(db)) {
    const pairs: { from: string; to: string }[] = [];
    for (let i = 0; i + 1 < path.length; i++) {
      const question = path[i]!, answer = path[i + 1]!;
      if (question.role === 'user' && answer.role === 'narrator'
        && isMemoryEligibleNode(question, excluded) && isMemoryEligibleNode(answer, excluded)) {
        pairs.push({ from: question.id, to: answer.id });
        i++;
      }
    }
    return pairs;
  }
  function failedCompaction(task: Task, error: string) {
    const range = task.input as { automatic?: boolean; from: string; to: string };
    if (range.automatic && error === 'context_window_exceeded') {
      const path = pathFor(range.to);
      const turns = completedPairs(path.slice(path.findIndex(({ id }) => id === range.from)));
      const middle = Math.floor(turns.length / 2);
      if (!middle) return finishTask(task, 'failed', null, 'single_turn_too_long');
      finishTask(task, 'superseded', null, 'split_for_window');
      for (const half of [turns.slice(0, middle), turns.slice(middle)]) {
        const from = half[0]!.from, to = half.at(-1)!.to;
        enqueueTask({ role: 'memory_compactor', scope: 'memory_segment:' + from + ':' + to,
          input: { from, to, automatic: true }, baseHead: to });
      }
      return;
    }
    if (range.automatic && task.attempt < maxMemoryAttempts) {
      // While pending, the expired lease column acts as a restart-safe not-before time.
      const retryAt = clock.now() + 1_000 * 2 ** (task.attempt - 1);
      db.run(`UPDATE agent_tasks SET status='pending', lease_until_ms=?, error=?, updated_at=? WHERE ${leaseOwner}`,
        retryAt, error, at(), task.id, task.attempt);
      return;
    }
    finishTask(task, 'failed', null, error);
  }
  function memoryFailures() {
    const jobs = db.all(`SELECT t.id, t.error, t.base_head FROM agent_tasks t LEFT JOIN proposal_queue q ON q.task_id=t.id
      WHERE t.kind='background' AND t.role='memory_compactor' AND t.scope LIKE 'memory_segment:%'
        AND t.idempotency_key NOT LIKE 'retired:%' AND (t.status='failed' OR (t.status='done' AND q.status='rejected'))
      ORDER BY t.rowid DESC`);
    if (!jobs.length) return [];
    const { visible, coveredBy } = memoryVisibility(db, pathFor(head()));
    return jobs.filter(({ base_head }) => visible(base_head) && !coveredBy(base_head)).map(({ id, error }) => ({
      id: String(id), reason: error === 'single_turn_too_long' || error === 'context_window_exceeded'
        ? '场幕内容放不进模型窗口，请调整记忆压实的窗口后重试。' : '场幕整理未完成，原文已保留，可重试。',
    }));
  }
  function dailyFailures(days: DailySummary[]) {
    const current = new Map(days.filter(day => !day.stale && !day.editedByUser).map(day => [day.id, day]));
    return db.all(`SELECT id,json_extract(input_json,'$.summaryId') AS summary_id,
      json_extract(input_json,'$.contentRevision') AS revision, json_extract(input_json,'$.fingerprint') AS fingerprint
      FROM agent_tasks WHERE kind='daily' AND status='failed'`).flatMap(row => {
      const day = current.get(String(row.summary_id));
      return day && day.contentRevision === row.revision && day.sourceFingerprint === row.fingerprint
        ? [{ id: String(row.id), summaryId: day.id, reason: day.refinementReason ?? '日录精炼中断，可手动重试。' }] : [];
    });
  }
  function retryableExtraction(taskId:string) {
    const current = head();
    const row = db.get(`SELECT t.id FROM agent_tasks t JOIN response_effects e ON e.node_id=t.base_head
      LEFT JOIN proposal_queue q ON q.task_id=t.id JOIN nodes n ON n.id=e.node_id
      WHERE t.id=? AND t.base_head=? AND t.kind='background' AND t.role='extractor'
        AND t.idempotency_key NOT LIKE 'retired:%' AND n.sealed=0 AND n.hidden=0
        AND e.status IN ('pending','rejected') AND e.ticket=json_extract(t.input_json,'$.ticket')
        AND (t.status='failed' OR (t.status='done' AND q.status='rejected'))`,taskId,current);
    return !!row && canExtract(current);
  }
  function memoryTasks() {
    const path = pathFor(head());
    const days = listDaily();
    const titles = new Map(days.map(d => [d.id,d.title]));
    const retryable = new Set([...dailyFailures(days),...memoryFailures()].map(task => task.id));
    const eligible = path.filter(n => !n.hidden).map(n => n.id);
    const rows = db.all(`SELECT t.id,t.kind,t.role,t.status,t.attempts,t.updated_at,t.error,q.status AS merge_status,
        json_extract(t.input_json,'$.summaryId') AS summary_id,n.season_index,n.business_day
      FROM agent_tasks t JOIN nodes n ON n.id=t.base_head LEFT JOIN proposal_queue q ON q.task_id=t.id
      WHERE t.kind IN ('daily','background','lore_scribe') AND t.role IN ('memory_compactor','extractor','lore_scribe')
        AND t.base_head IN (SELECT value FROM json_each(?)) AND (t.kind='lore_scribe' OR t.idempotency_key NOT LIKE 'retired:%')
        AND t.status IN ('pending','running','done','failed')
        ORDER BY (t.status IN ('pending','running') OR q.status IN ('queued','deferred')) DESC,t.updated_at DESC,t.rowid DESC LIMIT 60`,
    JSON.stringify(eligible));
    const tasks = rows.flatMap((row): MemoryTask[] => {
      const id = String(row.id), title = titles.get(String(row.summary_id));
      const kind = row.kind==='daily' ? 'daily' : row.role==='extractor' ? 'extractor' : row.role==='lore_scribe' ? 'lore_scribe' : 'scene';
      if (kind==='daily' && !title) return [];
      const status = row.merge_status==='rejected' ? 'failed' : row.merge_status==='queued' || row.merge_status==='deferred'
        ? 'running' : row.status as MemoryTask['status'];
      const again = status==='failed' && (retryable.has(id) || (kind==='extractor' && retryableExtraction(id)) || (kind==='lore_scribe' && retryableScribe(id)));
      const reason = status!=='failed' ? null : row.error==='context_window_exceeded' || row.error==='single_turn_too_long'
        ? '内容超出模型窗口，原文仍在。' : row.merge_status==='rejected' ? '提案未通过当前账本校验。'
          : kind==='daily' ? '精炼未能完成，已保留离线稿。' : '后台调用未完成，原文仍在。';
      return [{ id,kind,status,attempts:Number(row.attempts),updatedAt:String(row.updated_at),retryable:again,reason,
        target:title ?? ('第 ' + yearAtSeason(Number(row.season_index)) + ' 年' + (row.business_day ? ' · ' + row.business_day : '')) }];
    });
    // Count pending jobs even when a long queue extends past the recent history page.
    const counts = db.get(`SELECT count(*) FILTER(WHERE status='running') AS running, count(*) FILTER(WHERE status='pending') AS queued
      FROM agent_tasks WHERE role IN ('extractor','lore_scribe') AND kind IN ('background','lore_scribe')`)!;
    return { headNodeId: head(), tasks, running: Number(counts.running), queued: Number(counts.queued) };
  }
  function retryableScribe(taskId: string) {
    const row = db.get("SELECT t.base_head,json_extract(t.input_json,'$.revision') AS revision FROM agent_tasks t "
      + "LEFT JOIN proposal_queue q ON q.task_id=t.id WHERE t.id=? AND t.kind='lore_scribe' AND t.idempotency_key NOT LIKE 'retired:%' "
      + "AND (t.status='failed' OR q.status='rejected')", taskId);
    return !!row && activePathIds().has(String(row.base_head)) && scribeRevision(String(row.base_head)) === row.revision;
  }
  function retryMemory(taskId: string) {
    return db.transaction(() => {
      if (retryableScribe(taskId)) {
        const job = readTask(taskId)!;
        queueScribe(job.baseHead, scribeRevision(job.baseHead)!, true);
        return ok;
      }
      if (retryableExtraction(taskId)) {
        // An old ticket must never commit after reselection, edit, or a second click.
        db.run("UPDATE agent_tasks SET idempotency_key='retired:' || id WHERE id=?",taskId);
        db.run("UPDATE response_effects SET status='pending',ticket=ticket+1,due_ms=? WHERE node_id=?",clock.now(),head());
        const selected = pending()!;
        enqueueTask({ role:'extractor',scope:'turn:' + selected.nodeId,input:selected,baseHead:selected.nodeId });
        return ok;
      }
      if (dailyFailures(listDaily()).some(t => t.id === taskId)) {
        const claim = db.run(`UPDATE agent_tasks SET status='pending',error=NULL,output_json=NULL,finished_at_ms=NULL,
          updated_at=? WHERE id=? AND kind='daily' AND status='failed'`, at(), taskId);
        if (!claim.changes) throw new EngineError('task_unavailable', '日录已经在整理。');
        scheduleRefinement(taskId);
        return ok;
      }
      if (!memoryFailures().some(({ id }) => id === taskId)) throw new EngineError('task_unavailable', '这段记忆已整理或不在当前分支。');
      const task = readTask(taskId)!;
      enqueueTask({ role: 'memory_compactor', scope: task.scope, input: task.input, baseHead: task.baseHead });
      return ok;
    });
  }
  function scheduleL1(branch: ReturnType<typeof replay>, shifted: boolean) {
    const { path } = branch;
    const active = path.at(-1);
    if (!active || active.role !== 'narrator') return;
    const positions = new Map(path.map(({ id }, i) => [id, i]));
    const { preserveRecentFloors: keepRawTurns, autoCompactInterval: autoCompactionThreshold } = narrativePreset(db,saveId).summary;
    const waitForScene = () => enqueueTask({ role: 'memory_compactor', scope: 'memory_scene:' + active.id,
      input: { automatic: true, waiting: true }, baseHead: active.id });
    const memoryJobs = db.all(`SELECT t.id, t.base_head, json_extract(t.input_json, '$.waiting') AS waiting FROM agent_tasks t
      WHERE t.role = 'memory_compactor' AND t.kind = 'background' AND (t.status IN ('pending','running')
        OR EXISTS (SELECT 1 FROM proposal_queue q WHERE q.task_id = t.id AND q.status = 'queued'))`)
      .filter(({ base_head }) => positions.has(String(base_head)));
    if (memoryJobs.some(({ waiting }) => waiting !== 1)) {
      if (shifted) waitForScene();
      return;
    }
    const [queued] = memoryJobs.sort((a, b) => positions.get(String(a.base_head))! - positions.get(String(b.base_head))!);
    const { hidden, coveredBy } = memoryVisibility(db, positions);
    // A split second half can finish first. Never skip an uncovered gap by taking max(to_node).
    const turns = completedPairs(path, hidden);
    const first = turns.findIndex(({ to }) => coveredBy(to) === undefined);
    if (first < 0) return;
    const completed = turns.slice(first);
    const nextCovered = completed.findIndex(({ to }) => coveredBy(to) !== undefined);
    if (!shifted && !queued && nextCovered < 0 && completed.length < autoCompactionThreshold) return;
    const eligible = Math.min(autoCompactionThreshold, completed.length - keepRawTurns,
      nextCovered < 0 ? Infinity : nextCovered);
    const sceneEndIdx = queued ? completed.findIndex(({ to }) => to === queued.base_head) : -1;
    const needed = sceneEndIdx >= 0 ? Math.min(autoCompactionThreshold, sceneEndIdx + 1, nextCovered < 0 ? Infinity : nextCovered) : 1;
    if (eligible < needed) {
      // Wait until the marked scene has left the raw window, not just its first reply.
      if (shifted) waitForScene();
      return;
    }
    const range = { from: completed[0]!.from, to: completed[(queued ? needed : eligible) - 1]!.to, automatic: true };
    const scope = 'memory_segment:' + range.from + ':' + range.to;
    const hash = inputHash(range), key = taskKey('memory_compactor', scope, hash);
    const previous = db.get('SELECT id, status, attempts, error FROM agent_tasks WHERE idempotency_key = ?', key);
    if (previous?.status === 'failed' && (Number(previous.attempts) >= maxMemoryAttempts || previous.error === 'single_turn_too_long')) return;
    if (queued) {
      if (previous) {
        db.run("UPDATE agent_tasks SET status = 'superseded', updated_at = ? WHERE id = ? AND status = 'pending'", at(), queued.id!);
        enqueueTask({ role: 'memory_compactor', scope, input: range, baseHead: range.to });
      } else {
        db.run(`UPDATE agent_tasks SET scope = ?, scope_key = ?, base_head = ?, base_seq = ?, input_hash = ?,
          idempotency_key = ?, input_json = ?, updated_at = ? WHERE id = ? AND status = 'pending'`,
        scope, scope, range.to, lastSeq(), hash, key, JSON.stringify(range), at(), queued.id!);
      }
    } else {
      enqueueTask({ role: 'memory_compactor', scope, input: range, baseHead: range.to });
    }
    if (shifted && range.to !== active.id) waitForScene();
  }
  function completedL1(branch: ReturnType<typeof replay>, user: StoryNode) {
    const deltaMoves = branch.deltas.some((delta) => delta.userNodeId === user.id && (delta.op.op === 'scene.shift'
      || (delta.op.op === 'location.move' && delta.op.target === 'player')));
    const shifted = !!user.parentId && deltaMoves && entity(replay(user.parentId).state, 'player')?.state.locationId
      !== entity(branch.state, 'player')?.state.locationId;
    scheduleL1(branch, shifted);
  }
  const runnableMemory = "(role <> 'memory_compactor' OR coalesce(json_extract(input_json, '$.waiting'), 0) = 0)";
  function recoverTasks() {
    const now = clock.now();
    const rows = db.all(`SELECT t.id, t.base_head, t.status, t.lease_until_ms, q.seq AS pending_proposal
      FROM agent_tasks t LEFT JOIN proposal_queue q ON q.task_id = t.id AND q.status IN ('queued','deferred')
      WHERE t.kind IN ('background','lore_scribe') AND (t.status IN ('pending', 'running') OR q.seq IS NOT NULL)`);
    if (!rows.length) return;
    const path = activePathIds();
    const stamp = iso(now);
    db.transaction(() => {
      for (const row of rows) {
        if (typeof row.base_head !== 'string' || !path.has(row.base_head)) {
          db.run(`UPDATE agent_tasks SET status = 'superseded', error = 'base_superseded', lease_until_ms = NULL, finished_at_ms = ?,
            updated_at = ? WHERE id = ?`, now, stamp, row.id!);
          if (row.pending_proposal != null) {
            db.run('DELETE FROM deferred_effects WHERE proposal_seq = ?', row.pending_proposal);
            db.run(`UPDATE proposal_queue SET status = 'rejected', reason = 'base_superseded', decided_at = ? WHERE seq = ?`,
              stamp, row.pending_proposal);
          }
        } else if (row.status === 'running' && Number(row.lease_until_ms ?? 0) <= now) {
          db.run("UPDATE agent_tasks SET status = 'pending', lease_until_ms = NULL, updated_at = ? WHERE id = ?", stamp, row.id!);
        }
      }
    });
  }
  function recentLifeCount(now: number) {
    return Number(db.get(`SELECT count(*) AS count FROM agent_tasks WHERE role = 'npc_life' AND kind = 'background'
      AND (status = 'running' OR (status IN ('done', 'failed') AND finished_at_ms > ?))`, now - 3_600_000)!.count);
  }
  function planTasks(role: 'npc_life' | 'macro.location', scopes: readonly string[], everyMs: number, limit: number | null = null) {
    if (!scopes.length) return;
    const now = clock.now();
    const wanted = new Set(scopes);
    let slots = limit === null ? Infinity : Math.max(0, limit - recentLifeCount(now));
    if (slots === 0) return;
    const busy = new Set<string>();
    const latest = new Map<string, number>();
    for (const row of db.all(`SELECT scope_key, max(status IN ('running', 'pending')) AS busy,
      max(CASE WHEN status IN ('done', 'failed') THEN finished_at_ms END) AS last
      FROM agent_tasks WHERE kind = 'background' AND role = ? GROUP BY scope_key`, role)) {
      const scope = String(row.scope_key);
      if (!wanted.has(scope)) continue;
      if (row.busy === 1) busy.add(scope);
      if (typeof row.last === 'number') latest.set(scope, row.last);
    }
    slots -= busy.size;
    if (slots <= 0) return;
    const current = head();
    const season = readClock().clock.seasonIndex;
    const lastAt = (scope: string) => latest.get(scope) ?? -Infinity;
    const due = scopes.filter((scope) => !busy.has(scope) && lastAt(scope) <= now - everyMs)
      .sort((a, b) => (lastAt(a) === lastAt(b) ? a.localeCompare(b) : lastAt(a) - lastAt(b)));
    if (!due.length) return;
    db.transaction(() => {
      for (const scope of due.slice(0, slots)) {
        const last = db.get(`SELECT id FROM agent_tasks WHERE kind = 'background' AND role = ? AND scope_key = ?
          ORDER BY rowid DESC LIMIT 1`, role, scope)?.id;
        enqueueTask({ role, scope, baseHead: current, input: { season, previous: last ?? null } });
      }
    });
  }
  function claimTask(config: TaskSettings, online: boolean, eligible: ReadonlySet<string>, inFlight: ReadonlySet<string> = new Set(),
    pool?: 'scribe' | 'background'): Task | undefined {
    const limit = config.npcLife.globalPerHour;
    const now = clock.now();
    const canRunLife = limit === null || recentLifeCount(now) < limit;
    const rows = db.all(`SELECT id, role, scope_key FROM agent_tasks WHERE kind IN ('background','lore_scribe') AND status = 'pending' AND ${runnableMemory}
      AND (lease_until_ms IS NULL OR lease_until_ms <= ?) ORDER BY role='extractor' DESC, priority ASC, created_at ASC, rowid ASC`, now);
    for (const row of rows) {
      const role = row.role as BackgroundRole;
      if (pool && isScribe(role) !== (pool === 'scribe')) continue;
      if (inFlight.has(String(row.id)) || !taskEnabled(role, config) || (onlineOnly(role) && (!online || !eligible.has(taskScopeKey(role, String(row.scope_key)))))
        || (role === 'npc_life' && !canRunLife)) continue;
      if (changed(db.run(`UPDATE agent_tasks SET status = 'running', attempts = attempts + 1, lease_until_ms = ?, error = NULL,
        base_seq = ?, updated_at = ? WHERE id = ? AND status = 'pending'`, now + leaseMs, lastSeq(), iso(now), row.id!))) {
        return readTask(String(row.id));
      }
    }
    return undefined;
  }
  const leaseOwner = "kind IN ('background','lore_scribe') AND id = ? AND status = 'running' AND attempts = ?";
  const ownsLease = (task: Task) => !!db.get(`SELECT id FROM agent_tasks WHERE ${leaseOwner} AND lease_until_ms > ?`, task.id, task.attempt, clock.now());
  const taskStore: TaskStore = {
    enqueue: enqueueTask, read: readTask, recover: recoverTasks, plan: planTasks, claim: claimTask,
    renew(task) {
      const now = clock.now();
      return changed(db.run(`UPDATE agent_tasks SET lease_until_ms = ?, updated_at = ?
        WHERE ${leaseOwner} AND lease_until_ms > ?`, now + leaseMs, iso(now), task.id, task.attempt, now));
    },
    pause(task) {
      db.run(`UPDATE agent_tasks SET status = 'pending', lease_until_ms = NULL, updated_at = ? WHERE ${leaseOwner}`, at(), task.id, task.attempt);
    },
    finish(task, basis, result) {
      return db.transaction(() => {
        if (!ownsLease(task)) return false;
        if (!activePathIds().has(task.baseHead)) {
          finishTask(task, 'superseded', null, 'base_superseded');
          return false;
        }
        if (roleToEffect[task.role] !== result.effects.kind) throw new WriteRejected('task_effect_forbidden');
        queueProposal({ source: roleToSource[task.role], scope: task.scope, ops: result.ops ?? [],
          basis: { ...basis, head: task.baseHead } }, task.id, { task: result.effects });
        finishTask(task, 'done', result.output, null);
        return true;
      });
    },
    fail(task, error) {
      db.transaction(() => {
        if (!ownsLease(task)) return;
        if (task.role === 'memory_compactor') failedCompaction(task, error);
        else finishTask(task, 'failed', null, error);
      });
    },
    queuedDecision(taskId) {
      const row = db.get("SELECT seq, status, reason, task_id FROM proposal_queue WHERE task_id = ? AND status NOT IN ('queued', 'deferred')", taskId);
      return row ? mergeDecision(row) : undefined;
    },
    hasWork(isOnline, config) {
      return db.all(`SELECT DISTINCT role FROM agent_tasks WHERE kind IN ('background','lore_scribe') AND status IN ('pending','running')
        AND ${runnableMemory} AND (? OR role NOT IN ('npc_life','macro.location'))`, Number(isOnline))
        .some(({ role }) => taskEnabled(role as BackgroundRole, config));
    },
  };
  function finishTask(task: Task, status: 'done' | 'failed' | 'superseded', output: unknown, error: string | null) {
    db.run(`UPDATE agent_tasks SET status = ?, output_json = ?, error = ?, lease_until_ms = NULL,
      updated_at = ?, finished_at_ms = ? WHERE ${leaseOwner}`,
    status, output == null ? null : JSON.stringify(output), error, at(), clock.now(), task.id, task.attempt);
  }
  function decodeEffects(raw: unknown): Effects { return typeof raw === 'string' ? JSON.parse(raw) as Effects : {}; }
  function queueProposal(input: MergeProposal, taskId?: string, effects?: Effects) {
    const result = db.run(`INSERT INTO proposal_queue(task_id, source, scope, ops_json, read_set_json, status, created_at,
      base_head, base_seq, effects_json) VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)`, taskId ?? null, input.source,
    input.scope ?? null, JSON.stringify(input.ops ?? null), JSON.stringify({ season: input.basis.season, versions: input.basis.versions }),
    at(), input.basis.head, input.basis.seq, effects ? JSON.stringify(effects) : null);
    return Number(result.lastInsertRowid);
  }
  function mergeDecision(row: DbRow): MergeDecision {
    return { seq: Number(row.seq), status: row.status as MergeDecision['status'],
      ...(typeof row.reason === 'string' ? { reason: row.reason } : {}),
      ...(typeof row.task_id === 'string' ? { taskId: row.task_id } : {}) };
  }
  function decide(row: DbRow, status: MergeDecision['status'], reason?: string, nodeId?: string): MergeDecision {
    db.run('UPDATE proposal_queue SET status = ?, reason = ?, bind_node = ?, decided_at = ? WHERE seq = ?',
      status, reason ?? null, nodeId ?? null, at(), row.seq!);
    return mergeDecision({ ...row, status, reason: reason ?? null });
  }
  const movesActor = (op: DeltaOp) => op.op === 'location.move' || op.op === 'scene.shift' || op.op === 'realm.set' || op.op === 'life.end';
  function rejectUnless(condition: unknown, reason: string): asserts condition {
    if (!condition) throw new WriteRejected(reason);
  }
  function mergeRow(row: DbRow, branch: ReturnType<typeof replay>, online: boolean): MergeDecision {
    const parsed = mergeOps.safeParse(JSON.parse(String(row.ops_json)));
    rejectUnless(parsed.success, 'invalid_delta_shape');
    const source = SourceSchema.parse(row.source);
    const effects = decodeEffects(row.effects_json);
    const taskEffect = effects.task;
    const isExtraction = taskEffect?.kind === 'extraction';
    const scribe = taskEffect?.kind === 'lore_scribe';
    const active = head();
    const branchState = branch.state;
    const season = branchState.clock.seasonIndex;
    const { season: baseSeason, versions } = JSON.parse(String(row.read_set_json)) as Pick<TaskBasis, 'season' | 'versions'>;
    rejectUnless(branch.path.some(({ id }) => id === row.base_head), 'base_superseded');
    // A past season's model output must not become this season's report. Deferred moods can cross
    // a season boundary because committing the season is explicitly a scene exit.
    rejectUnless(baseSeason === season || (effects.released?.length && parsed.data.every((op) => op.op === 'mood.shift')), 'stale_base');
    if (baseSeason !== season) {
      const newer = db.all(`SELECT json_extract(payload_json, '$.target') AS target FROM state_deltas
        WHERE season_index = ? AND seq > ? AND source = 'season_sim' AND op = 'mood.shift'
        AND node_id IN (SELECT value FROM json_each(?))`, baseSeason, Number(row.base_seq), JSON.stringify(branch.path.map(({ id }) => id)));
      const settled = new Set(newer.map(({ target }) => target));
      rejectUnless(!parsed.data.some((op) => op.op === 'mood.shift' && settled.has(op.target)), 'season_priority');
    }
    rejectUnless(!node(active).sealed, 'base_superseded');
    const scope = String(row.scope ?? '');
    const scopeId = scope.slice(scope.indexOf(':') + 1);
    if (source === 'npc_life' || source === 'steward') {
      rejectUnless(scopeId && scope.startsWith(source === 'npc_life' ? 'actor:' : 'location:')
        && (source === 'npc_life' ? scopeId !== 'player' && actorInfo(scopeId)?.id === scopeId : placeRegion(scopeId))
        && parsed.data.every((op) => SCOPE_POLICY[source](scopeId, op)), 'scope_forbidden');
    } else {
      rejectUnless(source === 'system' || (source === 'extractor' && isExtraction), 'source_forbidden');
      if (scope.startsWith('actor:')) rejectUnless(parsed.data.every((op) => SCOPE_POLICY.actor(scopeId, op)), 'scope_forbidden');
    }
    if (scribe) {
      rejectUnless(source === 'system' && row.base_head === scopeId && scope.startsWith('turn:')
        && scribeRevision(scopeId) === taskEffect.revision, 'source_changed');
      rejectUnless(parsed.data.every(op => op.op === 'lore.create' || op.op === 'lore.evolve'
        || (op.op === 'overlay.set' && op.field !== 'persona_shift')), 'task_effect_forbidden');
    } else rejectUnless(!taskEffect || source !== 'system' || !parsed.data.length, 'task_effect_forbidden');
    const selected = isExtraction ? pending() : undefined;
    let extraction: z.output<typeof ExtractionSchema> | undefined;
    if (isExtraction) {
      rejectUnless(selected && selected.nodeId === row.base_head && selected.nodeId === taskEffect.selected.nodeId
        && selected.userNodeId === taskEffect.selected.userNodeId && selected.ticket === taskEffect.selected.ticket, 'base_superseded');
      rejectUnless(!taskEffect.failure, taskEffect.failure ?? 'extraction_failed');
      const decoded = ExtractionSchema.safeParse(taskEffect.draft);
      rejectUnless(decoded.success, 'invalid_extraction_shape');
      extraction = decoded.data;
    }
    const droppedItems = extraction?.review?.droppedItems;
    // A stale or malformed optional item must not discard other independent, evidenced proposals.
    const onDrop = scribe || droppedItems ? (item: string, reason: string) => { droppedItems?.push(item + ':' + reason); } : undefined;
    // Finalizing travel from the player's own selected response closes that scene first.
    // The closure can only happen outside streaming; rejection rolls it back with the rest of the batch.
    const travel = isExtraction && !onDrop ? parsed.data.find((op) => op.op === 'location.move' && op.target === 'player'
      && op.to !== entity(branchState, 'player')?.state.locationId) : undefined;
    if (travel?.op === 'location.move') releaseSceneLocks(new Set(), travel.to);
    const locked = new Set(db.all('SELECT entity_id FROM scene_locks').map(({ entity_id }) => String(entity_id)));
    const after = Number(row.base_seq);
    let rebased = baseSeason !== season;
    const usable: DeltaOp[] = [];
    const pick = (op: DeltaOp) => {
      const checkSource = () => rejectUnless((DELTA_POLICY[op.op] as readonly Source[]).includes(source), 'source_forbidden:' + op.op);
      if (isExtraction) checkSource();
      if (scribe && (op.op === 'lore.create' || op.op === 'lore.evolve')) {
        // Never overwrite a later player correction or resurrect a deletion while a model was thinking.
        if (branch.deltas.some(d => d.seq > after && 'loreId' in d.op && d.op.loreId === op.loreId)) return;
        const title = op.op === 'lore.create' ? op.draft.title : op.patch.title;
        if (title && branchState.dynamic.some(entry => entry.id !== op.loreId && entry.title === title)) return;
      }
      const affected = deltaEntityIds(op, branchState);
      // The selected reply may change its own finished stage. Other tasks still respect its locks.
      const ownShift = isExtraction && (op.op === 'realm.set' || op.op === 'scene.shift' || (onDrop && op.op === 'location.move' && op.target === 'player'));
      rejectUnless(ownShift || !movesActor(op) || !affected.some((key) => locked.has(key)), 'scene_locked');
      if (!isExtraction) checkSource();
      if (op.op === 'overlay.set') {
        for (const { id, loreId } of branchState.entities) if (op.loreId === id || op.loreId === loreId) affected.push(id);
      }
      if (op.op === 'flag.set' && source === 'npc_life') affected.push(scopeId);
      const staleEntity = affected.some((id) => {
        const current = db.get('SELECT version FROM entities WHERE id = ?', id)?.version;
        return (current == null ? null : Number(current)) !== (Object.hasOwn(versions, id) ? versions[id] ?? null : null);
      });
      if (op.op === 'flag.set') {
        rejectUnless(!branch.deltas.some((d) => d.seq > after && d.source === 'judge' && d.op.op === 'flag.set' && d.op.key === op.key),
          'foreground_flag');
        usable.push(op);
        return;
      }
      const staleOverlay = op.op === 'overlay.set' && branchState.overlays.some(
        (item) => item.loreId === op.loreId && item.field === op.field && (item.deltaSeq ?? 0) > after);
      const stalePact = op.op === 'pact.settle' && branchState.commitments?.some(({ id, updatedSeq }) => id === op.id && updatedSeq > after);
      if (staleEntity || staleOverlay || stalePact) {
        const stackable = op.op === 'item.add' && catalog.itemGrade(op.item.id)?.stackable === true;
        rejectUnless(mergeKind(op, stackable) !== 'replace', 'stale_base');
        rebased = true;
      }
      usable.push(op);
    };
    for (const op of parsed.data) {
      try { pick(op); } catch (error) {
        if (!onDrop || !(error instanceof WriteRejected)) throw error;
        onDrop(op.op, error.reason);
      }
    }
    const deferred = new Set(usable.flatMap((op) => op.op === 'mood.shift' && locked.has(op.target) ? [op.target] : []));
    if (deferred.size) {
      for (const target of deferred) db.run(`INSERT INTO deferred_effects(entity_id, proposal_seq, release_on, created_at)
        VALUES (?, ?, 'scene_exit', ?)`, target, row.seq!, at());
      return decide(row, 'deferred', 'scene_exit');
    }
    const stamp = at();
    const verdict = selected ? readVerdict(db, selected.userNodeId) : undefined;
    rejectUnless(source !== 'extractor' || verdict, 'extraction_verdict_missing');
    const provenance = source === 'extractor' ? { kind: 'extractor' as const, verdict: verdict! }
      : source === 'system' ? { kind: 'system' as const, ...(scribe ? { publicLore: true as const } : {}) } : { kind: source, scopeId };
    const bindNode = selected?.nodeId ?? active;
    const previousLocation = entity(branchState, 'player')?.state.locationId;
    const beforeScene = isExtraction ? memorySceneKeys(branchState) : [];
    const batch = deltaBatchFor({ ...branch, pathDeltas: branch.deltas, db, nodeId: bindNode, userNodeId: selected?.userNodeId ?? active,
      at: stamp, catalog, pace, provenance, onDrop });
    const written = usable.length ? batch({ source, ops: usable, nodeId: bindNode, ...(verdict ? { verdictId: verdict.id } : {}) }) : [];
    switch (taskEffect?.kind) {
      case 'lore_scribe': {
        if(taskEffect.playerBook)writePlayerPage(db,{ink:taskEffect.playerBook,
          source:{nodeId:scopeId,revision:taskEffect.revision,answer:acceptedText(scopeId),name:entity(branchState,'player')!.name}});
        break;
      }
      case 'extraction': {
        // Scene beats belong to memory only. Narrator floors stay verbatim for cached history.
        // The original accepted text may still settle the ledger after a rewrite; its narrative is obsolete.
        const floor = node(bindNode);
        if (!floor.edited && canExtract(bindNode)) {
          // An arrival in the accepted text may first be recognized after the stream closes.
          if (written.some(({op})=>op.op==='scene.shift')) {
            const present = [...new Set([...floor.presentNpcIds ?? [],...presentNpcEntityIds(branchState)])];
            db.run('UPDATE nodes SET present_npcs_json=? WHERE id=?',JSON.stringify(present),bindNode);
            cachedPath = undefined;
          }
          appendMemory(db, extraction!.memory, 'extractor', selected!.userNodeId, bindNode, season, stamp, catalog,
            { path: new Set(branch.path.map(({ id }) => id)), entities: [...beforeScene, ...memorySceneKeys(branchState)] }, onDrop);
        }
        finishExtraction(bindNode, 'applied', undefined, droppedItems);
        break;
      }
      case 'memory': {
        const path = branch.path.map(({ id }) => id);
        rejectUnless(path.includes(taskEffect.from) && path.includes(taskEffect.to)
          && path.indexOf(taskEffect.from) <= path.indexOf(taskEffect.to), 'base_superseded');
        const from = path.indexOf(taskEffect.from), to = path.indexOf(taskEffect.to);
        const first = branch.path[from]!, last = branch.path[to]!;
        const range = memoryFloors(branch.path.slice(from, to + 1));
        rejectUnless(range.length > 0, 'no_memory_sources');
        const entities = new Set([...memorySceneKeys(replay(first.parentId ?? first.id).state), ...memorySceneKeys(replay(last.id).state)]);
        for (const floor of range) if (floor.speaker) entities.add(floor.speaker);
        const input = typeof row.task_id === 'string' ? readTask(row.task_id)?.input as { automatic?: boolean } | undefined : undefined;
        const draft = MemoryDraftSchema.parse(taskEffect.draft);
        const scene = input?.automatic ? draft.summaries.find(({ level, owner }) => level === 1 && owner === 'world') : undefined;
        rejectUnless(!input?.automatic || scene, 'missing_l1_summary');
        appendMemory(db, scene ? { summaries: [scene] } : draft, 'memory_compactor', taskEffect.from, taskEffect.to,
          last.seasonIndex, stamp, catalog, { path: new Set(path), entities: [...entities], compactedPath: range.map(({ id }) => id) });
        break;
      }
      case 'companion': publishCompanion(row, taskEffect, season, stamp, branch); break;
      case 'ambient': {
        const region = placeRegion(scopeId);
        rejectUnless(region && region === taskEffect.region, 'scope_forbidden');
        writeReport(scope, 'ambient', { scope, digest: taskEffect.digest }, season, String(row.task_id), stamp);
        for (const news of taskEffect.news) db.run(`INSERT INTO news_ledger(id, season_index, origin_scope, origin_region, scope,
          importance, public_text, job_id, created_at) VALUES (?, ?, ?, ?, 'local', ?, ?, ?, ?)`,
        id(), season, scope, region, news.importance, news.text, row.task_id!, stamp);
        break;
      }
      case 'life': writeReport(scope, 'life', { scope, digest: taskEffect.log, intent: taskEffect.intent ?? taskEffect.log,
        ...(taskEffect.contact ? { contact: taskEffect.contact } : {}), ...(taskEffect.jadeSeed ? { jadeSeed: taskEffect.jadeSeed } : {}) },
      season, String(row.task_id), stamp);
        if (online && taskEffect.contact) enqueueTask({ role: 'npc_companion', scope, input: { npcId: scopeId, threadId: scope },
          inputHash: inputHash(['life-contact', row.task_id]) });
        break;
    }
    if (written.length) {
      materializeDeltas(branchState, written);
      if (written.some(({ op }) => op.op === 'scene.shift' || (isExtraction && branchState.scene && op.op === 'location.move' && op.target === 'player'))) {
        refreshShiftLocks(branchState);
      } else if (written.some(({ op }) => movesActor(op))) releaseMissingLocks(branch);
      branch.deltas.push(...written);
      if (isExtraction && previousLocation !== entity(branchState, 'player')?.state.locationId) scheduleL1(branch, true);
    }
    return decide(row, rebased ? 'rebased' : 'applied', undefined, bindNode);
  }
  function writeReport(scope: string, source: 'ambient' | 'life' | 'season', report: unknown, season: number, taskId: string, stamp: string) {
    // Multiple accepted completions may share a clock millisecond (especially with a replay clock).
    const latest = db.get('SELECT max(created_at) AS at FROM scope_reports WHERE scope = ? AND season_index = ? AND source = ?',
      scope, season, source)?.at;
    const when = typeof latest === 'string' && latest >= stamp ? iso(Date.parse(latest) + 1) : stamp;
    db.run('INSERT INTO scope_reports(scope, season_index, source, report_json, job_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      scope, season, source, JSON.stringify(report), taskId, when);
  }
  /** No model or writable handle is reachable through this surface. One synchronous transaction per drain. */
  let mergeView: { head: string; seq: number; branch: ReturnType<typeof replay> } | undefined;
  const SaveMerger = Object.freeze({
    enqueue: (input: MergeProposal) => queueProposal(input),
    drainOnce(online = true): MergeDecision | undefined {
      const row = db.get(`SELECT q.* FROM proposal_queue AS q LEFT JOIN agent_tasks AS t ON t.id = q.task_id
        WHERE q.status = 'queued' AND (? OR t.role IS NULL OR t.role NOT IN ('npc_life', 'macro.location')
          OR json_extract(q.effects_json, '$.released') IS NOT NULL)
        AND ((q.source <> 'extractor' AND coalesce(t.role,'') <> 'lore_scribe') OR NOT EXISTS (SELECT 1 FROM turn_runs WHERE status = 'streaming'))
        ORDER BY CASE q.source WHEN 'extractor' THEN 0 WHEN 'system' THEN 1 WHEN 'steward' THEN 2 ELSE 3 END, q.seq LIMIT 1`,
      Number(online));
      if (!row) return undefined;
      // Reuse the active projection across adjacent drains. Foreground writes, season commits
      // and branch changes invalidate it by head or sequence, and rollbacks always drop it.
      const active = head(), seq = lastSeq();
      const branch = mergeView?.head === active && mergeView.seq === seq ? mergeView.branch : replay(active);
      mergeView = undefined;
      const decision = db.transaction(() => {
        db.exec('SAVEPOINT merge_proposal');
        try {
          const result = mergeRow(row, branch, online);
          db.exec('RELEASE merge_proposal');
          return result;
        } catch (error) {
          db.exec('ROLLBACK TO merge_proposal');
          db.exec('RELEASE merge_proposal');
          if (!(error instanceof WriteRejected)) throw error;
          const effect = decodeEffects(row.effects_json).task;
          if (effect?.kind === 'extraction' && error.reason !== 'base_superseded') {
            const selected = pending();
            if (selected?.nodeId === effect.selected.nodeId && selected.ticket === effect.selected.ticket) {
              finishExtraction(selected.nodeId, 'rejected', error.reason);
            }
          }
          return decide(row, 'rejected', error.reason);
        }
      });
      if (decision.status !== 'rejected') mergeView = { head: active, seq: lastSeq(), branch };
      return decision;
    },
  });
  function guardLoreIds(userId: string): string[] {
    return lockedSourceIds([userId]);
  }
  function latestReport(scope: string, season: number, path: ReadonlySet<string>) {
    const rows = db.all(`SELECT r.report_json, coalesce(j.from_head, q.bind_node) AS bind_node FROM scope_reports r
      LEFT JOIN proposal_queue q ON q.task_id = r.job_id LEFT JOIN sim_jobs j ON j.id = r.job_id
      WHERE r.scope = ? AND r.season_index <= ? AND (q.seq IS NULL OR q.status IN ('applied', 'rebased'))
      AND (r.source <> 'season' OR j.id IS NULL OR j.status = 'committed')
      ORDER BY r.season_index DESC, r.created_at DESC, r.rowid DESC`, scope, season);
    for (const row of rows) {
      if (typeof row.bind_node === 'string' && !path.has(row.bind_node)) continue;
      const parsed = z.object({ scope: z.string().optional(), digest: z.string().optional(), intent: z.string().optional(),
        offstage: z.array(z.string()).optional() }).safeParse(JSON.parse(String(row.report_json)));
      if (parsed.success && (parsed.data.scope === undefined || parsed.data.scope === scope)) return parsed.data;
    }
    return undefined;
  }
  function placeRegion(locationId: string | null, fallback?: string) {
    if (!locationId) return fallback;
    return catalog.newsRegion?.(locationId) ?? catalog.locationRegion(locationId)
      ?? db.get('SELECT region FROM dynamic_lore WHERE id = ?', locationId)?.region?.toString() ?? fallback;
  }
  function actorInfo(actor: string) {
    const row = db.get('SELECT id, lore_id, name, state_json FROM entities WHERE id = ? OR lore_id = ? ORDER BY id = ? DESC LIMIT 1', actor, actor, actor);
    if (row) return { id: String(row.id), loreId: typeof row.lore_id === 'string' ? row.lore_id : null, name: String(row.name),
      state: EntityStateSchema.parse(JSON.parse(String(row.state_json))) };
    const learned = catalog.npc(actor, at());
    return learned && { id: learned.id, loreId: learned.loreId, name: learned.name, state: learned.state };
  }
  function actorLoreId(actor: string) {
    const id = db.get('SELECT lore_id FROM entities WHERE id = ?', actor)?.lore_id;
    return typeof id === 'string' ? id : actor;
  }
  function actorDelivery(registered: NonNullable<ReturnType<typeof actorInfo>>, branch: ReturnType<typeof replay>,
    season: number, path: ReadonlySet<string>, forJade: boolean, proposed?: ReadonlySet<string>) {
    const { id, loreId, state: own } = registered;
    const location = sceneKey(own.locationId);
    const region = placeRegion(own.locationId, loreId ? catalog.npcRegion?.(loreId) : undefined);
    const identities = [...new Set([id, loreId].filter((value): value is string => !!value))];
    const news = readNews(db, season, path);
    const rank = realmRank(own.realm);
    const arrived = region ? news.at({ region, realmRank: rank, ids: [...identities, ...(location ? [location, own.locationId!] : [])] }) : [];
    const visible = new Set(arrived.map(({ newsId }) => newsId));
    const stage = branch.state.relations.find(({ a, b }) =>
      (a === 'player' && identities.includes(b)) || (b === 'player' && identities.includes(a)))?.stage;
    const carryNews = (stage === 'daolv' || stage === 'qingxin') ? news.rows.filter((r) => visible.has(r.id) && r.originRegion === region
      && (r.scope !== 'zhongtian' || rank >= r.minRealmRank) && (!proposed || proposed.has(r.id))).map(({ id }) => id) : [];
    const embargoedNews = new Set<string>();
    const withheldText = new Set<string>();
    if (forJade) {
      const player = entity(branch.state, 'player')!.state;
      const here = placeRegion(player.locationId, branch.state.life.originRegion)!;
      const known = new Map(news.at({ region: here, realmRank: realmRank(player.realm), ids: ['player',
        ...(player.locationId ? [player.locationId, 'location:' + player.locationId] : [])],
      }).map(({ newsId, text }) => [newsId, text]));
      const included = new Set(carryNews);
      const byId = new Map(news.rows.map((row) => [row.id, row]));
      for (const entry of arrived) {
        const n = byId.get(entry.newsId);
        if (known.get(entry.newsId) === entry.text) continue;
        if (included.has(entry.newsId) && (n?.scope !== 'zhongtian' || realmRank(player.realm) >= n.minRealmRank)) continue;
        embargoedNews.add(entry.newsId);
        withheldText.add(entry.text);
      }
      for (const id of proposed ?? []) {
        const n = byId.get(id);
        if (n && !visible.has(id) && known.get(id) !== n.publicText) withheldText.add(n.publicText);
      }
    }
    return { news: arrived, region, stage, carryNews, embargoedNews, withheldText, location };
  }
  function actorEvidence(actor: string, threadId?: string, branch = replay()) {
    const registered = actorInfo(actor);
    if (!registered || registered.id === 'player') throw new EngineError('npc_not_found', '没有找到这位道友。', 404);
    const season = branch.state.clock.seasonIndex;
    const path = new Set(branch.path.map(({ id }) => id));
    const delivery = actorDelivery(registered, branch, season, path, !!threadId);
    const { id } = registered;
    return {
      actor: registered, ...delivery, memory: readMemory(db, branch.path, season,
        { locationId: registered.state.locationId, actorIds: [id, registered.loreId ?? id], actorRecall:actorRecall([[id,registered.loreId ?? id]]) }), bonds: visibleBonds(branch.state, branch.path),
      plan: latestReport('actor:' + id, season, path)?.intent,
      report: delivery.location ? latestReport(delivery.location, season, path)?.digest : undefined,
      locked: !!db.get('SELECT entity_id FROM scene_locks WHERE entity_id = ?', id),
      thread: threadId ? jadeThread(db, threadId, id, season, new Set(branch.path.filter(n => !n.hidden).map(n => n.id))) : [],
    };
  }
  function locationEvidence(locationId: string, region: string) {
    const branch = replay();
    const season = branch.state.clock.seasonIndex;
    const path = new Set(branch.path.map(({ id }) => id));
    const scope = 'location:' + locationId;
    const origin = placeRegion(locationId, region)!;
    return { region: origin, report: latestReport(scope, season, path)?.digest, news: readNews(db, season, path).at({
      region: origin, realmRank: 0, ids: [scope, locationId],
    }), residents: branch.state.entities.filter(({ id, state }) => id !== 'player' && state.locationId === locationId)
      .map(({ id, loreId, name }) => ({ id, loreId, name })) };
  }
  function publishCompanion(row: DbRow, effect: Extract<TaskEffects, { kind: 'companion' }>, season: number, stamp: string,
    branch: ReturnType<typeof replay>) {
    const sender = actorInfo(effect.npcId);
    rejectUnless(sender && row.scope === 'actor:' + effect.npcId && sender.id !== 'player', 'scope_forbidden');
    const jadeId = String(row.task_id);
    const delivery = actorDelivery(sender, branch, season, new Set(branch.path.map(({ id }) => id)), true, new Set(effect.carryNews));
    const content = [...delivery.withheldText].reduce((text, phrase) => text.replaceAll(phrase, ''), effect.content).trim();
    rejectUnless(content, 'companion_unavailable');
    const draft = JadeDraftSchema.parse({ sender: sender.id, threadId: effect.threadId, content, kind: 'npc_reply' });
    queue(draft, season, stamp, jadeId);
    db.run("UPDATE jade_messages SET status = 'delivered', delivered_at = ?,delivered_node_id=? WHERE id = ?", stamp,head(),jadeId);
    db.run('UPDATE agent_tasks SET output_json = ? WHERE id = ?', JSON.stringify({ content }), jadeId);
    for (const newsId of delivery.carryNews) {
      db.run(`INSERT INTO news_receipts(news_id, observer, via, jade_id, season_index) VALUES (?, 'player', 'jade', ?, ?)
        ON CONFLICT(news_id, observer) DO NOTHING`, newsId, jadeId, season);
    }
  }
  function activeTargets(config: TaskSettings) {
    const current = state();
    const tiers = ['S', 'A', 'B', 'C'];
    const scores = db.all(`SELECT entity_id, kind, tier FROM activity_scores WHERE season_index <= ? AND kind <> 'faction'`, current.clock.seasonIndex);
    const scored = new Map(scores.map(({ entity_id, kind, tier }) => [kind + ':' + entity_id, String(tier)]));
    const actors = new Set<string>();
    const locations = new Set<string>(current.scene.locationId ? [current.scene.locationId] : []);
    const floor = tiers.indexOf(config.npcLife.actorTierFloor);
    for (const row of db.all("SELECT id, lore_id, kind, active_circle FROM entities WHERE kind IN ('core_npc', 'archetype_npc', 'dynamic') ORDER BY id")) {
      const id = String(row.id);
      const tier = scored.get('actor:' + id) ?? scored.get('actor:' + row.lore_id) ?? (row.kind === 'core_npc' && row.active_circle ? 'A' : 'C');
      if (tiers.indexOf(tier) <= floor) actors.add(id);
    }
    for (const { entity_id, kind, tier } of scores) {
      const id = String(entity_id);
      if (kind === 'actor' && tiers.indexOf(String(tier)) <= floor && id !== 'player') actors.add(id);
      if (kind === 'location' && tier !== 'C') locations.add(id.replace(/^location:/u, ''));
    }
    for (const id of actors) {
      const actor = actorInfo(id);
      if (!actor || actor.state.alive === false || actor.id !== id) {
        actors.delete(id);
        if (actor && actor.state.alive !== false) actors.add(actor.id);
      }
      if (actor?.state.locationId) locations.add(actor.state.locationId);
    }
    return { actors: [...actors].sort().map((id) => 'actor:' + id),
      locations: [...locations].sort().filter((id) => {
        const region = placeRegion(id);
        return !!region && scored.get('location:' + id) !== 'C' && scored.get('location:location:' + id) !== 'C'
          && (config.ambient.scope === 'all_active' || region === placeRegion(current.scene.locationId, current.scene.region));
      }).map((id) => 'location:' + id) };
  }
  function recentOffstage(scope: string, season: number, path: ReadonlySet<string>) {
    const result = new Set<string>();
    for (const row of db.all(`SELECT q.bind_node, q.effects_json FROM proposal_queue q JOIN nodes n ON n.id = q.bind_node
      WHERE q.status IN ('applied', 'rebased') AND n.season_index = ? AND json_type(q.effects_json, '$.released') = 'array'
      ORDER BY q.decided_at DESC, q.seq DESC`, season)) {
      if (!path.has(String(row.bind_node))) continue;
      for (const { scope: from, arriving, actorId } of decodeEffects(row.effects_json).released ?? []) {
        if ((from !== scope && arriving !== scope) || actorId === 'player') continue;
        const actor = actorInfo(actorId);
        if (actor) result.add(actor.name + '离场后，心境有了些变化。');
      }
    }
    return [...result];
  }
  function frontEvidence(snap: ReadSnapshot, actors: readonly string[]): FrontEvidence {
    const { locationId, subLocation } = snap.state.scene;
    const region = placeRegion(locationId, snap.state.scene.region)!;
    const season = snap.state.clock.seasonIndex;
    const here = sceneKey(locationId);
    const floors = pathFor(snap.headNodeId);
    const lastReplyAt = floors.findLastIndex(({ role }) => role === 'narrator');
    const previousUser = floors[lastReplyAt - 1];
    // Compare with the last completed turn's starting scene, before its ruling or extraction could move the player.
    const previous = previousUser?.role === 'user' && previousUser.parentId ? replay(previousUser.parentId).state : undefined;
    const sceneEntered = !previous || entity(previous, 'player')?.state.locationId !== locationId
      || (previous.scene?.subLocation ?? null) !== (subLocation ?? null);
    const path = new Set(floors.map(({ id }) => id));
    const query = snap.path?.findLast((node) => node.id === snap.currentUserNodeId)?.contentCanon ?? '';
    const delivery = readNews(db, season, path, [...phrasesForFts(query), ...query.match(/[\p{L}\p{N}]{2}/gu) ?? []].slice(0, 32));
    const localObservers = here && locationId ? [here, locationId] : [];
    const news = delivery.at({ region, realmRank: realmRank(snap.state.player.realm), ids: ['player', ...localObservers] });
    const localNews = here ? delivery.at({ region, realmRank: 0, ids: localObservers }) : [];
    const residents = new Set(actors.flatMap((actor) => [actor, snap.npcMeta?.[actor]?.entityId ?? actor]));
    const delivered = readJade(db,undefined,new Set(floors.filter(n=>!n.hidden).map(n=>n.id))).filter(({ status, seasonIndex }) => seasonIndex <= season && (status === 'delivered' || status === 'read'));
    const threads = new Set(delivered.filter(({ sender }) => residents.has(sender)).map(({ threadId }) => threadId));
    const jade = delivered.filter(({ sender, threadId }) => residents.has(sender) || (sender === 'player' && threads.has(threadId)))
      .map(({ id, sender, content }) => ({ ref: 'jade:' + id, sender, text: content }));
    const local = here ? latestReport(here, season, path) : undefined;
    const offstage = here ? recentOffstage(here, season, path) : [];
    const actorPlans = new Map(actors.flatMap((actor) => {
      const plan = latestReport('actor:' + (snap.npcMeta?.[actor]?.entityId ?? actor), season, path);
      return plan?.intent ? [[actor, plan.intent] as const] : [];
    }));
    const activeCrises = activeSignals(db, floors).map(({ templateId, regions, villainNpcIds, factionIds }) => ({
      templateId, regions, villainNpcIds, factionIds,
    }));
    const localCrises = readCrises(db, saveId, floors.map(({ id }) => id), snap.state.clock.year).active
      .filter((item) => item.regions.some((r) => r === 'global' || r === region))
      .map((item) => '【危机·' + item.title + '】' + item.publicText);
    return { news, localNews, ...(localCrises.length ? { localCrises } : {}),
      ...(activeCrises.length ? { activeCrises } : {}), jade, actorPlans, sceneEntered,
      fortune: readArcs(db, season).filter(({ status }) => status !== 'resolved' && status !== 'dormant'),
      notes: db.all(`SELECT notes_json, base_head FROM agent_tasks WHERE kind = 'background' AND notes_json IS NOT NULL
        ORDER BY updated_at DESC, rowid DESC LIMIT 20`).flatMap(({ notes_json, base_head }) =>
        path.has(String(base_head)) ? JSON.parse(String(notes_json)) as Uncertainty[] : []),
      ...(local || offstage.length ? { report: { text: local?.digest ?? '', offstage: [...local?.offstage ?? [], ...offstage] } } : {}) };
  }
  function parentInspector(userId: string): InspectorSnapshot | undefined {
    const row = db.get('SELECT t.id FROM nodes AS n JOIN turn_runs AS t ON t.output_node = n.parent_id WHERE n.id = ?', userId);
    return row ? inspector(String(row.id)) : undefined;
  }
  function pending(): SelectedResponse | undefined {
    const row = db.get(`SELECT e.node_id, e.accepted_text, e.due_ms, e.ticket, n.parent_id FROM response_effects e
      JOIN nodes n ON n.id = e.node_id WHERE e.node_id = ? AND e.status = 'pending'`, head());
    return row && { nodeId: String(row.node_id), userNodeId: String(row.parent_id), answer: String(row.accepted_text),
      dueMs: Number(row.due_ms), ticket: Number(row.ticket) };
  }
  function appendEvents(turnId: string, items: readonly StreamPayload[]): DurableEvent[] {
    let seq = Number(db.get('SELECT coalesce(max(seq), 0) AS seq FROM turn_events WHERE turn_id = ?', turnId)?.seq);
    return items.map((item) => {
      const sequence = ++seq;
      const row = TurnStreamEventSchema.parse({ id: String(sequence), ...item }) as DurableEvent;
      db.run('INSERT INTO turn_events(turn_id, seq, payload_json) VALUES (?, ?, ?)', turnId, sequence, JSON.stringify(row));
      return row;
    });
  }
  function finish(run: ReservedRun, output: CompletedProse) {
    observe();
    return db.transaction(() => {
      if (readRun(run.id)?.status !== 'streaming') throw new EngineError('turn_closed', '回合已经关闭。');
      const user = currentNode(run.userNodeId);
      const storyline = replay(user.id);
      const index = Number(db.get('SELECT coalesce(max(swipe_index), -1) + 1 AS idx FROM nodes WHERE swipe_group = ?', user.id)?.idx);
      const outputNodeId = id();
      const speaker = output.segments.find((part) => part.type === 'dialogue')?.speaker ?? null;
      addNode(outputNodeId, user.id, 'narrator', storyline.state.clock.seasonIndex, at(), nodeStamp(storyline.state.clock),
        output.raw, output.canon, speaker, { group: user.id, index });
      db.run('UPDATE nodes SET present_npcs_json=?,reply_truncated=? WHERE id=?',
        JSON.stringify(output.status === 'done' ? presentNpcEntityIds(storyline.state) : []), Number(!!output.truncated), outputNodeId);
      if (output.taint) db.run('UPDATE nodes SET taint = ? WHERE id = ?', output.taint, outputNodeId);
      db.run('INSERT INTO response_effects(node_id, status, accepted_text, segments_json) VALUES (?, ?, ?, ?)',
        outputNodeId, output.status === 'aborted' ? 'ineligible' : 'unselected', output.extractionText ?? output.canon, JSON.stringify(output.segments));
      let selected: ReturnType<typeof replay> | undefined;
      if ((run.kind === 'normal' || run.kind === 'after_edit' || (run.kind === 'continue' && output.status === 'done')) && head() === run.fromHead) {
        selected = setHead(outputNodeId, clock.now());
        materializeState(selected.state);
      }
      db.run(`UPDATE turn_runs SET output_node = ?, status = ?, ttft_ms = ?, total_ms = ?, usage_json = ? WHERE id = ?`,
        outputNodeId, output.status, output.ttftMs ?? null, output.totalMs, output.usage ? JSON.stringify(output.usage) : null, run.id);
      if (selected && output.status === 'done') {
        noticeBrief(run.userNodeId, storyline.state.clock.seasonIndex);
        if (user.businessDay !== businessDay()) closeDay(selected.path, selected.state.clock, false);
        completedL1(selected, user);
        if (run.kind === 'normal' || run.kind === 'after_edit') {
          crisisLedger(selected.path, branchPublicState(selected.state)).draw(
            { poolType: 'irregular', randomCheck: true }, JSON.stringify([saveId, user.id, 'turn-random']));
        }
      }
      annotate(run.id, (inspector) => {
        inspector.output = output.notes;
        if (output.usage) {
          inspector.cache.providerCacheRead = output.usage.cacheReadTokens;
          inspector.cache.providerCacheWrite = output.usage.cacheWriteTokens;
          if (output.usage.inputTokens > 0 && inspector.cache.stableHash) inspector.cache.cacheReadRatio = Math.min(1, output.usage.cacheReadTokens / output.usage.inputTokens);
        }
        if (output.notes.spoilerRefs?.length) addUncertainty(inspector, { code: 'spoiler_term_hit',
          detail: '正文命中未解锁条目的明确密辛词。已保留正文并跳过该句的记忆抽取。', refs: output.notes.spoilerRefs.slice(0, 20) });
      });
      return appendEvents(run.id, [
        ...output.segments.map(({ text }, index): StreamPayload => ({ event: 'segment', data: { index, text } })),
        { event: 'done', data: { nodeId: outputNodeId, status: output.status } },
      ]);
    });
  }
  function fail(run: Run, error: Extract<StreamPayload, { event: 'error' }>['data'], totalMs?: number,
    notes?: CompletedProse['notes'], ttftMs?: number) {
    return db.transaction(() => {
      if (readRun(run.id)?.status !== 'streaming') return [];
      db.run("UPDATE turn_runs SET status = 'failed', total_ms = ?, ttft_ms = ? WHERE id = ?", totalMs ?? null, ttftMs ?? null, run.id);
      const user = node(run.userNodeId);
      if (!readVerdict(db, user.id) && !hasNarration(user.id)) {
        cachedPath = undefined;
        if (user.sealed) db.run('UPDATE nodes SET hidden = 1 WHERE id = ?', user.id);
        else db.run("UPDATE nodes SET hidden = 1, taint = 'turn_failed' WHERE id = ?", user.id);
        if (head() === user.id && user.parentId) materializeState(setHead(user.parentId, clock.now(), false).state);
      }
      if (notes) annotate(run.id, (snap) => { snap.output = notes; });
      return appendEvents(run.id, [{ event: 'error', data: error }]);
    });
  }
  function annotate(turnId: string, change: (value: InspectorSnapshot) => void) {
    const value = inspector(turnId);
    if (!value) return;
    change(value);
    db.run('UPDATE turn_runs SET inspector_gz = ? WHERE id = ?', gzipInspector(value), turnId);
  }
  function writeSummary(turnId: string, item: StateWrite) {
    annotate(turnId, (snap) => { snap.stateWrites = [...snap.stateWrites ?? [], item]; });
  }
  function markSpoiler(turnId: string, refs: string[]) {
    if (!refs.length) return;
    annotate(turnId, (inspector) => addUncertainty(inspector, { code: 'spoiler_term_hit',
      detail: '正文命中未解锁条目的明确密辛词。保留正文，抽取时跳过该句。', refs: refs.slice(0, 20) }));
  }
  function finishExtraction(nodeId: string, status: 'applied' | 'rejected', reason?: string, droppedItems: readonly string[] = []) {
    db.run('UPDATE response_effects SET status = ?, due_ms = NULL WHERE node_id = ?', status, nodeId);
    const turn = runForNode(nodeId);
    if (!turn) return;
    annotate(turn.id, (snap) => {
      snap.stateWrites = [...snap.stateWrites ?? [], { source: 'extractor', status: status === 'applied' ? 'accepted' : 'rejected',
        ...(reason ? { reason } : {}) }];
      if (!droppedItems.length) return;
      const notes: Uncertainty[] = [];
      for (let i = 0; i < droppedItems.length; i += 20) notes.push({ code: 'extraction_item_dropped',
        detail: '部分抽取提案缺少可靠正文依据或不符合账本规则，已逐项跳过。', refs: droppedItems.slice(i, i + 20) });
      snap.uncertainties = [...snap.uncertainties ?? [], ...notes].slice(-32);
    });
  }
  function frozenContext(userId: string): AssembledContext | undefined {
    const bytes = db.get('SELECT assembled_gz FROM turn_contexts WHERE user_node = ?', userId)?.assembled_gz;
    return bytes instanceof Uint8Array
      ? AssembledContextSchema.parse(JSON.parse(gunzipSync(bytes, { maxOutputLength: 32 * 1024 * 1024 }).toString('utf8'))) : undefined;
  }
  function saveContext(run: Run, assembled: AssembledContext, frozen?: AssembledContext,
    rebuilt?: { brief: NarratorBrief; context: AssembledContext }) {
    db.transaction(() => {
      const snap = InspectorSnapshotSchema.parse(assembled.inspector);
      db.run('UPDATE turn_runs SET context_hash = ?, inspector_gz = ? WHERE id = ?', assembled.contextHash, gzipInspector(snap), run.id);
      if (rebuilt) db.run('INSERT INTO rebuilt_turn_contexts(turn_id,context_gz,brief_gz) VALUES (?,?,?)',
        run.id,gzipSync(JSON.stringify(rebuilt.context)),gzipSync(JSON.stringify(rebuilt.brief)));
      if (frozen) db.run('INSERT OR IGNORE INTO turn_contexts VALUES (?, ?)', run.userNodeId, gzipSync(JSON.stringify(frozen)));
      db.run(`UPDATE turn_runs SET inspector_gz = NULL WHERE id IN (
        SELECT id FROM turn_runs WHERE inspector_gz IS NOT NULL ORDER BY rowid DESC LIMIT -1 OFFSET 300)`);
      for (const { id, placed } of snap.candidates) if (placed && placed.granularity > 0) {
        db.run('INSERT INTO turn_activations VALUES (?, ?, ?)', run.id, id, placed.granularity);
      }
    });
  }
  function readRun(turnId: string): Run | undefined {
    const row = db.get('SELECT * FROM turn_runs WHERE id = ?', turnId);
    return row ? runMap(row) : undefined;
  }
  function runForNode(nodeId: string): Run | undefined {
    const row = db.get('SELECT * FROM turn_runs WHERE user_node = ? OR output_node = ? ORDER BY rowid DESC LIMIT 1', nodeId, nodeId);
    return row ? runMap(row) : undefined;
  }
  function history(turnId: string, cursor = 0): DurableEvent[] {
    if (!readRun(turnId)) throw noTurn();
    return db.all('SELECT payload_json FROM turn_events WHERE turn_id = ? AND seq > ? ORDER BY seq', turnId, cursor)
      .map(({ payload_json }) => TurnStreamEventSchema.parse(JSON.parse(String(payload_json))) as DurableEvent);
  }
  function inspector(turnId: string): InspectorSnapshot | undefined {
    const blob = db.get('SELECT inspector_gz FROM turn_runs WHERE id = ?', turnId)?.inspector_gz;
    return blob instanceof Uint8Array ? readInspector(blob) : undefined;
  }
  function select(nodeId: string) {
    observe();
    db.transaction(() => {
      const row = currentNode(nodeId);
      const active = node(head());
      const sameTurn = row.parentId !== null && (row.parentId === active.id || row.parentId === active.parentId);
      if (row.role !== 'narrator' || !sameTurn) throw new EngineError('swipe_not_current', '该回复不属于当前回合。');
      const branch = setHead(row.id, clock.now());
      materializeState(branch.state);
      if (row.parentId && runForNode(row.id)?.status === 'done') completedL1(branch, node(row.parentId));
      if (row.parentId) noticeBrief(row.parentId, row.seasonIndex);
    });
    return ok;
  }
  function invalidateSource(nodeId: string, reason: string) {
    invalidateNarrativeMemory(nodeId);
    db.run('DELETE FROM daily_summary_versions WHERE EXISTS (SELECT 1 FROM json_each(source_node_ids_json) WHERE value=?)',nodeId);
    const affected = db.run(`UPDATE daily_summaries SET stale=1,stale_reason=?,revision=revision+1,
      content_revision=content_revision+1,updated_at=? WHERE deleted=0
      AND EXISTS(SELECT 1 FROM json_each(source_node_ids_json) WHERE value=?)`, reason, at(), nodeId);
    if (affected.changes) summaryChanged();
  }
  function editAnswer(nodeId: string, expected: string, canon: string, segments: Segment[]) {
    observe();
    db.transaction(() => {
      const row = currentNode(nodeId);
      if (row.role !== 'narrator' || row.content !== expected) throw moved();
      cachedPath = undefined;
      db.run('UPDATE nodes SET content_canon = ?, edited = 1, reply_truncated=0, content_revision=content_revision+1 WHERE id = ?', canon, nodeId);
      invalidateSource(nodeId, '来源正文已修订，请重新整理。');
      if (activePathIds().has(nodeId)) autoScribe(nodeId);
      db.run('UPDATE response_effects SET segments_json = ? WHERE node_id = ?', JSON.stringify(segments), nodeId);
      closeDay(pathFor(head()), readClock().clock, false);
    });
    return { ...ok, nodeId };
  }
  function hide(nodeId: string, hidden: boolean) {
    observe();
    db.transaction(() => {
      if (node(nodeId).hidden === hidden) return;
      cachedPath = undefined;
      db.run('UPDATE nodes SET hidden = ?, content_revision=content_revision+1 WHERE id = ?', Number(hidden), nodeId);
      invalidateSource(nodeId, '来源可见性已变更，请重新整理。');
      if (!hidden && activePathIds().has(nodeId)) autoScribe(nodeId);
      closeDay(pathFor(head()), readClock().clock, false);
    });
    return ok;
  }
  function switchBranch(nodeId: string) {
    observe();
    return db.transaction(() => {
      const target = replay(nodeId);
      if (target.baseId !== replay().baseId) {
        if (meta.mode !== 'sandbox') throw sealed();
        restore(target.state, nodeId, clock.now());
      } else materializeState(setHead(nodeId, clock.now()).state);
      return { state: state() };
    });
  }
  function checkpoint(name: string, nodeId: string) {
    observe();
    node(nodeId);
    if (db.get('SELECT name FROM checkpoints WHERE name = ?', name)) throw new EngineError('checkpoint_exists', '这个存档点名称已经用了。');
    db.run('INSERT INTO checkpoints VALUES (?, ?, ?)', name, nodeId, at());
    return ok;
  }

  // Additional mediated season and companion operations are below.
  function addBase(base: string, parent: string, next: ReplayState, stamp: string) {
    releaseSceneLocks(new Set());
    addNode(base, parent, 'system_note', next.clock.seasonIndex, stamp, nodeStamp(next.clock));
    const season = next.clock.seasonIndex;
    if (db.get('SELECT season_index FROM season_baselines WHERE season_index = ?', season)) {
      db.run('INSERT INTO sandbox_baselines VALUES (?, ?, ?, ?)', base, season, packState(next), stamp);
    } else {
      db.run('INSERT INTO season_baselines VALUES (?, ?, ?, ?)', season, packState(next), base, stamp);
    }
    materializeState(next);
    setHead(base, Date.parse(stamp));
  }
  function recordClock(kind: 'sandbox_dial' | 'season_advance', from: number, to: number, now: number, jobId?: string) {
    const day = realLocalDay(readClock().anchorMs);
    db.run(`INSERT INTO clock_ledger(kind, from_season_index, to_season_index, real_local_day, real_ts_ms, job_id) VALUES (?, ?, ?, ?, ?, ?)`,
      kind, from, to, day, now, jobId ?? null);
    if (kind === 'season_advance') db.run('UPDATE world_clock SET last_advance_local_day = ? WHERE id = 1', day);
  }
  function restore(target: ReplayState, targetNodeId: string, now: number) {
    const current = readClock().clock;
    recordClock('sandbox_dial', current.seasonIndex, target.clock.seasonIndex, now);
    target.clock = { ...target.clock, updatedAt: iso(now), lastAdvanceLocalDay: current.lastAdvanceLocalDay };
    addBase(id(), targetNodeId, target, iso(now));
  }
  function sealPath(branch: ReturnType<typeof replay>) {
    cachedPath = undefined;
    const season = branch.state.clock.seasonIndex;
    const ids = JSON.stringify(branch.path.filter((n) => n.seasonIndex === season).map(({ id }) => id));
    db.run('UPDATE nodes SET sealed = 1 WHERE sealed = 0 AND id IN (SELECT value FROM json_each(?))', ids);
    db.run(`UPDATE memory_summaries SET sealed = 1 WHERE sealed = 0 AND season_index = ?
      AND from_node IN (SELECT value FROM json_each(?2)) AND to_node IN (SELECT value FROM json_each(?2))`, season, ids);
    db.run(`UPDATE jade_messages SET status = 'expired' WHERE status = 'queued' AND season_index = ?`, season);
    for (const bond of branch.state.bonds) bond.sealed = true;
  }
  function dial(seasons: number) {
    if (meta.mode !== 'sandbox') throw new EngineError('formal_no_dial', '正式档不能拨钟。', 403);
    const { now } = observe();
    return db.transaction(() => {
      const current = replay();
      const from = current.state.clock.seasonIndex;
      const to = from + seasons;
      if (!Number.isSafeInteger(to) || to < 0) throw new EngineError('invalid_season', '目标季节超出范围。', 400);
      if (!seasons) return { clock: readClock().clock };
      if (seasons < 0) {
        const path = JSON.stringify(current.path.map(({ id }) => id));
        const targets = db.all(`SELECT committed_head, snapshot_gz FROM season_baselines WHERE season_index = ?1 AND committed_head IN (SELECT value FROM json_each(?2))
          UNION ALL SELECT committed_head, snapshot_gz FROM sandbox_baselines WHERE season_index = ?1
          AND committed_head IN (SELECT value FROM json_each(?2))`, to, path);
        const byHead = new Map(targets.map((row) => [row.committed_head, row]));
        const nearest = current.path.findLast(({ id }) => byHead.has(id));
        if (nearest) {
          const target = byHead.get(nearest.id)!;
          restore(baselineForReplay(db, target.snapshot_gz), nearest.id, now);
          return { clock: readClock().clock };
        }
        // The annual step skips three quarters. Start an unvisited quarter from
        // its closest earlier ancestor, never from another branch or the future.
        const prior = current.path.findLast((n) => n.seasonIndex < to);
        if (!prior) throw new EngineError('season_baseline_missing', '找不到可恢复的基线。', 404);
        const branch = replay(prior.id);
        branch.state.clock = clockAtSeason(readClock().clock, to, iso(now));
        restore(branch.state, prior.id, now);
      } else {
        const stamp = iso(now);
        if (yearAtSeason(to) > current.state.clock.year) closeDay(current.path, current.state.clock, true);
        recordClock('sandbox_dial', from, to, now);
        sealPath(current);
        current.state.clock = clockAtSeason(readClock().clock, to, stamp);
        addBase(id(), head(), current.state, stamp);
      }
      return { clock: readClock().clock };
    });
  }
  function seasonLock(seen: ReturnType<typeof observe>): SeasonLock | undefined {
    if (meta.mode === 'sandbox') return;
    const flow = { ...YEAR_FLOW, year: readClock().clock.year };
    if (seen.locked) return { ...flow, locked: true, reason: 'clock_rollback', nextUnlockAt: iso(seen.rollbackUnlockMs) };
    // A tolerated correction around the saved boundary cannot reopen the previous real-day quota.
    const day = realLocalDay(seen.anchorMs);
    if (db.get(`SELECT seq FROM clock_ledger WHERE real_local_day = ? AND kind IN ('season_advance','reincarnation_leap')`, day)) {
      return { ...flow, locked: true, reason: 'daily_quota', nextUnlockAt: iso(nextDayBoundary(seen.anchorMs, meta.tz, meta.dayBoundaryHour)) };
    }
    return undefined;
  }
  function readJob(jobId: string): SeasonJob | undefined {
    const row = db.get('SELECT id, from_head, from_season_index, status FROM sim_jobs WHERE id = ?', jobId);
    if (!row || typeof row.from_head !== 'string') return undefined;
    return { id: String(row.id), head: row.from_head, fromSeason: Number(row.from_season_index), status: row.status as SeasonJobStatus };
  }
  function seasonBasis(nodeId: string): SeasonBasis {
    const branch = replay(nodeId);
    const season = branch.state.clock.seasonIndex;
    const path = new Set(branch.path.map(({ id }) => id));
    const current = crises(branch.path, branch.state.clock.year).active;
    const activeTemplates = new Set(current.map((s) => s.templateId));
    const linked = (options.crises?.() ?? []).filter((item) => activeTemplates.has(item.id));
    const activity = db.all('SELECT entity_id AS id, kind, score, tier FROM activity_scores WHERE season_index = ? ORDER BY entity_id', season)
      .map((row) => ActivityScoreSchema.parse(row));
    const previous = Number(db.get("SELECT from_season_index AS prev FROM clock_ledger WHERE kind = 'season_advance' AND to_season_index = ? ORDER BY seq DESC LIMIT 1", season)?.prev ?? season - 1);
    const reports = new Map<string, SeasonResult['report']>();
    for (const row of db.all(`SELECT r.scope, r.report_json, coalesce(
        (SELECT c.close_node_id FROM chronicle c WHERE c.job_id=j.id AND c.close_node_id IS NOT NULL LIMIT 1), j.from_head
      ) AS bound_node FROM scope_reports r JOIN sim_jobs j ON j.id = r.job_id
      WHERE r.source = 'season' AND r.season_index = ? AND j.status = 'committed' ORDER BY r.created_at DESC, r.rowid DESC`, previous)) {
      const scope = String(row.scope);
      if (!path.has(String(row.bound_node)) || reports.has(scope)) continue;
      const parsed = SeasonProposalSchema.shape.report.parse(JSON.parse(String(row.report_json)));
      if (parsed?.scope === scope && parsed.season === previous) reports.set(scope, parsed);
    }
    const locationReports = new Map<string, string>();
    for (const row of db.all(`SELECT r.scope, r.report_json, q.bind_node FROM scope_reports r
      LEFT JOIN proposal_queue q ON q.task_id = r.job_id
      WHERE r.source = 'ambient' AND r.season_index <= ? AND (q.seq IS NULL OR q.status IN ('applied', 'rebased'))
      ORDER BY r.season_index DESC, r.created_at DESC, r.rowid DESC`, season)) {
      if (typeof row.bind_node === 'string' && !path.has(row.bind_node)) continue;
      const scope = String(row.scope);
      const digest = (JSON.parse(String(row.report_json)) as { digest?: unknown }).digest;
      if (typeof digest === 'string' && !locationReports.has(scope)) locationReports.set(scope, digest);
    }
    const excluded = ineligibleMemoryNodes(db);
    return { state: branch.state, deltas: branch.deltas, lore: stateLore(branch.state), activity, reports, locationReports,
      annual: annualEvidence(branch.state, branch.path, branch.deltas, n => isMemoryEligibleNode(n, excluded), id => options.publicName?.(id) ?? id),
      actorMemory(id, loreId) {
        const ids = loreId && loreId !== id ? [id, loreId] : [id];
        return readMemory(db, path, season, { actorIds: ids, ownersOnly: ids, actorRecall:actorRecall([ids]), commitments: branch.state.commitments ?? [] });
      },
      crises: current.map(({ templateId, title, publicText, regions }) => ({ templateId, title, publicText, regions,
        factionIds: linked.find(t => t.id === templateId)?.factionIds ?? [] })),
      crisisActors: new Set(linked.flatMap((item) => item.villainNpcIds)),
      crisisFactions: new Set(linked.flatMap((item) => item.factionIds)),
      news: readNews(db, season, path), arcs: readArcs(db, season) };
  }
  function prepareSeason(saveId: string, loreRevision = meta.worldMasterRevision): SeasonLock | SeasonJob {
    const seen = observe();
    return db.transaction(() => {
      const lock = seasonLock(seen);
      if (lock) return lock;
      const active = head();
      const branch = replay(active);
      const from = branch.state.clock.seasonIndex;
      const key = JSON.stringify([saveId, from, 'season_advance', branch.baseId]);
      const row = db.get('SELECT id,input_fingerprint FROM sim_jobs WHERE idempotency_key = ?', key);
      // Hash source evidence, never activity scores or checkpoints produced by this job.
      const path = JSON.stringify(branch.path.map(n => n.id));
      const fingerprint = inputHash([loreRevision, branch.state, branch.deltas,
        db.all('SELECT id,content_revision,hidden FROM nodes WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id', path),
        crises(branch.path, branch.state.clock.year), readArcs(db, from),
        readMemory(db, branch.path, from, { commitments: branch.state.commitments ?? [] }),
        db.all(`WITH path AS (SELECT value FROM json_each(?))
          SELECT 'episode' AS kind,id,owner,text FROM memory_episodes WHERE node_id IN path OR node_id IS NULL
          UNION ALL SELECT 'summary',id,owner,text FROM memory_summaries WHERE (from_node IN path OR from_node IS NULL)
            AND (to_node IN path OR to_node IS NULL) ORDER BY kind,id`, path),
      ]);
      const stamp = iso(seen.now);
      if (row) {
        const job = readJob(String(row.id))!;
        if (job.head !== active || row.input_fingerprint !== fingerprint) {
          // A correction or changed evidence can invalidate a plan without moving the head.
          db.run('DELETE FROM sim_steps WHERE job_id = ?', job.id);
          db.run("DELETE FROM scope_reports WHERE job_id = ? AND source = 'season'", job.id);
          db.run('DELETE FROM scope_directives WHERE job_id = ?', job.id);
          db.run('DELETE FROM season_clusters WHERE job_id = ?', job.id);
          db.run("UPDATE sim_jobs SET from_head = ?, input_fingerprint = ?, plan_json = NULL, status = 'pending', updated_at = ? WHERE id = ?",
            active, fingerprint, stamp, job.id);
          return { ...job, head: active, status: 'pending' };
        }
        return job;
      }
      const jobId = id();
      db.run(`INSERT INTO sim_jobs(id, kind, from_season_index, real_local_day, idempotency_key, status, created_at, updated_at, from_head, input_fingerprint)
        VALUES (?, 'season_advance', ?, ?, ?, 'pending', ?, ?, ?, ?)`, jobId, from, realLocalDay(seen.anchorMs), key, stamp, stamp, active, fingerprint);
      return { id: jobId, head: active, fromSeason: from, status: 'pending' };
    });
  }
  function jobStatus(jobId: string, status: Exclude<SeasonJobStatus, 'committed' | 'pending'>) {
    db.run("UPDATE sim_jobs SET status = ?, updated_at = ? WHERE id = ? AND status <> 'committed'", status, at(), jobId);
  }
  function readPlan(jobId: string): SeasonGraph | undefined {
    const raw = db.get('SELECT plan_json FROM sim_jobs WHERE id = ?', jobId)?.plan_json;
    return typeof raw === 'string' ? SeasonGraphSchema.parse(JSON.parse(raw)) : undefined;
  }
  function writePlan(jobId: string, plan: SeasonGraph) {
    const job = readJob(jobId);
    if (!job || job.status === 'committed') throw moved();
    db.run('UPDATE sim_jobs SET plan_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(plan), at(), jobId);
    for (const { id, kind, score, tier } of plan.activity ?? []) {
      db.run(`INSERT INTO activity_scores(entity_id, kind, score, tier, season_index) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(entity_id) DO UPDATE SET kind=excluded.kind, score=excluded.score, tier=excluded.tier, season_index=excluded.season_index
        WHERE score <> excluded.score OR tier <> excluded.tier OR season_index <> excluded.season_index`, id, kind, score, tier, job.fromSeason);
    }
  }
  function savePlan(jobId: string, plan: SeasonGraph) { db.transaction(() => writePlan(jobId, plan)); }
  function readStep(jobId: string, step: string, hash?: string): SeasonResult | undefined {
    const row = db.get("SELECT output_json, input_hash FROM sim_steps WHERE job_id = ? AND step = ? AND status = 'done'", jobId, step);
    if (hash !== undefined && row?.input_hash !== hash) return undefined;
    return typeof row?.output_json === 'string' ? SeasonProposalSchema.parse(JSON.parse(row.output_json)) : undefined;
  }
  function beginStep(jobId: string, step: string, inputHash: string) {
    db.run(`INSERT INTO sim_steps(job_id, step, status, input_hash, attempts, updated_at) VALUES (?, ?, 'running', ?, 1, ?)
      ON CONFLICT(job_id, step) DO UPDATE SET status='running', input_hash=excluded.input_hash,
      attempts=sim_steps.attempts+1, updated_at=excluded.updated_at, error=NULL`, jobId, step, inputHash, at());
  }
  function finishStep(jobId: string, step: string, proposal: SeasonResult | null, plan?: SeasonGraph) {
    db.transaction(() => {
      const stamp = at(), job = readJob(jobId);
      if (job?.status !== 'running') throw moved();
      if (plan) writePlan(jobId, plan);
      if (proposal) {
        for (const report of [...proposal.report ? [proposal.report] : [], ...proposal.quietReports ?? []]) {
          if (report.season !== job.fromSeason) throw new Error('Report season mismatch');
          writeReport(report.scope, 'season', report, report.season, jobId, stamp);
        }
        for (const directive of proposal.directives ?? []) {
          if (directive.season !== job.fromSeason) throw new Error('Directive season mismatch');
          db.run('INSERT INTO scope_directives VALUES (?, ?, ?, ?)', jobId, directive.from, directive.to, JSON.stringify(directive));
        }
        for (const cluster of proposal.arbitration?.clusters ?? []) {
          db.run('INSERT INTO season_clusters VALUES (?, ?, ?, ?, ?, ?)', jobId, cluster.id, cluster.scope,
            JSON.stringify(cluster.claims.map(({ id }) => id)), cluster.ruling ? 'deterministic' : 'pending',
            cluster.ruling ? JSON.stringify(cluster.ruling) : null);
        }
        if (proposal.cluster) {
          const { id, resolution, ruling } = proposal.cluster;
          if (!changed(db.run("UPDATE season_clusters SET resolution = ?, ruling_json = ? WHERE job_id = ? AND cluster_id = ? AND resolution = 'pending'",
            resolution, JSON.stringify(ruling), jobId, id))) throw new Error('No pending cluster to resolve');
        }
      }
      db.run('UPDATE sim_steps SET status = ?, output_json = ?, error = ?, updated_at = ? WHERE job_id = ? AND step = ?',
        proposal ? 'done' : 'failed', proposal ? JSON.stringify(proposal) : null, proposal ? null : 'simulation_step_failed', stamp, jobId, step);
    });
  }
  function queue(draft: JadeDraft, season = readClock().clock.seasonIndex, stamp = at(), jadeId = id(), origin = head()) {
    const data = JadeDraftSchema.parse(draft);
    db.run(`INSERT INTO jade_messages(id, sender, thread_id, season_index, kind, content, deliver_after_online_min, status, created_at,origin_node_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?,?)`,
    jadeId, data.sender, data.threadId, season, data.kind, data.content, data.deliverAfterOnlineMin, stamp,origin);
    return { id: jadeId };
  }
  function deliver() {
    const season = readClock().clock.seasonIndex;
    const total = Number(db.get(`SELECT coalesce(sum(coalesce(online_ms, online_minutes * 60000)), 0) AS total FROM online_sessions
      WHERE season_index = ?`, season)?.total);
    return db.transaction(() => {
      const path = new Set(pathFor(head()).filter(n=>!n.hidden).map(n=>n.id));
      const ready = readJade(db,undefined,path).filter((jade) => jade.seasonIndex === season && jade.status === 'queued'
        && (jade.deliverAfterOnlineMin ?? 0) * 60_000 <= total);
      const stamp = at();
      for (const { id } of ready) db.run("UPDATE jade_messages SET status = 'delivered', delivered_at = ?,delivered_node_id=? WHERE id = ?", stamp,head(),id);
      return ready;
    });
  }
  function beginPresence() {
    const { now } = observe();
    return Number(db.run(`INSERT INTO online_sessions(season_index, started_at, online_ms) VALUES (?, ?, 0)`,
      readClock().clock.seasonIndex, iso(now)).lastInsertRowid);
  }
  function updatePresence(session: number, elapsed: number, end: boolean) {
    const { now } = observe();
    db.run(`UPDATE online_sessions SET online_ms = online_ms + ?, online_minutes = (online_ms + ?) / 60000,
      ended_at = ? WHERE id = ? AND ended_at IS NULL`, elapsed, elapsed, end ? iso(now) : null, session);
    return deliver();
  }
  function markJade(jadeId: string) {
    db.run("UPDATE jade_messages SET status = 'read', read_at = ? WHERE id = ? AND status = 'delivered'", at(), jadeId);
    return ok;
  }
  function commitSeason(job: SeasonJob, outputs: readonly SeasonResult[], validateOnly = false): SeasonLock | undefined {
    const rollbackPreview = Symbol('validated static proposal');
    const seen = observe();
    try {
      return db.transaction(() => {
        const checkedJob = readJob(job.id);
        if (checkedJob?.status === 'committed') return;
        const lock = seasonLock(seen);
        if (lock) return lock;
        const branch = replay();
        if (head() !== job.head || branch.state.clock.seasonIndex !== job.fromSeason || checkedJob?.status !== 'awaiting_commit'
          || checkedJob.head !== job.head || checkedJob.fromSeason !== job.fromSeason) throw moved();
        const stamp = iso(seen.now);
        const close = id();
        releaseSceneLocks(new Set(), undefined, true);
        addNode(close, checkedJob.head, 'system_note', checkedJob.fromSeason, stamp, nodeStamp(branch.state.clock));
        const final = outputs.flatMap((step) => step.finalized ? [step.finalized] : []);
        const oldDeltas = outputs.flatMap((step) => step.deltas);
        const planned = readPlan(job.id)?.data;
        const hierarchy = !!planned && typeof planned === 'object' && !Array.isArray(planned) && planned.kind === 'hierarchy';
        if (final.length !== (hierarchy ? 1 : 0) || (hierarchy && oldDeltas.length)) throw new Error('Invalid season settlement');
        const seasonDeltas = hierarchy ? final[0]!.ops : oldDeltas;
        const writeBatch = deltaBatchFor({ ...branch, pathDeltas: branch.deltas, db, nodeId: close, userNodeId: close, at: stamp, catalog, pace,
          provenance: { kind: 'season_sim', jobId: checkedJob.id, claims: hierarchy } });
        // Chunk the reducer input, not the transaction. Any late rejection rolls back every earlier chunk and every lock release.
        for (let i = 0; i < seasonDeltas.length; i += 192) {
          branch.deltas.push(...writeBatch({ source: 'season_sim', ops: seasonDeltas.slice(i, i + 192), nodeId: close }));
        }
        for (const n of final[0]?.news ?? []) db.run(`INSERT INTO news_ledger(id, season_index, origin_scope, origin_region, scope,
          importance, public_text, omen_text, min_realm_rank, lore_ref, job_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        n.id, job.fromSeason, n.originScope, n.originRegion, n.scope, n.importance, n.text, n.omenText ?? null, n.minRealmRank, n.loreId ?? null, job.id, stamp);
        for (const step of outputs) {
          // Bind season memory to the path that the simulation actually committed.
          appendMemory(db, step.memory, 'season_sim', job.head, close, job.fromSeason, stamp, catalog,
            { path: new Set([...branch.path.map(({ id }) => id), close]), entities: memorySceneKeys(branch.state) });
          for (const row of step.chronicle) db.run(`INSERT INTO chronicle(season_index, scope, title, text, job_id, created_at, close_node_id)
            VALUES (?, ?, ?, ?, ?, ?, ?)`, job.fromSeason, row.scope, row.title, row.text, job.id, stamp, close);
          for (const jade of step.jade) {
            const queued = queue(jade, job.fromSeason + SEASONS_PER_YEAR, stamp,id(),close);
            for (const newsId of step.carryNews ?? []) db.run(`INSERT INTO news_receipts(news_id, observer, via, jade_id, season_index)
              VALUES (?, 'player', 'jade', ?, ?) ON CONFLICT(news_id, observer) DO NOTHING`, newsId, queued.id, job.fromSeason + SEASONS_PER_YEAR);
          }
        }
        if (validateOnly) throw rollbackPreview;
        const closingBranch = { ...branch, path: [...branch.path, node(close)] };
        closeDay(closingBranch.path, branch.state.clock, true);
        sealPath(closingBranch);
        recordClock('season_advance', job.fromSeason, job.fromSeason + SEASONS_PER_YEAR, seen.now, job.id);
        branch.state.clock = clockAtSeason(readClock().clock, job.fromSeason + SEASONS_PER_YEAR, stamp);
        addBase(id(), close, branch.state, stamp);
        crisisLedger().advanceYear();
        db.run("UPDATE sim_jobs SET status = 'committed', real_local_day = ?, updated_at = ? WHERE id = ?",
          realLocalDay(seen.anchorMs), stamp, job.id);
        return undefined;
      });
    } catch (error) {
      if (error === rollbackPreview) return;
      // A separate controlled error keeps a failed transaction from consuming the real-day quota.
      if (error instanceof WriteRejected) throw new EngineError('season_state_rejected', error.reason, 422);
      throw error;
    }
  }
  function deleteSandboxLeaf(nodeId: string) {
    if (meta.mode !== 'sandbox') throw new EngineError('formal_no_delete', '正式档只能隐藏楼层。', 403);
    return db.transaction(() => {
      const row = currentNode(nodeId);
      if (!row.parentId || row.role === 'system_note' || db.get('SELECT id FROM nodes WHERE parent_id = ?', nodeId)
        || db.get('SELECT id FROM verdicts WHERE user_node = ?', nodeId)
        || db.get('SELECT id FROM sim_jobs WHERE from_head = ?', nodeId)) {
        throw new EngineError('sandbox_node_retained', '这楼有后续剧情或账本引用，不能移出剧情树。');
      }
      if (head() === nodeId) materializeState(setHead(row.parentId, clock.now()).state);
      db.run('DELETE FROM checkpoints WHERE node_id = ?', nodeId);
      db.run('DELETE FROM heads WHERE node_id = ? AND is_active = 0', nodeId);
      // The retired leaf is no longer navigable. Keep the original floor and every referenced ledger row.
      cachedPath = undefined;
      db.run("UPDATE nodes SET hidden = 1, taint = 'sandbox_retired' WHERE id = ? AND sealed = 0", nodeId);
      return ok;
    });
  }
  function telemetry(turnId: string | null, record: {
    profile: string; channel: string; model: string; status: string; totalMs: number; ttftMs?: number;
    role: AgentRole; scope?: string; taskId?: string;
    usage?: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
  }) {
    db.run(`INSERT INTO llm_calls(turn_id, profile, channel, model, ttft_ms, total_ms, in_tokens, out_tokens, cache_read, cache_write,
      status, created_at, role, scope, task_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    turnId, record.profile, record.channel, record.model,
    record.ttftMs === undefined ? null : Math.max(0, Math.round(record.ttftMs)),
    Math.max(0, Math.round(record.totalMs)), record.usage?.inputTokens ?? null, record.usage?.outputTokens ?? null, record.usage?.cacheReadTokens ?? null,
    record.usage?.cacheWriteTokens ?? null, record.status, at(), record.role, record.scope ?? null, record.taskId ?? null);
    db.run('DELETE FROM llm_calls WHERE id < (SELECT id FROM llm_calls ORDER BY id DESC LIMIT 1 OFFSET 4999)');
  }

  try { recoverTasks(); } catch (error) { db.close(); throw error; }
  return {
    close: () => {
      writerClosed = true;
      embedAbort.abort();
      db.close();
    },
    flushDynamicEmbeddings,
    retryDynamicEmbeddings,
    presetView, patchPreset, castMemory, dailyVersions, restoreDaily, preset: () => narrativePreset(db, saveId),
    listDaily, generateDaily, patchDaily, dailyTarget, management, patchCrisis, crises: () => crises(),
    drawCrisis,
    patchCrisisConfig: (patch: CrisisConfigPatch) => db.transaction(() =>
      configureCrises(db, saveId, CrisisConfigPatchSchema.parse(patch))),
    patchManagement: (patch: ContextPreferencePatch) => db.transaction(() => {
      if (!setPreferences(db, saveId, ContextPreferencePatchSchema.parse(patch))) conflict(undefined, true);
      summaryChanged();
      return management();
    }),
    head, detail, yearStatus, state, snapshot: (nodeId?: string, userNodeId?: string, turnId?: string, opts?: { npcId: string; threadId: string; input?: string | undefined }) => {
      if (nodeId === undefined || nodeId === head()) syncAndScheduleDynamicEmbed();
      return snapshot(nodeId, userNodeId, turnId, opts);
    }, node, observe, readRun, runForNode,
    tree: (query?: TreeQuery) => readTree(db, query),
    ownsNode: (nodeId: string) => Boolean(readNode(db, nodeId)),
    checkpoints: () => readCheckpoints(db), attempts: () => readAttempts(db), clockLedger: () => readClockLedger(db),
    verdict: (userId: string) => readVerdict(db, userId),
    reserveNew, reserveRetry, reserveReplay, freeze, finish, fail, pending, frozenContext, frozenBrief, rebuiltFor, frontTasks, frontEvidence,
    guardLoreIds, parentInspector, saveContext, writeSummary, markSpoiler,
    appendEvent: (turnId: string, item: StreamPayload) => appendEvents(turnId, [item])[0]!, history, inspector,
    select, editAnswer, hide, switchBranch, checkpoint,
    deleteSandboxLeaf, dial, checkSeason: () => seasonLock(observe()), prepareSeason, readJob, jobStatus, readPlan, savePlan, readStep, beginStep, finishStep, commitSeason, seasonBasis,
    telemetry, queue, deliver, beginPresence, updatePresence, markJade,
    merger: SaveMerger, taskStore, mergeBasis, lockScene, actorEvidence, actorLoreId, locationEvidence, activeTargets, backgroundNote,
    memoryFloors, canExtract, memoryFailures, memoryTasks, retryMemory, requestScribe, scribeEvidence, editDynamicLore, updateObsession,
    skipExtraction(selected: SelectedResponse) {
      db.run("UPDATE response_effects SET status='applied', due_ms=NULL WHERE node_id=? AND ticket=? AND status='pending'",
        selected.nodeId, selected.ticket);
    },
    backgroundLore: () => {
      const activeHeadId = head(), seq = lastSeq();
      return { ...readMaterializedLore(db), search: loreSearchAt(activeHeadId, seq), vectors: loreVectorsAt(activeHeadId, seq) };
    },
    publicGameState, setArcVisibility, openFortuneArc, markFortuneArc,
    mode: meta.mode,
    // Delivery receipts are save-wide. Only evidence supplied to characters or a journal is branch-local.
    jade: (threadId?: string) => readJade(db, threadId), chronicle: () => readChronicle(db, undefined, activePathIds()),
    acceptedText,
    characterDraft, assertOpeningAllowed, writeOpening, playerPage, savePlayerPage,
    segments: (nodeId: string) => JSON.parse(String(db.get('SELECT segments_json FROM response_effects WHERE node_id = ?', nodeId)?.segments_json ?? '[]')) as Segment[],
  };
  function characterDraft(): CharacterDraft {
    const raw = db.get("SELECT value FROM save_meta WHERE key = 'character_draft_json' AND json_valid(value)")?.value;
    if (typeof raw === 'string') {
      const parsed = CharacterDraftSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    }
    const life = db.get('SELECT name, origin_region, obsession, legacy_json FROM lives ORDER BY life_no DESC LIMIT 1');
    const currentPlayer = state().player;
    const legacy = typeof life?.legacy_json === 'string' ? JSON.parse(life.legacy_json) as Record<string, unknown> : {};
    return CharacterDraftSchema.parse({
      name: typeof life?.name === 'string' ? life.name : '旅人',
      originRegion: MortalRegionSchema.parse(life?.origin_region ?? 'dongcang'),
      obsession: typeof life?.obsession === 'string' ? life.obsession : currentPlayer.obsession,
      ...(currentPlayer.obsessionPolarity ? { obsessionPolarity: currentPlayer.obsessionPolarity } : {}),
      ...(currentPlayer.villainStance ? { villainStance: currentPlayer.villainStance } : {}),
      persona: currentPlayer.persona, pastLifeRefs: currentPlayer.pastLifeRefs, talents: currentPlayer.talents,
      ...(currentPlayer.rolePosition ? { rolePosition: currentPlayer.rolePosition } : {}),
      ...(currentPlayer.customRoleLabel ? { customRoleLabel: currentPlayer.customRoleLabel } : {}),
      ...(currentPlayer.pathTendency ? { pathTendency: currentPlayer.pathTendency } : {}),
      ...(currentPlayer.locationId ? { startingLocationId: currentPlayer.locationId } : {}),
      ...(typeof legacy.openingHeroineId === 'string' ? { openingHeroineId: legacy.openingHeroineId } : {}),
    });
  }
  function assertOpeningAllowed() {
    const branch = replay();
    if (branch.path.some((item) => item.role === 'user') || branch.state.clock.seasonIndex > 0 || node(head()).sealed) {
      throw new EngineError('opening_already_started', '该存档已开启对话，不能重设开场。', 409);
    }
    return branch;
  }
  function writeOpening(raw: string, canon: string, segments: Segment[]) {
    observe();
    return db.transaction(() => {
      const branch = assertOpeningAllowed();
      const rootNode = branch.path[0]!;
      const currentHead = head();
      if (currentHead !== rootNode.id) {
        cachedPath = undefined;
        db.run('UPDATE nodes SET hidden = 1 WHERE id = ?', currentHead);
      }
      const openingNodeId = id();
      const stamp = at();
      const speaker = segments.find((part) => part.type === 'dialogue')?.speaker ?? null;
      addNode(openingNodeId, rootNode.id, 'narrator', branch.state.clock.seasonIndex, stamp, nodeStamp(branch.state.clock),
        raw, canon, speaker);
      db.run('UPDATE nodes SET present_npcs_json=? WHERE id=?', JSON.stringify(presentNpcEntityIds(branch.state)), openingNodeId);
      db.run("INSERT INTO response_effects(node_id, status, accepted_text, segments_json) VALUES (?, 'ineligible', ?, ?)",
        openingNodeId, canon, JSON.stringify(segments));
      const selected = setHead(openingNodeId, clock.now(), false);
      materializeState(selected.state);
      return { nodeId: openingNodeId };
    });
  }
  function acceptedText(nodeId: string) {
    const current = node(nodeId);
    if (current.edited) return options.safeEdited?.(current.content, current.parentId ? guardLoreIds(current.parentId) : []) ?? current.content;
    const row = db.get('SELECT accepted_text FROM response_effects WHERE node_id = ?', nodeId);
    return typeof row?.accepted_text === 'string' ? row.accepted_text : node(nodeId).content;
  }
}

function initialize(db: Db, init: Initialization, now: number, root: string) {
  const stamp = iso(now);
  const rolePosition = init.character.rolePosition ?? 'wandering_folk';
  const customRoleLabel = rolePosition === 'custom' ? init.character.customRoleLabel : undefined;
  const pathTendency = init.character.pathTendency;
  const cultivationPath = pathTendency === 'zheng' ? 'zheng' : pathTendency === 'mo' ? 'mo' : 'undecided';
  db.run("INSERT INTO save_meta(key, value) VALUES ('save_id', ?), ('name', ?), ('character_draft_json', ?)",
    init.id, init.name, JSON.stringify(init.character));
  db.run(`INSERT INTO world_clock (id, era_name, year, season, season_index, day_in_season, shichen, solar_term, monotonic_anchor_ms, updated_at)
    VALUES (1, '天衍', 1, 0, 0, 1, 0, 0, ?, ?)`, now, stamp);
  db.run(`INSERT INTO lives(life_no, name, origin_region, past_life_refs, obsession, start_season_index, legacy_json)
    VALUES (1, ?, ?, ?, ?, 0, ?)`, init.character.name, init.character.originRegion, JSON.stringify(init.character.pastLifeRefs),
  init.character.obsession, JSON.stringify({
    talents: init.character.talents,
    rolePosition,
    ...(customRoleLabel ? { customRoleLabel } : {}),
    ...(pathTendency ? { pathTendency } : {}),
    ...(init.character.startingLocationId ? { startingLocationId: init.character.startingLocationId } : {}),
    ...(init.character.openingHeroineId ? { openingHeroineId: init.character.openingHeroineId } : {}),
  }));
  db.run(`INSERT INTO nodes(id, role, season_index, content_raw, content_canon, created_at, day_in_season, shichen)
    VALUES (?, 'system_note', 0, '', '', ?, 1, 0)`, root, stamp);
  db.run("INSERT INTO heads VALUES ('active', ?, 1)", root);
  if(init.pack) {
    const changes={expectedRevision:0,expectedHeadNodeId:root,config:NarrativePresetConfigSchema.parse({pack:init.pack})};
    if(!setPreferences(db,init.id,{expectedRevision:0,expectedHeadNodeId:root},{changes,stamp})) throw new Error('Initial preset not saved');
  }
  const initial: ReplayState = {
    clock: { ...YEAR_FLOW, eraName: '天衍', year: 1, season: 0, seasonIndex: 0, dayInSeason: 1, shichen: 0, solarTerm: 0, lastAdvanceLocalDay: null, updatedAt: stamp },
    entities: [{ id: 'player', kind: 'player', loreId: null, name: init.character.name, activeCircle: false,
      state: {
        realm: 'lianqi', realmPhase: 'early', items: [], mood: '澄明', lifespanYears: 80, obsession: init.character.obsession,
        ...(init.character.persona ? { persona: init.character.persona } : {}),
        ...(init.character.talents.length ? { talents: init.character.talents } : {}),
        ...(init.character.pastLifeRefs.length ? { pastLifeRefs: init.character.pastLifeRefs } : {}),
        ...(init.character.obsessionPolarity ? { obsessionPolarity: init.character.obsessionPolarity } : {}),
        ...(init.character.villainStance ? { villainStance: init.character.villainStance } : {}),
        locationId: init.locationId, path: cultivationPath, rolePosition,
        ...(customRoleLabel ? { customRoleLabel } : {}),
        ...(pathTendency ? { pathTendency } : {}),
      },
      updatedSeq: null, updatedAt: stamp }, ...init.npcs],
    relations: [], overlays: [], dynamic: [], bonds: [], flags: {},
    ...(init.presentNpcIds ? { scene: { presentNpcIds: [...init.presentNpcIds], companions: [] } } : {}),
    life: { no: 1, originRegion: init.character.originRegion, end: null },
  };
  db.run('INSERT INTO season_baselines VALUES (0, ?, ?, ?)', packState(initial), root, stamp);
  materialize(db, initial);
  ensurePlayerBook(db,init.character,root);
}

export function deltaWriteRejection(error: unknown): string | undefined {
  return error instanceof WriteRejected ? error.reason : undefined;
}
export function newStoryId(now: number): string { return storyId(now); }
