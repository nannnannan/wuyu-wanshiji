import {
  CrisisCatalogQuerySchema, CrisisConfigPatchSchema, CrisisConfigSchema, CrisisDrawResultSchema, CrisisDrawSchema,
  CrisisPatchSchema, CrisisStateSchema, PublicCrisisTemplateSchema, SaveCrisisSchema,
} from './crises.ts';
import {
  PublicStoryArcCatalogItemSchema, SaveStoryArcSchema, SaveStoryArcStateSchema, StoryArcCatalogQuerySchema, StoryArcPatchSchema,
} from './story-arcs.ts';
import {
  ArchiveConflictSchema, RevisionGuardSchema, DailyTargetSchema, ContextManagementSchema, ContextPreferencePatchSchema, DailySummaryGenerateSchema, DailySummaryPatchSchema,
  DailySummaryQuerySchema, DailySummarySchema,
} from './summaries.ts';
import { z } from 'zod';
import { DiagnosticLogSchema } from './diagnostics.ts';
import { PlayerBookGuardSchema, PlayerBookPatchSchema, PlayerBookSchema } from './player-book.ts';
import { PackAvailabilitySchema, PackChoiceSchema, PackIdSchema, PromptPackSchema, StoryAppendixSchema } from './prompt-packs.ts';
import { LensPreviewSchema, LensQuerySchema, LensViewSchema, RoleTextSchema } from './prompt-lens.ts';
import { CastMemorySchema, MemoryQueueSchema, PresetViewSchema } from './presets.ts';
import { CodexDetailQuerySchema, CodexDetailSchema, CodexListSchema, CodexQuerySchema } from './codex.ts';
import { DailyRestoreSchema, DailyVersionSchema, NpcPatchEditSchema, PresetPatchSchema } from './summaries.ts';
import { AgentFamilySchema, AgentRoleSchema, AgentScopeKindSchema, RoleLaneSchema, RoleSecretSchema } from './agents.ts';
import {
  BudgetCharsSchema, NonemptyStringSchema as text, NonnegativeIntSchema as count,
  ProfileIdSchema, SaveModeSchema, SEASONS_PER_YEAR, SeasonSchema, TimestampSchema, WorldRevisionSchema, YearFlowSchema,
} from './common.ts';
import { LoreIdSchema, PublicLoreEntrySchema } from './lore.ts';
import { CandidateSchema, InspectorDiffSchema, InspectorSnapshotSchema, VerdictSummarySchema } from './messages.ts';
import {
  OpeningHeroineOptionSchema, OpeningModeSchema, OpeningOptionsResponseSchema, SaveOpeningRequestSchema, SaveOpeningResponseSchema,
} from './opening.ts';
export { OpeningHeroineOptionSchema };
import { RealmVisibilitySchema } from './realm.ts';
import {
  BindingSourceSchema, BindingUpdateSchema, ChannelRatePolicySchema, ConcurrencySettingsRequestSchema, ConcurrencySettingsResponseSchema,
  ContextSettingsRequestSchema, ContextSettingsResponseSchema, EmbeddingRoleConfigSchema, ProfileBindingSchema, RerankerRoleConfigSchema,
  RoleBudgetViewSchema, RoleRoutingAliasSchema, RoleRoutingPatchRequestSchema, RoleRoutingResetRequestSchema, RoleRoutingTargetPatchRequestSchema,
  RoleRoutingTargetSchema, RoleSettingsResponseSchema, ScribeConfigSchema, RoleTuningSchema, ServiceBindingSourceSchema, ServiceTargetSchema,
} from './settings.ts';
import { CharacterDraftSchema, DynamicLoreDraftSchema, ObsessionPolaritySchema, OverlayFieldSchema, SceneStateSchema, StateSnapshotSchema, WorldClockSchema } from './state.ts';
import { CategoryCodeSchema, RegionSchema } from './taxonomy.ts';

export const HealthResponseSchema = z.strictObject({
  ok: z.boolean(), loreRevision: WorldRevisionSchema, node: text, sqlite: text,
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
export const ProviderKindSchema = z.enum(['openai_compat', 'gemini', 'anthropic', 'openai_responses']);
export type ProviderKind = z.infer<typeof ProviderKindSchema>;
export const supportsEmbedding = (kind: ProviderKind): boolean => kind === 'openai_compat' || kind === 'gemini';

// Endpoints are public configuration, not a place to embed credentials in URLs.
const publicUrl = z.url({ protocol: /^https?$/ }).refine((value) => {
  try {
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
});
export const ChannelModelSchema = z.union([
  text, z.strictObject({
    id: text, contextWindowTokens: z.int().positive().optional(), dimensions: z.int().min(1).max(8_192).optional(),
  }),
]);
export type ChannelModel = z.infer<typeof ChannelModelSchema>;
export const modelId = (entry: ChannelModel): string => typeof entry === 'string' ? entry : entry.id;
export function modelWindowTokens(channel: { models?: readonly ChannelModel[] | undefined } | undefined, model: string): number | undefined {
  const entry = channel?.models?.find((entry) => typeof entry === 'object' && entry.id === model && entry.contextWindowTokens !== undefined);
  return typeof entry === 'object' ? entry.contextWindowTokens : undefined;
}
export function modelEmbeddingDimensions(channel: { models?: readonly ChannelModel[] | undefined } | undefined, model: string): number | undefined {
  const entry = channel?.models?.find((entry) => typeof entry === 'object' && entry.id === model && entry.dimensions !== undefined);
  return typeof entry === 'object' ? entry.dimensions : undefined;
}
export const ChannelConfigSchema = z.strictObject({
  id: text, kind: ProviderKindSchema, name: text.optional(),
  baseUrl: publicUrl.optional(), models: z.array(ChannelModelSchema).optional(), ...ChannelRatePolicySchema.shape,
});
export type ChannelConfig = z.infer<typeof ChannelConfigSchema>;
export const ChannelWriteSchema = ChannelConfigSchema.extend({
  apiKey: text.optional(), apiKeyRef: text.optional(),
}).refine(({ apiKey, apiKeyRef }) => !(apiKey && apiKeyRef), 'choose a single credential source');
export type ChannelWrite = z.infer<typeof ChannelWriteSchema>;
export const ChannelSettingsRequestSchema = z.array(ChannelWriteSchema);
export type ChannelSettingsRequest = z.infer<typeof ChannelSettingsRequestSchema>;
export const ChannelSettingsResponseSchema = z.array(ChannelConfigSchema);
export type ChannelSettingsResponse = z.infer<typeof ChannelSettingsResponseSchema>;

export { ProfileBindingSchema } from './settings.ts';
export type { ProfileBinding } from './settings.ts';
export const PublicConfigSchema = z.strictObject({
  channels: ChannelSettingsResponseSchema,
  bindings: z.partialRecord(ProfileIdSchema, ProfileBindingSchema),
  budgetChars: BudgetCharsSchema,
});
export type PublicConfig = z.infer<typeof PublicConfigSchema>;

export const ModelCapsSchema = z.strictObject({
  temperature: z.boolean().optional(),
  topP: z.boolean().optional(),
  exclusiveTempTopP: z.boolean().optional(),
  topK: z.boolean().optional(),
  maxOutputField: z.enum(['max_tokens', 'max_completion_tokens', 'maxOutputTokens', 'max_output_tokens']).optional(),
  thinkingStyle: z.enum(['none', 'reasoning_effort', 'thinkingBudget', 'thinkingLevel', 'adaptive']).optional(),
  minCacheTokens: count.optional(),
  jsonMode: z.enum(['schema', 'tools', 'prompt', 'none']).optional(),
  midSystem: z.boolean().optional(),
});
export type ModelCaps = z.infer<typeof ModelCapsSchema>;
export const ChannelProbeResponseSchema = z.strictObject({
  caps: ModelCapsSchema, latencyMs: z.number().nonnegative(),
  cacheProbe: z.strictObject({ supported: z.boolean(), readTokens: count.optional(), writeTokens: count.optional() }),
});
export type ChannelProbeResponse = z.infer<typeof ChannelProbeResponseSchema>;

export const RoleRoutingChannelSummarySchema = ChannelConfigSchema.extend({
  hasCredential: z.boolean(),
  credentialSource: z.enum(['inline', 'env_ref', 'none']),
});
export type RoleRoutingChannelSummary = z.infer<typeof RoleRoutingChannelSummarySchema>;

export const EffectiveRoleBindingSchema = z.strictObject({
  channel: text,
  kind: ProviderKindSchema,
  model: text,
  fallback: z.array(ServiceTargetSchema),
  source: BindingSourceSchema,
});
export type EffectiveRoleBinding = z.infer<typeof EffectiveRoleBindingSchema>;

export const RoleRoutingFamilyEntrySchema = z.strictObject({
  family: AgentFamilySchema,
  nameZh: text,
  aliases: z.array(RoleRoutingAliasSchema),
  binding: ProfileBindingSchema.nullable(),
  effective: EffectiveRoleBindingSchema.nullable(),
});
export type RoleRoutingFamilyEntry = z.infer<typeof RoleRoutingFamilyEntrySchema>;

export const RoleRoutingEntrySchema = z.strictObject({
  role: AgentRoleSchema,
  family: AgentFamilySchema,
  nameZh: text,
  aliases: z.array(RoleRoutingAliasSchema),
  canDisable: z.boolean(),
  scopeKind: AgentScopeKindSchema,
  lane: RoleLaneSchema,
  secret: RoleSecretSchema,
  binding: ProfileBindingSchema.nullable(),
  effective: EffectiveRoleBindingSchema.nullable(),
  tuning: RoleTuningSchema,
  context: RoleBudgetViewSchema,
});
export type RoleRoutingEntry = z.infer<typeof RoleRoutingEntrySchema>;

export const EffectiveEmbeddingServiceSchema = z.strictObject({
  channel: text,
  kind: ProviderKindSchema,
  model: text,
  source: ServiceBindingSourceSchema,
  dimensions: z.int().min(1).max(8_192).optional(),
  sendDimensions: z.boolean(),
  timeoutMs: z.int().min(100).max(10_000),
  queryInstruction: text.optional(),
});
export type EffectiveEmbeddingService = z.infer<typeof EffectiveEmbeddingServiceSchema>;

export const EffectiveRerankerServiceSchema = z.strictObject({
  channel: text,
  kind: ProviderKindSchema,
  model: text,
  source: ServiceBindingSourceSchema,
  topK: z.int().min(2).max(64),
  timeoutMs: z.int().min(100).max(10_000),
  instruction: text,
});
export type EffectiveRerankerService = z.infer<typeof EffectiveRerankerServiceSchema>;

export const RoleRoutingResponseSchema = z.strictObject({
  scribe: ScribeConfigSchema.optional(), defaultModelWindowTokens: z.int().positive().optional(),
  channels: z.array(RoleRoutingChannelSummarySchema),
  defaults: ProfileBindingSchema.nullable(),
  families: z.array(RoleRoutingFamilyEntrySchema),
  roles: z.array(RoleRoutingEntrySchema),
  services: z.strictObject({
    embedding: z.strictObject({
      nameZh: text,
      config: EmbeddingRoleConfigSchema,
      effective: EffectiveEmbeddingServiceSchema.nullable(),
    }),
    reranker: z.strictObject({
      nameZh: text,
      config: RerankerRoleConfigSchema,
      effective: EffectiveRerankerServiceSchema.nullable(),
    }),
  }),
});
export type RoleRoutingResponse = z.infer<typeof RoleRoutingResponseSchema>;

export const RoleRoutingValidationResponseSchema = z.strictObject({
  valid: z.literal(true),
  routing: RoleRoutingResponseSchema,
});
export type RoleRoutingValidationResponse = z.infer<typeof RoleRoutingValidationResponseSchema>;

export const SaveCreateRequestSchema = z.strictObject({
  name: text, mode: SaveModeSchema, character: CharacterDraftSchema,
  pack: PackChoiceSchema.optional(),
  generateOpening: z.boolean().optional(), openingMode: OpeningModeSchema.optional(),
});
export type SaveCreateRequest = z.infer<typeof SaveCreateRequestSchema>;
export const SaveCreateResponseSchema = z.strictObject({
  saveId: text, opening: SaveOpeningResponseSchema.optional(),
});
export type SaveCreateResponse = z.infer<typeof SaveCreateResponseSchema>;
export const SaveSummarySchema = z.strictObject({
  saveId: text, name: text, mode: SaveModeSchema, createdAt: TimestampSchema,
});
export type SaveSummary = z.infer<typeof SaveSummarySchema>;
export const SaveListResponseSchema = z.array(SaveSummarySchema);
export type SaveListResponse = z.infer<typeof SaveListResponseSchema>;
export const YearStatusSchema = YearFlowSchema.extend({
  lastAdvanceWarnings: z.array(text).optional(),
  mode: SaveModeSchema, year: z.int().positive(), nextYear: z.int().positive(), season: SeasonSchema, seasonIndex: count,
  tz: text, dayBoundaryHour: z.int().min(0).max(23), realDayKey: z.iso.date(), lastAdvanceLocalDay: z.iso.date().nullable(),
  lastAdvanceJobId: text.nullable(), locked: z.boolean(), reason: text.nullable(), nextUnlockAt: TimestampSchema.nullable(),
});
export type YearStatus = z.infer<typeof YearStatusSchema>;
export const SaveDetailSchema = SaveSummarySchema.extend({
  worldMasterRevision: WorldRevisionSchema, activeHead: text.nullable(), clock: WorldClockSchema.nullable(),
  yearStatus: YearStatusSchema.optional(),
});
export type SaveDetail = z.infer<typeof SaveDetailSchema>;
export const StateQuerySchema = z.strictObject({ head: text.optional() });
export type StateQuery = z.infer<typeof StateQuerySchema>;
export const StateResponseSchema = StateSnapshotSchema;
export type StateResponse = z.infer<typeof StateResponseSchema>;

export const TreeQuerySchema = z.strictObject({
  from: text.optional(), depth: z.coerce.number().int().nonnegative().optional(),
});
export type TreeQuery = z.infer<typeof TreeQuerySchema>;
export const TreeNodeSchema = z.strictObject({
  appendix:StoryAppendixSchema.optional(),
  id: text, parentId: text.nullable(), role: z.enum(['user', 'narrator', 'system_note']),
  speaker: text.nullable(), seasonIndex: count, content: z.string(), hidden: z.boolean(),
  edited: z.boolean(), sealed: z.boolean(), createdAt: TimestampSchema,
  swipeGroup: text.optional(), swipeIndex: count.optional(), truncated: z.boolean().optional(),
});
export type TreeNode = z.infer<typeof TreeNodeSchema>;
export const TreeSliceSchema = z.strictObject({
  nodes: z.array(TreeNodeSchema), activeHead: text.nullable(), truncated: z.boolean(),
});
export type TreeSlice = z.infer<typeof TreeSliceSchema>;

export const TurnCreateRequestSchema = z.strictObject({ headNodeId: text, input: text, arcResponses: z.array(text).optional() });
export type TurnCreateRequest = z.infer<typeof TurnCreateRequestSchema>;
export const SwipeRequestSchema = z.strictObject({ rebuildContext: z.boolean().optional() });
export type SwipeRequest = z.infer<typeof SwipeRequestSchema>;
export const TurnStartResponseSchema = z.strictObject({ turnId: text });
export type TurnStartResponse = z.infer<typeof TurnStartResponseSchema>;
export const TurnCreateResponseSchema = TurnStartResponseSchema.extend({ userNodeId: text });
export type TurnCreateResponse = z.infer<typeof TurnCreateResponseSchema>;
export const OkResponseSchema = z.strictObject({ ok: z.literal(true) });
export type OkResponse = z.infer<typeof OkResponseSchema>;
export const ApiErrorSchema = z.strictObject({ latest: ArchiveConflictSchema.optional(), code: text, message: text, retryable: z.boolean().optional() });
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const NodeEditRequestSchema = z.strictObject({ text });
export type NodeEditRequest = z.infer<typeof NodeEditRequestSchema>;
export const NodeEditResponseSchema = z.union([
  OkResponseSchema.extend({ nodeId: text }),
  z.strictObject({ rejected: z.literal(true), reason: text }),
]);
export type NodeEditResponse = z.infer<typeof NodeEditResponseSchema>;
export const NodeHideRequestSchema = z.strictObject({ hidden: z.boolean() });
export type NodeHideRequest = z.infer<typeof NodeHideRequestSchema>;
export const BranchSwitchRequestSchema = z.strictObject({ nodeId: text });
export type BranchSwitchRequest = z.infer<typeof BranchSwitchRequestSchema>;
export const BranchSwitchResponseSchema = z.strictObject({ state: StateResponseSchema });
export type BranchSwitchResponse = z.infer<typeof BranchSwitchResponseSchema>;
export const CheckpointCreateRequestSchema = BranchSwitchRequestSchema.extend({ name: text });
export type CheckpointCreateRequest = z.infer<typeof CheckpointCreateRequestSchema>;

// Whitelist public counters and enums. Debug snapshots also contain private references, prompts and lane scopes.
export const PublicReceiptSchema = z.strictObject({
  nodeId: text, verdict: VerdictSummarySchema.optional(), entriesUsed: count, acceptedWrites: count,
  history: InspectorSnapshotSchema.shape.history.pick({ rawTurns: true, summariesUsed: true }),
  budget: z.strictObject({ capacity: count, used: count, unit: z.enum(['chars','tokens']), truncated: count, excluded: count,
    reasons: z.array(text), legacy: z.boolean() }),
  contextUsage: InspectorSnapshotSchema.shape.contextUsage,
  front: z.strictObject({ waitMs: InspectorSnapshotSchema.shape.front.unwrap().shape.waitMs,
    lanes: z.array(InspectorSnapshotSchema.shape.front.unwrap().shape.lanes.element.pick({ role: true, outcome: true, settledMs: true })) }).optional(),
});
export type PublicReceipt = z.infer<typeof PublicReceiptSchema>;
export const InspectorQuerySchema = z.strictObject({ diff: text.optional() });
export type InspectorQuery = z.infer<typeof InspectorQuerySchema>;
export const InspectorResponseSchema = z.union([InspectorSnapshotSchema, InspectorDiffSchema]);
export type InspectorResponse = z.infer<typeof InspectorResponseSchema>;
export const LoreSearchFiltersSchema = z.strictObject({
  categories: z.array(CategoryCodeSchema).optional(), regions: z.array(RegionSchema).optional(),
  realmVisibilityMax: RealmVisibilitySchema.optional(),
});
export type LoreSearchFilters = z.infer<typeof LoreSearchFiltersSchema>;
export const LoreSearchRequestSchema = z.strictObject({
  query: text, filters: LoreSearchFiltersSchema.default({}),
});
export type LoreSearchRequest = z.infer<typeof LoreSearchRequestSchema>;
export const LoreSearchResponseSchema = z.array(CandidateSchema);
export type LoreSearchResponse = z.infer<typeof LoreSearchResponseSchema>;
export const LoreGetResponseSchema = PublicLoreEntrySchema;
export type LoreGetResponse = z.infer<typeof LoreGetResponseSchema>;

// A job receipt names its target year. Only a committed job actually changes the clock.
export const YearAdvanceResponseSchema = z.union([
  YearFlowSchema.extend({ jobId: text, fromYear: z.int().positive(), year: z.int().positive() }),
  YearFlowSchema.extend({ locked: z.literal(true), reason: text, nextUnlockAt: TimestampSchema, year: z.int().positive() }),
]);
export type YearAdvanceResponse = z.infer<typeof YearAdvanceResponseSchema>;
export const SeasonAdvanceResponseSchema = YearAdvanceResponseSchema;
export type SeasonAdvanceResponse = z.infer<typeof SeasonAdvanceResponseSchema>;
export const SandboxDialRequestSchema = z.union([
  z.strictObject({ seasons: z.int() }),
  z.strictObject({ years: z.int() }).transform(({ years }) => ({ seasons: years * SEASONS_PER_YEAR })),
]).pipe(z.strictObject({ seasons: z.int() }));
export type SandboxDialRequest = z.input<typeof SandboxDialRequestSchema>;
export const SandboxDialResponseSchema = z.strictObject({ clock: WorldClockSchema });
export type SandboxDialResponse = z.infer<typeof SandboxDialResponseSchema>;

export const SseEventIdSchema = z.string().min(1).regex(/^[^\r\n\0]+$/u);
export type SseEventId = z.infer<typeof SseEventIdSchema>;
const sseCursor = z.union([z.literal(''), SseEventIdSchema]);
export const LastEventIdHeadersSchema = z.strictObject({ 'last-event-id': sseCursor.optional() });
export type LastEventIdHeaders = z.infer<typeof LastEventIdHeadersSchema>;
export const SseResumeMetadataSchema = z.strictObject({
  lastEventId: sseCursor.optional(), replayedThroughId: SseEventIdSchema.optional(), retryMs: count.optional(),
});
export type SseResumeMetadata = z.infer<typeof SseResumeMetadataSchema>;

const durableEvent = <E extends string, D extends z.ZodType>(event: E, data: D) => z.strictObject({
  event: z.literal(event), id: SseEventIdSchema, data,
});
export const TurnStreamEventSchema = z.discriminatedUnion('event', [
  durableEvent('verdict', VerdictSummarySchema),
  durableEvent('token', z.strictObject({ delta: z.string() })),
  durableEvent('segment', z.strictObject({ index: count, text: z.string() })),
  durableEvent('done', z.strictObject({ nodeId: text, status: z.enum(['done', 'aborted']) })),
  durableEvent('error', ApiErrorSchema),
  // A heartbeat must not advance the client's replay cursor.
  z.strictObject({ event: z.literal('heartbeat'), data: z.strictObject({ at: TimestampSchema }) }),
]);
export type TurnStreamEvent = z.infer<typeof TurnStreamEventSchema>;
const globalEvent = <E extends string, D extends z.ZodType>(event: E, data: D) => z.strictObject({
  event: z.literal(event), id: SseEventIdSchema.optional(), data,
});
export const GlobalStreamEventSchema = z.discriminatedUnion('event', [
  globalEvent('summary_updated', z.strictObject({ saveId: text, headNodeId: text })),
  globalEvent('jade', z.strictObject({ saveId: text.optional(), id: text, sender: text, threadId: text, seasonIndex: count, content: text })),
  globalEvent('job_progress', z.strictObject({
    warnings: z.array(text).optional(),
    jobId: text, status: z.enum(['pending', 'running', 'awaiting_commit', 'committed', 'failed', 'abandoned']),
    completed: count, total: count,
  })),
  globalEvent('lore_revision', z.strictObject({ loreRevision: WorldRevisionSchema })),
  globalEvent('state_updated', z.strictObject({ saveId: text, headNodeId: text, scene: SceneStateSchema })),
]);
export type GlobalStreamEvent = z.infer<typeof GlobalStreamEventSchema>;

export const PublicDynamicLoreSchema = DynamicLoreDraftSchema.pick({ title: true, category: true, region: true,
  summary_compact: true, content_core: true, keys: true }).extend({ id: LoreIdSchema, keys: z.array(text) });
export const DynamicLorePatchSchema = PublicDynamicLoreSchema.omit({ id: true, category: true, region: true })
  .partial().refine(value => Object.keys(value).length > 0);
export const PublicOverlayFieldSchema = OverlayFieldSchema.exclude(['persona_shift']);
export const DynamicLoreListSchema = z.strictObject({
  player:PlayerBookSchema.optional(),
  entries: z.array(PublicDynamicLoreSchema), overlays: z.array(z.strictObject({ loreId: LoreIdSchema, title: text,
    field: PublicOverlayFieldSchema, value: z.string(), sinceSeasonIndex: count })),
});
export const LoreScribeRunSchema = z.strictObject({ nodeId: text.optional() });
export const LoreScribeReceiptSchema = z.strictObject({ taskId: text, nodeId: text });
export type DynamicLorePatch = z.infer<typeof DynamicLorePatchSchema>;
export type DynamicLoreList = z.infer<typeof DynamicLoreListSchema>;
export type PublicDynamicLore = z.infer<typeof PublicDynamicLoreSchema>;
export const ObsessionUpdateSchema = z.strictObject({
  obsession: text, polarity: ObsessionPolaritySchema.optional(),
});
export type ObsessionUpdate = z.infer<typeof ObsessionUpdateSchema>;

const id = z.strictObject({ id: text });
const turnId = z.strictObject({ turnId: text });
const nodeId = z.strictObject({ nodeId: text });
const profileId = z.strictObject({ id: ProfileIdSchema });

// Transport contracts only. A response on an SSE endpoint is one framed event, not a REST array.
export const API_CONTRACTS = {
  'GET /api/health': { response: HealthResponseSchema },
  'GET /api/diagnostics': { response: DiagnosticLogSchema },
  'DELETE /api/diagnostics': { response: OkResponseSchema },
  'GET /api/preset-packs': { response: PackAvailabilitySchema },
  'GET /api/preset-packs/:packId': { params:z.strictObject({packId:PackIdSchema}),response:PromptPackSchema },
  'GET /api/prompt-roles': {response:RoleTextSchema},
  'GET /api/saves/:id/lens': {params:id,query:LensQuerySchema,response:LensViewSchema},
  'POST /api/saves/:id/lens/preview': {params:id,body:LensPreviewSchema,response:LensViewSchema},
  'GET /api/settings/channels': { response: ChannelSettingsResponseSchema },
  'PUT /api/settings/channels': { body: ChannelSettingsRequestSchema, response: ChannelSettingsResponseSchema },
  'GET /api/settings/roles': { response: RoleSettingsResponseSchema },
  'PUT /api/settings/defaults': { body: BindingUpdateSchema, response: BindingUpdateSchema },
  'PUT /api/settings/families/:family': {
    params: z.strictObject({ family: AgentFamilySchema }), body: BindingUpdateSchema, response: BindingUpdateSchema,
  },
  'PUT /api/settings/roles/:role': {
    params: z.strictObject({ role: AgentRoleSchema }), body: BindingUpdateSchema, response: BindingUpdateSchema,
  },
  'GET /api/settings/role-routing': { response: RoleRoutingResponseSchema },
  'PUT /api/settings/role-routing': { body: RoleRoutingPatchRequestSchema, response: RoleRoutingResponseSchema },
  'PATCH /api/settings/role-routing': { body: RoleRoutingPatchRequestSchema, response: RoleRoutingResponseSchema },
  'PATCH /api/settings/role-routing/:target': {
    params: z.strictObject({ target: RoleRoutingTargetSchema }),
    body: RoleRoutingTargetPatchRequestSchema,
    response: RoleRoutingResponseSchema,
  },
  'POST /api/settings/role-routing/validate': {
    body: RoleRoutingPatchRequestSchema,
    response: RoleRoutingValidationResponseSchema,
  },
  'POST /api/settings/role-routing/reset': {
    body: RoleRoutingResetRequestSchema,
    response: RoleRoutingResponseSchema,
  },
  'PUT /api/settings/context': { body: ContextSettingsRequestSchema, response: ContextSettingsResponseSchema },
  'PUT /api/settings/concurrency': { body: ConcurrencySettingsRequestSchema, response: ConcurrencySettingsResponseSchema },
  'POST /api/channels/:id/probe': { params: id, response: ChannelProbeResponseSchema },
  'GET /api/profiles/:id/binding': { params: profileId, response: ProfileBindingSchema },
  'PUT /api/profiles/:id/binding': { params: profileId, body: ProfileBindingSchema, response: ProfileBindingSchema },
  'GET /api/opening/options': { response: OpeningOptionsResponseSchema },
  'POST /api/saves': { body: SaveCreateRequestSchema, response: SaveCreateResponseSchema },
  'POST /api/saves/:id/opening': { params: id, body: SaveOpeningRequestSchema, response: SaveOpeningResponseSchema },
  'GET /api/saves': { response: SaveListResponseSchema },
  'GET /api/saves/:id': { params: id, response: SaveDetailSchema },
  'GET /api/saves/:id/state': { params: id, query: StateQuerySchema, response: StateResponseSchema },
  'GET /api/saves/:id/tree': { params: id, query: TreeQuerySchema, response: TreeSliceSchema },
  'POST /api/saves/:id/turns': { params: id, body: TurnCreateRequestSchema, response: TurnCreateResponseSchema },
  'GET /api/turns/:turnId/stream': {
    params: turnId, headers: LastEventIdHeadersSchema, resume: SseResumeMetadataSchema,
    stream: 'sse', response: TurnStreamEventSchema,
  },
  'POST /api/turns/:turnId/abort': { params: turnId, response: OkResponseSchema },
  'POST /api/turns/:id/retry': { params: id, response: TurnCreateResponseSchema },
  'POST /api/saves/:id/memory-tasks/:taskId/retry': { params: id.extend({ taskId: text }), response: z.strictObject({ ok: z.literal(true) }) },
  'POST /api/nodes/:nodeId/swipe': { params: nodeId, body: SwipeRequestSchema, response: TurnStartResponseSchema },
  'POST /api/nodes/:nodeId/select': { params: nodeId, response: OkResponseSchema },
  'POST /api/nodes/:nodeId/continue': { params: nodeId, response: TurnStartResponseSchema },
  'POST /api/nodes/:nodeId/edit': { params: nodeId, body: NodeEditRequestSchema, response: NodeEditResponseSchema },
  'POST /api/nodes/:nodeId/hide': { params: nodeId, body: NodeHideRequestSchema, response: OkResponseSchema },
  'POST /api/saves/:id/branches/switch': { params: id, body: BranchSwitchRequestSchema, response: BranchSwitchResponseSchema },
  'POST /api/saves/:id/checkpoints': { params: id, body: CheckpointCreateRequestSchema, response: OkResponseSchema },
  'GET /api/nodes/:nodeId/receipt': { params: nodeId, response: PublicReceiptSchema },
  'GET /api/inspector/:turnId': { params: turnId, query: InspectorQuerySchema, response: InspectorResponseSchema },
  'POST /api/lore/search': { body: LoreSearchRequestSchema, response: LoreSearchResponseSchema },
  'GET /api/lore/:id': { params: z.strictObject({ id: LoreIdSchema }), response: LoreGetResponseSchema },
  'POST /api/saves/:id/season/advance': { params: id, response: SeasonAdvanceResponseSchema },
  'POST /api/saves/:id/year/advance': { params: id, response: YearAdvanceResponseSchema },
  'GET /api/crises/catalog': { query: CrisisCatalogQuerySchema, response: z.array(PublicCrisisTemplateSchema) },
  'GET /api/saves/:id/crises': { params: id, response: CrisisStateSchema },
  'POST /api/saves/:id/crises/draw': { params: id, body: CrisisDrawSchema, response: CrisisDrawResultSchema },
  'PATCH /api/saves/:id/crises/config': { params: id, body: CrisisConfigPatchSchema, response: CrisisConfigSchema },
  'PATCH /api/saves/:id/crises/:crisisId': { params: id.extend({ crisisId: text }), body: CrisisPatchSchema, response: SaveCrisisSchema },
  'GET /api/story-arcs/catalog': { query: StoryArcCatalogQuerySchema, response: z.array(PublicStoryArcCatalogItemSchema) },
  'GET /api/saves/:id/story-arcs': { params: id, response: SaveStoryArcStateSchema },
  'PATCH /api/saves/:id/story-arcs/:arcId': { params: id.extend({ arcId: text }), body: StoryArcPatchSchema, response: SaveStoryArcSchema },
  'GET /api/saves/:id/daily-summary-target': { params: id, query: DailySummaryQuerySchema.pick({ realDayKey: true, gameYear: true }), response: DailyTargetSchema },
  'GET /api/saves/:id/daily-summaries': { params: id, query: DailySummaryQuerySchema, response: z.array(DailySummarySchema) },
  'POST /api/saves/:id/daily-summaries': { params: id, body: DailySummaryGenerateSchema, response: DailySummarySchema },
  'POST /api/saves/:id/daily-summaries/generate': { params: id, body: DailySummaryGenerateSchema, response: DailySummarySchema },
  'PATCH /api/saves/:id/daily-summaries/:summaryId': { params: id.extend({ summaryId: text }), body: DailySummaryPatchSchema, response: DailySummarySchema },
  'DELETE /api/saves/:id/daily-summaries/:summaryId': { params: id.extend({ summaryId: text }), body: RevisionGuardSchema, response: z.strictObject({ ok: z.literal(true) }) },
  'GET /api/saves/:id/presets': { params: id, response: PresetViewSchema },
  'PATCH /api/saves/:id/presets': { params: id, body: PresetPatchSchema, response: PresetViewSchema },
  'PUT /api/saves/:id/npc-patches/:npcId': { params: id.extend({ npcId: text }), body: NpcPatchEditSchema, response: PresetViewSchema },
  'GET /api/saves/:id/cast-memory': { params: id, response: CastMemorySchema },
  'GET /api/saves/:id/codex': { params: id, query: CodexQuerySchema, response: CodexListSchema },
  'GET /api/saves/:id/codex/:loreId': { params: id.extend({ loreId: LoreIdSchema }), query: CodexDetailQuerySchema, response: CodexDetailSchema },
  'GET /api/saves/:id/dynamic-lore': { params: id, response: DynamicLoreListSchema },
  'POST /api/saves/:id/player-lore/compile': {params:id,body:PlayerBookGuardSchema,response:PlayerBookSchema},
  'PATCH /api/saves/:id/player-lore': {params:id,body:PlayerBookPatchSchema,response:PlayerBookSchema},
  'PATCH /api/saves/:id/dynamic-lore/:loreId': { params: id.extend({ loreId: LoreIdSchema }), body: DynamicLorePatchSchema, response: OkResponseSchema },
  'DELETE /api/saves/:id/dynamic-lore/:loreId': { params: id.extend({ loreId: LoreIdSchema }), response: OkResponseSchema },
  'POST /api/saves/:id/lore-scribe/run': { params: id, body: LoreScribeRunSchema, response: LoreScribeReceiptSchema },
  'PATCH /api/saves/:id/obsession': { params: id, body: ObsessionUpdateSchema, response: OkResponseSchema },
  'GET /api/saves/:id/memory-tasks': { params: id, response: MemoryQueueSchema },
  'GET /api/saves/:id/daily-summaries/:summaryId/versions': { params: id.extend({ summaryId: text }), response: z.array(DailyVersionSchema) },
  'POST /api/saves/:id/daily-summaries/:summaryId/restore': { params: id.extend({ summaryId: text }), body: DailyRestoreSchema, response: DailySummarySchema },
  'GET /api/saves/:id/context-management': { params: id, response: ContextManagementSchema },
  'PATCH /api/saves/:id/context-management': { params: id, body: ContextPreferencePatchSchema, response: ContextManagementSchema },
  'GET /api/saves/:id/year/status': { params: id, response: YearStatusSchema },
  'POST /api/saves/:id/sandbox/dial': { params: id, body: SandboxDialRequestSchema, response: SandboxDialResponseSchema },
  'GET /api/events': { stream: 'sse', response: GlobalStreamEventSchema },
} as const;
export type ApiEndpoint = keyof typeof API_CONTRACTS;
export type ApiResponse<E extends ApiEndpoint> = z.infer<(typeof API_CONTRACTS)[E]['response']>;
