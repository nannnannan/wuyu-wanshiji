import { afterEach, expect, it, vi } from 'vitest';
import { createRuntime } from '../apps/server/src/api/index.ts';
import { HOST_IS_LITTLE_ENDIAN, readVectorIndex, requestVector, VectorMatrix } from '../apps/server/src/domain/lore/read/index.ts';
import type { VectorQuery } from '../apps/server/src/domain/lore/read/index.ts';
import { createWorldVectorRecall } from '../apps/server/src/engine/gateway/index.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import type { DbNamedBindings, DbRow, DbValue, ReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import { ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { ModelFetch } from '../apps/server/src/infra/router/index.ts';
import { openFixture } from './context-fixture.ts';
import { fixtureWorld } from './s6-fixture.ts';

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

function unalignedVectorBytes(values: ArrayLike<number>, padBytes: number): Uint8Array {
  const byteLength = values.length * 4;
  const backing = new ArrayBuffer(padBytes + byteLength + 4);
  const view = new DataView(backing, padBytes, byteLength);
  for (let i = 0; i < values.length; i++) view.setFloat32(i * 4, values[i]!, true);
  const slice = new Uint8Array(backing, padBytes, byteLength);
  expect(slice.byteOffset % 4).toBe(padBytes % 4);
  return slice;
}

function mockVectorDb(dim: number, rows: readonly DbRow[], metaOverrides: Readonly<Record<string, string>> = {}): ReadonlyDb {
  const meta: Record<string, string> = {
    embedding_model: model,
    embedding_dim: String(dim),
    embedding_send_dim: '0',
    lore_revision: '1',
    ...metaOverrides,
  };
  const get = (sql: string, ...params: (DbValue | DbNamedBindings)[]): DbRow | undefined => {
    if (sql.includes('PRAGMA data_version')) return { data_version: 1 };
    if (sql.includes('FROM meta WHERE key = ?')) {
      const key = String(params[0] ?? '');
      return key in meta ? { value: meta[key]! } : undefined;
    }
    return undefined;
  };
  const all = (sql: string, ..._params: (DbValue | DbNamedBindings)[]): DbRow[] => {
    if (sql.includes('FROM meta WHERE key IN')) {
      return Object.entries(meta).map(([key, value]) => ({ key, value }));
    }
    if (sql.includes('FROM lore_embeddings')) return [...rows];
    return [];
  };
  return {
    access: 'read',
    prepare: (sql: string) => ({ get: (...p: (DbValue | DbNamedBindings)[]) => get(sql, ...p), all: (...p: (DbValue | DbNamedBindings)[]) => all(sql, ...p) }),
    get: (sql: string, ...p: DbValue[]) => get(sql, ...p),
    all: (sql: string, ...p: DbValue[]) => all(sql, ...p),
    close: () => {},
  };
}

it('decodes unaligned little-endian blobs and big-endian fallback identically across 320-d tail-pruned topK', () => {
  expect(typeof HOST_IS_LITTLE_ENDIAN).toBe('boolean');
  const dim = 320; // >= 256 so prefix (216) < dim (320) and Cauchy-Schwarz tailNorms are active.
  const exactUnit = Float32Array.from({ length: dim }, (_, i) => (i === 0 ? 0.6 : i === 319 ? 0.8 : 0));
  const nearUnitTailOnly = new Float32Array(dim);
  nearUnitTailOnly[300] = 0.6 * (1 + 4e-6);
  nearUnitTailOnly[301] = 0.8 * (1 + 4e-6);
  const scaled = Float32Array.from({ length: dim }, (_, i) => (i === 0 ? 15 : i === 300 ? 20 : 0)); // norm = 25 -> [0.6, ..., 0.8]
  const orthogonal = Float32Array.from({ length: dim }, (_, i) => (i === 10 ? 3 : i === 280 ? 4 : 0));

  // UTF-8 byte order puts U+FF00 before U+1F600, whereas UTF-16 compareText puts U+1F600 (0xD83D) before U+FF00.
  const inputRows: Array<{ id: string; values: Float32Array; pad: number }> = [
    { id: 'item.\uFF00.bmp', values: exactUnit, pad: 1 },
    { id: 'item.\u{1F600}. astral', values: nearUnitTailOnly, pad: 2 },
    { id: 'item.scaled', values: scaled, pad: 3 },
    { id: 'item.ortho', values: orthogonal, pad: 4 },
  ];

  const dbRows: DbRow[] = inputRows.map(({ id, values, pad }) => ({
    entry_id: id,
    vec: unalignedVectorBytes(values, pad),
  }));
  const db = mockVectorDb(dim, dbRows);

  const leIndex = readVectorIndex(db, { littleEndianHost: true })!;
  const beIndex = readVectorIndex(db, { littleEndianHost: false })!;
  const refMatrix = new VectorMatrix(inputRows.map(({ id, values }) => ({ id, values })), dim);

  const leIds: string[] = [];
  const beIds: string[] = [];
  const refIds: string[] = [];
  const leMask = leIndex.matrix.mask((id) => { leIds.push(id); return true; });
  const beMask = beIndex.matrix.mask((id) => { beIds.push(id); return true; });
  const refMask = refMatrix.mask((id) => { refIds.push(id); return true; });

  expect(leIds).toEqual(refIds);
  expect(beIds).toEqual(refIds);
  expect(leIds).toEqual(['item.ortho', 'item.scaled', 'item.\u{1F600}. astral', 'item.\uFF00.bmp']);

  // Tail-only query: prefix dot product is 0, so accurate tailNorms are required not to prune valid hits!
  const tailQuery = new Float32Array(dim);
  tailQuery[300] = 0.6;
  tailQuery[301] = 0.8;
  tailQuery[319] = 0.5;

  const leHits = leIndex.matrix.topK(tailQuery, leMask, 4, 0.2);
  const beHits = beIndex.matrix.topK(tailQuery, beMask, 4, 0.2);
  const refHits = refMatrix.topK(tailQuery, refMask, 4, 0.2);

  expect(leHits).toEqual(beHits);
  expect(leHits.map((h) => h.id)).toEqual(refHits.map((h) => h.id));
  for (let i = 0; i < leHits.length; i++) {
    expect(leHits[i]!.raw).toBeCloseTo(refHits[i]!.raw, 5);
  }
  expect(leHits[0]!.id).toBe('item.\u{1F600}. astral');
});

it('enforces NaN, Infinity, zero-norm, dimension, byte-length and duplicate-ID checks without relaxation', () => {
  const dim = 320;
  expect(() => new VectorMatrix([], 0)).toThrow('Invalid embedding dimension');
  expect(() => new VectorMatrix([], Number.NaN)).toThrow('Invalid embedding dimension');
  expect(() => new VectorMatrix([{ id: 'dup', values: [1, 0] }, { id: 'a', values: [1, 0] }, { id: 'dup', values: [0, 1] }], 2))
    .toThrow('Duplicate embedding ID');
  expect(() => new VectorMatrix([{ id: 'mismatch', values: [1, 0, 0] }], 2)).toThrow('Embedding dimension mismatch');
  expect(() => new VectorMatrix([{ id: 'zero', values: new Float32Array(dim) }], dim)).toThrow('Invalid embedding norm');
  expect(() => new VectorMatrix([{ id: 'neg-zero', values: [-0, -0] }], 2)).toThrow('Invalid embedding norm');

  for (const [label, index, badValue] of [
    ['head-nan', 0, Number.NaN],
    ['tail-nan', 310, Number.NaN],
    ['head-inf', 4, Number.POSITIVE_INFINITY],
    ['tail-neg-inf', 319, Number.NEGATIVE_INFINITY],
  ] as const) {
    const arr = new Float32Array(dim);
    arr[1] = 1;
    arr[index] = badValue;
    expect(() => new VectorMatrix([{ id: label, values: arr }], dim)).toThrow('Invalid embedding norm');
  }

  // Plain number[] with tiny Float64 magnitude normalizes cleanly before Float32 conversion.
  const tinyMatrix = new VectorMatrix([{ id: 'tiny', values: [1e-100, 0] }], 2);
  expect(tinyMatrix.topK([1, 0], tinyMatrix.mask(() => true))).toEqual([{ id: 'tiny', raw: 1 }]);

  const good = new Float32Array(dim);
  good[290] = 1;
  const tailNan = new Float32Array(dim);
  tailNan[0] = 1;
  tailNan[305] = Number.NaN;
  const tailInf = new Float32Array(dim);
  tailInf[315] = Number.NEGATIVE_INFINITY;
  const zero = new Float32Array(dim);

  const mixedDb = mockVectorDb(dim, [
    { entry_id: 'bad.nan', vec: unalignedVectorBytes(tailNan, 1) },
    { entry_id: 'bad.inf', vec: unalignedVectorBytes(tailInf, 2) },
    { entry_id: 'bad.zero', vec: unalignedVectorBytes(zero, 3) },
    { entry_id: 'bad.short', vec: new Uint8Array(dim * 4 - 2) },
    { entry_id: 'bad.type', vec: 'not-bytes' },
    { entry_id: 123, vec: unalignedVectorBytes(good, 1) },
    { entry_id: 'good.one', vec: unalignedVectorBytes(good, 3) },
  ]);
  const loaded = readVectorIndex(mixedDb, { littleEndianHost: true })!;
  expect(loaded.matrix.topK(good, loaded.matrix.mask(() => true))).toEqual([{ id: 'good.one', raw: 1 }]);

  // Duplicate among valid rows must still throw, whereas a skipped bad row with the same ID does not mask a single valid row.
  const dupDb = mockVectorDb(dim, [
    { entry_id: 'dup.id', vec: unalignedVectorBytes(good, 1) },
    { entry_id: 'dup.id', vec: unalignedVectorBytes(good, 2) },
  ]);
  expect(() => readVectorIndex(dupDb, { littleEndianHost: true })).toThrow('Duplicate embedding ID');
  expect(() => readVectorIndex(dupDb, { littleEndianHost: false })).toThrow('Duplicate embedding ID');

  const allBadDb = mockVectorDb(dim, [{ entry_id: 'only.nan', vec: unalignedVectorBytes(tailNan, 1) }]);
  expect(() => readVectorIndex(allBadDb)).toThrow('No usable stored embeddings');
  expect(readVectorIndex(mockVectorDb(dim, []))).toBeUndefined();
});

it('prewarms world vectors at startup non-fatally while preserving revision/data_version reload and requestVector timeouts', async () => {
  const fixture = openFixture();
  try {
    vectors(fixture.file, [['test.vec', model, [0.8, 0.6]]]);
    let embeddingReads = 0;
    const spiedDb: ReadonlyDb = {
      ...fixture.db,
      all(sql: string, ...params: DbValue[]) {
        if (sql.includes('FROM lore_embeddings')) embeddingReads++;
        return fixture.db.all(sql, ...params);
      },
    };
    const fetch = vi.fn<ModelFetch>(async () => Response.json({ data: [{ embedding: [1, 0] }] }));
    const router = new ModelRouter({ fetch, channels: [channel] });

    // Default warmup=false remains lazy.
    const lazyRecall = createWorldVectorRecall(spiedDb, router);
    expect(embeddingReads).toBe(0);
    expect((await lazyRecall(query, fixture.view)).status).toBe('ok');
    expect(embeddingReads).toBe(1);

    // warmup=true loads the vector index during construction so Turn 1 never pays cold-load I/O inside requestVector.
    embeddingReads = 0;
    const warmRecall = createWorldVectorRecall(spiedDb, router, undefined, { warmup: true });
    expect(embeddingReads).toBe(1);
    const firstTurn = await requestVector(warmRecall, query, fixture.view, 50);
    expect(firstTurn.status).toBe('ok');
    expect(firstTurn.hits[0]?.id).toBe('test.vec');
    expect(firstTurn.hits[0]?.raw).toBeCloseTo(0.8);
    expect(embeddingReads).toBe(1);

    // PRAGMA data_version change reloads automatically.
    vectors(fixture.file, [['test.vec', model, [0.6, 0.8]]]);
    const reloadedByDataVersion = await warmRecall({ ...query, text: '另一句询问' }, fixture.view);
    expect(reloadedByDataVersion.status).toBe('ok');
    expect(reloadedByDataVersion.hits[0]?.raw).toBeCloseTo(0.6);
    expect(embeddingReads).toBe(2);

    // view.revision change also reloads automatically.
    const bumpedView = Object.create(fixture.view, { revision: { value: fixture.view.revision + 1 } }) as typeof fixture.view;
    const reloadedByRevision = await warmRecall({ ...query, text: '第三句询问' }, bumpedView);
    expect(reloadedByRevision.status).toBe('ok');
    expect(embeddingReads).toBe(3);

    // Pre-aborted signal skips warmup completely and returns unavailable.
    embeddingReads = 0;
    const abortedRecall = createWorldVectorRecall(spiedDb, router, AbortSignal.abort(), { warmup: true });
    expect(embeddingReads).toBe(0);
    expect(await abortedRecall(query, fixture.view)).toEqual({ status: 'unavailable', hits: [] });

    // Non-fatal warmup when metadata or DB is corrupt, and recovery once repaired.
    const badMetaDb = openWritableDb(fixture.file);
    try {
      badMetaDb.run("UPDATE meta SET value = 'corrupt' WHERE key = 'embedding_dim'");
    } finally { badMetaDb.close(); }
    const degradedRecall = createWorldVectorRecall(spiedDb, router, undefined, { warmup: true });
    expect(await degradedRecall(query, fixture.view)).toEqual({ status: 'unavailable', hits: [] });
    vectors(fixture.file, [['test.vec', model, [1, 0]]]);
    expect((await degradedRecall({ ...query, text: '恢复后再问' }, fixture.view)).status).toBe('ok');

    // Throwing DB during warmup is strictly non-fatal.
    const brokenDb: ReadonlyDb = {
      access: 'read',
      prepare: () => { throw new Error('broken db'); },
      get: () => { throw new Error('broken db'); },
      all: () => { throw new Error('broken db'); },
      close: () => {},
    };
    const brokenRecall = createWorldVectorRecall(brokenDb, router, undefined, { warmup: true });
    expect(await brokenRecall(query, fixture.view)).toEqual({ status: 'unavailable', hits: [] });
  } finally { fixture.close(); }
});

it('boots createRuntime non-fatally even when world embedding metadata is corrupt', async () => {
  const world = fixtureWorld(false);
  try {
    const db = openWritableDb(world.file);
    try {
      db.run("UPDATE meta SET value = 'corrupt-dim' WHERE key = 'embedding_dim'");
    } finally { db.close(); }
    const runtime = createRuntime({ dataDirectory: world.path, dev: true });
    try {
      const res = await runtime.app.request('/api/saves');
      expect(res.status).toBe(200);
    } finally { runtime.close(); }
  } finally { world.cleanup(); }
});

it('shares exact cosine work without sharing masks, IDs, tie ordering or results between queries', () => {
  const dim = 320;
  const axis = (index: number) => {
    const values = new Float32Array(dim);
    values[index] = 1;
    return values;
  };
  const a = axis(0), b = axis(dim - 1);
  const close = a.slice();
  close[dim - 1] = 0.001;
  close[0] = Math.sqrt(1 - close[dim - 1]! ** 2);
  const rows = [a, b, a.slice(), b.slice(), close, a.slice()].map((values, i) => ({ id: 'row' + i, values }));
  const packed = VectorMatrix.fromLittleEndianRecords(rows.map(({ id, values }) =>
    ({ entry_id: id, vec: new Uint8Array(values.buffer) })), dim)!;
  for (const matrix of [new VectorMatrix(rows, dim), packed]) {
    const all = matrix.mask(() => true);
    const subset = matrix.mask((id) => !['row0','row1'].includes(id));
    expect(matrix.topK(a, all, 2)).toEqual([{id:'row0',raw:1},{id:'row2',raw:1}]);
    expect(matrix.topK(b, subset)).toEqual([{id:'row3',raw:1}]);
    expect(matrix.topK(a, subset).map((r) => r.id)).toEqual(['row2','row5','row4']);
    expect(matrix.topK(b, all, 6, 0).find((r) => r.id === 'row4')!.raw).toBeCloseTo(0.001, 6);
    expect(matrix.topK(b, all, 6, 0).find((r) => r.id === 'row2')!.raw).toBe(0);
  }
});
