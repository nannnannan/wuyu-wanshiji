import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { InspectorSnapshotSchema } from '@wuyu/shared';
import type { CanonicalMessage, InspectorDiff, InspectorSnapshot, Uncertainty } from '@wuyu/shared';
import { compareText } from '../../domain/lore/read/index.ts';

export { Timings } from './timing.ts';
export { deriveUncertainties } from './uncertainty.ts';

const sortedKeyCache = new Map<string, readonly string[]>();

function sortValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(sortValue);
  const record = value as Record<string, unknown>;
  const rawKeys = Object.keys(record);
  if (rawKeys.length <= 1) {
    if (rawKeys.length === 0) return value;
    const k = rawKeys[0]!;
    const v = record[k];
    const sv = sortValue(v);
    return sv === v ? value : { [k]: sv };
  }
  const sig = rawKeys.join('\0');
  let sorted = sortedKeyCache.get(sig);
  if (!sorted) {
    sorted = [...rawKeys].sort(compareText);
    if (sortedKeyCache.size >= 512) sortedKeyCache.clear();
    sortedKeyCache.set(sig, sorted);
  }
  const out: Record<string, unknown> = {};
  for (let i = 0; i < sorted.length; i++) {
    const k = sorted[i]!;
    const v = record[k];
    if (v !== undefined) out[k] = sortValue(v);
  }
  return out;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

const utf8Encoder = new TextEncoder();
const utf8Scratch = new Uint8Array(256 * 1024);

const largeUtf8Cache: [string, Buffer][] = [];

function writeCanonical(hash: ReturnType<typeof createHash>, value: unknown): void {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string' && value.length >= 8192) {
      for (let i = 0; i < largeUtf8Cache.length; i++) {
        if (largeUtf8Cache[i]![0] === value) {
          hash.update('"');
          hash.update(largeUtf8Cache[i]![1]);
          hash.update('"');
          return;
        }
      }
      if (!/[\x00-\x1f"\\\uD800-\uDFFF]/.test(value)) {
        if (value.length <= 2_500_000) {
          const utf8 = Buffer.from(value, 'utf8');
          if (largeUtf8Cache.length >= 4) largeUtf8Cache.shift();
          largeUtf8Cache.push([value, utf8]);
          hash.update('"');
          hash.update(utf8);
          hash.update('"');
          return;
        }
        hash.update('"');
        for (let off = 0; off < value.length; off += 65_536) {
          const slice = value.length <= 65_536 && off === 0 ? value : value.slice(off, off + 65_536);
          const { written } = utf8Encoder.encodeInto(slice, utf8Scratch);
          hash.update(utf8Scratch.subarray(0, written));
        }
        hash.update('"');
        return;
      }
    }
    const json = JSON.stringify(value);
    if (json.length <= 32_768) { hash.update(json, 'utf8'); return; }
    for (let off = 0; off < json.length;) {
      let end = Math.min(json.length, off + 32_768);
      if (end < json.length) {
        const code = json.charCodeAt(end - 1);
        if (code >= 0xD800 && code <= 0xDBFF) end--;
      }
      hash.update(json.slice(off, end), 'utf8');
      off = end;
    }
    return;
  }
  if (Array.isArray(value)) {
    hash.update('[');
    for (let i = 0; i < value.length; i++) {
      if (i > 0) hash.update(',');
      writeCanonical(hash, value[i]);
    }
    hash.update(']');
    return;
  }
  const record = value as Record<string, unknown>;
  const rawKeys = Object.keys(record);
  let keys: readonly string[];
  if (rawKeys.length <= 1) {
    keys = rawKeys;
  } else {
    const sig = rawKeys.join('\0');
    let sorted = sortedKeyCache.get(sig);
    if (!sorted) {
      sorted = [...rawKeys].sort(compareText);
      if (sortedKeyCache.size >= 512) sortedKeyCache.clear();
      sortedKeyCache.set(sig, sorted);
    }
    keys = sorted;
  }
  hash.update('{');
  let first = true;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]!;
    const v = record[k];
    if (v === undefined) continue;
    if (!first) hash.update(',');
    first = false;
    hash.update(JSON.stringify(k) + ':', 'utf8');
    writeCanonical(hash, v);
  }
  hash.update('}');
}

export function hashContext(messages: readonly CanonicalMessage[]): string {
  const hash = createHash('sha256');
  writeCanonical(hash, messages);
  return 'sha256:' + hash.digest('hex');
}

export function hashText(text: string): string {
  return 'sha256:' + createHash('sha256').update(text, 'utf8').digest('hex');
}

export function addUncertainty(snapshot: InspectorSnapshot, item: Uncertainty): void {
  // Keep later, actionable guard findings even when many optional retrieval notes exist.
  snapshot.uncertainties = [...(snapshot.uncertainties ?? []).filter(({ code }) => code !== item.code).slice(-31), item];
}

export function gzipInspector(snapshot: InspectorSnapshot): Buffer {
  return gzipSync(canonicalJson(InspectorSnapshotSchema.parse(snapshot)));
}

export function readInspector(bytes: Uint8Array): InspectorSnapshot {
  const sizeLimit = 32 * 1024 * 1024;
  if (bytes.byteLength > sizeLimit) throw new Error('Inspector file is too large');
  const data = bytes[0] === 0x1f && bytes[1] === 0x8b
    ? gunzipSync(bytes, { maxOutputLength: sizeLimit }) : Buffer.from(bytes);
  return InspectorSnapshotSchema.parse(JSON.parse(data.toString('utf8').replace(/^\uFEFF/u, '')) as unknown);
}

type Row = InspectorSnapshot['candidates'][number];
function blocked(row: Row | undefined, snapshot: InspectorSnapshot, id: string): string {
  if (row?.reason) return row.reason;
  const group = snapshot.groups.find(({ losers }) => losers.includes(id));
  if (group) return 'group_' + group.rule + ':' + group.winner;
  const gate = row?.gates?.find((item) => !item.pass && item.gate !== 'secret');
  return gate?.reason ?? (gate ? 'gate:' + gate.gate : row ? 'budget_no_space' : 'no_recall');
}

function uncertaintyEntries(rows: readonly Uncertainty[] = []) {
  const entries = rows.map((row) => {
    const refs = row.refs && [...row.refs].sort(compareText);
    return [row.code + '|' + (refs?.join(',') ?? ''), { ...row, ...(refs ? { refs } : {}) }] as const;
  });
  return new Map(entries.sort(([a], [b]) => compareText(a, b)));
}

export function diffInspector(curr: InspectorSnapshot, prev: InspectorSnapshot): InspectorDiff {
  const before = new Map(prev.candidates.map((row) => [row.id, row]));
  const after = new Map(curr.candidates.map((row) => [row.id, row]));
  const diff: InspectorDiff = { turnId: curr.turnId, prevTurnId: prev.turnId, added: [], removed: [], downgraded: [] };
  for (const id of [...new Set([...before.keys(), ...after.keys()])].sort(compareText)) {
    const a = before.get(id);
    const b = after.get(id);
    if (!a?.placed && b?.placed) {
      const channels = [...new Set(b.hits?.map(({ channel }) => channel))].join('+');
      diff.added.push({ id, reason: 'placed:' + (channels || (b.gates?.some(({ reason }) => reason === 'sticky') ? 'sticky' : 'retained')) +
        (a ? '; previous=' + blocked(a, prev, id) : '') });
    } else if (a?.placed && !b?.placed) {
      diff.removed.push({ id, reason: blocked(b, curr, id) });
    } else if (a?.placed && b?.placed && a.placed.granularity > b.placed.granularity) {
      const cap = b.gates?.find(({ reason, gate }) => reason && (gate === 'status' || gate === 'region' || gate === 'secret'));
      diff.downgraded.push({
        id, from: a.placed.granularity, to: b.placed.granularity,
        reason: b.reason ?? cap?.reason ?? (b.placed.granularity === 0 ? 'budget_index_line' : 'budget_trim'),
      });
    }
  }
  const oldNotes = uncertaintyEntries(prev.uncertainties);
  const newNotes = uncertaintyEntries(curr.uncertainties);
  const only = (left: typeof newNotes, right: typeof oldNotes) =>
    [...left].filter(([key]) => !right.has(key)).map(([, value]) => value);
  const added = only(newNotes, oldNotes);
  const resolved = only(oldNotes, newNotes);
  if (added.length || resolved.length) diff.uncertainties = { added, resolved };
  return diff;
}
