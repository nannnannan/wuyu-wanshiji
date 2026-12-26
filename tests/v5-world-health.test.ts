import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';

const SCRIPT = join(WORKSPACE_ROOT, 'scripts', 'world_health_check.mjs');

describe('V5.1 · Unified Eight-Gate World Health CLI', () => {
  it('displays help usage with exit 0 and computes accurate corpus metrics without heavy scans', () => {
    const help = execFileSync(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', SCRIPT, '--help'],
      { cwd: WORKSPACE_ROOT, encoding: 'utf8' },
    );
    expect(help).toContain('--quick');
    expect(help).toContain('--full');
    expect(help).toContain('--json');

    // Run pure unit assertions via inline ESM script so TS project does not typecheck .mjs directly
    const probe = execFileSync(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        '--input-type=module',
        '-e',
        `
        import { parseHealthArgs, buildGatePlan, collectCorpusHealth, evaluateHealthReport } from ${JSON.stringify(SCRIPT)};
        const quickArgs = parseHealthArgs(['--quick', '--json']);
        const fullArgs = parseHealthArgs(['--full', '--json']);
        const quickPlan = buildGatePlan(quickArgs);
        const fullPlan = buildGatePlan(fullArgs);
        const corpus = collectCorpusHealth();
        const passEval = evaluateHealthReport([
          { id: 'canon', label: 'Canon', ok: true, errors: 0, warns: 0, ms: 1 },
          { id: 'g8', label: 'G8', ok: true, errors: 0, warns: 0, ms: 1 },
        ], corpus, 'quick');
        const failWarn = evaluateHealthReport([
          { id: 'g8', label: 'G8', ok: true, errors: 0, warns: 2, ms: 1 },
        ], corpus, 'quick');
        const failErr = evaluateHealthReport([
          { id: 'g7', label: 'G7', ok: false, errors: 1, warns: 0, ms: 1 },
        ], corpus, 'quick');
        console.log(JSON.stringify({ quickArgs, fullArgs, quickPlan, fullPlan, corpus, passEval, failWarn, failErr }));
        `,
      ],
      { cwd: WORKSPACE_ROOT, encoding: 'utf8' },
    );

    const data = JSON.parse(probe.trim()) as {
      quickArgs: { full: boolean; json: boolean };
      fullArgs: { full: boolean; json: boolean };
      quickPlan: { id: string; args: string[] }[];
      fullPlan: { id: string; args: string[] }[];
      corpus: {
        canonEntries: number;
        canonComplete: boolean;
        packEntries: number;
        relations: number;
        shortUnder230Count: number;
        shortUnder260Count: number;
        shortUnder300Count: number;
        b07Total: number;
        b07WithB22Count: number;
        b07NoB22Count: number;
        b07WithNpcCount: number;
        b07NoNpcCount: number;
        b08Total: number;
        b08NoB22Count: number;
        b08WithNpcCount: number;
        b08NoNpcCount: number;
        b11Total: number;
        b11WithNpcCount: number;
        b11NoNpcCount: number;
        b23Total: number;
        b23NoB20Count: number;
        lowDegCoreCount: number;
        degLe2TotalCount: number;
        degLe2ByBatch: Record<string, number>;
        storyArcCount: number;
        storyArcActCount: number;
        crisisCount: number;
        crisisAttributedCount: number;
        crisisAttributionRate: number;
      };
      passEval: { ok: boolean; totalErrors: number; totalWarns: number };
      failWarn: { ok: boolean; totalErrors: number; totalWarns: number };
      failErr: { ok: boolean; totalErrors: number; totalWarns: number };
    };

    expect(data.quickArgs).toMatchObject({ full: false, json: true });
    expect(data.fullArgs).toMatchObject({ full: true, json: true });
    expect(data.quickPlan.map((g) => g.id)).toEqual(['canon', 'g1_g6', 'g7', 'g8', 'c1_c6', 'v4_quality']);
    expect(data.quickPlan.find((g) => g.id === 'g8')?.args).toContain('--skip-vectors');
    expect(data.fullPlan.find((g) => g.id === 'g8')?.args).not.toContain('--skip-vectors');

    expect(data.corpus.canonComplete).toBe(true);
    expect(data.corpus.canonEntries).toBeGreaterThanOrEqual(262);
    expect(data.corpus.packEntries).toBeGreaterThanOrEqual(20_000);
    expect(data.corpus.storyArcCount).toBe(30);
    expect(data.corpus.storyArcActCount).toBe(120);
    expect(data.corpus.crisisCount).toBe(72);
    expect(data.corpus.crisisAttributedCount).toBe(72);
    expect(data.corpus.crisisAttributionRate).toBe(1);
    expect(typeof data.corpus.shortUnder230Count).toBe('number');
    expect(typeof data.corpus.shortUnder260Count).toBe('number');
    expect(data.corpus.shortUnder300Count).toBe(0);
    expect(data.corpus.shortUnder260Count).toBeGreaterThanOrEqual(data.corpus.shortUnder230Count);
    expect(data.corpus.b07Total).toBe(1600);
    expect(data.corpus.b07NoB22Count).toBe(0);
    expect(data.corpus.b07WithNpcCount).toBe(1600);
    expect(data.corpus.b07NoNpcCount).toBe(0);
    expect(typeof data.corpus.b08NoB22Count).toBe('number');
    expect(data.corpus.b08WithNpcCount).toBe(540);
    expect(data.corpus.b08NoNpcCount).toBe(0);
    expect(data.corpus.b11Total).toBe(1144);
    expect(data.corpus.b11NoNpcCount).toBe(0);
    expect(data.corpus.b23Total).toBeGreaterThan(200);
    expect(typeof data.corpus.b23NoB20Count).toBe('number');
    expect(typeof data.corpus.lowDegCoreCount).toBe('number');
    expect(typeof data.corpus.degLe2TotalCount).toBe('number');
    expect(typeof data.corpus.degLe2ByBatch).toBe('object');

    expect(data.passEval).toMatchObject({ ok: true, totalErrors: 0, totalWarns: 0 });
    expect(data.failWarn).toMatchObject({ ok: false, totalErrors: 0, totalWarns: 2 });
    expect(data.failErr).toMatchObject({ ok: false, totalErrors: 1, totalWarns: 0 });
  });

  it('accurately counts short <230/<260/<300 entries, unlinked B07/B08/B11/B23 entries, and low-degree total/core nodes on a synthetic fixture', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'wuyu-health-'));
    try {
      const packRoot = join(tmp, 'lore-packs');
      const canonRoot = join(tmp, 'canon');
      const crisesDir = join(tmp, 'crises');
      mkdirSync(join(packRoot, 'B01_origins'), { recursive: true });
      mkdirSync(join(packRoot, 'B07_locations'), { recursive: true });
      mkdirSync(join(packRoot, 'B08_secret_realms'), { recursive: true });
      mkdirSync(join(packRoot, 'B11_sects'), { recursive: true });
      mkdirSync(join(packRoot, 'B20_npc_core'), { recursive: true });
      mkdirSync(join(packRoot, 'B22_event_adventure'), { recursive: true });
      mkdirSync(join(packRoot, 'B23_event_tianmo'), { recursive: true });
      mkdirSync(canonRoot, { recursive: true });
      mkdirSync(crisesDir, { recursive: true });

      writeFileSync(join(canonRoot, 'canon_index.json'), JSON.stringify({ complete: true, total_stats: { total_entries: 262 } }));
      writeFileSync(join(tmp, 'arcs.json'), JSON.stringify({
        arcs: [{ id: 'a1', regions: ['dongcang'], relatedCrisisIds: ['p-1'], acts: [{ stage: 1 }, { stage: 2 }, { stage: 3 }, { stage: 4 }] }],
      }));
      writeFileSync(join(crisesDir, 'periodic.json'), JSON.stringify([{ id: 'p-1' }, { id: 'p-2' }]));
      writeFileSync(join(crisesDir, 'irregular.json'), JSON.stringify([]));
      writeFileSync(join(packRoot, 'B01_origins', 'bundle.json'), JSON.stringify({
        entries: [{ id: 'origin.a', content_core: '厚'.repeat(310) }, { id: 'origin.b', content_core: '厚'.repeat(310) }],
        lore_relations: [
          { src: 'origin.a', dst: 'realm.a', rel: 'echo' },
          { src: 'origin.a', dst: 'adv.a', rel: 'echo' },
          { src: 'origin.a', dst: 'npc.a', rel: 'echo' },
        ],
      }));
      writeFileSync(join(packRoot, 'B07_locations', 'bundle.json'), JSON.stringify({
        entries: [{ id: 'loc.a', content_core: '城'.repeat(310) }, { id: 'loc.b', content_core: '城'.repeat(310) }],
        lore_relations: [{ src: 'loc.a', dst: 'adv.a', rel: 'anchors' }],
      }));
      writeFileSync(join(packRoot, 'B08_secret_realms', 'bundle.json'), JSON.stringify({
        entries: [
          { id: 'realm.a', content_core: '字'.repeat(250) },
          { id: 'realm.b', content_core: '短'.repeat(120) },
        ],
        lore_relations: [{ src: 'realm.a', dst: 'adv.a', rel: 'anchors' }],
      }));
      writeFileSync(join(packRoot, 'B11_sects', 'bundle.json'), JSON.stringify({
        entries: [{ id: 'sect.a', content_core: '宗'.repeat(310) }, { id: 'sect.b', content_core: '宗'.repeat(310) }],
        lore_relations: [{ src: 'sect.a', dst: 'npc.a', rel: 'hosts' }],
      }));
      writeFileSync(join(packRoot, 'B20_npc_core', 'bundle.json'), JSON.stringify({
        entries: [{ id: 'npc.a', content_core: '人'.repeat(310) }],
        lore_relations: [],
      }));
      writeFileSync(join(packRoot, 'B22_event_adventure', 'bundle.json'), JSON.stringify({
        entries: [{ id: 'adv.a', content_core: '长'.repeat(275) }],
        lore_relations: [],
      }));
      writeFileSync(join(packRoot, 'B23_event_tianmo', 'bundle.json'), JSON.stringify({
        entries: [
          { id: 'macro.a', content_core: '潮'.repeat(310) },
          { id: 'macro.b', content_core: '潮'.repeat(310) },
        ],
        lore_relations: [{ src: 'macro.a', dst: 'npc.a', rel: 'hinges_on' }],
      }));

      const out = execFileSync(
        process.execPath,
        [
          '--disable-warning=ExperimentalWarning',
          '--input-type=module',
          '-e',
          `
          import { collectCorpusHealth } from ${JSON.stringify(SCRIPT)};
          console.log(JSON.stringify(collectCorpusHealth({
            packRoot: ${JSON.stringify(packRoot)},
            canonRoot: ${JSON.stringify(canonRoot)},
            arcsFile: ${JSON.stringify(join(tmp, 'arcs.json'))},
            crisesDir: ${JSON.stringify(crisesDir)},
          })));
          `,
        ],
        { cwd: WORKSPACE_ROOT, encoding: 'utf8' },
      );
      const parsed = JSON.parse(out.trim()) as {
        shortUnder230Count: number;
        shortUnder260Count: number;
        shortUnder300Count: number;
        b07Total: number;
        b07WithB22Count: number;
        b07NoB22Count: number;
        b07WithNpcCount: number;
        b07NoNpcCount: number;
        b08Total: number;
        b08NoB22Count: number;
        b08WithNpcCount: number;
        b08NoNpcCount: number;
        b11Total: number;
        b11WithNpcCount: number;
        b11NoNpcCount: number;
        b23Total: number;
        b23NoB20Count: number;
        lowDegCoreCount: number;
        degLe2TotalCount: number;
        degLe2ByBatch: Record<string, number>;
        crisisAttributedCount: number;
        crisisCount: number;
        crisisAttributionRate: number;
      };
      expect(parsed).toMatchObject({
        shortUnder230Count: 1,
        shortUnder260Count: 2,
        shortUnder300Count: 3,
        b07Total: 2,
        b07WithB22Count: 1,
        b07NoB22Count: 1,
        b07WithNpcCount: 0,
        b07NoNpcCount: 2,
        b08Total: 2,
        b08NoB22Count: 1,
        b08WithNpcCount: 0,
        b08NoNpcCount: 2,
        b11Total: 2,
        b11WithNpcCount: 1,
        b11NoNpcCount: 1,
        b23Total: 2,
        b23NoB20Count: 1,
        lowDegCoreCount: 1,
        degLe2TotalCount: 9,
        degLe2ByBatch: { B01: 1, B07: 2, B08: 2, B11: 2, B23: 2 },
        crisisAttributedCount: 1,
        crisisCount: 2,
        crisisAttributionRate: 0.5,
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
