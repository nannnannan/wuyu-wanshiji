import { ContextUsageSchema, ManagedContextSchema } from './summaries.ts';
import { z } from 'zod';
import { NarrativePresetConfigSchema, NpcPatchSchema } from './presets.ts';
import { PackOriginSchema, PackRunSchema, StoryAppendixSchema } from './prompt-packs.ts';
import { PlayerBookContextSchema } from './player-book.ts';
import { BudgetCharsSchema, GenTypeSchema, NonemptyStringSchema as text, NonnegativeIntSchema as count, PositiveIntSchema as positive, ProfileIdSchema, WorldRevisionSchema } from './common.ts';
import { CommitmentSchema, FlagValueSchema, StateSnapshotSchema } from './state.ts';
import { CategoryCodeSchema, GranularitySchema, RegionSchema, SlotIdSchema } from './taxonomy.ts';
import { AgentRoleSchema } from './agents.ts';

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
  channel: z.enum(['constant', 'bound', 'keyword', 'fts', 'relation', 'recursion', 'vector', 'vec_bridge']),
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
    kind: z.literal('injection'), depth: z.literal([0, 1]), label: z.enum(['state', 'lore', 'tail', 'hint','preset']),
    origin: PackOriginSchema.optional(),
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
  recursionDepth: CandidateSchema.shape.recursionDepth.optional(), reason: text.optional(),
});
export const UncertaintyCodeSchema = z.enum([
  'vector_timeout', 'vector_unavailable', 'vector_not_configured',
  'region_downgrade', 'overlay_applied', 'budget_tight', 'core_trimmed', 'input_clipped',
  'unknown_reference', 'npc_state_missing', 'memory_index_truncated', 'time_anomaly',
  'window_clamped_by_model', 'focus_clamped', 'cache_prefix_changed', 'purity_violation', 'spoiler_term_hit', 'npc_intent_actor_mismatch',
  'extraction_item_dropped',
]);
export const UncertaintySchema = z.strictObject({
  code: UncertaintyCodeSchema,
  detail: z.string().min(1).max(200),
  refs: z.array(text).max(20).optional(),
});
export type UncertaintyCode = z.infer<typeof UncertaintyCodeSchema>;
export type Uncertainty = z.infer<typeof UncertaintySchema>;

export const InspectorSnapshotSchema = z.strictObject({
  turnId: text, profile: ProfileIdSchema, seed: count, contextHash: text, loreRevision: WorldRevisionSchema,
  budget: z.strictObject({
    total: count, A: budgetSlot, B: budgetSlot, C: budgetSlot, D: budgetSlot,
    capacity: count.optional(), used: count.optional(), unit: z.enum(['chars', 'tokens']).optional(),
    truncated: count.optional(), excluded: count.optional(), reasons: z.array(text).optional(),
  }),
  context: z.strictObject({
    windowTokens: count, focusTokens: count, maxOutputTokens: count.optional(), fixedUsed: count,
    effectiveWindow: count, effectiveFocus: count, clampedTo: count.optional(),
  }).optional(),
  contextUsage: ContextUsageSchema.optional(),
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
    stableHash: z.strictObject({ Z1: text, Z2: text }).optional(),
    cacheReadRatio: z.number().min(0).max(1).optional(),
  }),
  front: z.strictObject({
    sceneEpoch: count,
    waitMs: z.strictObject({ safety: count, cast: count }).optional(),
    lanes: z.array(z.strictObject({
      role: AgentRoleSchema, scope: text, outcome: z.enum(['ok', 'error', 'timeout', 'soft_deadline', 'aborted', 'straggler_cutoff']),
      settledMs: count, stableHash: z.strictObject({ Z1: text, Z2: text.optional() }).optional(),
      cacheReadRatio: z.number().min(0).max(1).optional(),
    })),
    degraded: z.array(text),
  }).optional(),
  verdict: VerdictSummarySchema.optional(),
  vector: z.enum(['ok', 'disabled', 'timeout', 'unavailable']).optional(),
  rerank: z.enum(['ok', 'disabled', 'timeout', 'unavailable']).optional(),
  input: z.strictObject({ originalChars: count, usedChars: count }).optional(),
  stateWrites: z.array(z.strictObject({
    source: z.enum(['judge', 'extractor']), status: z.enum(['accepted', 'rejected']), reason: text.optional(),
  })).optional(),
  output: z.strictObject({ hardHits: z.array(text), softHits: z.array(text), spoilerRefs: z.array(text).optional(),
    appendix:StoryAppendixSchema.optional() }).optional(),
  uncertainties: z.array(UncertaintySchema).max(32).optional(),
});
export type InspectorSnapshot = z.infer<typeof InspectorSnapshotSchema>;

export const InspectorDiffSchema = z.strictObject({
  turnId: text, prevTurnId: text,
  added: z.array(z.strictObject({ id: text, reason: text })),
  removed: z.array(z.strictObject({ id: text, reason: text })),
  downgraded: z.array(z.strictObject({ id: text, from: GranularitySchema, to: GranularitySchema, reason: text })),
  uncertainties: z.strictObject({ added: z.array(UncertaintySchema), resolved: z.array(UncertaintySchema) }).optional(),
});
export type InspectorDiff = z.infer<typeof InspectorDiffSchema>;

export const AssembledContextSchema = z.strictObject({
  pack: PackRunSchema.optional(),
  // Offset in the state message before public memory is appended. No private text is repeated here.
  stateBodyEnd: count.optional(),
  messages: z.array(CanonicalMessageSchema), contextHash: text, inspector: InspectorSnapshotSchema,
});
export type AssembledContext = z.infer<typeof AssembledContextSchema>;

export const PathNodeSchema = z.strictObject({
  id: text, role: z.enum(['user', 'narrator', 'system_note']), speaker: text.nullable(),
  contentCanon: z.string(), summary: z.string().nullable(), seasonIndex: count,
  presentNpcIds: z.array(text).readonly().optional(),
  addressedNpcId: text.optional(), sceneSeason: z.int().min(0).max(3).optional(),
  dayInSeason: z.int().min(1).max(90).optional(),
  shichen: z.int().min(0).max(11).optional(),
});
export type PathNode = z.infer<typeof PathNodeSchema>;
export const TurnActivationSchema = z.strictObject({
  userNodeId: text, outputNodeId: text, loreId: text, granularity: GranularitySchema, seasonIndex: count,
});
export const MemorySummarySchema = z.strictObject({
  id: positive, level: z.literal([1, 2, 3]), owner: text, fromNode: text.nullable(), toNode: text.nullable(),
  seasonIndex: count, text: z.string(), supersededBy: positive.nullable(),
});
export const ContextBondSchema = z.strictObject({
  id: positive, a: text, b: text, summary: text, sourceNode: text.nullable(), sealed: z.boolean(),
  seasonIndex: count.optional(),
});
export const ContextFactSchema = z.strictObject({
  id: positive.optional(), subject: text, predicate: text, object: text, nodeId: text.nullable().optional(), entryId: text.optional(),
});
export const MemoryEpisodeSchema = z.strictObject({
  id: positive.optional(), owner: text, text, nodeId: text.nullable(), seasonIndex: count.optional(),
});
export const MemoryHookSchema = z.strictObject({
  id: text, title: text, summary: text, originNode: text, seasonIndex: count, relatedIds: z.array(text),
  status: z.enum(['open', 'progressed']),
});
export type TurnActivation = z.infer<typeof TurnActivationSchema>;
export type MemorySummary = z.infer<typeof MemorySummarySchema>;
export type ContextBond = z.infer<typeof ContextBondSchema>;
export type ContextFact = z.infer<typeof ContextFactSchema>;

// A data snapshot, not a database handle or a state mutation capability.
export const ReadSnapshotSchema = z.strictObject({
  headNodeId: text, loreRevision: WorldRevisionSchema, state: StateSnapshotSchema.readonly(),
  messages: z.array(CanonicalMessageSchema.readonly()).readonly(),
  flags: z.record(text, FlagValueSchema).readonly(),
  // Path in oldest-first order, pinned to headNodeId. Legacy snapshots can supply only messages.
  path: z.array(PathNodeSchema.readonly()).readonly().optional(),
  currentUserNodeId: text.optional(),
  turnActivations: z.array(TurnActivationSchema.readonly()).readonly().optional(),
  playerName: text.optional(),
  playerBook:PlayerBookContextSchema.optional(),
  playerFactionId: text.optional(),
  activeEventIds: z.array(text).readonly().optional(),
  sceneSummary: z.string().optional(),
  preset: NarrativePresetConfigSchema.optional(), npcPatches: z.array(NpcPatchSchema).readonly().optional(),
  npcMeta: z.record(text, z.strictObject({
    entityId: text.optional(), title: text.optional(), initiative: z.number().optional(),
    state: StateSnapshotSchema.shape.player.optional(),
  })).readonly().optional(),
  memory: z.strictObject({
    managed: ManagedContextSchema.optional(),
    summaries: z.array(MemorySummarySchema).readonly().optional(),
    bonds: z.array(ContextBondSchema).readonly().optional(),
    facts: z.array(ContextFactSchema).readonly().optional(),
    thread: z.array(PathNodeSchema.readonly()).readonly().optional(),
    episodes: z.array(MemoryEpisodeSchema).readonly().optional(),
    hooks: z.array(MemoryHookSchema).readonly().optional(),
    commitments: z.array(CommitmentSchema).readonly().optional(),
    chronicle: z.array(z.strictObject({ region: RegionSchema, seasonIndex: count, text })).readonly().optional(),
    attempts: z.array(z.string()).readonly().optional(),
    priorSteps: z.array(z.string()).readonly().optional(),
  }).readonly().optional(),
  verdict: VerdictSummarySchema.extend({ guidance: z.string().optional() }).optional(),
  turnId: text.optional(),
}).readonly();
export type ReadSnapshot = z.infer<typeof ReadSnapshotSchema>;
export const AssembleSchema = z.function({
  input: [ContextRequestSchema, ReadSnapshotSchema], output: z.promise(AssembledContextSchema),
});
export type Assemble = z.infer<typeof AssembleSchema>;
