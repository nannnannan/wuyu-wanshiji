import { abortable, checkAbort, responseComplete, RouterError } from '../types.ts';

export interface SseFrame { event: string; data: string }

/** SSE lines are delimited by LF, CRLF or CR. Only a blank line dispatches a frame. */
export async function* parseSse(
  body: ReadableStream<Uint8Array>, signal?: AbortSignal,
  terminal: (frame: SseFrame) => boolean = ({ data }) => data.trim() === '[DONE]',
): AsyncGenerator<SseFrame> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const reader = body.getReader();
  let line = '';
  let event = '';
  let data: string[] = [];
  let skipLf = false;
  let ended = false;
  let complete = false;

  function consume(value: string): SseFrame | undefined {
    if (!value) {
      const frame = data.length ? { event: event || 'message', data: data.join('\n') } : undefined;
      event = '';
      data = [];
      return frame;
    }
    const colon = value.indexOf(':');
    const field = colon < 0 ? value : value.slice(0, colon);
    const fieldValue = colon < 0 ? '' : value.slice(colon + 1).replace(/^ /u, '');
    if (field === 'data') data.push(fieldValue);
    if (field === 'event') event = fieldValue;
    return undefined;
  }

  try {
    checkAbort(signal);
    while (!ended) {
      const next = await abortable(reader.read(), signal);
      ended = next.done;
      let chunk: string;
      try { chunk = ended ? decoder.decode() : decoder.decode(next.value, { stream: true }); }
      catch { throw new RouterError('parse'); }
      if (!chunk) continue;
      if (skipLf && chunk.startsWith('\n')) chunk = chunk.slice(1);
      skipLf = false;
      let from = 0;
      for (const match of chunk.matchAll(/\r\n?|\n/gu)) {
        const index = match.index;
        const frame = consume(line + chunk.slice(from, index));
        line = '';
        from = index + match[0].length;
        skipLf = from === chunk.length && match[0] === '\r';
        if (frame) {
          checkAbort(signal);
          complete = terminal(frame);
          yield frame;
          if (complete) return;
        }
      }
      line += chunk.slice(from);
    }
  } finally {
    if (!ended) void reader.cancel(complete ? responseComplete : undefined).catch(() => {});
    reader.releaseLock();
  }
}
