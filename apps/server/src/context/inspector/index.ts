import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { InspectorSnapshotSchema } from '@wuyu/shared';
import type { CanonicalMessage, InspectorDiff, InspectorSnapshot, Uncertainty } from '@wuyu/shared';
import { compareText } from '../../domain/lore/read/index.ts';

export { Timings } from './timing.ts';
export { deriveUncertainties } from './uncertainty.ts';

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key: string, next: unknown) => {
    if (next === null || typeof next !== 'object' || Array.isArray(next)) return next;
    return Object.fromEntries(Object.entries(next).sort(([a], [b]) => compareText(a, b)));
  });
}

export function hashContext(messages: readonly CanonicalMessage[]): string {
  return 'sha256:' + createHash('sha256').update(canonicalJson(messages), 'utf8').digest('hex');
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
