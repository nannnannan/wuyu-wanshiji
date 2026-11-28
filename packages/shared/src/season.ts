import { z } from 'zod';
import { NonemptyStringSchema as text, NonnegativeIntSchema as count } from './common.ts';
import { LoreIdSchema } from './lore.ts';
import { SeasonScopeIdSchema } from './scope.ts';
import { DeltaOpSchema, MoodStateSchema } from './state.ts';

export const ScopeDirectiveSchema = z.strictObject({
  from: SeasonScopeIdSchema, to: SeasonScopeIdSchema, season: count,
  signals: z.array(z.strictObject({
    kind: z.enum(['climate', 'omen', 'tide', 'event', 'policy', 'arc', 'rumor']),
    text: z.string(), refs: z.array(LoreIdSchema).default([]),
  })),
  constraints: z.array(z.string()).default([]),
});
export const ClaimSchema = z.strictObject({
  id: text, op: DeltaOpSchema, keys: z.array(text), confidence: z.number().min(0).max(1), rationale: z.string(),
  atomicGroup: text.optional(),
});
export const NewsDraftSchema = z.strictObject({
  text, scope: z.enum(['local', 'regional', 'world', 'zhongtian']).default('regional'),
  importance: z.enum(['S', 'A', 'B']).default('B'), omenText: text.optional(), minRealmRank: count.default(0), loreId: LoreIdSchema.optional(),
});
const UpwardSchema = z.strictObject({ to: SeasonScopeIdSchema, text: z.string() });
export const ScopeReportSchema = z.strictObject({
  scope: SeasonScopeIdSchema, season: count, digest: z.string(), claims: z.array(ClaimSchema),
  news: z.array(NewsDraftSchema).default([]), jadeSeeds: z.array(z.strictObject({ sender: text, gist: z.string() })).default([]),
  upward: z.array(UpwardSchema).default([]),
});
export const ActorPlanSchema = ScopeReportSchema.extend({ intent: z.string(), mood: MoodStateSchema.optional() });
export const MacroReportSchema = ScopeReportSchema.extend({ directives: z.array(ScopeDirectiveSchema).default([]) });
export const ClusterRulingSchema = z.strictObject({
  accepted: z.array(text), rejected: z.array(z.strictObject({ id: text, reason: text })).default([]),
  amended: z.array(ClaimSchema).default([]),
});
export const RegionDigestSchema = z.strictObject({
  digest: z.string(), news: z.array(NewsDraftSchema).default([]), upward: z.array(UpwardSchema).default([]),
});
export const WorldDigestSchema = z.strictObject({
  digest: z.string(), vetoes: z.array(z.strictObject({ claimId: text, reason: text })).default([]),
  facts: z.array(z.strictObject({ subject: text, predicate: text, object: text })).default([]),
});

export type ScopeDirective = z.infer<typeof ScopeDirectiveSchema>;
export type Claim = z.infer<typeof ClaimSchema>;
export type NewsDraft = z.infer<typeof NewsDraftSchema>;
export type ScopeReport = z.infer<typeof ScopeReportSchema>;
export type ActorPlan = z.infer<typeof ActorPlanSchema>;
export type MacroReport = z.infer<typeof MacroReportSchema>;
export type ClusterRuling = z.infer<typeof ClusterRulingSchema>;
export type RegionDigest = z.infer<typeof RegionDigestSchema>;
export type WorldDigest = z.infer<typeof WorldDigestSchema>;
