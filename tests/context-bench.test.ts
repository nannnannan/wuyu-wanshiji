import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';
import { activate } from '../apps/server/src/context/activate/index.ts';
import { goldenBundle, makeReq, makeSnap, openFixture, rumor } from './context-fixture.ts';

it('activates over 10,000 SQLite lore rows at p95 < 20 ms without vectors', { timeout: 90_000 }, async () => {
  const size = 10_000;
  const entries = [...goldenBundle.entries, ...Array.from({ length: size - goldenBundle.entries.length }, (_, i) => {
    const name = '谱签' + String(i).padStart(5, '0');
    return rumor('bench.' + i, name, {
      keys: [{ key: name, kind: 'primary' }, { key: '墨记' + String(i).padStart(5, '0'), kind: 'alias' }],
      content_core: '校验索引样本 ' + name + '。' + (i % 11 === 0 ? '水岸签记。' : '此项供后续核对。'),
      region: i % 7 === 0 ? 'beihai' : 'dongcang',
    });
  })];
  const setup = performance.now();
  const world = openFixture({ ...goldenBundle, entries });
  try {
    const setupMs = performance.now() - setup;
    expect(world.db.get('SELECT count(*) AS n FROM lore_entries')?.n).toBe(size);
    const snap = makeSnap(world.index.revision);
    const searches = [
      { input: '寒灯', id: 'test.two', channel: 'keyword' },
      { input: '无声铃', id: 'test.fts', channel: 'fts' },
      { input: '药炉', id: 'test.rel_target', channel: 'relation' },
      { input: '启卷', id: 'test.rec_late', channel: 'recursion' },
      { input: '墨记01472', id: 'bench.1472', channel: 'keyword' },
      { input: '旧掌柜，聚气丹怎么炼？', id: 'test.three', channel: 'keyword' },
      { input: '水岸签记，顺路看看寒灯。', id: 'test.two', channel: 'keyword' },
    ] as const;
    const requests = searches.map(({ input }) => makeReq(snap, input));
    for (let i = 0; i < 35; i++) {
      const result = await activate(requests[i % requests.length]!, snap, world.view);
      const { id, channel } = searches[i % searches.length]!;
      expect(result.ranked.find((row) => row.id === id)?.hits.some((hit) => hit.channel === channel)).toBe(true);
      expect(result.vector).toBe('disabled');
    }
    const samples: number[] = [];
    for (let i = 0; i < 280; i++) {
      const from = performance.now();
      await activate(requests[i % requests.length]!, snap, world.view);
      samples.push(performance.now() - from);
    }
    samples.sort((a, b) => a - b);
    const p95 = samples[Math.ceil(0.95 * samples.length) - 1]!;
    const p50 = samples[Math.ceil(0.5 * samples.length) - 1]!;
    console.info('[lore benchmark] rows=%d n=%d p50=%sms p95=%sms setup=%sms (vector off)',
      size, samples.length, p50.toFixed(3), p95.toFixed(3), setupMs.toFixed(1));
    expect(p95).toBeLessThan(20);
  } finally { world.close(); }
});
