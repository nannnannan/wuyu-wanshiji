import { join } from 'node:path';
import { expect } from 'vitest';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import { API_CONTRACTS, ApiErrorSchema, GlobalStreamEventSchema, TurnStreamEventSchema } from '../packages/shared/src/index.ts';
import type { ApiEndpoint, ApiResponse } from '../packages/shared/src/index.ts';
import { rumor } from './context-fixture.ts';
import { makeBundle, npcId, tempDirectory } from './helpers.ts';

export const worldVectorId = 'aroma.dongcang.vector';
export const worldVectorText = '临潮风里的芷木香只有后廊能闻见。';
export const worldVectorSummary = '临潮的芷木香是旧渡后廊独有的气味。';
export const fixtureEmbedding = 'fixture-embed';
export const fixtureChat = 'gpt-4.1-mini';
export const fixtureUrl = 'https://s6.fixture.invalid/v1';
export const character = { name: '归舟', originRegion: 'dongcang', obsession: '为旧渡的行人留灯' } as const;

export function fixtureWorld(vector = false) {
  const temp = tempDirectory();
  const file = join(temp.path, 'world_master.db');
  try {
    const bundle = makeBundle();
    bundle.entries.push(rumor(worldVectorId, '临潮香', {
      activation: 'vector_only', importance: 'A', content_core: worldVectorText, summary_compact: worldVectorSummary,
    }));
    seedWorldMaster(file, bundle);
    if (vector) {
      const db = openWritableDb(file);
      try {
        db.transaction(() => {
          db.run("UPDATE meta SET value = ? WHERE key = 'embedding_model'", fixtureEmbedding);
          db.run("UPDATE meta SET value = '2' WHERE key = 'embedding_dim'");
          const bytes = new ArrayBuffer(8);
          new DataView(bytes).setFloat32(0, 1, true);
          db.run('INSERT INTO lore_embeddings VALUES (?, ?, 2, ?, ?)', worldVectorId, fixtureEmbedding,
            'fixture-hash', new Uint8Array(bytes));
        });
      } finally { db.close(); }
    }
    return { ...temp, file, bundle };
  } catch (error) { temp.cleanup(); throw error; }
}

export function json(method: string, value: unknown, headers?: HeadersInit): RequestInit {
  const typed = new Headers(headers);
  typed.set('Content-Type', 'application/json');
  return { method, headers: typed, body: JSON.stringify(value) };
}

export async function decoded<E extends ApiEndpoint>(response: Response, key: E): Promise<ApiResponse<E>> {
  expect(response.ok, response.ok ? undefined : await response.clone().text()).toBe(true);
  expect(response.headers.get('cache-control')).toContain('no-store');
  return API_CONTRACTS[key].response.parse(await response.json()) as ApiResponse<E>;
}

export async function rejected(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toContain('no-store');
  const error = ApiErrorSchema.parse(await response.json());
  expect(error.code).toBe(code);
  return error;
}

function frames(text: string): unknown[] {
  return text.split(/\r?\n\r?\n/u).flatMap((block) => {
    const pairs = Object.fromEntries(block.split(/\r?\n/u).map((line) => {
      const colon = line.indexOf(':');
      return [line.slice(0, colon), line.slice(colon + 1).replace(/^ /u, '')];
    }));
    if (!pairs.event) return [];
    return [{ event: pairs.event, ...(pairs.id === undefined ? {} : { id: pairs.id }), data: JSON.parse(pairs.data!) as unknown }];
  });
}

export async function turnEvents(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toMatch(/^text\/event-stream/u);
  expect(response.headers.get('cache-control')).toContain('no-store');
  return frames(await response.text()).map((raw) => TurnStreamEventSchema.parse(raw));
}

type Reader = ReadableStreamDefaultReader<Uint8Array>;
async function nextFrame(reader: Reader) {
  const next = await reader.read();
  expect(next.done).toBe(false);
  return frames(new TextDecoder().decode(next.value))[0];
}

export async function nextTurn(reader: Reader) { return TurnStreamEventSchema.parse(await nextFrame(reader)); }
export async function nextGlobal(reader: Reader) { return GlobalStreamEventSchema.parse(await nextFrame(reader)); }

const encoder = new TextEncoder();
const packet = (data: unknown) => encoder.encode('data: ' + JSON.stringify(data) + '\n\n');
export function providerStream() {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const response = new Response(new ReadableStream<Uint8Array>({
    start(value) { controller = value; },
    cancel() { controller = undefined; },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
  return {
    response,
    token(content: string) { controller?.enqueue(packet({ choices: [{ index: 0, delta: { content }, finish_reason: null }] })); },
    done() {
      controller?.enqueue(packet({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 82, completion_tokens: 15 } }));
      controller?.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller?.close();
      controller = undefined;
    },
  };
}

export function prose(content: string): Response {
  const stream = providerStream();
  stream.token(content);
  stream.done();
  return stream.response;
}

export function modelJson(data: unknown): Response {
  return Response.json({ choices: [{ message: { content: JSON.stringify(data) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 100, completion_tokens: 20 } });
}

// New foreground window replies use the same offline gateway as the S6 narration fixtures.
export function frontModelJson(name: string | undefined, picks: readonly string[] = []): Response | undefined {
  switch (name) {
    case 'lore_picks': return modelJson({ picks: picks.map((id) => ({ id, granularity: 3, relevance: 0.9, why: '现场线索' })) });
    case 'undercurrent': return modelJson({ hint: null, sourceIds: [], unlockSuggest: [], arcClues: [] });
    case 'recall': return modelJson({ callbacks: [], continuity: [] });
    case 'scene_ambience': return modelJson({ sensory: '旧渡轻风。', crowd: '', weather: '', rumors: [], offstage: [] });
    case 'npc_intent': return modelJson({ npcId, stance: '照应', desire: '问候', beat: '留话头', emotion: '温和', withhold: [] });
    default: return undefined;
  }
}
