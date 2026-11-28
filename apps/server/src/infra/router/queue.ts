import { RouterError } from './types.ts';
import { DEFAULT_CHANNEL_CONCURRENCY, ParallelLimitSchema } from '@wuyu/shared';
import type { Priority } from './types.ts';

const preempted = Symbol('queue.preempted');
interface Job {
  priority: Priority;
  signal: AbortSignal | undefined;
  controller?: AbortController;
  task: (signal: AbortSignal) => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  detach: () => void;
}
interface ChannelQueue { running: Set<Job>; waiting: Job[] }

/** A token covers one HTTP attempt, not time spent waiting/backing off. FIFO within each priority. */
export class PriorityQueue {
  readonly #concurrency: (channel: string) => number;
  readonly #channels = new Map<string, ChannelQueue>();

  constructor(concurrency: number | ((channel: string) => number) = DEFAULT_CHANNEL_CONCURRENCY) {
    if (typeof concurrency === 'number' && !ParallelLimitSchema.safeParse(concurrency).success) throw new RouterError('param');
    this.#concurrency = typeof concurrency === 'number' ? () => concurrency : concurrency;
  }

  /** Recheck limits immediately after hot reload without replacing any channel queue. */
  refresh(): void {
    for (const [channel, state] of this.#channels) this.#dispatch(channel, state);
  }

  run<T>(channel: string, priority: Priority, task: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(new RouterError('aborted'));
    const state: ChannelQueue = this.#channels.get(channel) ?? { running: new Set(), waiting: [] };
    this.#channels.set(channel, state);
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        if (job.controller) { job.controller.abort(); return; }
        const index = state.waiting.indexOf(job);
        if (index < 0) return;
        state.waiting.splice(index, 1);
        job.detach();
        reject(new RouterError('aborted'));
        this.#dispatch(channel, state);
      };
      const job: Job = {
        priority, task, signal, resolve: (value) => resolve(value as T), reject,
        detach: () => signal?.removeEventListener('abort', abort),
      };
      signal?.addEventListener('abort', abort, { once: true });
      state.waiting.push(job);
      this.#dispatch(channel, state);
    });
  }

  #dispatch(channel: string, state: ChannelQueue): void {
    const limit = this.#concurrency(channel);
    while (state.waiting.length && state.running.size < limit) {
      let next = 0;
      for (let i = 1; i < state.waiting.length; i++) {
        if (state.waiting[i]!.priority < state.waiting[next]!.priority) next = i;
      }
      const job = state.waiting.splice(next, 1)[0]!;
      const controller = new AbortController();
      job.controller = controller;
      state.running.add(job);
      const settle = (ok: boolean, value: unknown) => {
        state.running.delete(job);
        delete job.controller;
        if (controller.signal.reason === preempted && !job.signal?.aborted) {
          state.waiting.push(job);
        } else {
          job.detach();
          if (ok && !job.signal?.aborted) job.resolve(value);
          else job.reject(ok ? new RouterError('aborted') : value);
        }
        this.#dispatch(channel, state);
      };
      void Promise.resolve().then(() => {
        if (controller.signal.aborted) throw new RouterError('aborted');
        return job.task(controller.signal);
      }).then((value) => settle(true, value), (error: unknown) => settle(false, error));
    }
    if (!state.running.size && !state.waiting.length) {
      this.#channels.delete(channel);
      return;
    }
    // Each waiting foreground job may free one slot, but never interrupt priority 0–2 work.
    const urgent = state.waiting.filter((job) => job.priority === 0).length;
    const retiring = [...state.running].filter((job) => job.controller?.signal.aborted).length;
    if (state.running.size <= limit && urgent > retiring) {
      const victim = [...state.running].reverse().find((job) => job.priority === 3 && !job.controller?.signal.aborted);
      victim?.controller?.abort(preempted);
    }
  }
}
