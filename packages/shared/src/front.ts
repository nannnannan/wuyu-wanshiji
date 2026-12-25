import { z } from 'zod';
import { NonemptyStringSchema as text, NonnegativeIntSchema as count } from './common.ts';
import { LoreIdSchema } from './lore.ts';
import { VerdictValueSchema } from './messages.ts';
import { ActiveStorySpineSchema } from './story-arcs.ts';
import { GranularitySchema } from './taxonomy.ts';

export const LorePickSchema = z.strictObject({
  id: LoreIdSchema, granularity: GranularitySchema, relevance: z.number().min(0).max(1),
});
export const LorePicksSchema = z.strictObject({ picks: z.array(LorePickSchema.extend({ why: z.string() })) });
export type LorePick = z.infer<typeof LorePickSchema>;

// The branch flag grants full access. Granularity 3 is the numeric spelling of the same depth.
export const UnlockSuggestionSchema = z.strictObject({ loreId: LoreIdSchema, depth: z.literal(['full', 3]) });
export type UnlockSuggestion = z.infer<typeof UnlockSuggestionSchema>;
const arcClue = z.strictObject({ arcId: text, clue: z.string() });
export const UndercurrentSchema = z.strictObject({
  hint: z.string().nullable(), sourceIds: z.array(LoreIdSchema),
  unlockSuggest: z.array(UnlockSuggestionSchema), arcClues: z.array(arcClue),
});
export type Undercurrent = z.infer<typeof UndercurrentSchema>;

const callback = z.strictObject({ ref: text, text: z.string(), why: z.string() });
export const RecallSchema = z.strictObject({ callbacks: z.array(callback), continuity: z.array(z.string()) });
export type Recall = z.infer<typeof RecallSchema>;
export const SceneAmbienceSchema = z.strictObject({
  sensory: z.string(), crowd: z.string(), weather: z.string(), rumors: z.array(z.string()), offstage: z.array(z.string()),
});
export type SceneAmbience = z.infer<typeof SceneAmbienceSchema>;
export const NpcIntentSchema = z.strictObject({
  npcId: text, stance: z.string(), desire: z.string(), beat: z.string(), emotion: z.string(),
  withhold: z.union([z.string(), z.array(z.string())]),
  activeFacet: z.literal([1, 2, 3]).optional(), transitionTo: z.literal([1, 2, 3]).optional(),
  guardrailTopic: z.string().optional(), escalateFullPersona: z.boolean().optional(),
});
export type NpcIntent = z.infer<typeof NpcIntentSchema>;
export const NpcIntentWireSchema = NpcIntentSchema.extend({ npcId: z.string().nullable().optional() });
/** Routine narrator excerpts only, independent of the full context window. */
export const narratorSoftExcerptTokens = 1_000_000;
export const SceneNewsSchema = z.strictObject({
  newsId: text, text: z.string(), freshness: z.enum(['new', 'active', 'archive']).optional(),
});
export type SceneNews = z.infer<typeof SceneNewsSchema>;

// The frozen brief keeps all accepted turn signals. Window assembly decides their slices and budget.
export const NarratorBriefSchema = z.strictObject({
  v: z.literal(3), userNodeId: text, sceneEpoch: count,
  verdict: z.strictObject({ verdict: VerdictValueSchema, guidance: z.string() }).nullable(),
  lore: z.array(LorePickSchema), cast: z.array(NpcIntentSchema), ambience: SceneAmbienceSchema.nullable(),
  recall: z.array(callback), hint: z.string().nullable(), news: z.array(SceneNewsSchema),
  arcClues: z.array(arcClue), degraded: z.array(z.string()),
  storySpines: z.array(ActiveStorySpineSchema).optional(),
});
export type NarratorBrief = z.infer<typeof NarratorBriefSchema>;
