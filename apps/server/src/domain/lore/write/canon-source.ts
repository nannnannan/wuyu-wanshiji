import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CanonFamilySchema, CanonIdSchema } from '@wuyu/shared';
import type { CanonId, CanonRefSection } from '@wuyu/shared';
import { z } from 'zod';
import { WORKSPACE_ROOT } from '../../../infra/paths/index.ts';

export class CanonImportError extends Error {}
export const DEFAULT_CANON_DIRECTORY = join(WORKSPACE_ROOT, '世界观正典');
export const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');

const hash = z.string().regex(/^[0-9a-f]{64}$/u);
const file = z.string().regex(/^[^\\/:\x00]+\.md$/u);
const line = z.int().positive();
const slot = z.string().regex(/^SLOT:WY-V[0-9]{2}-[A-Z]{3}-[0-9]{3,}-[A-Z][A-Z0-9-]*$/u);
const modes = z.enum(['双层对照', '正文实录（可附表层俗称）', '表里一体', '正文实录', '四栏对照', '规范词条']);
const entrySchema = z.object({
  id: CanonIdSchema, title: z.string().min(1), volume: z.int().min(1).max(99), file,
  category: CanonFamilySchema, category_label: z.string().min(1), belonging: z.string().min(1), layer_mode: modes,
  has_surface: z.boolean(), has_inner: z.boolean(), has_expansion_block: z.boolean(),
  vol11_fields: z.object({ surface_quote: z.boolean(), region: z.boolean(), inner_truth: z.boolean(),
    cross_refs_and_foreshadowing: z.boolean() }).nullable(),
  refs: z.array(CanonIdSchema), slots: z.array(slot), line_start: line, line_end: line, entry_sha256: hash,
});
const indexSchema = z.object({
  schema_version: z.literal('1.0.0'), mode: z.literal('full'), complete: z.literal(true),
  canon_plan_sha256: hash,
  volume_stats: z.array(z.object({ volume: z.int().min(1).max(99), file, sha256: hash, present: z.literal(true) })).min(1),
  entries: z.array(entrySchema).min(1), slot_registry: z.record(slot, CanonIdSchema),
});
export type CanonIndexEntry = z.infer<typeof entrySchema>;
export interface CanonSlot { slot_id: string; kind: string; direction: string }
export interface CanonSection { heading: string; text: string }
export interface CanonSourceEntry {
  index: CanonIndexEntry;
  indexRefs: readonly CanonId[];
  sections: readonly CanonSection[];
  slots: readonly CanonSlot[];
}
export interface CanonSource { indexSha256: string; planSha256: string; entries: readonly CanonSourceEntry[] }

export const CANON_HEADINGS = {
  '【表 · 公开传闻 / 当代流传】': 'public',
  '【表 · 俗世认知】': 'public',
  '【表层流传原句 / 奇闻】': 'public',
  '【流传地域】': 'public',
  '【里 · 真史密档 / 大道本相】': 'secret',
  '【里 · 大道实相】': 'secret',
  '【里 · 真史密档 / 宗门秘辛】': 'secret',
  '【里 · 真史密档 / 渊源实录】': 'secret',
  '【里层对应真史密档真相】': 'secret',
  '【大道实相】': 'mapped',
  '【规则详述】': 'mapped',
  '【体系详述】': 'mapped',
  '【词条详述】': 'mapped',
  '【脉络与扩写留白】': 'meta',
  '【关联卷册与伏笔用途】': 'meta',
} as const satisfies Record<string, Exclude<CanonRefSection, 'index'> | 'mapped'>;
export type CanonHeading = keyof typeof CANON_HEADINGS;

export const canonRefsIn = (text: string): CanonId[] =>
  [...text.matchAll(/\[\[ref:(WY-V[0-9]{2}-[A-Z]{3}-[0-9]{3,})\]\]/gu)].map((match) => match[1]!);

function fail(message: string, entry?: string): never {
  throw new CanonImportError(entry ? entry + ': ' + message : message);
}

function verifyCanon(directory: string) {
  const validator = join(DEFAULT_CANON_DIRECTORY, 'validate_canon.mjs');
  const result = spawnSync(process.execPath, [validator, '--json', '--root', directory],
    { cwd: WORKSPACE_ROOT, encoding: 'utf8', timeout: 30_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
  if (result.error) fail('validate_canon.mjs could not finish: ' + result.error.message);
  let payload: unknown;
  try { payload = JSON.parse(result.stdout); } catch { fail('validate_canon.mjs did not return JSON'); }
  const parsed = z.object({ ok: z.boolean(), errors: z.array(z.object({ code: z.string() })),
    summary: z.object({ index_written: z.literal(false) }) }).safeParse(payload);
  if (result.status !== 0 || !parsed.success || !parsed.data.ok) {
    const codes = parsed.success ? [...new Set(parsed.data.errors.map(({ code }) => code))] : [];
    fail('validate_canon.mjs refused import' + (codes.length ? ' (' + codes.join(', ') + ')' : ''));
  }
}

function parseEntry(index: CanonIndexEntry, volume: readonly string[]): CanonSourceEntry {
  const { id, line_start, line_end } = index;
  if (line_start >= line_end || line_end > volume.length) fail('invalid line_start / line_end', id);
  const lines = volume.slice(line_start - 1, line_end);
  if (lines[0]?.trim() !== '### ' + index.title + ' {#' + id + '}') fail('entry anchor/title does not match its index', id);
  if (sha256(lines.join('\n')) !== index.entry_sha256) fail('entry_sha256 mismatch', id);

  const headers: string[] = [];
  const blocks: Array<{ heading: CanonHeading; lines: string[] }> = [];
  // Comments are not prose or links. Never let a comment supply an index edge or a key.
  const visible = lines.slice(1).join('\n').replace(/<!--[\s\S]*?-->/gu, '').split('\n');
  for (const raw of visible) {
    if (/^ {0,3}#{4,6}(?:\s|$)/u.test(raw)) {
      const heading = raw.trim().replace(/^#{4,6}\s*/u, '');
      if (!Object.hasOwn(CANON_HEADINGS, heading)) fail('unknown chapter heading ' + heading, id);
      blocks.push({ heading: heading as CanonHeading, lines: [] });
    } else if (blocks.length) blocks.at(-1)!.lines.push(raw);
    else headers.push(raw);
  }
  if (!blocks.length) fail('no recognized body sections', id);
  const metadata = headers.find((raw) => /^>\s*\*\*词条元数据\*\*/u.test(raw));
  const fields = new Map([...(metadata ?? '').matchAll(/`([^`]+)`\s*:\s*`([^`]+)`/gu)].map((match) => [match[1], match[2]]));
  if (fields.get('ID') !== id || fields.get('归属') !== index.belonging
    || fields.get('类别') !== index.category_label || fields.get('表里结构') !== index.layer_mode) {
    fail('entry metadata does not match its index', id);
  }
  const indexRefs = canonRefsIn(headers.join('\n'));
  const sections = blocks.map(({ heading, lines: body }) => ({
    heading, text: body.join('\n').trim().replace(/(?:^|\n)---[ \t]*$/u, '').trim(),
  }));
  const actualRefs = new Set([...indexRefs, ...sections.flatMap(({ text }) => canonRefsIn(text))]);
  if (actualRefs.size !== index.refs.length || index.refs.some((dst) => !actualRefs.has(dst))) {
    fail('reference markers do not match index refs[]', id);
  }
  const slotHeaders = headers.filter((raw) => /^>\s*\*\*扩写槽位\*\*/u.test(raw)).join('\n');
  const slots = [...slotHeaders.matchAll(/`(SLOT:[A-Z0-9-]+)`\s*（待扩写方向[：:]([^\n]+)）/gu)].map((match) => {
    const slot_id = match[1]!;
    return { slot_id, kind: slot_id.slice(('SLOT:' + id + '-').length), direction: match[2]!.trim() };
  });
  if (slots.length !== index.slots.length || slots.some(({ slot_id, kind, direction }) =>
    !index.slots.includes(slot_id) || !slot_id.startsWith('SLOT:' + id + '-') || !kind || !direction)) {
    fail('slot markers do not match index slots[]', id);
  }
  return { index, indexRefs, sections, slots };
}

/** Local parser kept separate so unknown-heading and SHA checks can be tested independently of the validator. */
export function parseCanonSource(directory: string): CanonSource {
  const rawIndex = readFileSync(join(directory, 'canon_index.json'));
  const index = indexSchema.parse(JSON.parse(rawIndex.toString('utf8')));
  const volumes = new Map<string, { volume: number; lines: string[] }>();
  const numbers = new Set<number>();
  for (const stat of index.volume_stats) {
    if (volumes.has(stat.file) || numbers.has(stat.volume)) fail('duplicate volume in canon_index.json');
    const raw = readFileSync(join(directory, stat.file));
    if (sha256(raw) !== stat.sha256) fail('volume sha256 mismatch: ' + stat.file);
    volumes.set(stat.file, { volume: stat.volume, lines: raw.toString('utf8').split(/\r?\n/u) });
    numbers.add(stat.volume);
  }
  const ids = new Set(index.entries.map(({ id }) => id));
  if (ids.size !== index.entries.length) fail('duplicate canon entry ID');
  const usedSlots = new Set<string>();
  const entries = index.entries.map((entry) => {
    const volume = volumes.get(entry.file);
    if (!volume || volume.volume !== entry.volume || !entry.id.startsWith(
      'WY-V' + String(entry.volume).padStart(2, '0') + '-' + entry.category + '-',
    )) fail('entry volume or category does not match its index', entry.id);
    for (const dst of entry.refs) if (!ids.has(dst)) fail('unresolved canon reference ' + dst, entry.id);
    for (const slotId of entry.slots) {
      if (usedSlots.has(slotId) || index.slot_registry[slotId] !== entry.id) fail('invalid slot registry', entry.id);
      usedSlots.add(slotId);
    }
    return parseEntry(entry, volume.lines);
  });
  if (usedSlots.size !== Object.keys(index.slot_registry).length) fail('canon slot registry has unowned slots');
  return { indexSha256: sha256(rawIndex), planSha256: index.canon_plan_sha256, entries };
}

/** No writes and no validator --build-index mode. */
export function loadCanonSource(directory = DEFAULT_CANON_DIRECTORY): CanonSource {
  const root = resolve(directory);
  verifyCanon(root);
  return parseCanonSource(root);
}
