import { z } from 'zod';
import { NonemptyStringSchema as text } from './common.ts';

export const StoryArcPhaseSchema = z.enum(['rumor', 'escalation', 'climax', 'aftermath']);
export type StoryArcPhase = z.infer<typeof StoryArcPhaseSchema>;

export const StoryArcScopeSchema = z.enum(['regional', 'cross_domain']);
export type StoryArcScope = z.infer<typeof StoryArcScopeSchema>;

export const StoryArcRegionSchema = z.enum([
  'dongcang',
  'xihuang',
  'nanman',
  'beihai',
  'zhongtian',
  'waihai',
  'global',
]);
export type StoryArcRegion = z.infer<typeof StoryArcRegionSchema>;

export const StoryArcActSchema = z.strictObject({
  stage: z.int().min(1).max(4),
  phase: StoryArcPhaseSchema,
  title: text.max(120),
  summary: text.max(600),
  entryIds: z.array(text.max(160)).max(32),
  triggerHint: text.max(300).optional(),
});
export type StoryArcAct = z.infer<typeof StoryArcActSchema>;

export const StoryArcSchema = z.strictObject({
  id: text.max(160),
  title: text.max(120),
  scope: StoryArcScopeSchema,
  regions: z.array(StoryArcRegionSchema).min(1).max(7),
  tone: text.max(120),
  premise: text.max(1200),
  stakes: text.max(600),
  relatedCrisisIds: z.array(text.max(160)).max(32),
  keyNpcIds: z.array(text.max(160)).max(64),
  factionIds: z.array(text.max(160)).max(32),
  secretRealmIds: z.array(text.max(160)).max(32).optional(),
  acts: z.array(StoryArcActSchema).min(1).max(4),
  crossArcLinks: z.array(text.max(160)).max(32).optional(),
});
export type StoryArc = z.infer<typeof StoryArcSchema>;

export const StoryArcCatalogQuerySchema = z.strictObject({
  region: StoryArcRegionSchema.optional(),
  scope: StoryArcScopeSchema.optional(),
  saveId: text.max(100).optional(),
});
export type StoryArcCatalogQuery = z.infer<typeof StoryArcCatalogQuerySchema>;

export const ActiveStorySpineSchema = z.strictObject({
  arcId: text.max(160),
  title: text.max(120),
  scope: StoryArcScopeSchema,
  regions: z.array(StoryArcRegionSchema).min(1).max(7),
  currentStage: z.int().min(1).max(4),
  currentPhase: StoryArcPhaseSchema,
  currentActTitle: text.max(120),
  currentActSummary: text.max(600),
  nextActTitle: text.max(120).optional(),
  nextActHint: text.max(300).optional(),
  stakes: text.max(600),
  matchedBy: z.array(text.max(160)),
});
export type ActiveStorySpine = z.infer<typeof ActiveStorySpineSchema>;

export const StoryArcCatalogSchema = z.strictObject({
  schemaVersion: z.literal(1),
  updatedAt: z.string(),
  arcs: z.array(StoryArcSchema),
  activeSpines: z.array(ActiveStorySpineSchema).optional(),
});
export type StoryArcCatalog = z.infer<typeof StoryArcCatalogSchema>;
