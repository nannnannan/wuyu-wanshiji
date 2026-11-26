import { afterEach, expect, it, vi } from 'vitest';
import { readVectorIndex } from '../apps/server/src/domain/lore/read/index.ts';
import type { VectorQuery } from '../apps/server/src/domain/lore/read/index.ts';
import { createWorldVectorRecall } from '../apps/server/src/engine/gateway/index.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import { ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { ModelFetch } from '../apps/server/src/infra/router/index.ts';
import { openFixture } from './context-fixture.ts';

const model = 'fixture-embed';
const baseUrl = 'https://embedding.fixture.invalid/v1';
const query: VectorQuery = { text: '晚风拂过盏沿', region: 'dongcang', visibility: 0, profile: 'narrator' };
const channel = { id: 'embed', kind: 'openai_compat' as const, baseUrl, models: [model] };

function vectorBytes(values: readonly number[]): Uint8Array {
  const bytes = new ArrayBuffer(values.length * 4);
  const view = new DataView(bytes);
  values.forEach((value, index) => view.setFloat32(index * 4, value, true));
  return new Uint8Array(bytes);
}

function vectors(file: string, rows: readonly [string, string, number[]][]) {
  const db = openWritableDb(file);
  try {
    db.transaction(() => {
      db.run("UPDATE meta SET value = ? WHERE key = 'embedding_model'", model);
      db.run("UPDATE meta SET value = '2' WHERE key = 'embedding_dim'");
      db.run('DELETE FROM lore_embeddings');
      for (const [id, rowModel, values] of rows) db.run('INSERT INTO lore_embeddings VALUES (?, ?, ?, ?, ?)',
        id, rowModel, values.length, 'hash-public-text', vectorBytes(values));
    });
  } finally { db.close(); }
}

afterEach(() => vi.useRealTimers());

it('loads only little-endian Float32 vectors for the world model and masks region, realm and profile', async () => {
  const fixture = openFixture();
  try {
    vectors(fixture.file, [
      ['test.vec', model, [0.8, 0.6]], ['test.foreign', model, [1, 0]], ['test.high', model, [1, 0]],
      ['test.profile', model, [1, 0]], ['test.two', 'another-model', [1, 0]],
      ['test.fts', model, [1, 0, 0]], ['test.delay', model, [NaN, 0]],
    ]);
    expect(readVectorIndex(fixture.db)?.matrix.dimension).toBe(2);
    const fetch = vi.fn<ModelFetch>(async (url, init) => {
      expect(url).toBe(baseUrl + '/embeddings');
      expect(JSON.parse(String(init.body))).toEqual({ model, input: query.text });
      return Response.json({ data: [{ embedding: [4, 0] }] });
    });
    const router = new ModelRouter({ fetch, channels: [
      { id: 'chat-only', kind: 'anthropic', apiKey: 'not-an-embedding-channel', models: [model] },
      { ...channel, id: 'unset-ref', apiKeyRef: 'env:WUYU_S6_EMBED_MISSING_KEY' },
      channel,
    ] });
    const recall = createWorldVectorRecall(fixture.db, router);
    const result = await recall(query, fixture.view);
    expect(result.status).toBe('ok');
    expect(result.hits.map(({ id }) => id)).toEqual(['test.vec']);
    expect(result.hits[0]?.raw).toBeCloseTo(0.8);
    expect(await recall(query, fixture.view)).toEqual(result);
    expect(fetch).toHaveBeenCalledTimes(1);

    vectors(fixture.file, [['test.foreign', model, [1, 0]]]);
    expect(await recall(query, fixture.view)).toEqual({ status: 'ok', hits: [] });
    expect(fetch).toHaveBeenCalledTimes(1); // No eligible rows left to score. No provider call.
  } finally { fixture.close(); }
});

it('disables a missing model or channel and falls back on malformed or dimension-mismatched responses', async () => {
  const fixture = openFixture();
  try {
    const fetch = vi.fn<ModelFetch>(async () => Response.json({ data: [{ embedding: [1, 0, 0] }] }));
    const router = new ModelRouter({ fetch });
    const recall = createWorldVectorRecall(fixture.db, router);
    const disabled = { status: 'disabled', hits: [] };
    const unavailable = { status: 'unavailable', hits: [] };
    expect(await recall(query, fixture.view)).toEqual(disabled);
    vectors(fixture.file, [['test.vec', model, [1, 0]]]);
    expect(await recall(query, fixture.view)).toEqual(disabled);
    expect(fetch).not.toHaveBeenCalled();
    router.updateSettings({ channels: [channel] });
    expect(await recall(query, fixture.view)).toEqual(unavailable);
    expect(fetch).toHaveBeenCalledTimes(1);
    vectors(fixture.file, [['test.vec', model, [Infinity, 0]]]);
    expect(await recall(query, fixture.view)).toEqual(unavailable);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally { fixture.close(); }
});

it('aborts a stalled embeddings call at 600 ms and ignores a late upstream reply', async () => {
  vi.useFakeTimers();
  const fixture = openFixture();
  try {
    vectors(fixture.file, [['test.vec', model, [1, 0]]]);
    let pendingSignal: AbortSignal | null | undefined;
    let lateReply: (response: Response) => void = () => {};
    const fetch = vi.fn<ModelFetch>((_url, init) => {
      pendingSignal = init.signal;
      return new Promise((resolve) => { lateReply = resolve; });
    });
    const router = new ModelRouter({ fetch, channels: [channel] });
    const recall = createWorldVectorRecall(fixture.db, router);
    const pending = recall(query, fixture.view);
    await vi.advanceTimersByTimeAsync(599);
    expect(pendingSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(pendingSignal?.aborted).toBe(true);
    expect(await pending).toEqual({ status: 'timeout', hits: [] });
    lateReply(Response.json({ data: [{ embedding: [1, 0] }] }));
    expect(await recall(query, fixture.view)).toEqual({ status: 'timeout', hits: [] });
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally { fixture.close(); }
});
