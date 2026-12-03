import { z } from 'zod';
import {
  AgentFamilySchema, AgentRoleSchema, AgentScopeKindSchema, familyOf, LEGACY_ROLE_ALIAS,
  ROLE_SPECS, RoleLaneSchema, RoleSecretSchema,
} from './agents.ts';
import type { AgentFamily, AgentRole, LegacyProfileId } from './agents.ts';
import { NonemptyStringSchema as text } from './common.ts';
import type { ProfileId } from './common.ts';
import { ScopeIdSchema } from './scope.ts';

const tokens = (min: number, max: number) => z.int().min(min).max(max);
export const DEFAULT_MODEL_WINDOW_TOKENS = 1_000_000;
export const DEFAULT_CHANNEL_CONCURRENCY = 12;
export const DEFAULT_CHANNEL_DISPATCH_GAP_MS = 25;
export const DEFAULT_BUDGET_CHARS = 15_000;
export const MAX_ROLE_WINDOW_TOKENS = 2_000_000;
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

const modelTarget = z.strictObject({ channel: text, model: text });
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
const BindingSourceSchema = z.enum(['role', 'family', 'default']);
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
  windowTokens: tokens(8_000, MAX_ROLE_WINDOW_TOKENS).optional(),
  focusTokens: tokens(0, MAX_ROLE_WINDOW_TOKENS).optional(),
  maxOutputTokens: tokens(64, 128_000).optional(),
});
const contextPatch = z.strictObject({
  defaultModelWindowTokens: tokens(32_000, MAX_ROLE_WINDOW_TOKENS).optional(),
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
  maxOutputTokens: number;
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
export const usableInputWindow = (windowTokens: number, maxOutputTokens: number): number =>
  Math.max(0, windowTokens - maxOutputTokens - Math.ceil(windowTokens / 50));

const frontPipelinePatch = z.strictObject({
  mode: z.enum(['adaptive', 'wait_all', 'soft_deadline']).optional(),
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
  thinking: z.enum(['off', 'low', 'medium', 'high']).optional(),
});
export const RoleTuningsSchema = z.partialRecord(AgentRoleSchema, RoleTuningSchema).refine((settings) =>
  Object.entries(settings).every(([role, tuning]) => tuning?.enabled !== false
    || role === 'npc_life' || role === 'macro.location' || role === 'memory_compactor'));
export type RoleTunings = z.infer<typeof RoleTuningsSchema>;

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
export const ContextSettingsRequestSchema = z.strictObject({ context: contextPatch.optional(), frontPipeline: frontPipelinePatch.optional() });
export const ContextSettingsResponseSchema = z.strictObject({ context: ContextConfigSchema, frontPipeline: FrontPipelineConfigSchema });
export const ConcurrencySettingsRequestSchema = z.strictObject({
  concurrency: concurrencyPatch.optional(), npcLife: npcLifePatch.optional(), ambient: ambientPatch.optional(),
  world: z.strictObject({ actorTierFloor: tier.optional(), regionScopes: WorldConfigSchema.shape.regionScopes }).optional(),
});
export const ConcurrencySettingsResponseSchema = z.strictObject({
  concurrency: ConcurrencyConfigSchema, npcLife: NpcLifeConfigSchema, ambient: AmbientConfigSchema, world: WorldConfigSchema,
});
export const RoleSettingsResponseSchema = z.strictObject({
  defaults: BindingUpdateSchema,
  groups: z.array(z.strictObject({
    family: AgentFamilySchema, nameZh: text, binding: BindingUpdateSchema,
    roles: z.array(z.strictObject({
      role: AgentRoleSchema, nameZh: text, advanced: z.literal(true), scopeKind: AgentScopeKindSchema,
      lane: RoleLaneSchema, secret: RoleSecretSchema,
      effective: modelTarget.extend({ source: BindingSourceSchema }).nullable(),
      context: z.strictObject({
        windowTokens: z.int().positive(), focusTokens: z.int().nonnegative(), maxOutputTokens: z.int().positive(),
        clampedTo: z.int().nonnegative().optional(),
      }),
      tuning: RoleTuningSchema,
    })),
  })),
});
export type RoleSettingsResponse = z.infer<typeof RoleSettingsResponseSchema>;
export type ContextSettingsRequest = z.infer<typeof ContextSettingsRequestSchema>;
export type ConcurrencySettingsRequest = z.infer<typeof ConcurrencySettingsRequestSchema>;
