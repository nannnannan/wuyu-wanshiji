import { join } from 'node:path';
import type { ProviderKind } from '../packages/shared/src/index.ts';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import type { ModelCall, ModelSpec, Usage } from '../apps/server/src/infra/router/index.ts';

export const probeFixtureDir = join(WORKSPACE_ROOT, 'tests', 'fixtures', 'router', 'probe');
export const targets = {
  openai_compat: { channel: 'openai', kind: 'openai_compat', baseUrl: 'https://openai.fixture.invalid/v1', model: 'gpt-4o-mini' },
  gemini: { channel: 'gemini', kind: 'gemini', baseUrl: 'https://gemini.fixture.invalid/v1beta', model: 'gemini-2.5-flash' },
  anthropic: { channel: 'anthropic', kind: 'anthropic', baseUrl: 'https://anthropic.fixture.invalid/v1', model: 'claude-sonnet-4-6' },
} satisfies Record<Exclude<ProviderKind, 'openai_responses'>, ModelSpec>;

export const textCall: ModelCall = {
  role: 'narrator', output: { type: 'text' }, messages: [{ kind: 'turn', role: 'user', text: '夜里去渡口。' }],
  stream: true, maxOutputTokens: 64, priority: 0,
};
export const probeCall: ModelCall = {
  ...textCall, messages: [{ kind: 'turn', role: 'user', text: '请只回复“通道就绪”。' }], maxOutputTokens: undefined, priority: 1,
  sampling: { temperature: 0.3, topP: 0.8, topK: 16 },
};

export const textPieces = ['通道就绪，', '五域𠮷灯🐉。'] as const;
export const expectedUsage: Record<keyof typeof targets, Usage> = {
  openai_compat: { inputTokens: 1280, outputTokens: 11, cacheReadTokens: 1024, cacheWriteTokens: 0 },
  gemini: { inputTokens: 1200, outputTokens: 9, cacheReadTokens: 1024, cacheWriteTokens: 0 },
  anthropic: { inputTokens: 1536, outputTokens: 12, cacheReadTokens: 1024, cacheWriteTokens: 384 },
};
export const sseHeaders = { 'content-type': 'text/event-stream' };
export const sseData = (json: unknown, newline = '\n'): string => 'data: ' + JSON.stringify(json) + newline + newline;
export const sseEvent = (event: string, json: Record<string, unknown> = {}, newline = '\r\n'): string =>
  'event: ' + event + newline + sseData({ type: event, ...json }, newline);

export function chunksFrom(bytes: Uint8Array, sizes: readonly number[]): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  for (let i = 0, offset = 0; offset < bytes.length; i++) {
    const next = offset + (sizes[i % sizes.length] ?? 1);
    chunks.push(bytes.slice(offset, next));
    offset = next;
  }
  return chunks;
}

export function streamOf(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i === chunks.length) controller.close();
      else controller.enqueue(chunks[i++]!);
    },
  }, { highWaterMark: 0 });
}

export async function collect<T>(events: AsyncIterable<T>): Promise<T[]> {
  const values: T[] = [];
  for await (const event of events) values.push(event);
  return values;
}

export function sseResponse(source: string, sizes: readonly number[] = [50_000]): Response {
  return new Response(streamOf(chunksFrom(Buffer.from(source), sizes)), { headers: sseHeaders });
}

export function openaiFrame(text: string): string {
  return sseData({ choices: [{ index: 0, delta: { content: text }, finish_reason: null }] });
}
export const openaiStop = (reason = 'stop') =>
  sseData({ choices: [{ index: 0, delta: {}, finish_reason: reason }] }) + 'data: [DONE]\n\n';
export const openaiText = (text: string): Response => sseResponse(openaiFrame(text) + openaiStop());
export const openaiJson = (text: string, reason = 'stop') => Response.json({
  choices: [{ message: { role: 'assistant', content: text }, finish_reason: reason }],
});

// Synthetic traces based on the provider protocols. No credentials or real chat history.
export const probeSse: Record<keyof typeof targets, string> = {
  openai_compat: '\uFEFF: fixture keepalive\r\n\r\n'
    + 'event: message\r\ndata: {"choices":[\r\ndata: {"index":0,"delta":{"content":"' + textPieces[0] + '"}}]}\r\n\r\n'
    + openaiFrame(textPieces[1])
    + sseData({ choices: [{ delta: {}, finish_reason: 'stop' }] }, '\r\n')
    + sseData({ choices: [], usage: { prompt_tokens: 1280, completion_tokens: 11, prompt_tokens_details: { cached_tokens: 1024 } } })
    + 'data: [DONE]\r\n\r\n',
  gemini: ': fixture\n\n'
    + sseData({
      candidates: [{ content: { role: 'model', parts: [{ text: '内部推理', thought: true }, { text: textPieces[0] }] } }],
      usageMetadata: { promptTokenCount: 1200, cachedContentTokenCount: 1024 },
    })
    + sseData({ candidates: [{ content: { role: 'model', parts: [{ text: textPieces[1] }] }, finishReason: 'STOP' }],
      usageMetadata: { candidatesTokenCount: 7, thoughtsTokenCount: 2 } }, '\r\n'),
  anthropic: sseEvent('message_start', { message: { content: [], usage: {
    input_tokens: 128, output_tokens: 1, cache_read_input_tokens: 1024, cache_creation_input_tokens: 384,
  } } })
    + sseEvent('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    + sseEvent('content_block_delta', { index: 0, delta: { type: 'text_delta', text: textPieces[0] } }, '\n')
    + sseEvent('ping')
    + sseEvent('content_block_delta', { index: 0, delta: { type: 'text_delta', text: textPieces[1] } })
    + sseEvent('content_block_stop', { index: 0 })
    + sseEvent('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 12 } }, '\n')
    + sseEvent('message_stop'),
};
