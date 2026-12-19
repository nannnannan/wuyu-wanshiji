import { YEAR_FLOW, yearAtSeason } from '@wuyu/shared';
import { createHash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import type { GlobalStreamEvent, ReadSnapshot, SeasonAdvanceResponse, Uncertainty } from '@wuyu/shared';
import { RouterError } from '../../infra/router/index.ts';
import { EngineError, SeasonGraphSchema, SeasonProposalSchema, seasonWarnings } from '../contracts/index.ts';
import type { SeasonGraph, SeasonJob, SeasonJobStatus, SeasonPlugin, SeasonResult, SeasonStep, SeasonStepSpec } from '../contracts/index.ts';
export { annualEvidence } from './evidence.ts';

type Locked = Extract<SeasonAdvanceResponse, { locked: true }>;
interface SeasonStore {
  checkSeason?(): Locked | undefined;
  pending?(): unknown;
  prepareSeason(saveId: string, loreRevision?: number): Locked | SeasonJob;
  readJob(jobId: string): SeasonJob | undefined;
  jobStatus(jobId: string, status: Exclude<SeasonJobStatus, 'pending' | 'committed'>): void;
  readPlan?(jobId: string): SeasonGraph | undefined;
  savePlan?(jobId: string, graph: SeasonGraph): void;
  readStep(jobId: string, step: string, inputHash?: string): SeasonResult | undefined;
  beginStep(jobId: string, step: string, inputHash: string): void;
  finishStep(jobId: string, step: string, result: SeasonResult | null, graph?: SeasonGraph): void;
  commitSeason(job: SeasonJob, outputs: readonly SeasonResult[], validateOnly?: boolean): Locked | undefined;
}
interface SeasonPorts {
  plugin?: SeasonPlugin;
  maxConcurrency?(): number;
  store(saveId: string): SeasonStore;
  acquire(saveId: string): () => void;
  flush(saveId: string): Promise<void>;
  loreRevision?(): number;
  snapshot(saveId: string, head: string): ReadSnapshot;
  emit(event: GlobalStreamEvent): void;
  afterCommit(saveId: string): void;
  afterRun?(saveId: string): void;
}

const graphError = (message: string) => new Error('Invalid season step graph: ' + message);
const inRange = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;

function compileSteps<T extends { id: string; layer?: number | undefined; retries?: number | undefined; dependsOn?: readonly string[] | undefined }>(
  steps: readonly T[], directOnly = false,
) {
  const byId = new Map<string, T>();
  for (const step of steps) {
    const { id, layer, retries, dependsOn } = step;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_.-]{1,80}$/u.test(id)) throw graphError('invalid step id');
    if (byId.has(id)) throw graphError('duplicate step id ' + id);
    if (layer !== undefined && !inRange(layer, 0, 99)) throw graphError(id + ' has an invalid layer');
    if (retries !== undefined && !inRange(retries, 0, 3)) throw graphError(id + ' has invalid retries');
    if (dependsOn !== undefined && !Array.isArray(dependsOn)) throw graphError(id + ' has invalid dependencies');
    byId.set(id, step);
  }
  const ids = steps.map(({ id }) => id);
  if (!directOnly && !steps.some(({ layer, dependsOn }) => layer !== undefined || dependsOn !== undefined)) {
    return steps.map((step, i) => ({ step, priorIds: ids.slice(0, i), retries: step.retries ?? 1 }));
  }

  const visiting = new Set<string>();
  const closures = new Map<string, ReadonlySet<string>>();
  function prerequisites(step: T): ReadonlySet<string> {
    const cached = closures.get(step.id);
    if (cached) return cached;
    if (visiting.has(step.id)) throw graphError('cycle at ' + step.id);
    visiting.add(step.id);
    const direct = new Set(step.dependsOn);
    if (step.layer !== undefined) {
      const layer = step.layer;
      for (const other of steps) if (other.layer !== undefined && other.layer < layer) direct.add(other.id);
    }
    const all = new Set<string>();
    for (const id of direct) {
      if (id === step.id) throw graphError(step.id + ' depends on itself');
      const predecessor = byId.get(id);
      if (!predecessor) throw graphError(step.id + ' depends on unknown step ' + id);
      all.add(id);
      const ancestors = prerequisites(predecessor);
      if (!directOnly) for (const ancestor of ancestors) all.add(ancestor);
    }
    visiting.delete(step.id);
    closures.set(step.id, all);
    return all;
  }
  return steps.map((step) => {
    const closure = prerequisites(step);
    return { step, priorIds: directOnly ? [...closure] : ids.filter((id) => closure.has(id)), retries: step.retries ?? 1 };
  });
}

export const planSeasonSteps = (steps: readonly SeasonStep[]) => compileSteps(steps);

export function createSeasons(ports: SeasonPorts) {
  const plugin = ports.plugin;
  const staticSteps = planSeasonSteps(plugin?.steps ?? []);
  const concurrency = plugin?.maxConcurrency;
  if (concurrency !== undefined && !inRange(concurrency, 1, 1024)) throw graphError('invalid maxConcurrency');
  const active = new Map<string, Promise<SeasonAdvanceResponse>>();
  const simulating = new Set<string>();
  const jobs = new Map<string, { controller: AbortController; result: Promise<SeasonJobStatus> }>();
  let closed = false;

  function advance(saveId: string): Promise<SeasonAdvanceResponse> {
    const old = active.get(saveId);
    if (old) return old;
    const release = ports.acquire(saveId);
    function cleanup() { simulating.delete(saveId); release(); active.delete(saveId); }
    const start = Promise.resolve().then(async () => {
      try {
        if (closed) throw new EngineError('engine_closed', '游戏引擎已关闭。', 503);
        const store = ports.store(saveId);
        const lock = store.checkSeason?.();
        if (lock) { cleanup(); return lock; }
        // Legacy static steps can propose unchecked ledger operations. Validate those
        // before forcing an early extraction. The world planner has its own adjudicator.
        const preflight = !plugin?.plan && staticSteps.length > 0 && !!store.pending?.();
        if (!preflight) await settleReply(saveId, store);
        const job = store.prepareSeason(saveId, ports.loreRevision?.());
        if ('locked' in job) { cleanup(); return job; }
        simulating.add(saveId);
        const controller = new AbortController();
        const result = Promise.resolve().then(() => run(saveId, job, store, controller.signal, preflight)).finally(() => {
          cleanup();
          jobs.delete(job.id);
          plugin?.closeJob?.(job.id);
          if (!closed) ports.afterRun?.(saveId);
        });
        void result.catch(() => {});
        jobs.set(job.id, { controller, result });
        const fromYear = yearAtSeason(job.fromSeason);
        return { ...YEAR_FLOW, jobId: job.id, fromYear, year: fromYear + 1 };
      } catch (error) {
        cleanup();
        throw error;
      }
    });
    active.set(saveId, start);
    return start;
  }

  async function settleReply(saveId: string, store: SeasonStore) {
    await ports.flush(saveId);
    if (closed) throw new EngineError('engine_closed', '游戏引擎已关闭。', 503);
    if (store.pending?.()) throw new EngineError('pending_extraction', '最后一回还在整理，请稍后再试。', 409, true);
  }

  async function run(saveId: string, job: SeasonJob, store: SeasonStore, jobSignal: AbortSignal, preflight = false): Promise<SeasonJobStatus> {
    if (closed) return 'abandoned';
    const outputs = new Map<string, SeasonResult>();
    const fingerprints = new Map<string, string>();
    const running = new Map<string, Promise<void>>();
    const stepController = new AbortController();
    const signal = AbortSignal.any([jobSignal, stepController.signal]);
    type Entry = { step: SeasonStep | SeasonStepSpec; priorIds: string[]; retries: number };
    let steps: Entry[] = staticSteps;
    let graph: SeasonGraph | undefined;
    let fixedSnapshot: ReadSnapshot | undefined;
    const base = () => ({ saveId, jobId: job.id, headNodeId: job.head, fromSeason: job.fromSeason,
      snapshot: fixedSnapshot ?? ports.snapshot(saveId, job.head), signal });
    const emit = (status: SeasonJobStatus) => ports.emit({
      event: 'job_progress', data: { jobId: job.id, status, completed: outputs.size, total: steps.length,
        ...(status === 'committed' ? { warnings: seasonWarnings([...outputs.values()].map(o => o.warning)) } : {}) },
    });

    function previousFor(entry: Entry) {
      return Object.fromEntries(entry.priorIds.map((id) => [id, outputs.get(id)!]));
    }
    function hash(entry: Entry, previous: ReturnType<typeof previousFor>) {
      const parts: unknown[] = graph
        ? [job.head, job.fromSeason, entry.step.id, 'data' in entry.step ? entry.step.data : null,
          entry.priorIds.map((id) => [id, fingerprints.get(id)])]
        : [job.head, job.fromSeason, entry.step.id, previous];
      return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
    }
    function remember(id: string, result: SeasonResult) {
      outputs.set(id, result);
      if (graph) fingerprints.set(id, createHash('sha256').update(JSON.stringify(result)).digest('hex'));
    }
    function saveExpansion(step: SeasonStepSpec, result: SeasonResult) {
      if (!graph || !plugin?.expand) return store.finishStep(job.id, step.id, result);
      const expansion = plugin.expand(step, result, graph);
      if (!expansion) return store.finishStep(job.id, step.id, result);
      const next = SeasonGraphSchema.parse(expansion);
      const compiled = compileSteps(next.steps, true);
      const byId = new Map(compiled.map((entry) => [entry.step.id, entry]));
      for (const entry of steps) {
        const replacement = byId.get(entry.step.id);
        if (!replacement || ((outputs.has(entry.step.id) || running.has(entry.step.id) || entry.step.id === step.id)
            && JSON.stringify(entry.step) !== JSON.stringify(replacement.step))) throw graphError('changed an already started step');
      }
      store.finishStep(job.id, step.id, result, next);
      graph = next;
      steps = compiled;
    }

    async function perform(entry: Entry) {
      const { step, retries } = entry;
      const previous = previousFor(entry);
      const inputHash = hash(entry, previous);
      const notes: Uncertainty[] = [];
      for (let attempt = 0; ; attempt++) {
        store.beginStep(job.id, step.id, inputHash);
        let result: SeasonResult;
        const input = { ...base(), priorSteps: previous, note: (note: Uncertainty) => notes.push(note) };
        try {
          result = SeasonProposalSchema.parse(await ('run' in step ? step.run(input) : plugin!.run!(step, input, graph!)));
        } catch (error) {
          if (closed) return;
          // The model router owns transport retries. Proposal bodies and plugin validation may be retried here.
          if (!signal.aborted && attempt < retries && (!(error instanceof RouterError) || error.kind === 'parse')) continue;
          const fallback = !signal.aborted && graph && !('run' in step) ? plugin?.fallback?.(step, input, graph) : undefined;
          if (fallback === undefined) {
            store.finishStep(job.id, step.id, null);
            stepController.abort();
            return;
          }
          const reason = error instanceof RouterError && error.details.hint === 'context_window_exceeded' ? '输入超窗'
            : error instanceof Error && error.message === 'season_role_disabled' ? '角色停用' : '未能取得有效回复';
          result = SeasonProposalSchema.parse({ ...fallback, warning: { source: fallback.warning?.source ?? '年度推演', reason } });
        }
        if (closed) return; // Engine shutdown has already closed its save handle.
        if (signal.aborted) store.finishStep(job.id, step.id, null);
        else {
          if (notes.length) result = { ...result, notes: [...result.notes ?? [], ...notes] };
          if ('run' in step) store.finishStep(job.id, step.id, result);
          else saveExpansion(step, result);
          remember(step.id, result);
          emit('running');
        }
        return;
      }
    }

    try {
      const maxConcurrency = concurrency ?? ports.maxConcurrency?.() ?? 4;
      if (!inRange(maxConcurrency, 1, 1024)) throw graphError('invalid maxConcurrency');
      fixedSnapshot = ports.snapshot(saveId, job.head);
      if (plugin?.plan) {
        if (!store.readPlan || !store.savePlan || !plugin.run) throw graphError('dynamic plan needs plan storage and an executor');
        graph = store.readPlan(job.id);
        if (!graph) {
          const planned = await plugin.plan(base());
          if (closed) return 'abandoned';
          if (planned) {
            graph = SeasonGraphSchema.parse(planned);
            compileSteps(graph.steps, true);
            store.savePlan(job.id, graph);
          }
        }
        if (graph) steps = compileSteps(graph.steps, true);
      }
      for (const { step } of steps) {
        const checkpoint = store.readStep(job.id, step.id);
        if (checkpoint) remember(step.id, checkpoint);
      }
      if (graph) for (const entry of steps) {
        if (outputs.has(entry.step.id)
            && (!entry.priorIds.every((id) => outputs.has(id)) || !store.readStep(job.id, entry.step.id, hash(entry, previousFor(entry))))) {
          throw graphError('checkpoint input changed for ' + entry.step.id);
        }
      }
      emit(job.status);
      store.jobStatus(job.id, 'running');
      emit('running');
      let assembled = 0;
      while (!signal.aborted && outputs.size < steps.length) {
        let yielded = false;
        for (const entry of steps) {
          if (signal.aborted || running.size >= maxConcurrency) break;
          const { id } = entry.step;
          if (outputs.has(id) || running.has(id) || !entry.priorIds.every((prior) => outputs.has(prior))) continue;
          const task = perform(entry).catch(() => { stepController.abort(); }).finally(() => { running.delete(id); });
          running.set(id, task);
          // In C6 a wave can have hundreds of ready windows. Yield between assembly batches.
          if (graph && ++assembled === 16) {
            await setImmediate();
            assembled = 0;
            yielded = true;
            break;
          }
        }
        if (signal.aborted || outputs.size === steps.length) break;
        if (yielded) continue;
        if (running.size === 0) throw graphError('no runnable steps');
        await Promise.race(running.values());
      }
      await Promise.all(running.values());
      if (!signal.aborted) {
        store.jobStatus(job.id, 'awaiting_commit');
        const proposed = steps.map(({ step }) => outputs.get(step.id)!);
        if (preflight) {
          if (store.commitSeason(job, proposed, true)) return 'awaiting_commit';
          // Keep the user operation locked but allow the merger to settle the selected
          // response. Changed inputs invalidate preflight checkpoints before replay.
          simulating.delete(saveId);
          await settleReply(saveId, store);
          const settled = store.prepareSeason(saveId, ports.loreRevision?.());
          if ('locked' in settled) return 'awaiting_commit';
          if (settled.id !== job.id || settled.head !== job.head) throw new Error('season_basis_changed');
          simulating.add(saveId);
          // The preflight's checked output remains valid only if the ledger fingerprint is unchanged.
          if (settled.status !== 'awaiting_commit') return run(saveId, settled, store, jobSignal);
        }
        emit('awaiting_commit');
        if (store.commitSeason(job, proposed)) return 'awaiting_commit';
        emit('committed');
        try { ports.afterCommit(saveId); } catch { /* The commit already succeeded. Delivery can retry on the next heartbeat. */ }
        return 'committed';
      }
    } catch {
      stepController.abort();
      await Promise.all(running.values());
    }
    if (closed) return 'abandoned';
    store.jobStatus(job.id, 'failed');
    emit('failed');
    return 'failed';
  }

  return {
    advance, isSimulating: (saveId: string) => simulating.has(saveId),
    wait(saveId: string, jobId: string) {
      return jobs.get(jobId)?.result ?? Promise.resolve(ports.store(saveId).readJob(jobId)?.status);
    },
    close() {
      closed = true;
      for (const job of jobs.values()) job.controller.abort();
    },
  };
}
