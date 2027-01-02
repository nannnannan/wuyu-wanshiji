import { z } from 'zod';
import { NonemptyStringSchema as text, NonnegativeIntSchema as count, PositiveIntSchema } from './common.ts';
import { REALM_MAJORS, realmRank } from './realm.ts';
import { RegionSchema } from './taxonomy.ts';

const realm = z.enum(REALM_MAJORS);

export const StoryActPhaseSchema = z.enum(['qi', 'cheng', 'zhuan', 'he']);
export type StoryActPhase = z.infer<typeof StoryActPhaseSchema>;

export const StoryArcStatusSchema = z.enum(['dormant', 'noticed', 'active', 'resolved']);
export type StoryArcStatus = z.infer<typeof StoryArcStatusSchema>;

export const StoryBranchStanceSchema = z.enum(['warmth', 'pragmatic', 'ruthless', 'drift']);
export type StoryBranchStance = z.infer<typeof StoryBranchStanceSchema>;

export const StoryBranchChoiceSchema = z.strictObject({
  stance: StoryBranchStanceSchema,
  label: text.max(32),
  approach: text.max(180),
  consequence: text.max(180),
});
export type StoryBranchChoice = z.infer<typeof StoryBranchChoiceSchema>;

export const StoryArcActSchema = z.strictObject({
  stage: z.int().min(1).max(4),
  phase: StoryActPhaseSchema,
  title: text.max(32),
  publicOmen: text.max(420),
  triggerHints: z.array(text.max(100)).min(2).max(4),
  activeAnchorIds: z.array(text.max(128)).min(2).max(6),
  stakes: text.max(220),
  branchChoices: z.array(StoryBranchChoiceSchema).min(3).max(4),
});
export type StoryArcAct = z.infer<typeof StoryArcActSchema>;

export const StoryArcEchoesSchema = z.strictObject({
  warmth: text.max(260),
  pragmatic: text.max(260),
  ruthless: text.max(260),
  drift: text.max(260),
});
export type StoryArcEchoes = z.infer<typeof StoryArcEchoesSchema>;

const arcIdSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/u);

const baseStoryArcFields = {
  id: arcIdSchema,
  title: text.max(36),
  region: RegionSchema,
  subRegion: z.enum(['waihai']).optional(),
  realmRange: z.strictObject({ min: realm, max: realm }),
  theme: text.max(120),
  warmthCore: text.max(260),
  darkEdge: text.max(260),
  anchorIds: z.array(text.max(128)).min(5).max(16),
  linkedCrisisIds: z.array(text.max(128)).min(1).max(4),
  acts: z.array(StoryArcActSchema).length(4),
  echoes: StoryArcEchoesSchema,
};

const validRealmOrder = (item: { realmRange: { min: typeof REALM_MAJORS[number]; max: typeof REALM_MAJORS[number] } }) =>
  realmRank(item.realmRange.min) <= realmRank(item.realmRange.max);

const validActSequence = (item: { acts: readonly StoryArcAct[] }) => {
  const expected: readonly StoryActPhase[] = ['qi', 'cheng', 'zhuan', 'he'];
  return item.acts.every((act, i) => act.stage === i + 1 && act.phase === expected[i]);
};

export const PublicStoryArcTemplateSchema = z.strictObject(baseStoryArcFields)
  .refine(validRealmOrder, 'Inverted story arc realm range')
  .refine(validActSequence, 'Story arc acts must follow stages 1..4 (qi/cheng/zhuan/he)');
export type PublicStoryArcTemplate = z.infer<typeof PublicStoryArcTemplateSchema>;

export const StoryArcTemplateSchema = z.strictObject({
  ...baseStoryArcFields,
  secretUndercurrent: text.max(420),
})
  .refine(validRealmOrder, 'Inverted story arc realm range')
  .refine(validActSequence, 'Story arc acts must follow stages 1..4 (qi/cheng/zhuan/he)');
export type StoryArcTemplate = z.infer<typeof StoryArcTemplateSchema>;

export const StoryArcCatalogQuerySchema = z.strictObject({
  region: RegionSchema.optional(),
  realm: realm.optional(),
});
export type StoryArcCatalogQuery = z.infer<typeof StoryArcCatalogQuerySchema>;

export const StoryArcAnchorRefSchema = z.strictObject({
  id: text.max(128),
  title: text.max(80),
  category: text.max(48),
});
export type StoryArcAnchorRef = z.infer<typeof StoryArcAnchorRefSchema>;

/** Spoiler-safe public catalog card: exposes Act 1 hook only, never Acts 2..4 or secretUndercurrent. */
export const PublicStoryArcCatalogItemSchema = z.strictObject({
  id: arcIdSchema,
  title: text.max(36),
  region: RegionSchema,
  subRegion: z.enum(['waihai']).optional(),
  realmRange: z.strictObject({ min: realm, max: realm }),
  theme: text.max(120),
  warmthCore: text.max(260),
  darkEdge: text.max(260),
  anchorIds: z.array(text.max(128)).min(5).max(16),
  linkedCrisisIds: z.array(text.max(128)).min(1).max(4),
  openingAct: StoryArcActSchema,
  actCount: z.literal(4),
});
export type PublicStoryArcCatalogItem = z.infer<typeof PublicStoryArcCatalogItemSchema>;

/** Spoiler-safe per-save story arc view: visibleActs strictly capped at max(1, stage), echoes only when resolved. */
export const SaveStoryArcSchema = z.strictObject({
  id: arcIdSchema,
  title: text.max(36),
  region: RegionSchema,
  subRegion: z.enum(['waihai']).optional(),
  realmRange: z.strictObject({ min: realm, max: realm }),
  theme: text.max(120),
  warmthCore: text.max(260),
  darkEdge: text.max(260),
  status: StoryArcStatusSchema,
  stage: z.int().min(0).max(4),
  pinned: z.boolean(),
  stance: StoryBranchStanceSchema.nullable(),
  note: text.max(240).nullable(),
  updatedYear: PositiveIntSchema.nullable(),
  linkedCrisisIds: z.array(text.max(128)),
  anchors: z.array(StoryArcAnchorRefSchema),
  visibleActs: z.array(StoryArcActSchema).min(1).max(4),
  finalEcho: text.max(260).nullable(),
  regionMatch: z.boolean(),
  realmMatch: z.boolean(),
  crisisActive: z.boolean(),
});
export type SaveStoryArc = z.infer<typeof SaveStoryArcSchema>;

export const SaveStoryArcStateSchema = z.strictObject({
  region: RegionSchema,
  realm,
  active: z.array(SaveStoryArcSchema),
  noticed: z.array(SaveStoryArcSchema),
  dormant: z.array(SaveStoryArcSchema),
  resolved: z.array(SaveStoryArcSchema),
  totalCatalog: count,
});
export type SaveStoryArcState = z.infer<typeof SaveStoryArcStateSchema>;

export const StoryArcActionSchema = z.enum(['notice', 'activate', 'advance', 'resolve', 'pin', 'unpin', 'record']);
export type StoryArcAction = z.infer<typeof StoryArcActionSchema>;

export const StoryArcPatchSchema = z.strictObject({
  action: StoryArcActionSchema,
  stance: StoryBranchStanceSchema.optional(),
  note: text.max(240).optional(),
});
export type StoryArcPatch = z.infer<typeof StoryArcPatchSchema>;
