import { gzipSync, gunzipSync } from 'node:zlib';
import { z } from 'zod';
import {
  AssembledContextSchema, DeltaOpSchema, InspectorSnapshotSchema, LoreIdSchema, NarratorBriefSchema, ROLE_SPECS,
  SaveDetailSchema, SourceSchema, TurnStreamEventSchema,
} from '@wuyu/shared';
import type { AgentRole, AssembledContext, CharacterDraft, DeltaOp, InspectorSnapshot, NarratorBrief, ReadSnapshot, SaveMode, StateSnapshot, TreeQuery, WorldClock } from '@wuyu/shared';
import { addUncertainty, gzipInspector, hashText, readInspector } from '../context/inspector/index.ts';
import type { Segment } from '../context/render/index.ts';
import { clockAtSeason, nextDayBoundary, observeClock, worldDay } from '../domain/clock/index.ts';
import { cooldownUntil, FrozenVerdictSchema, normalizeAttemptKey, readAttempts, readClockLedger, readVerdict } from '../domain/ledger/index.ts';
import type { AttemptGate, AttemptOutcome, FrozenVerdict } from '../domain/ledger/index.ts';
import { JadeDraftSchema, jadeThread, readChronicle, readJade, readMemory } from '../domain/memory/index.ts';
import type { JadeDraft } from '../domain/memory/index.ts';
import { entity, packState, publicState, readMaterializedState, readWorldClock, replayState, stateBonds, stateLore, unpackState } from '../domain/state/read/index.ts';
import type { Pace, ReplayState, StoredEntity } from '../domain/state/read/index.ts';
import { appendDeltas, appendMemory, materialize, storyId, WriteRejected } from '../domain/state/write/index.ts';
import type { CatalogLookup } from '../domain/state/write/index.ts';
import { activeHead, promptPath, readActivations, readCheckpoints, readNode, readTree } from '../domain/tree/index.ts';
import type { StoryNode } from '../domain/tree/index.ts';
import { migrateSave, openWritableDb, upgradeSaveV2, upgradeSaveV3, upgradeSaveV4 } from '../infra/db/index.ts';
import type { Db, DbRow } from '../infra/db/index.ts';
import { EngineError, ExtractionSchema, SeasonProposalSchema } from './contracts/index.ts';
import type {
  CompletedProse, DurableEvent, EngineClock, ReservedRun, Run, RunKind, RunStatus, SeasonJob, SeasonJobStatus,
  SeasonResult, SelectedResponse, StateWrite, StreamPayload, VerdictDraft,
} from './contracts/index.ts';
import type { FrontEvidence, FrontTaskStore } from './pipeline/index.ts';

const delay = 60_000;
const iso = (now: number) => new Date(now).toISOString();
const ok = { ok: true } as const;
const noNode = () => new EngineError('node_not_found', '没有找到这一楼。', 404);
const noTurn = () => new EngineError('turn_not_found', '没有找到这一回合。', 404);
const moved = () => new EngineError('head_changed', '当前剧情位置已变化，请刷新后再试。');
const sealed = () => new EngineError('season_sealed', '这一季已经落定，不能改写这一楼。');
const nodeStamp = ({ dayInSeason, shichen }: WorldClock) => ({ day: dayInSeason, shichen });
const runMap = (row: DbRow): Run => ({
  id: String(row.id), userNodeId: String(row.user_node), outputNodeId: row.output_node === null ? null : String(row.output_node),
  kind: row.gen_type as RunKind, seed: Number(row.seed), status: row.status as RunStatus,
});

interface WriterOptions {
  clock: EngineClock; catalog: CatalogLookup; pace: Pace;
  newId?: (ms: number) => string;
}
interface Initialization {
  id: string; name: string; mode: SaveMode; tz: string; worldRevision: number;
  character: CharacterDraft; locationId: string | null; npcs: StoredEntity[];
}
type SeasonLock = { locked: true; reason: string; nextUnlockAt: string };

const DeltaBatchSchema = z.strictObject({
  source: SourceSchema,
  ops: z.array(DeltaOpSchema),
  nodeId: z.string().min(1),
  verdictId: FrozenVerdictSchema.shape.id.optional(),
});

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
  const newId = options.newId ?? storyId;
  const id = () => newId(clock.now());
  const at = () => iso(clock.now());
  const db = openWritableDb(file);
  let meta: ReturnType<typeof upgradeSaveV4>;
  try {
    if (init) migrateSave(db, { mode: init.mode, tz: init.tz, worldMasterRevision: init.worldRevision, createdAt: at() });
    upgradeSaveV2(db, at());
    upgradeSaveV3(db, at());
    meta = upgradeSaveV4(db, at());
    if (init) db.transaction(() => initialize(db, init, clock.now(), id()));
    const missing = !activeHead(db) || !db.get('SELECT season_index FROM world_clock WHERE id = 1');
    if (missing) throw new EngineError('save_uninitialized', '该档没有 S5 起始基线。', 422);
    for (const row of db.all("SELECT id FROM turn_runs WHERE status = 'streaming'")) {
      db.transaction(() => {
        db.run("UPDATE turn_runs SET status = 'failed' WHERE id = ?", row.id!);
        appendEvents(String(row.id), [{ event: 'error', data: { code: 'turn_interrupted', message: '生成中断，可以重试。', retryable: true } }]);
      });
    }
    db.run("UPDATE agent_tasks SET status = 'abandoned', error = 'interrupted', updated_at = ?, finished_at_ms = ? WHERE kind = 'front' AND status = 'running'", at(), clock.now());
    observe();
  } catch (error) {
    db.close();
    throw error;
  }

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
  function replay(nodeId = head()) {
    node(nodeId);
    return replayState(db, nodeId);
  }
  function currentNode(nodeId: string) {
    const row = node(nodeId);
    if (row.sealed || replay(nodeId).baseId !== replay().baseId) throw sealed();
    return row;
  }
  function readClock() { return readWorldClock(db); }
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
    if (nodeId === undefined || nodeId === head()) return readMaterializedState(db, catalog.locationRegion);
    const chosen = replay(nodeId).state;
    chosen.clock.lastAdvanceLocalDay = readClock().clock.lastAdvanceLocalDay;
    return publicState(chosen, (loc) => catalog.locationRegion(loc) ?? chosen.dynamic.find(({ id }) => id === loc)?.region);
  }
  function snapshot(nodeId = head(), userNodeId?: string, turnId?: string, options?: { npcId: string; threadId: string }) {
    const branch = replay(nodeId);
    const { state: replayed, path } = branch;
    const game = publicState(replayed, (loc) => catalog.locationRegion(loc) ?? replayed.dynamic.find(({ id }) => id === loc)?.region);
    game.clock.lastAdvanceLocalDay = readClock().clock.lastAdvanceLocalDay;
    const player = entity(replayed, 'player')!;
    const verdict = userNodeId ? readVerdict(db, userNodeId) : undefined;
    const attempts = readAttempts(db, 10).map((row) => row.kind + '/' + row.subject + '/' + row.key + '：' + row.outcome
      + (row.cooldownUntilSeason === null ? '' : '，冷却至第 ' + row.cooldownUntilSeason + ' 季'));
    const memory = readMemory(db, path, game.clock.seasonIndex);
    return {
      snap: {
        headNodeId: nodeId, loreRevision: meta.worldMasterRevision, state: game, messages: [], flags: replayed.flags,
        path: promptPath(path, userNodeId).map((floor, i) => path[i]?.taint === 'spoiler_risk' && floor.role === 'narrator'
          ? { ...floor, contentCanon: acceptedText(floor.id), summary: null } : floor), ...(userNodeId ? { currentUserNodeId: userNodeId } : {}),
        turnActivations: readActivations(db, path), playerName: player.name,
        npcMeta: Object.fromEntries(replayed.entities.filter(({ id }) => id !== 'player').map((row) => [
          row.loreId ?? row.id, { entityId: row.id, state: row.state },
        ])),
        memory: { ...memory, bonds: stateBonds(replayed), attempts,
          ...(options ? { thread: jadeThread(db, options.threadId, options.npcId, game.clock.seasonIndex) } : {}) },
        ...(verdict ? { verdict: { intent: verdict.intent, verdict: verdict.ruling.verdict, id: verdict.id, guidance: verdict.ruling.guidance } } : {}),
        ...(turnId ? { turnId } : {}),
      },
      lore: stateLore(replayed), lifeNo: replayed.life.no,
    };
  }
  function detail(saveId: string) {
    const name = db.get("SELECT value FROM save_meta WHERE key = 'name'")?.value ?? saveId;
    return SaveDetailSchema.parse({ saveId, name, mode: meta.mode, createdAt: meta.createdAt, worldMasterRevision: meta.worldMasterRevision,
      activeHead: head(), clock: readClock().clock });
  }

  function setHead(nodeId: string, now: number, defer = true) {
    const old = head();
    if (old !== nodeId) {
      db.run("UPDATE response_effects SET status = 'unselected', due_ms = NULL, ticket = ticket + 1 WHERE node_id = ? AND status = 'pending'", old);
      db.run('UPDATE heads SET node_id = ? WHERE is_active = 1', nodeId);
      if (defer) db.run("UPDATE response_effects SET status = 'pending', due_ms = ?, ticket = ticket + 1 WHERE node_id = ? AND status = 'unselected'",
        now + delay, nodeId);
    }
    return replay(nodeId);
  }
  function addNode(nodeId: string, parentId: string | null, role: StoryNode['role'], season: number, createdAt: string,
    stamp?: { day: number; shichen: number }, raw = '', canon = raw, speaker: string | null = null, swipe?: { group: string; index: number }) {
    db.run(`INSERT INTO nodes(id, parent_id, role, speaker, season_index, content_raw, content_canon, swipe_group, swipe_index, created_at,
      day_in_season, shichen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, nodeId, parentId, role, speaker, season, raw, canon,
    swipe?.group ?? null, swipe?.index ?? null, createdAt, stamp?.day ?? null, stamp?.shichen ?? null);
  }
  function reserveNew(fromHead: string, input: string, seedFor: (userNodeId: string) => number, editOf?: string): ReservedRun {
    observe();
    return db.transaction(() => {
      if (head() !== fromHead) throw moved();
      const source = editOf ? currentNode(editOf) : undefined;
      if (source && (source.role !== 'user' || source.parentId === null)) throw new EngineError('not_player_node', '这不是可编辑的玩家发言。');
      const parent = source?.parentId ?? fromHead;
      const storyline = replay(parent);
      if (storyline.state.life.end) throw new EngineError('life_ended', '此世已结束。');
      const stamp = at();
      const userNodeId = id();
      const turnId = id();
      const seed = seedFor(userNodeId);
      const kind = source ? 'after_edit' : 'normal';
      addNode(userNodeId, parent, 'user', storyline.state.clock.seasonIndex, stamp, nodeStamp(storyline.state.clock), input, input, 'player');
      const selected = setHead(userNodeId, clock.now());
      materialize(db, selected.state);
      insertRun(turnId, userNodeId, kind, seed, stamp);
      return { id: turnId, userNodeId, outputNodeId: null, status: 'streaming', kind, seed, fromHead: userNodeId };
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
      const cooling = draft.gate && cooldownUntil(db, draft.gate, branch.state.clock.seasonIndex) !== null;
      if (cooling && (draft.dice || draft.ruling.verdict === 'allow' || draft.ruling.deltas.length || draft.ruling.unlock?.length)) throw new WriteRejected('attempt_cooldown');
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
      if (draft.gate && !cooling) {
        let outcome: AttemptOutcome = draft.dice?.won && choice.ruling.verdict === 'allow' ? 'success' : 'fail';
        if (outcome === 'success' && draft.gate.kind === 'breakthrough' && !written.some(({ op }) => op.op === 'realm.set')) outcome = 'deferred';
        if (!draft.dice) outcome = 'deferred';
        db.run(`INSERT INTO attempt_ledger(kind, subject, key, season_index, outcome, cooldown_until_season, verdict_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, draft.gate.kind, draft.gate.subject,
        normalizeAttemptKey(draft.gate.key, draft.gate.kind), branch.state.clock.seasonIndex,
        outcome, branch.state.clock.seasonIndex + 1, Number(inserted.lastInsertRowid), stamp);
      }
      db.run('UPDATE turn_runs SET verdict_id = ? WHERE id = ?', choice.id, run.id);
      if (written.length && head() === user.id) materialize(db, branch.state);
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
        const key = JSON.stringify(['front', run.userNodeId, plan.role, plan.scope]);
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
          WHERE id = ? AND kind = 'front' AND (status = 'running' OR (error = 'timeout' AND ? = 'done'))`,
        status, payload(value, lockedLoreIds), outcome === 'ok' ? null : outcome, at(), clock.now(), taskId, status);
      },
    };
  }
  function guardLoreIds(userId: string): string[] {
    const raw = db.get(`SELECT output_json FROM agent_tasks WHERE base_head = ? AND kind = 'front' AND role = 'probe.undercurrent'`, userId)?.output_json;
    if (typeof raw !== 'string') return [];
    return z.array(LoreIdSchema).parse(JSON.parse(raw).lockedLoreIds ?? []);
  }
  function frontEvidence(snap: ReadSnapshot, actors: readonly string[]): FrontEvidence {
    const { locationId } = snap.state.scene;
    const season = snap.state.clock.seasonIndex;
    const here = locationId ? 'location:' + locationId : null;
    const deliveredNews = (observers: readonly string[]) => db.all(`SELECT l.id AS newsId, l.public_text AS text FROM news_ledger AS l
      WHERE l.season_index <= ? AND EXISTS (SELECT 1 FROM news_receipts AS r WHERE r.news_id = l.id
        AND r.season_index <= ? AND r.observer IN (SELECT value FROM json_each(?))) ORDER BY l.season_index, l.id`, season, season, JSON.stringify(observers))
      .map(({ newsId, text }) => ({ newsId: String(newsId), text: String(text) }));
    const localObservers = here && locationId ? [here, locationId] : [];
    const news = deliveredNews(['player', ...localObservers]);
    const localNews = here ? deliveredNews(localObservers) : [];
    const residents = new Set(actors.flatMap((actor) => [actor, snap.npcMeta?.[actor]?.entityId ?? actor]));
    const delivered = readJade(db).filter(({ status, seasonIndex }) => seasonIndex <= season && (status === 'delivered' || status === 'read'));
    const threads = new Set(delivered.filter(({ sender }) => residents.has(sender)).map(({ threadId }) => threadId));
    const jade = delivered.filter(({ sender, threadId }) => residents.has(sender) || (sender === 'player' && threads.has(threadId)))
      .map(({ id, sender, content }) => ({ ref: 'jade:' + id, sender, text: content }));
    // C4 only consumes reports already available to its scope. It does not run or schedule the C5/C6 writers.
    const latest = (scope: string) => {
      const row = db.get(`SELECT report_json FROM scope_reports WHERE scope = ? AND season_index <= ?
        ORDER BY season_index DESC, created_at DESC LIMIT 1`, scope, season);
      if (!row) return undefined;
      const parsed = z.object({ scope: z.string().optional(), digest: z.string().optional(), intent: z.string().optional(),
        offstage: z.array(z.string()).optional() }).safeParse(JSON.parse(String(row.report_json)));
      return parsed.success && (parsed.data.scope === undefined || parsed.data.scope === scope) ? parsed.data : undefined;
    };
    const local = here ? latest(here) : undefined;
    const actorPlans = new Map(actors.flatMap((actor) => {
      const plan = latest('actor:' + actor);
      return plan?.intent ? [[actor, plan.intent] as const] : [];
    }));
    return { news, localNews, jade, actorPlans, ...(local ? { report: { text: local.digest ?? '', offstage: local.offstage ?? [] } } : {}) };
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
      if ((run.kind === 'normal' || run.kind === 'after_edit' || (run.kind === 'continue' && output.status === 'done')) && head() === run.fromHead) {
        materialize(db, setHead(outputNodeId, clock.now()).state);
      }
      db.run(`UPDATE turn_runs SET output_node = ?, status = ?, ttft_ms = ?, total_ms = ?, usage_json = ? WHERE id = ?`,
        outputNodeId, output.status, output.ttftMs ?? null, output.totalMs, output.usage ? JSON.stringify(output.usage) : null, run.id);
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
  function acceptExtraction(job: SelectedResponse, draft: unknown, rejectedReason?: string) {
    const complete = (status: 'applied' | 'rejected', reason?: string) => {
      db.run('UPDATE response_effects SET status = ?, due_ms = NULL WHERE node_id = ?', status, job.nodeId);
      const turn = runForNode(job.nodeId);
      if (turn) writeSummary(turn.id, { source: 'extractor', status: status === 'applied' ? 'accepted' : 'rejected', ...(reason ? { reason } : {}) });
    };
    const transact = (reason?: string) => db.transaction(() => {
      const selected = pending();
      if (!selected || selected.nodeId !== job.nodeId || selected.ticket !== job.ticket) return false;
      if (reason) {
        complete('rejected', reason);
        return true;
      }
      const valid = ExtractionSchema.safeParse(draft);
      if (!valid.success) throw new WriteRejected('invalid_extraction_shape');
      const verdict = readVerdict(db, selected.userNodeId);
      if (!verdict) throw new WriteRejected('extraction_verdict_missing');
      const branch = replay(selected.nodeId);
      const stamp = at();
      const writeBatch = deltaBatchFor({ ...branch, pathDeltas: branch.deltas, db, nodeId: selected.nodeId, userNodeId: selected.userNodeId,
        at: stamp, catalog, pace, provenance: { kind: 'extractor', verdict } });
      const rows = writeBatch({ source: 'extractor', ops: valid.data.deltas, nodeId: selected.nodeId, verdictId: verdict.id });
      appendMemory(db, valid.data.memory, 'extractor', selected.userNodeId, selected.nodeId, branch.state.clock.seasonIndex, stamp, catalog);
      if (rows.length) materialize(db, branch.state);
      complete('applied');
      return true;
    });
    try { return transact(rejectedReason); }
    catch (error) {
      if (!(error instanceof WriteRejected)) throw error;
      return transact(error.reason);
    }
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
      materialize(db, setHead(row.id, clock.now()).state);
    });
    return ok;
  }
  function editAnswer(nodeId: string, expected: string, canon: string, segments: Segment[], taint: string | null) {
    observe();
    db.transaction(() => {
      const row = currentNode(nodeId);
      if (row.role !== 'narrator' || row.content !== expected) throw moved();
      db.run('UPDATE nodes SET content_canon = ?, edited = 1, taint = ? WHERE id = ?', canon, taint ?? row.taint, nodeId);
      db.run('UPDATE response_effects SET segments_json = ? WHERE node_id = ?', JSON.stringify(segments), nodeId);
    });
    return { ...ok, nodeId };
  }
  function hide(nodeId: string, hidden: boolean) {
    observe();
    node(nodeId);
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
      } else materialize(db, setHead(nodeId, clock.now()).state);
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
    addNode(base, parent, 'system_note', next.clock.seasonIndex, stamp, nodeStamp(next.clock));
    const season = next.clock.seasonIndex;
    if (db.get('SELECT season_index FROM season_baselines WHERE season_index = ?', season)) {
      db.run('INSERT INTO sandbox_baselines VALUES (?, ?, ?, ?)', base, season, packState(next), stamp);
    } else {
      db.run('INSERT INTO season_baselines VALUES (?, ?, ?, ?)', season, packState(next), base, stamp);
    }
    materialize(db, next);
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
        const targets = db.all(`SELECT committed_head, snapshot_gz FROM season_baselines WHERE season_index = ?1
          UNION ALL SELECT committed_head, snapshot_gz FROM sandbox_baselines WHERE season_index = ?1
          AND committed_head IN (SELECT value FROM json_each(?2))`, to, path);
        const byHead = new Map(targets.map((row) => [row.committed_head, row]));
        const nearest = current.path.findLast(({ id }) => byHead.has(id));
        const target = nearest ? byHead.get(nearest.id) : targets[0];
        if (!target) throw new EngineError('season_baseline_missing', '目标季没有可以恢复的基线。', 404);
        restore(unpackState(target.snapshot_gz), String(target.committed_head), now);
      } else {
        const stamp = iso(now);
        recordClock('sandbox_dial', from, to, now);
        sealPath(current);
        current.state.clock = clockAtSeason(readClock().clock, to, stamp);
        addBase(id(), head(), current.state, stamp);
      }
      return { clock: readClock().clock };
    });
  }
  function seasonLock(seen: ReturnType<typeof observe>): SeasonLock | undefined {
    if (seen.locked) return { locked: true, reason: 'clock_rollback', nextUnlockAt: iso(seen.rollbackUnlockMs) };
    // A tolerated correction around the saved boundary cannot reopen the previous real-day quota.
    const day = realLocalDay(seen.anchorMs);
    if (db.get(`SELECT seq FROM clock_ledger WHERE real_local_day = ? AND kind IN ('season_advance','reincarnation_leap')`, day)) {
      return { locked: true, reason: 'daily_quota', nextUnlockAt: iso(nextDayBoundary(seen.anchorMs, meta.tz, meta.dayBoundaryHour)) };
    }
    return undefined;
  }
  function readJob(jobId: string): SeasonJob | undefined {
    const row = db.get('SELECT id, from_head, from_season_index, status FROM sim_jobs WHERE id = ?', jobId);
    if (!row || typeof row.from_head !== 'string') return undefined;
    return { id: String(row.id), head: row.from_head, fromSeason: Number(row.from_season_index), status: row.status as SeasonJobStatus };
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
          db.run("UPDATE sim_jobs SET from_head = ?, status = 'pending', updated_at = ? WHERE id = ?", active, stamp, job.id);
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
  function readStep(jobId: string, step: string): SeasonResult | undefined {
    const row = db.get("SELECT output_json FROM sim_steps WHERE job_id = ? AND step = ? AND status = 'done'", jobId, step);
    return typeof row?.output_json === 'string' ? SeasonProposalSchema.parse(JSON.parse(row.output_json)) : undefined;
  }
  function beginStep(jobId: string, step: string, inputHash: string) {
    db.run(`INSERT INTO sim_steps(job_id, step, status, input_hash, attempts, updated_at) VALUES (?, ?, 'running', ?, 1, ?)
      ON CONFLICT(job_id, step) DO UPDATE SET status='running', input_hash=excluded.input_hash,
      attempts=sim_steps.attempts+1, updated_at=excluded.updated_at, error=NULL`, jobId, step, inputHash, at());
  }
  function finishStep(jobId: string, step: string, proposal: SeasonResult | null) {
    db.run('UPDATE sim_steps SET status = ?, output_json = ?, error = ?, updated_at = ? WHERE job_id = ? AND step = ?',
      proposal ? 'done' : 'failed', proposal ? JSON.stringify(proposal) : null, proposal ? null : 'simulation_step_failed', at(), jobId, step);
  }
  function queue(draft: JadeDraft, season = readClock().clock.seasonIndex, stamp = at()) {
    const data = JadeDraftSchema.parse(draft);
    const jadeId = id();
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
        addNode(close, checkedJob.head, 'system_note', checkedJob.fromSeason, stamp, nodeStamp(branch.state.clock));
        const seasonDeltas = outputs.flatMap((step) => step.deltas);
        const writeBatch = deltaBatchFor({ ...branch, pathDeltas: branch.deltas, db, nodeId: close, userNodeId: close, at: stamp, catalog, pace,
          provenance: { kind: 'season_sim', jobId: checkedJob.id } });
        writeBatch({ source: 'season_sim', ops: seasonDeltas, nodeId: close });
        for (const step of outputs) {
          // Bind season memory to the path that the simulation actually committed.
          appendMemory(db, step.memory, 'season_sim', job.head, close, job.fromSeason, stamp, catalog);
          for (const row of step.chronicle) db.run(`INSERT INTO chronicle(season_index, scope, title, text, job_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`, job.fromSeason, row.scope, row.title, row.text, job.id, stamp);
          for (const jade of step.jade) queue(jade, job.fromSeason + 1, stamp);
        }
        const closingBranch = { ...branch, path: [...branch.path, node(close)] };
        sealPath(closingBranch);
        recordClock('season_advance', job.fromSeason, job.fromSeason + 1, seen.now, job.id);
        branch.state.clock = clockAtSeason(readClock().clock, job.fromSeason + 1, stamp);
        addBase(id(), close, branch.state, stamp);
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
        throw new EngineError('sandbox_node_retained', '这楼有后续剧情或账本引用，不能物理删除。');
      }
      if (head() === nodeId) materialize(db, setHead(row.parentId, clock.now()).state);
      db.run('DELETE FROM checkpoints WHERE node_id = ?', nodeId);
      db.run('DELETE FROM heads WHERE node_id = ? AND is_active = 0', nodeId);
      db.run('DELETE FROM memory_facts WHERE node_id = ?', nodeId);
      db.run('DELETE FROM memory_episodes WHERE node_id = ?', nodeId);
      db.run('DELETE FROM memory_summaries WHERE sealed = 0 AND (from_node = ? OR to_node = ?)', nodeId, nodeId);
      db.run('DELETE FROM immutable_bonds WHERE sealed = 0 AND source_node = ?', nodeId);
      db.run('DELETE FROM state_deltas WHERE node_id = ?', nodeId);
      db.run('DELETE FROM response_effects WHERE node_id = ?', nodeId);
      db.run('DELETE FROM turn_runs WHERE output_node = ? OR user_node = ?', nodeId, nodeId);
      db.run('DELETE FROM nodes WHERE id = ?', nodeId);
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

  return {
    close: () => db.close(), head, detail, state, snapshot, node, observe, readRun, runForNode,
    tree: (query?: TreeQuery) => readTree(db, query),
    ownsNode: (nodeId: string) => Boolean(readNode(db, nodeId)),
    checkpoints: () => readCheckpoints(db), attempts: () => readAttempts(db), clockLedger: () => readClockLedger(db),
    cooldown: (gate: AttemptGate, season: number) => cooldownUntil(db, gate, season), verdict: (userId: string) => readVerdict(db, userId),
    reserveNew, reserveReplay, freeze, finish, fail, pending, acceptExtraction, frozenContext, frozenBrief, frontTasks, frontEvidence,
    guardLoreIds, parentInspector, saveContext, writeSummary, markSpoiler,
    appendEvent: (turnId: string, item: StreamPayload) => appendEvents(turnId, [item])[0]!, history, inspector,
    select, editAnswer, hide, switchBranch, checkpoint,
    deleteSandboxLeaf, dial, prepareSeason, readJob, jobStatus, readStep, beginStep, finishStep, commitSeason,
    telemetry, queue, deliver, beginPresence, updatePresence, markJade,
    mode: meta.mode,
    jade: (threadId?: string) => readJade(db, threadId), chronicle: () => readChronicle(db),
    acceptedText,
    segments: (nodeId: string) => JSON.parse(String(db.get('SELECT segments_json FROM response_effects WHERE node_id = ?', nodeId)?.segments_json ?? '[]')) as Segment[],
  };
  function acceptedText(nodeId: string) {
    const row = db.get('SELECT accepted_text FROM response_effects WHERE node_id = ?', nodeId);
    return typeof row?.accepted_text === 'string' ? row.accepted_text : node(nodeId).content;
  }
}

function initialize(db: Db, init: Initialization, now: number, root: string) {
  const stamp = iso(now);
  db.run("INSERT INTO save_meta(key, value) VALUES ('save_id', ?), ('name', ?)", init.id, init.name);
  db.run(`INSERT INTO world_clock (id, era_name, year, season, season_index, day_in_season, shichen, solar_term, monotonic_anchor_ms, updated_at)
    VALUES (1, '天衍', 1, 0, 0, 1, 0, 0, ?, ?)`, now, stamp);
  db.run(`INSERT INTO lives(life_no, name, origin_region, past_life_refs, obsession, start_season_index, legacy_json)
    VALUES (1, ?, ?, ?, ?, 0, ?)`, init.character.name, init.character.originRegion, JSON.stringify(init.character.pastLifeRefs),
  init.character.obsession, JSON.stringify({ talents: init.character.talents }));
  db.run(`INSERT INTO nodes(id, role, season_index, content_raw, content_canon, created_at, day_in_season, shichen)
    VALUES (?, 'system_note', 0, '', '', ?, 1, 0)`, root, stamp);
  db.run("INSERT INTO heads VALUES ('active', ?, 1)", root);
  const initial: ReplayState = {
    clock: { eraName: '天衍', year: 1, season: 0, seasonIndex: 0, dayInSeason: 1, shichen: 0, solarTerm: 0, lastAdvanceLocalDay: null, updatedAt: stamp },
    entities: [{ id: 'player', kind: 'player', loreId: null, name: init.character.name, activeCircle: false,
      state: { realm: 'lianqi', realmPhase: 'early', items: [], mood: '澄明', lifespanYears: 80, obsession: init.character.obsession,
        locationId: init.locationId, path: 'undecided' },
      updatedSeq: null, updatedAt: stamp }, ...init.npcs],
    relations: [], overlays: [], dynamic: [], bonds: [], flags: {}, life: { no: 1, originRegion: init.character.originRegion, end: null },
  };
  db.run('INSERT INTO season_baselines VALUES (0, ?, ?, ?)', packState(initial), root, stamp);
  materialize(db, initial);
}

export function deltaWriteRejection(error: unknown): string | undefined {
  return error instanceof WriteRejected ? error.reason : undefined;
}
export function newStoryId(now: number): string { return storyId(now); }
