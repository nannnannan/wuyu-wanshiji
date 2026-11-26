import type {
  AssembledContext, ContextRequest, InspectorSnapshot, Intent, NodeEditResponse, ProfileId, TurnCreateResponse, TurnStartResponse,
} from '@wuyu/shared';
import type { Cleaner, Segment } from '../context/render/index.ts';
import type { AttemptGate, FrozenDice, FrozenVerdict } from '../domain/ledger/index.ts';
import { RouterError } from '../infra/router/index.ts';
import { EngineError, schedule } from './contracts/index.ts';
import type {
  CompletedProse, DurableEvent, EngineClock, Extractor, ModelClient, OutputNotes, PreparedContext, ReservedRun, Run,
  SelectedResponse, StateWrite, StoryNode, StreamPayload, VerdictDraft,
} from './contracts/index.ts';

export interface TurnStore {
  head(): string;
  node(id: string): StoryNode;
  reserveNew(head: string, input: string, seedFor: (userNodeId: string) => number, editOf?: string): ReservedRun;
  reserveReplay(nodeId: string, kind: 'swipe' | 'continue'): ReservedRun;
  freeze(run: ReservedRun, draft: VerdictDraft): FrozenVerdict;
  verdict(id: string): FrozenVerdict | undefined;
  cooldown(gate: AttemptGate, season: number): number | null;
  frozenContext(id: string): AssembledContext | undefined;
  saveContext(run: Run, context: AssembledContext, freeze?: AssembledContext): void;
  finish(run: ReservedRun, output: CompletedProse): DurableEvent[];
  fail(run: Run, error: Extract<StreamPayload, { event: 'error' }>['data'], totalMs?: number, notes?: OutputNotes, ttftMs?: number): DurableEvent[];
  appendEvent(id: string, item: StreamPayload): DurableEvent;
  pending(): SelectedResponse | undefined;
  acceptExtraction(job: SelectedResponse, draft: unknown, rejectedReason?: string): boolean;
  writeSummary(turnId: string, item: StateWrite): void;
  acceptedText(id: string): string;
  editAnswer(id: string, expected: string, canon: string, segments: Segment[], taint: string | null): { ok: true; nodeId: string };
  mode: 'formal' | 'sandbox';
}

type ProseInput = {
  router: ModelClient; assembled: AssembledContext; cleaner: Cleaner; signal: AbortSignal; measure: () => number;
  onToken: (delta: string) => void; prior?: { raw: string; canon: string; accepted: string; taint?: string };
};
interface TurnPorts {
  clock: EngineClock; cleaner: Cleaner; extractor: Extractor; measure: () => number;
  store(saveId: string): TurnStore;
  acquire(saveId: string): () => void;
  track(saveId: string, turnId: string, userNodeId: string): void;
  trackNode(saveId: string, nodeId: string): void;
  prepare(saveId: string, run: Run, profile: ProfileId, head?: string): PreparedContext & { lifeNo: number };
  model(saveId: string, turnId: string): ModelClient;
  seed(saveId: string, userNodeId: string): number;
  classify(input: string, prepare: () => PreparedContext, router: ModelClient, signal: AbortSignal): Promise<Intent>;
  attemptGate(intent: Intent, prepared: PreparedContext, input: string): AttemptGate | null;
  dice(saveId: string, life: number, season: number, gate: AttemptGate): FrozenDice;
  rule(input: {
    intent: Intent; gate: AttemptGate | null; dice: FrozenDice | null; cooldown: number | null;
    prepared?: PreparedContext; router: ModelClient; signal: AbortSignal;
  }): Promise<VerdictDraft>;
  editReason(original: string, updated: string): string | undefined;
  rejected(error: unknown): string | undefined;
  assemble(input: PreparedContext): Promise<AssembledContext>;
  continueContext(input: PreparedContext, previous: StoryNode): Promise<AssembledContext>;
  narrate(input: ProseInput): Promise<CompletedProse | { error: EngineError | RouterError; notes?: OutputNotes; totalMs: number; ttftMs?: number }>;
  publish(turnId: string, rows: readonly DurableEvent[]): void;
}

const abortedProse: CompletedProse = { raw: '', canon: '', segments: [], status: 'aborted', totalMs: 0, notes: { softHits: [], hardHits: [] } };
const ok = { ok: true } as const;
const invalidText = () => new EngineError('invalid_text', '请输入有效文字。', 400);

export function createTurns(ports: TurnPorts) {
  const { store, cleaner, clock } = ports;
  const active = new Map<string, { controller: AbortController; finished: Promise<void> }>();
  const pendingTimers = new Map<string, () => void>();
  const extracting = new Map<string, { promise: Promise<void>; controller: AbortController }>();
  let stopped = false;

  function scheduleSelected(saveId: string) {
    pendingTimers.get(saveId)?.();
    pendingTimers.delete(saveId);
    if (stopped) return;
    const row = store(saveId).pending();
    if (!row) return;
    const cancel = schedule(clock, () => {
      pendingTimers.delete(saveId);
      void flushSelected(saveId, false).catch(() => {
        // The durable pending record remains the source of truth after unexpected storage failure.
        if (!stopped) pendingTimers.set(saveId, schedule(clock, () => scheduleSelected(saveId), 5_000));
      });
    }, row.dueMs - clock.now());
    pendingTimers.set(saveId, cancel);
  }

  function flushSelected(saveId: string, force = true): Promise<void> {
    if (stopped) return Promise.resolve();
    const writer = store(saveId);
    const row = writer.pending();
    if (!row || (!force && clock.now() < row.dueMs)) {
      if (row) scheduleSelected(saveId);
      return Promise.resolve();
    }
    const key = JSON.stringify([saveId, row.nodeId, row.ticket]);
    const existing = extracting.get(key);
    if (existing) return existing.promise;
    const controller = new AbortController();
    const promise = Promise.resolve().then(async () => {
      if (stopped) return;
      let result: unknown;
      let failure: string | undefined;
      try {
        const verdict = writer.verdict(row.userNodeId);
        if (!verdict) throw new Error('missing verdict');
        const prep = ports.prepare(saveId,
          { id: row.nodeId, userNodeId: row.userNodeId, outputNodeId: row.nodeId, kind: 'normal', seed: 0, status: 'done' },
          'tiandao_judge', row.nodeId);
        result = await ports.extractor({ saveId, userNodeId: row.userNodeId, nodeId: row.nodeId, input: writer.node(row.userNodeId).content,
          answer: row.answer, verdict, snapshot: prep.snap }, controller.signal);
      } catch { failure = 'extraction_failed'; }
      if (stopped) return;
      writer.acceptExtraction(row, result, failure);
      scheduleSelected(saveId);
    }).finally(() => { extracting.delete(key); });
    extracting.set(key, { controller, promise });
    return promise;
  }

  function emit(saveId: string, runId: string, event: StreamPayload) {
    if (!stopped) ports.publish(runId, [store(saveId).appendEvent(runId, event)]);
  }
  function start(saveId: string, run: ReservedRun, release: () => void) {
    const controller = new AbortController();
    ports.track(saveId, run.id, run.userNodeId);
    let released = false;
    const unlock = () => { if (!released) { released = true; release(); } };
    const finished = Promise.resolve().then(() => play(saveId, run, controller.signal, unlock)).finally(() => {
      active.delete(run.id);
      unlock();
    });
    // play persists its own errors; a failure in SQLite itself must never be an unhandled promise rejection.
    void finished.catch(() => {});
    active.set(run.id, { controller, finished });
  }
  async function play(saveId: string, run: ReservedRun, signal: AbortSignal, unlock: () => void) {
    const writer = store(saveId);
    const started = ports.measure();
    const elapsed = () => Math.max(0, Math.round(ports.measure() - started));
    const routed = ports.model(saveId, run.id);
    const complete = (output: CompletedProse) => {
      const rows = writer.finish(run, { ...output, totalMs: elapsed() });
      const last = rows.at(-1);
      if (last?.event === 'done') ports.trackNode(saveId, last.data.nodeId);
      try { scheduleSelected(saveId); } catch { /* The selected record is durable and can be resumed on reopen. */ }
      unlock();
      ports.publish(run.id, rows);
    };
    const fail = (problem: Extract<StreamPayload, { event: 'error' }>['data'], notes?: OutputNotes, ttftMs?: number) => {
      const rows = writer.fail(run, problem, elapsed(), notes, ttftMs);
      unlock();
      ports.publish(run.id, rows);
    };
    let writeNote: StateWrite | undefined;
    try {
      let verdict = writer.verdict(run.userNodeId);
      if (!verdict) {
        const input = writer.node(run.userNodeId).content;
        const prepare = () => ports.prepare(saveId, run, 'tiandao_judge');
        const intent = await ports.classify(input, () => ports.prepare(saveId, run, 'intent_gate'), routed, signal);
        if (stopped) return;
        const prepared = prepare();
        const season = prepared.snap.state.clock.seasonIndex;
        const gate = ports.attemptGate(intent, prepared, input);
        const cooldown = gate ? writer.cooldown(gate, season) : null;
        const dice = gate && cooldown === null && !signal.aborted ? ports.dice(saveId, prepared.lifeNo, season, gate) : null;
        const draft: VerdictDraft = signal.aborted
          ? { intent, gate: null, dice: null, model: null, ruling: { verdict: 'soften', reason: '玩家提前停笔。', guidance: '不变更状态。', deltas: [] } }
          : await ports.rule({ intent, gate, dice, cooldown, prepared, router: routed, signal });
        if (stopped) return;
        if (signal.aborted) {
          draft.gate = null;
          draft.dice = null;
          draft.ruling = { verdict: 'soften', reason: '玩家提前停笔。', guidance: '不变更状态。', deltas: [] };
        }
        try {
          verdict = writer.freeze(run, draft);
          if (draft.ruling.deltas.length) writeNote = { source: 'judge', status: 'accepted' };
        } catch (error) {
          const reason = ports.rejected(error);
          if (!reason) throw error;
          writeNote = { source: 'judge', status: 'rejected', reason };
          const fixedDuel = intent === 'duel' && draft.dice?.won;
          verdict = writer.freeze(run, { ...draft, ruling: { verdict: fixedDuel ? 'allow' : 'soften',
            reason: '提案未通过账本校验。', guidance: fixedDuel ? '骰果仍为获胜。不追加未获许可的奖励。'
              : '不写成已经得宝、升境或发生权威状态变化。', deltas: [] } });
        }
      } else {
        // The writer associates the replay run with the existing frozen verdict, without amending it.
        writer.freeze(run, { intent: verdict.intent, gate: null, dice: verdict.dice, model: verdict.model, ruling: verdict.ruling });
      }
      emit(saveId, run.id, { event: 'verdict', data: { id: verdict.id, intent: verdict.intent, verdict: verdict.ruling.verdict } });
      if (signal.aborted) { complete(abortedProse); return; }

      const freeze = writer.frozenContext(run.userNodeId);
      const old = run.continuationOf ? writer.node(run.continuationOf) : undefined;
      const pinned = old ? await ports.continueContext(ports.prepare(saveId, run, 'narrator'), old)
        : freeze ?? await ports.assemble(ports.prepare(saveId, run, 'narrator'));
      if (stopped) return;
      const inspector: InspectorSnapshot = { ...pinned.inspector, turnId: run.id };
      const context = { ...pinned, inspector };
      writer.saveContext(run, context, freeze || old ? undefined : pinned);
      if (writeNote) writer.writeSummary(run.id, writeNote);
      if (signal.aborted) { complete(abortedProse); return; }
      const output = await ports.narrate({ router: routed, assembled: context, cleaner, signal, measure: ports.measure,
        onToken: (delta) => emit(saveId, run.id, { event: 'token', data: { delta } }),
        ...(old ? { prior: { raw: old.contentRaw, canon: old.content, accepted: writer.acceptedText(old.id), ...(old.taint ? { taint: old.taint } : {}) } } : {}),
      });
      if (stopped) return;
      if ('error' in output) {
        const error = output.error;
        const problem = error instanceof RouterError
          ? { code: 'model_' + error.kind, message: error.message, retryable: error.kind === 'retryable' || error.kind === 'parse' }
          : { code: error.code, message: error.message, retryable: error.retryable };
        fail(problem, output.notes, output.ttftMs);
      } else complete(output);
    } catch {
      if (stopped) return;
      if (signal.aborted) {
        complete(abortedProse);
      } else {
        fail({ code: 'turn_failed', message: '这一回合没能完成，请重试。', retryable: true });
      }
    }
  }

  async function create(saveId: string, headNodeId: string, input: string, editOf?: string): Promise<TurnCreateResponse> {
    if (!input.trim() || input.length > 32_000) throw invalidText();
    const release = ports.acquire(saveId);
    try {
      const writer = store(saveId);
      if (writer.head() !== headNodeId) throw new EngineError('head_changed', '当前剧情位置已变化，请刷新后再试。');
      if (!editOf) await flushSelected(saveId);
      if (stopped) throw new EngineError('engine_closed', '游戏引擎已关闭。', 503);
      const run = writer.reserveNew(headNodeId, input, (id) => ports.seed(saveId, id), editOf);
      start(saveId, run, release);
      return { turnId: run.id, userNodeId: run.userNodeId };
    } catch (error) { release(); throw error; }
  }
  function regenerate(saveId: string, nodeId: string, kind: 'swipe' | 'continue'): TurnStartResponse {
    const release = ports.acquire(saveId);
    try {
      const run = store(saveId).reserveReplay(nodeId, kind);
      start(saveId, run, release);
      return { turnId: run.id };
    } catch (error) { release(); throw error; }
  }
  async function edit(saveId: string, nodeId: string, input: string): Promise<NodeEditResponse> {
    if (!input.trim() || input.length > 32_000) throw invalidText();
    const writer = store(saveId);
    const old = writer.node(nodeId);
    if (old.role === 'user') {
      const turn = await create(saveId, writer.head(), input, nodeId);
      return { ...ok, nodeId: turn.userNodeId };
    }
    const release = ports.acquire(saveId);
    try {
      if (old.role !== 'narrator') return { rejected: true, reason: '这一楼不是可编辑的叙事回复。' };
      const clean = cleaner.output(input);
      if (!clean.text || clean.blocked) return { rejected: true, reason: '编辑后的文字没有通过输出清洗。' };
      const why = ports.editReason(writer.acceptedText(nodeId), clean.text);
      if (why && writer.mode === 'formal') return { rejected: true, reason: why === 'state_claim'
        ? '天道不认此改动，境界、物品与时间以道果卷轴为准。' : '正式档只允许润色，累计改动不能超过原文的 20%。' };
      return writer.editAnswer(nodeId, old.content, clean.text, clean.segments, why ?? null);
    } finally { release(); }
  }
  return {
    create, regenerate, edit, scheduleSelected, flushSelected,
    abort(turnId: string) { active.get(turnId)?.controller.abort(); return ok; },
    wait(turnId: string) { return active.get(turnId)?.finished ?? Promise.resolve(); },
    close() {
      stopped = true;
      for (const cancel of pendingTimers.values()) cancel();
      pendingTimers.clear();
      for (const run of active.values()) run.controller.abort();
      for (const job of extracting.values()) job.controller.abort();
    },
  };
}
