import { z } from 'zod';
import { escapePromptData, MemoryScheduleSchema, NarrativePresetConfigSchema, NpcPatchChangeSchema, NpcPatchSchema,
  OFFSTAGE_LABEL, SummaryGranularitySchema } from './presets.ts';
import { NonemptyStringSchema as text, PositiveIntSchema, SeasonSchema, TimestampSchema } from './common.ts';

const limited = (max: number) => z.string().trim().min(1).refine(v => [...v].length <= max);
const title = limited(120);
const summaryText = z.string().trim().min(1);
export const RevisionGuardSchema = z.strictObject({ expectedRevision: z.int().nonnegative(), expectedHeadNodeId: text });
export type RevisionGuard = z.infer<typeof RevisionGuardSchema>;
export const PresetPatchSchema = RevisionGuardSchema.extend({
  config: NarrativePresetConfigSchema.optional(), patches: z.array(NpcPatchChangeSchema).min(1).max(200).optional(),
}).refine(p => !!p.config || !!p.patches);
export type PresetPatch = z.infer<typeof PresetPatchSchema>;
export const NpcPatchEditSchema = RevisionGuardSchema.extend({ note: NpcPatchSchema.shape.note });
export const DailyTargetSchema = z.strictObject({ realDayKey: z.iso.date(), gameYear: PositiveIntSchema });
const pending = z.strictObject({ text, sourceNodeIds: z.array(text), sourceTurnCount: z.int().nonnegative() });
const options = {
  pinned: z.boolean(), archived: z.boolean(), includedInContext: z.boolean(), priority: z.int().min(0).max(100),
};
export const DailySummarySchema = z.strictObject({
  id: text, saveId: text, branchId: text, realDayKey: z.iso.date(), gameYear: PositiveIntSchema, season: SeasonSchema,
  title, summaryText, keyEvents: z.array(text), relationChanges: z.array(text), obsessionShifts: z.array(text),
  crisisNotes: z.array(text), sourceNodeIds: z.array(text), sourceTurnCount: z.int().nonnegative(),
  ...options, editedByUser: z.boolean(), generationMode: z.enum(['deterministic', 'llm', 'manual']),
  contentRevision: PositiveIntSchema.optional(), sourceFingerprint: z.string().optional(),
  seasonKnown: z.boolean().optional(), coveredThroughNodeId: text.nullable().optional(), coveredCrisisSeq: z.int().nonnegative().optional(),
  coveredDeltaSeq: z.int().nonnegative().optional(),
  pendingAuto: pending.nullable().optional(), stale: z.boolean().optional(), staleReason: text.nullable().optional(),
  refinementReason: text.nullable().optional(), refinementStatus: z.enum(['applied','stale','deleted','fallback']).optional(),
  revision: PositiveIntSchema, createdAt: TimestampSchema, updatedAt: TimestampSchema,
});
export type DailySummary = z.infer<typeof DailySummarySchema>;
export const DailyVersionSchema = DailySummarySchema.pick({ title: true, summaryText: true, generationMode: true, updatedAt: true })
  .extend({ versionId: PositiveIntSchema });
export type DailyVersion = z.infer<typeof DailyVersionSchema>;
export const DailyRestoreSchema = RevisionGuardSchema.extend({ versionId: PositiveIntSchema });
export type DailyRestore = z.infer<typeof DailyRestoreSchema>;
export const DailySummaryQuerySchema = z.strictObject({
  branchId: text.optional(), realDayKey: z.iso.date().optional(), gameYear: z.coerce.number().int().positive().optional(),
  status: z.enum(['all', 'active', 'pinned', 'archived', 'muted']).optional(),
});
export type DailySummaryQuery = z.infer<typeof DailySummaryQuerySchema>;
export const DailySummaryGenerateSchema = z.strictObject({
  realDayKey: z.iso.date().optional(), gameYear: PositiveIntSchema.optional(),
  ...RevisionGuardSchema.partial().shape, expectedSummaryId: text.optional(),
  granularity: SummaryGranularitySchema.optional(), mode: z.enum(['deterministic', 'llm']).optional(), overwriteEdited: z.boolean().optional(),
});
export type DailySummaryGenerate = z.infer<typeof DailySummaryGenerateSchema>;
export const DayChangesSchema = z.strictObject({ title, summaryText, ...options, pendingAction: z.enum(['merge','ignore']) }).partial();
export const DailySummaryPatchSchema = DayChangesSchema.extend(RevisionGuardSchema.shape)
  .refine(v => Object.keys(v).some(k => k in DayChangesSchema.shape));
export type DailySummaryPatch = z.infer<typeof DailySummaryPatchSchema>;

export const ContextPreferencesSchema = z.strictObject({
  dailySummariesEnabled: z.boolean(), dailySummaryBudget: z.int().nonnegative(),
  maxDailySummaries: z.int().nonnegative(), crisisBudget: z.int().nonnegative(),
  autoSummaries: z.boolean(), summaryMode: z.enum(['deterministic', 'llm']),
});
export type ContextPreferences = z.infer<typeof ContextPreferencesSchema>;
export const DEFAULT_CONTEXT_PREFERENCES: ContextPreferences = {
  dailySummariesEnabled: true, dailySummaryBudget: 1_000_000, maxDailySummaries: 10_000, crisisBudget: 1_000_000,
  autoSummaries: true, summaryMode: 'deterministic',
};
export const ContextPreferencePatchSchema = ContextPreferencesSchema.partial().extend({
  ...RevisionGuardSchema.shape, schedule: MemoryScheduleSchema.optional(),
}).refine(v => v.schedule ? v.schedule.memoryPerCharMin <= v.schedule.memoryPerCharMax : Object.keys(v).some(k => k in ContextPreferencesSchema.shape));
export type ContextPreferencePatch = z.infer<typeof ContextPreferencePatchSchema>;
export const ArchiveConflictSchema = z.strictObject({
  headNodeId: text, revision: z.int().nonnegative(), summary: DailySummarySchema.nullable().optional(),
  preferences: ContextPreferencesSchema.optional(), preset: NarrativePresetConfigSchema.optional(), patches: z.array(NpcPatchSchema).optional(),
});
const usage = z.strictObject({ versions: z.array(text).optional(), ids: z.array(text), usedChars: z.int().nonnegative(), budgetChars: z.int().nonnegative() });
export const ContextUsageSchema = z.strictObject({ dailySummaries: usage, crises: usage });
export type ContextUsage = z.infer<typeof ContextUsageSchema>;
export const ManagedContextSchema = z.strictObject({
  dailySummaryBudget: z.int().nonnegative(), crisisBudget: z.int().nonnegative(),
  entries: z.array(z.strictObject({ slot: z.enum(['dailySummaries', 'crises']), id: text, text,
    source: z.enum(['auto_fact', 'user_edited_note']).optional(), sourceNodeIds: z.array(text).optional(), version: text.optional() })),
});
export type ManagedContext = z.infer<typeof ManagedContextSchema>;
export const ContextManagementSchema = z.strictObject({
  revision: z.int().nonnegative(), headNodeId: text,
  preset: NarrativePresetConfigSchema.optional(), patches: z.array(NpcPatchSchema).optional(), actual: ContextUsageSchema.optional(),
  memoryFailures: z.array(z.strictObject({ id: text, reason: text, summaryId: text.optional() })).optional(),
  preferences: ContextPreferencesSchema, preview: ContextUsageSchema, active: z.array(text),
  pinned: z.array(text), archived: z.array(text), muted: z.array(text),
});
export type ContextManagement = z.infer<typeof ContextManagementSchema>;

export function contextUsage(managed: ManagedContext, used: (key: string) => number | undefined): ContextUsage {
  const usage: ContextUsage = {
    dailySummaries: { ids: [], budgetChars: managed.dailySummaryBudget, usedChars: 0 },
    crises: { ids: [], budgetChars: managed.crisisBudget, usedChars: 0 },
  };
  for (const { slot, id, version } of managed.entries) {
    const size = used(slot + ':' + id);
    if (size) {
      usage[slot].ids.push(id);
      usage[slot].usedChars += size;
      if (version) (usage[slot].versions ??= []).push(version);
    }
  }
  return usage;
}

export const isBlankDay = (s: Pick<DailySummary, 'editedByUser'|'summaryText'>) =>
  !s.editedByUser && s.summaryText.trim() === '今日尚无公开记事。';
export type SummaryLine = Pick<DailySummary, 'id'|'title'|'summaryText'|'priority'|'pinned'|'archived'|'includedInContext'
  |'realDayKey'|'gameYear'|'updatedAt'|'editedByUser'|'contentRevision'|'stale'|'sourceNodeIds'|'sourceFingerprint'>;
export const activeSummary = (s: SummaryLine) => !s.stale && !s.archived && s.includedInContext && !isBlankDay(s);
export const rankDays = (a: Pick<SummaryLine, 'pinned'|'priority'|'realDayKey'|'gameYear'|'updatedAt'|'id'>, b: typeof a) =>
  Number(b.pinned) - Number(a.pinned) || b.priority - a.priority || b.realDayKey.localeCompare(a.realDayKey)
  || b.gameYear - a.gameYear || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);

export function dailyRecord(value: string, source: 'auto_fact'|'user_edited_note' = 'auto_fact') {
  const safe = escapePromptData(value);
  return '<daily_summary_record source="' + source + '">\n' + safe.trim() + '\n</daily_summary_record>\n';
}

export function excerptSentences(value: string, limit: number): string {
  const body = [...value];
  if (body.length <= limit) return value;
  if (limit < 14) return body.slice(0, Math.max(0, limit - 1)).join('') + '…';
  const sentences = value.match(/[^。！？\n]+[。！？]?/gu) ?? [];
  const last = sentences.findLast(x => /承诺|未了|未结|仍欠|约定|待办|尚未|誓约|答应/u.test(x)) ?? sentences.at(-1) ?? '';
  const tail = [...last].slice(-Math.floor(limit * .45)).join('');
  const space = limit - [...tail].length - 1;
  const prefix = body.slice(0, space).join('');
  const end = Math.max(...['。','！','？'].map(mark => prefix.lastIndexOf(mark)));
  return (end >= space / 2 ? prefix.slice(0, end + 1) : prefix) + '…' + tail;
}

type Line = { id: string; title: string; body: string; version?: string };
export type Excerpt = { id: string; title: string; text: string; chars: number; truncated: boolean };
// Keep marked cuts out of playable excerpts, even when the budget would split their label.
export const inSceneText = (s: string) => s.split('\n').map(line => line.split(OFFSTAGE_LABEL)[0]).join('\n').trim();
const collapse = (s: string) => s.replace(/\s+/gu, ' ').trim();
export function previewEntries(prefs: ContextPreferences, days: SummaryLine[],
  crises: { id: string; title: string; publicText: string; response: string | null }[]) {
  function fit(slot: keyof ContextUsage, budgetChars: number, rows: Line[]) {
    const pieces: Excerpt[] = [], versions: string[] = [];
    let usedChars = 0;
    const daily = slot === 'dailySummaries';
    const selected = rows.slice(0, Math.floor(budgetChars / 12)).map(row => ({
      ...row, caption: collapse(row.title), raw: collapse(row.body),
    }));
    const prefix = daily ? '【日录·' : '【危机·';
    // A long first note should not lose its tail because a later one uses less than its share.
    const fits = selected.reduce((sum, row) => sum + [...(prefix + row.caption + '】' + row.raw + '\n')].length, 0) <= budgetChars;
    for (const [i, { id, title, caption, raw, version }] of selected.entries()) {
      const room = budgetChars - usedChars;
      if (room < 12) break;
      const available = daily ? Math.max(12, Math.floor(room / (selected.length - i))) : room;
      const header = prefix + (fits ? caption : excerptSentences(caption, Math.max(1, Math.floor(available / 3) - 2))) + '】';
      const piece = fits ? raw : excerptSentences(raw, available - [...header].length - 1);
      const text = header + piece + '\n';
      const chars = [...text].length;
      usedChars += chars;
      pieces.push({ id, title, text, chars, truncated: piece !== raw || !header.includes(caption) });
      if (version) versions.push(version);
    }
    return { pieces, ids: pieces.map(p => p.id), usedChars, budgetChars, ...(versions.length ? { versions } : {}) };
  }
  return {
    dailySummaries: fit('dailySummaries', prefs.dailySummariesEnabled ? prefs.dailySummaryBudget : 0,
      days.filter(activeSummary).sort(rankDays).slice(0, prefs.maxDailySummaries).map(s => ({
        id: s.id, title: inSceneText(s.title), body: inSceneText(s.summaryText), version: (s.contentRevision ?? 1) + '/' + (s.sourceFingerprint ?? ''),
      }))),
    crises: fit('crises', prefs.crisisBudget, crises.map(c => ({ id: c.id, title: c.title,
      body: c.publicText + (c.response ? ' 应对：' + c.response : '') }))),
  };
}
