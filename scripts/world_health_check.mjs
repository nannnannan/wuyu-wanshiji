import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const USAGE = [
  'Usage: pnpm lore:health [--quick | --full] [--json] [--help]',
  '  --quick           Run all fast gates (Canon, G1-G6, G7, G8.1+G8.3 --skip-vectors, C1-C6, V4 Quality) [default]',
  '  --full            Run full G8 including 4096-dim SQLite vector scan (G8.2)',
  '  --json            Print structured JSON scoreboard',
  '  --help, -h        Show help',
].join('\n');

export function parseHealthArgs(argv) {
  const opts = {
    full: false,
    json: false,
    help: false,
    rootDir: ROOT_DIR,
    packRoot: null,
    canonRoot: null,
    arcsFile: null,
    crisesDir: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--quick') opts.full = false;
    else if (arg === '--full') opts.full = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--root' && argv[i + 1]) opts.rootDir = resolve(process.cwd(), argv[++i]);
    else if (arg.startsWith('--root=')) opts.rootDir = resolve(process.cwd(), arg.slice(7));
    else if (arg === '--pack-root' && argv[i + 1]) opts.packRoot = resolve(process.cwd(), argv[++i]);
    else if (arg.startsWith('--pack-root=')) opts.packRoot = resolve(process.cwd(), arg.slice(12));
    else if (arg === '--canon-root' && argv[i + 1]) opts.canonRoot = resolve(process.cwd(), argv[++i]);
    else if (arg.startsWith('--canon-root=')) opts.canonRoot = resolve(process.cwd(), arg.slice(13));
    else if (arg === '--arcs' && argv[i + 1]) opts.arcsFile = resolve(process.cwd(), argv[++i]);
    else if (arg.startsWith('--arcs=')) opts.arcsFile = resolve(process.cwd(), arg.slice(7));
    else if (arg === '--crises-dir' && argv[i + 1]) opts.crisesDir = resolve(process.cwd(), argv[++i]);
    else if (arg.startsWith('--crises-dir=')) opts.crisesDir = resolve(process.cwd(), arg.slice(13));
    else throw new Error('Unknown argument: ' + arg);
  }
  return opts;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
}

export function collectCorpusHealth(paths = {}) {
  const rootDir = paths.rootDir ?? ROOT_DIR;
  const packRoot = paths.packRoot ?? join(rootDir, 'content', 'lore-packs');
  const canonRoot = paths.canonRoot ?? join(rootDir, '世界观正典');
  const arcsFile = paths.arcsFile ?? join(rootDir, 'content', 'story-arcs', 'arcs.json');
  const crisesDir = paths.crisesDir ?? join(rootDir, 'content', 'crisis-pools');

  const canonIndexPath = join(canonRoot, 'canon_index.json');
  const canonIndex = existsSync(canonIndexPath) ? readJson(canonIndexPath) : null;
  const canonEntries = Number(canonIndex?.total_stats?.total_entries ?? canonIndex?.entries?.length ?? 0);
  const canonComplete = Boolean(canonIndex?.complete);

  const dirs = existsSync(packRoot)
    ? readdirSync(packRoot).filter((d) => /^B\d+/u.test(d)).sort()
    : [];

  let packEntries = 0;
  let relations = 0;
  let shortUnder230Count = 0;
  let shortUnder260Count = 0;
  let shortUnder300Count = 0;
  const shortUnder230ByBatch = {};
  const shortUnder260ByBatch = {};
  const shortUnder300ByBatch = {};
  const b07Ids = new Set();
  const b07WithB22 = new Set();
  const b07WithNpc = new Set();
  const b08Ids = new Set();
  const b08WithB22 = new Set();
  const b08WithNpc = new Set();
  const b11Ids = new Set();
  const b11WithNpc = new Set();
  const b11WithB22 = new Set();
  const b15Ids = new Set();
  const b15WithSectOrNpc = new Set();
  const b17Ids = new Set();
  const b17WithRaw = new Set();
  const b18Ids = new Set();
  const b18WithPlace = new Set();
  const b19Ids = new Set();
  const b19WithHolder = new Set();
  const b23Ids = new Set();
  const b23WithB20 = new Set();
  const b24Ids = new Set();
  const b24WithNpc = new Set();
  const b24WithPlace = new Set();
  const batchByEntryId = new Map();
  const seenRels = new Set();
  const dedupedRelations = [];
  const CORE_THICK_BATCHES = new Set(['B01', 'B02', 'B04', 'B06', 'B09', 'B10', 'B24']);
  const NPC_BATCHES = new Set(['B20', 'B21']);
  const PLACE_BATCHES = new Set(['B07', 'B08', 'B11']);
  const RAW_BATCHES = new Set(['B12', 'B13', 'B14']);

  for (const dir of dirs) {
    const bundlePath = join(packRoot, dir, 'bundle.json');
    if (!existsSync(bundlePath)) continue;
    const bundle = readJson(bundlePath);
    const code = dir.slice(0, 3);
    for (const entry of bundle.entries ?? []) {
      packEntries++;
      batchByEntryId.set(entry.id, code);
      if (code === 'B07') b07Ids.add(entry.id);
      if (code === 'B08') b08Ids.add(entry.id);
      if (code === 'B11') b11Ids.add(entry.id);
      if (code === 'B15') b15Ids.add(entry.id);
      if (code === 'B17') b17Ids.add(entry.id);
      if (code === 'B18') b18Ids.add(entry.id);
      if (code === 'B19') b19Ids.add(entry.id);
      if (code === 'B23') b23Ids.add(entry.id);
      if (code === 'B24') b24Ids.add(entry.id);
      const coreLen = [...(entry.content_core ?? '')].length;
      if (coreLen < 230) {
        shortUnder230Count++;
        shortUnder230ByBatch[code] = (shortUnder230ByBatch[code] ?? 0) + 1;
      }
      if (coreLen < 260) {
        shortUnder260Count++;
        shortUnder260ByBatch[code] = (shortUnder260ByBatch[code] ?? 0) + 1;
      }
      if (coreLen < 300) {
        shortUnder300Count++;
        shortUnder300ByBatch[code] = (shortUnder300ByBatch[code] ?? 0) + 1;
      }
    }
    for (const rel of bundle.lore_relations ?? []) {
      if (!rel || typeof rel.src !== 'string' || typeof rel.dst !== 'string') continue;
      const key = JSON.stringify([rel.src, rel.dst, rel.rel]);
      if (seenRels.has(key)) continue;
      seenRels.add(key);
      relations++;
      dedupedRelations.push(rel);
    }
  }

  const degree = new Map();
  const bump = (id) => degree.set(id, (degree.get(id) ?? 0) + 1);
  const trackPair = (aId, aBatch, bBatch) => {
    if (aBatch === 'B07' && bBatch === 'B22') b07WithB22.add(aId);
    if (aBatch === 'B07' && NPC_BATCHES.has(bBatch)) b07WithNpc.add(aId);
    if (aBatch === 'B08' && bBatch === 'B22') b08WithB22.add(aId);
    if (aBatch === 'B08' && NPC_BATCHES.has(bBatch)) b08WithNpc.add(aId);
    if (aBatch === 'B11' && NPC_BATCHES.has(bBatch)) b11WithNpc.add(aId);
    if (aBatch === 'B11' && bBatch === 'B22') b11WithB22.add(aId);
    if (aBatch === 'B15' && (bBatch === 'B11' || NPC_BATCHES.has(bBatch))) b15WithSectOrNpc.add(aId);
    if (aBatch === 'B17' && RAW_BATCHES.has(bBatch)) b17WithRaw.add(aId);
    if (aBatch === 'B18' && PLACE_BATCHES.has(bBatch)) b18WithPlace.add(aId);
    if (aBatch === 'B19' && (bBatch === 'B11' || bBatch === 'B22' || NPC_BATCHES.has(bBatch))) b19WithHolder.add(aId);
    if (aBatch === 'B23' && bBatch === 'B20') b23WithB20.add(aId);
    if (aBatch === 'B24' && NPC_BATCHES.has(bBatch)) b24WithNpc.add(aId);
    if (aBatch === 'B24' && PLACE_BATCHES.has(bBatch)) b24WithPlace.add(aId);
  };
  for (const rel of dedupedRelations) {
    bump(rel.src);
    if (rel.dst !== rel.src) bump(rel.dst);
    const srcBatch = batchByEntryId.get(rel.src);
    const dstBatch = batchByEntryId.get(rel.dst);
    if (srcBatch && dstBatch) {
      trackPair(rel.src, srcBatch, dstBatch);
      trackPair(rel.dst, dstBatch, srcBatch);
    }
  }
  const missingCount = (ids, hit) => [...ids].filter((id) => !hit.has(id)).length;
  const b07NoB22Count = missingCount(b07Ids, b07WithB22);
  const b07WithB22Count = b07Ids.size - b07NoB22Count;
  const b07NoNpcCount = missingCount(b07Ids, b07WithNpc);
  const b07WithNpcCount = b07Ids.size - b07NoNpcCount;
  const b08NoB22Count = missingCount(b08Ids, b08WithB22);
  const b08WithB22Count = b08Ids.size - b08NoB22Count;
  const b08NoNpcCount = missingCount(b08Ids, b08WithNpc);
  const b08WithNpcCount = b08Ids.size - b08NoNpcCount;
  const b11NoNpcCount = missingCount(b11Ids, b11WithNpc);
  const b11WithNpcCount = b11Ids.size - b11NoNpcCount;
  const b11NoB22Count = missingCount(b11Ids, b11WithB22);
  const b11WithB22Count = b11Ids.size - b11NoB22Count;
  const b15NoSectOrNpcCount = missingCount(b15Ids, b15WithSectOrNpc);
  const b15WithSectOrNpcCount = b15Ids.size - b15NoSectOrNpcCount;
  const b17NoRawCount = missingCount(b17Ids, b17WithRaw);
  const b17WithRawCount = b17Ids.size - b17NoRawCount;
  const b18NoPlaceCount = missingCount(b18Ids, b18WithPlace);
  const b18WithPlaceCount = b18Ids.size - b18NoPlaceCount;
  const b19NoHolderCount = missingCount(b19Ids, b19WithHolder);
  const b19WithHolderCount = b19Ids.size - b19NoHolderCount;
  const b23NoB20Count = missingCount(b23Ids, b23WithB20);
  const b23WithB20Count = b23Ids.size - b23NoB20Count;
  const b24NoNpcCount = missingCount(b24Ids, b24WithNpc);
  const b24WithNpcCount = b24Ids.size - b24NoNpcCount;
  const b24NoPlaceCount = missingCount(b24Ids, b24WithPlace);
  const b24WithPlaceCount = b24Ids.size - b24NoPlaceCount;

  let lowDegCoreCount = 0;
  const lowDegCoreByBatch = {};
  let degLe2TotalCount = 0;
  const degLe2ByBatch = {};
  for (const [id, code] of batchByEntryId.entries()) {
    if ((degree.get(id) ?? 0) <= 2) {
      degLe2TotalCount++;
      degLe2ByBatch[code] = (degLe2ByBatch[code] ?? 0) + 1;
      if (CORE_THICK_BATCHES.has(code)) {
        lowDegCoreCount++;
        lowDegCoreByBatch[code] = (lowDegCoreByBatch[code] ?? 0) + 1;
      }
    }
  }

  const arcsData = existsSync(arcsFile) ? readJson(arcsFile) : { arcs: [] };
  const arcs = arcsData.arcs ?? [];
  const arcRegions = new Set();
  const coveredCrises = new Set();
  let storyArcActCount = 0;
  for (const arc of arcs) {
    storyArcActCount += (arc.acts ?? []).length;
    for (const region of arc.regions ?? []) arcRegions.add(region);
    for (const cid of arc.relatedCrisisIds ?? []) coveredCrises.add(cid);
  }

  const periodic = existsSync(join(crisesDir, 'periodic.json')) ? readJson(join(crisesDir, 'periodic.json')) : [];
  const irregular = existsSync(join(crisesDir, 'irregular.json')) ? readJson(join(crisesDir, 'irregular.json')) : [];
  const allCrises = [...periodic, ...irregular];
  const crisisCount = allCrises.length;
  const crisisAttributedCount = allCrises.filter((c) => coveredCrises.has(c.id)).length;

  return {
    canonEntries,
    canonComplete,
    packEntries,
    relations,
    shortUnder230Count,
    shortUnder230ByBatch,
    shortUnder260Count,
    shortUnder260ByBatch,
    shortUnder300Count,
    shortUnder300ByBatch,
    b07Total: b07Ids.size,
    b07WithB22Count,
    b07NoB22Count,
    b07WithNpcCount,
    b07NoNpcCount,
    b08Total: b08Ids.size,
    b08WithB22Count,
    b08NoB22Count,
    b08WithNpcCount,
    b08NoNpcCount,
    b11Total: b11Ids.size,
    b11WithNpcCount,
    b11NoNpcCount,
    b11WithB22Count,
    b11NoB22Count,
    b15Total: b15Ids.size,
    b15WithSectOrNpcCount,
    b15NoSectOrNpcCount,
    b17Total: b17Ids.size,
    b17WithRawCount,
    b17NoRawCount,
    b18Total: b18Ids.size,
    b18WithPlaceCount,
    b18NoPlaceCount,
    b19Total: b19Ids.size,
    b19WithHolderCount,
    b19NoHolderCount,
    b23Total: b23Ids.size,
    b23WithB20Count,
    b23NoB20Count,
    b24Total: b24Ids.size,
    b24WithNpcCount,
    b24NoNpcCount,
    b24WithPlaceCount,
    b24NoPlaceCount,
    lowDegCoreCount,
    lowDegCoreByBatch,
    degLe2TotalCount,
    degLe2ByBatch,
    storyArcCount: arcs.length,
    storyArcActCount,
    storyArcRegions: [...arcRegions].sort(),
    crisisCount,
    crisisAttributedCount,
    crisisAttributionRate: crisisCount ? Number((crisisAttributedCount / crisisCount).toFixed(4)) : 1,
  };
}

export function buildGatePlan(options = {}) {
  const rootDir = options.rootDir ?? ROOT_DIR;
  const packRoot = options.packRoot ?? join(rootDir, 'content', 'lore-packs');
  const canonRoot = options.canonRoot ?? join(rootDir, '世界观正典');
  const full = Boolean(options.full);
  const worldDbPath = join(rootDir, 'data', 'world_master.db');
  const hasWorldDb = existsSync(worldDbPath);

  const gates = [
    hasWorldDb
      ? {
          id: 'canon',
          label: 'Canon Index Sync',
          script: join(rootDir, 'apps', 'server', 'src', 'cli', 'canon-import.ts'),
          args: ['import', '--dry-run'],
        }
      : {
          id: 'canon',
          label: 'Canon Index File',
          script: null,
          args: [],
        },
    {
      id: 'g1_g6',
      label: 'Lore Packs G1-G6',
      script: join(rootDir, 'apps', 'server', 'src', 'cli', 'lore-packs.ts'),
      args: ['validate', '--all', '--json'],
    },
    {
      id: 'g7',
      label: 'M1-M4 Graph Integrity G7',
      script: join(rootDir, 'scripts', 'validate_m1_graph_g7.mjs'),
      args: ['--all', '--strict', '--json', '--pack-root', packRoot],
    },
    {
      id: 'g8',
      label: full ? 'Vector & Hub Quality G8 (full)' : 'Vector & Hub Quality G8 (quick)',
      script: join(rootDir, 'scripts', 'validate_vector_rerank_g8.mjs'),
      args: ['--pack-root', packRoot, '--strict', '--json', ...(full ? [] : ['--skip-vectors'])],
    },
    {
      id: 'c1_c6',
      label: 'Story Continuity C1-C6',
      script: join(rootDir, 'scripts', 'check_story_continuity.mjs'),
      args: ['--strict', '--json'],
    },
    {
      id: 'v4_quality',
      label: 'V4 Quality & Hygiene',
      script: join(rootDir, 'scripts', 'check_v4_quality.mjs'),
      args: ['--all', '--canon', '--crises', '--z1', '--strict', '--fail-on-warn', '--json', '--canon-root', canonRoot],
    },
  ];
  return gates;
}

function summarizeGatePayload(id, raw) {
  if (id === 'canon') {
    const ok = Number(raw.entries ?? 0) >= 262 && Number(raw.added ?? 0) === 0
      && Number(raw.changed ?? 0) === 0 && Number(raw.removed ?? 0) === 0;
    return {
      ok,
      errors: ok ? 0 : 1,
      warns: 0,
      details: { entries: raw.entries, unchanged: raw.unchanged, changed: raw.changed, dryRun: raw.dryRun },
    };
  }
  if (id === 'g1_g6') {
    const gates = Array.isArray(raw.gates) ? raw.gates : [];
    const failed = gates.filter((g) => !g.ok).length;
    return {
      ok: Boolean(raw.ok) && failed === 0,
      errors: failed,
      warns: 0,
      details: { gatesPassed: gates.length - failed, totalGates: gates.length },
    };
  }
  if (id === 'g7') {
    const gates = Array.isArray(raw.gates) ? raw.gates : [];
    const failed = gates.filter((g) => !g.ok).length;
    const g72 = gates.find((g) => g.id === 'G7.2');
    const g73 = gates.find((g) => g.id === 'G7.3');
    return {
      ok: Boolean(raw.ok) && failed === 0,
      errors: failed,
      warns: 0,
      details: {
        seedCoverage: g73?.metrics?.seedCoverage ?? null,
        branchCoverage: g73?.metrics?.branchCoverage ?? null,
        islands: g72?.metrics?.islands ?? null,
        averageDegree: g72?.metrics?.averageDegree ?? null,
      },
    };
  }
  if (id === 'g8') {
    const gates = Array.isArray(raw.gates) ? raw.gates : [];
    const errors = gates.reduce((sum, g) => sum + Number(g.errorCount ?? g.errors?.length ?? (g.ok ? 0 : 1)), 0);
    const warns = gates.reduce((sum, g) => sum + Number(g.warningCount ?? g.warns?.length ?? 0), 0);
    return {
      ok: Boolean(raw.ok) && errors === 0 && warns === 0,
      errors,
      warns,
      details: Object.fromEntries(gates.map((g, idx) => [g.id ?? g.gate ?? `G8.${idx + 1}`, { ok: g.ok, skipped: g.skipped ?? false }])),
    };
  }
  if (id === 'c1_c6') {
    const errors = Number(raw.totalErrors ?? 0);
    const warns = Number(raw.totalWarns ?? 0);
    return {
      ok: Boolean(raw.ok) && errors === 0 && warns === 0,
      errors,
      warns,
      details: raw.summary ?? {},
    };
  }
  if (id === 'v4_quality') {
    const errors = Number(raw.summary?.errorCount ?? 0);
    const warns = Number(raw.summary?.warnCount ?? 0);
    return {
      ok: Boolean(raw.ok) && errors === 0 && warns === 0,
      errors,
      warns,
      details: { scanned: raw.summary?.totalScanned ?? 0 },
    };
  }
  return { ok: Boolean(raw.ok), errors: raw.ok ? 0 : 1, warns: 0, details: {} };
}

export function evaluateHealthReport(gateResults, corpus, mode) {
  const totalErrors = gateResults.reduce(
    (n, g) => n + (g.errors ?? 0) + (!g.ok && !(g.errors > 0) && !(g.warns > 0) ? 1 : 0),
    0,
  );
  const totalWarns = gateResults.reduce((n, g) => n + (g.warns ?? 0), 0);
  const ok = gateResults.every((g) => g.ok) && totalErrors === 0 && totalWarns === 0;
  return {
    ok,
    mode,
    totalErrors,
    totalWarns,
    gates: gateResults,
    corpus,
  };
}

export function runWorldHealthCheck(options = {}) {
  const started = performance.now();
  const rootDir = options.rootDir ?? ROOT_DIR;
  const full = Boolean(options.full);
  const corpus = collectCorpusHealth(options);
  const plan = buildGatePlan(options);
  const gateResults = [];

  for (const item of plan) {
    const t0 = performance.now();
    if (item.script === null) {
      const ok = corpus.canonComplete && corpus.canonEntries >= 262;
      gateResults.push({
        id: item.id,
        label: item.label,
        ok,
        errors: ok ? 0 : 1,
        warns: 0,
        ms: Math.round(performance.now() - t0),
        details: { dbSynced: false, entries: corpus.canonEntries, complete: corpus.canonComplete },
      });
      continue;
    }
    try {
      const stdout = execFileSync(
        process.execPath,
        ['--disable-warning=ExperimentalWarning', item.script, ...item.args],
        { cwd: rootDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const parsed = JSON.parse(stdout.trim());
      const summary = summarizeGatePayload(item.id, parsed);
      gateResults.push({
        id: item.id,
        label: item.label,
        ...summary,
        ms: Math.round(performance.now() - t0),
      });
    } catch (err) {
      const out = err && typeof err === 'object' && 'stdout' in err ? String(err.stdout || '').trim() : '';
      let parsedSummary;
      if (out.startsWith('{')) {
        try { parsedSummary = summarizeGatePayload(item.id, JSON.parse(out)); } catch { /* fall through */ }
      }
      gateResults.push({
        id: item.id,
        label: item.label,
        ok: false,
        errors: Math.max(1, parsedSummary?.errors ?? 1),
        warns: parsedSummary?.warns ?? 0,
        ms: Math.round(performance.now() - t0),
        details: parsedSummary?.details ?? { error: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  return {
    ...evaluateHealthReport(gateResults, corpus, full ? 'full' : 'quick'),
    elapsedMs: Math.round(performance.now() - started),
  };
}

function formatTextReport(report) {
  const lines = [
    `《五域万世纪》八大门禁总检 · mode=${report.mode} · ${report.ok ? 'PASS' : 'FAIL'} (${report.elapsedMs} ms)`,
    `errors=${report.totalErrors} warns=${report.totalWarns}`,
    '',
    'Gates:',
    ...report.gates.map((g) => `  [${g.ok ? 'PASS' : 'FAIL'}] ${g.label} (${g.id}) err=${g.errors} warn=${g.warns} ${g.ms}ms`),
    '',
    'Corpus Metrics:',
    `  Canon: ${report.corpus.canonEntries} entries (complete=${report.corpus.canonComplete})`,
    `  Lore Packs: ${report.corpus.packEntries} entries · ${report.corpus.relations} relations`,
    `  Short <230 chars: ${report.corpus.shortUnder230Count} entries`,
    `  Short <260 chars: ${report.corpus.shortUnder260Count} entries`,
    `  Short <300 chars: ${report.corpus.shortUnder300Count} entries`,
    `  B07 without B22 link: ${report.corpus.b07NoB22Count} / ${report.corpus.b07Total}`,
    `  B07 without B20/B21 NPC link: ${report.corpus.b07NoNpcCount} / ${report.corpus.b07Total}`,
    `  B08 without B22 link: ${report.corpus.b08NoB22Count} / ${report.corpus.b08Total}`,
    `  B08 without B20/B21 NPC link: ${report.corpus.b08NoNpcCount} / ${report.corpus.b08Total}`,
    `  B11 without B20/B21 NPC link: ${report.corpus.b11NoNpcCount} / ${report.corpus.b11Total}`,
    `  B11 without B22 link: ${report.corpus.b11NoB22Count} / ${report.corpus.b11Total}`,
    `  B15 without B11/B20/B21 link: ${report.corpus.b15NoSectOrNpcCount} / ${report.corpus.b15Total}`,
    `  B17 without B12/B13/B14 raw link: ${report.corpus.b17NoRawCount} / ${report.corpus.b17Total}`,
    `  B18 without B07/B08/B11 place link: ${report.corpus.b18NoPlaceCount} / ${report.corpus.b18Total}`,
    `  B19 without holder link: ${report.corpus.b19NoHolderCount} / ${report.corpus.b19Total}`,
    `  B23 without B20 link: ${report.corpus.b23NoB20Count} / ${report.corpus.b23Total}`,
    `  B24 without B20/B21 NPC link: ${report.corpus.b24NoNpcCount} / ${report.corpus.b24Total}`,
    `  B24 without B07/B08/B11 place link: ${report.corpus.b24NoPlaceCount} / ${report.corpus.b24Total}`,
    `  Low-degree core (B01/02/04/06/09/10/24 deg<=2): ${report.corpus.lowDegCoreCount}`,
    `  All-batch deg<=2 total: ${report.corpus.degLe2TotalCount}`,
    `  Story Arcs: ${report.corpus.storyArcCount} arcs (${report.corpus.storyArcActCount} acts, regions=${report.corpus.storyArcRegions.join(',')})`,
    `  Crisis Attribution: ${report.corpus.crisisAttributedCount} / ${report.corpus.crisisCount} (${report.corpus.crisisAttributionRate})`,
  ];
  return lines.join('\n') + '\n';
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let opts;
  try {
    opts = parseHealthArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write('world_health_check: ' + (err instanceof Error ? err.message : String(err)) + '\n' + USAGE + '\n');
    process.exit(2);
  }
  if (opts.help) {
    process.stdout.write(USAGE + '\n');
    process.exit(0);
  }
  const report = runWorldHealthCheck(opts);
  process.stdout.write(opts.json ? JSON.stringify(report, null, 2) + '\n' : formatTextReport(report));
  if (!report.ok) process.exit(1);
}
