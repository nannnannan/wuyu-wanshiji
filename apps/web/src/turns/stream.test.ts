import { afterEach, expect, it, vi } from 'vitest';
import { followTurn, MissingTurn } from './stream.ts';

const finish = 'id: 3\nevent: done\ndata: {"nodeId":"n","status":"done"}\n\n';
const opening = 'id: 1\nevent: token\ndata: {"delta":"雨"}\n\n';
const reply = 'id: 2\nevent: token\ndata: {"delta":"停了。"}\n\n';
const heartbeat = 'event: heartbeat\ndata: {"at":"2026-01-01T00:00:00.000Z"}\n\n';
const observer = () => ({ event: vi.fn(), reconnecting: vi.fn(), reset: vi.fn() });

function chunked(frames: string) {
  const bytes = new TextEncoder().encode(frames);
  let offset = 0;
  return new Response(new ReadableStream<Uint8Array>({
    pull(stream) {
      if (offset === bytes.length) stream.close();
      else stream.enqueue(bytes.slice(offset, ++offset));
    },
  }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('decodes split Chinese, ignores duplicates and heartbeats, resumes at the last complete event', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn()
    .mockResolvedValueOnce(chunked((': ping\n\n' + opening + heartbeat + 'id: 2\nevent: token\ndata: {').replaceAll('\n', '\r\n')))
    .mockResolvedValueOnce(chunked(opening + reply + finish));
  vi.stubGlobal('fetch', fetch);
  const view = observer();
  const end = followTurn('a/b', new AbortController().signal, view);
  await vi.advanceTimersByTimeAsync(550);
  expect(await end).toMatchObject({ event: 'done', data: { nodeId: 'n' } });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1]).toMatchObject(['/api/turns/a%2Fb/stream', { headers: { 'Last-Event-ID': '1' } }]);
  expect(view.event.mock.calls.map(([row]) => row.data.delta)).toEqual(['雨', '停了。']);
  expect(view.reconnecting.mock.calls).toEqual([[true], [false]]);
});

it('reconstructs the draft once if the server rejects a stale cursor, then stops at the error frame', async () => {
  vi.useFakeTimers();
  const error = 'id: 2\nevent: error\ndata: {"code":"UPSTREAM_AUTH","message":"请检查通道。"}\n\n';
  const fetch = vi.fn()
    .mockResolvedValueOnce(chunked(opening + finish)) // Gap: event 2 never arrived.
    .mockResolvedValueOnce(new Response(null, { status: 400 }))
    .mockResolvedValueOnce(chunked(opening + error));
  vi.stubGlobal('fetch', fetch);
  const view = observer();
  const end = followTurn('a', new AbortController().signal, view);
  await vi.advanceTimersByTimeAsync(550);
  expect(await end).toMatchObject({ event: 'error', data: { code: 'UPSTREAM_AUTH' } });
  expect(view.reset).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[2]?.[1].headers).not.toHaveProperty('Last-Event-ID');
  expect(fetch.mock.calls).toHaveLength(3);
});

it('stops attempts after repeated failures, but never retries an unknown turn', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockRejectedValue(new TypeError('offline'));
  vi.stubGlobal('fetch', fetch);
  const end = expect(followTurn('a', new AbortController().signal, observer())).rejects.toThrow('连接中断');
  await vi.advanceTimersByTimeAsync(8_000);
  await end;
  expect(fetch).toHaveBeenCalledTimes(5);
  fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(followTurn('a', new AbortController().signal, observer())).rejects.toBeInstanceOf(MissingTurn);
  expect(fetch).toHaveBeenCalledTimes(6);
});

it('cancels a pending reconnect when leaving a save', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const fetch = vi.fn().mockResolvedValue(chunked(''));
  vi.stubGlobal('fetch', fetch);
  const end = expect(followTurn('a', controller.signal, observer())).rejects.toMatchObject({ name: 'AbortError' });
  await vi.advanceTimersByTimeAsync(100);
  controller.abort();
  await vi.advanceTimersByTimeAsync(600);
  await end;
  expect(fetch).toHaveBeenCalledTimes(1);
});
