import { AsyncResource } from 'node:async_hooks';
import { RouterError } from './types.ts';
import { DEFAULT_CHANNEL_CONCURRENCY, DEFAULT_CHANNEL_DISPATCH_GAP_MS, ParallelLimitSchema } from '@wuyu/shared';
import type { ChannelRatePolicy } from '@wuyu/shared';
import type { Priority } from './types.ts';

const preempted = Symbol('queue.preempted');
export const isRateLimited = (error: RouterError) => error.details.status === 429 || error.details.status === 529;

interface AttemptOptions {
  subPriority?: number;
  retryRateLimit?: (error: RouterError) => boolean;
}
interface Job {
  priority: Priority;
  subPriority: number;
  sequence: number;
  retrying: boolean;
  retryRateLimit: AttemptOptions['retryRateLimit'];
  signal: AbortSignal | undefined;
  controller?: AbortController;
  task: (signal: AbortSignal) => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  detach: () => void;
}

type Policy = { max: number; min: number; initial: number; rpm: number | null; gap: number };
interface ChannelQueue {
  running: Set<Job>;
  waiting: Job[];
  policy: Policy;
  cwnd: number;
  successStreak: number;
  consecutive429: number;
  burstOverloads: number;
  burstCeiling: number;
  cooldownUntilMs: number;
  lastDispatchMs: number;
  tokens: number;
  tokenAtMs: number;
  wake?: { at: number; timer: ReturnType<typeof setTimeout> };
}

function effectivePolicy(limits: number | ChannelRatePolicy): Policy {
  const policy = typeof limits === 'number' ? { maxConcurrent: limits } : limits;
  const max = policy.maxConcurrent ?? DEFAULT_CHANNEL_CONCURRENCY;
  const min = Math.min(max, policy.minConcurrent ?? 1);
  return { max, min, initial: Math.max(min, Math.min(max, policy.initialConcurrent ?? Math.min(max, 6))),
    rpm: policy.rpmLimit ?? null, gap: policy.minDispatchGapMs ?? DEFAULT_CHANNEL_DISPATCH_GAP_MS };
}

const order = (a: Job, b: Job) => a.priority - b.priority || a.subPriority - b.subPriority
  || Number(b.retrying) - Number(a.retrying) || a.sequence - b.sequence;

/** The governor persists across idle periods. A slot and a token cover one HTTP attempt, never time spent waiting. */
export class PriorityQueue {
  readonly #policyFor: (channel: string) => number | ChannelRatePolicy;
  readonly #now: () => number;
  readonly #random: () => number;
  readonly #channels = new Map<string, ChannelQueue>();
  #sequence = 0;

  constructor(policy: number | ((channel: string) => number | ChannelRatePolicy) = DEFAULT_CHANNEL_CONCURRENCY,
    clock: { now?: () => number; random?: () => number } = {}) {
    if (typeof policy === 'number' && !ParallelLimitSchema.safeParse(policy).success) throw new RouterError('param');
    this.#policyFor = typeof policy === 'number' ? () => policy : policy;
    this.#now = clock.now ?? (() => performance.now());
    this.#random = clock.random ?? Math.random;
  }

  /** Recheck limits immediately after hot reload without replacing any channel queue. */
  refresh(): void {
    for (const [channel, state] of this.#channels) this.#dispatch(channel, state);
  }

  run<T>(channel: string, priority: Priority, task: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal,
    options: AttemptOptions = {}): Promise<T> {
    if (signal?.aborted) return Promise.reject(new RouterError('aborted'));
    const state = this.#state(channel);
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
        priority, task: AsyncResource.bind(task), signal, subPriority: priority === 0 ? options.subPriority ?? 0 : 0,
        sequence: this.#sequence++, retrying: false, retryRateLimit: options.retryRateLimit,
        resolve: (value) => resolve(value as T), reject,
        detach: () => signal?.removeEventListener('abort', abort),
      };
      signal?.addEventListener('abort', abort, { once: true });
      state.waiting.push(job);
      this.#dispatch(channel, state);
    });
  }

  #state(channel: string): ChannelQueue {
    const existing = this.#channels.get(channel);
    if (existing) return existing;
    const policy = effectivePolicy(this.#policyFor(channel));
    const state: ChannelQueue = { running: new Set(), waiting: [], policy, cwnd: policy.initial, successStreak: 0,
      consecutive429: 0, burstOverloads: 0, burstCeiling: Infinity, cooldownUntilMs: -Infinity,
      lastDispatchMs: -Infinity, tokens: 1, tokenAtMs: this.#now() };
    this.#channels.set(channel, state);
    return state;
  }

  #refill(state: ChannelQueue, now: number): void {
    const elapsed = Math.max(0, now - state.tokenAtMs);
    // One token of capacity spaces bursts as well as sustained traffic, even after idle/cooldown.
    state.tokens = state.policy.rpm === null ? 1 : Math.min(1, state.tokens + elapsed * state.policy.rpm / 60_000);
    state.tokenAtMs = now;
  }

  #wakeAt(channel: string, state: ChannelQueue, at?: number): void {
    if (at === state.wake?.at) return;
    if (state.wake) { clearTimeout(state.wake.timer); delete state.wake; }
    if (at === undefined) return;
    const timer = setTimeout(() => {
      delete state.wake;
      this.#dispatch(channel, state);
    }, Math.max(1, Math.min(2_147_483_647, Math.ceil(at - this.#now()))));
    state.wake = { at, timer };
  }

  #dispatch(channel: string, state: ChannelQueue): void {
    // Accrue credit at the old rate before a hot update and clamp without replacing live jobs.
    this.#refill(state, this.#now());
    state.policy = effectivePolicy(this.#policyFor(channel));
    state.cwnd = Math.max(state.policy.min, Math.min(state.policy.max, state.cwnd));
    const limit = () => Math.min(state.cwnd, Math.max(state.policy.min, state.burstCeiling));
    while (state.waiting.length) {
      const now = this.#now();
      this.#refill(state, now);
      const { gap, rpm } = state.policy;
      const due = Math.max(state.cooldownUntilMs, gap > 0 ? state.lastDispatchMs + gap : now,
        rpm !== null && state.tokens < 1 ? now + (1 - state.tokens) * 60_000 / rpm : now);
      if (due > now) { this.#wakeAt(channel, state, due); return; }
      if (state.running.size >= limit()) break;
      let next = 0;
      for (let i = 1; i < state.waiting.length; i++) {
        if (order(state.waiting[i]!, state.waiting[next]!) < 0) next = i;
      }
      const job = state.waiting.splice(next, 1)[0]!;
      const controller = new AbortController();
      job.controller = controller;
      state.running.add(job);
      const slotsAtDispatch = state.running.size;
      state.lastDispatchMs = now;
      if (rpm !== null) state.tokens = 0;
      const settle = (ok: boolean, value: unknown) => {
        state.running.delete(job);
        delete job.controller;
        const limited = !ok && value instanceof RouterError && isRateLimited(value) ? value : undefined;
        if (limited) {
          state.consecutive429++;
          state.successStreak = 0;
          state.cwnd = Math.max(state.policy.min, Math.floor(state.cwnd * 0.5));
          // Repeated saturation in this backlog is enough evidence to stop probing that load
          // again until the queue drains. AIMD still updates the window for the next burst.
          if (++state.burstOverloads >= 2) state.burstCeiling = Math.min(state.burstCeiling, Math.max(1, slotsAtDispatch - 1));
          const backoff = Math.min(20_000, 800 * 2 ** Math.min(state.consecutive429 - 1, 4)) * (0.85 + 0.30 * this.#random());
          state.cooldownUntilMs = Math.max(state.cooldownUntilMs, this.#now() + Math.max(limited.details.retryAfterMs ?? 0, backoff));
        } else if (ok && !controller.signal.aborted) {
          state.consecutive429 = 0;
          if (++state.successStreak >= state.cwnd) {
            state.cwnd = Math.min(state.policy.max, state.cwnd + 1);
            state.successStreak = 0;
          }
        }
        if (controller.signal.reason === preempted && !job.signal?.aborted) {
          state.waiting.push(job);
        } else if (limited && !job.signal?.aborted && job.retryRateLimit?.(limited)) {
          // Retain original FIFO order among retrying attempts at this exact priority.
          job.retrying = true;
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
    this.#wakeAt(channel, state);
    if (!state.waiting.length && !state.running.size) {
      state.burstOverloads = 0;
      state.burstCeiling = Infinity;
    }
    // Each waiting foreground job may free one slot, but never interrupt priority 0–2 work.
    const urgent = state.waiting.filter((job) => job.priority === 0).length;
    const retiring = [...state.running].filter((job) => job.controller?.signal.aborted).length;
    if (state.running.size === limit() && urgent > retiring) {
      const victim = [...state.running].reverse().find((job) => job.priority === 3 && !job.controller?.signal.aborted);
      victim?.controller?.abort(preempted);
    }
  }
}
