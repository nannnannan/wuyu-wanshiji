import { gzipSync, gunzipSync } from 'node:zlib';
import { z } from 'zod';
import {
  ArcVisibilitySchema, AssembledContextSchema, CategoryCodeSchema, CharacterDraftSchema, DELTA_POLICY, DeltaOpSchema, EntityStateSchema,
  InspectorSnapshotSchema, isPlaceCategory, LoreIdSchema, mergeKind, MortalRegionSchema, NarratorBriefSchema, RegionSchema, ROLE_SPECS,
  contextUsage, CrisisConfigPatchSchema, CrisisDrawSchema, CrisisPatchSchema, ContextPreferencePatchSchema,
  DailySummaryGenerateSchema, DailySummaryPatchSchema, DailySummaryQuerySchema, yearAtSeason,
  SCOPE_POLICY, SEASONS_PER_YEAR, YEAR_FLOW, YearStatusSchema, SaveDetailSchema, SourceSchema, TurnStreamEventSchema,
} from '@wuyu/shared';
import type {
  ContextPreferencePatch, CrisisConfigPatch, CrisisDraw, CrisisPatch, DailySummary, DailySummaryGenerate, DailySummaryPatch,
  DailySummaryQuery, PublicCrisisTemplate,
} from '@wuyu/shared';
import { activeSignals, readCrises } from '../domain/crises/index.ts';
import { activeSummary, managedEntries, preferences, summarizeDay, summaryLines, visibleSummaries } from '../domain/memory/index.ts';
import { configureCrises, crisisActions, editSummary, refineSummary, saveSummary, setPreferences } from '../domain/state/write/index.ts';
import type { AgentRole, ArcVisibility, AssembledContext, CharacterDraft, DeltaOp, InspectorSnapshot, NarratorBrief, ReadSnapshot, SaveMode, Source, StateSnapshot, TreeQuery, TurnActivation, Uncertainty, WorldClock } from '@wuyu/shared';
import { phrasesForFts } from '../context/activate/index.ts';
import { addUncertainty, gzipInspector, hashText, readInspector } from '../context/inspector/index.ts';
import type { Segment } from '../context/render/index.ts';
import { clockAtSeason, nextDayBoundary, observeClock, worldDay } from '../domain/clock/index.ts';
import { FrozenVerdictSchema, normalizeAttemptKey, readAttempts, readClockLedger, readVerdict } from '../domain/ledger/index.ts';
import type { AttemptOutcome, FrozenVerdict } from '../domain/ledger/index.ts';
import { buildDynamicEmbeddingText } from '../domain/lore/read/index.ts';
import { JadeDraftSchema, MemoryDraftSchema, jadeThread, readChronicle, readJade, readMemory } from '../domain/memory/index.ts';
import type { JadeDraft } from '../domain/memory/index.ts';
import { entity, lastDeltaSeq, packState, presentNpcEntityIds, publicState, readMaterializedLore, readMaterializedState, readWorldClock, replayState, stateBonds, stateLore, unpackState } from '../domain/state/read/index.ts';
import type { Pace, ReplayState, StoredDelta, StoredEntity } from '../domain/state/read/index.ts';
import { appendDeltas, appendMemory, deltaEntityIds, materialize, materializeAcceptedDeltas, storyId, writeSceneProjection, WriteRejected } from '../domain/state/write/index.ts';
import type { CatalogLookup } from '../domain/state/write/index.ts';
import { activeHead, promptPath, readActivations, readCheckpoints, readNode, readTree, readTreePath } from '../domain/tree/index.ts';
import type { StoryNode } from '../domain/tree/index.ts';
import { advanceArc, FortuneArcDraftSchema, publicArcs, readArcs, readNews, realmRank } from '../domain/world/index.ts';
import type { ArcEvent, FortuneArc } from '../domain/world/index.ts';
import { migrateSave, openWritableDb, upgradeSaveV2, upgradeSaveV3, upgradeSaveV4, upgradeSaveV5, upgradeSaveV6, upgradeSaveV7 } from '../infra/db/index.ts';
import type { Db, DbRow } from '../infra/db/index.ts';
import { readDynamicLoreVectors, searchDynamicLore } from '../infra/db/read/index.ts';
import { ActivityScoreSchema, EngineError, ExtractionSchema, SeasonGraphSchema, SeasonProposalSchema } from './contracts/index.ts';
import type {
  CompletedProse, DurableEvent, EngineClock, ReservedRun, Run, RunKind, RunStatus, SeasonBasis, SeasonGraph, SeasonJob, SeasonJobStatus,
  SeasonResult, SelectedResponse, StateWrite, StreamPayload, VerdictDraft,
} from './contracts/index.ts';
import type { FrontEvidence, FrontTaskStore } from './pipeline/index.ts';
import { inputHash, leaseMs, onlineOnly, taskEnabled, taskKey, taskScopeKey } from './tasks/index.ts';
import type { BackgroundRole, MergeDecision, MergeProposal, Task, TaskBasis, TaskEffects, TaskInput, TaskProduct, TaskSettings, TaskStore } from './tasks/index.ts';

const defaultExtractionDelayMs = 800;
const iso = (now: number) => new Date(now).toISOString();
const ok = { ok: true } as const;
const noNode = () => new EngineError('node_not_found', '没有找到这一楼。', 404);
const noTurn = () => new EngineError('turn_not_found', '没有找到这一回合。', 404);
const moved = () => new EngineError('head_changed', '当前剧情位置已变化，请刷新后再试。');
const sealed = () => new EngineError('season_sealed', '这一年已经落定，不能改写这一楼。');
const nodeStamp = ({ dayInSeason, shichen }: WorldClock) => ({ day: dayInSeason, shichen });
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
  crises?: () => readonly PublicCrisisTemplate[];
  publicName?: (id: string) => string | undefined;
  refineDaily?: (s: DailySummary) => Promise<string | undefined>;
  clock: EngineClock; catalog: CatalogLookup; pace: Pace;
  newId?: (ms: number) => string;
  extractionDelayMs?: number | undefined;
  dynamicEmbedder?: DynamicEmbedder | undefined;
}
interface Initialization {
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
  extractor: 'extractor', memory_compactor: 'system' } as const;
const roleToEffect = { npc_life: 'life', 'macro.location': 'ambient', npc_companion: 'companion',
  extractor: 'extraction', memory_compactor: 'memory' } as const;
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
  let meta: ReturnType<typeof upgradeSaveV7>;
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
      'SELECT id, category, title, region, summary_compact, content_core, keys_json, body_json FROM dynamic_lore ORDER BY id',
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
    if (written.some(({ op }) => op.op === 'entity.spawn' || op.op === 'lore.evolve')) {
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
    meta = upgradeSaveV7(db, at());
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
    if (db.get('SELECT 1 FROM dynamic_lore LIMIT 1')) syncAndScheduleDynamicEmbed();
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
    cachedPath = { nodes, positions: new Map(nodes.map(({ id }, i) => [id, i])) };
  }
  function pathActivations(path: readonly StoryNode[]): TurnActivation[] {
    const previous = activationCache;
    const extendsPrefix = previous && path[previous.length - 1]?.id === previous.head;
    if (extendsPrefix && previous.length === path.length) return previous.rows.slice();
    const added = readActivations(db, extendsPrefix ? path.slice(previous.length) : path);
    const cmp = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
    const rows = extendsPrefix ? previous.rows.concat(added).sort((a, b) => cmp(a.loreId, b.loreId)
      || cmp(a.userNodeId, b.userNodeId) || cmp(a.outputNodeId, b.outputNodeId)) : added;
    // A completed run's output and activations are frozen. Retain the prefix and seek just
    // newly accepted replies on the next turn. A sibling path can't reuse the wrong suffix.
    if (!db.isTransaction) activationCache = { head: path.at(-1)!.id, length: path.length, rows };
    return rows.slice();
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
  function observe() {
    return db.transaction(() => {
      const now = clock.now();
      const current = readClock();
      const observed = observeClock(now, current.anchorMs);
      const day = realLocalDay(now);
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
      ?? catalog.locationRegion(loc));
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
    const shown = parent.role === 'narrator' && parent.parentId && runForNode(parent.id)?.status === 'done' ? frozenBrief(parent.parentId) : undefined;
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
    const shown = frozenBrief(userNodeId)?.arcClues ?? [];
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
  function memorySceneKeys(state: ReplayState): string[] {
    const cast = presentNpcEntityIds(state);
    const location = entity(state, 'player')?.state.locationId;
    return [...new Set([...location ? [location] : [], ...cast.flatMap((id) => [id, entity(state, id)?.loreId ?? id])])];
  }
  function snapshot(nodeId = head(), userNodeId?: string, turnId?: string, options?: { npcId: string; threadId: string; input?: string | undefined }) {
    const branch = replay(nodeId);
    const { state: replayed, path } = branch;
    const game = branchPublicState(replayed);
    game.clock.lastAdvanceLocalDay = readClock().clock.lastAdvanceLocalDay;
    const player = entity(replayed, 'player')!;
    const verdict = userNodeId ? readVerdict(db, userNodeId) : undefined;
    const active = nodeId === head();
    const npcMeta = Object.fromEntries(replayed.entities.filter(({ id }) => id !== 'player').map((row) => [
      row.loreId ?? row.id, { entityId: row.id, state: row.state },
    ]));
    const prompt = promptPath(path, userNodeId).map((floor, i) => path[i]?.taint === 'spoiler_risk' && floor.role === 'narrator'
      ? { ...floor, contentCanon: acceptedText(floor.id), summary: null } : floor);
    const recent: string[] = [];
    for (let i = prompt.length - 1; i >= 0 && recent.length < 6; i--) {
      if (prompt[i]!.role !== 'system_note' && prompt[i]!.id !== userNodeId) recent.push(prompt[i]!.contentCanon.slice(0, 320));
    }
    const input = options?.input ?? (userNodeId ? prompt.findLast(({ id }) => id === userNodeId)?.contentCanon : undefined);
    const terms = [...new Set([...phrasesForFts(input?.slice(0, 512) ?? '').slice(0, 10),
      ...recent.flatMap((floor) => phrasesForFts(floor).slice(0, 3))])].slice(0, 16);
    const actorIds = (options ? [options.npcId] : game.scene.npcIds).flatMap((id) => [id, npcMeta[id]?.entityId ?? id]);
    const signals = activeSignals(db, path);
    const prefs = preferences(db, saveId);
    const memory = readMemory(db, cachedPath?.nodes === path ? cachedPath.positions : path, game.clock.seasonIndex,
      { locationId: options ? npcMeta[options.npcId]?.state.locationId ?? null : game.scene.locationId,
      actorIds, terms, ...(active ? {} : { commitments: replayed.commitments ?? [] }) });
    return {
      snap: {
        headNodeId: nodeId, loreRevision: meta.worldMasterRevision, state: game, messages: [], flags: replayed.flags,
        path: prompt, ...(userNodeId ? { currentUserNodeId: userNodeId } : {}),
        turnActivations: pathActivations(path), playerName: player.name,
        activeEventIds: signals.map((item) => item.templateId),
        npcMeta,
        memory: { ...memory, bonds: stateBonds(replayed),
          managed: managedEntries(prefs, summaryLines(db, saveId, path, prefs), signals),
          ...(options ? { thread: jadeThread(db, options.threadId, options.npcId, game.clock.seasonIndex) } : {}) },
        ...(verdict ? { verdict: { intent: verdict.intent, verdict: verdict.ruling.verdict, id: verdict.id, guidance: verdict.ruling.guidance } } : {}),
        ...(turnId ? { turnId } : {}),
      },
      lore: {
        ...stateLore(replayed),
        ...(active ? { search: loreSearchAt(nodeId, lastSeq()), vectors: loreVectorsAt(nodeId, lastSeq()) } : {}),
      }, lifeNo: replayed.life.no,
    };
  }
  function yearStatus() {
    const seen = observe();
    const lock = seasonLock(seen);
    const { year, season, seasonIndex, lastAdvanceLocalDay } = readClock().clock;
    const latest = db.get("SELECT job_id FROM clock_ledger WHERE kind = 'season_advance' ORDER BY seq DESC LIMIT 1");
    return YearStatusSchema.parse({ ...YEAR_FLOW, mode: meta.mode, year, season, seasonIndex, nextYear: year + 1,
      tz: meta.tz, dayBoundaryHour: meta.dayBoundaryHour, realDayKey: realLocalDay(seen.anchorMs), lastAdvanceLocalDay,
      lastAdvanceJobId: latest?.job_id ?? null, locked: !!lock, reason: lock?.reason ?? null, nextUnlockAt: lock?.nextUnlockAt ?? null });
  }
  function crises(path = pathFor(head()), year = readClock().clock.year) {
    return readCrises(db, saveId, path.map((n) => n.id), year);
  }
  function crisisLedger(path = pathFor(head()), game = state()) {
    const stamp = at();
    return crisisActions(db, saveId, path.map((n) => n.id), game, stamp, realLocalDay(Date.parse(stamp)), id, options.crises ?? (() => []));
  }
  function patchCrisis(crisisId: string, patch: CrisisPatch) {
    return db.transaction(() => {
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
  function management() {
    const prefs = preferences(db, saveId);
    const all = listDaily();
    const draft = managedEntries(prefs, all, activeSignals(db, pathFor(head())));
    const sizes = new Map(draft.entries.map((e) => [e.slot + ':' + e.id, [...e.text].length]));
    const ids = (rows: DailySummary[]) => rows.map((s) => s.id);
    return { preferences: prefs, active: ids(all.filter(activeSummary)), archived: ids(all.filter((s) => s.archived)),
      pinned: ids(all.filter((s) => s.pinned)), muted: ids(all.filter((s) => !s.includedInContext)),
      preview: contextUsage(draft, (key) => sizes.get(key)) };
  }
  function patchDaily(summaryId: string, patch: DailySummaryPatch | null) {
    return db.transaction(() => {
      const current = listDaily().find((s) => s.id === summaryId);
      if (!current) throw new EngineError('missing_daily', '当前分支没有这条日录。', 404);
      return editSummary(db, current, patch && DailySummaryPatchSchema.parse(patch), at());
    });
  }
  async function refine(draft: DailySummary) {
    if (!options.refineDaily || writerClosed || draft.editedByUser) return draft;
    try {
      const text = await options.refineDaily(draft);
      if (text && !writerClosed) return db.transaction(() => refineSummary(db, draft, text, at()));
    } catch { /* The public offline draft is already committed. */ }
    return draft;
  }
  function persistDay(path: readonly StoryNode[], current: WorldClock, request: DailySummaryGenerate, automatic: boolean) {
    const realDayKey = request.realDayKey ?? realLocalDay(clock.now());
    const gameYear = request.gameYear ?? (request.realDayKey
      ? yearAtSeason(path.findLast((n) => realLocalDay(Date.parse(n.createdAt)) === realDayKey)?.seasonIndex ?? current.seasonIndex)
      : current.year);
    const branchId = path.at(-1)!.id;
    const old = visibleSummaries(db, saveId, path, { realDayKey, gameYear })[0];
    if (old?.editedByUser && !request.overwriteEdited) return old;
    const label = (key: string) => String(db.get('SELECT name FROM entities WHERE id=?', key)?.name ?? options.publicName?.(key) ?? key);
    const day = summarizeDay(db, path, current, { realDayKey, gameYear }, realLocalDay, acceptedText, label);
    const stamp = at();
    const draft = saveSummary(db, {
      ...day, season: day.season as WorldClock['season'], id: old?.branchId === branchId ? old.id : id(),
      saveId, branchId, pinned: old?.pinned ?? false, archived: old?.archived ?? false,
      includedInContext: old?.includedInContext ?? true, priority: old?.priority ?? 50,
      generationMode: 'deterministic', editedByUser: false, revision: 1, createdAt: stamp, updatedAt: stamp,
    });
    if (automatic && request.mode === 'llm') queueMicrotask(() => {
      if (!writerClosed && db.get('SELECT id FROM daily_summaries WHERE id=? AND revision=?', draft.id, draft.revision)) void refine(draft);
    });
    return draft;
  }
  function generateDaily(input: DailySummaryGenerate) {
    const request = DailySummaryGenerateSchema.parse(input);
    const result = db.transaction(() => persistDay(pathFor(head()), readClock().clock, request, false));
    return (request.mode ?? preferences(db, saveId).summaryMode) === 'llm' ? refine(result) : Promise.resolve(result);
  }
  function closeDay(path: readonly StoryNode[], current: WorldClock, annual: boolean) {
    const today = realLocalDay(clock.now());
    const last = path.findLast((n) => n.role === 'narrator' && !n.hidden && yearAtSeason(n.seasonIndex) === current.year);
    let prior = last && realLocalDay(Date.parse(last.createdAt));
    if (prior !== today && db.get('SELECT 1 FROM crisis_events WHERE game_year=? LIMIT 1', current.year)) {
      const event = db.get(`SELECT real_day_key FROM crisis_events WHERE game_year=?
        AND node_id IN (SELECT value FROM json_each(?)) ORDER BY seq DESC LIMIT 1`,
      current.year, JSON.stringify(path.map((n) => n.id)));
      if (event && (!prior || String(event.real_day_key) > prior)) prior = String(event.real_day_key);
    }
    if (!annual && (!prior || prior === today)) return;
    const prefs = preferences(db, saveId);
    if (!prefs.autoSummaries) return;
    const days = new Set(annual ? [today] : []);
    if (prior && prior !== today) days.add(prior);
    for (const realDayKey of days) {
      const existing = db.all('SELECT branch_id,deleted FROM daily_summaries WHERE real_day_key=? AND game_year=?', realDayKey, current.year);
      const seen = existing.length && path.findLast((node) => existing.some((r) => r.branch_id === node.id));
      if (seen && existing.some((r) => r.branch_id === seen.id && r.deleted)) continue;
      if (seen && realDayKey !== today && last && path.indexOf(seen) >= path.indexOf(last)
        && !db.get('SELECT 1 FROM crisis_events WHERE real_day_key=? AND game_year=?', realDayKey, current.year)) continue;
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
    stamp?: { day: number; shichen: number }, raw = '', canon = raw, speaker: string | null = null, swipe?: { group: string; index: number }) {
    db.run(`INSERT INTO nodes(id, parent_id, role, speaker, season_index, content_raw, content_canon, swipe_group, swipe_index, created_at,
      day_in_season, shichen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, nodeId, parentId, role, speaker, season, raw, canon,
    swipe?.group ?? null, swipe?.index ?? null, createdAt, stamp?.day ?? null, stamp?.shichen ?? null);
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
      if (!editOf) closeDay(storyline.path, storyline.state.clock, false);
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
    return bytes instanceof Uint8Array ? NarratorBriefSchema.parse(JSON.parse(gunzipSync(bytes).toString('utf8'))) : undefined;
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
    const row = db.get("SELECT * FROM agent_tasks WHERE id = ? AND kind = 'background'", taskId);
    if (!row) return undefined;
    return { id: String(row.id), role: row.role as BackgroundRole, scope: String(row.scope), baseHead: String(row.base_head),
      input: JSON.parse(String(row.input_json)), attempt: Number(row.attempts), status: row.status as Task['status'],
      output: row.output_json === null ? null : JSON.parse(String(row.output_json)), error: row.error === null ? null : String(row.error) };
  }
  function backgroundNote(taskId: string, note: Uncertainty) {
    db.run(`UPDATE agent_tasks SET notes_json = json_insert(coalesce(notes_json, '[]'), '$[#]', json(?))
      WHERE id = ? AND kind = 'background'`, JSON.stringify(note), taskId);
  }
  function enqueueTask(input: TaskInput): Task {
    const { role, scope } = input;
    const base = input.baseHead ?? head();
    const hash = input.inputHash ?? inputHash(input.input);
    const key = taskKey(role, scope, hash);
    const existing = db.get('SELECT id FROM agent_tasks WHERE idempotency_key = ?', key);
    if (existing) return readTask(String(existing.id))!;
    const taskId = id();
    const stamp = at();
    db.run(`INSERT INTO agent_tasks(id, role, scope, kind, scope_key, idempotency_key, input_hash, base_head, base_seq,
      priority, status, input_json, created_at, updated_at) VALUES (?, ?, ?, 'background', ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    taskId, role, scope, scope, key, hash, base, lastSeq(), ROLE_SPECS[role].priority, JSON.stringify(input.input), stamp, stamp);
    return readTask(taskId)!;
  }
  const keepRawTurns = 4;
  const autoCompactionThreshold = 8;
  function scheduleL1(branch: ReturnType<typeof replay>, shifted: boolean) {
    const { path } = branch;
    const active = path.at(-1);
    if (!active || active.role !== 'narrator') return;
    const positions = new Map(path.map(({ id }, i) => [id, i]));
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
    const pathJson = JSON.stringify([...positions.keys()]);
    let covered = -1;
    for (const { from_node, to_node } of db.all(`SELECT from_node, to_node FROM memory_summaries
      WHERE owner = 'world' AND level = 1 AND to_node IN (SELECT value FROM json_each(?))`, pathJson)) {
      const end = positions.get(String(to_node))!;
      if (end <= covered || !positions.has(String(from_node))) continue;
      // Extractor scene beats summarize a single reply, not a covered L1 range. For a
      // one-turn range, use the already committed compactor task as proof of its provenance.
      if (path[end]!.parentId === from_node && !db.get(`SELECT 1 FROM agent_tasks t JOIN proposal_queue q ON q.task_id = t.id
        WHERE t.role = 'memory_compactor' AND q.status IN ('applied', 'rebased')
        AND json_extract(t.input_json, '$.from') = ? AND json_extract(t.input_json, '$.to') = ? LIMIT 1`, from_node!, to_node!)) continue;
      covered = end;
    }
    const turns: { from: string; to: string }[] = [];
    for (let i = covered + 1; i + 1 < path.length; i++) {
      const user = path[i]!, reply = path[i + 1]!;
      if (user.role === 'user' && reply.role === 'narrator' && !user.hidden && !reply.hidden) {
        turns.push({ from: user.id, to: reply.id });
        i++;
      }
    }
    if (!shifted && !queued && turns.length < autoCompactionThreshold) return;
    const aborted = new Set(db.all(`SELECT node_id FROM response_effects WHERE status = 'ineligible'
      AND node_id IN (SELECT value FROM json_each(?))`, JSON.stringify(turns.map(({ to }) => to))).map(({ node_id }) => node_id));
    const completed = turns.filter(({ to }) => !aborted.has(to));
    if (!shifted && !queued && completed.length < autoCompactionThreshold) return;
    const eligible = Math.min(autoCompactionThreshold, completed.length - keepRawTurns);
    const sceneEndIdx = queued ? completed.findIndex(({ to }) => to === queued.base_head) : -1;
    const needed = sceneEndIdx >= 0 ? Math.min(autoCompactionThreshold, sceneEndIdx + 1) : 1;
    if (eligible < needed) {
      // Wait until the marked scene has left the raw window, not just its first reply.
      if (shifted) waitForScene();
      return;
    }
    const range = { from: completed[0]!.from, to: completed[(queued ? needed : eligible) - 1]!.to, automatic: true };
    const scope = 'memory_segment:' + range.from + ':' + range.to;
    if (queued) {
      const hash = inputHash(range), key = taskKey('memory_compactor', scope, hash);
      if (db.get('SELECT id FROM agent_tasks WHERE idempotency_key = ?', key)) {
        db.run("UPDATE agent_tasks SET status = 'superseded', updated_at = ? WHERE id = ? AND status = 'pending'", at(), queued.id!);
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
      WHERE t.kind = 'background' AND (t.status IN ('pending', 'running') OR q.seq IS NOT NULL)`);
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
  function claimTask(config: TaskSettings, online: boolean, eligible: ReadonlySet<string>, inFlight: ReadonlySet<string> = new Set()): Task | undefined {
    const limit = config.npcLife.globalPerHour;
    const now = clock.now();
    const canRunLife = limit === null || recentLifeCount(now) < limit;
    const rows = db.all(`SELECT id, role, scope_key FROM agent_tasks WHERE kind = 'background' AND status = 'pending' AND ${runnableMemory}
      ORDER BY priority ASC, created_at ASC, rowid ASC`);
    for (const row of rows) {
      const role = row.role as BackgroundRole;
      if (inFlight.has(String(row.id)) || !taskEnabled(role, config) || (onlineOnly(role) && (!online || !eligible.has(taskScopeKey(role, String(row.scope_key)))))
        || (role === 'npc_life' && !canRunLife)) continue;
      if (changed(db.run(`UPDATE agent_tasks SET status = 'running', attempts = attempts + 1, lease_until_ms = ?, error = NULL,
        base_seq = ?, updated_at = ? WHERE id = ? AND status = 'pending'`, now + leaseMs, lastSeq(), iso(now), row.id!))) {
        return readTask(String(row.id));
      }
    }
    return undefined;
  }
  const leaseOwner = "kind = 'background' AND id = ? AND status = 'running' AND attempts = ?";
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
    fail(task, error) { if (ownsLease(task)) finishTask(task, 'failed', null, error); },
    queuedDecision(taskId) {
      const row = db.get("SELECT seq, status, reason, task_id FROM proposal_queue WHERE task_id = ? AND status NOT IN ('queued', 'deferred')", taskId);
      return row ? mergeDecision(row) : undefined;
    },
    hasWork(isOnline) {
      return !!db.get(`SELECT id FROM agent_tasks WHERE kind = 'background' AND (status = 'running'
        OR (status = 'pending' AND ${runnableMemory} AND (? OR role NOT IN ('npc_life', 'macro.location')))) LIMIT 1`, Number(isOnline));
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
    rejectUnless(!taskEffect || source !== 'system' || !parsed.data.length, 'task_effect_forbidden');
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
    const onDrop = droppedItems && ((item: string, reason: string) => { droppedItems.push(item + ':' + reason); });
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
      : source === 'system' ? { kind: 'system' as const } : { kind: source, scopeId };
    const bindNode = selected?.nodeId ?? active;
    const previousLocation = entity(branchState, 'player')?.state.locationId;
    const beforeScene = isExtraction ? memorySceneKeys(branchState) : [];
    const batch = deltaBatchFor({ ...branch, pathDeltas: branch.deltas, db, nodeId: bindNode, userNodeId: selected?.userNodeId ?? active,
      at: stamp, catalog, pace, provenance, onDrop });
    const written = usable.length ? batch({ source, ops: usable, nodeId: bindNode, ...(verdict ? { verdictId: verdict.id } : {}) }) : [];
    switch (taskEffect?.kind) {
      case 'extraction': {
        // Scene beats belong to memory only. Narrator floors stay verbatim for cached history.
        appendMemory(db, extraction!.memory, 'extractor', selected!.userNodeId, bindNode, season, stamp, catalog,
          { path: new Set(branch.path.map(({ id }) => id)), entities: [...beforeScene, ...memorySceneKeys(branchState)] }, onDrop);
        finishExtraction(bindNode, 'applied', undefined, droppedItems);
        break;
      }
      case 'memory': {
        const path = branch.path.map(({ id }) => id);
        rejectUnless(path.includes(taskEffect.from) && path.includes(taskEffect.to)
          && path.indexOf(taskEffect.from) <= path.indexOf(taskEffect.to), 'base_superseded');
        const from = path.indexOf(taskEffect.from), to = path.indexOf(taskEffect.to);
        const first = branch.path[from]!, last = branch.path[to]!;
        const range = branch.path.slice(from, to + 1);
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
        AND (q.source <> 'extractor' OR NOT EXISTS (SELECT 1 FROM turn_runs WHERE status = 'streaming'))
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
    const raw = db.get(`SELECT output_json FROM agent_tasks WHERE base_head = ? AND kind = 'front' AND role = 'probe.undercurrent'
      ORDER BY rowid DESC LIMIT 1`, userId)?.output_json;
    if (typeof raw !== 'string') return [];
    return z.array(LoreIdSchema).parse(JSON.parse(raw).lockedLoreIds ?? []);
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
        { locationId: registered.state.locationId, actorIds: [id, registered.loreId ?? id] }), bonds: stateBonds(branch.state),
      plan: latestReport('actor:' + id, season, path)?.intent,
      report: delivery.location ? latestReport(delivery.location, season, path)?.digest : undefined,
      locked: !!db.get('SELECT entity_id FROM scene_locks WHERE entity_id = ?', id),
      thread: threadId ? jadeThread(db, threadId, id, season) : [],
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
    db.run("UPDATE jade_messages SET status = 'delivered', delivered_at = ? WHERE id = ?", stamp, jadeId);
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
    const delivery = readNews(db, season, path);
    const localObservers = here && locationId ? [here, locationId] : [];
    const news = delivery.at({ region, realmRank: realmRank(snap.state.player.realm), ids: ['player', ...localObservers] });
    const localNews = here ? delivery.at({ region, realmRank: 0, ids: localObservers }) : [];
    const residents = new Set(actors.flatMap((actor) => [actor, snap.npcMeta?.[actor]?.entityId ?? actor]));
    const delivered = readJade(db).filter(({ status, seasonIndex }) => seasonIndex <= season && (status === 'delivered' || status === 'read'));
    const threads = new Set(delivered.filter(({ sender }) => residents.has(sender)).map(({ threadId }) => threadId));
    const jade = delivered.filter(({ sender, threadId }) => residents.has(sender) || (sender === 'player' && threads.has(threadId)))
      .map(({ id, sender, content }) => ({ ref: 'jade:' + id, sender, text: content }));
    const local = here ? latestReport(here, season, path) : undefined;
    const offstage = here ? recentOffstage(here, season, path) : [];
    const actorPlans = new Map(actors.flatMap((actor) => {
      const plan = latestReport('actor:' + (snap.npcMeta?.[actor]?.entityId ?? actor), season, path);
      return plan?.intent ? [[actor, plan.intent] as const] : [];
    }));
    return { news, localNews, jade, actorPlans, sceneEntered,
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
    return db.transaction(() => {
      if (readRun(run.id)?.status !== 'streaming') throw new EngineError('turn_closed', '回合已经关闭。');
      const user = currentNode(run.userNodeId);
      const storyline = replay(user.id);
      const index = Number(db.get('SELECT coalesce(max(swipe_index), -1) + 1 AS idx FROM nodes WHERE swipe_group = ?', user.id)?.idx);
      const outputNodeId = id();
      const speaker = output.segments.find((part) => part.type === 'dialogue')?.speaker ?? null;
      addNode(outputNodeId, user.id, 'narrator', storyline.state.clock.seasonIndex, at(), nodeStamp(storyline.state.clock),
        output.raw, output.canon, speaker, { group: user.id, index });
      if (output.taint) db.run('UPDATE nodes SET taint = ? WHERE id = ?', output.taint, outputNodeId);
      db.run('INSERT INTO response_effects(node_id, status, accepted_text, segments_json) VALUES (?, ?, ?, ?)',
        outputNodeId, output.status === 'aborted' ? 'ineligible' : 'unselected', output.extractionText ?? output.canon, JSON.stringify(output.segments));
      let selected: ReturnType<typeof replay> | undefined;
      if ((run.kind === 'normal' || run.kind === 'after_edit' || (run.kind === 'continue' && output.status === 'done')) && head() === run.fromHead) {
        selected = setHead(outputNodeId, clock.now());
        materializeState(selected.state);
        if (output.status === 'done') noticeBrief(run.userNodeId, storyline.state.clock.seasonIndex);
      }
      db.run(`UPDATE turn_runs SET output_node = ?, status = ?, ttft_ms = ?, total_ms = ?, usage_json = ? WHERE id = ?`,
        outputNodeId, output.status, output.ttftMs ?? null, output.totalMs, output.usage ? JSON.stringify(output.usage) : null, run.id);
      if (selected && output.status === 'done') {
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
  function saveContext(run: Run, assembled: AssembledContext, frozen?: AssembledContext) {
    db.transaction(() => {
      const snap = InspectorSnapshotSchema.parse(assembled.inspector);
      db.run('UPDATE turn_runs SET context_hash = ?, inspector_gz = ? WHERE id = ?', assembled.contextHash, gzipInspector(snap), run.id);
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
  function editAnswer(nodeId: string, expected: string, canon: string, segments: Segment[]) {
    observe();
    db.transaction(() => {
      const row = currentNode(nodeId);
      if (row.role !== 'narrator' || row.content !== expected) throw moved();
      cachedPath = undefined;
      db.run('UPDATE nodes SET content_canon = ?, edited = 1 WHERE id = ?', canon, nodeId);
      db.run('UPDATE response_effects SET segments_json = ? WHERE node_id = ?', JSON.stringify(segments), nodeId);
    });
    return { ...ok, nodeId };
  }
  function hide(nodeId: string, hidden: boolean) {
    observe();
    node(nodeId);
    cachedPath = undefined;
    db.run('UPDATE nodes SET hidden = ? WHERE id = ?', Number(hidden), nodeId);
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
    const day = realLocalDay(kind === 'season_advance' ? readClock().anchorMs : now);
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
          restore(unpackState(target.snapshot_gz), nearest.id, now);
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
    const activeTemplates = new Set(activeSignals(db, branch.path).map((s) => s.templateId));
    const linked = (options.crises?.() ?? []).filter((item) => activeTemplates.has(item.id));
    const activity = db.all('SELECT entity_id AS id, kind, score, tier FROM activity_scores WHERE season_index = ? ORDER BY entity_id', season)
      .map((row) => ActivityScoreSchema.parse(row));
    const previous = Number(db.get("SELECT from_season_index AS prev FROM clock_ledger WHERE kind = 'season_advance' AND to_season_index = ? ORDER BY seq DESC LIMIT 1", season)?.prev ?? season - 1);
    const reports = new Map<string, SeasonResult['report']>();
    for (const row of db.all(`SELECT r.scope, r.report_json, j.from_head FROM scope_reports r JOIN sim_jobs j ON j.id = r.job_id
      WHERE r.source = 'season' AND r.season_index = ? AND j.status = 'committed' ORDER BY r.created_at DESC, r.rowid DESC`, previous)) {
      const scope = String(row.scope);
      if (!path.has(String(row.from_head)) || reports.has(scope)) continue;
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
    return { state: branch.state, deltas: branch.deltas, lore: stateLore(branch.state), activity, reports, locationReports,
      crisisActors: new Set(linked.flatMap((item) => item.villainNpcIds)),
      crisisFactions: new Set(linked.flatMap((item) => item.factionIds)),
      news: readNews(db, season, path), arcs: readArcs(db, season) };
  }
  function prepareSeason(saveId: string): SeasonLock | SeasonJob {
    const seen = observe();
    return db.transaction(() => {
      const lock = seasonLock(seen);
      if (lock) return lock;
      const active = head();
      const branch = replay(active);
      const from = branch.state.clock.seasonIndex;
      const key = JSON.stringify([saveId, from, 'season_advance', branch.baseId]);
      const row = db.get('SELECT id FROM sim_jobs WHERE idempotency_key = ?', key);
      const stamp = iso(seen.now);
      if (row) {
        const job = readJob(String(row.id))!;
        if (job.head !== active) {
          // Outputs for a different source branch can never be resumed on this one.
          db.run('DELETE FROM sim_steps WHERE job_id = ?', job.id);
          db.run("DELETE FROM scope_reports WHERE job_id = ? AND source = 'season'", job.id);
          db.run('DELETE FROM scope_directives WHERE job_id = ?', job.id);
          db.run('DELETE FROM season_clusters WHERE job_id = ?', job.id);
          db.run("UPDATE sim_jobs SET from_head = ?, plan_json = NULL, status = 'pending', updated_at = ? WHERE id = ?", active, stamp, job.id);
          return { ...job, head: active, status: 'pending' };
        }
        return job;
      }
      const jobId = id();
      db.run(`INSERT INTO sim_jobs(id, kind, from_season_index, real_local_day, idempotency_key, status, created_at, updated_at, from_head)
        VALUES (?, 'season_advance', ?, ?, ?, 'pending', ?, ?, ?)`, jobId, from, realLocalDay(seen.anchorMs), key, stamp, stamp, active);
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
  function queue(draft: JadeDraft, season = readClock().clock.seasonIndex, stamp = at(), jadeId = id()) {
    const data = JadeDraftSchema.parse(draft);
    db.run(`INSERT INTO jade_messages(id, sender, thread_id, season_index, kind, content, deliver_after_online_min, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
    jadeId, data.sender, data.threadId, season, data.kind, data.content, data.deliverAfterOnlineMin, stamp);
    return { id: jadeId };
  }
  function deliver() {
    const season = readClock().clock.seasonIndex;
    const total = Number(db.get(`SELECT coalesce(sum(coalesce(online_ms, online_minutes * 60000)), 0) AS total FROM online_sessions
      WHERE season_index = ?`, season)?.total);
    return db.transaction(() => {
      const ready = readJade(db).filter((jade) => jade.seasonIndex === season && jade.status === 'queued'
        && (jade.deliverAfterOnlineMin ?? 0) * 60_000 <= total);
      const stamp = at();
      for (const { id } of ready) db.run("UPDATE jade_messages SET status = 'delivered', delivered_at = ? WHERE id = ?", stamp, id);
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
  function commitSeason(job: SeasonJob, outputs: readonly SeasonResult[]): SeasonLock | undefined {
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
          for (const row of step.chronicle) db.run(`INSERT INTO chronicle(season_index, scope, title, text, job_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`, job.fromSeason, row.scope, row.title, row.text, job.id, stamp);
          for (const jade of step.jade) {
            const queued = queue(jade, job.fromSeason + SEASONS_PER_YEAR, stamp);
            for (const newsId of step.carryNews ?? []) db.run(`INSERT INTO news_receipts(news_id, observer, via, jade_id, season_index)
              VALUES (?, 'player', 'jade', ?, ?) ON CONFLICT(news_id, observer) DO NOTHING`, newsId, queued.id, job.fromSeason + SEASONS_PER_YEAR);
          }
        }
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
    listDaily, generateDaily, patchDaily, management, patchCrisis, crises: () => crises(),
    drawCrisis: (draw: CrisisDraw) => db.transaction(() => crisisLedger().draw(CrisisDrawSchema.parse(draw))),
    patchCrisisConfig: (patch: CrisisConfigPatch) => db.transaction(() =>
      configureCrises(db, saveId, CrisisConfigPatchSchema.parse(patch))),
    patchManagement: (patch: ContextPreferencePatch) => db.transaction(() => {
      setPreferences(db, saveId, ContextPreferencePatchSchema.parse(patch));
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
    reserveNew, reserveRetry, reserveReplay, freeze, finish, fail, pending, frozenContext, frozenBrief, frontTasks, frontEvidence,
    guardLoreIds, parentInspector, saveContext, writeSummary, markSpoiler,
    appendEvent: (turnId: string, item: StreamPayload) => appendEvents(turnId, [item])[0]!, history, inspector,
    select, editAnswer, hide, switchBranch, checkpoint,
    deleteSandboxLeaf, dial, prepareSeason, readJob, jobStatus, readPlan, savePlan, readStep, beginStep, finishStep, commitSeason, seasonBasis,
    telemetry, queue, deliver, beginPresence, updatePresence, markJade,
    merger: SaveMerger, taskStore, mergeBasis, lockScene, actorEvidence, actorLoreId, locationEvidence, activeTargets, backgroundNote,
    backgroundLore: () => {
      const activeHeadId = head(), seq = lastSeq();
      return { ...readMaterializedLore(db), search: loreSearchAt(activeHeadId, seq), vectors: loreVectorsAt(activeHeadId, seq) };
    },
    publicGameState, setArcVisibility, openFortuneArc, markFortuneArc,
    mode: meta.mode,
    jade: (threadId?: string) => readJade(db, threadId), chronicle: () => readChronicle(db, undefined, activePathIds()),
    acceptedText,
    characterDraft, assertOpeningAllowed, writeOpening,
    segments: (nodeId: string) => JSON.parse(String(db.get('SELECT segments_json FROM response_effects WHERE node_id = ?', nodeId)?.segments_json ?? '[]')) as Segment[],
  };
  function characterDraft(): CharacterDraft {
    const raw = db.get("SELECT value FROM save_meta WHERE key = 'character_draft_json'")?.value;
    if (typeof raw === 'string') {
      const parsed = CharacterDraftSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    }
    const life = db.get('SELECT name, origin_region, past_life_refs, obsession, legacy_json FROM lives ORDER BY life_no DESC LIMIT 1');
    const currentPlayer = state().player;
    const legacy = typeof life?.legacy_json === 'string' ? JSON.parse(life.legacy_json) as Record<string, unknown> : {};
    const pastLifeRefs = typeof life?.past_life_refs === 'string' ? JSON.parse(life.past_life_refs) as unknown : [];
    return CharacterDraftSchema.parse({
      name: typeof life?.name === 'string' ? life.name : '旅人',
      originRegion: MortalRegionSchema.parse(life?.origin_region ?? 'dongcang'),
      obsession: typeof life?.obsession === 'string' ? life.obsession : currentPlayer.obsession,
      ...(currentPlayer.obsessionPolarity ? { obsessionPolarity: currentPlayer.obsessionPolarity } : {}),
      ...(currentPlayer.villainStance ? { villainStance: currentPlayer.villainStance } : {}),
      pastLifeRefs: Array.isArray(pastLifeRefs) ? pastLifeRefs.filter((item): item is string => typeof item === 'string') : [],
      talents: Array.isArray(legacy.talents) ? legacy.talents.filter((item): item is string => typeof item === 'string') : [],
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
      db.run("INSERT INTO response_effects(node_id, status, accepted_text, segments_json) VALUES (?, 'ineligible', ?, ?)",
        openingNodeId, canon, JSON.stringify(segments));
      const selected = setHead(openingNodeId, clock.now(), false);
      materializeState(selected.state);
      return { nodeId: openingNodeId };
    });
  }
  function acceptedText(nodeId: string) {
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
  const initial: ReplayState = {
    clock: { ...YEAR_FLOW, eraName: '天衍', year: 1, season: 0, seasonIndex: 0, dayInSeason: 1, shichen: 0, solarTerm: 0, lastAdvanceLocalDay: null, updatedAt: stamp },
    entities: [{ id: 'player', kind: 'player', loreId: null, name: init.character.name, activeCircle: false,
      state: {
        realm: 'lianqi', realmPhase: 'early', items: [], mood: '澄明', lifespanYears: 80, obsession: init.character.obsession,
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
}

export function deltaWriteRejection(error: unknown): string | undefined {
  return error instanceof WriteRejected ? error.reason : undefined;
}
export function newStoryId(now: number): string { return storyId(now); }
