import { createHash } from 'node:crypto';
import type { GlobalStreamEvent, ReadSnapshot, SeasonAdvanceResponse } from '@wuyu/shared';
import { EngineError, SeasonProposalSchema } from '../contracts/index.ts';
import type { SeasonJob, SeasonJobStatus, SeasonPlugin, SeasonResult } from '../contracts/index.ts';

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

export function createSeasons(ports: SeasonPorts) {
  const steps = [...ports.plugin?.steps ?? []];
  const keys = steps.map(({ id }) => id);
  if (keys.some((key) => !/^[a-zA-Z0-9_.-]{1,80}$/u.test(key)) || new Set(keys).size !== keys.length) throw new Error('Invalid season step keys');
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
        emit(job.id, job.status, 0);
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

  async function run(saveId: string, job: SeasonJob, store: SeasonStore, signal: AbortSignal): Promise<SeasonJobStatus> {
    if (closed) return 'abandoned';
    store.jobStatus(job.id, 'running');
    const outputs = new Map<string, SeasonResult>();
    emit(job.id, 'running', 0);
    try {
      for (const step of steps) {
        const checkpoint = store.readStep(job.id, step.id);
        if (checkpoint) { outputs.set(step.id, checkpoint); continue; }
        const previous = Object.fromEntries(outputs);
        const inputHash = createHash('sha256').update(JSON.stringify([job.head, job.fromSeason, step.id, previous])).digest('hex');
        store.beginStep(job.id, step.id, inputHash);
        try {
          const result = SeasonProposalSchema.parse(await step.run({
            saveId, jobId: job.id, headNodeId: job.head, fromSeason: job.fromSeason, snapshot: ports.snapshot(saveId, job.head),
            priorSteps: previous, signal,
          }));
          if (closed) return 'abandoned';
          store.finishStep(job.id, step.id, result);
          outputs.set(step.id, result);
          emit(job.id, 'running', outputs.size);
        } catch (error) {
          if (!closed) store.finishStep(job.id, step.id, null);
          throw error;
        }
      }
      store.jobStatus(job.id, 'awaiting_commit');
      emit(job.id, 'awaiting_commit', outputs.size);
      const lock = store.commitSeason(job, [...outputs.values()]);
      if (lock) return 'awaiting_commit';
      emit(job.id, 'committed', outputs.size);
      try { ports.afterCommit(saveId); } catch { /* The commit already succeeded. Delivery can retry on the next heartbeat. */ }
      return 'committed';
    } catch {
      if (closed) return 'abandoned';
      store.jobStatus(job.id, 'failed');
      emit(job.id, 'failed', outputs.size);
      return 'failed';
    }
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
