import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { abortable, checkAbort, responseComplete, RouterError } from './types.ts';
import type { ModelFetch } from './types.ts';

const safeHeaders = ['content-type', 'retry-after'] as const;
const secretHeaders = ['authorization', 'api-key', 'x-api-key', 'x-goog-api-key'] as const;
const credentialQuery = /^(?:key|api[-_]?key|x-api-key|x-goog-api-key|access[-_]?token|token|signature)$/iu;
const maxRecordBytes = 16 * 1024 * 1024;
const responseSchema = z.strictObject({
  version: z.literal(1),
  status: z.number().int().min(200).max(599),
  headers: z.partialRecord(z.enum(safeHeaders), z.string()),
  chunks: z.array(z.base64()),
});
type Recorded = z.infer<typeof responseSchema>;

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    return Object.fromEntries(entries.sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1)
      .map(([key, child]) => [key, canonical(child)]));
  }
  return value;
}

/** Request bodies are compared semantically. Auth data is neither hashed nor saved. */
export function requestHash(url: string, init: RequestInit): string {
  let normalized: URL;
  try { normalized = new URL(url); } catch { throw new RouterError('param'); }
  normalized.username = normalized.password = normalized.hash = '';
  for (const key of [...normalized.searchParams.keys()]) if (credentialQuery.test(key)) normalized.searchParams.delete(key);
  normalized.searchParams.sort();
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  const version = headers.get('anthropic-version');
  const beta = headers.get('anthropic-beta');
  const contentType = headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  let body: unknown = null;
  if (init.body != null) {
    if (typeof init.body !== 'string') throw new RouterError('param');
    try { body = canonical(JSON.parse(init.body) as unknown); } catch { body = init.body; }
  }
  return createHash('sha256').update(JSON.stringify([method, normalized.href, contentType ?? null, version, beta, body])).digest('hex');
}

function replay(file: string, signal: AbortSignal | null | undefined): Response {
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    const { headers, status, chunks } = responseSchema.parse(value);
    let i = 0;
    const body = chunks.length ? new ReadableStream<Uint8Array>({
      pull(controller) {
        if (signal?.aborted) { controller.error(new RouterError('aborted')); return; }
        if (i === chunks.length) controller.close();
        else controller.enqueue(Buffer.from(chunks[i++]!, 'base64'));
      },
    }) : null;
    return new Response(body, { status, headers: new Headers(Object.entries(headers)) });
  } catch { throw new RouterError('parse'); }
}

function credentials(url: string, init: RequestInit): Buffer[] {
  const headers = new Headers(init.headers);
  const target = new URL(url);
  const keys = secretHeaders.map((header) => headers.get(header)?.replace(/^Bearer\s+/iu, '') ?? '');
  keys.push(target.username, target.password);
  for (const [key, value] of target.searchParams) if (credentialQuery.test(key)) keys.push(value);
  return [...new Set(keys.flatMap((key) => key ? [key, encodeURIComponent(key), JSON.stringify(key).slice(1, -1)] : []))]
    .map((key) => Buffer.from(key, 'utf8'));
}

export interface CassetteOptions {
  dir?: string;
  /** An explicit replay never hits the network, even if the process was started in record mode. */
  mode?: 'replay' | 'passthrough';
  fetch?: ModelFetch;
}
export type CassetteFetch = ModelFetch & { flush(): Promise<void> };

/** Set WUYU_CASSETTE_MODE=record and WUYU_CASSETTE_DIR to capture. Never store request bodies/headers. */
export function createCassetteFetch(options: CassetteOptions = {}): CassetteFetch {
  const dir = options.dir ?? process.env.WUYU_CASSETTE_DIR;
  const mode = options.mode ?? (process.env.WUYU_CASSETTE_MODE === 'record' ? 'record' : dir ? 'replay' : 'passthrough');
  const upstream: ModelFetch = options.fetch ?? ((url, init) => fetch(url, init));
  if (mode !== 'passthrough' && !dir) throw new RouterError('param');
  const draining = new Set<Promise<void>>();

  const request: ModelFetch = async (url, init) => {
    const signal = init.signal ?? undefined;
    checkAbort(signal);
    if (mode === 'passthrough') return upstream(url, init);
    const file = join(dir!, requestHash(url, init) + '.json');
    if (mode === 'replay') return replay(file, signal);
    const secrets = credentials(url, init);
    const response = await upstream(url, init);
    checkAbort(signal);
    const headers: Recorded['headers'] = {};
    for (const key of safeHeaders) {
      const value = response.headers.get(key);
      if (value !== null && !secrets.some((secret) => Buffer.from(value).includes(secret))) headers[key] = value;
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    function add(chunk: Uint8Array): void {
      bytes += chunk.byteLength;
      if (bytes <= maxRecordBytes) chunks.push(Buffer.from(chunk));
      else chunks.length = 0;
    }
    function save(): void {
      if (signal?.aborted || bytes > maxRecordBytes || response.status < 200) return;
      const all = Buffer.concat(chunks);
      if (secrets.some((secret) => all.includes(secret))) return;
      const data: Recorded = { version: 1, status: response.status, headers, chunks: chunks.map((chunk) => chunk.toString('base64')) };
      const stage = file + '.' + randomUUID() + '.tmp';
      try {
        mkdirSync(dir!, { recursive: true });
        writeFileSync(stage, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
        renameSync(stage, file);
      } catch {
        try { rmSync(stage, { force: true }); } catch { /* No disk paths or response contents are logged. */ }
        throw new RouterError('parse');
      }
    }
    if (!response.body) { save(); return response; }
    const reader = response.body.getReader();
    let stopped = false;
    let released = false;
    const release = () => { if (!released) { released = true; reader.releaseLock(); } };
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const chunk = await abortable(reader.read(), signal);
          if (stopped) return;
          if (chunk.done) {
            save();
            controller.close();
            release();
          } else {
            add(chunk.value);
            controller.enqueue(chunk.value);
          }
        } catch (error) {
          if (stopped) return;
          void reader.cancel().catch(() => {});
          release();
          controller.error(error);
        }
      },
      cancel(reason) {
        stopped = true;
        if (reason !== responseComplete || signal?.aborted) {
          void reader.cancel().catch(() => {});
          release();
          return;
        }
        // Keep the original tail bytes (including CRLF split after the terminator).
        // An incomplete socket is not a recording. Never wait on it in the user stream.
        const tail = AbortSignal.timeout(1000);
        const tailSignal = signal ? AbortSignal.any([signal, tail]) : tail;
        const drain = async () => {
          try {
            for (;;) {
              const chunk = await abortable(reader.read(), tailSignal);
              if (chunk.done) { save(); return; }
              add(chunk.value);
            }
          } catch { void reader.cancel().catch(() => {}); }
          finally { release(); }
        };
        const pending = drain();
        draining.add(pending);
        void pending.then(() => draining.delete(pending));
      },
    }, { highWaterMark: 0 });
    return new Response(body, { status: response.status, headers: response.headers });
  };
  return Object.assign(request, { flush: async () => { await Promise.all(draining); } });
}
