import { join } from 'node:path';
import { expect, it } from 'vitest';
import { runLorePacks, runLorePacksCli } from '../apps/server/src/cli/lore-packs.ts';
import { runWorldBuild, validatePacks } from '../apps/server/src/domain/lore/repository.ts';
import { openWorldMasterReadonly } from '../apps/server/src/infra/db/read/index.ts';
import { LORE_PACK_BATCHES, MilestoneSchema } from '../packages/shared/src/index.ts';
import { bundle, lab, makeEntry, privateFront, shard } from './fixtures/lore-packs/validation.ts';

it('measures merge, index, gates and assembly at 21,140 synthetic entries plus the actual 262 canon rows', { timeout: 180_000 }, async () => {
  const f = lab();
  try {
    const scale = process.env.CI ? 2 : 1;
    const count = 21_140;
    let total = 0;
    let b21 = 0;
    let maxMerge = 0;
    let shardProbe = '';
    for (const spec of LORE_PACK_BATCHES) {
      const code = spec.code;
      f.tune(code, { shardSize: spec.shardSize });
      let i = 0;
      const parts = [];
      for (const milestone of MilestoneSchema.options) {
        const stage = spec.milestones[milestone];
        for (let j = 0; j < stage.shards; j++) {
          const size = Math.floor((j + 1) * stage.entries / stage.shards) - Math.floor(j * stage.entries / stage.shards);
          const entries = Array.from({ length: size }, () => {
            total++;
            i++;
            const region = spec.fixed?.region ?? (code === 'B07' || code === 'B08' || spec.regionQuotaEnforced ? 'dongcang' : 'global');
            const title = '合成量测记录' + code.slice(1) + '号' + i;
            return makeEntry(code, i, { id: spec.idPrefix + '.' + region + '.bench_' + i, title, region,
              content_core: '公开检索只使用当前编号。' + title + '。该内容仅作为合成负载。',
              keys: total % 2 === 0 ? [{ key: title, kind: 'primary' }] : [],
              ...(total % 21 === 0 ? { content_secret: '这份样本封存**暗页测' + total + '签**，不随表层一起输出。', secret_gate: privateFront } : {}),
            });
          });
          parts.push(shard(parts.length + 1, milestone, bundle(entries)));
        }
      }
      const where = f.build(code, parts, { merged: false });
      const before = performance.now();
      const merged = runLorePacks(['merge', '--batch', code, '--sync-meta'], f.files);
      const ms = performance.now() - before;
      maxMerge = Math.max(maxMerge, ms);
      if (code === 'B21') {
        expect(merged).toMatchObject({ entries: 2_450, shards: 56 });
        b21 = ms;
        shardProbe = where.shardPaths.at(-1)!;
      }
    }
    expect(total).toBe(count);
    let start = performance.now();
    const indexed = runLorePacks(['index'], f.files);
    const indexMs = performance.now() - start;
    expect(indexed).toMatchObject({ entries: count + 262, batches: 24, bound: 0 });

    start = performance.now();
    const firstFive = validatePacks({ ...f.files, gates: [1, 2, 3, 4, 5] });
    const gateMs = performance.now() - start;
    const gateMaxRssMiB = process.resourceUsage().maxRSS / 1024;
    expect(firstFive.issues.filter(({ severity }) => severity === 'error').slice(0, 5)).toEqual([]);
    expect(firstFive.stats).toMatchObject({ entries: count, batches: 24 });

    start = performance.now();
    const all = await runLorePacksCli(['validate', '--all', '--json'], f.files);
    const fullMs = performance.now() - start;
    if (!('gates' in all)) throw new Error('Expected six gates');
    expect(all.issues.filter(({ severity }) => severity === 'error').slice(0, 5)).toEqual([]);
    expect(all.gates.map(({ gate, ok }) => [gate, ok])).toEqual([1, 2, 3, 4, 5, 6].map((gate) => [gate, true]));
    expect(all.stats.fts_p95_ms).toBeDefined();
    expect(all.stats.fts_p95_ms!).toBeLessThan(20);

    start = performance.now();
    const shardReport = await runLorePacksCli(['validate', '--shard', shardProbe, '--json'], {
      ...f.files, upstreamIndexFile: join(f.path, '_index', 'upstream-ids.json'),
    });
    const shardMs = performance.now() - start;
    if (!('gates' in shardReport)) throw new Error('Expected shard validation');
    expect(shardReport.issues.filter(({ severity }) => severity === 'error').slice(0, 5)).toEqual([]);
    expect(shardReport.gates.at(-1)).toMatchObject({ gate: 6, ok: true });

    const file = join(f.path, 'world.db');
    start = performance.now();
    const built = runWorldBuild(file, f.files);
    const buildMs = performance.now() - start;
    expect(built).toMatchObject({ entries: 262, packs: 24, pack_entries: count, loreRevisionAfter: 1 });
    const db = openWorldMasterReadonly(file);
    try { expect(db.get('SELECT count(*) AS n FROM lore_entries')?.n).toBe(count + 262); } finally { db.close(); }

    const metrics = { entries: count, b21_merge_ms: b21, max_merge_ms: maxMerge, index_ms: indexMs, gates_1_5_ms: gateMs,
      gates_1_5_process_peak_mib: gateMaxRssMiB, all_gates_ms: fullMs, gate_6_ms: all.gates.at(-1)?.ms ?? 0,
      fts_p95_ms: all.stats.fts_p95_ms!, world_build_ms: buildMs, shard_cold_ms: shardMs };
    console.info('[P3 benchmark]', JSON.stringify(Object.fromEntries(Object.entries(metrics).map(([key, value]) => [key, Number(value.toFixed(3))]))));
    expect(b21).toBeLessThan(2_000 * scale);
    expect(maxMerge).toBeLessThan(2_000 * scale);
    expect(indexMs).toBeLessThan(5_000 * scale);
    expect(gateMs).toBeLessThan(20_000 * scale);
    expect(gateMaxRssMiB).toBeLessThan(1_500);
    expect(fullMs).toBeLessThan(90_000);
    expect(buildMs).toBeLessThan(90_000);
    expect(shardMs).toBeLessThan(25_000);
  } finally { f.cleanup(); }
});
