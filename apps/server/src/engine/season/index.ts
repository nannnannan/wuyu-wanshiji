import { createHash } from 'node:crypto';
import type { GlobalStreamEvent, ReadSnapshot, SeasonAdvanceResponse } from '@wuyu/shared';
import { RouterError } from '../../infra/router/index.ts';
import { EngineError, SeasonProposalSchema } from '../contracts/index.ts';
import type { SeasonJob, SeasonJobStatus, SeasonPlugin, SeasonResult, SeasonStep } from '../contracts/index.ts';

type Locked = Extract<SeasonAdvanceResponse, { locked: true }>;
interface SeasonStore {
  prepareSeason(saveId: string): Locked | SeasonJob;
  readJob(jobId: string): SeasonJob | undefined;
  jobStatus(jobId: string, status: Exclude<SeasonJobStatus, 'pending' | 'committed'>): void;
  readStep(jobId: string, step: string): SeasonResult | undefined;
  beginStep(jobId: string, step: string, inputHash: string): void;
  finishStep(jobId: string, step: string, result: SeasonResult | null): void;
  commitSeason(job: SeasonJob, outputs: readonly SeasonResult[]): Locked | undefined;
}
interface SeasonPorts {
  plugin?: SeasonPlugin;
  store(saveId: string): SeasonStore;
  acquire(saveId: string): () => void;
  flush(saveId: string): Promise<void>;
  snapshot(saveId: string, head: string): ReadSnapshot;
  emit(event: GlobalStreamEvent): void;
  afterCommit(saveId: string): void;
}

const graphError = (message: string) => new Error('Invalid season step graph: ' + message);
const inRange = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;

export function planSeasonSteps(steps: readonly SeasonStep[]) {
  const byId = new Map<string, SeasonStep>();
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
  if (!steps.some(({ layer, dependsOn }) => layer !== undefined || dependsOn !== undefined)) {
    return steps.map((step, i) => ({ step, priorIds: ids.slice(0, i), retries: step.retries ?? 1 }));
  }

  const visiting = new Set<string>();
  const closures = new Map<string, ReadonlySet<string>>();
  function prerequisites(step: SeasonStep): ReadonlySet<string> {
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
      for (const ancestor of prerequisites(predecessor)) all.add(ancestor);
    }
    visiting.delete(step.id);
    closures.set(step.id, all);
    return all;
  }
  return steps.map((step) => {
    const closure = prerequisites(step);
    return { step, priorIds: ids.filter((id) => closure.has(id)), retries: step.retries ?? 1 };
  });
}

export function createSeasons(ports: SeasonPorts) {
  const steps = planSeasonSteps(ports.plugin?.steps ?? []);
  const concurrency = ports.plugin?.maxConcurrency;
  if (concurrency !== undefined && !inRange(concurrency, 1, 8)) throw graphError('invalid maxConcurrency');
  const maxConcurrency = concurrency ?? 4;
  const active = new Map<string, Promise<SeasonAdvanceResponse>>();
  const jobs = new Map<string, { controller: AbortController; result: Promise<SeasonJobStatus> }>();
  let closed = false;

  function emit(id: string, status: SeasonJobStatus, completed: number) {
    ports.emit({ event: 'job_progress', data: { jobId: id, status, completed, total: steps.length } });
  }
  function advance(saveId: string): Promise<SeasonAdvanceResponse> {
    const old = active.get(saveId);
    if (old) return old;
    const release = ports.acquire(saveId);
    function cleanup() { release(); active.delete(saveId); }
    const start = Promise.resolve().then(async () => {
      try {
        await ports.flush(saveId);
        if (closed) throw new EngineError('engine_closed', '游戏引擎已关闭。', 503);
        const store = ports.store(saveId);
        const job = store.prepareSeason(saveId);
        if ('locked' in job) { cleanup(); return job; }
        const controller = new AbortController();
        const result = Promise.resolve().then(() => run(saveId, job, store, controller.signal)).finally(() => {
          cleanup();
          jobs.delete(job.id);
        });
        void result.catch(() => {});
        jobs.set(job.id, { controller, result });
        return { jobId: job.id };
      } catch (error) {
        cleanup();
        throw error;
      }
    });
    active.set(saveId, start);
    return start;
  }

  async function run(saveId: string, job: SeasonJob, store: SeasonStore, jobSignal: AbortSignal): Promise<SeasonJobStatus> {
    if (closed) return 'abandoned';
    const outputs = new Map<string, SeasonResult>();
    const running = new Map<string, Promise<void>>();
    const stepController = new AbortController();
    const signal = AbortSignal.any([jobSignal, stepController.signal]);

    async function perform({ step, priorIds, retries }: (typeof steps)[number]) {
      const previous = Object.fromEntries(priorIds.map((id) => [id, outputs.get(id)!]));
      const inputHash = createHash('sha256').update(JSON.stringify([job.head, job.fromSeason, step.id, previous])).digest('hex');
      for (let attempt = 0; ; attempt++) {
        store.beginStep(job.id, step.id, inputHash);
        let result: SeasonResult;
        try {
          result = SeasonProposalSchema.parse(await step.run({
            saveId, jobId: job.id, headNodeId: job.head, fromSeason: job.fromSeason, snapshot: ports.snapshot(saveId, job.head),
            priorSteps: previous, signal,
          }));
        } catch (error) {
          if (closed) return;
          // The model router owns transport retries. Proposal bodies and plugin validation may be retried here.
          if (!signal.aborted && attempt < retries && (!(error instanceof RouterError) || error.kind === 'parse')) continue;
          store.finishStep(job.id, step.id, null);
          stepController.abort();
          return;
        }
        if (closed) return; // Engine shutdown has already closed its save handle.
        if (signal.aborted) store.finishStep(job.id, step.id, null);
        else {
          store.finishStep(job.id, step.id, result);
          outputs.set(step.id, result);
          emit(job.id, 'running', outputs.size);
        }
        return;
      }
    }

    try {
      for (const { step } of steps) {
        const checkpoint = store.readStep(job.id, step.id);
        if (checkpoint) outputs.set(step.id, checkpoint);
      }
      emit(job.id, job.status, outputs.size);
      store.jobStatus(job.id, 'running');
      emit(job.id, 'running', outputs.size);
      while (!signal.aborted && outputs.size < steps.length) {
        for (const entry of steps) {
          if (signal.aborted || running.size >= maxConcurrency) break;
          const { id } = entry.step;
          if (outputs.has(id) || running.has(id) || !entry.priorIds.every((prior) => outputs.has(prior))) continue;
          const task = perform(entry).catch(() => { stepController.abort(); }).finally(() => { running.delete(id); });
          running.set(id, task);
        }
        if (running.size === 0) throw graphError('no runnable steps');
        await Promise.race(running.values());
      }
      await Promise.all(running.values());
      if (!signal.aborted) {
        store.jobStatus(job.id, 'awaiting_commit');
        emit(job.id, 'awaiting_commit', outputs.size);
        const lock = store.commitSeason(job, steps.map(({ step }) => outputs.get(step.id)!));
        if (lock) return 'awaiting_commit';
        emit(job.id, 'committed', outputs.size);
        try { ports.afterCommit(saveId); } catch { /* The commit already succeeded. Delivery can retry on the next heartbeat. */ }
        return 'committed';
      }
    } catch {
      stepController.abort();
      await Promise.all(running.values());
    }
    if (closed) return 'abandoned';
    store.jobStatus(job.id, 'failed');
    emit(job.id, 'failed', outputs.size);
    return 'failed';
  }

  return {
    advance,
    wait(saveId: string, jobId: string) {
      return jobs.get(jobId)?.result ?? Promise.resolve(ports.store(saveId).readJob(jobId)?.status);
    },
    close() {
      closed = true;
      for (const job of jobs.values()) job.controller.abort();
    },
  };
}
