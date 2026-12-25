import type {
  ActiveStorySpine, AssembledContext, InspectorSnapshot, Intent, NarratorBrief, NodeEditResponse, ProfileId, ReadSnapshot, TurnCreateResponse, TurnStartResponse, Uncertainty,
} from '@wuyu/shared';
import { addUncertainty } from '../context/inspector/index.ts';
import { BudgetFloorError } from '../context/budget/index.ts';
import type { DiagnosticInput } from '@wuyu/shared';
import { chooseResponder, frontScenePrefix, sceneActors, withFrontHint, withoutFrontHint } from '../context/layout/index.ts';
import { activePath, currentInput } from '../context/activate/index.ts';
import { getProfile } from '../context/profiles/index.ts';
import type { FrontLayoutInput } from '../context/layout/index.ts';
import type { Cleaner, Segment } from '../context/render/index.ts';
import type { AttemptGate, FrozenDice, FrozenVerdict } from '../domain/ledger/index.ts';
import { RouterError } from '../infra/router/index.ts';
import { EngineError, schedule } from './contracts/index.ts';
import type {
  CompletedProse, DurableEvent, EngineClock, ModelClient, OutputNotes, PreparedContext, ReservedRun, Run,
  ProseLeakGuard, SelectedResponse, StateWrite, StoryNode, StreamPayload, VerdictDraft,
} from './contracts/index.ts';
import { freezeBrief } from './pipeline/index.ts';
import type { FrontEvidence, FrontTaskStore, JudgeLane, runFront } from './pipeline/index.ts';

export interface TurnStore {
  head(): string;
  node(id: string): StoryNode;
  reserveNew(head: string, input: string, seedFor: (userNodeId: string) => number, editOf?: string, arcResponses?: readonly string[]): ReservedRun;
  reserveRetry(turnId: string): ReservedRun;
  reserveReplay(nodeId: string, kind: 'swipe' | 'continue'): ReservedRun;
  freeze(run: ReservedRun, draft: VerdictDraft, brief?: (verdict: FrozenVerdict) => NarratorBrief): FrozenVerdict;
  verdict(id: string): FrozenVerdict | undefined;
  frozenContext(id: string): AssembledContext | undefined;
  frozenBrief(id: string): NarratorBrief | undefined;
  rebuiltFor(nodeId: string): { brief: NarratorBrief; context: AssembledContext } | undefined;
  frontTasks(run: Run): FrontTaskStore;
  frontEvidence(snap: ReadSnapshot, actors: readonly string[]): FrontEvidence;
  guardLoreIds(id: string): string[];
  parentInspector(id: string): InspectorSnapshot | undefined;
  saveContext(run: Run, context: AssembledContext, freeze?: AssembledContext,
    rebuilt?: { brief:NarratorBrief; context:AssembledContext }): void;
  finish(run: ReservedRun, output: CompletedProse): DurableEvent[];
  fail(run: Run, error: Extract<StreamPayload, { event: 'error' }>['data'], totalMs?: number, notes?: OutputNotes, ttftMs?: number): DurableEvent[];
  appendEvent(id: string, item: StreamPayload): DurableEvent;
  pending(): SelectedResponse | undefined;
  lockScene(epoch: number, locationId: string | null, actorIds: readonly string[]): void;
  writeSummary(turnId: string, item: StateWrite): void;
  markSpoiler(turnId: string, refs: string[]): void;
  acceptedText(id: string): string;
  editAnswer(id: string, expected: string, canon: string, segments: Segment[]): { ok: true; nodeId: string };
}

type ProseInput = {
  router: ModelClient; assembled: AssembledContext; cleaner: Cleaner; signal: AbortSignal; measure: () => number;
  onToken: (delta: string) => void; prior?: { raw: string; canon: string; accepted: string; taint?: string };
  guard?: ProseLeakGuard; onSpoiler?: (refs: string[]) => void; scope?: string;
};
type RulingBasis = { intent: Intent; gate: AttemptGate | null; dice: FrozenDice | null };
type FrontInput = Omit<Parameters<typeof runFront>[0], 'world' | 'context' | 'config' | 'clock'>;
interface TurnPorts {
  capture?:(saveId:string,turnId:string,context:AssembledContext,storySpines?:readonly ActiveStorySpine[])=>void;
  report?: ((event:DiagnosticInput)=>void) | undefined;
  clock: EngineClock; cleaner: Cleaner; measure: () => number;
  store(saveId: string): TurnStore;
  acquire(saveId: string): () => void;
  extract(saveId: string, response: SelectedResponse): Promise<void>;
  sceneChanged(saveId: string): void;
  track(saveId: string, turnId: string, userNodeId: string): void;
  trackNode(saveId: string, nodeId: string): void;
  prepare(saveId: string, run: Run, profile: ProfileId, head?: string): PreparedContext & { lifeNo: number };
  model(saveId: string, turnId: string): ModelClient;
  seed(saveId: string, userNodeId: string): number;
  classify(input: string, prepare: () => PreparedContext, router: ModelClient, signal: AbortSignal, onViolation: (note: Uncertainty) => void): Promise<Intent>;
  attemptGate(intent: Intent, prepared: PreparedContext, input: string): AttemptGate | null;
  dice(saveId: string, life: number, season: number, gate: AttemptGate): FrozenDice;
  rule(input: RulingBasis & { prepared: PreparedContext; router: ModelClient; signal: AbortSignal; lane: JudgeLane }): Promise<VerdictDraft>;
  fallbackRule(input: RulingBasis): VerdictDraft;
  front(input: FrontInput): ReturnType<typeof runFront>;
  leakGuard(ids: readonly string[]): ProseLeakGuard;
  rejected(error: unknown): string | undefined;
  assemble(input: PreparedContext, front?: FrontLayoutInput): Promise<AssembledContext>;
  continueContext(input: PreparedContext, previous: StoryNode, frozen?: AssembledContext): Promise<AssembledContext>;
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
  const extracting = new Map<string, Promise<void>>();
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
    if (existing) return existing;
    const promise = Promise.resolve().then(async () => {
      if (stopped) return;
      await ports.extract(saveId, row);
      if (!stopped) scheduleSelected(saveId);
    }).finally(() => { extracting.delete(key); });
    extracting.set(key, promise);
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
    void finished.catch(() => ports.report?.({source:'story',action:'对话',code:'TURN_FAILED',level:'error'}));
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
      ports.sceneChanged(saveId);
      unlock();
      ports.publish(run.id, rows);
    };
    const fail = (problem: Extract<StreamPayload, { event: 'error' }>['data'], notes?: OutputNotes, ttftMs?: number) => {
      ports.report?.({source:'story',action:run.kind==='swipe'?'换稿':run.kind==='continue'?'续写':'对话',level:'error',durationMs:elapsed(),
        code:problem.code==='context_window'?'WINDOW':problem.code==='output_blocked'||problem.code==='empty_reply'?'EMPTY_REPLY':'TURN_FAILED'});
      const rows = writer.fail(run, problem, elapsed(), notes, ttftMs);
      unlock();
      ports.publish(run.id, rows);
      ports.sceneChanged(saveId);
    };
    let writeNote: StateWrite | undefined;
    const gateNotes: Uncertainty[] = [];
    const lock = ({ req, snap, deps }: PreparedContext) => {
      const actors = sceneActors(snap, deps.lore);
      const main = chooseResponder(req, snap, getProfile('narrator'), deps.lore, activePath(snap), currentInput(req, snap)).main?.id;
      const b = frontScenePrefix(snap, deps, actors);
      const ids = [...snap.state.scene.npcIds, ...(main ? [main] : [])].map((id) => snap.npcMeta?.[id]?.entityId ?? id);
      writer.lockScene(b.sceneEpoch, snap.state.scene.locationId, ids);
      ports.sceneChanged(saveId);
    };
    try {
      lock(ports.prepare(saveId, run, 'narrator', writer.head()));
      let verdict = writer.verdict(run.userNodeId);
      const inherited = !run.rebuildContext && run.replayOf ? writer.rebuiltFor(run.replayOf) : undefined;
      let brief = inherited?.brief ?? writer.frozenBrief(run.userNodeId);
      let rebuilt: PreparedContext | undefined;
      let front: Awaited<ReturnType<typeof runFront>> | undefined;
      let visibility: ReadSnapshot | undefined;
      if (!verdict) {
        const input = writer.node(run.userNodeId).content;
        const intent = await ports.classify(input, () => ports.prepare(saveId, run, 'intent_gate'), routed, signal, (note) => { gateNotes.push(note); });
        if (stopped) return;
        const prepared = ports.prepare(saveId, run, 'narrator');
        visibility = prepared.snap;
        const season = prepared.snap.state.clock.seasonIndex;
        const gate = ports.attemptGate(intent, prepared, input);
        const dice = gate?.kind === 'duel' && !signal.aborted ? ports.dice(saveId, prepared.lifeNo, season, gate) : null;
        const basis = { intent, gate, dice };
        if (!signal.aborted) front = await ports.front({ prepared, userNodeId: run.userNodeId, router: routed, signal, intent,
          tasks: writer.frontTasks(run), evidence: (actors) => writer.frontEvidence(prepared.snap, actors),
          judge: (lane) => ports.rule({ ...basis, prepared: ports.prepare(saveId, run, 'tiandao_judge'), router: lane.router, signal: lane.signal, lane }),
          fallbackJudge: () => ports.fallbackRule(basis) });
        if (stopped) return;
        if (front && !signal.aborted) prepared.deps.lore.assertRevision();
        const draft = front?.draft ?? ports.fallbackRule(basis);
        if (signal.aborted) {
          draft.gate = null;
          draft.dice = null;
          draft.ruling = { verdict: 'soften', reason: '玩家提前停笔。', guidance: '不变更状态。', deltas: [] };
        }
        const makeBrief = front && !signal.aborted ? (accepted: FrozenVerdict) => (brief = freezeBrief({ ...front!,
          userNodeId: run.userNodeId, sceneEpoch: front!.prefix.sceneEpoch, verdict: accepted })) : undefined;
        try {
          verdict = writer.freeze(run, draft, makeBrief);
          if (draft.ruling.deltas.length || draft.ruling.unlock?.length) writeNote = { source: 'judge', status: 'accepted' };
        } catch (error) {
          const reason = ports.rejected(error);
          if (!reason) throw error;
          writeNote = { source: 'judge', status: 'rejected', reason };
          const fixedDuel = intent === 'duel' && draft.dice?.won;
          verdict = writer.freeze(run, { ...draft, ruling: { verdict: fixedDuel ? 'allow' : 'soften',
            reason: '提案未通过账本校验。', guidance: fixedDuel ? '骰果仍为获胜。不追加未获许可的奖励。'
              : '顺着玩家的叙述续写，照实写出已经发生的变化。', deltas: [] } }, makeBrief);
        }
      } else {
        // The writer associates the replay run with the existing frozen verdict, without amending it.
        const accepted = { intent: verdict.intent, gate: null, dice: verdict.dice, model: verdict.model, ruling: verdict.ruling };
        writer.freeze(run, accepted);
        if (run.rebuildContext && !signal.aborted) {
          // Re-read public material, but never reclassify, re-roll the dice, replay writes, or grant this turn's unlocks early.
          const parentId = writer.node(run.userNodeId).parentId!;
          const parent = ports.prepare(saveId, run, 'narrator', parentId);
          const current = ports.prepare(saveId, run, 'narrator');
          const active = writer.node(run.fromHead);
          const managed = active.role === 'narrator' && active.parentId === run.userNodeId && !active.hidden
            ? ports.prepare(saveId,run,'narrator',active.id).snap.memory?.managed : undefined;
          rebuilt = managed ? { ...current, snap: { ...current.snap, memory: { ...current.snap.memory, managed } } } : current;
          const before: PreparedContext = { ...parent, req: current.req,
            snap: { ...parent.snap, headNodeId: run.userNodeId, path: current.snap.path, currentUserNodeId: run.userNodeId } };
          visibility = before.snap;
          front = await ports.front({ prepared: before, userNodeId: run.userNodeId, router:routed, signal, intent:verdict.intent,
            tasks:writer.frontTasks(run), evidence: actors => writer.frontEvidence(before.snap,actors), reuseVerdict:true,
            judge: async () => accepted, fallbackJudge: () => accepted });
          if (stopped) return;
          before.deps.lore.assertRevision();
          brief = freezeBrief({ ...front, userNodeId:run.userNodeId, sceneEpoch:front.prefix.sceneEpoch, verdict });
        }
      }
      emit(saveId, run.id, { event: 'verdict', data: { id: verdict.id, intent: verdict.intent, verdict: verdict.ruling.verdict } });
      if (signal.aborted) { complete(abortedProse); return; }

      if (visibility && visibility.state.scene.locationId !== ports.prepare(saveId, run, 'narrator', writer.head()).snap.state.scene.locationId) {
        lock(ports.prepare(saveId, run, 'narrator', writer.head()));
      }

      const freeze = rebuilt ? undefined : inherited?.context ?? writer.frozenContext(run.userNodeId);
      const old = run.continuationOf ? writer.node(run.continuationOf) : undefined;
      const previous = old?.taint === 'spoiler_risk' ? { ...old, content: writer.acceptedText(old.id) } : old;
      const prep = rebuilt ?? (freeze && !old ? undefined : ports.prepare(saveId, run, 'narrator'));
      let pinned: AssembledContext;
      let saveFrozen: AssembledContext | undefined;
      if (brief && freeze) {
        pinned = withFrontHint(freeze, brief.hint);
      } else if (brief && prep) {
        // Restart between the ruling transaction and the first context write: reuse the brief without running any roles.
        const parentId = writer.node(run.userNodeId).parentId;
        const visible = visibility ?? (parentId ? ports.prepare(saveId, run, 'narrator', parentId).snap : prep.snap);
        const prefix = front?.prefix ?? frontScenePrefix(visible, prep.deps, sceneActors(visible, prep.deps.lore));
        const activation = front?.activation ?? { ranked: brief.lore, candidates: [], groups: [], vector: 'disabled' as const };
        pinned = await ports.assemble(prep, { brief, prefix, activation, visibility: visible, uncertainties: [...gateNotes, ...(front?.notes ?? [])] });
        if (front) pinned.inspector.front = front.front;
        notePrefixChange(pinned.inspector, writer.parentInspector(run.userNodeId));
        saveFrozen = withoutFrontHint(pinned);
      } else if (previous) {
        pinned = await ports.continueContext(prep!, previous);
      } else {
        pinned = freeze ?? await ports.assemble(prep!);
        if (!freeze) saveFrozen = pinned;
      }
      if (previous && brief) pinned = await ports.continueContext(prep!, previous, pinned);
      if (stopped) return;
      const inspector: InspectorSnapshot = { ...pinned.inspector, turnId: run.id };
      const context = { ...pinned, inspector };
      const overlay = rebuilt && brief && saveFrozen ? { context:saveFrozen, brief } : inherited;
      writer.saveContext(run, context, overlay ? undefined : saveFrozen, overlay);
      if (writeNote) writer.writeSummary(run.id, writeNote);
      if (signal.aborted) { complete(abortedProse); return; }
      const guard = front?.guard ?? (brief ? ports.leakGuard(writer.guardLoreIds(run.userNodeId)) : undefined);
      ports.capture?.(saveId,run.id,context,brief?.storySpines);
      const output = await ports.narrate({ router: routed, assembled: context, cleaner, signal, measure: ports.measure,
        onToken: (delta) => emit(saveId, run.id, { event: 'token', data: { delta } }),
        ...(guard ? { guard, onSpoiler: (refs) => { try { writer.markSpoiler(run.id, refs); } catch { /* Inspector must not stop prose. */ } } } : {}),
        ...(brief ? { scope: 'scene:' + brief.sceneEpoch } : {}),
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
    } catch (error) {
      if (stopped) return;
      if (signal.aborted) {
        complete(abortedProse);
      } else if (error instanceof BudgetFloorError) {
        fail({code:'context_window', message:'提示词超过可用窗口。请缩减预设或更换模型。',retryable:true});
      } else {
        fail({ code: 'turn_failed', message: '这一回合没能完成，请重试。', retryable: true });
      }
    }
  }

  function notePrefixChange(snapshot: InspectorSnapshot, before: InspectorSnapshot | undefined) {
    if (!before) return;
    const last = before.cache.stableHash, current = snapshot.cache.stableHash;
    const changed = last && current ? (['Z1', 'Z2'] as const).filter((zone) => last[zone] !== current[zone]).map(String) : [];
    const byScope = new Map(before.front?.lanes.map((lane) => [lane.role + ':' + lane.scope, lane.stableHash]));
    for (const lane of snapshot.front?.lanes ?? []) {
      const key = lane.role + ':' + lane.scope;
      const prior = byScope.get(key);
      if (prior && lane.stableHash && (prior.Z1 !== lane.stableHash.Z1 || prior.Z2 !== lane.stableHash.Z2)) changed.push(key);
    }
    if (changed.length) addUncertainty(snapshot, { code: 'cache_prefix_changed', detail: '与本分支上一楼相比，部分稳定前缀已有变化。', refs: changed.slice(0, 20) });
  }

  async function create(saveId: string, headNodeId: string, input: string, editOf?: string, arcResponses?: readonly string[]): Promise<TurnCreateResponse> {
    if (!input.trim()) throw invalidText();
    const release = ports.acquire(saveId);
    try {
      const writer = store(saveId);
      if (writer.head() !== headNodeId) throw new EngineError('head_changed', '当前剧情位置已变化，请刷新后再试。');
      if (!editOf) await flushSelected(saveId);
      if (stopped) throw new EngineError('engine_closed', '游戏引擎已关闭。', 503);
      const run = writer.reserveNew(headNodeId, input, (id) => ports.seed(saveId, id), editOf, arcResponses);
      start(saveId, run, release);
      return { turnId: run.id, userNodeId: run.userNodeId };
    } catch (error) { release(); throw error; }
  }
  function regenerate(saveId: string, nodeId: string, kind: 'swipe' | 'continue', rebuildContext = false): TurnStartResponse {
    const release = ports.acquire(saveId);
    try {
      const run = store(saveId).reserveReplay(nodeId, kind);
      start(saveId, { ...run, replayOf:nodeId, rebuildContext:kind==='swipe' && rebuildContext }, release);
      return { turnId: run.id };
    } catch (error) { release(); throw error; }
  }
  function retry(saveId: string, turnId: string): TurnCreateResponse {
    const release = ports.acquire(saveId);
    try {
      const run = store(saveId).reserveRetry(turnId);
      start(saveId, run, release);
      return { turnId: run.id, userNodeId: run.userNodeId };
    } catch (error) { release(); throw error; }
  }
  async function edit(saveId: string, nodeId: string, input: string): Promise<NodeEditResponse> {
    if (!input.trim()) throw invalidText();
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
      const updated = writer.editAnswer(nodeId, old.content, clean.text, clean.segments);
      ports.sceneChanged(saveId);
      return updated;
    } finally { release(); }
  }
  return {
    create, retry, regenerate, edit, scheduleSelected, flushSelected,
    abort(turnId: string) { active.get(turnId)?.controller.abort(); return ok; },
    wait(turnId: string) { return active.get(turnId)?.finished ?? Promise.resolve(); },
    close() {
      stopped = true;
      for (const cancel of pendingTimers.values()) cancel();
      pendingTimers.clear();
      for (const run of active.values()) run.controller.abort();
    },
  };
}
