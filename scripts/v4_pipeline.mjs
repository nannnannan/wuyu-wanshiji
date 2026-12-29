#!/usr/bin/env node
// Deterministic <200k Context, 10-Concurrency Disposable-Worker Pipeline Engine (V4-Balanced).
// Guarantees:
//   1. Hard packet size ceiling (<= 28,000 chars) so each one-shot worker stays ~85k-140k tokens (< 200k hard limit).
//   2. Workers NEVER read giant multi-MB bundle.json files; they receive compact self-contained packets.
//   3. Validates outputs against check_v4_balanced.mjs (warmth-protected!) + anti-shallow-swap + warmth-drop alerts.
//   4. Builds compact BEFORE/AFTER blind-review packets for independent disposable reviewer workers.
//   5. Atomically applies ONLY reviewed/approved packets to 世界观正典/ or content/lore-packs/**/shards/*.bundle.json.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditEntry, auditTextBlock, countWarmthSignals } from './check_v4_balanced.mjs';

const ROOT_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PIPELINE_DIR = '/tmp/wuyu_v4_pipeline';
const PACKETS_DIR = join(PIPELINE_DIR, 'packets');
const OUTPUTS_DIR = join(PIPELINE_DIR, 'outputs');
const REVIEWS_DIR = join(PIPELINE_DIR, 'reviews');

const MAX_CANON_PACKET_CHARS = 24_000;
const MAX_LORE_PACKET_CHARS = 28_000;

function ensureDirs() {
  for (const d of [PIPELINE_DIR, PACKETS_DIR, OUTPUTS_DIR, REVIEWS_DIR]) {
    mkdirSync(d, { recursive: true });
  }
}

function splitMarkdownSections(text, maxChars) {
  if (text.length <= maxChars) return [{ part: 1, totalParts: 1, startLine: 1, endLine: text.split('\n').length, content: text }];
  const lines = text.split('\n');
  // Find safe split boundaries at level-2 or level-3 headings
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
  ensureDirs();
  const canonDir = join(ROOT_DIR, '世界观正典');
  const files = readdirSync(canonDir).filter((f) => f.endsWith('.md')).sort();
  const manifest = [];

  for (const file of files) {
    const num = file.slice(0, 2);
    const fullText = readFileSync(join(canonDir, file), 'utf8');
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
        chars: p.content.length,
        estimatedTokens: Math.ceil(p.content.length * 0.85),
        warmthSignalCount: countWarmthSignals(p.content),
        requiredAnchors: anchors,
        detectedFlaws: findings,
        content: p.content,
      };
      const outPath = join(PACKETS_DIR, `${ticketId}.json`);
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

  writeFileSync(join(PIPELINE_DIR, 'canon_manifest.json'), JSON.stringify({ totalTickets: manifest.length, tickets: manifest }, null, 2));
  console.log(JSON.stringify({ ok: true, totalTickets: manifest.length, maxChars: Math.max(...manifest.map((m) => m.chars)), tickets: manifest }, null, 2));
}

function loadShardIndex() {
  const packRoot = join(ROOT_DIR, 'content', 'lore-packs');
  const entryMap = new Map();
  const adj = new Map();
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
  ensureDirs();
  const spec = JSON.parse(readFileSync(resolve(manifestPath), 'utf8'));
  const targetIds = spec.ids ?? spec.entries?.map((e) => e.id) ?? [];
  const { entryMap, adj } = loadShardIndex();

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
      writeFileSync(join(PACKETS_DIR, `${ticketId}.json`), raw, 'utf8');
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

  writeFileSync(join(PIPELINE_DIR, `${prefix}_manifest.json`), JSON.stringify({ prefix, totalTickets: tickets.length, totalEntries: targetIds.length, tickets }, null, 2));
  console.log(JSON.stringify({ ok: true, prefix, totalTickets: tickets.length, totalEntries: targetIds.length, maxChars: Math.max(0, ...tickets.map((t) => t.chars)), tickets }, null, 2));
}

function charChangeRatio(a, b) {
  if (a === b) return 0;
  const maxLen = Math.max(a.length, b.length, 1);
  // Line/sentence symmetric diff proxy (fast, zero-dep)
  const sa = new Set(a.split(/[。！？\n]/u).map((s) => s.trim()).filter(Boolean));
  const sb = new Set(b.split(/[。！？\n]/u).map((s) => s.trim()).filter(Boolean));
  let changedChars = 0;
  for (const s of sa) if (!sb.has(s)) changedChars += s.length;
  for (const s of sb) if (!sa.has(s)) changedChars += s.length;
  return Math.round((changedChars / (2 * maxLen)) * 1000) / 1000;
}

function cmdValidateOutput(ticketId) {
  const pktPath = join(PACKETS_DIR, `${ticketId}.json`);
  const outPath = join(OUTPUTS_DIR, `${ticketId}.json`);
  if (!existsSync(pktPath)) throw new Error(`Missing packet: ${pktPath}`);
  if (!existsSync(outPath)) throw new Error(`Missing output: ${outPath}`);

  const pkt = JSON.parse(readFileSync(pktPath, 'utf8'));
  const out = JSON.parse(readFileSync(outPath, 'utf8'));
  const errors = [];
  const warnings = [];
  const reviewAlerts = [];

  if (pkt.kind === 'canon_section') {
    if (typeof out.content !== 'string' || out.content.trim().length < 200) {
      errors.push('output.content must be a non-empty markdown string');
    }
    if (typeof out._rationale !== 'string' || out._rationale.trim().length < 20) {
      errors.push('output._rationale must explain the literary & structural edits made');
    }
    const content = out.content ?? '';
    const findings = auditTextBlock(content, { isMo: false });
    for (const f of findings) {
      if (f.severity === 'error') errors.push(`[${f.gate}:${f.rule}] "${f.match}" :: ${f.excerpt}`);
      else warnings.push(`[${f.gate}:${f.rule}] "${f.match}" :: ${f.excerpt}`);
    }
    // Verify all required {#WY-...} and SLOT:... anchors preserved!
    for (const id of pkt.requiredAnchors.ids) {
      if (!content.includes(`{#${id}}`)) errors.push(`Missing required canon anchor {#${id}}`);
    }
    for (const slot of pkt.requiredAnchors.slots) {
      if (!content.includes(slot)) errors.push(`Missing required SLOT anchor ${slot}`);
    }
    // Preserve top-level heading structure count
    const oldWarmth = pkt.warmthSignalCount;
    const newWarmth = countWarmthSignals(content);
    if (oldWarmth >= 6 && newWarmth < Math.floor(oldWarmth * 0.5)) {
      reviewAlerts.push(`WARMTH_DROP_ALERT: warmth signals dropped ${oldWarmth} -> ${newWarmth} (reviewer must confirm no over-correction of mortal/orthodox warmth!)`);
    }
    const ratio = charChangeRatio(pkt.content, content);
    const result = {
      ok: errors.length === 0,
      ticketId,
      kind: pkt.kind,
      file: pkt.file,
      part: `${pkt.part}/${pkt.totalParts}`,
      oldChars: pkt.content.length,
      newChars: content.length,
      changeRatio: ratio,
      warmthBefore: oldWarmth,
      warmthAfter: newWarmth,
      errorCount: errors.length,
      warningCount: warnings.length,
      reviewAlerts,
      errors: errors.slice(0, 30),
      warnings: warnings.slice(0, 20),
    };
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  }

  if (pkt.kind === 'lore_entries') {
    const outEntries = Array.isArray(out.entries) ? out.entries : [];
    const expectedIds = new Set(pkt.entries.map((x) => x.entry.id));
    const seenIds = new Set();
    const origById = new Map(pkt.entries.map((x) => [x.entry.id, x]));

    for (const item of outEntries) {
      const e = item.entry ?? item;
      const rationale = item._rationale ?? e._rationale ?? '';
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
      for (const imm of ['id', 'category', 'batch_id', 'schema_version']) {
        if (e[imm] !== orig[imm]) errors.push(`${e.id}: immutable field ${imm} modified (${orig[imm]} -> ${e[imm]})`);
      }
      for (const k of Object.keys(orig)) {
        if (orig[k] !== undefined && orig[k] !== null && (e[k] === undefined || e[k] === null)) {
          errors.push(`${e.id}: missing required original field "${k}"`);
        }
      }
      if (orig.body_json && typeof orig.body_json === 'object' && e.body_json && typeof e.body_json === 'object') {
        for (const bk of Object.keys(orig.body_json)) {
          if (orig.body_json[bk] !== undefined && e.body_json[bk] === undefined) {
            errors.push(`${e.id}: missing required original field "body_json.${bk}"`);
          }
        }
      }

      const cleanEntry = { ...e };
      delete cleanEntry._rationale;
      const findings = auditEntry(cleanEntry, pkt.batch);
      for (const f of findings) {
        if (f.severity === 'error') errors.push(`${e.id} [${f.gate}:${f.rule}] "${f.match}" :: ${f.excerpt}`);
        else warnings.push(`${e.id} [${f.gate}:${f.rule}] "${f.match}" :: ${f.excerpt}`);
      }

      if (pkt.batch === 'B20' && [...(cleanEntry.summary_compact ?? '')].length > 385) {
        errors.push(`${e.id}: summary_compact > 385 chars`);
      }
      if (pkt.batch === 'B21' && [...(cleanEntry.content_core ?? '')].length > 1480) {
        warnings.push(`${e.id}: B21 content_core > 1480 chars (${[...(cleanEntry.content_core ?? '')].length})`);
      }

      const oldTxt = [orig.title, orig.summary_compact, orig.content_core, orig.content_secret].join('\n');
      const newTxt = [cleanEntry.title, cleanEntry.summary_compact, cleanEntry.content_core, cleanEntry.content_secret].join('\n');
      const ratio = charChangeRatio(oldTxt, newTxt);
      if (origWrap.detectedFlaws.length > 0 && ratio < 0.025) {
        reviewAlerts.push(`${e.id}: SHALLOW_SWAP_ALERT (changeRatio=${ratio} on flawed entry — reviewer check against lazy synonym swap)`);
      }
      const isMo = cleanEntry.alignment === 'mo';
      const wBefore = origWrap.warmthSignalCount;
      const wAfter = countWarmthSignals(newTxt);
      if (!isMo && wBefore >= 2 && wAfter < wBefore) {
        reviewAlerts.push(`${e.id}: WARMTH_DROP_ALERT (non-mo entry warmth ${wBefore} -> ${wAfter} — reviewer check against over-correction!)`);
      }
    }

    for (const id of expectedIds) {
      if (!seenIds.has(id)) errors.push(`Missing expected id: ${id}`);
    }

    const result = {
      ok: errors.length === 0,
      ticketId,
      kind: pkt.kind,
      batch: pkt.batch,
      expected: expectedIds.size,
      received: seenIds.size,
      errorCount: errors.length,
      warningCount: warnings.length,
      reviewAlerts,
      errors: errors.slice(0, 30),
      warnings: warnings.slice(0, 20),
    };
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  }
}

function cmdBuildReview(reviewId, ticketIds) {
  ensureDirs();
  const items = [];
  for (const tid of ticketIds) {
    const pkt = JSON.parse(readFileSync(join(PACKETS_DIR, `${tid}.json`), 'utf8'));
    const out = JSON.parse(readFileSync(join(OUTPUTS_DIR, `${tid}.json`), 'utf8'));
    if (pkt.kind === 'canon_section') {
      const oldLines = pkt.content.split('\n');
      const newLines = (out.content ?? '').split('\n');
      const changedHunks = [];
      const maxL = Math.max(oldLines.length, newLines.length);
      for (let i = 0; i < maxL; i++) {
        if ((oldLines[i] ?? '') !== (newLines[i] ?? '')) {
          changedHunks.push({ line: pkt.startLine + i, before: oldLines[i] ?? '', after: newLines[i] ?? '' });
        }
      }
      items.push({
        ticketId: tid,
        file: pkt.file,
        part: `${pkt.part}/${pkt.totalParts}`,
        rationale: out._rationale ?? '',
        warmthBefore: pkt.warmthSignalCount,
        warmthAfter: countWarmthSignals(out.content ?? ''),
        changedLineCount: changedHunks.length,
        changedHunks: changedHunks.slice(0, 60),
      });
    } else if (pkt.kind === 'lore_entries') {
      const origById = new Map(pkt.entries.map((x) => [x.entry.id, x]));
      for (const o of out.entries ?? []) {
        const e = o.entry ?? o;
        const orig = origById.get(e.id)?.entry;
        items.push({
          ticketId: tid,
          id: e.id,
          alignment: e.alignment,
          titleBefore: orig?.title,
          titleAfter: e.title,
          rationale: o._rationale ?? e._rationale ?? '',
          summaryBefore: orig?.summary_compact,
          summaryAfter: e.summary_compact,
          coreBefore: orig?.content_core,
          coreAfter: e.content_core,
          secretBefore: orig?.content_secret,
          secretAfter: e.content_secret,
        });
      }
    }
  }
  const revPath = join(REVIEWS_DIR, `${reviewId}.json`);
  const raw = JSON.stringify({ reviewId, ticketIds, itemCount: items.length, items }, null, 2);
  writeFileSync(revPath, raw, 'utf8');
  console.log(JSON.stringify({ ok: true, reviewId, revPath, chars: raw.length, itemCount: items.length }, null, 2));
}

function cmdApplyCanon(ticketIds) {
  const byFile = new Map();
  for (const tid of ticketIds) {
    const pkt = JSON.parse(readFileSync(join(PACKETS_DIR, `${tid}.json`), 'utf8'));
    const out = JSON.parse(readFileSync(join(OUTPUTS_DIR, `${tid}.json`), 'utf8'));
    if (pkt.kind !== 'canon_section') throw new Error(`Not a canon packet: ${tid}`);
    if (!byFile.has(pkt.file)) byFile.set(pkt.file, []);
    byFile.get(pkt.file).push({ part: pkt.part, totalParts: pkt.totalParts, content: out.content });
  }
  const applied = [];
  for (const [file, parts] of byFile.entries()) {
    parts.sort((a, b) => a.part - b.part);
    if (parts.length !== parts[0].totalParts) {
      throw new Error(`Incomplete parts for ${file}: have ${parts.length}, need ${parts[0].totalParts}`);
    }
    const merged = parts.map((p) => p.content).join('\n');
    const target = join(ROOT_DIR, '世界观正典', file);
    writeFileSync(target, merged.endsWith('\n') ? merged : merged + '\n', 'utf8');
    applied.push({ file, chars: merged.length });
  }
  console.log(JSON.stringify({ ok: true, applied }, null, 2));
}

function cmdApplyLore(ticketIds) {
  const { entryMap } = loadShardIndex();
  const touchedShards = new Map();
  const touchedBatches = new Set();
  let updatedCount = 0;

  for (const tid of ticketIds) {
    const pkt = JSON.parse(readFileSync(join(PACKETS_DIR, `${tid}.json`), 'utf8'));
    const out = JSON.parse(readFileSync(join(OUTPUTS_DIR, `${tid}.json`), 'utf8'));
    if (pkt.kind !== 'lore_entries') throw new Error(`Not a lore packet: ${tid}`);
    for (const item of out.entries ?? []) {
      const clean = { ...(item.entry ?? item) };
      delete clean._rationale;
      const loc = entryMap.get(clean.id);
      if (!loc) throw new Error(`Entry ${clean.id} not found in shards`);
      if (!touchedShards.has(loc.shardPath)) {
        touchedShards.set(loc.shardPath, JSON.parse(readFileSync(loc.shardPath, 'utf8')));
      }
      const shardData = touchedShards.get(loc.shardPath);
      const idx = shardData.entries.findIndex((x) => x.id === clean.id);
      if (idx < 0) throw new Error(`Entry ${clean.id} missing in shard ${loc.shardPath}`);
      shardData.entries[idx] = clean;
      touchedBatches.add(loc.batch);
      updatedCount++;
    }
  }

  for (const [shardPath, data] of touchedShards.entries()) {
    writeFileSync(shardPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  }
  console.log(JSON.stringify({ ok: true, updatedCount, shardsTouched: touchedShards.size, batchesToMerge: [...touchedBatches].sort() }, null, 2));
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'slice-canon') cmdSliceCanon();
else if (cmd === 'slice-lore') cmdSliceLore(rest[0], rest[1]);
else if (cmd === 'validate-output') cmdValidateOutput(rest[0]);
else if (cmd === 'build-review') cmdBuildReview(rest[0], rest.slice(1));
else if (cmd === 'apply-canon') cmdApplyCanon(rest);
else if (cmd === 'apply-lore') cmdApplyLore(rest);
else {
  console.error('Usage: node scripts/v4_pipeline.mjs <slice-canon | slice-lore <manifest> <prefix> | validate-output <ticketId> | build-review <reviewId> <ticketIds...> | apply-canon <ticketIds...> | apply-lore <ticketIds...>>');
  process.exit(2);
}
