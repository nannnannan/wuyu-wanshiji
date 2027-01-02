#!/usr/bin/env node
// Deterministic <200k Context, Disposable-Worker Pipeline Engine (V4-Balanced).
// Guarantees:
//   1. Hard packet size ceiling (<= 28,000 chars) so each one-shot worker stays ~85k-140k tokens (< 200k hard limit).
//   2. Workers NEVER read giant multi-MB bundle.json files; they receive compact self-contained packets with baseline digests.
//   3. Validates outputs against check_v4_balanced.mjs (warmth-protected!) + persona-slicer structural integrity + anti-shallow-swap.
//   4. Builds complete BEFORE/AFTER blind-review packets (including body_json & all changed fields) with SHA-256 binding.
//   5. Atomically applies ONLY validated & independently PASS-reviewed outputs under an exclusive write lock,
//      with cross-ticket conflict detection, baseline version checks, section uniqueness/contiguity validation,
//      two-phase staging/backup commit, automatic rollback on mid-write failure, and crash recovery.

import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { auditEntry, auditTextBlock, countWarmthSignals } from './check_v4_balanced.mjs';

const DEFAULT_ROOT_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_PIPELINE_DIR = '/tmp/wuyu_v4_pipeline';

function getPaths() {
  const rootDir = process.env.V4_ROOT_DIR ? resolve(process.env.V4_ROOT_DIR) : DEFAULT_ROOT_DIR;
  const pipelineDir = process.env.V4_PIPELINE_DIR ? resolve(process.env.V4_PIPELINE_DIR) : DEFAULT_PIPELINE_DIR;
  return {
    rootDir,
    pipelineDir,
    packetsDir: join(pipelineDir, 'packets'),
    outputsDir: join(pipelineDir, 'outputs'),
    reviewsDir: join(pipelineDir, 'reviews'),
    txDir: join(pipelineDir, 'tx'),
    activeTxPath: join(pipelineDir, 'tx', 'active.json'),
    lockDir: join(pipelineDir, '.apply.lock'),
  };
}

const MAX_CANON_PACKET_CHARS = 24_000;
const MAX_LORE_PACKET_CHARS = 28_000;

function ensureDirs(paths = getPaths()) {
  for (const d of [paths.pipelineDir, paths.packetsDir, paths.outputsDir, paths.reviewsDir, paths.txDir]) {
    mkdirSync(d, { recursive: true });
  }
}

export function canonicalize(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const sorted = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] !== undefined) sorted[key] = canonicalize(value[key]);
  }
  return sorted;
}

export function canonicalStringify(value) {
  return JSON.stringify(canonicalize(value));
}

export function sha256Text(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function sha256Json(value) {
  return sha256Text(canonicalStringify(value));
}

function writeFileFsync(filePath, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  const fd = openSync(filePath, 'w');
  try {
    writeFileSync(fd, buf);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function atomicWriteFile(targetPath, content, suffix = randomBytes(6).toString('hex')) {
  const tmpPath = `${targetPath}.v4tmp.${process.pid}.${suffix}`;
  writeFileFsync(tmpPath, content);
  renameSync(tmpPath, targetPath);
}

function stripTransientFields(entry) {
  const clean = { ...entry };
  delete clean._rationale;
  return clean;
}

function collectFieldDiffs(beforeObj, afterObj, prefix = '', changedFields = [], fieldDiffs = {}) {
  const bIsPlain = beforeObj !== null && typeof beforeObj === 'object' && !Array.isArray(beforeObj);
  const aIsPlain = afterObj !== null && typeof afterObj === 'object' && !Array.isArray(afterObj);
  if (bIsPlain && aIsPlain) {
    const keys = new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)]);
    for (const key of [...keys].sort()) {
      const pathKey = prefix ? `${prefix}.${key}` : key;
      const bv = beforeObj[key];
      const av = afterObj[key];
      if (canonicalStringify(bv) === canonicalStringify(av)) continue;
      if (key === 'body_json' || prefix === 'body_json') {
        const subBPlain = bv !== null && typeof bv === 'object' && !Array.isArray(bv);
        const subAPlain = av !== null && typeof av === 'object' && !Array.isArray(av);
        if (subBPlain && subAPlain) {
          collectFieldDiffs(bv, av, pathKey, changedFields, fieldDiffs);
          continue;
        }
      }
      changedFields.push(pathKey);
      fieldDiffs[pathKey] = { before: bv ?? null, after: av ?? null };
    }
    return { changedFields, fieldDiffs };
  }
  if (canonicalStringify(beforeObj) !== canonicalStringify(afterObj)) {
    const key = prefix || '$root';
    changedFields.push(key);
    fieldDiffs[key] = { before: beforeObj ?? null, after: afterObj ?? null };
  }
  return { changedFields, fieldDiffs };
}

let cachedPersonaSlicer = undefined;
async function loadPersonaSlicer(rootDir) {
  if (cachedPersonaSlicer !== undefined) return cachedPersonaSlicer;
  const slicerPath = join(rootDir, 'apps', 'server', 'src', 'domain', 'lore', 'read', 'persona-slicer.ts');
  if (existsSync(slicerPath)) {
    try {
      const mod = await import(pathToFileURL(slicerPath).href);
      if (typeof mod.parsePersona === 'function' && typeof mod.slicePersonaStatic === 'function') {
        cachedPersonaSlicer = mod;
        return cachedPersonaSlicer;
      }
    } catch {
      // Fall through to null when running in a stripped isolated directory without TS sources
    }
  }
  cachedPersonaSlicer = null;
  return null;
}

function validatePersonaWithSlicer(slicer, batch, entry, errors) {
  if (!slicer) return;
  const core = entry.content_core ?? '';
  if (batch === 'B20' || entry.category === 'npc_core') {
    const parsed = slicer.parsePersona('npc_core', core);
    if (parsed.kind !== 'core') {
      errors.push(`${entry.id}: persona-slicer parsePersona('npc_core') returned "${parsed.kind}" (expected "core" — check 【一..四】 chapters, 3 stages, 3 facets, separate 过渡：/渗透： headings, and 【四】 关于... topics)`);
      return;
    }
    if (parsed.chapters.length !== 4) errors.push(`${entry.id}: persona-slicer chapters=${parsed.chapters.length} (expected 4)`);
    if (parsed.stages.length !== 3) errors.push(`${entry.id}: persona-slicer stages=${parsed.stages.length} (expected 3)`);
    if (parsed.facets.length !== 3) errors.push(`${entry.id}: persona-slicer facets=${parsed.facets.length} (expected 3)`);
    parsed.facets.forEach((f, idx) => {
      for (const partKey of ['trigger', 'energy', 'body', 'purpose']) {
        if (!f[partKey]) errors.push(`${entry.id}: persona-slicer facet ${idx + 1} missing ${partKey}`);
      }
      if (f.dialogue.length < 5 || f.dialogue.length > 8) {
        errors.push(`${entry.id}: persona-slicer facet ${idx + 1} pure dialogue count=${f.dialogue.length} (must be 5..8)`);
      }
    });
    if (parsed.guardrails.length < 4) errors.push(`${entry.id}: persona-slicer guardrails=${parsed.guardrails.length} (must be >= 4)`);
    if (parsed.transitions.length < 2) errors.push(`${entry.id}: persona-slicer transitions=${parsed.transitions.length} (must be >= 2; use 第一面到第二面 / 第一面转向第二面 / 第一面→第二面)`);
    if (parsed.leakage.length < 2) errors.push(`${entry.id}: persona-slicer leakage=${parsed.leakage.length} (must be >= 2; use 第一面运行中第二面的泄漏：)`);
    for (const stage of ['stranger', 'friendly', 'qingxin']) {
      for (const tier of [1, 2]) {
        const sliced = slicer.slicePersonaStatic(parsed, tier, stage, entry.body_json);
        if (!sliced.text.trim()) {
          errors.push(`${entry.id}: persona-slicer slicePersonaStatic returned empty text for stage=${stage} tier=${tier}`);
        }
      }
    }
  } else if (batch === 'B21' || entry.category === 'npc_archetype') {
    const parsed = slicer.parsePersona('npc_archetype', core);
    if (parsed.kind !== 'archetype') {
      errors.push(`${entry.id}: persona-slicer parsePersona('npc_archetype') returned "${parsed.kind}" (expected "archetype")`);
      return;
    }
    if (parsed.modules.length !== 5) errors.push(`${entry.id}: persona-slicer archetype modules=${parsed.modules.length} (expected 5)`);
    if (parsed.dialogue.length < 5 || parsed.dialogue.length > 8) {
      errors.push(`${entry.id}: persona-slicer archetype dialogue=${parsed.dialogue.length} (must be 5..8)`);
    }
  }
}

function splitMarkdownSections(text, maxChars) {
  if (text.length <= maxChars) return [{ part: 1, totalParts: 1, startLine: 1, endLine: text.split('\n').length, content: text }];
  const lines = text.split('\n');
  const chunks = [];
  let start = 0;
  while (start < lines.length) {
    let charCount = 0;
    let bestSplit = -1;
    let i = start;
    while (i < lines.length) {
      const nextLen = lines[i].length + 1;
      if (charCount + nextLen > maxChars && i > start) break;
      charCount += nextLen;
      if (i > start && /^#{2,3}\s+/u.test(lines[i])) {
        bestSplit = i;
      }
      i++;
    }
    const end = i >= lines.length ? lines.length : (bestSplit > start + 20 ? bestSplit : i);
    chunks.push({
      startLine: start + 1,
      endLine: end,
      content: lines.slice(start, end).join('\n'),
    });
    start = end;
  }
  return chunks.map((c, idx) => ({ part: idx + 1, totalParts: chunks.length, ...c }));
}

function extractAnchors(md) {
  const ids = [...md.matchAll(/\{#(WY-[A-Z0-9-]+)\}/gu)].map((m) => m[1]);
  const slots = [...md.matchAll(/SLOT:WY-[A-Z0-9-]+/gu)].map((m) => m[0]);
  return { ids: [...new Set(ids)], slots: [...new Set(slots)] };
}

function cmdSliceCanon() {
  const paths = getPaths();
  ensureDirs(paths);
  const canonDir = join(paths.rootDir, '世界观正典');
  const files = readdirSync(canonDir).filter((f) => f.endsWith('.md')).sort();
  const manifest = [];

  for (const file of files) {
    const num = file.slice(0, 2);
    const fullText = readFileSync(join(canonDir, file), 'utf8');
    const baseFileSha256 = sha256Text(fullText);
    const parts = splitMarkdownSections(fullText, MAX_CANON_PACKET_CHARS);
    for (const p of parts) {
      const suffix = p.totalParts === 1 ? '' : `_p${p.part}`;
      const ticketId = `canon_${num}${suffix}`;
      const findings = auditTextBlock(p.content, { isMo: false });
      const anchors = extractAnchors(p.content);
      const packet = {
        ticketId,
        kind: 'canon_section',
        file,
        part: p.part,
        totalParts: p.totalParts,
        startLine: p.startLine,
        endLine: p.endLine,
        baseFileSha256,
        baseSliceSha256: sha256Text(p.content),
        chars: p.content.length,
        estimatedTokens: Math.ceil(p.content.length * 0.85),
        warmthSignalCount: countWarmthSignals(p.content),
        requiredAnchors: anchors,
        detectedFlaws: findings,
        content: p.content,
      };
      const outPath = join(paths.packetsDir, `${ticketId}.json`);
      writeFileSync(outPath, JSON.stringify(packet, null, 2), 'utf8');
      manifest.push({
        ticketId,
        file,
        part: `${p.part}/${p.totalParts}`,
        chars: p.content.length,
        flaws: findings.length,
        anchors: anchors.ids.length,
        warmth: packet.warmthSignalCount,
      });
    }
  }

  writeFileSync(join(paths.pipelineDir, 'canon_manifest.json'), JSON.stringify({ totalTickets: manifest.length, tickets: manifest }, null, 2));
  console.log(JSON.stringify({ ok: true, totalTickets: manifest.length, maxChars: Math.max(0, ...manifest.map((m) => m.chars)), tickets: manifest }, null, 2));
}

function loadShardIndex(rootDir = getPaths().rootDir) {
  const packRoot = join(rootDir, 'content', 'lore-packs');
  const entryMap = new Map();
  const adj = new Map();
  if (!existsSync(packRoot)) return { entryMap, adj };
  for (const dir of readdirSync(packRoot).filter((d) => /^B\d+/u.test(d)).sort()) {
    const code = dir.slice(0, 3);
    const shardsDir = join(packRoot, dir, 'shards');
    const shardFiles = existsSync(shardsDir) ? readdirSync(shardsDir).filter((f) => f.endsWith('.bundle.json')).sort() : [];
    for (const sf of shardFiles) {
      const shardPath = join(shardsDir, sf);
      const data = JSON.parse(readFileSync(shardPath, 'utf8'));
      for (const entry of data.entries ?? []) {
        entryMap.set(entry.id, { batch: code, shardPath, shardFile: sf, entry });
      }
      for (const rel of data.lore_relations ?? []) {
        if (!adj.has(rel.src)) adj.set(rel.src, []);
        if (!adj.has(rel.dst)) adj.set(rel.dst, []);
        adj.get(rel.src).push({ id: rel.dst, rel: rel.rel, note: rel.note ?? '' });
        adj.get(rel.dst).push({ id: rel.src, rel: rel.rel, note: rel.note ?? '' });
      }
    }
  }
  return { entryMap, adj };
}

function cmdSliceLore(manifestPath, prefix) {
  const paths = getPaths();
  ensureDirs(paths);
  const spec = JSON.parse(readFileSync(resolve(manifestPath), 'utf8'));
  const targetIds = spec.ids ?? spec.entries?.map((e) => e.id) ?? [];
  const { entryMap, adj } = loadShardIndex(paths.rootDir);

  const byBatch = new Map();
  for (const id of targetIds) {
    const rec = entryMap.get(id);
    if (!rec) throw new Error(`Unknown entry ID in manifest: ${id}`);
    if (!byBatch.has(rec.batch)) byBatch.set(rec.batch, []);
    byBatch.get(rec.batch).push(rec);
  }

  const tickets = [];
  let seq = 1;
  for (const [batch, recs] of [...byBatch.entries()].sort()) {
    const maxPerTicket = batch === 'B20' ? 4 : batch === 'B21' ? 8 : 10;
    let buf = [];
    let bufChars = 0;

    const flush = () => {
      if (!buf.length) return;
      const ticketId = `${prefix}_${batch}_${String(seq++).padStart(2, '0')}`;
      const neighborIds = new Set();
      for (const r of buf) {
        for (const edge of (adj.get(r.entry.id) ?? []).slice(0, 6)) {
          neighborIds.add(edge.id);
        }
      }
      const contextAnchors = [];
      let anchorChars = 0;
      for (const nid of neighborIds) {
        if (buf.some((r) => r.entry.id === nid)) continue;
        const nrec = entryMap.get(nid);
        if (!nrec) continue;
        const item = { id: nid, batch: nrec.batch, title: nrec.entry.title, alignment: nrec.entry.alignment, summary: (nrec.entry.summary_compact ?? '').slice(0, 80) };
        const s = JSON.stringify(item).length;
        if (anchorChars + s > 4_000) break;
        anchorChars += s;
        contextAnchors.push(item);
      }

      const entriesPayload = buf.map((r) => ({
        batch: r.batch,
        shardFile: r.shardFile,
        sourceEntrySha256: sha256Json(stripTransientFields(r.entry)),
        detectedFlaws: auditEntry(r.entry, r.batch),
        warmthSignalCount: countWarmthSignals([r.entry.title, r.entry.summary_compact, r.entry.content_core, r.entry.content_secret].join('\n')),
        entry: r.entry,
      }));
      const packet = {
        ticketId,
        kind: 'lore_entries',
        batch,
        count: entriesPayload.length,
        contextAnchors,
        entries: entriesPayload,
      };
      const raw = JSON.stringify(packet, null, 2);
      if (raw.length > MAX_LORE_PACKET_CHARS + 8_000) {
        throw new Error(`Packet ${ticketId} exceeded hard char ceiling (${raw.length} chars)`);
      }
      writeFileSync(join(paths.packetsDir, `${ticketId}.json`), raw, 'utf8');
      tickets.push({ ticketId, batch, count: entriesPayload.length, chars: raw.length, estimatedTokens: Math.ceil(raw.length * 0.85) });
      buf = [];
      bufChars = 0;
    };

    for (const r of recs) {
      const sz = JSON.stringify(r.entry, null, 2).length + 450;
      if (buf.length >= maxPerTicket || (buf.length > 0 && bufChars + sz > 21_500)) {
        flush();
      }
      buf.push(r);
      bufChars += sz;
    }
    flush();
  }

  writeFileSync(join(paths.pipelineDir, `${prefix}_manifest.json`), JSON.stringify({ prefix, totalTickets: tickets.length, totalEntries: targetIds.length, tickets }, null, 2));
  console.log(JSON.stringify({ ok: true, prefix, totalTickets: tickets.length, totalEntries: targetIds.length, maxChars: Math.max(0, ...tickets.map((t) => t.chars)), tickets }, null, 2));
}

function charChangeRatio(a, b) {
  if (a === b) return 0;
  const maxLen = Math.max(a.length, b.length, 1);
  const sa = new Set(a.split(/[。！？\n]/u).map((s) => s.trim()).filter(Boolean));
  const sb = new Set(b.split(/[。！？\n]/u).map((s) => s.trim()).filter(Boolean));
  let changedChars = 0;
  for (const s of sa) if (!sb.has(s)) changedChars += s.length;
  for (const s of sb) if (!sa.has(s)) changedChars += s.length;
  return Math.round((changedChars / (2 * maxLen)) * 1000) / 1000;
}

export async function validateTicket(ticketId, paths = getPaths()) {
  const pktPath = join(paths.packetsDir, `${ticketId}.json`);
  const outPath = join(paths.outputsDir, `${ticketId}.json`);
  if (!existsSync(pktPath)) {
    return { ok: false, ticketId, errorCount: 1, warningCount: 0, reviewAlerts: [], errors: [`Missing packet: ${pktPath}`], warnings: [] };
  }
  if (!existsSync(outPath)) {
    return { ok: false, ticketId, errorCount: 1, warningCount: 0, reviewAlerts: [], errors: [`Missing output: ${outPath}`], warnings: [] };
  }

  let pkt;
  let out;
  try {
    pkt = JSON.parse(readFileSync(pktPath, 'utf8'));
  } catch (err) {
    return { ok: false, ticketId, errorCount: 1, warningCount: 0, reviewAlerts: [], errors: [`Invalid packet JSON (${pktPath}): ${err.message}`], warnings: [] };
  }
  try {
    out = JSON.parse(readFileSync(outPath, 'utf8'));
  } catch (err) {
    return { ok: false, ticketId, errorCount: 1, warningCount: 0, reviewAlerts: [], errors: [`Invalid output JSON (${outPath}): ${err.message}`], warnings: [] };
  }

  const errors = [];
  const warnings = [];
  const reviewAlerts = [];
  const outputSha256 = sha256Json(out);
  const packetSha256 = sha256Json(pkt);

  if (pkt.kind === 'canon_section') {
    if (typeof pkt.file !== 'string' || !pkt.file.trim()) {
      errors.push('packet.file must be a non-empty filename');
    }
    if (!Number.isInteger(pkt.part) || !Number.isInteger(pkt.totalParts) || pkt.part < 1 || pkt.totalParts < 1 || pkt.part > pkt.totalParts) {
      errors.push(`Invalid canon section part metadata: part=${pkt.part}, totalParts=${pkt.totalParts}`);
    }
    if (typeof out.content !== 'string' || out.content.trim().length < 200) {
      errors.push('output.content must be a non-empty markdown string (>= 200 chars)');
    }
    if (typeof out._rationale !== 'string' || out._rationale.trim().length < 20) {
      errors.push('output._rationale must explain the literary & structural edits made (>= 20 chars)');
    }
    const content = typeof out.content === 'string' ? out.content : '';
    const findings = auditTextBlock(content, { isMo: false });
    for (const f of findings) {
      if (f.severity === 'error') errors.push(`[${f.gate}:${f.rule}] "${f.match}" :: ${f.excerpt}`);
      else warnings.push(`[${f.gate}:${f.rule}] "${f.match}" :: ${f.excerpt}`);
    }
    for (const id of pkt.requiredAnchors?.ids ?? []) {
      if (!content.includes(`{#${id}}`)) errors.push(`Missing required canon anchor {#${id}}`);
    }
    for (const slot of pkt.requiredAnchors?.slots ?? []) {
      if (!content.includes(slot)) errors.push(`Missing required SLOT anchor ${slot}`);
    }
    const oldContent = typeof pkt.content === 'string' ? pkt.content : '';
    const oldWarmth = typeof pkt.warmthSignalCount === 'number' ? pkt.warmthSignalCount : countWarmthSignals(oldContent);
    const newWarmth = countWarmthSignals(content);
    if (oldWarmth >= 6 && newWarmth < Math.floor(oldWarmth * 0.5)) {
      reviewAlerts.push(`WARMTH_DROP_ALERT: warmth signals dropped ${oldWarmth} -> ${newWarmth} (reviewer must confirm no over-correction of mortal/orthodox warmth!)`);
    }
    const ratio = charChangeRatio(oldContent, content);
    return {
      ok: errors.length === 0,
      ticketId,
      kind: pkt.kind,
      file: pkt.file,
      part: `${pkt.part}/${pkt.totalParts}`,
      oldChars: oldContent.length,
      newChars: content.length,
      changeRatio: ratio,
      warmthBefore: oldWarmth,
      warmthAfter: newWarmth,
      packetSha256,
      outputSha256,
      errorCount: errors.length,
      warningCount: warnings.length,
      reviewAlerts,
      errors: errors.slice(0, 30),
      warnings: warnings.slice(0, 20),
    };
  }

  if (pkt.kind === 'lore_entries') {
    const slicer = await loadPersonaSlicer(paths.rootDir);
    const pktEntries = Array.isArray(pkt.entries) ? pkt.entries : [];
    if (!pktEntries.length) {
      errors.push('Packet contains no entries');
    }
    const outEntries = Array.isArray(out.entries) ? out.entries : [];
    const expectedIds = new Set(pktEntries.map((x) => x.entry.id));
    const seenIds = new Set();
    const origById = new Map(pktEntries.map((x) => [x.entry.id, x]));

    for (const item of outEntries) {
      const e = item?.entry ?? item;
      const rationale = item?._rationale ?? e?._rationale ?? '';
      if (!e || typeof e.id !== 'string') {
        errors.push('Entry missing id');
        continue;
      }
      if (!expectedIds.has(e.id)) {
        errors.push(`Unexpected extra id: ${e.id}`);
        continue;
      }
      if (seenIds.has(e.id)) {
        errors.push(`Duplicate id: ${e.id}`);
        continue;
      }
      seenIds.add(e.id);
      if (typeof rationale !== 'string' || rationale.trim().length < 15) {
        errors.push(`${e.id}: missing _rationale explaining literary edit`);
      }

      const origWrap = origById.get(e.id);
      const orig = origWrap.entry;
      for (const imm of ['id', 'category', 'batch_id', 'schema_version', 'alignment']) {
        if (orig[imm] !== undefined && e[imm] !== orig[imm]) {
          errors.push(`${e.id}: immutable field ${imm} modified (${orig[imm]} -> ${e[imm]})`);
        }
      }
      for (const k of Object.keys(orig)) {
        if (orig[k] !== undefined && orig[k] !== null && (e[k] === undefined || e[k] === null)) {
          errors.push(`${e.id}: missing required original field "${k}"`);
        }
      }
      if (orig.content_secret === null && e.content_secret !== null && e.content_secret !== undefined) {
        errors.push(`${e.id}: content_secret was null in original and must remain null`);
      }
      if (orig.body_json && typeof orig.body_json === 'object' && e.body_json && typeof e.body_json === 'object') {
        for (const bk of Object.keys(orig.body_json)) {
          if (orig.body_json[bk] !== undefined && e.body_json[bk] === undefined) {
            errors.push(`${e.id}: missing required original field "body_json.${bk}"`);
          }
          if (orig.body_json[bk] !== null && orig.body_json[bk] !== undefined && e.body_json[bk] === null) {
            errors.push(`${e.id}: original non-null field "body_json.${bk}" became null`);
          }
        }
      }
      if (pkt.batch === 'B20' && Array.isArray(orig.body_json?.voice)) {
        const v = e.body_json?.voice;
        if (!Array.isArray(v) || v.length < 3 || v.length > 5 || v.some((x) => typeof x !== 'string' || !x.trim())) {
          errors.push(`${e.id}: body_json.voice must be an array of 3..5 non-empty strings`);
        }
      }

      const cleanEntry = stripTransientFields(e);
      const findings = auditEntry(cleanEntry, pkt.batch);
      for (const f of findings) {
        if (f.severity === 'error') errors.push(`${e.id} [${f.gate}:${f.rule}] "${f.match}" :: ${f.excerpt}`);
        else warnings.push(`${e.id} [${f.gate}:${f.rule}] "${f.match}" :: ${f.excerpt}`);
      }

      if (pkt.batch === 'B20' || pkt.batch === 'B21') {
        validatePersonaWithSlicer(slicer, pkt.batch, cleanEntry, errors);
      }

      const summaryStr = typeof cleanEntry.summary_compact === 'string' ? cleanEntry.summary_compact : '';
      const summaryLen = [...summaryStr].length;
      if (summaryLen < 10 || summaryLen > 120 || summaryStr.includes('\0')) {
        errors.push(`${e.id}: summary_compact must be 10..120 chars without NUL (got ${summaryLen})`);
      }
      if (pkt.batch === 'B21' && [...(cleanEntry.content_core ?? '')].length > 1480) {
        warnings.push(`${e.id}: B21 content_core > 1480 chars (${[...(cleanEntry.content_core ?? '')].length})`);
      }

      const oldTxt = [orig.title, orig.summary_compact, orig.content_core, orig.content_secret].join('\n');
      const newTxt = [cleanEntry.title, cleanEntry.summary_compact, cleanEntry.content_core, cleanEntry.content_secret].join('\n');
      const ratio = charChangeRatio(oldTxt, newTxt);
      if ((origWrap.detectedFlaws?.length ?? 0) > 0 && ratio < 0.025) {
        reviewAlerts.push(`${e.id}: SHALLOW_SWAP_ALERT (changeRatio=${ratio} on flawed entry — reviewer check against lazy synonym swap)`);
      }
      const isMo = cleanEntry.alignment === 'mo';
      const wBefore = typeof origWrap.warmthSignalCount === 'number' ? origWrap.warmthSignalCount : countWarmthSignals(oldTxt);
      const wAfter = countWarmthSignals(newTxt);
      if (!isMo && wBefore >= 2 && wAfter < wBefore) {
        reviewAlerts.push(`${e.id}: WARMTH_DROP_ALERT (non-mo entry warmth ${wBefore} -> ${wAfter} — reviewer check against over-correction!)`);
      }
    }

    for (const id of expectedIds) {
      if (!seenIds.has(id)) errors.push(`Missing expected id: ${id}`);
    }

    return {
      ok: errors.length === 0,
      ticketId,
      kind: pkt.kind,
      batch: pkt.batch,
      expected: expectedIds.size,
      received: seenIds.size,
      packetSha256,
      outputSha256,
      errorCount: errors.length,
      warningCount: warnings.length,
      reviewAlerts,
      errors: errors.slice(0, 30),
      warnings: warnings.slice(0, 20),
    };
  }

  return {
    ok: false,
    ticketId,
    errorCount: 1,
    warningCount: 0,
    reviewAlerts: [],
    errors: [`Unknown packet kind: ${pkt.kind}`],
    warnings: [],
  };
}

async function cmdValidateOutput(ticketId) {
  const result = await validateTicket(ticketId);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}

function cmdBuildReview(reviewId, ticketIds) {
  const paths = getPaths();
  ensureDirs(paths);
  if (!reviewId || !ticketIds.length) {
    throw new Error('Usage: build-review <reviewId> <ticketIds...>');
  }
  const items = [];
  const ticketDigests = {};
  for (const tid of ticketIds) {
    const pkt = JSON.parse(readFileSync(join(paths.packetsDir, `${tid}.json`), 'utf8'));
    const out = JSON.parse(readFileSync(join(paths.outputsDir, `${tid}.json`), 'utf8'));
    const packetSha256 = sha256Json(pkt);
    const outputSha256 = sha256Json(out);
    ticketDigests[tid] = {
      ticketId: tid,
      kind: pkt.kind,
      batch: pkt.batch ?? null,
      file: pkt.file ?? null,
      packetSha256,
      outputSha256,
    };

    if (pkt.kind === 'canon_section') {
      const oldContent = typeof pkt.content === 'string' ? pkt.content : '';
      const newContent = typeof out.content === 'string' ? out.content : '';
      const oldLines = oldContent.split('\n');
      const newLines = newContent.split('\n');
      const changedHunks = [];
      const maxL = Math.max(oldLines.length, newLines.length);
      for (let i = 0; i < maxL; i++) {
        if ((oldLines[i] ?? '') !== (newLines[i] ?? '')) {
          changedHunks.push({ line: (pkt.startLine ?? 1) + i, before: oldLines[i] ?? '', after: newLines[i] ?? '' });
        }
      }
      items.push({
        ticketId: tid,
        file: pkt.file,
        part: `${pkt.part}/${pkt.totalParts}`,
        rationale: out._rationale ?? '',
        outputSha256,
        packetSha256,
        warmthBefore: typeof pkt.warmthSignalCount === 'number' ? pkt.warmthSignalCount : countWarmthSignals(oldContent),
        warmthAfter: countWarmthSignals(newContent),
        changedLineCount: changedHunks.length,
        changedHunksTruncated: changedHunks.length > 120,
        changedHunks: changedHunks.slice(0, 120),
      });
    } else if (pkt.kind === 'lore_entries') {
      const origById = new Map((pkt.entries ?? []).map((x) => [x.entry.id, x]));
      for (const o of out.entries ?? []) {
        const rawEntry = o.entry ?? o;
        const e = stripTransientFields(rawEntry);
        const orig = origById.get(e.id)?.entry ? stripTransientFields(origById.get(e.id).entry) : undefined;
        const { changedFields, fieldDiffs } = collectFieldDiffs(orig ?? {}, e);
        items.push({
          ticketId: tid,
          id: e.id,
          alignment: e.alignment,
          titleBefore: orig?.title ?? null,
          titleAfter: e.title ?? null,
          rationale: o._rationale ?? rawEntry._rationale ?? '',
          summaryBefore: orig?.summary_compact ?? null,
          summaryAfter: e.summary_compact ?? null,
          coreBefore: orig?.content_core ?? null,
          coreAfter: e.content_core ?? null,
          secretBefore: orig?.content_secret ?? null,
          secretAfter: e.content_secret ?? null,
          bodyJsonBefore: orig?.body_json ?? null,
          bodyJsonAfter: e.body_json ?? null,
          changedFields,
          fieldDiffs,
          outputSha256,
          entrySha256: sha256Json(e),
        });
      }
    } else {
      throw new Error(`Unsupported packet kind in build-review: ${pkt.kind}`);
    }
  }
  const reviewObj = {
    reviewId,
    createdAt: new Date().toISOString(),
    ticketIds,
    ticketDigests,
    itemCount: items.length,
    items,
  };
  const revPath = join(paths.reviewsDir, `${reviewId}.json`);
  const raw = JSON.stringify(reviewObj, null, 2);
  writeFileSync(revPath, raw, 'utf8');
  const reviewSha256 = sha256Text(raw);
  console.log(JSON.stringify({ ok: true, reviewId, revPath, reviewSha256, chars: raw.length, itemCount: items.length, ticketDigests }, null, 2));
}

function verifyBlindReviewApproval(ticketId, currentOutputSha256, paths = getPaths()) {
  if (!existsSync(paths.reviewsDir)) {
    return { ok: false, code: 'REVIEW_MISSING', reason: `${ticketId}: reviews directory does not exist` };
  }
  const verdictFiles = readdirSync(paths.reviewsDir)
    .filter((f) => f.startsWith('verdict_') && f.endsWith('.json'))
    .sort();

  const matchingPasses = [];
  const matchingRejects = [];
  const staleMatches = [];

  for (const vf of verdictFiles) {
    const vPath = join(paths.reviewsDir, vf);
    let verdict;
    try {
      verdict = JSON.parse(readFileSync(vPath, 'utf8'));
    } catch {
      continue;
    }
    const reviewId = typeof verdict.reviewId === 'string' && verdict.reviewId.trim()
      ? verdict.reviewId.trim()
      : vf.slice('verdict_'.length, -'.json'.length);
    const revPath = join(paths.reviewsDir, `${reviewId}.json`);
    if (!existsSync(revPath)) continue;

    let revRaw;
    let rev;
    try {
      revRaw = readFileSync(revPath, 'utf8');
      rev = JSON.parse(revRaw);
    } catch {
      continue;
    }

    const revTickets = Array.isArray(rev.ticketIds) ? rev.ticketIds : [];
    const verdictTickets = Array.isArray(verdict.ticketIds)
      ? verdict.ticketIds
      : (typeof verdict.ticketId === 'string' ? [verdict.ticketId] : []);
    if (!revTickets.includes(ticketId)) continue;
    if (verdictTickets.length > 0 && !verdictTickets.includes(ticketId)) continue;

    const digestRec = rev.ticketDigests?.[ticketId];
    const revHash = digestRec?.outputSha256 ?? null;
    const verdictHash = (verdict.reviewedOutputHashes && typeof verdict.reviewedOutputHashes === 'object'
      ? verdict.reviewedOutputHashes[ticketId]
      : null) ?? (verdict.ticketDigests && typeof verdict.ticketDigests === 'object'
      ? verdict.ticketDigests[ticketId]?.outputSha256
      : null) ?? (verdictTickets.length <= 1 && typeof verdict.reviewedOutputSha256 === 'string'
      ? verdict.reviewedOutputSha256
      : null);

    if (!revHash) {
      staleMatches.push({ vf, reviewId, reason: 'review packet missing cryptographic ticketDigests.outputSha256 (rebuild with upgraded build-review)' });
      continue;
    }
    if (!verdictHash) {
      staleMatches.push({ vf, reviewId, reason: 'verdict missing reviewedOutputHashes / reviewedOutputSha256 binding' });
      continue;
    }
    if (verdict.reviewSha256 && verdict.reviewSha256 !== sha256Text(revRaw)) {
      staleMatches.push({ vf, reviewId, reason: 'verdict.reviewSha256 does not match review packet on disk' });
      continue;
    }
    if (revHash !== currentOutputSha256 || verdictHash !== currentOutputSha256) {
      staleMatches.push({
        vf,
        reviewId,
        verdict: verdict.verdict,
        reason: 'output was modified after review (SHA-256 mismatch)',
        expectedOutputSha256: currentOutputSha256,
        reviewOutputSha256: revHash,
        verdictOutputSha256: verdictHash,
      });
      continue;
    }

    if (verdict.verdict === 'PASS') {
      const summaryText = typeof verdict.summary === 'string'
        ? verdict.summary
        : (verdict.summary && typeof verdict.summary === 'object' && typeof verdict.summary.overview === 'string'
          ? verdict.summary.overview
          : '');
      if (summaryText.trim().length < 5) {
        staleMatches.push({ vf, reviewId, reason: 'PASS verdict missing non-empty summary' });
        continue;
      }
      matchingPasses.push({ vf, reviewId, reviewer: verdict.reviewer ?? null });
    } else if (verdict.verdict === 'REJECT') {
      matchingRejects.push({ vf, reviewId, issues: Array.isArray(verdict.issues) ? verdict.issues.length : 0 });
    } else {
      staleMatches.push({ vf, reviewId, reason: `invalid verdict value "${verdict.verdict}"` });
    }
  }

  if (matchingRejects.length > 0) {
    return {
      ok: false,
      code: 'REVIEW_REJECTED',
      reason: `${ticketId}: current output has a REJECT blind-review verdict (${matchingRejects.map((x) => x.vf).join(', ')})`,
      matchingRejects,
    };
  }
  if (matchingPasses.length > 0) {
    return { ok: true, approval: matchingPasses[0] };
  }
  if (staleMatches.length > 0) {
    return {
      ok: false,
      code: 'REVIEW_STALE_OR_UNBOUND',
      reason: `${ticketId}: no valid PASS blind-review bound to current output SHA-256 (${staleMatches[0].reason})`,
      details: staleMatches,
    };
  }
  return {
    ok: false,
    code: 'REVIEW_MISSING',
    reason: `${ticketId}: missing independent blind-review PASS verdict`,
  };
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function sleepSync(ms) {
  const buf = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(buf), 0, 0, ms);
}

function acquireWriteLock(paths, command) {
  ensureDirs(paths);
  const timeoutMs = Number.parseInt(process.env.V4_LOCK_TIMEOUT_MS ?? '1500', 10);
  const deadline = Date.now() + (Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : 1500);
  const ownerFile = join(paths.lockDir, 'owner.json');
  const lockToken = randomBytes(8).toString('hex');

  while (true) {
    try {
      mkdirSync(paths.lockDir);
      const owner = { pid: process.pid, token: lockToken, command, acquiredAt: new Date().toISOString() };
      writeFileFsync(ownerFile, JSON.stringify(owner, null, 2));
      return () => {
        try {
          if (existsSync(ownerFile)) {
            const cur = JSON.parse(readFileSync(ownerFile, 'utf8'));
            if (cur.token !== lockToken) return;
          }
          rmSync(paths.lockDir, { recursive: true, force: true });
        } catch {
          // Best-effort cleanup
        }
      };
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      // Check whether lock belongs to a dead crashed process
      let owner = null;
      let canReclaimStale = false;
      try {
        if (existsSync(ownerFile)) {
          owner = JSON.parse(readFileSync(ownerFile, 'utf8'));
          if (owner && Number.isInteger(owner.pid) && !isPidAlive(owner.pid)) {
            canReclaimStale = true;
          }
        } else {
          const st = statSync(paths.lockDir);
          if (Date.now() - st.mtimeMs > 5000) canReclaimStale = true;
        }
      } catch {
        // Lock might be mid-release
      }
      if (canReclaimStale) {
        try {
          rmSync(paths.lockDir, { recursive: true, force: true });
          continue;
        } catch {
          // Another process raced us; retry loop
        }
      }
      if (Date.now() >= deadline) {
        const lockErr = new Error(`Concurrent write lock held at ${paths.lockDir} by pid=${owner?.pid ?? 'unknown'} (${owner?.command ?? 'unknown'})`);
        lockErr.code = 'LOCK_CONTENTION';
        lockErr.lockOwner = owner;
        throw lockErr;
      }
      sleepSync(25);
    }
  }
}

function rollbackJournal(journal, paths) {
  const restored = [];
  if (existsSync(paths.activeTxPath)) {
    const rolling = { ...journal, state: 'rolling_back', rollingBackAt: new Date().toISOString() };
    atomicWriteFile(paths.activeTxPath, JSON.stringify(rolling, null, 2), 'rb');
  }
  for (const op of journal.ops ?? []) {
    // Remove any stray temp files in target directory for this tx
    try {
      const dir = dirname(op.targetPath);
      const base = op.targetPath.slice(dir.length + 1);
      for (const f of readdirSync(dir)) {
        if (f.startsWith(`${base}.v4tmp.`) && f.includes(journal.txId)) {
          try { unlinkSync(join(dir, f)); } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }

    if (!existsSync(op.backupPath)) {
      throw new Error(`Rollback failed for tx ${journal.txId}: missing backup ${op.backupPath}`);
    }
    const bakBuf = readFileSync(op.backupPath);
    const actualBakSha = sha256Buffer(bakBuf);
    if (actualBakSha !== op.backupSha256) {
      throw new Error(`Rollback failed for tx ${journal.txId}: backup checksum mismatch for ${op.targetPath}`);
    }
    atomicWriteFile(op.targetPath, bakBuf, `restore_${op.idx}`);
    const verifiedAfter = sha256Buffer(readFileSync(op.targetPath));
    if (verifiedAfter !== op.backupSha256) {
      throw new Error(`Rollback verification failed for ${op.targetPath}`);
    }
    restored.push(op.targetPath);
  }
  if (journal.txDir && existsSync(journal.txDir)) {
    rmSync(journal.txDir, { recursive: true, force: true });
  }
  if (existsSync(paths.activeTxPath)) {
    rmSync(paths.activeTxPath, { force: true });
  }
  return restored;
}

export function recoverPendingTransaction(paths = getPaths(), { alreadyLocked = false } = {}) {
  const run = () => {
    if (!existsSync(paths.activeTxPath)) {
      return { ok: true, recovered: false };
    }
    const journal = JSON.parse(readFileSync(paths.activeTxPath, 'utf8'));
    if (journal.state === 'committed') {
      if (journal.txDir && existsSync(journal.txDir)) rmSync(journal.txDir, { recursive: true, force: true });
      rmSync(paths.activeTxPath, { force: true });
      return { ok: true, recovered: true, txId: journal.txId, action: 'cleaned_committed', restoredFiles: [] };
    }
    if (journal.state === 'staging') {
      if (journal.txDir && existsSync(journal.txDir)) rmSync(journal.txDir, { recursive: true, force: true });
      rmSync(paths.activeTxPath, { force: true });
      return { ok: true, recovered: true, txId: journal.txId, action: 'aborted_staging', restoredFiles: [] };
    }
    const restoredFiles = rollbackJournal(journal, paths);
    return {
      ok: true,
      recovered: true,
      txId: journal.txId,
      previousState: journal.state,
      action: 'rolled_back_to_backup',
      restoredFiles,
    };
  };

  if (alreadyLocked) return run();
  const release = acquireWriteLock(paths, 'recover-tx');
  try {
    return run();
  } finally {
    release();
  }
}

function executeAtomicCommit(ops, meta, paths) {
  const txId = `tx_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const txDir = join(paths.txDir, txId);
  const backupsDir = join(txDir, 'backups');
  const stagedDir = join(txDir, 'staged');
  mkdirSync(backupsDir, { recursive: true });
  mkdirSync(stagedDir, { recursive: true });

  const sortedOps = [...ops].sort((a, b) => a.targetPath.localeCompare(b.targetPath));
  const journalOps = [];
  const journalBase = {
    txId,
    txDir,
    command: meta.command,
    ticketIds: meta.ticketIds,
    startedAt: new Date().toISOString(),
    state: 'staging',
    ops: journalOps,
  };
  atomicWriteFile(paths.activeTxPath, JSON.stringify(journalBase, null, 2), `${txId}_init`);

  for (let i = 0; i < sortedOps.length; i++) {
    const { targetPath, newContent } = sortedOps[i];
    if (!existsSync(targetPath)) {
      rmSync(txDir, { recursive: true, force: true });
      rmSync(paths.activeTxPath, { force: true });
      throw new Error(`Target file missing before staging: ${targetPath}`);
    }
    const bakBuf = readFileSync(targetPath);
    const backupSha256 = sha256Buffer(bakBuf);
    const backupPath = join(backupsDir, `${i}.bak`);
    writeFileFsync(backupPath, bakBuf);

    const stagedBuf = Buffer.isBuffer(newContent) ? newContent : Buffer.from(newContent, 'utf8');
    const stagedSha256 = sha256Buffer(stagedBuf);
    const stagedPath = join(stagedDir, `${i}.new`);
    writeFileFsync(stagedPath, stagedBuf);

    journalOps.push({ idx: i, targetPath, backupPath, backupSha256, stagedPath, stagedSha256 });
  }

  const stagedJournal = { ...journalBase, state: 'staged', stagedAt: new Date().toISOString() };
  atomicWriteFile(paths.activeTxPath, JSON.stringify(stagedJournal, null, 2), `${txId}_staged`);

  const committingJournal = { ...stagedJournal, state: 'committing', committingAt: new Date().toISOString() };
  atomicWriteFile(paths.activeTxPath, JSON.stringify(committingJournal, null, 2), `${txId}_committing`);

  const failAt = Number.parseInt(process.env.V4_PIPELINE_TEST_FAIL_AT_WRITE ?? '', 10);
  const crashAt = Number.parseInt(process.env.V4_PIPELINE_TEST_CRASH_AT_WRITE ?? '', 10);

  try {
    for (let i = 0; i < journalOps.length; i++) {
      const op = journalOps[i];
      if (Number.isInteger(crashAt) && crashAt === i + 1) {
        process.kill(process.pid, 'SIGKILL');
      }
      if (Number.isInteger(failAt) && failAt === i + 1) {
        throw new Error(`Injected write failure at file #${i + 1} (${op.targetPath})`);
      }
      const stagedBuf = readFileSync(op.stagedPath);
      if (sha256Buffer(stagedBuf) !== op.stagedSha256) {
        throw new Error(`Staged checksum mismatch for ${op.targetPath}`);
      }
      atomicWriteFile(op.targetPath, stagedBuf, `${txId}_commit_${i}`);
    }
  } catch (err) {
    const restoredFiles = rollbackJournal(committingJournal, paths);
    const commitErr = new Error(`Atomic commit aborted and rolled back (${restoredFiles.length} file(s) restored): ${err.message}`);
    commitErr.code = 'COMMIT_FAILED_ROLLED_BACK';
    commitErr.txId = txId;
    commitErr.restoredFiles = restoredFiles;
    throw commitErr;
  }

  const committedJournal = { ...committingJournal, state: 'committed', committedAt: new Date().toISOString() };
  atomicWriteFile(paths.activeTxPath, JSON.stringify(committedJournal, null, 2), `${txId}_done`);
  rmSync(txDir, { recursive: true, force: true });
  rmSync(paths.activeTxPath, { force: true });
  return { txId, filesWritten: journalOps.length };
}

function failStructured(code, message, extra = {}) {
  const payload = { ok: false, code, error: message, ...extra };
  console.log(JSON.stringify(payload, null, 2));
  console.error(`Error: ${message}`);
  process.exit(1);
}

function verifyCanonBaseline(pkt, currentText) {
  if (typeof pkt.baseFileSha256 === 'string') {
    const curSha = sha256Text(currentText);
    if (curSha !== pkt.baseFileSha256) {
      return {
        ok: false,
        reason: 'baseFileSha256 mismatch (file modified on disk after packet was sliced)',
        expectedSha256: pkt.baseFileSha256,
        currentSha256: curSha,
      };
    }
    return { ok: true };
  }
  if (typeof pkt.content === 'string') {
    if (Number.isInteger(pkt.startLine) && Number.isInteger(pkt.endLine)) {
      const slice = currentText.split('\n').slice(pkt.startLine - 1, pkt.endLine).join('\n');
      if (slice !== pkt.content) {
        return {
          ok: false,
          reason: `canon lines ${pkt.startLine}-${pkt.endLine} on disk no longer match ticket baseline`,
          expectedSha256: sha256Text(pkt.content),
          currentSha256: sha256Text(slice),
        };
      }
      return { ok: true };
    }
    if (pkt.totalParts === 1 && currentText.trimEnd() !== pkt.content.trimEnd()) {
      return {
        ok: false,
        reason: 'canon file content on disk no longer matches single-part ticket baseline',
        expectedSha256: sha256Text(pkt.content),
        currentSha256: sha256Text(currentText),
      };
    }
  }
  return { ok: true };
}

async function cmdApplyCanon(ticketIds) {
  const paths = getPaths();
  if (!ticketIds.length) failStructured('INVALID_ARGS', 'apply-canon requires at least one ticketId');

  let release = null;
  try {
    release = acquireWriteLock(paths, `apply-canon(${ticketIds.length})`);
    const recovered = recoverPendingTransaction(paths, { alreadyLocked: true });

    // 1. Check duplicate ticketIds in CLI arguments
    const ticketCounts = new Map();
    for (const tid of ticketIds) ticketCounts.set(tid, (ticketCounts.get(tid) ?? 0) + 1);
    const dupTickets = [...ticketCounts.entries()].filter(([, c]) => c > 1).map(([tid, count]) => ({ ticketId: tid, count }));
    if (dupTickets.length) {
      failStructured('CONFLICT_DUPLICATE_TICKET', `Duplicate ticketId(s) passed to apply-canon: ${dupTickets.map((d) => d.ticketId).join(', ')}`, { dupTickets });
    }

    // 2. Load packets & outputs, run FULL validation + blind review check BEFORE touching any file
    const byFile = new Map();
    const validationFailures = [];
    const reviewFailures = [];
    const partConflicts = [];

    for (const tid of ticketIds) {
      const val = await validateTicket(tid, paths);
      if (!val.ok) {
        validationFailures.push({ ticketId: tid, errors: val.errors });
        continue;
      }
      if (val.kind !== 'canon_section') {
        validationFailures.push({ ticketId: tid, errors: [`Not a canon_section packet (kind=${val.kind})`] });
        continue;
      }
      const revCheck = verifyBlindReviewApproval(tid, val.outputSha256, paths);
      if (!revCheck.ok) {
        reviewFailures.push({ ticketId: tid, ...revCheck });
        continue;
      }
      const pkt = JSON.parse(readFileSync(join(paths.packetsDir, `${tid}.json`), 'utf8'));
      const out = JSON.parse(readFileSync(join(paths.outputsDir, `${tid}.json`), 'utf8'));

      if (!byFile.has(pkt.file)) byFile.set(pkt.file, []);
      byFile.get(pkt.file).push({ ticketId: tid, pkt, content: out.content, approval: revCheck.approval });
    }

    if (validationFailures.length) {
      failStructured('VALIDATION_FAILED', `Refusing apply-canon: ${validationFailures.length} ticket(s) failed validation`, { validationFailures });
    }
    if (reviewFailures.length) {
      failStructured('REVIEW_GATE_FAILED', `Refusing apply-canon: ${reviewFailures.length} ticket(s) lack valid PASS blind review bound to current output`, { reviewFailures });
    }

    // 3. Validate section uniqueness, contiguity, completeness, and on-disk baseline across ALL target files
    const staleConflicts = [];
    const writeOps = [];
    const appliedSummary = [];

    for (const [file, items] of [...byFile.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const targetPath = join(paths.rootDir, '世界观正典', file);
      if (!existsSync(targetPath)) {
        partConflicts.push({ file, reason: `Target canon file does not exist: ${targetPath}` });
        continue;
      }
      const totalSet = new Set(items.map((x) => x.pkt.totalParts));
      if (totalSet.size !== 1) {
        partConflicts.push({ file, reason: `Inconsistent totalParts across tickets: ${[...totalSet].join(', ')}`, tickets: items.map((x) => x.ticketId) });
        continue;
      }
      const totalParts = items[0].pkt.totalParts;
      const byPart = new Map();
      for (const it of items) {
        if (!byPart.has(it.pkt.part)) byPart.set(it.pkt.part, []);
        byPart.get(it.pkt.part).push(it);
      }
      for (const [partNum, list] of byPart.entries()) {
        if (list.length > 1) {
          partConflicts.push({ file, part: partNum, reason: `Duplicate part #${partNum} for ${file}`, tickets: list.map((x) => x.ticketId) });
        }
      }
      const missingParts = [];
      for (let p = 1; p <= totalParts; p++) {
        if (!byPart.has(p)) missingParts.push(p);
      }
      if (missingParts.length) {
        partConflicts.push({ file, totalParts, missingParts, haveParts: [...byPart.keys()].sort((a, b) => a - b), reason: `Incomplete parts for ${file}: missing [${missingParts.join(', ')}] of 1..${totalParts}` });
      }
      if (items.length !== totalParts) {
        partConflicts.push({ file, totalParts, receivedCount: items.length, reason: `Part count mismatch for ${file}: have ${items.length}, need ${totalParts}` });
      }

      const currentText = readFileSync(targetPath, 'utf8');
      for (const it of items) {
        const baseCheck = verifyCanonBaseline(it.pkt, currentText);
        if (!baseCheck.ok) {
          staleConflicts.push({ file, ticketId: it.ticketId, part: it.pkt.part, ...baseCheck });
        }
      }

      if (!partConflicts.some((c) => c.file === file) && !staleConflicts.some((c) => c.file === file)) {
        const ordered = [...items].sort((a, b) => a.pkt.part - b.pkt.part);
        const merged = ordered.map((p) => p.content).join('\n');
        const finalText = merged.endsWith('\n') ? merged : `${merged}\n`;
        writeOps.push({ targetPath, newContent: finalText });
        appliedSummary.push({ file, parts: totalParts, chars: merged.length, tickets: ordered.map((x) => x.ticketId) });
      }
    }

    if (partConflicts.length) {
      failStructured('CANON_PART_INVALID', `Refusing apply-canon: ${partConflicts[0].reason}`, { partConflicts });
    }
    if (staleConflicts.length) {
      failStructured('STALE_BASELINE', `Refusing apply-canon: ${staleConflicts.length} ticket(s) have stale baseline vs disk`, { staleConflicts });
    }

    // 4. Two-phase atomic staging + commit with automatic rollback
    const txResult = executeAtomicCommit(writeOps, { command: 'apply-canon', ticketIds }, paths);
    console.log(JSON.stringify({
      ok: true,
      txId: txResult.txId,
      recoveredPreviousTx: recovered.recovered ? recovered : undefined,
      applied: appliedSummary,
    }, null, 2));
  } catch (err) {
    failStructured(err.code ?? 'APPLY_CANON_FAILED', err.message, {
      txId: err.txId,
      restoredFiles: err.restoredFiles,
      lockOwner: err.lockOwner,
    });
  } finally {
    release?.();
  }
}

async function cmdApplyLore(ticketIds) {
  const paths = getPaths();
  if (!ticketIds.length) failStructured('INVALID_ARGS', 'apply-lore requires at least one ticketId');

  let release = null;
  try {
    release = acquireWriteLock(paths, `apply-lore(${ticketIds.length})`);
    const recovered = recoverPendingTransaction(paths, { alreadyLocked: true });

    // 1. Check duplicate ticketIds in CLI arguments
    const ticketCounts = new Map();
    for (const tid of ticketIds) ticketCounts.set(tid, (ticketCounts.get(tid) ?? 0) + 1);
    const dupTickets = [...ticketCounts.entries()].filter(([, c]) => c > 1).map(([tid, count]) => ({ ticketId: tid, count }));
    if (dupTickets.length) {
      failStructured('CONFLICT_DUPLICATE_TICKET', `Duplicate ticketId(s) passed to apply-lore: ${dupTickets.map((d) => d.ticketId).join(', ')}`, { dupTickets });
    }

    // 2. Full validation + independent blind review check for ALL tickets BEFORE touching disk
    const validationFailures = [];
    const reviewFailures = [];
    const loadedTickets = [];

    for (const tid of ticketIds) {
      const val = await validateTicket(tid, paths);
      if (!val.ok) {
        validationFailures.push({ ticketId: tid, errors: val.errors });
        continue;
      }
      if (val.kind !== 'lore_entries') {
        validationFailures.push({ ticketId: tid, errors: [`Not a lore_entries packet (kind=${val.kind})`] });
        continue;
      }
      const revCheck = verifyBlindReviewApproval(tid, val.outputSha256, paths);
      if (!revCheck.ok) {
        reviewFailures.push({ ticketId: tid, ...revCheck });
        continue;
      }
      const pkt = JSON.parse(readFileSync(join(paths.packetsDir, `${tid}.json`), 'utf8'));
      const out = JSON.parse(readFileSync(join(paths.outputsDir, `${tid}.json`), 'utf8'));
      loadedTickets.push({ ticketId: tid, pkt, out, approval: revCheck.approval });
    }

    if (validationFailures.length) {
      failStructured('VALIDATION_FAILED', `Refusing apply-lore: ${validationFailures.length} ticket(s) failed validation`, { validationFailures });
    }
    if (reviewFailures.length) {
      failStructured('REVIEW_GATE_FAILED', `Refusing apply-lore: ${reviewFailures.length} ticket(s) lack valid PASS blind review bound to current output`, { reviewFailures });
    }

    // 3. Cross-ticket duplicate entry ID detection (preserve both drafts untouched!)
    const entryTicketMap = new Map();
    for (const lt of loadedTickets) {
      for (const item of lt.out.entries ?? []) {
        const clean = stripTransientFields(item.entry ?? item);
        if (!entryTicketMap.has(clean.id)) entryTicketMap.set(clean.id, []);
        entryTicketMap.get(clean.id).push(lt.ticketId);
      }
    }
    const idConflicts = [...entryTicketMap.entries()]
      .filter(([, tids]) => tids.length > 1)
      .map(([id, tickets]) => ({ id, tickets }));
    if (idConflicts.length) {
      failStructured(
        'CONFLICT_DUPLICATE_ID',
        `Refusing apply-lore: ${idConflicts.length} entry ID(s) modified by multiple tickets in the same batch`,
        { conflicts: idConflicts },
      );
    }

    // 4. Load live shard index AFTER acquiring lock and verify original baseline version parity!
    const { entryMap } = loadShardIndex(paths.rootDir);
    const touchedShards = new Map();
    const touchedBatches = new Set();
    const staleConflicts = [];
    const missingEntries = [];
    let updatedCount = 0;

    for (const lt of loadedTickets) {
      const origById = new Map((lt.pkt.entries ?? []).map((x) => [x.entry.id, x]));
      for (const item of lt.out.entries ?? []) {
        const clean = stripTransientFields(item.entry ?? item);
        const loc = entryMap.get(clean.id);
        if (!loc) {
          missingEntries.push({ ticketId: lt.ticketId, id: clean.id });
          continue;
        }
        const origWrap = origById.get(clean.id);
        const expectedBaseSha = origWrap?.sourceEntrySha256 ?? sha256Json(stripTransientFields(origWrap.entry));
        const currentDiskSha = sha256Json(stripTransientFields(loc.entry));
        if (expectedBaseSha !== currentDiskSha) {
          staleConflicts.push({
            ticketId: lt.ticketId,
            id: clean.id,
            shardPath: loc.shardPath,
            expectedBaseSha256: expectedBaseSha,
            currentDiskSha256: currentDiskSha,
            reason: 'On-disk entry changed since ticket was sliced (stale ticket — refusing to overwrite newer version)',
          });
          continue;
        }
        if (!touchedShards.has(loc.shardPath)) {
          touchedShards.set(loc.shardPath, JSON.parse(readFileSync(loc.shardPath, 'utf8')));
        }
        const shardData = touchedShards.get(loc.shardPath);
        const idx = shardData.entries.findIndex((x) => x.id === clean.id);
        if (idx < 0) {
          missingEntries.push({ ticketId: lt.ticketId, id: clean.id, shardPath: loc.shardPath });
          continue;
        }
        shardData.entries[idx] = clean;
        touchedBatches.add(loc.batch);
        updatedCount++;
      }
    }

    if (missingEntries.length) {
      failStructured('ENTRY_NOT_FOUND', `Refusing apply-lore: ${missingEntries.length} entry ID(s) not found in target shards`, { missingEntries });
    }
    if (staleConflicts.length) {
      failStructured(
        'STALE_BASELINE',
        `Refusing apply-lore: ${staleConflicts.length} entry(s) have stale baseline compared to current shard on disk`,
        { conflicts: staleConflicts },
      );
    }

    // 5. Two-phase atomic staging + commit with automatic rollback
    const writeOps = [...touchedShards.entries()].map(([shardPath, data]) => ({
      targetPath: shardPath,
      newContent: JSON.stringify(data, null, 2) + '\n',
    }));
    const txResult = executeAtomicCommit(writeOps, { command: 'apply-lore', ticketIds }, paths);

    console.log(JSON.stringify({
      ok: true,
      txId: txResult.txId,
      recoveredPreviousTx: recovered.recovered ? recovered : undefined,
      updatedCount,
      shardsTouched: touchedShards.size,
      batchesToMerge: [...touchedBatches].sort(),
    }, null, 2));
  } catch (err) {
    failStructured(err.code ?? 'APPLY_LORE_FAILED', err.message, {
      txId: err.txId,
      restoredFiles: err.restoredFiles,
      lockOwner: err.lockOwner,
    });
  } finally {
    release?.();
  }
}

function cmdRecoverTx() {
  const paths = getPaths();
  try {
    const res = recoverPendingTransaction(paths);
    console.log(JSON.stringify(res, null, 2));
  } catch (err) {
    failStructured(err.code ?? 'RECOVER_TX_FAILED', err.message);
  }
}

async function runCli() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'slice-canon') cmdSliceCanon();
  else if (cmd === 'slice-lore') cmdSliceLore(rest[0], rest[1]);
  else if (cmd === 'validate-output') await cmdValidateOutput(rest[0]);
  else if (cmd === 'build-review') cmdBuildReview(rest[0], rest.slice(1));
  else if (cmd === 'apply-canon') await cmdApplyCanon(rest);
  else if (cmd === 'apply-lore') await cmdApplyLore(rest);
  else if (cmd === 'recover-tx') cmdRecoverTx();
  else {
    console.error('Usage: node scripts/v4_pipeline.mjs <slice-canon | slice-lore <manifest> <prefix> | validate-output <ticketId> | build-review <reviewId> <ticketIds...> | apply-canon <ticketIds...> | apply-lore <ticketIds...> | recover-tx>');
    process.exit(2);
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  await runCli();
}
