#!/usr/bin/env node
// G8 vector discrimination, 420-char rerank window & CSR hub relief gate (V2 master plan §7.2).
// Read-only: never modifies lore packs, canon files, SQLite databases, or engine code.
// Usage: node --disable-warning=ExperimentalWarning scripts/validate_vector_rerank_g8.mjs
//   [--all | --batches B01,B07] [--milestone M1|M2|M3|M4] [--db data/world_master.db]
//   [--pack-root content/lore-packs] [--strict] [--json] [--skip-vectors]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { buildPublicEmbeddingText } from '../apps/server/src/domain/lore/read/embedding-text.ts';
import { scoreUpperTrianglePairs } from '../apps/server/src/domain/lore/read/vector-bridge.ts';

export const MILESTONES = Object.freeze(['M1', 'M2', 'M3', 'M4']);
const MILESTONE_ORDER = new Map(MILESTONES.map((m, i) => [m, i + 1]));
const BATCH_CODES = Array.from({ length: 24 }, (_, i) => 'B' + String(i + 1).padStart(2, '0'));
const SHARD_RE = /^S(\d{2})_m([1-4])_([a-z0-9_]{1,40})\.bundle\.json$/u;
const CONTAINER_RELS = new Set(['located_in', 'member_of', 'belongs_to', 'faction_of']);
const CONTAINER_CATEGORIES = new Set(['location_city', 'sect_force', 'canon_geo', 'canon_fac']);
const SUMMARY_CLICHE_RE = /历史悠久|修士云集|交易繁荣|底蕴深厚|人才辈出/u;
const MAX_FINDINGS = 50;
const RERANK_CORE_CHARS = 220;
const RERANK_DOC_CHARS = 420;
const NODE_WARN_BY_MILESTONE = { M1: 60, M2: 65, M3: 110, M4: 160 };

export const M1_TOP10_HUBS = Object.freeze([
  { id: 'loc.dongcang.qingxi_book_city', title: '青溪书城', m1Degree: 38, m1ContainerDegree: 32 },
  { id: 'loc.nanman.danxue_herb_drying_terrace', title: '丹穴晒药云台', m1Degree: 33, m1ContainerDegree: 31 },
  { id: 'loc.xihuang.huyang_guqu_zhen', title: '胡杨古渠镇', m1Degree: 31, m1ContainerDegree: 27 },
  { id: 'sect.nanman.baicao_yaowang_main', title: '百草药王谷丹房与神农残方院', m1Degree: 31, m1ContainerDegree: 29 },
  { id: 'loc.xihuang.yaoguang_tianchi_cheng', title: '瑶光天池城', m1Degree: 29, m1ContainerDegree: 25 },
  { id: 'loc.zhongtian.qingxiao_debate_cloud_isle', title: '青霄仙域论道云屿', m1Degree: 29, m1ContainerDegree: 26 },
  { id: 'npc.waihai.wangxing_zhinwangren', title: '望星孤岛织网人', m1Degree: 29, m1ContainerDegree: 7 },
  { id: 'loc.dongcang.canglan_immortal_city', title: '沧澜仙城', m1Degree: 28, m1ContainerDegree: 24 },
  { id: 'loc.nanman.zhixing_gu_village', title: '织星灵蛊寨星蝶织丝坊', m1Degree: 28, m1ContainerDegree: 25 },
  { id: 'loc.dongcang.youyue_dark_peak_rim', title: '幽月暗峰外缘', m1Degree: 27, m1ContainerDegree: 24 },
]);

const G82_EXACT_REFINE_FLOOR = 0.818;
const G82_MAX_REFINE_MARGIN = 1e-4;
const round = (value) => (Number.isFinite(value) ? Math.round(value * 10000) / 10000 : null);
const charLen = (text) => [...text].length;

function dotExact(a, b) {
  let sum = 0;
  for (let k = 0; k < a.length; k++) sum += a[k] * b[k];
  return sum;
}

function cleanProse(text, maxChars = 240) {
  if (typeof text !== 'string') return '';
  const cleaned = text.replace(/`?\[\[ref:[^\]\n]+\]\]`?/gu, '').replace(/[*#`]/gu, '').replace(/\s+/gu, ' ').trim();
  const chars = [...cleaned];
  return chars.length <= maxChars ? cleaned : chars.slice(0, maxChars).join('');
}

export function parseBatchSelection(raw) {
  if (!raw || !raw.trim()) throw new Error('--batches requires at least one batch code (e.g. B01,B07)');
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

export function parseArgs(argv) {
  const options = {
    all: false,
    batches: null,
    milestone: null,
    db: 'data/world_master.db',
    packRoot: 'content/lore-packs',
    strict: false,
    json: false,
    skipVectors: false,
    help: false,
  };
  const takeValue = (flag, index) => {
    const value = argv[index];
    if (!value || value.startsWith('--')) throw new Error(flag + ' requires a value');
    return value;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--all') options.all = true;
    else if (arg === '--strict') options.strict = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--skip-vectors') options.skipVectors = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--batches' || arg === '--batch') options.batches = parseBatchSelection(takeValue(arg, ++i));
    else if (arg.startsWith('--batches=')) options.batches = parseBatchSelection(arg.slice('--batches='.length));
    else if (arg.startsWith('--batch=')) options.batches = parseBatchSelection(arg.slice('--batch='.length));
    else if (arg === '--milestone') options.milestone = takeValue('--milestone', ++i);
    else if (arg.startsWith('--milestone=')) options.milestone = arg.slice('--milestone='.length);
    else if (arg === '--db') options.db = takeValue('--db', ++i);
    else if (arg.startsWith('--db=')) options.db = arg.slice('--db='.length);
    else if (arg === '--pack-root') options.packRoot = takeValue('--pack-root', ++i);
    else if (arg.startsWith('--pack-root=')) options.packRoot = arg.slice('--pack-root='.length);
    else throw new Error('Unknown argument: ' + arg);
  }
  if (options.all && options.batches) throw new Error('Cannot combine --all with --batches');
  if (options.milestone !== null && !MILESTONE_ORDER.has(options.milestone)) {
    throw new Error('Invalid --milestone (expected M1|M2|M3|M4): ' + options.milestone);
  }
  return options;
}

/** Loads B01..B24 from shards/*.bundle.json (preserving shard milestone origin) with fallback to bundle.json. */
export function loadPackShards(packRoot, milestoneCap = null) {
  const root = resolve(packRoot);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error('Pack root not found: ' + root);
  const maxOrder = milestoneCap ? MILESTONE_ORDER.get(milestoneCap) : Infinity;
  const dirs = new Map();
  for (const item of readdirSync(root, { withFileTypes: true })) {
    const match = /^(B\d{2})_/u.exec(item.name);
    if (item.isDirectory() && match && BATCH_CODES.includes(match[1]) && !dirs.has(match[1])) {
      dirs.set(match[1], join(root, item.name));
    }
  }

  const packs = new Map();
  const originById = new Map();
  let observedMaxOrder = 1;

  for (const code of BATCH_CODES) {
    const dir = dirs.get(code);
    const pack = { code, category: null, source: 'missing', shardCount: 0, entries: [], relations: [] };
    packs.set(code, pack);
    if (!dir) continue;

    const shardsDir = join(dir, 'shards');
    const shardNames = existsSync(shardsDir)
      ? readdirSync(shardsDir).filter((name) => name.endsWith('.bundle.json')).sort()
      : [];

    if (shardNames.length > 0) {
      pack.source = 'shards';
      for (const file of shardNames) {
        const match = SHARD_RE.exec(file);
        const shardMilestone = match ? 'M' + match[2] : 'M1';
        const order = MILESTONE_ORDER.get(shardMilestone) ?? 1;
        if (order > maxOrder) continue;
        if (order > observedMaxOrder) observedMaxOrder = order;
        const bundle = JSON.parse(readFileSync(join(shardsDir, file), 'utf8'));
        pack.shardCount++;
        for (const entry of bundle.entries ?? []) {
          if (!entry || typeof entry.id !== 'string') continue;
          if (!pack.category && typeof entry.category === 'string') pack.category = entry.category;
          originById.set(entry.id, { batch: code, shardFile: file, milestone: shardMilestone });
          pack.entries.push(entry);
        }
        for (const rel of bundle.lore_relations ?? []) {
          pack.relations.push({ ...rel, shardFile: file, milestone: shardMilestone });
        }
      }
      continue;
    }

    const bundleFile = join(dir, 'bundle.json');
    if (existsSync(bundleFile)) {
      pack.source = 'bundle';
      pack.shardCount = 1;
      const fallbackMilestone = milestoneCap ?? 'M1';
      const bundle = JSON.parse(readFileSync(bundleFile, 'utf8'));
      for (const entry of bundle.entries ?? []) {
        if (!entry || typeof entry.id !== 'string') continue;
        if (!pack.category && typeof entry.category === 'string') pack.category = entry.category;
        originById.set(entry.id, { batch: code, shardFile: 'bundle.json', milestone: fallbackMilestone });
        pack.entries.push(entry);
      }
      for (const rel of bundle.lore_relations ?? []) {
        pack.relations.push({ ...rel, shardFile: 'bundle.json', milestone: fallbackMilestone });
      }
    }
  }

  const effectiveMilestone = milestoneCap ?? MILESTONES[observedMaxOrder - 1] ?? 'M1';
  return { packs, originById, effectiveMilestone };
}

function makeGate(id, errors, warnings, metrics, skipped) {
  return {
    id,
    ok: errors.length === 0,
    ...(skipped ? { skipped } : {}),
    metrics,
    errors: errors.slice(0, MAX_FINDINGS),
    warnings: warnings.slice(0, MAX_FINDINGS),
    errorCount: errors.length,
    warningCount: warnings.length,
  };
}

function extractLineBetween(doc, startMarker, nextMarker) {
  const start = doc.indexOf(startMarker);
  if (start < 0) return null;
  const from = start + startMarker.length;
  if (!nextMarker) return doc.slice(from);
  const end = doc.indexOf(nextMarker, from);
  return end >= 0 ? doc.slice(from, end) : doc.slice(from);
}

/** G8.1: 420-char rerank window check (100% co-sourced with rerank.ts via buildPublicEmbeddingText). */
export function evaluateG8_1(packs, originById, effectiveMilestone, selectedBatches) {
  const errors = [];
  const warnings = [];
  let checkedEntries = 0;
  let newShardEntries = 0;
  let totalDocChars = 0;
  let totalFeatureChars = 0;
  let totalCoreChars = 0;
  let minCoreChars = Infinity;

  let summarySqueezedCount = 0;
  let b20TagTruncatedCount = 0;
  let b22PortalsTruncatedCount = 0;
  let aliasOver45Count = 0;
  let coreUnder80Count = 0;
  let summaryClicheCount = 0;

  const pushCritical = (isLegacyM1, item) => {
    if (isLegacyM1) warnings.push({ ...item, severity: 'warn', downgradedFrom: 'error', reason: 'm1_frozen_baseline' });
    else errors.push({ ...item, severity: 'error' });
  };

  for (const code of selectedBatches) {
    const pack = packs.get(code);
    if (!pack) continue;
    const batchNum = Number(code.slice(1));
    const checkShortCore = (batchNum >= 1 && batchNum <= 19) || batchNum === 24;

    for (const entry of pack.entries) {
      checkedEntries++;
      const origin = originById.get(entry.id) ?? { batch: code, shardFile: 'bundle.json', milestone: 'M1' };
      const isLegacyM1 = effectiveMilestone === 'M1' || origin.milestone === 'M1';
      if (origin.milestone !== 'M1') newShardEntries++;

      const rawText = buildPublicEmbeddingText({
        id: entry.id,
        category: entry.category,
        title: entry.title,
        region: entry.region,
        summary_compact: entry.summary_compact ?? '',
        content_core: entry.content_core ?? '',
        body_json: entry.body_json ?? {},
        keys: Array.isArray(entry.keys) ? entry.keys : [],
      }, { maxCoreChars: RERANK_CORE_CHARS, maxTotalChars: RERANK_DOC_CHARS });
      const doc = rawText.slice(0, RERANK_DOC_CHARS).replace(/[\uD800-\uDBFF]$/u, '');

      const aliasText = extractLineBetween(doc, '\n别名：', '\n特征：') ?? '';
      const featureText = extractLineBetween(doc, '\n特征：', '\n摘要：') ?? '';
      const hasSummary = doc.includes('\n摘要：');
      const coreIndex = doc.indexOf('\n正文：');
      const hasFullSummary = hasSummary && coreIndex >= 0;
      const coreChars = coreIndex >= 0 ? charLen(doc.slice(coreIndex + 4)) : 0;
      const aliasChars = charLen(aliasText);
      const featureChars = charLen(featureText);

      totalDocChars += charLen(doc);
      totalFeatureChars += featureChars;
      totalCoreChars += coreChars;
      if (coreChars < minCoreChars) minCoreChars = coreChars;

      if (!hasFullSummary) {
        summarySqueezedCount++;
        pushCritical(isLegacyM1, {
          check: 'summary_squeezed_out', batch: code, shard: origin.shardFile, milestone: origin.milestone, id: entry.id,
        });
      }

      if (code === 'B20') {
        const rawTag = entry.body_json?.uniquenessTag;
        const hasTag = typeof rawTag === 'string' && rawTag.trim().length > 0;
        if (hasTag) {
          const cleanedTag = cleanProse(rawTag, 240);
          if (!cleanedTag || !featureText.includes(cleanedTag)) {
            b20TagTruncatedCount++;
            pushCritical(isLegacyM1, {
              check: 'b20_uniqueness_truncated', batch: code, shard: origin.shardFile, milestone: origin.milestone, id: entry.id,
            });
          }
        } else if (entry.body_json?.gender === 'female') {
          b20TagTruncatedCount++;
          pushCritical(isLegacyM1, {
            check: 'b20_uniqueness_truncated', batch: code, shard: origin.shardFile, milestone: origin.milestone, id: entry.id,
          });
        }
      }

      if (code === 'B22') {
        const rawPortals = Array.isArray(entry.body_json?.portals) ? entry.body_json.portals.slice(0, 2) : [];
        const cleanedPortals = rawPortals.map((p) => cleanProse(p, 240)).filter(Boolean);
        if (cleanedPortals.length === 0 || cleanedPortals.length < rawPortals.length
          || cleanedPortals.some((portal) => !featureText.includes(portal))) {
          b22PortalsTruncatedCount++;
          pushCritical(isLegacyM1, {
            check: 'b22_portals_truncated', batch: code, shard: origin.shardFile, milestone: origin.milestone, id: entry.id,
          });
        }
      }

      if (aliasChars > 45) {
        aliasOver45Count++;
        warnings.push({
          severity: 'warn', check: 'alias_over_45', batch: code, shard: origin.shardFile,
          milestone: origin.milestone, id: entry.id, aliasChars, limit: 45,
        });
      }

      if (checkShortCore && coreChars < 80) {
        coreUnder80Count++;
        warnings.push({
          severity: 'warn', check: 'core_under_80', batch: code, shard: origin.shardFile,
          milestone: origin.milestone, id: entry.id, coreChars, limit: 80,
        });
      }

      const clicheMatch = SUMMARY_CLICHE_RE.exec(entry.summary_compact ?? '');
      if (clicheMatch) {
        summaryClicheCount++;
        warnings.push({
          severity: 'warn', check: 'summary_cliche', batch: code, shard: origin.shardFile,
          milestone: origin.milestone, id: entry.id, term: clicheMatch[0],
        });
      }
    }
  }

  return makeGate('G8.1', errors, warnings, {
    checkedEntries,
    newShardEntries,
    avgDocChars: round(checkedEntries ? totalDocChars / checkedEntries : 0),
    avgFeatureChars: round(checkedEntries ? totalFeatureChars / checkedEntries : 0),
    avgCoreAliveChars: round(checkedEntries ? totalCoreChars / checkedEntries : 0),
    minCoreAliveChars: checkedEntries ? minCoreChars : 0,
    summarySqueezedOut: summarySqueezedCount,
    b20UniquenessTruncated: b20TagTruncatedCount,
    b22PortalsTruncated: b22PortalsTruncatedCount,
    aliasOver45: aliasOver45Count,
    coreUnder80: coreUnder80Count,
    summaryCliche: summaryClicheCount,
  });
}

/** G8.2: Full-dimension pairwise semantic collision scan from SQLite lore_embeddings. */
export function evaluateG8_2({ dbPath, skipVectors, packs, originById, packRelations, effectiveMilestone, selectedBatches, isPartial }) {
  if (skipVectors) return makeGate('G8.2', [], [], { db: dbPath }, 'skip_vectors');
  const resolvedDb = resolve(dbPath);
  if (!existsSync(resolvedDb)) return makeGate('G8.2', [], [], { db: dbPath }, 'db_missing');

  const maxMilestoneOrder = MILESTONE_ORDER.get(effectiveMilestone) ?? 4;
  const db = new DatabaseSync(resolvedDb, {
    readOnly: true,
    timeout: 5_000,
    enableForeignKeyConstraints: true,
    enableDoubleQuotedStringLiterals: false,
    allowExtension: false,
  });

  let model = '';
  let dim = 0;
  const dbEntries = new Map();
  const vectors = new Map();
  const dbRels = [];

  try {
    db.exec('PRAGMA query_only = ON;');
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => String(r.name)));
    if (!tables.has('meta') || !tables.has('lore_embeddings') || !tables.has('lore_entries')) {
      return makeGate('G8.2', [], [], { db: dbPath }, 'no_embeddings');
    }
    const meta = new Map(db.prepare("SELECT key, value FROM meta WHERE key IN ('embedding_model', 'embedding_dim')").all()
      .map((r) => [String(r.key), String(r.value)]));
    model = meta.get('embedding_model') ?? '';
    dim = Number(meta.get('embedding_dim') ?? '0');
    if (!model.trim() || !Number.isSafeInteger(dim) || dim <= 0) {
      return makeGate('G8.2', [], [], { db: dbPath, model, dim }, 'no_embeddings');
    }

    for (const row of db.prepare(
      "SELECT id, category, title, region, location_id, group_key, body_json FROM lore_entries WHERE status = 'canon'",
    ).all()) {
      const id = String(row.id);
      const origin = originById.get(id);
      if (origin && (MILESTONE_ORDER.get(origin.milestone) ?? 1) > maxMilestoneOrder) continue;
      let body = {};
      if (typeof row.body_json === 'string' && row.body_json) {
        try { body = JSON.parse(row.body_json); } catch { body = {}; }
      }
      dbEntries.set(id, {
        id,
        category: String(row.category),
        title: String(row.title),
        region: String(row.region),
        location_id: typeof row.location_id === 'string' ? row.location_id : null,
        group_key: typeof row.group_key === 'string' ? row.group_key : null,
        body_json: body,
      });
    }

    for (const row of db.prepare('SELECT entry_id, vec FROM lore_embeddings WHERE model = ? AND dim = ? ORDER BY entry_id').all(model, dim)) {
      const id = String(row.entry_id);
      if (!dbEntries.has(id)) continue;
      const blob = row.vec;
      if (!(blob instanceof Uint8Array) || blob.byteLength !== dim * 4) continue;
      const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
      const arr = new Float32Array(dim);
      let normSq = 0;
      for (let i = 0; i < dim; i++) {
        const v = view.getFloat32(i * 4, true);
        arr[i] = v;
        normSq += v * v;
      }
      if (!(normSq > 0) || !Number.isFinite(normSq)) continue;
      const invNorm = 1 / Math.sqrt(normSq);
      for (let i = 0; i < dim; i++) arr[i] *= invNorm;
      vectors.set(id, arr);
    }

    if (tables.has('lore_relations')) {
      for (const row of db.prepare('SELECT src, dst, rel FROM lore_relations').all()) {
        if (typeof row.src === 'string' && typeof row.dst === 'string' && typeof row.rel === 'string') {
          dbRels.push({ src: row.src, dst: row.dst, rel: row.rel });
        }
      }
    }
  } finally {
    db.close();
  }

  if (vectors.size === 0) return makeGate('G8.2', [], [], { db: dbPath, model, dim }, 'no_embeddings');

  const directRelPairs = new Set();
  const locatedInParents = new Map();
  const addParent = (id, parent) => {
    if (!id || !parent || id === parent) return;
    let set = locatedInParents.get(id);
    if (!set) { set = new Set(); locatedInParents.set(id, set); }
    set.add(parent);
  };
  for (const entry of dbEntries.values()) if (entry.location_id) addParent(entry.id, entry.location_id);
  for (const rel of [...packRelations, ...dbRels]) {
    directRelPairs.add(rel.src + '\0' + rel.dst);
    directRelPairs.add(rel.dst + '\0' + rel.src);
    if (rel.rel === 'located_in') addParent(rel.src, rel.dst);
  }

  const isSameCityB07 = (a, b) => {
    if (a.location_id && a.location_id === b.location_id) return true;
    if (a.location_id === b.id || b.location_id === a.id) return true;
    const pa = locatedInParents.get(a.id);
    const pb = locatedInParents.get(b.id);
    if (pa?.has(b.id) || pb?.has(a.id)) return true;
    if (pa && pb) for (const parent of pa) if (pb.has(parent)) return true;
    return false;
  };

  const selectedSet = new Set(selectedBatches);
  const selectedCategories = new Set(
    selectedBatches.map((code) => packs.get(code)?.category).filter((cat) => typeof cat === 'string'),
  );
  const byCategory = new Map();
  for (const [id, entry] of dbEntries) {
    if (!vectors.has(id)) continue;
    if (isPartial && !selectedCategories.has(entry.category)) continue;
    let list = byCategory.get(entry.category);
    if (!list) { list = []; byCategory.set(entry.category, list); }
    list.push(entry);
  }

  const errors = [];
  const warnings = [];
  const maxCosineByCategory = {};
  let pairsCompared = 0;
  let globalMaxCosine = 0;
  let b20FemaleMaxCosine = 0;
  let b22SameSlotMaxCosine = 0;
  let legacyDowngraded = 0;

  const pushCriticalPair = (isLegacyPair, payload) => {
    if (isLegacyPair) {
      legacyDowngraded++;
      warnings.push({ ...payload, severity: 'warn', downgradedFrom: 'error', reason: 'm1_frozen_baseline' });
    } else {
      errors.push({ ...payload, severity: 'error' });
    }
  };

  for (const [category, list] of [...byCategory.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    let catMax = 0;
    const n = list.length;
    if (n > 1) {
      const catVectors = new Array(n);
      const origins = new Array(n);
      const isSelected = isPartial ? new Uint8Array(n) : null;
      const isFemale = category === 'npc_core' ? new Uint8Array(n) : null;
      const advSlots = category === 'event_adventure' ? new Array(n) : null;
      for (let idx = 0; idx < n; idx++) {
        const entry = list[idx];
        catVectors[idx] = vectors.get(entry.id);
        const orig = originById.get(entry.id);
        origins[idx] = orig;
        if (isSelected && orig && selectedSet.has(orig.batch)) isSelected[idx] = 1;
        if (isFemale && entry.body_json?.gender === 'female') isFemale[idx] = 1;
        if (advSlots) advSlots[idx] = entry.group_key?.startsWith('adv_slot:') ? entry.group_key : null;
      }

      scoreUpperTrianglePairs(catVectors, dim, (i, j, rawCos) => {
        if (isSelected && !isSelected[i] && !isSelected[j]) return;
        pairsCompared++;
        const bothFemale = isFemale !== null && isFemale[i] === 1 && isFemale[j] === 1;
        const sameAdvSlot = advSlots !== null && advSlots[i] !== null && advSlots[i] === advSlots[j];

        let cos = rawCos;
        if (
          rawCos >= G82_EXACT_REFINE_FLOOR
          || rawCos > catMax - G82_MAX_REFINE_MARGIN
          || (bothFemale && rawCos > b20FemaleMaxCosine - G82_MAX_REFINE_MARGIN)
          || (sameAdvSlot && rawCos > b22SameSlotMaxCosine - G82_MAX_REFINE_MARGIN)
        ) {
          cos = dotExact(catVectors[i], catVectors[j]);
        }

        if (cos > catMax) catMax = cos;
        if (cos > globalMaxCosine) globalMaxCosine = cos;
        if (bothFemale && cos > b20FemaleMaxCosine) b20FemaleMaxCosine = cos;
        if (sameAdvSlot && cos > b22SameSlotMaxCosine) b22SameSlotMaxCosine = cos;

        if (cos <= 0.82) return;

        const a = list[i];
        const b = list[j];
        const mA = origins[i]?.milestone ?? 'M1';
        const mB = origins[j]?.milestone ?? 'M1';
        const isLegacyPair = effectiveMilestone === 'M1' || (mA === 'M1' && mB === 'M1');
        const roundedCos = round(cos);

        if (cos > 0.88) {
          pushCriticalPair(isLegacyPair, {
            check: 'same_category_cos_gt_088', category, a: a.id, b: b.id,
            milestones: [mA, mB], cosine: roundedCos, limit: 0.88,
          });
        }

        if (bothFemale) {
          if (cos > 0.86) {
            pushCriticalPair(isLegacyPair, {
              check: 'b20_female_cos_gt_086', category, a: a.id, b: b.id,
              milestones: [mA, mB], cosine: roundedCos, limit: 0.86,
            });
          } else if (cos > 0.84 && !directRelPairs.has(a.id + '\0' + b.id)) {
            warnings.push({
              severity: 'warn', check: 'b20_female_unrelated_cos_warn', category,
              a: a.id, b: b.id, milestones: [mA, mB], cosine: roundedCos, range: '(0.84, 0.86]',
            });
          }
        }

        if (sameAdvSlot) {
          pushCriticalPair(isLegacyPair, {
            check: 'b22_adv_slot_cos_gt_082', category, group_key: a.group_key,
            a: a.id, b: b.id, milestones: [mA, mB], cosine: roundedCos, limit: 0.82,
          });
        }

        if (category === 'location_city' && cos > 0.84 && cos <= 0.88 && isSameCityB07(a, b)) {
          warnings.push({
            severity: 'warn', check: 'b07_same_city_cos_warn', category,
            a: a.id, b: b.id, milestones: [mA, mB], cosine: roundedCos, range: '(0.84, 0.88]',
          });
        }

        if (category === 'rumor_lore' && cos > 0.84 && cos <= 0.88 && a.region === b.region) {
          warnings.push({
            severity: 'warn', check: 'b24_same_region_cos_warn', category, region: a.region,
            a: a.id, b: b.id, milestones: [mA, mB], cosine: roundedCos, range: '(0.84, 0.88]',
          });
        }
      });
      maxCosineByCategory[category] = round(catMax);
    }
  }

  return makeGate('G8.2', errors, warnings, {
    db: dbPath,
    model,
    dim,
    embeddedEntries: vectors.size,
    categoriesScanned: byCategory.size,
    pairsCompared,
    globalMaxCosine: round(globalMaxCosine),
    b20FemaleMaxCosine: round(b20FemaleMaxCosine),
    b22SameSlotMaxCosine: round(b22SameSlotMaxCosine),
    m1LegacyDowngraded: legacyDowngraded,
    maxCosineByCategory,
  });
}

/** G8.3: CSR hub degree & container-edge relief monitor across all 24 batches. */
export function evaluateG8_3({ packs, packRelations, effectiveMilestone, selectedBatches, isPartial }) {
  const entryById = new Map();
  for (const pack of packs.values()) {
    for (const entry of pack.entries) entryById.set(entry.id, entry);
  }

  const totalDeg = new Map();
  const containerDeg = new Map();
  const touchedBySelected = new Set();
  const selectedSet = new Set(selectedBatches);

  const bump = (map, id) => map.set(id, (map.get(id) ?? 0) + 1);
  for (const { src, dst, rel, batch } of packRelations) {
    bump(totalDeg, src);
    if (dst !== src) bump(totalDeg, dst);
    if (CONTAINER_RELS.has(rel)) {
      bump(containerDeg, src);
      if (dst !== src) bump(containerDeg, dst);
    }
    if (!isPartial || selectedSet.has(batch)) {
      touchedBySelected.add(src);
      touchedBySelected.add(dst);
    }
  }

  const isContainerHub = (id) => {
    const cat = entryById.get(id)?.category;
    if (cat && CONTAINER_CATEGORIES.has(cat)) return true;
    return /^(?:loc\.|sect\.|wy-v07-geo-|wy-v09-fac-)/iu.test(id);
  };

  const errors = [];
  const warnings = [];
  const isM2Plus = (MILESTONE_ORDER.get(effectiveMilestone) ?? 1) >= 2;
  const nodeWarnLimit = NODE_WARN_BY_MILESTONE[effectiveMilestone] ?? 65;

  const sortedNodes = [...totalDeg.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (const [id, degree] of sortedNodes) {
    if (isPartial && !touchedBySelected.has(id)) continue;
    const cDeg = containerDeg.get(id) ?? 0;
    const containerNode = isContainerHub(id);

    if (isM2Plus && containerNode && degree > 85) {
      errors.push({
        severity: 'error', check: 'container_hub_degree_gt_85', id,
        title: entryById.get(id)?.title ?? null, degree, containerDegree: cDeg, limit: 85,
      });
    } else if (!isM2Plus && containerNode && degree > 60) {
      warnings.push({
        severity: 'warn', check: 'm1_container_hub_degree_gt_60', id,
        title: entryById.get(id)?.title ?? null, degree, containerDegree: cDeg, limit: 60,
      });
    } else if (degree > nodeWarnLimit) {
      warnings.push({
        severity: 'warn', check: 'node_degree_gt_warn', id,
        title: entryById.get(id)?.title ?? null, degree, containerDegree: cDeg, limit: nodeWarnLimit,
      });
    }
  }

  const m1Top10Comparison = M1_TOP10_HUBS.map(({ id, title, m1Degree, m1ContainerDegree }) => {
    const degree = totalDeg.get(id) ?? 0;
    const cDeg = containerDeg.get(id) ?? 0;
    const deltaDegree = degree - m1Degree;
    const deltaContainerDegree = cDeg - m1ContainerDegree;
    if (isM2Plus && deltaContainerDegree > 8 && (!isPartial || touchedBySelected.has(id))) {
      warnings.push({
        severity: 'warn', check: 'm1_top10_container_growth_gt_8', id, title,
        m1ContainerDegree, containerDegree: cDeg, deltaContainerDegree, limit: 8,
      });
    }
    return {
      id,
      title,
      m1Degree,
      m1ContainerDegree,
      degree,
      containerDegree: cDeg,
      causalDegree: degree - cDeg,
      deltaDegree,
      deltaContainerDegree,
      invSqrtDegree: degree > 0 ? round(1 / Math.sqrt(degree)) : null,
    };
  });

  const topHubs = sortedNodes.slice(0, 10).map(([id, degree]) => {
    const cDeg = containerDeg.get(id) ?? 0;
    return {
      id,
      title: entryById.get(id)?.title ?? null,
      isContainerHub: isContainerHub(id),
      degree,
      containerDegree: cDeg,
      causalDegree: degree - cDeg,
    };
  });

  const maxContainerEntry = sortedNodes.find(([id]) => isContainerHub(id));
  return makeGate('G8.3', errors, warnings, {
    nodesInGraph: totalDeg.size,
    relationsInGraph: packRelations.length,
    containerEdges: packRelations.filter((r) => CONTAINER_RELS.has(r.rel)).length,
    maxNodeDegree: sortedNodes[0]?.[1] ?? 0,
    maxNodeId: sortedNodes[0]?.[0] ?? null,
    maxContainerDegree: maxContainerEntry?.[1] ?? 0,
    maxContainerId: maxContainerEntry?.[0] ?? null,
    containerErrorLimit: isM2Plus ? 85 : null,
    nodeWarnLimit,
    topHubs,
    m1Top10Comparison,
  });
}

export function evaluateG8(options) {
  const { packs, originById, effectiveMilestone } = loadPackShards(options.packRoot, options.milestone);
  const selectedBatches = options.batches ?? BATCH_CODES;
  const isPartial = Boolean(options.batches && selectedBatches.length < BATCH_CODES.length);

  const seenRels = new Set();
  const packRelations = [];
  let rawRelations = 0;
  for (const pack of packs.values()) {
    for (const rel of pack.relations) {
      rawRelations++;
      if (!rel || typeof rel.src !== 'string' || typeof rel.dst !== 'string' || typeof rel.rel !== 'string') continue;
      const key = JSON.stringify([rel.src, rel.dst, rel.rel]);
      if (seenRels.has(key)) continue;
      seenRels.add(key);
      packRelations.push({ src: rel.src, dst: rel.dst, rel: rel.rel, batch: pack.code, milestone: rel.milestone });
    }
  }

  const g81 = evaluateG8_1(packs, originById, effectiveMilestone, selectedBatches);
  const g82 = evaluateG8_2({
    dbPath: options.db,
    skipVectors: options.skipVectors,
    packs,
    originById,
    packRelations,
    effectiveMilestone,
    selectedBatches,
    isPartial,
  });
  const g83 = evaluateG8_3({ packs, packRelations, effectiveMilestone, selectedBatches, isPartial });
  const gates = [g81, g82, g83];

  const totalPackEntries = [...packs.values()].reduce((sum, p) => sum + p.entries.length, 0);
  return {
    ok: gates.every((g) => g.ok),
    milestone: effectiveMilestone,
    stats: {
      packEntries: totalPackEntries,
      checkedBatches: selectedBatches.length,
      ...(isPartial ? { selectedBatches } : {}),
      relations: packRelations.length,
      rawRelations,
      batches: Object.fromEntries([...packs.values()].map((p) => [
        p.code, { source: p.source, shards: p.shardCount, entries: p.entries.length, relations: p.relations.length },
      ])),
    },
    gates,
  };
}

function formatText(report, packRoot) {
  const lines = [
    `G8 vector/rerank/hub gate · milestone=${report.milestone} · ${packRoot}`,
    `packEntries=${report.stats.packEntries} relations=${report.stats.relations} → ${report.ok ? 'PASS' : 'FAIL'}`,
  ];
  for (const g of report.gates) {
    const tag = g.skipped ? `[SKIP:${g.skipped}]` : g.ok ? '[PASS]' : '[FAIL]';
    const { m1Top10Comparison, topHubs, maxCosineByCategory, ...summaryMetrics } = g.metrics;
    lines.push(`${tag} ${g.id} errors=${g.errorCount} warnings=${g.warningCount} ${JSON.stringify(summaryMetrics)}`);
    if (m1Top10Comparison) {
      lines.push('  M1 Top 10 hubs: ' + m1Top10Comparison
        .map((h) => `${h.id}:${h.m1Degree}->${h.degree}(cont ${h.m1ContainerDegree}->${h.containerDegree})`).join(', '));
    }
    for (const err of g.errors.slice(0, 10)) lines.push('  [ERROR] ' + JSON.stringify(err));
    if (g.errorCount > 10) lines.push(`  … ${g.errorCount - 10} more errors`);
    for (const warn of g.warnings.slice(0, 5)) lines.push('  [WARN]  ' + JSON.stringify(warn));
    if (g.warningCount > 5) lines.push(`  … ${g.warningCount - 5} more warnings`);
  }
  return lines.join('\n');
}

const USAGE = [
  'Usage: node --disable-warning=ExperimentalWarning scripts/validate_vector_rerank_g8.mjs [options]',
  '  --all                      Scan all 24 lore pack batches (default)',
  '  --batches B01,B07          Scan specific comma-separated batches or ranges (e.g. B01-B10)',
  '  --milestone M1|M2|M3|M4    Target milestone cap & threshold tier (default: inferred from shards)',
  '  --db <path>                Read-only SQLite master DB path (default: data/world_master.db)',
  '  --pack-root <dir>          Lore packs directory (default: content/lore-packs)',
  '  --skip-vectors             Skip G8.2 SQLite vector cosine scan; run G8.1 + G8.3 only',
  '  --strict                   Exit 1 when any gate reports errors',
  '  --json                     Print structured JSON report',
].join('\n');

function main() {
  let options;
  try { options = parseArgs(process.argv.slice(2)); }
  catch (error) { process.stderr.write('G8: ' + String(error.message) + '\n' + USAGE + '\n'); process.exit(2); }
  if (options.help) {
    process.stdout.write(USAGE + '\n');
    return;
  }
  let report;
  try { report = evaluateG8(options); }
  catch (error) { process.stderr.write('G8: ' + String(error.message) + '\n'); process.exit(2); }
  process.stdout.write((options.json ? JSON.stringify(report, null, 2) : formatText(report, options.packRoot)) + '\n');
  process.exitCode = options.strict && !report.ok ? 1 : 0;
}

const invoked = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main();
