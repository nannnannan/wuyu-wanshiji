interface Frame {
  event: string;
  id?: string | undefined;
  data: unknown;
}
type AbortSource = AbortSignal | Request;
const signalOf = (source: AbortSource): AbortSignal => 'signal' in source ? source.signal : source;

/** Subscribers track a cursor on one shared journal. No socket owns the producer. */
export class EventJournal<E extends Frame> {
  readonly #listeners = new Set<() => void>();
  readonly #events: E[] = [];
  readonly #capacity: number;
  #start = 0;
  #finished = false;

  constructor(capacity = Infinity) { this.#capacity = capacity; }

  get end(): number { return this.#start + this.#events.length; }
  get start(): number { return this.#start; }
  get finished(): boolean { return this.#finished; }
  get subscribers(): number { return this.#listeners.size; }

  after(id: string | undefined): number | undefined {
    if (!id) return this.#start;
    const index = this.#events.findIndex((event) => event.id === id);
    return index < 0 ? undefined : this.#start + index + 1;
  }

  at(cursor: number): E | undefined { return this.#events[cursor - this.#start]; }

  push(event: E): void {
    if (this.#finished) return;
    this.#events.push(event);
    if (this.#events.length > this.#capacity) { this.#events.shift(); this.#start++; }
    this.#notify();
  }

  finish(): void {
    if (this.#finished) return;
    this.#finished = true;
    this.#notify();
    this.#listeners.clear();
  }

  subscribe(wake: () => void): () => void {
    if (!this.#finished) this.#listeners.add(wake);
    return () => { this.#listeners.delete(wake); };
  }

  #notify(): void { for (const wake of this.#listeners) wake(); }
}

const encoder = new TextEncoder();
function encode(frame: Frame): Uint8Array<ArrayBuffer> {
  return encoder.encode((frame.id === undefined ? '' : 'id: ' + frame.id + '\n')
    + 'event: ' + frame.event + '\ndata: ' + JSON.stringify(frame.data) + '\n\n');
}

function eventResponse(body: ReadableStream<Uint8Array<ArrayBuffer>>): Response {
  return new Response(body, { headers: {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-store, no-transform',
    'X-Accel-Buffering': 'no',
  } });
}

/** Adapt an engine subscription to the HTTP body. Returning it only drops that subscription. */
export function iteratorSseResponse<T>(events: AsyncIterable<T>, sources: readonly AbortSource[], parse: (event: T) => Frame): Response {
  const iterator = events[Symbol.asyncIterator]();
  let stopped = false;
  let onAbort: (() => void) | undefined;
  function cleanup() {
    if (stopped) return;
    stopped = true;
    for (const source of sources) if (onAbort) signalOf(source).removeEventListener('abort', onAbort);
    try { void iterator.return?.().catch(() => {}); } catch { /* Cleanup must not break socket teardown. */ }
  }
  return eventResponse(new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      onAbort = () => { cleanup(); controller.close(); };
      if (sources.some((source) => signalOf(source).aborted)) onAbort();
      else for (const source of sources) signalOf(source).addEventListener('abort', onAbort, { once: true });
    },
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (stopped) return;
        if (next.done) { cleanup(); controller.close(); return; }
        const frame = parse(next.value);
        controller.enqueue(encode(frame));
        if (frame.event === 'done' || frame.event === 'error') { cleanup(); controller.close(); }
      } catch {
        if (!stopped) { cleanup(); controller.close(); }
      }
    },
    cancel: cleanup,
  }));
}

interface StreamOptions {
  abortSources: readonly AbortSource[];
  heartbeatMs: number;
  // Heartbeats never carry an id. Global pings are comments, not events in the public contract.
  heartbeat?: () => Frame;
  initial?: Frame;
}

export function sseResponse<E extends Frame>(journal: EventJournal<E>, cursor: number, options: StreamOptions): Response {
  const { abortSources } = options;
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;
  let onAbort: (() => void) | undefined;
  let initial = options.initial;
  function cleanup(): void {
    if (stopped) return;
    stopped = true;
    if (timer !== undefined) clearInterval(timer);
    for (const source of abortSources) if (onAbort) signalOf(source).removeEventListener('abort', onAbort);
    unsubscribe?.();
  }
  function stop(controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>): void {
    if (stopped) return;
    cleanup();
    controller.close();
  }
  function flush(controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>): void {
    if (stopped) return;
    if (cursor < journal.start) { stop(controller); return; } // global subscriber fell behind bounded history
    if (initial && (controller.desiredSize ?? 0) > 0) {
      controller.enqueue(encode(initial));
      initial = undefined;
    }
    while ((controller.desiredSize ?? 0) > 0 && cursor < journal.end) {
      const event = journal.at(cursor++);
      if (event) controller.enqueue(encode(event));
    }
    if (journal.finished && cursor === journal.end && !initial) stop(controller);
  }

  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      onAbort = () => stop(controller);
      if (abortSources.some((source) => signalOf(source).aborted)) { onAbort(); return; }
      for (const source of abortSources) signalOf(source).addEventListener('abort', onAbort, { once: true });
      unsubscribe = journal.subscribe(() => flush(controller));
      flush(controller);
      if (!stopped && !journal.finished) {
        timer = setInterval(() => {
          if (stopped || journal.finished || cursor < journal.end || (controller.desiredSize ?? 0) <= 0) return;
          try { controller.enqueue(options.heartbeat ? encode(options.heartbeat()) : encoder.encode(': keep-alive\n\n')); }
          catch { stop(controller); }
        }, options.heartbeatMs);
        timer.unref();
      }
    },
    pull: flush,
    cancel: cleanup,
  });
  return eventResponse(body);
}
