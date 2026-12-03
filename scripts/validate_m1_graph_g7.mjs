#!/usr/bin/env node
// G7 graph integrity gate (V2.1–V2.3, M1–M4 cumulative & partial-batch support). Read-only: it never writes pack files.
// Usage: node scripts/validate_m1_graph_g7.mjs [--all | --batches B01,B02,...] [--milestone M1|M2|M3|M4] [--strict] [--json] [--pack-root <dir>]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STANDARD_RELATION_PREDICATES = Object.freeze([
  'located_in', 'member_of', 'produces', 'seasonal_echo', 'seeds_event', 'involves_actor',
  'branches_to', 'hinges_on', 'master_of', 'disciple_of', 'sworn', 'rival', 'daolv',
  'obsession_anchor', 'rumor_of', 'verifies', 'veils_canon', 'belongs_to', 'faction_of',
  'omen_of', 'ripples_to', 'expands',
]);
export const MILESTONES = Object.freeze(['M1', 'M2', 'M3', 'M4']);
const MILESTONE_ORDER = new Map(MILESTONES.map((m, i) => [m, i + 1]));
const SHARD_RE = /^S(\d{2})_m([1-4])_([a-z0-9_]{1,40})\.bundle\.json$/u;
const PREDICATES = new Set(STANDARD_RELATION_PREDICATES);
const BATCH_CODES = Array.from({ length: 24 }, (_, i) => 'B' + String(i + 1).padStart(2, '0'));
const MORTAL_REGIONS = ['dongcang', 'xihuang', 'nanman', 'beihai'];
const MAX_VIOLATIONS = 50;

const round = (value) => (Number.isFinite(value) ? Math.round(value * 10000) / 10000 : null);
const ratio = (part, whole) => (whole > 0 ? part / whole : NaN);

export function parseBatchSelection(raw) {
  if (!raw || !raw.trim()) throw new Error('--batches needs at least one batch code (e.g. B01,B02)');
  const selected = new Set();
  for (const token of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const range = /^B(\d{2})(?:\.\.|-|–)B?(\d{2})$/u.exec(token);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (from < 1 || to > 24 || from > to) throw new Error('Invalid batch range: ' + token);
      for (let n = from; n <= to; n++) selected.add('B' + String(n).padStart(2, '0'));
      continue;
    }
    if (!BATCH_CODES.includes(token)) throw new Error('Invalid batch code: ' + token);
    selected.add(token);
  }
  if (!selected.size) throw new Error('--batches resolved to empty selection');
  return BATCH_CODES.filter((code) => selected.has(code));
}

function parseArgs(argv) {
  const options = { all: false, batches: null, milestone: null, strict: false, json: false, packRoot: 'content/lore-packs' };
  const takeValue = (flag, index) => {
    const value = argv[index];
    if (!value || value.startsWith('--')) throw new Error(flag + ' needs a value');
    return value;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--all') options.all = true;
    else if (arg === '--strict') options.strict = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--batches' || arg === '--batch') options.batches = parseBatchSelection(takeValue(arg, ++i));
    else if (arg.startsWith('--batches=')) options.batches = parseBatchSelection(arg.slice('--batches='.length));
    else if (arg.startsWith('--batch=')) options.batches = parseBatchSelection(arg.slice('--batch='.length));
    else if (arg === '--milestone') options.milestone = takeValue('--milestone', ++i);
    else if (arg.startsWith('--milestone=')) options.milestone = arg.slice('--milestone='.length);
    else if (arg === '--pack-root') options.packRoot = takeValue('--pack-root', ++i);
    else if (arg.startsWith('--pack-root=')) options.packRoot = arg.slice('--pack-root='.length);
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error('Unknown argument: ' + arg);
  }
  if (options.all && options.batches) throw new Error('Cannot combine --all with --batches');
  if (options.milestone !== null && !MILESTONE_ORDER.has(options.milestone)) {
    throw new Error('Invalid --milestone (expected M1|M2|M3|M4): ' + options.milestone);
  }
  return options;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Loads B01..B24 from bundle.json, falling back to merged shards/*.bundle.json (or milestone-capped shards). */
export function loadPacks(packRoot, loadOptions = {}) {
  const milestoneCap = loadOptions?.milestone ?? null;
  const maxOrder = milestoneCap ? MILESTONE_ORDER.get(milestoneCap) : null;
  const root = resolve(packRoot);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error('Pack root not found: ' + root);
  const dirs = new Map();
  for (const item of readdirSync(root, { withFileTypes: true })) {
    const match = /^(B\d{2})_/u.exec(item.name);
    if (item.isDirectory() && match && BATCH_CODES.includes(match[1]) && !dirs.has(match[1])) dirs.set(match[1], join(root, item.name));
  }
  const packs = new Map();
  for (const code of BATCH_CODES) {
    const dir = dirs.get(code);
    const pack = { code, source: 'missing', entries: [], relations: [] };
    packs.set(code, pack);
    if (!dir) continue;
    const bundleFile = join(dir, 'bundle.json');
    const shardsDir = join(dir, 'shards');
    const shardNames = existsSync(shardsDir) ? readdirSync(shardsDir).filter((n) => n.endsWith('.bundle.json')).sort() : [];

    if (maxOrder !== null && shardNames.length > 0) {
      let hasHigherMilestone = false;
      const eligible = [];
      for (const name of shardNames) {
        const m = SHARD_RE.exec(name);
        const order = m ? Number(m[2]) : 1;
        if (order > maxOrder) hasHigherMilestone = true;
        else eligible.push(join(shardsDir, name));
      }
      if (hasHigherMilestone || !existsSync(bundleFile)) {
        for (const file of eligible) {
          const bundle = readJson(file);
          if (Array.isArray(bundle.entries)) pack.entries.push(...bundle.entries);
          if (Array.isArray(bundle.lore_relations)) pack.relations.push(...bundle.lore_relations);
        }
        if (eligible.length) pack.source = 'shards';
        continue;
      }
      const mergedBundle = readJson(bundleFile);
      const shardEntries = eligible.map((file) => readJson(file));
      const shardEntryTotal = shardEntries.reduce((sum, b) => sum + (Array.isArray(b.entries) ? b.entries.length : 0), 0);
      if (Array.isArray(mergedBundle.entries) && mergedBundle.entries.length === shardEntryTotal) {
        pack.source = 'bundle';
        pack.entries.push(...mergedBundle.entries);
        if (Array.isArray(mergedBundle.lore_relations)) pack.relations.push(...mergedBundle.lore_relations);
      } else {
        pack.source = 'shards';
        for (const b of shardEntries) {
          if (Array.isArray(b.entries)) pack.entries.push(...b.entries);
          if (Array.isArray(b.lore_relations)) pack.relations.push(...b.lore_relations);
        }
      }
      continue;
    }

    const files = [];
    if (existsSync(bundleFile)) { files.push(bundleFile); pack.source = 'bundle'; }
    else {
      for (const name of shardNames) files.push(join(shardsDir, name));
      if (files.length) pack.source = 'shards';
    }
    for (const file of files) {
      const bundle = readJson(file);
      if (Array.isArray(bundle.entries)) pack.entries.push(...bundle.entries);
      if (Array.isArray(bundle.lore_relations)) pack.relations.push(...bundle.lore_relations);
    }
  }
  return packs;
}

function gate(id, checks, metrics, violations, skipped) {
  return {
    id,
    ok: checks.every(Boolean),
    ...(skipped ? { skipped } : {}),
    metrics,
    violations: violations.slice(0, MAX_VIOLATIONS),
    violationCount: violations.length,
  };
}

export function evaluateG7(packs, evalOptions = {}) {
  const selectedBatches = evalOptions?.batches ?? BATCH_CODES;
  const selectedSet = new Set(selectedBatches);
  const isPartial = Boolean(evalOptions?.batches && selectedBatches.length < BATCH_CODES.length);
  const milestone = evalOptions?.milestone ?? null;

  const batchOf = new Map();
  const allEntries = [];
  for (const pack of packs.values()) {
    for (const entry of pack.entries) {
      if (!entry || typeof entry.id !== 'string') continue;
      batchOf.set(entry.id, pack.code);
      allEntries.push(entry);
    }
  }
  const byBatch = (code) => packs.get(code)?.entries.filter((entry) => entry && typeof entry.id === 'string') ?? [];
  const entries = isPartial ? selectedBatches.flatMap(byBatch) : allEntries;
  const seen = new Set();
  const relations = [];
  let rawRelations = 0;
  for (const pack of packs.values()) {
    for (const rel of pack.relations) {
      rawRelations++;
      if (!rel || typeof rel.src !== 'string' || typeof rel.dst !== 'string') continue;
      const key = JSON.stringify([rel.src, rel.dst, rel.rel]);
      if (seen.has(key)) continue;
      seen.add(key);
      relations.push({ src: rel.src, dst: rel.dst, rel: String(rel.rel), batch: pack.code });
    }
  }
  const degree = new Map();
  const bump = (id) => degree.set(id, (degree.get(id) ?? 0) + 1);
  for (const { src, dst } of relations) { bump(src); if (dst !== src) bump(dst); }
  const deg = (id) => degree.get(id) ?? 0;
  const gates = [];

  // G7.1 closed predicate vocabulary.
  {
    const checkedRels = isPartial ? relations.filter(({ batch }) => selectedSet.has(batch)) : relations;
    const wild = new Map();
    for (const { rel } of checkedRels) if (!PREDICATES.has(rel)) wild.set(rel, (wild.get(rel) ?? 0) + 1);
    const wildEdges = [...wild.values()].reduce((a, b) => a + b, 0);
    gates.push(gate('G7.1', [wildEdges === 0], {
      relations: checkedRels.length, wildVerbs: wild.size, wildEdges,
      standardShare: checkedRels.length > 0 ? round(ratio(checkedRels.length - wildEdges, checkedRels.length)) : 1,
    }, [...wild].sort((a, b) => b[1] - a[1]).map(([rel, count]) => ({ rel, count }))));
  }

  // G7.2 island rate and average degree.
  {
    const scopedCodes = BATCH_CODES.slice(6).filter((code) => selectedSet.has(code));
    const scoped = scopedCodes.flatMap(byBatch);
    const islands = scoped.filter(({ id }) => deg(id) === 0);
    const islandRate = ratio(islands.length, scoped.length);
    const averageDegree = ratio(entries.reduce((sum, { id }) => sum + deg(id), 0), entries.length);
    const checkIslands = !isPartial || scoped.length > 0;
    const checkAvgDeg = !isPartial || entries.length > 0;
    const violations = [];
    if (checkIslands && !(islandRate < 0.02)) violations.push({ check: 'island_rate', value: round(islandRate), limit: '< 0.02' });
    if (checkAvgDeg && !(averageDegree >= 3.2)) violations.push({ check: 'average_degree', value: round(averageDegree), limit: '>= 3.2' });
    violations.push(...islands.map(({ id }) => ({ check: 'island', id, batch: batchOf.get(id) })));
    const edgeCount = isPartial ? relations.filter(({ batch }) => selectedSet.has(batch)).length : relations.length;
    gates.push(gate('G7.2', [
      !checkIslands || islandRate < 0.02,
      !checkAvgDeg || averageDegree >= 3.2,
    ], {
      scopedEntries: scoped.length, islands: islands.length, islandRate: round(islandRate),
      entries: entries.length, averageDegree: round(averageDegree),
      // Informational: the framework's 1.65 baseline is edges per entry, not undirected degree.
      edgesPerEntry: round(ratio(edgeCount, entries.length)),
    }, violations, isPartial && entries.length === 0 ? 'no_entries_in_selected_batches' : undefined));
  }

  // G7.3 critical chains.
  {
    const b24 = byBatch('B24');
    const b22 = byBatch('B22');
    const b20 = byBatch('B20');
    const seeded = new Set();
    const branched = new Set();
    let b20Internal = 0;
    for (const { src, dst, rel } of relations) {
      const from = batchOf.get(src);
      const to = batchOf.get(dst);
      if (rel === 'seeds_event' && from === 'B24' && to === 'B22') seeded.add(src);
      if (rel === 'branches_to' && from === 'B22' && (to === 'B22' || to === 'B08' || to === 'B24')) branched.add(src);
      if (from === 'B20' && to === 'B20' && src !== dst) b20Internal++;
    }
    const seedCoverage = ratio(seeded.size, b24.length);
    const branchCoverage = ratio(branched.size, b22.length);
    const b20Mutual = ratio(2 * b20Internal, b20.length);
    const checkSeed = !isPartial || selectedSet.has('B24');
    const checkBranch = !isPartial || selectedSet.has('B22');
    const checkB20 = !isPartial || selectedSet.has('B20');
    const skipped = isPartial && !checkSeed && !checkBranch && !checkB20 ? 'not_in_selected_batches' : undefined;
    const violations = [];
    if (checkSeed && !(seedCoverage >= 0.5)) violations.push({ check: 'b24_seeds_b22', value: round(seedCoverage), limit: '>= 0.5' });
    if (checkBranch && !(branchCoverage >= 0.4)) violations.push({ check: 'b22_branches', value: round(branchCoverage), limit: '>= 0.4' });
    if (checkB20 && !(b20Mutual >= 3)) violations.push({ check: 'b20_mutual_degree', value: round(b20Mutual), limit: '>= 3.0' });
    gates.push(gate('G7.3', [
      !checkSeed || seedCoverage >= 0.5,
      !checkBranch || branchCoverage >= 0.4,
      !checkB20 || b20Mutual >= 3,
    ], {
      b24Entries: b24.length, b24Seeding: seeded.size, seedCoverage: round(seedCoverage),
      b22Entries: b22.length, b22Branching: branched.size, branchCoverage: round(branchCoverage),
      b20Entries: b20.length, b20InternalEdges: b20Internal, b20MutualDegree: round(b20Mutual),
    }, violations, skipped));
  }

  // G7.4 adventure flooding guard.
  {
    const b22 = byBatch('B22');
    const bound = b22.filter(({ activation }) => activation === 'bound').length;
    const boundShare = ratio(bound, b22.length);
    if (isPartial && !selectedSet.has('B22')) {
      gates.push(gate('G7.4', [true], {
        b22Entries: b22.length, bound, boundShare: round(boundShare), crowdedLocations: 0, crowdedEntries: 0,
      }, [], 'not_in_selected_batches'));
    } else {
      const byLocation = new Map();
      for (const entry of b22) {
        if (typeof entry.location_id !== 'string' || !entry.location_id) continue;
        const list = byLocation.get(entry.location_id) ?? [];
        list.push(entry);
        byLocation.set(entry.location_id, list);
      }
      const hasTimed = (timed) => !!timed && typeof timed === 'object'
        && Object.values(timed).some((value) => value !== undefined && value !== null);
      const violations = [];
      if (!(boundShare <= 0.12)) violations.push({ check: 'bound_share', value: round(boundShare), limit: '<= 0.12' });
      let crowded = 0;
      let crowdedEntries = 0;
      for (const [location, list] of byLocation) {
        if (list.length <= 1) continue;
        crowded++;
        crowdedEntries += list.length;
        for (const entry of list) {
          const reasons = [];
          if (entry.group_key !== 'adv_slot:' + location) reasons.push('group_key');
          if (!hasTimed(entry.timed_json)) reasons.push('timed_json');
          if (reasons.length) violations.push({ check: 'adv_slot', id: entry.id, location_id: location, missing: reasons });
        }
      }
      gates.push(gate('G7.4', [violations.length === 0 && b22.length > 0], {
        b22Entries: b22.length, bound, boundShare: round(boundShare), crowdedLocations: crowded, crowdedEntries,
      }, b22.length ? violations : [{ check: 'empty_batch', batch: 'B22' }, ...violations]));
    }
  }

  const genderOf = (entry) => entry?.body_json?.gender;
  // G7.5 core heroine specificity.
  {
    const b20 = byBatch('B20');
    const b21 = byBatch('B21');
    const checkB20 = !isPartial || selectedSet.has('B20');
    const checkB21 = !isPartial || selectedSet.has('B21');
    if (!checkB20 && !checkB21) {
      gates.push(gate('G7.5', [true], {
        b20Entries: b20.length, b20WithGender: b20.filter(genderOf).length,
        b21Entries: b21.length, b21WithGender: b21.filter(genderOf).length,
        b20Female: b20.filter((e) => genderOf(e) === 'female').length, b20FemaleAnchored: 0, duplicateTags: 0,
      }, [], 'not_in_selected_batches'));
    } else {
      const anchored = new Set();
      for (const { src, dst, rel } of relations) if (rel === 'obsession_anchor') { anchored.add(src); anchored.add(dst); }
      const tags = new Map();
      if (checkB20) {
        for (const entry of b20) {
          const tag = entry.body_json?.uniquenessTag;
          if (typeof tag === 'string' && tag.trim()) {
            const key = tag.trim();
            tags.set(key, [...(tags.get(key) ?? []), entry.id]);
          }
        }
      }
      const violations = [];
      if (checkB20) {
        for (const entry of b20) if (!genderOf(entry)) violations.push({ check: 'gender_missing', batch: 'B20', id: entry.id });
      }
      if (checkB21) {
        for (const entry of b21) if (!genderOf(entry)) violations.push({ check: 'gender_missing', batch: 'B21', id: entry.id });
      }
      const females = b20.filter((entry) => genderOf(entry) === 'female');
      if (checkB20) {
        for (const entry of females) {
          const tag = entry.body_json?.uniquenessTag;
          if (!anchored.has(entry.id)) violations.push({ check: 'obsession_anchor_missing', id: entry.id });
          if (typeof tag !== 'string' || !tag.trim()) violations.push({ check: 'uniqueness_tag_missing', id: entry.id });
        }
      }
      const duplicates = [...tags].filter(([, ids]) => ids.length > 1);
      for (const [tag, ids] of duplicates) violations.push({ check: 'uniqueness_tag_duplicate', tag, ids });
      gates.push(gate('G7.5', [violations.length === 0], {
        b20Entries: b20.length, b20WithGender: b20.filter(genderOf).length,
        b21Entries: b21.length, b21WithGender: b21.filter(genderOf).length,
        b20Female: females.length, b20FemaleAnchored: females.filter(({ id }) => anchored.has(id)).length,
        duplicateTags: duplicates.length,
      }, violations));
    }
  }

  // G7.6 gender and regional balance.
  {
    const count = (list) => {
      let male = 0; let female = 0; let spirit = 0;
      for (const entry of list) {
        const g = genderOf(entry);
        if (g === 'male') male++; else if (g === 'female') female++; else if (g === 'spirit') spirit++;
      }
      return { male, female, spirit };
    };
    const checkedCodes = isPartial ? ['B20', 'B21'].filter((code) => selectedSet.has(code)) : ['B20', 'B21'];
    if (checkedCodes.length === 0) {
      gates.push(gate('G7.6', [true], {}, [], 'not_in_selected_batches'));
    } else {
      const sets = { B20: byBatch('B20'), B21: byBatch('B21') };
      sets.combined = [...sets.B20, ...sets.B21];
      const regionScopes = checkedCodes.length === 2 ? ['B20', 'B21', 'combined'] : checkedCodes;
      const metrics = {};
      const violations = [];
      for (const code of checkedCodes) {
        const c = count(sets[code]);
        const value = ratio(c.female, c.male);
        metrics[code] = { ...c, femaleToMale: round(value) };
        if (!(value >= 1.2 && value <= 1.3)) violations.push({ check: 'female_to_male', batch: code, value: round(value), limit: '[1.20, 1.30]' });
      }
      metrics.regions = {};
      for (const region of MORTAL_REGIONS) {
        metrics.regions[region] = {};
        for (const scope of regionScopes) {
          const c = count(sets[scope].filter((entry) => entry.region === region));
          const share = ratio(c.female, c.male + c.female);
          metrics.regions[region][scope] = { male: c.male, female: c.female, femaleShare: round(share) };
          if (!(share >= 0.53)) violations.push({ check: 'regional_female_share', region, scope, value: round(share), limit: '>= 0.53' });
        }
      }
      gates.push(gate('G7.6', [violations.length === 0], metrics, violations));
    }
  }

  const stats = {
    ...(milestone ? { milestone } : {}),
    ...(isPartial ? { selectedBatches } : {}),
    entries: allEntries.length,
    ...(isPartial ? { scopedBatchEntries: entries.length } : {}),
    relations: relations.length,
    rawRelations,
    batches: Object.fromEntries([...packs.values()].map(({ code, source, entries: list, relations: rels }) =>
      [code, { source, entries: list.length, relations: rels.length }])),
  };
  return { ok: gates.every(({ ok }) => ok), stats, gates };
}

function formatText(report, packRoot) {
  const header = 'G7 graph integrity gate · '
    + (report.stats.milestone ? 'milestone=' + report.stats.milestone + ' · ' : '')
    + packRoot;
  const lines = [header,
    'entries=' + report.stats.entries + ' relations=' + report.stats.relations + ' → ' + (report.ok ? 'PASS' : 'FAIL')];
  for (const g of report.gates) {
    const status = g.skipped ? '[SKIP:' + g.skipped + '] ' : g.ok ? '[PASS] ' : '[FAIL] ';
    lines.push(status + g.id + ' ' + JSON.stringify(g.metrics));
    for (const v of g.violations.slice(0, 10)) lines.push('    - ' + JSON.stringify(v));
    if (g.violationCount > 10) lines.push('    … ' + (g.violationCount - 10) + ' more');
  }
  return lines.join('\n');
}

function main() {
  let options;
  try { options = parseArgs(process.argv.slice(2)); }
  catch (error) { process.stderr.write(String(error.message) + '\n'); process.exit(2); }
  if (options.help) {
    process.stdout.write(
      'Usage: node scripts/validate_m1_graph_g7.mjs [--all | --batches B01,B02,...] [--milestone M1|M2|M3|M4] [--strict] [--json] [--pack-root <dir>]\n',
    );
    return;
  }
  let report;
  try {
    report = evaluateG7(loadPacks(options.packRoot, { milestone: options.milestone }), {
      batches: options.batches,
      milestone: options.milestone,
    });
  } catch (error) { process.stderr.write('G7: ' + String(error.message) + '\n'); process.exit(2); }
  process.stdout.write((options.json ? JSON.stringify(report, null, 2) : formatText(report, options.packRoot)) + '\n');
  process.exitCode = options.strict && !report.ok ? 1 : 0;
}

const invoked = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main();
