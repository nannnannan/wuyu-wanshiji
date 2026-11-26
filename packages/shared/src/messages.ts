import { z } from 'zod';
import { BudgetCharsSchema, GenTypeSchema, NonemptyStringSchema as text, NonnegativeIntSchema as count, PositiveIntSchema as positive, ProfileIdSchema, WorldRevisionSchema } from './common.ts';
import { FlagValueSchema, StateSnapshotSchema } from './state.ts';
import { CategoryCodeSchema, GranularitySchema, RegionSchema, SlotIdSchema } from './taxonomy.ts';

export { GenTypeSchema, ProfileIdSchema };
export type { GenType, ProfileId } from './common.ts';

export const ContextRequestSchema = z.strictObject({
  profile: ProfileIdSchema,
  subProfile: text.optional(),
  saveId: text,
  headNodeId: text,
  input: z.string().optional(),
  genType: GenTypeSchema,
  focus: z.strictObject({
    npcId: text.optional(), region: RegionSchema.optional(), entryIds: z.array(text).optional(),
  }).optional(),
  seed: count,
  budgetChars: BudgetCharsSchema.optional(),
});
export type ContextRequest = z.infer<typeof ContextRequestSchema>;

export const ChannelHitSchema = z.strictObject({
  channel: z.enum(['constant', 'bound', 'keyword', 'fts', 'relation', 'recursion', 'vector']),
  detail: z.string(), raw: z.number(),
});
export type ChannelHit = z.infer<typeof ChannelHitSchema>;
export const GateResultSchema = z.strictObject({ gate: text, pass: z.boolean(), reason: text.optional() });
export type GateResult = z.infer<typeof GateResultSchema>;
export const CandidateSchema = z.strictObject({
  id: text, source: z.enum(['master', 'dynamic']), category: CategoryCodeSchema,
  tier: z.literal([0, 1, 2, 3]), score: z.number(), hits: z.array(ChannelHitSchema),
  gates: z.array(GateResultSchema), group: text.optional(), recursionDepth: z.literal([0, 1, 2]),
});
export type Candidate = z.infer<typeof CandidateSchema>;
export const PlacementSchema = z.strictObject({
  id: text, slot: SlotIdSchema, granularity: GranularitySchema, chars: count,
  trimmedFrom: GranularitySchema.optional(),
});
export type Placement = z.infer<typeof PlacementSchema>;

export const CanonicalMessageSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('system'), zone: z.enum(['Z1', 'Z2', 'Z3a']), text: z.string(),
    cacheBreakpoint: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal('turn'), role: z.enum(['user', 'assistant']), text: z.string(),
    nodeId: text.optional(), cacheBreakpoint: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal('injection'), depth: z.literal([0, 1]), label: z.enum(['state', 'lore', 'tail']),
    text: z.string(),
  }),
]);
export type CanonicalMessage = z.infer<typeof CanonicalMessageSchema>;

export const IntentSchema = z.enum(['daily', 'time_skip', 'realm_claim', 'item_claim', 'duel', 'karma', 'god_mode', 'ooc']);
export type Intent = z.infer<typeof IntentSchema>;
export const VerdictValueSchema = z.enum(['not_needed', 'allow', 'soften', 'reject']);
export type VerdictValue = z.infer<typeof VerdictValueSchema>;
export const VerdictSummarySchema = z.strictObject({ intent: IntentSchema, verdict: VerdictValueSchema, id: positive });
export type VerdictSummary = z.infer<typeof VerdictSummarySchema>;

const budgetSlot = z.union([z.tuple([count, count]), z.tuple([count, count, text])]);
const inspectorHit = ChannelHitSchema.partial({ raw: true });
const inspectorCandidate = z.strictObject({
  id: text, tier: CandidateSchema.shape.tier, score: z.number().optional(),
  hits: z.array(inspectorHit).optional(), gates: z.array(GateResultSchema).optional(),
  placed: PlacementSchema.omit({ id: true }).optional(),
});
export const InspectorSnapshotSchema = z.strictObject({
  turnId: text, profile: ProfileIdSchema, seed: count, contextHash: text, loreRevision: WorldRevisionSchema,
  budget: z.strictObject({ total: count, A: budgetSlot, B: budgetSlot, C: budgetSlot, D: budgetSlot }),
  timingsMs: z.record(text, z.number().nonnegative()),
  candidates: z.array(inspectorCandidate),
  groups: z.array(z.strictObject({
    key: text, winner: text, rule: text, losers: z.array(text),
  })),
  indexLine: z.partialRecord(SlotIdSchema, z.array(text)),
  history: z.strictObject({
    rawTurns: count, windowStart: text.nullable(), summariesUsed: z.array(positive),
  }),
  cache: z.strictObject({
    breakpoints: z.array(text), providerCacheRead: count.optional(), providerCacheWrite: count.optional(),
  }),
  verdict: VerdictSummarySchema.optional(),
});
export type InspectorSnapshot = z.infer<typeof InspectorSnapshotSchema>;

export const InspectorDiffSchema = z.strictObject({
  turnId: text, prevTurnId: text,
  added: z.array(z.strictObject({ id: text, reason: text })),
  removed: z.array(z.strictObject({ id: text, reason: text })),
  downgraded: z.array(z.strictObject({ id: text, from: GranularitySchema, to: GranularitySchema, reason: text })),
});
export type InspectorDiff = z.infer<typeof InspectorDiffSchema>;

export const AssembledContextSchema = z.strictObject({
  messages: z.array(CanonicalMessageSchema), contextHash: text, inspector: InspectorSnapshotSchema,
});
export type AssembledContext = z.infer<typeof AssembledContextSchema>;

// A data snapshot, not a database handle or a state mutation capability.
export const ReadSnapshotSchema = z.strictObject({
  headNodeId: text, loreRevision: WorldRevisionSchema, state: StateSnapshotSchema.readonly(),
  messages: z.array(CanonicalMessageSchema.readonly()).readonly(),
  flags: z.record(text, FlagValueSchema).readonly(),
}).readonly();
export type ReadSnapshot = z.infer<typeof ReadSnapshotSchema>;
export const AssembleSchema = z.function({
  input: [ContextRequestSchema, ReadSnapshotSchema], output: z.promise(AssembledContextSchema),
});
export type Assemble = z.infer<typeof AssembleSchema>;
