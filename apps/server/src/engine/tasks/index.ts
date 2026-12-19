import { createHash } from 'node:crypto';
import { ROLE_SPECS, roleWindowSettings } from '@wuyu/shared';
import type { AgentRole, CanonicalMessage, ContextBond, ContextConfig, DeltaOp, EntityState, PathNode, ReadSnapshot, RelationStage, SceneNews, Source } from '@wuyu/shared';
import { chars, clampBudget } from '../../context/budget/index.ts';
import type { LocalConfigV2 } from '../../infra/config.ts';
import { abortable, RouterError } from '../../infra/router/index.ts';
import type { ModelCall } from '../../infra/router/index.ts';
import { EngineError, schedule } from '../contracts/index.ts';
import type { EngineClock, ModelClient, SelectedResponse } from '../contracts/index.ts';

export const leaseMs = 120_000;
export const renewEveryMs = 30_000;
const pollMs = 1_000;
export type BackgroundRole = 'lore_scribe' | 'extractor' | 'memory_compactor' | 'npc_companion' | 'npc_life' | 'macro.location';
export const onlineOnly = (role: BackgroundRole) => role === 'npc_life' || role === 'macro.location';
export type TaskSettings = Pick<LocalConfigV2, 'npcLife' | 'ambient' | 'concurrency' | 'roleTuning' | 'scribe'>;
export const isScribe = (role: BackgroundRole) => role === 'extractor' || role === 'lore_scribe';
export const taskEnabled = (role: BackgroundRole, config: TaskSettings) => config.roleTuning[role]?.enabled !== false
  && (!isScribe(role) || config.scribe.enabled)
  && (role !== 'npc_life' || config.npcLife.enabled) && (role !== 'macro.location' || config.ambient.enabled);

export const inputHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const taskKey = (role: BackgroundRole, scope: string, hash: string) => inputHash([role, scope, hash]);

export interface TaskInput {
  role: BackgroundRole; scope: string; input: unknown; inputHash?: string; baseHead?: string;
}
export interface TaskBasis {
  head: string; seq: number; season: number; versions: Record<string, number | null>;
}
export interface Task {
  id: string; role: BackgroundRole; scope: string; input: unknown; baseHead: string;
  attempt: number; status: 'pending' | 'running' | 'done' | 'failed' | 'superseded' | 'abandoned';
  output: unknown; error: string | null;
}
export type LocalNewsDraft = { text: string; importance: 'S' | 'A' | 'B' };
export type TaskEffects =
  | { kind: 'lore_scribe'; revision: number; playerBook?: import('@wuyu/shared').PlayerInk }
  | { kind: 'extraction'; selected: SelectedResponse; draft: unknown; failure?: string }
  | { kind: 'companion'; content: string; threadId: string; npcId: string; carryNews: string[] }
  | { kind: 'life'; log: string; intent?: string; contact?: string; jadeSeed?: string }
  | { kind: 'ambient'; region: string; digest: string; news: LocalNewsDraft[] }
  | { kind: 'memory'; from: string; to: string; draft: unknown };
export type TaskProduct = { output: unknown; ops?: readonly DeltaOp[]; effects: TaskEffects };
export interface ActorEvidence {
  actor: { id: string; loreId: string | null; name: string; state: EntityState };
  news: SceneNews[]; memory: NonNullable<ReadSnapshot['memory']>; bonds: ContextBond[]; thread: PathNode[];
  stage: RelationStage | undefined; carryNews: string[]; embargoedNews: ReadonlySet<string>;
  location: string | null; plan: string | undefined; report: string | undefined; locked: boolean;
}
export type MergeProposal = {
  source: Extract<Source, 'npc_life' | 'steward' | 'extractor' | 'system'>;
  scope?: string; ops: unknown; basis: TaskBasis;
};
export type MergeDecision = { seq: number; status: 'applied' | 'rebased' | 'deferred' | 'rejected'; reason?: string; taskId?: string };

export interface TaskStore {
  enqueue(input: TaskInput): Task;
  read(id: string): Task | undefined;
  recover(): void;
  plan(role: 'npc_life' | 'macro.location', scopes: readonly string[], everyMs: number, limit?: number | null): void;
  claim(config: TaskSettings, online: boolean, eligible: ReadonlySet<string>, inFlight?: ReadonlySet<string>, pool?: 'scribe' | 'background'): Task | undefined;
  renew(task: Task): boolean;
  pause(task: Task): void;
  finish(task: Task, basis: TaskBasis, result: TaskProduct): boolean;
  fail(task: Task, error: string): void;
  queuedDecision(taskId: string): MergeDecision | undefined;
  hasWork(online: boolean, config: TaskSettings): boolean;
}
interface Ports {
  clock: EngineClock;
  store(saveId: string): TaskStore;
  config(): TaskSettings;
  isOnline(saveId: string): boolean;
  onlineRemainingMs(saveId: string): number;
  discover(saveId: string, config: TaskSettings): { actors: string[]; locations: string[] };
  basis(saveId: string, task: Task): TaskBasis;
  execute(saveId: string, task: Task, signal: AbortSignal): Promise<TaskProduct>;
  drain(saveId: string, online: boolean): MergeDecision | undefined;
  onSettled(saveId: string, decision: MergeDecision): void;
}

const key = (role: BackgroundRole, scope: string) => role + '\u0000' + scope;
export const taskScopeKey = key;

export async function callTask<T>(router: ModelClient, task: Pick<Task, 'id' | 'scope'> & { role: AgentRole },
  messages: CanonicalMessage[], output: ModelCall<T>['output'], config: ContextConfig, signal: AbortSignal) {
  const budget = router.budgetFor?.(task.role);
  const settings = budget?.settings ?? roleWindowSettings(config, task.role);
  if ((budget?.estimateInputTokens ?? chars)(messages.map(({ text }) => text).join('')) > clampBudget(settings).effectiveWindow) {
    throw new RouterError('param', { hint: 'context_window_exceeded' });
  }
  const result = await router.call({ role: task.role, scope: task.scope, taskId: task.id, priority: ROLE_SPECS[task.role].priority,
    maxOutputTokens: settings.maxOutputTokens, messages, stream: false, output, signal });
  if (result.stopReason !== 'end' || result.degradation) throw new RouterError(result.stopReason === 'aborted' ? 'aborted' : 'parse');
  return result;
}

/** One pump per open save. The ledger owns all claims and effects; this loop owns cancellation and concurrency. */
export function createTaskScheduler(ports: Ports) {
  type Running = { task: Task; abort: AbortController; stopRenew: () => void };
  type Waiter = () => void;
  type Daily = { start(): void; cancel(): void };
  type Loop = { running: Map<string, Running>; scribeRunning: number; dailyRunning: number; daily: Daily[]; waiters: Set<Waiter>; scheduled: boolean; timer?: () => void };
  const loops = new Map<string, Loop>();
  // A single engine can have several open saves using the same cheap model.
  // The configured limit is shared; each save still reports its own durable jobs.
  const scribeRunning = new Set<Running>();
  const urgentSaves = new Set<string>();
  let closed = false;

  function wake(saveId: string) {
    if (closed) return;
    let loop = loops.get(saveId);
    if (!loop) {
      loop = { running: new Map(), scribeRunning: 0, dailyRunning: 0, daily: [], waiters: new Set(), scheduled: false };
      loops.set(saveId, loop);
    }
    if (loop.scheduled) return;
    loop.timer?.();
    delete loop.timer;
    loop.scheduled = true;
    const current = loop;
    queueMicrotask(() => {
      current.scheduled = false;
      if (closed) return;
      try { pump(saveId, current); }
      catch { current.timer = schedule(ports.clock, () => wake(saveId), pollMs); }
    });
  }
  function pump(saveId: string, loop: Loop) {
    const store = ports.store(saveId);
    const online = ports.isOnline(saveId);
    const config = ports.config();
    store.recover();
    const { actors, locations } = online ? ports.discover(saveId, config) : { actors: [], locations: [] };
    if (taskEnabled('npc_life', config)) store.plan('npc_life', actors, config.npcLife.perActorIntervalMin * 60_000, config.npcLife.globalPerHour);
    if (taskEnabled('macro.location', config)) store.plan('macro.location', locations, config.ambient.locationIntervalMin * 60_000);
    const eligible = new Set([...actors.map((scope) => key('npc_life', scope)), ...locations.map((scope) => key('macro.location', scope))]);
    for (const running of loop.running.values()) {
      const { task } = running;
      const claim = store.read(task.id);
      if (!claim || claim.status !== 'running' || claim.attempt !== task.attempt || !taskEnabled(task.role, config)
        || (onlineOnly(task.role) && (!online || !eligible.has(key(task.role, task.scope))))) running.abort.abort();
    }
    const decision = ports.drain(saveId, online);
    if (decision) ports.onSettled(saveId, decision);
    for (const check of loop.waiters) check();
    const inFlight = new Set(loop.running.keys());
    while (scribeRunning.size < config.scribe.maxParallel && (!urgentSaves.size || urgentSaves.has(saveId))) {
      const task = store.claim(config, online, eligible, inFlight, 'scribe');
      urgentSaves.delete(saveId);
      if (!task) break;
      run(saveId, loop, store, task);
    }
    while (loop.running.size - loop.scribeRunning + loop.dailyRunning < config.concurrency.backgroundMaxParallel) {
      const daily = loop.daily.shift();
      if (daily) { loop.dailyRunning++; daily.start(); continue; }
      const task = store.claim(config, online, eligible, inFlight, 'background');
      if (!task) break;
      run(saveId, loop, store, task);
    }
    // Completions in one microtask batch can coalesce into a single wake. Keep one transaction per
    // event-loop turn, but never require the story clock to advance to resolve a waiting caller.
    if (decision && loop.waiters.size) {
      const pending = setImmediate(() => wake(saveId));
      loop.timer = () => clearImmediate(pending);
    } else if (decision || online || loop.running.size || loop.dailyRunning || loop.daily.length || loop.waiters.size || store.hasWork(online, config)) {
      loop.timer = schedule(ports.clock, () => wake(saveId), decision ? 1
        : online ? Math.min(pollMs, ports.onlineRemainingMs(saveId) + 1) : pollMs);
    } else loops.delete(saveId);
  }
  function run(saveId: string, loop: Loop, store: TaskStore, task: Task) {
    const abort = new AbortController();
    let basis: TaskBasis | undefined;
    const running: Running = { task, abort, stopRenew: () => {} };
    loop.running.set(task.id, running);
    if (isScribe(task.role)) { loop.scribeRunning++; scribeRunning.add(running); }
    const renew = () => {
      if (closed || abort.signal.aborted) return;
      if ((onlineOnly(task.role) && !ports.isOnline(saveId)) || !store.renew(task)) { abort.abort(); return; }
      running.stopRenew = schedule(ports.clock, renew, renewEveryMs);
    };
    running.stopRenew = schedule(ports.clock, renew, renewEveryMs);
    const parked = () => abort.signal.aborted || (onlineOnly(task.role) && !ports.isOnline(saveId));
    void Promise.resolve().then(() => {
      if (closed || parked()) return;
      basis = ports.basis(saveId, task);
      return abortable(ports.execute(saveId, task, abort.signal), abort.signal);
    }).then((product) => {
      if (closed) return;
      if (!product || !basis || parked()) store.pause(task);
      else store.finish(task, basis, product);
    }).catch((error: unknown) => {
      if (closed) return;
      const tooLong = error instanceof RouterError && error.details.hint === 'context_window_exceeded';
      if (parked()) store.pause(task);
      else if (tooLong) store.fail(task, 'context_window_exceeded');
      else if (task.attempt < 2 && (task.role === 'npc_companion' || task.role === 'memory_compactor')) store.pause(task);
      else store.fail(task, 'task_failed');
    }).finally(() => {
      running.stopRenew();
      loop.running.delete(task.id);
      if (scribeRunning.delete(running)) {
        loop.scribeRunning--;
        for (const id of urgentSaves) wake(id);
        for (const id of loops.keys()) if (id !== saveId) wake(id);
      }
      wake(saveId);
    }).catch(() => { /* A failed DB operation is rediscovered by the durable lease. */ });
  }
  function submit(saveId: string, input: TaskInput): Promise<Task> {
    if (closed) return Promise.reject(new EngineError('engine_closed', '后台任务已停止。', 503));
    if (!taskEnabled(input.role, ports.config())) return Promise.reject(new EngineError('task_disabled', '这项后台任务已在设置中关闭。', 403));
    const store = ports.store(saveId);
    const task = store.enqueue(input);
    wake(saveId);
    const loop = loops.get(saveId)!;
    // The selected extraction may be awaited by a turn or year boundary. Park one optional scribe, even at maxParallel=1.
    if (task.role === 'extractor' && task.status === 'pending') {
      urgentSaves.add(saveId);
      if (scribeRunning.size >= ports.config().scribe.maxParallel) {
        [...scribeRunning].find(r => r.task.role === 'lore_scribe' && !r.abort.signal.aborted)?.abort.abort();
      }
    }
    return new Promise((resolve, reject) => {
      const check = () => {
        const row = closed || !taskEnabled(task.role, ports.config()) ? undefined : store.read(task.id);
        const decision = row?.status === 'done' ? store.queuedDecision(task.id) : undefined;
        if (row && (row.status === 'pending' || row.status === 'running'
          || (row.status === 'done' && decision === undefined))) return;
        loop.waiters.delete(check);
        if (row?.status === 'done' && decision?.status !== 'rejected') resolve(row);
        else reject(new EngineError(row?.error ?? decision?.reason ?? 'task_unavailable', '这项后台任务未能落账。', 502, true));
      };
      loop.waiters.add(check);
      check();
    });
  }
  return {
    wake, submit,
    daily<T>(saveId: string, job: () => Promise<T>): Promise<T> {
      if (closed) return Promise.reject(new EngineError('engine_closed', '后台任务已停止。', 503));
      wake(saveId);
      const loop = loops.get(saveId)!;
      return new Promise((resolve, reject) => {
        loop.daily.push({
          start() { void Promise.resolve().then(job).then(resolve, reject).finally(() => { loop.dailyRunning--; wake(saveId); }); },
          cancel() { reject(new EngineError('engine_closed', '后台任务已停止。', 503)); },
        });
      });
    },
    close() {
      closed = true;
      for (const loop of loops.values()) {
        loop.timer?.();
        for (const daily of loop.daily) daily.cancel();
        for (const running of loop.running.values()) { running.stopRenew(); running.abort.abort(); }
        for (const check of loop.waiters) check();
      }
      loops.clear();
      urgentSaves.clear();
      scribeRunning.clear();
    },
  };
}
