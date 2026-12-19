import { z } from 'zod';
import {
  AgentFamilySchema, AgentRoleSchema, AgentScopeKindSchema, familyOf, LEGACY_ROLE_ALIAS,
  ROLE_SPECS, RoleLaneSchema, RoleSecretSchema,
} from './agents.ts';
import type { AgentFamily, AgentRole, LegacyProfileId } from './agents.ts';
import { NonemptyStringSchema as text } from './common.ts';
import type { ProfileId } from './common.ts';
import { narratorSoftExcerptTokens } from './front.ts';
import { ScopeIdSchema } from './scope.ts';

export const DEFAULT_MODEL_WINDOW_TOKENS = 1_000_000;
export const ASSUMED_MODEL_WINDOW_TOKENS = DEFAULT_MODEL_WINDOW_TOKENS;
export const DEFAULT_CHANNEL_CONCURRENCY = 12;
export const DEFAULT_CHANNEL_DISPATCH_GAP_MS = 25;
export const DEFAULT_BUDGET_CHARS = 1_000_000;
export const ParallelLimitSchema = z.int().min(1).max(1_024);
// Omitted policy fields remain omitted in stored and public channel settings.
export const ChannelRatePolicySchema = z.strictObject({
  maxConcurrent: ParallelLimitSchema.optional(),
  minConcurrent: z.int().min(1).max(64).optional(),
  initialConcurrent: z.int().min(1).max(256).optional(),
  rpmLimit: z.int().min(1).max(60_000).nullable().optional(),
  minDispatchGapMs: z.int().min(0).max(2_000).optional(),
});
export type ChannelRatePolicy = z.infer<typeof ChannelRatePolicySchema>;

const cleanIdentifier = text.refine((value) => !/[\0\r\n]/u.test(value), 'invalid control character');
const modelTarget = z.strictObject({ channel: cleanIdentifier, model: cleanIdentifier });
export const ProfileBindingSchema = modelTarget.extend({ fallback: z.array(modelTarget).default([]) });
export type ProfileBinding = z.infer<typeof ProfileBindingSchema>;
export type BindingTarget = z.infer<typeof modelTarget>;
const families = z.partialRecord(AgentFamilySchema, ProfileBindingSchema);
const roles = z.partialRecord(AgentRoleSchema, ProfileBindingSchema);
export const RoleBindingsSchema = z.strictObject({
  defaults: ProfileBindingSchema.nullable().default(null),
  families: families.default({}),
  roles: roles.default({}),
});
export type RoleBindings = z.infer<typeof RoleBindingsSchema>;
export const BindingSourceSchema = z.enum(['role', 'family', 'default']);
export type BindingSource = z.infer<typeof BindingSourceSchema>;

export function resolveRoleBinding(role: AgentRole, settings: RoleBindings): { binding: ProfileBinding; source: BindingSource } | undefined {
  const own = settings.roles[role];
  if (own) return { binding: own, source: 'role' };
  const family = settings.families[familyOf(role)];
  if (family) return { binding: family, source: 'family' };
  if (settings.defaults) return { binding: settings.defaults, source: 'default' };
  return undefined;
}

export function legacyBindingDestination(id: ProfileId): AgentRole | 'family:world' | null {
  return Object.hasOwn(LEGACY_ROLE_ALIAS, id) ? LEGACY_ROLE_ALIAS[id as LegacyProfileId] : id as AgentRole;
}

export function upgradeLegacyBindings(bindings: Partial<Record<ProfileId, ProfileBinding>>,
  onDiscard?: (id: 'workshop_writer' | 'workshop_critic') => void): RoleBindings {
  const result: RoleBindings = { defaults: bindings.narrator ?? null, roles: {}, families: {} };
  for (const [profile, binding] of Object.entries(bindings)) {
    const id = profile as ProfileId;
    if (!binding || id === 'narrator') continue;
    const destination = legacyBindingDestination(id);
    if (destination === null) {
      if (id === 'workshop_writer' || id === 'workshop_critic') onDiscard?.(id);
      continue;
    }
    result.defaults ??= binding;
    if (destination === 'family:world') result.families.world = binding;
    else if (id === destination || !bindings[destination]) result.roles[destination] = binding;
  }
  return result;
}

export const RoleContextSchema = z.strictObject({
  windowTokens: z.int().positive().optional(),
  focusTokens: z.int().nonnegative().optional(),
  narratorSoftExcerptTokens: z.int().nonnegative().optional(),
  maxOutputTokens: z.int().positive().optional(),
});
const contextPatch = z.strictObject({
  defaultModelWindowTokens: z.int().positive().optional(),
  roles: z.partialRecord(AgentRoleSchema, RoleContextSchema).optional(),
  lorePool: z.int().min(20).max(20_000).optional(),
  loreShards: z.union([z.literal('auto'), z.int().min(1).max(64)]).optional(),
  minRelevance: z.number().min(0).max(1).optional(),
  vectorTimeoutMs: z.int().min(100).max(10_000).optional(),
  vectorSeedMinCosine: z.number().min(0.35).max(1).optional(),
  graphMaxHops: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  graphDamping: z.number().min(0.1).max(0.9).optional(),
  graphDegreeAlpha: z.number().min(0).max(1).optional(),
  exposureHalfLifeTurns: z.number().min(0.5).max(20).optional(),
  vectorQueryInstruction: z.string().trim().min(1).max(600).optional(),
  rerankModel: text.optional(),
  rerankTopK: z.int().min(2).max(64).optional(),
  rerankTimeoutMs: z.int().min(100).max(10_000).optional(),
  rerankInstruction: z.string().trim().min(1).max(600).optional(),
  vectorBridgeFactor: z.number().min(0).max(1).optional(),
});
export const ContextConfigSchema = contextPatch.extend({
  defaultModelWindowTokens: contextPatch.shape.defaultModelWindowTokens.default(DEFAULT_MODEL_WINDOW_TOKENS),
  roles: contextPatch.shape.roles.default({}),
  lorePool: contextPatch.shape.lorePool.default(300),
  loreShards: contextPatch.shape.loreShards.default('auto'),
  minRelevance: contextPatch.shape.minRelevance.default(0.35),
});
export type ContextConfig = z.infer<typeof ContextConfigSchema>;
export interface RoleWindowSettings {
  defaultModelWindowTokens: number;
  windowTokens: number;
  focusTokens: number;
  maxOutputTokens?: number | undefined;
}
export function roleWindowSettings(context: ContextConfig | undefined, role: AgentRole): RoleWindowSettings {
  const override = context?.roles[role];
  const defaults = ROLE_SPECS[role].defaults;
  const defaultModelWindowTokens = context?.defaultModelWindowTokens ?? DEFAULT_MODEL_WINDOW_TOKENS;
  return {
    defaultModelWindowTokens,
    windowTokens: override?.windowTokens ?? defaultModelWindowTokens,
    focusTokens: override?.focusTokens ?? defaults.focusTokens,
    maxOutputTokens: override?.maxOutputTokens ?? defaults.maxOutputTokens,
  };
}
export const usableInputWindow = (windowTokens: number, maxOutputTokens?: number, modelWindowTokens?: number): number =>
  maxOutputTokens === undefined ? windowTokens : Math.max(0, Math.min(windowTokens, modelWindowTokens ?? windowTokens) - maxOutputTokens);

/** An old custom focus still works, but re-entering the generic default must never widen the excerpt. */
export function narratorExcerpt(context?: ContextConfig) {
  const role = context?.roles.narrator;
  if (role?.narratorSoftExcerptTokens !== undefined) return { tokens: role.narratorSoftExcerptTokens, source: 'role' as const };
  if (role?.focusTokens !== undefined && role.focusTokens !== ROLE_SPECS.narrator.defaults.focusTokens) {
    return { tokens: role.focusTokens, source: 'legacy_focus' as const };
  }
  return { tokens: narratorSoftExcerptTokens, source: 'default' as const };
}

export const RoleBudgetViewSchema = z.strictObject({
  windowTokens: z.int().positive(), focusTokens: z.int().nonnegative(), maxOutputTokens: z.int().positive().optional(),
  clampedTo: z.int().nonnegative().optional(),
  // Optional on older local servers. Current catalogs always provide the resolved limits.
  modelWindowTokens: z.int().positive().optional(), windowAssumed: z.boolean().optional(),
  effectiveWindow: z.int().nonnegative().optional(), effectiveFocus: z.int().nonnegative().optional(),
  focusSource: z.enum(['role', 'default']).optional(),
  narratorSoftExcerptTokens: z.int().nonnegative().optional(),
  excerptSource: z.enum(['role', 'legacy_focus', 'default']).optional(),
});

export const DEFAULT_SAFETY_TIMEOUT_MS = 45_000;
export const DEFAULT_CAST_TIMEOUT_MS = 30_000;
/** 0 in a saved V2 file means the current safe defaults. Opting out is explicit. */
export function frontTimeouts(config: { safetyTimeoutMs: number; castTimeoutMs: number; disableTimeout?: boolean | undefined }) {
  if (config.disableTimeout) return { safety: 0, cast: 0 };
  const safety = config.safetyTimeoutMs || DEFAULT_SAFETY_TIMEOUT_MS;
  return { safety, cast: Math.min(safety, config.castTimeoutMs || DEFAULT_CAST_TIMEOUT_MS) };
}

const frontPipelinePatch = z.strictObject({
  mode: z.enum(['adaptive', 'wait_all', 'soft_deadline']).optional(),
  disableTimeout: z.boolean().optional(),
  safetyTimeoutMs: z.union([z.literal(0), z.int().min(5_000).max(3_600_000)]).optional(),
  castTimeoutMs: z.union([z.literal(0), z.int().min(2_000).max(120_000)]).optional(),
  loreStragglerGraceMs: z.int().min(500).max(30_000).optional(),
  loreMinFloorMs: z.int().min(1_000).max(60_000).optional(),
  softDeadlineMs: z.int().min(0).max(30_000).optional(),
});
export const FrontPipelineConfigSchema = frontPipelinePatch.extend({
  mode: frontPipelinePatch.shape.mode.default('adaptive'),
  safetyTimeoutMs: frontPipelinePatch.shape.safetyTimeoutMs.default(0),
  castTimeoutMs: frontPipelinePatch.shape.castTimeoutMs.default(0),
  loreStragglerGraceMs: frontPipelinePatch.shape.loreStragglerGraceMs.default(2_500),
  loreMinFloorMs: frontPipelinePatch.shape.loreMinFloorMs.default(4_500),
  softDeadlineMs: frontPipelinePatch.shape.softDeadlineMs.default(1_800),
});
export const RoleTuningSchema = z.strictObject({
  enabled: z.boolean().optional(),
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  topK: z.int().min(1).max(500).optional(),
  thinking: z.enum(['off', 'low', 'medium', 'high']).optional(),
});
export type RoleTuning = z.infer<typeof RoleTuningSchema>;
export const CAN_DISABLE_ROLES = ['npc_life', 'macro.location', 'memory_compactor', 'lore_scribe'] as const satisfies readonly AgentRole[];
export function canDisableRole(role: AgentRole): boolean {
  return (CAN_DISABLE_ROLES as readonly string[]).includes(role);
}
export const RoleTuningsSchema = z.partialRecord(AgentRoleSchema, RoleTuningSchema).refine((settings) =>
  Object.entries(settings).every(([role, tuning]) => tuning?.enabled !== false || canDisableRole(role as AgentRole)));
export type RoleTunings = z.infer<typeof RoleTuningsSchema>;

export const ServiceRoleSchema = z.enum(['embedding', 'reranker']);
export type ServiceRole = z.infer<typeof ServiceRoleSchema>;
export const SERVICE_ROLE_NAME_ZH = {
  embedding: '向量嵌入',
  reranker: '精排重排',
} as const satisfies Record<ServiceRole, string>;

export const ServiceTargetSchema = modelTarget;
export type ServiceTarget = z.infer<typeof ServiceTargetSchema>;

export const EmbeddingRoleConfigSchema = z.strictObject({
  binding: ServiceTargetSchema.nullable().optional(),
  dimensions: z.int().min(1).max(8_192).optional(),
  sendDimensions: z.boolean().optional(),
  timeoutMs: z.int().min(100).max(10_000).optional(),
  queryInstruction: z.string().trim().min(1).max(600).optional(),
});
export type EmbeddingRoleConfig = z.infer<typeof EmbeddingRoleConfigSchema>;

export const RerankerRoleConfigSchema = z.strictObject({
  binding: ServiceTargetSchema.nullable().optional(),
  topK: z.int().min(2).max(64).optional(),
  timeoutMs: z.int().min(100).max(10_000).optional(),
  instruction: z.string().trim().min(1).max(600).optional(),
});
export type RerankerRoleConfig = z.infer<typeof RerankerRoleConfigSchema>;

export const ServiceRoleConfigsSchema = z.strictObject({
  embedding: EmbeddingRoleConfigSchema.optional(),
  reranker: RerankerRoleConfigSchema.optional(),
});
export type ServiceRoleConfigs = z.infer<typeof ServiceRoleConfigsSchema>;

export const ROLE_ROUTING_ALIASES = {
  main_writer: 'narrator',
  judge: 'tiandao_judge',
  steward: 'steward.scene',
  season_sim: 'family:world',
} as const satisfies Record<string, AgentRole | `family:${AgentFamily}`>;
export type RoleRoutingAlias = keyof typeof ROLE_ROUTING_ALIASES;
export const RoleRoutingAliasSchema = z.enum(['main_writer', 'judge', 'steward', 'season_sim']);

const familyTargets = ['family:front', 'family:memory', 'family:companion', 'family:world'] as const;
export const RoleRoutingTargetSchema = z.union([
  z.literal(['default', 'defaults']),
  AgentRoleSchema,
  ServiceRoleSchema,
  RoleRoutingAliasSchema,
  z.enum(familyTargets),
]);
export type RoleRoutingTarget = z.infer<typeof RoleRoutingTargetSchema>;

export type ResolvedRoleRoutingTarget =
  | { readonly kind: 'default' }
  | { readonly kind: 'family'; readonly family: AgentFamily }
  | { readonly kind: 'role'; readonly role: AgentRole }
  | { readonly kind: 'service'; readonly service: ServiceRole };

export function resolveRoleRoutingTarget(target: string): ResolvedRoleRoutingTarget | undefined {
  if (target === 'default' || target === 'defaults') return { kind: 'default' };
  if (ServiceRoleSchema.safeParse(target).success) return { kind: 'service', service: target as ServiceRole };
  const aliased = Object.hasOwn(ROLE_ROUTING_ALIASES, target)
    ? ROLE_ROUTING_ALIASES[target as RoleRoutingAlias]
    : target;
  if (aliased.startsWith('family:')) {
    const family = aliased.slice('family:'.length);
    if (AgentFamilySchema.safeParse(family).success) return { kind: 'family', family: family as AgentFamily };
    return undefined;
  }
  if (AgentRoleSchema.safeParse(aliased).success) return { kind: 'role', role: aliased as AgentRole };
  return undefined;
}

export function aliasesForRole(role: AgentRole): RoleRoutingAlias[] {
  return (Object.entries(ROLE_ROUTING_ALIASES) as Array<[RoleRoutingAlias, string]>)
    .filter(([, target]) => target === role)
    .map(([alias]) => alias);
}

export const RoleTuningPatchSchema = z.strictObject({
  enabled: z.boolean().nullable().optional(),
  temperature: z.number().min(0).max(2).nullable().optional(),
  topP: z.number().min(0).max(1).nullable().optional(),
  topK: z.int().min(1).max(500).nullable().optional(),
  thinking: z.enum(['off', 'low', 'medium', 'high']).nullable().optional(),
});
export type RoleTuningPatch = z.infer<typeof RoleTuningPatchSchema>;

export const RoleContextPatchSchema = z.strictObject({
  windowTokens: z.int().positive().nullable().optional(),
  focusTokens: z.int().nonnegative().nullable().optional(),
  narratorSoftExcerptTokens: z.int().nonnegative().nullable().optional(),
  maxOutputTokens: z.int().positive().nullable().optional(),
});
export type RoleContextPatch = z.infer<typeof RoleContextPatchSchema>;

export const RoleOverridePatchSchema = z.strictObject({
  binding: ProfileBindingSchema.nullable().optional(),
  tuning: RoleTuningPatchSchema.nullable().optional(),
  context: RoleContextPatchSchema.nullable().optional(),
});
export type RoleOverridePatch = z.infer<typeof RoleOverridePatchSchema>;

export const EmbeddingRolePatchSchema = z.strictObject({
  binding: ServiceTargetSchema.nullable().optional(),
  dimensions: z.int().min(1).max(8_192).nullable().optional(),
  sendDimensions: z.boolean().nullable().optional(),
  timeoutMs: z.int().min(100).max(10_000).nullable().optional(),
  queryInstruction: z.string().trim().min(1).max(600).nullable().optional(),
});
export type EmbeddingRolePatch = z.infer<typeof EmbeddingRolePatchSchema>;

export const RerankerRolePatchSchema = z.strictObject({
  binding: ServiceTargetSchema.nullable().optional(),
  topK: z.int().min(2).max(64).nullable().optional(),
  timeoutMs: z.int().min(100).max(10_000).nullable().optional(),
  instruction: z.string().trim().min(1).max(600).nullable().optional(),
});
export type RerankerRolePatch = z.infer<typeof RerankerRolePatchSchema>;

const RoleKeyOrAliasSchema = z.union([AgentRoleSchema, z.enum(['main_writer', 'judge', 'steward'])]);
const FamilyKeyOrAliasSchema = z.union([AgentFamilySchema, z.literal('season_sim')]);

export const RoleRoutingPatchRequestSchema = z.strictObject({
  defaults: ProfileBindingSchema.nullable().optional(),
  families: z.partialRecord(FamilyKeyOrAliasSchema, ProfileBindingSchema.nullable()).optional(),
  roles: z.partialRecord(RoleKeyOrAliasSchema, RoleOverridePatchSchema.nullable()).optional(),
  services: z.strictObject({
    embedding: EmbeddingRolePatchSchema.nullable().optional(),
    reranker: RerankerRolePatchSchema.nullable().optional(),
  }).optional(),
});
export type RoleRoutingPatchRequest = z.infer<typeof RoleRoutingPatchRequestSchema>;

export const RoleRoutingTargetPatchRequestSchema = z.union([
  RoleOverridePatchSchema,
  EmbeddingRolePatchSchema,
  RerankerRolePatchSchema,
  z.strictObject({ binding: ProfileBindingSchema.nullable() }),
  z.null(),
]);
export type RoleRoutingTargetPatchRequest = z.infer<typeof RoleRoutingTargetPatchRequestSchema>;

export const RoleRoutingResetRequestSchema = z.strictObject({
  targets: z.array(RoleRoutingTargetSchema).optional(),
});
export type RoleRoutingResetRequest = z.infer<typeof RoleRoutingResetRequestSchema>;

export const ServiceBindingSourceSchema = z.enum(['service', 'context', 'default', 'auto']);
export type ServiceBindingSource = z.infer<typeof ServiceBindingSourceSchema>;

const concurrencyPatch = z.strictObject({
  perChannelDefault: ParallelLimitSchema.optional(),
  seasonMaxParallel: ParallelLimitSchema.optional(),
  backgroundMaxParallel: ParallelLimitSchema.optional(),
});
export const ConcurrencyConfigSchema = concurrencyPatch.extend({
  perChannelDefault: concurrencyPatch.shape.perChannelDefault.default(DEFAULT_CHANNEL_CONCURRENCY),
  seasonMaxParallel: concurrencyPatch.shape.seasonMaxParallel.default(64),
  backgroundMaxParallel: concurrencyPatch.shape.backgroundMaxParallel.default(16),
});
export type ConcurrencyConfig = z.infer<typeof ConcurrencyConfigSchema>;
const scribePatch = z.strictObject({
  enabled: z.boolean().optional(), maxParallel: z.int().positive().optional(),
  autoFillTables: z.boolean().optional(), autoFillLore: z.boolean().optional(),
});
export const ScribeConfigSchema = z.strictObject({
  enabled: z.boolean().default(true), maxParallel: z.int().positive().default(2),
  autoFillTables: z.boolean().default(true), autoFillLore: z.boolean().default(true),
});
export type ScribeConfig = z.infer<typeof ScribeConfigSchema>;
const tier = z.enum(['S', 'A', 'B', 'C']);
const npcLifePatch = z.strictObject({
  enabled: z.boolean().optional(),
  perActorIntervalMin: z.int().min(1).max(1_440).optional(),
  globalPerHour: z.int().min(1).max(100_000).nullable().optional(),
  actorTierFloor: tier.optional(),
});
export const NpcLifeConfigSchema = npcLifePatch.extend({
  enabled: npcLifePatch.shape.enabled.default(true),
  perActorIntervalMin: npcLifePatch.shape.perActorIntervalMin.default(30),
  globalPerHour: npcLifePatch.shape.globalPerHour.default(null),
  actorTierFloor: npcLifePatch.shape.actorTierFloor.default('A'),
});
const ambientPatch = z.strictObject({
  enabled: z.boolean().optional(),
  locationIntervalMin: z.int().min(1).max(1_440).optional(),
  scope: z.enum(['current_region', 'all_active']).optional(),
});
export const AmbientConfigSchema = ambientPatch.extend({
  enabled: ambientPatch.shape.enabled.default(true),
  locationIntervalMin: ambientPatch.shape.locationIntervalMin.default(30),
  scope: ambientPatch.shape.scope.default('current_region'),
});
export const WorldConfigSchema = z.strictObject({
  actorTierFloor: tier.default('B'),
  regionScopes: z.array(ScopeIdSchema).optional(),
});

export const BindingUpdateSchema = ProfileBindingSchema.nullable();
export const ContextSettingsRequestSchema = z.strictObject({
  context: contextPatch.extend({ roles: z.partialRecord(AgentRoleSchema, RoleContextPatchSchema).optional() }).optional(),
  frontPipeline: frontPipelinePatch.optional(),
});
export const ContextSettingsResponseSchema = z.strictObject({ context: ContextConfigSchema, frontPipeline: FrontPipelineConfigSchema });
export const ConcurrencySettingsRequestSchema = z.strictObject({
  scribe: scribePatch.optional(), concurrency: concurrencyPatch.optional(), npcLife: npcLifePatch.optional(), ambient: ambientPatch.optional(),
  world: z.strictObject({ actorTierFloor: tier.optional(), regionScopes: WorldConfigSchema.shape.regionScopes }).optional(),
});
export const ConcurrencySettingsResponseSchema = z.strictObject({
  scribe: ScribeConfigSchema, concurrency: ConcurrencyConfigSchema, npcLife: NpcLifeConfigSchema, ambient: AmbientConfigSchema, world: WorldConfigSchema,
});
export const RoleSettingsResponseSchema = z.strictObject({
  defaults: BindingUpdateSchema,
  groups: z.array(z.strictObject({
    family: AgentFamilySchema, nameZh: text, binding: BindingUpdateSchema,
    roles: z.array(z.strictObject({
      role: AgentRoleSchema, nameZh: text, advanced: z.literal(true), scopeKind: AgentScopeKindSchema,
      lane: RoleLaneSchema, secret: RoleSecretSchema,
      effective: modelTarget.extend({ source: BindingSourceSchema }).nullable(),
      context: RoleBudgetViewSchema,
      tuning: RoleTuningSchema,
    })),
  })),
});
export type RoleSettingsResponse = z.infer<typeof RoleSettingsResponseSchema>;
export type ContextSettingsRequest = z.infer<typeof ContextSettingsRequestSchema>;
export type ConcurrencySettingsRequest = z.infer<typeof ConcurrencySettingsRequestSchema>;
