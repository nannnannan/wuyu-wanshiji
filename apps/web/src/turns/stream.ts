import { TurnStreamEventSchema } from '@wuyu/shared';
import type { TurnStreamEvent } from '@wuyu/shared';

type Terminal = Extract<TurnStreamEvent, { event: 'done' | 'error' }>;

export function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    function stop() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', stop, { once: true });
  });
}

// This endpoint numbers durable events from 1. A heartbeat never advances the cursor.
function parseFrame(frame: string): TurnStreamEvent | undefined {
  const data: string[] = [];
  let event = '', id: string | undefined;
  for (const line of frame.split(/\r?\n/u)) {
    const field = /^([^:]+): ?(.*)$/u.exec(line);
    if (!field) continue;
    if (field[1] === 'event') event = field[2]!;
    if (field[1] === 'id') id = field[2];
    if (field[1] === 'data') data.push(field[2]!);
  }
  if (!data.length) return;
  return TurnStreamEventSchema.parse({ event, ...(id ? { id } : {}), data: JSON.parse(data.join('\n')) });
}

interface Observer {
  event: (event: TurnStreamEvent) => void;
  reconnecting: (value: boolean) => void;
  reset: () => void;
}

/** Only replay GETs. A transport failure must never issue another billable turn. */
export async function followTurn(turnId: string, signal: AbortSignal, observer: Observer): Promise<Terminal> {
  const path = '/api/turns/' + encodeURIComponent(turnId) + '/stream';
  let cursor = 0, failures = 0, reset = false;
  for (;;) {
    signal.throwIfAborted();
    const idle = new AbortController();
    const timeout = () => idle.abort();
    let timer = setTimeout(timeout, 45_000);
    try {
      const response = await fetch(path, {
        signal: AbortSignal.any([signal, idle.signal]),
        headers: { Accept: 'text/event-stream', ...(cursor ? { 'Last-Event-ID': String(cursor) } : {}) },
        cache: 'no-store', mode: 'same-origin', redirect: 'error',
      });
      if (response.status === 404) throw new MissingTurn();
      if (cursor && !reset && (response.status === 400 || response.status === 204)) {
        // If the cursor is stale, recover both the text and verdict from the journal.
        cursor = 0;
        reset = true;
        observer.reset();
        continue;
      }
      if (!response.ok || !response.body || !response.headers.get('Content-Type')?.startsWith('text/event-stream')) {
        throw new Error('回合连接未就绪。');
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      for (;;) {
        const { done, value } = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        clearTimeout(timer);
        timer = setTimeout(timeout, 45_000);
        pending += decoder.decode(value, { stream: true });
        for (;;) {
          const boundary = /\r?\n\r?\n/u.exec(pending);
          if (!boundary) break;
          const frame = parseFrame(pending.slice(0, boundary.index));
          pending = pending.slice(boundary.index + boundary[0].length);
          if (!frame) continue;
          if (frame.event !== 'heartbeat') {
            const sequence = Number(frame.id);
            if (sequence <= cursor) continue;
            if (sequence !== cursor + 1) throw new Error('回合记录不连续。');
            cursor = sequence;
          }
          if (failures) observer.reconnecting(false);
          failures = 0;
          if (frame.event === 'done' || frame.event === 'error') return frame;
          if (frame.event !== 'heartbeat') observer.event(frame);
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof MissingTurn) throw error;
    } finally {
      clearTimeout(timer);
      idle.abort();
    }
    if (++failures > 4) throw new Error('回合连接中断。请检查本机服务后重试，已发出的内容不会重复提交。');
    observer.reconnecting(true);
    await waitFor(500 * 2 ** (failures - 1), signal);
  }
}

export class MissingTurn extends Error {
  constructor() { super('找不到这个回合，请刷新存档。'); }
}
