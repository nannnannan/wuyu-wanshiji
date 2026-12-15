import { SEASONS_PER_YEAR, SandboxDialResponseSchema, SeasonAdvanceResponseSchema, WorldClockSchema } from '@wuyu/shared';
import type { GlobalStreamEvent, SaveDetail, SaveMode, SeasonAdvanceResponse, StateResponse, WorldClock } from '@wuyu/shared';
import { ApiFailure, request } from '../net/index.ts';
import type { createFeed, FeedUpdate } from './feed.ts';

export type SeasonProgress = Extract<GlobalStreamEvent, { event: 'job_progress' }>['data'];
type Lock = Extract<SeasonAdvanceResponse, { locked: true }>;
type Kind = 'advance' | 'dial';
type Receipt = {
  kind: Kind;
  mode: SaveMode;
  from: WorldClock;
  target: number;
  startedAt: number;
  jobId?: string;
};
type SeasonState = {
  busy: boolean;
  phase: 'idle' | 'submitting' | 'running' | 'checking' | 'locked' | 'completed' | 'failed' | 'uncertain';
  progress: SeasonProgress | null;
  lock: Lock | null;
  transition: { kind: Kind; from: WorldClock; to: WorldClock } | null;
  error: string | null;
};
const initial: SeasonState = { phase: 'idle', busy: false, progress: null, lock: null, transition: null, error: null };
const unknown = '还没确认存档是否跨年，请稍后核对。不会自动重复提交。';
const silenceMs = 90_000;

// A reload may resume observing a job, never submit it again.
function readReceipt(key: string): Receipt | null {
  try {
    const item = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Receipt | null;
    if (!item || !WorldClockSchema.safeParse(item.from).success || !Number.isSafeInteger(item.target)
      || item.target < 0 || !Number.isFinite(item.startedAt)) return null;
    if (item.kind === 'advance' && item.target === item.from.seasonIndex + SEASONS_PER_YEAR
        && (item.mode === 'formal' || item.mode === 'sandbox')
        && (item.jobId === undefined || typeof item.jobId === 'string')) return item;
    if (item.kind === 'dial' && item.target !== item.from.seasonIndex && item.mode === 'sandbox') return item;
  } catch { /* Session storage can be disabled. */ }
  return null;
}

export function createSeasonSession(saveId: string) {
  const key = 'wuyu.season.' + saveId;
  const base = '/api/saves/' + encodeURIComponent(saveId);
  const subscribers = new Set<() => void>();
  let state = initial;
  let life: AbortController | undefined;
  let clock: WorldClock | undefined;
  let refresh = async () => false;
  let ready: ReturnType<typeof createFeed>['ready'] | undefined;
  let pending: Receipt | null = null;
  let verify: Promise<boolean> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let lastSeen = 0;
  let checkAgain = false;
  const early = new Map<string, SeasonProgress>();

  function publish(patch: Partial<SeasonState>) {
    state = { ...state, ...patch };
    state.busy = state.phase === 'running' || state.phase === 'submitting' || state.phase === 'checking';
    for (const listener of subscribers) listener();
  }
  function track(receipt: Receipt | null) {
    pending = receipt;
    try {
      if (receipt) sessionStorage.setItem(key, JSON.stringify(receipt));
      else sessionStorage.removeItem(key);
    } catch { /* Keep the live in-memory receipt. */ }
  }
  function settle(result: Partial<SeasonState>) {
    clearTimeout(timer);
    track(null);
    early.clear();
    publish(result);
  }
  function schedule(delay: number) {
    if (!pending || state.phase === 'submitting') return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (verify) checkAgain = true;
      else void check();
    }, delay);
  }
  function waitOrWarn() {
    if (Date.now() - lastSeen >= silenceMs) {
      publish({ phase: 'uncertain', error: unknown });
    } else {
      publish({ phase: 'running' });
      schedule(4_000);
    }
  }
  async function readBack(task: Receipt, signal: AbortSignal) {
    let to: WorldClock;
    try {
      const saved = await request<StateResponse>(base + '/state', { signal });
      to = WorldClockSchema.parse(saved.clock);
    } catch (error) {
      if (signal.aborted || pending !== task) return false;
      if (error instanceof ApiFailure && error.status === 404) {
        settle({ phase: 'failed', error: '找不到这份存档，无法核对跨年结果。' });
      } else waitOrWarn();
      return false;
    }
    if (signal.aborted || pending !== task) return false;
    const status = state.progress?.status;
    const failed = status === 'failed' || status === 'abandoned';
    // Sandbox users can also move the clock manually. A lone season number there
    // cannot prove that an asynchronous advance (rather than a dial) completed.
    let matches = task.kind === 'dial' || task.mode === 'formal' || status === 'committed'
      || (to.lastAdvanceLocalDay !== null && to.lastAdvanceLocalDay !== task.from.lastAdvanceLocalDay);
    if (to.seasonIndex === task.target && !matches && !failed && task.jobId) {
      // Two sandbox jobs may finish on the same local day. The persisted receipt
      // distinguishes a committed annual simulation from a manual clock change.
      const detail = await request<SaveDetail>(base, { signal }).catch(() => undefined);
      if (signal.aborted || pending !== task) return false;
      matches = detail?.yearStatus?.lastAdvanceJobId === task.jobId && detail.clock?.seasonIndex === task.target;
    }
    if (to.seasonIndex === task.target && matches && !failed) {
      const synced = await refresh().catch(() => false);
      if (signal.aborted || pending !== task) return false;
      settle({
        phase: 'completed', transition: { kind: task.kind, from: task.from, to },
        error: synced || clock?.seasonIndex === to.seasonIndex ? null : '已确认跨年。主舞台还没同步，请刷新存档。',
      });
      return true;
    }
    if (to.seasonIndex !== task.from.seasonIndex) {
      settle({ phase: 'uncertain', error: '当前年月与预期不符，请核对存档。' });
      void refresh().catch(() => false);
    } else if (failed) {
      settle({ phase: 'failed', error: status === 'failed' ? '年度推演未能完成，存档仍在原处。' : '年度推演中断，存档仍在原处。' });
    } else if (status === 'committed' || task.kind === 'dial') {
      publish({ phase: 'uncertain', error: '存档仍在原处。请稍后核对。' });
    } else waitOrWarn();
    return false;
  }
  function check(): Promise<boolean> {
    const signal = life?.signal;
    if (!signal || !saveId || state.phase === 'submitting') return Promise.resolve(false);
    if (verify) return verify;
    if (!pending) {
      const before = state;
      return refresh().then(ok => {
        if (ok && !signal.aborted && state === before && state.phase === 'uncertain') publish(initial);
        return ok;
      }).catch(() => false);
    }
    clearTimeout(timer);
    const task = pending;
    publish({ phase: 'checking', error: null });
    verify = readBack(task, signal).finally(() => {
      if (signal.aborted) return;
      verify = undefined;
      if (checkAgain) {
        checkAgain = false;
        schedule(0);
      }
    });
    return verify;
  }
  function progress(row: SeasonProgress) {
    if (pending?.kind !== 'advance') return;
    if (state.phase === 'submitting') {
      // pending/running and even committed may arrive before the POST returns.
      if (early.get(row.jobId)?.status !== 'committed') early.set(row.jobId, row);
      return;
    }
    if (row.jobId !== pending.jobId || state.progress?.status === 'committed') return;
    lastSeen = Date.now();
    publish({ phase: 'running', progress: row, error: null });
    // Retried jobs may briefly report their previous failed status before running.
    schedule(row.status === 'committed' ? 0 : row.status === 'failed' || row.status === 'abandoned' ? 150 : 4_000);
  }
  function onUpdate(update: FeedUpdate) {
    if (!saveId) return;
    if (update.event === 'job_progress') return progress(update.data);
    if (update.event === 'state_updated' && update.data.saveId !== saveId) return;
    if (pending) {
      schedule(0);
      if (update.event !== 'state_updated') return;
    }
    if (update.event === 'interrupted') return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => { void refresh().catch(() => false); }, 80);
  }

  async function start(kind: Kind, seasons: number, unit:'years'|'seasons'='seasons') {
    const signal = life?.signal;
    if (!signal || !saveId || state.busy) return false;
    if (pending) { publish({ error: unknown }); return false; }
    const shown = clock;
    publish({ ...initial, phase: 'submitting' });
    early.clear();
    try {
      if (!shown) throw new Error('请先载入存档。');
      const target = shown.seasonIndex + seasons;
      if (!Number.isSafeInteger(seasons) || !seasons || !Number.isSafeInteger(target) || target < 0) {
        throw new Error('请输入非零整数，不能拨到开局之前。');
      }
      if (kind === 'advance') await ready?.(signal);
      signal.throwIfAborted();
      const detail = await request<SaveDetail>(base, { signal });
      signal.throwIfAborted();
      if (detail.saveId !== saveId || !detail.clock || detail.clock.seasonIndex !== shown.seasonIndex
        || detail.clock.updatedAt !== shown.updatedAt) {
        void refresh().catch(() => false);
        throw new Error('存档已有变化，请看过最新进度后再确认。');
      }
      if (kind === 'dial' && detail.mode !== 'sandbox') throw new Error('正式档不能拨钟。');
      lastSeen = Date.now();
      const task: Receipt = { kind, mode: detail.mode, from: detail.clock, target, startedAt: lastSeen };
      track(task);
      if (kind === 'dial') {
        const body=unit==='years'?{years:seasons/SEASONS_PER_YEAR}:{seasons};
        const response = await request<unknown>(base + '/sandbox/dial', { method: 'POST', body, signal });
        signal.throwIfAborted();
        const dial = SandboxDialResponseSchema.safeParse(response);
        if (!dial.success || dial.data.clock.seasonIndex !== target) {
          publish({ phase: 'uncertain', error: unknown });
          return false;
        }
        publish({ phase: 'checking' });
        return check();
      }
      const response = await request<unknown>(base + '/year/advance', { method: 'POST', signal });
      signal.throwIfAborted();
      const accepted = SeasonAdvanceResponseSchema.safeParse(response);
      if (!accepted.success) {
        publish({ phase: 'uncertain', error: unknown });
        return false;
      }
      if ('locked' in accepted.data) {
        settle({ phase: 'locked', lock: accepted.data });
        return false;
      }
      const { jobId } = accepted.data;
      lastSeen = Date.now();
      track({ ...task, jobId });
      publish({ phase: 'running' });
      const buffered = early.get(jobId);
      early.clear();
      if (buffered) progress(buffered);
      else schedule(2_000);
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      if (pending && error instanceof ApiFailure && (!error.status || error.code === 'NO_RESPONSE' || error.code === 'INTERNAL_ERROR')) {
        // The server may already have received this write.
        lastSeen = Number.NEGATIVE_INFINITY;
        publish({ phase: 'uncertain', error: unknown });
        return check();
      }
      const reason = error instanceof ApiFailure && error.code === 'NOT_FOUND' && kind === 'dial'
        ? '这一季没有可恢复的记录。' : error instanceof Error ? error.message : '未能提交，请稍后重试。';
      settle({ phase: 'failed', error: reason });
      return false;
    }
  }

  function connect(feed: Pick<ReturnType<typeof createFeed>, 'listen' | 'ready'>) {
    life?.abort();
    const controller = new AbortController();
    life = controller;
    ready = feed.ready;
    early.clear();
    verify = undefined;
    checkAgain = false;
    pending = saveId ? readReceipt(key) : null;
    const off = feed.listen(onUpdate);
    if (pending) {
      lastSeen = pending.startedAt;
      publish({ ...initial, phase: 'checking' });
      void check();
    }
    return () => {
      controller.abort();
      off();
      if (life !== controller) return;
      life = undefined;
      ready = undefined;
      clearTimeout(refreshTimer);
      clearTimeout(timer);
    };
  }
  return {
    connect,
    bind(next: StateResponse | null, onRefresh: () => Promise<boolean>) {
      clock = next?.clock;
      refresh = onRefresh;
      if (pending && clock && clock.seasonIndex !== pending.from.seasonIndex) schedule(0);
      if (state.transition && state.error && clock?.seasonIndex === state.transition.to.seasonIndex) publish({ error: null });
    },
    snapshot: () => state,
    subscribe(fn: () => void) { subscribers.add(fn); return () => { subscribers.delete(fn); }; },
    actions: {
      advance: () => start('advance', SEASONS_PER_YEAR),
      dial: (seasons: number) => start('dial', seasons),
      dialYears: (years:number) => Number.isSafeInteger(years)
        ? start('dial',years*SEASONS_PER_YEAR,'years') : Promise.resolve(false),
      check,
      clearResult() { if (!state.busy && life) settle(initial); },
    },
  };
}
