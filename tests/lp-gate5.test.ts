import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runLorePacks } from '../apps/server/src/cli/lore-packs.ts';
import { formatValidationReport, validationExitCode } from '../apps/server/src/cli/lore-packs/report.ts';
import { readPackIndexInput, validatePacks } from '../apps/server/src/domain/lore/repository.ts';
import type { ValidateReport } from '../apps/server/src/domain/lore/repository.ts';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import { MilestoneSchema } from '../packages/shared/src/index.ts';
import { bundle, codes, entries, lab, makeEntry, shard } from './fixtures/lore-packs/validation.ts';

describe('P2 gate 5: collisions and production counts', () => {
  let f: ReturnType<typeof lab>;
  beforeEach(() => { f = lab(); });
  afterEach(() => f.cleanup());

  it('checks IDs against other batches, canon, old seeds and duplicate rows of the same batch', () => {
    const old = readPackIndexInput(f.files).legacySeeds[0]!;
    const other = makeEntry('B08', 1);
    f.single('B08', other);
    f.build('B07', [shard(1, 'M1', bundle([
      makeEntry('B07', 1, { id: other.id }), makeEntry('B07', 2, { id: 'wy-v07-geo-002' }),
      makeEntry('B07', 3, { id: old.id }), makeEntry('B07', 4), makeEntry('B07', 4, { title: '另一个测试记录' }),
    ]))]);
    expect(f.check('B07', [5]).issues.filter(({ code }) => code === 'G5.dup_id')).toHaveLength(5);
  });

  it('catches normalized titles, primary-to-title and primary-to-primary collisions across packs', () => {
    f.single('B08', makeEntry('B08', 1, { title: 'ＡＢ · 花影', keys: [{ key: '镜台　灯', kind: 'primary' }] }));
    f.single('B07', makeEntry('B07', 1, {
      title: 'aＢ、花影', keys: [
        { key: 'ａｂ花影', kind: 'primary' }, { key: '镜台灯', kind: 'primary' }, { key: 'ab花影', kind: 'alias' },
      ],
    }));
    const issues = f.check('B07', [5]).issues;
    expect(issues).toContainEqual(expect.objectContaining({ code: 'G5.dup_title' }));
    expect(issues.filter(({ code }) => code === 'G5.dup_primary_key').map(({ field }) => field)).toEqual(['keys.0.key', 'keys.1.key']);
  });

  it('checks NPC names against a peer batch, old reserved names and a real canon figure', () => {
    const { source, legacySeeds } = readPackIndexInput(f.files);
    const canon = source.entries.find(({ index }) => index.category === 'FIG')!.index;
    const legacy = legacySeeds.find(({ category }) => category === 'npc_core')!;
    const otherTitle = '程序测试人物甲';
    f.single('B21', makeEntry('B21', 1, { title: otherTitle }));
    f.build('B20', [shard(1, 'M1', bundle([
      makeEntry('B20', 1, { title: canon.title }),
      makeEntry('B20', 2, { title: legacy.title }),
      makeEntry('B20', 3, { title: otherTitle }),
    ]))]);
    const collisions = f.check('B20', [5]).issues.filter(({ code }) => code === 'G5.dup_person_name');
    expect(collisions).toHaveLength(3);
  });

  it('allows the same title only for a compatible exact counterpart', () => {
    const figure = readPackIndexInput(f.files).source.entries.find(({ index }) => index.category === 'FIG')!.index;
    const row = makeEntry('B20', 1, { title: figure.title });
    f.single('B20', row, { canon_counterparts: [{ entry_id: row.id, canon_ref: figure.id }] });
    expect(f.check('B20', [5])).toMatchObject({ ok: true, issues: [] });
    f.single('B20', row, { canon_counterparts: [{ entry_id: row.id, canon_ref: 'WY-V07-GEO-002' }] });
    expect(codes(f.check('B20', [5]))).toContain('G5.dup_person_name');
  });

  it.each([19, 51])('rejects a default-size shard of %d entries', (size) => {
    f.tune('B01', { shardSize: { min: 20, max: 50 } });
    f.build('B01', [shard(1, 'M1', bundle(entries(size, (i) => makeEntry('B01', i + 1))))]);
    expect(codes(f.check('B01', [5]))).toContain('G5.shard_size');
  });

  it('requires exact per-stage completed counts and enforces the cap before completion', () => {
    f.tune('B07', { milestones: f.staged(2) });
    f.single('B07', makeEntry('B07', 1), { milestones_completed: ['M1'] });
    expect(codes(f.check('B07', [5]))).toContain('G5.milestone_quota');
    f.build('B07', [shard(1, 'M1', bundle(entries(3, (i) => makeEntry('B07', i + 1))))]);
    expect(codes(f.check('B07', [5]))).toContain('G5.milestone_quota');
    f.build('B07', [shard(1, 'M1', bundle(entries(2, (i) => makeEntry('B07', i + 1))))],
      { meta: { milestones_completed: ['M1'] } });
    expect(f.check('B07', [5]).ok).toBe(true);
  });

  function paths(values: readonly string[]) {
    return values.map((path, i) => {
      const entry = makeEntry('B15', i + 1, { alignment: 'none' });
      entry.body_json = { ...entry.body_json, path };
      return entry;
    });
  }
  const alignmentQuota = { field: 'body.path', buckets: ['zheng', 'neutral', 'mo'], ratio: [4, 1, 2], targetM4: [4, 1, 2] } as const;
  it.each([
    [1, ['zheng', 'zheng', 'zheng', 'neutral', 'neutral', 'mo', 'mo']],
    [2, ['zheng', 'zheng', 'neutral', 'neutral', 'neutral', 'mo', 'mo']],
  ] as const)('handles a deviation of %d against B15 body.path 4:1:2', (deviation, values) => {
    f.tune('B15', { alignmentQuota, milestones: f.staged(7) });
    f.build('B15', [shard(1, 'M1', bundle(paths(values)))], { meta: { milestones_completed: ['M1'] } });
    const report = f.check('B15', [5]);
    expect(report.ok).toBe(deviation === 1);
    expect(codes(report).includes('G5.alignment_ratio')).toBe(deviation === 2);
  });

  it('demands exact M4 alignment even when every miss is within one count', () => {
    f.tune('B15', { alignmentQuota, milestones: f.staged(7) });
    f.build('B15', [shard(1, 'M1', bundle(paths(['zheng', 'zheng', 'zheng', 'neutral', 'neutral', 'mo', 'mo'])))],
      { meta: { milestones_completed: [...MilestoneSchema.options] } });
    const errors = f.check('B15', [5]).issues.filter(({ code }) => code === 'G5.alignment_ratio');
    expect(errors).toHaveLength(2);
    expect(errors.every(({ field, message }) => field === 'body_json.path' && message.startsWith('M4'))).toBe(true);
  });

  it('does not count none/tianting/difu in alignment denominators', () => {
    const rows = ['zheng','zheng','zheng','zheng','zhongli','mo','mo','none','tianting','difu']
      .map((alignment, i) => makeEntry('B16', i + 1, { alignment }));
    f.tune('B16', { milestones: f.staged(10), regionQuotaEnforced: false });
    f.build('B16', [shard(1, 'M1', bundle(rows))], { meta: { milestones_completed: ['M1'] } });
    expect(codes(f.check('B16', [5]))).not.toContain('G5.alignment_ratio');
  });

  function regionRows(specs: readonly string[], offset = 0) {
    return specs.map((zone, i) => makeEntry('B11', i + offset, {
      id: 'sect.' + zone + '.test_' + (i + offset),
      region: zone === 'waihai' ? 'global' : zone,
    }));
  }
  function regionsFixture(m1: ReturnType<typeof regionRows>, m4: ReturnType<typeof regionRows> = []) {
    f.tune('B11', {
      milestones: f.staged(7, 7),
      regionQuotaM4: [{ buckets: ['global', 'waihai'], count: 8 }, { buckets: ['dongcang'], count: 6 }],
      alignmentQuota: { field: 'alignment', buckets: ['zheng', 'zhongli', 'mo'], ratio: [4, 1, 2], targetM4: [0, 0, 0] },
    });
    return f.build('B11', [shard(1, 'M1', bundle(m1)), ...(m4.length ? [shard(2, 'M4', bundle(m4))] : [])], {
      meta: {
        milestones_completed: m4.length ? [...MilestoneSchema.options] : ['M1'],
        scope_members: [...m1, ...m4].filter(({ id }) => id.startsWith('sect.waihai.'))
          .map(({ id }) => ({ lore_id: id, scope_id: 'region:waihai', role: 'landmark' })),
      },
    });
  }

  it('counts combined global/waihai once and enforces cumulative rounded region counts', () => {
    regionsFixture(regionRows(['global', 'global', 'waihai', 'waihai', 'dongcang', 'dongcang', 'dongcang']));
    expect(f.check('B11', [5]).ok).toBe(true);
    regionsFixture(regionRows(['global', 'global', 'global', 'global', 'waihai', 'waihai', 'dongcang']));
    expect(f.check('B11', [5]).issues.filter(({ code }) => code === 'G5.region_quota')).toHaveLength(2);
  });

  it('rejects a regional M4 target off by one and a zero-quota bucket at any stage', () => {
    regionsFixture(regionRows(['global', 'waihai', 'global', 'waihai', 'dongcang', 'dongcang', 'zhongtian']));
    expect(codes(f.check('B11', [5]))).toContain('G5.region_bucket_uncovered');
    const good = regionRows(['global', 'global', 'waihai', 'waihai', 'dongcang', 'dongcang', 'dongcang']);
    regionsFixture(good, regionRows(['global', 'global', 'waihai', 'waihai', 'waihai', 'dongcang', 'dongcang'], 20));
    expect(f.check('B11', [5]).issues.filter(({ code }) => code === 'G5.region_quota'))
      .toEqual(expect.arrayContaining([expect.objectContaining({ message: expect.stringMatching(/^M4/u) })]));
  });

  it('shows only distribution info in shard mode despite invalid batch allocation', () => {
    const where = regionsFixture(regionRows(['zhongtian', 'global', 'global', 'global', 'global', 'global', 'global']));
    const report = validatePacks({ ...f.files, shard: where.shardPaths[0]!, gates: [5] });
    expect(report).toMatchObject({ ok: true, issues: [{ code: 'G5.distribution_info', severity: 'info' }] });
    expect(report.issues[0]?.message).toContain('zhongtian=1');
  });

  it('keeps a non-enforced regional quota informational even if a bucket would otherwise fail', () => {
    f.tune('B07', { milestones: f.staged(1), regionQuotaM4: [{ buckets: ['global'], count: 1 }] });
    f.single('B07', makeEntry('B07', 1), { milestones_completed: ['M1'] });
    expect(f.check('B07', [5])).toMatchObject({ ok: true, issues: [{ code: 'G5.distribution_info', severity: 'info' }] });
  });

  it('prefers explicit regionQuotaMilestones for frozen stages under non-uniform M4 expansion', () => {
    f.tune('B11', {
      milestones: f.staged(4, 10),
      regionQuotaM4: [{ buckets: ['dongcang'], count: 5 }, { buckets: ['zhongtian'], count: 9 }],
      regionQuotaMilestones: { M1: [{ buckets: ['dongcang'], count: 3 }, { buckets: ['zhongtian'], count: 1 }] },
      alignmentQuota: { field: 'alignment', buckets: ['zheng', 'zhongli', 'mo'], ratio: [4, 1, 2], targetM4: [0, 0, 0] },
    });
    const m1 = regionRows(['dongcang', 'dongcang', 'dongcang', 'zhongtian']);
    f.build('B11', [shard(1, 'M1', bundle(m1))], { meta: { milestones_completed: ['M1'] } });
    expect(f.check('B11', [5]).ok).toBe(true);
    const m4 = regionRows(['dongcang', 'dongcang', ...Array<string>(8).fill('zhongtian')], 10);
    f.build('B11', [shard(1, 'M1', bundle(m1)), shard(2, 'M4', bundle(m4))],
      { meta: { milestones_completed: [...MilestoneSchema.options] } });
    expect(f.check('B11', [5]).ok).toBe(true);
  });
});

describe('P2 validate CLI flags and outcomes', () => {
  let f: ReturnType<typeof lab>;
  beforeEach(() => { f = lab(); });
  afterEach(() => f.cleanup());
  it.each([
    [], ['--all', '--batch', 'B07'], ['--all', '--all'], ['--all', '--gates', '5-1'], ['--all', '--gates', '0'],
    ['--all', '--gates', ''], ['--batch', 'B25'], ['--all', '--milestone', 'M5'], ['--shard', ''],
    ['--all', '--bogus'], ['--batch', 'B07'],
  ])('rejects invalid or missing inputs %j', (...args: string[]) => {
    expect(() => runLorePacks(['validate', ...args], f.files)).toThrow();
  });

  it('does not write an audit by default and labels P3 as skipped whether explicit or defaulted', () => {
    const where = f.single('B07', makeEntry('B07', 1));
    const a = runLorePacks(['validate', '--batch', 'B07'], f.files) as ValidateReport;
    expect(a.gates.map(({ gate }) => gate)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(a.gates.at(-1)).toEqual({ gate: 6, ok: false, ms: 0, skipped: 'pending_p3' });
    expect(validationExitCode(a)).toBe(0);
    expect(existsSync(where.auditPath)).toBe(false);
    const b = runLorePacks(['validate', '--batch', 'B07', '--gates', '3,5-6,5'], f.files) as ValidateReport;
    expect(b.gates.map(({ gate }) => gate)).toEqual([3, 5, 6]);
    expect(formatValidationReport(b)).toContain('第 6 关 跳过（第 6 关待 P3）');
  });

  it('maps standalone misuse to exit 2 without printing a raw parser stack', () => {
    const cli = join(WORKSPACE_ROOT, 'apps', 'server', 'src', 'cli', 'lore-packs.ts');
    const run = spawnSync(process.execPath, [cli, 'validate', '--all', '--gates', '6-3'], {
      cwd: WORKSPACE_ROOT, windowsHide: true, encoding: 'utf8',
    });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('Usage: pnpm lore:validate');
    expect(run.stdout).toBe('');
  });
});
