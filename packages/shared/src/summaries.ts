import { z } from 'zod';
import { NonemptyStringSchema as text, PositiveIntSchema, SeasonSchema, TimestampSchema } from './common.ts';

const title = z.string().trim().min(1).max(120);
const summaryText = z.string().trim().min(1).max(6000);
const options = {
  pinned: z.boolean(), archived: z.boolean(), includedInContext: z.boolean(), priority: z.int().min(0).max(100),
};
export const DailySummarySchema = z.strictObject({
  id: text, saveId: text, branchId: text, realDayKey: z.iso.date(), gameYear: PositiveIntSchema, season: SeasonSchema,
  title, summaryText, keyEvents: z.array(text), relationChanges: z.array(text), obsessionShifts: z.array(text),
  crisisNotes: z.array(text), sourceNodeIds: z.array(text), sourceTurnCount: z.int().nonnegative(),
  ...options, editedByUser: z.boolean(), generationMode: z.enum(['deterministic', 'llm', 'manual']),
  revision: PositiveIntSchema, createdAt: TimestampSchema, updatedAt: TimestampSchema,
});
export type DailySummary = z.infer<typeof DailySummarySchema>;
export const DailySummaryQuerySchema = z.strictObject({
  branchId: text.optional(), realDayKey: z.iso.date().optional(), gameYear: z.coerce.number().int().positive().optional(),
  status: z.enum(['all', 'active', 'pinned', 'archived', 'muted']).optional(),
});
export type DailySummaryQuery = z.infer<typeof DailySummaryQuerySchema>;
export const DailySummaryGenerateSchema = z.strictObject({
  realDayKey: z.iso.date().optional(), gameYear: PositiveIntSchema.optional(),
  mode: z.enum(['deterministic', 'llm']).optional(), overwriteEdited: z.boolean().optional(),
});
export type DailySummaryGenerate = z.infer<typeof DailySummaryGenerateSchema>;
export const DailySummaryPatchSchema = z.strictObject({ title, summaryText, ...options }).partial()
  .refine((v) => Object.keys(v).length > 0);
export type DailySummaryPatch = z.infer<typeof DailySummaryPatchSchema>;

export const ContextPreferencesSchema = z.strictObject({
  dailySummariesEnabled: z.boolean(), dailySummaryBudget: z.int().min(0).max(12000),
  maxDailySummaries: z.int().min(0).max(40), crisisBudget: z.int().min(0).max(3000),
  autoSummaries: z.boolean(), summaryMode: z.enum(['deterministic', 'llm']),
});
export type ContextPreferences = z.infer<typeof ContextPreferencesSchema>;
export const DEFAULT_CONTEXT_PREFERENCES: ContextPreferences = {
  dailySummariesEnabled: true, dailySummaryBudget: 1200, maxDailySummaries: 4, crisisBudget: 480,
  autoSummaries: true, summaryMode: 'deterministic',
};
export const ContextPreferencePatchSchema = ContextPreferencesSchema.partial().refine((v) => Object.keys(v).length > 0);
export type ContextPreferencePatch = z.infer<typeof ContextPreferencePatchSchema>;
const usage = z.strictObject({ ids: z.array(text), usedChars: z.int().nonnegative(), budgetChars: z.int().nonnegative() });
export const ContextUsageSchema = z.strictObject({ dailySummaries: usage, crises: usage });
export type ContextUsage = z.infer<typeof ContextUsageSchema>;
export const ManagedContextSchema = z.strictObject({
  dailySummaryBudget: z.int().nonnegative(), crisisBudget: z.int().nonnegative(),
  entries: z.array(z.strictObject({ slot: z.enum(['dailySummaries', 'crises']), id: text, text })),
});
export type ManagedContext = z.infer<typeof ManagedContextSchema>;
export const ContextManagementSchema = z.strictObject({
  preferences: ContextPreferencesSchema, preview: ContextUsageSchema, active: z.array(text),
  pinned: z.array(text), archived: z.array(text), muted: z.array(text),
});
export type ContextManagement = z.infer<typeof ContextManagementSchema>;

export function contextUsage(managed: ManagedContext, used: (key: string) => number | undefined): ContextUsage {
  const usage: ContextUsage = {
    dailySummaries: { ids: [], budgetChars: managed.dailySummaryBudget, usedChars: 0 },
    crises: { ids: [], budgetChars: managed.crisisBudget, usedChars: 0 },
  };
  for (const { slot, id } of managed.entries) {
    const size = used(slot + ':' + id);
    if (size) { usage[slot].ids.push(id); usage[slot].usedChars += size; }
  }
  return usage;
}
