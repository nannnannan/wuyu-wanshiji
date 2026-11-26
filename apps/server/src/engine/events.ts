import { GlobalStreamEventSchema } from '@wuyu/shared';
import type { GlobalStreamEvent, TurnStreamEvent } from '@wuyu/shared';
import { EngineError, schedule } from './contracts/index.ts';
import type { DurableEvent, EngineClock } from './contracts/index.ts';

const terminal = (event: DurableEvent) => event.event === 'done' || event.event === 'error';

function channel<T>(signal?: AbortSignal) {
  let closed = false;
  let queue: T[] = [];
  const pending: Array<(entry: IteratorResult<T>) => void> = [];
  let cleanup: (() => void) | undefined;
  const eof = (): IteratorResult<T> => ({ done: true, value: undefined });
  const close = (drain = false) => {
    if (closed) {
      if (!drain) queue = [];
      return;
    }
    closed = true;
    if (!drain) queue = [];
    cleanup?.();
    signal?.removeEventListener('abort', cancel);
    while (pending.length) pending.shift()!(eof());
  };
  const cancel = () => close();
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  const stream: AsyncIterableIterator<T> & { return(): Promise<IteratorResult<T>> } = {
    [Symbol.asyncIterator]() { return this; },
    next() {
      if (queue.length) return Promise.resolve({ done: false, value: queue.shift()! });
      if (closed) return Promise.resolve(eof());
      return new Promise((resolve) => pending.push(resolve));
    },
    return() { close(); return Promise.resolve(eof()); },
  };
  return {
    stream, close, setCleanup(fn: () => void) { if (closed) fn(); else cleanup = fn; },
    push(value: T) {
      if (closed) return;
      const take = pending.shift();
      if (take) take({ done: false, value });
      else queue.push(value);
    },
    // Heartbeats indicate an idle connection. Never let them pile up for a slow subscriber.
    waiting: () => pending.length > 0 && queue.length === 0,
  };
}

export function makeEvents(clock: EngineClock, heartbeatMs: number) {
  type Listener = (rows: readonly DurableEvent[]) => void;
  const turns = new Map<string, Set<Listener>>();
  const global = new Set<(event: GlobalStreamEvent) => void>();
  const closing = new AbortController();
  let globalSeq = 0;
  const subscribe = (turnId: string, listener: Listener) => {
    if (closing.signal.aborted) return () => {};
    const listeners = turns.get(turnId) ?? new Set<Listener>();
    turns.set(turnId, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (turns.get(turnId) === listeners && !listeners.size) turns.delete(turnId);
    };
  };
  function publish(turnId: string, events: readonly DurableEvent[]) {
    if (!events.length) return;
    for (const listener of [...turns.get(turnId) ?? []]) {
      try { listener(events); } catch { /* Observers cannot stop generation. */ }
    }
    if (events.some(terminal)) turns.delete(turnId);
  }
  function watch(turnId: string, read: (after: number) => readonly DurableEvent[], status: string,
    lastEventId?: string | number, signal?: AbortSignal): AsyncIterableIterator<TurnStreamEvent> {
    const candidate = lastEventId === '' || lastEventId === undefined ? 0 : Number(lastEventId);
    if (!Number.isSafeInteger(candidate) || candidate < 0
      || (typeof lastEventId === 'string' && lastEventId !== '' && (candidate === 0 || String(candidate) !== lastEventId))) {
      throw new EngineError('invalid_event_cursor', '回合游标无效。', 400);
    }
    const rows = read(Math.max(0, candidate - 1));
    if (candidate > 0 && rows[0]?.id !== String(candidate)) throw new EngineError('invalid_event_cursor', '回合游标无效。', 400);
    const input = channel<TurnStreamEvent>(signal ? AbortSignal.any([signal, closing.signal]) : closing.signal);
    for (const row of candidate > 0 ? rows.slice(1) : rows) input.push(row);
    if (status !== 'streaming' || rows.some(terminal)) {
      input.close(true);
      return input.stream;
    }
    let stopTimer = () => {};
    const tick = () => {
      if (input.waiting()) input.push({ event: 'heartbeat', data: { at: new Date(clock.now()).toISOString() } });
      stopTimer = schedule(clock, tick, heartbeatMs);
    };
    const stop = subscribe(turnId, (batch) => {
      for (const row of batch) input.push(row);
      if (batch.some(terminal)) input.close(true);
    });
    stopTimer = schedule(clock, tick, heartbeatMs);
    input.setCleanup(() => { stop(); stopTimer(); });
    return input.stream;
  }
  function emitGlobal(event: GlobalStreamEvent) {
    if (closing.signal.aborted) return;
    const row = GlobalStreamEventSchema.parse({ ...event, id: String(++globalSeq) });
    for (const listener of [...global]) {
      try { listener(row); } catch { /* A view of progress cannot change the job. */ }
    }
  }
  function watchGlobal(signal?: AbortSignal) {
    const input = channel<GlobalStreamEvent>(signal ? AbortSignal.any([signal, closing.signal]) : closing.signal);
    const listener = input.push;
    global.add(listener);
    input.setCleanup(() => global.delete(listener));
    return input.stream;
  }
  return {
    subscribeTurn: (turnId: string, wake: () => void) => subscribe(turnId, wake),
    subscribeEvents(listener: (event: GlobalStreamEvent) => void) { global.add(listener); return () => global.delete(listener); },
    watch, publish, watchGlobal, emitGlobal,
    close() { closing.abort(); turns.clear(); global.clear(); },
  };
}
