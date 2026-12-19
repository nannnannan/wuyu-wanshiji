import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AGENT_ROLES, ScribeConfigSchema, AmbientConfigSchema, BudgetCharsSchema, ChannelSettingsRequestSchema, ConcurrencyConfigSchema, ContextConfigSchema,
  DEFAULT_BUDGET_CHARS, FrontPipelineConfigSchema, legacyBindingDestination, LEGACY_ROLE_ALIAS,
  NpcLifeConfigSchema, ProfileBindingSchema, ProfileIdSchema, PublicConfigSchema, resolveRoleRoutingTarget,
  RoleBindingsSchema, RoleOverridePatchSchema, RoleTuningsSchema, ServiceRoleConfigsSchema, upgradeLegacyBindings,
  WorldConfigSchema, roleWindowSettings, supportsEmbedding, usableInputWindow,
} from '@wuyu/shared';
import type {
  AgentFamily, AgentRole, ChannelSettingsRequest, ConcurrencySettingsRequest, ContextSettingsRequest,
  EmbeddingRoleConfig, EmbeddingRolePatch, ProfileBinding, ProfileId, PublicConfig, RerankerRoleConfig,
  RerankerRolePatch, RoleContextPatch, RoleOverridePatch, RoleRoutingPatchRequest, RoleRoutingTargetPatchRequest,
  RoleTuning, RoleTuningPatch,
} from '@wuyu/shared';
import { z } from 'zod';
import { resolveDataDirectory } from './paths/index.ts';

export { ContextConfigSchema, FrontPipelineConfigSchema, RoleContextSchema } from '@wuyu/shared';

const channelsSchema = ChannelSettingsRequestSchema.default([]);
const localConfigV1 = z.strictObject({
  configVersion: z.literal(1).optional(),
  channels: channelsSchema,
  bindings: z.partialRecord(ProfileIdSchema, ProfileBindingSchema).default({}),
  budgetChars: BudgetCharsSchema.default(DEFAULT_BUDGET_CHARS),
});
const validModelName = (value: string): boolean =>
  value.trim() === value && value.length > 0 && value.length <= 200 && !/[\u0000-\u001F\u007F]/u.test(value);

export const LocalConfigV2 = z.strictObject({
  configVersion: z.literal(2),
  channels: channelsSchema,
  ...RoleBindingsSchema.shape,
  services: ServiceRoleConfigsSchema.default({}),
  roleTuning: RoleTuningsSchema.default({}),
  context: ContextConfigSchema.prefault({}),
  frontPipeline: FrontPipelineConfigSchema.prefault({}),
  concurrency: ConcurrencyConfigSchema.prefault({}),
  scribe: ScribeConfigSchema.prefault({}),
  npcLife: NpcLifeConfigSchema.prefault({}),
  ambient: AmbientConfigSchema.prefault({}),
  world: WorldConfigSchema.prefault({}),
  budgetChars: BudgetCharsSchema.default(DEFAULT_BUDGET_CHARS),
}).superRefine(({ channels, defaults, families, roles, services }, ctx) => {
  const byId = new Map(channels.map((channel) => [channel.id, channel]));
  if (byId.size !== channels.length) ctx.addIssue({ code: 'custom', message: 'duplicate channel' });
  for (const binding of [defaults, ...Object.values(families), ...Object.values(roles)]) {
    if (!binding) continue;
    for (const target of [binding, ...binding.fallback]) {
      if (!byId.has(target.channel)) {
        ctx.addIssue({ code: 'custom', message: 'binding references an unknown channel' });
      }
      if (!validModelName(target.model)) {
        ctx.addIssue({ code: 'custom', message: 'binding references an invalid model identifier' });
      }
    }
  }
  const embedTarget = services.embedding?.binding;
  if (embedTarget) {
    const channel = byId.get(embedTarget.channel);
    if (!channel) ctx.addIssue({ code: 'custom', message: 'embedding binding references an unknown channel' });
    else if (!supportsEmbedding(channel.kind)) {
      ctx.addIssue({ code: 'custom', message: 'embedding binding requires an embedding-capable channel' });
    }
    if (!validModelName(embedTarget.model)) {
      ctx.addIssue({ code: 'custom', message: 'embedding binding references an invalid model identifier' });
    }
  }
  const rerankTarget = services.reranker?.binding;
  if (rerankTarget) {
    const channel = byId.get(rerankTarget.channel);
    if (!channel) ctx.addIssue({ code: 'custom', message: 'reranker binding references an unknown channel' });
    else if (channel.kind !== 'openai_compat') {
      ctx.addIssue({ code: 'custom', message: 'reranker binding requires an openai_compat channel' });
    }
    if (!validModelName(rerankTarget.model)) {
      ctx.addIssue({ code: 'custom', message: 'reranker binding references an invalid model identifier' });
    }
  }
});
export type LocalConfigV2 = z.infer<typeof LocalConfigV2>;
export type RouterSettings = Pick<
  LocalConfigV2,
  'channels' | 'defaults' | 'families' | 'roles' | 'services' | 'context' | 'frontPipeline' | 'roleTuning' | 'concurrency' | 'scribe'
>;

export class InvalidLocalConfig extends Error {}

/** Keep old files readable and let their owner correct one invalid role at a time. */
function validateWindows(next: LocalConfigV2, previous: () => LocalConfigV2) {
  function limits(config: LocalConfigV2, role: AgentRole) {
    const { windowTokens, maxOutputTokens } = roleWindowSettings(config.context, role);
    return { windowTokens, maxOutputTokens };
  }
  let old: LocalConfigV2 | undefined;
  for (const role of AGENT_ROLES) {
    if (role !== 'narrator' && next.context.roles[role]?.narratorSoftExcerptTokens !== undefined)
      throw new InvalidLocalConfig('Only narrator uses excerpt tokens');
    const current = limits(next, role);
    if (usableInputWindow(current.windowTokens, current.maxOutputTokens) > 0) continue;
    old ??= previous();
    if (JSON.stringify(current) !== JSON.stringify(limits(old, role))) throw new InvalidLocalConfig('No usable input window: ' + role);
  }
}

function validate(input: unknown): LocalConfigV2 {
  const result = LocalConfigV2.safeParse(input);
  if (!result.success) throw new InvalidLocalConfig('Invalid local config');
  return result.data;
}

function deprecated(id: 'workshop_writer' | 'workshop_critic'): void {
  console.warn('[config] 已忽略弃用的模型绑定 ' + id);
}

function parseConfig(input: unknown): { config: LocalConfigV2; upgraded: boolean } {
  if (input && typeof input === 'object' && 'configVersion' in input && input.configVersion === 2) {
    return { config: validate(input), upgraded: false };
  }
  const legacy = localConfigV1.safeParse(input);
  if (!legacy.success) throw new InvalidLocalConfig('Invalid local config');
  const { channels, bindings, budgetChars } = legacy.data;
  const discarded: Array<'workshop_writer' | 'workshop_critic'> = [];
  // V1 wrote 15,000 even when the player had never set a budget. Preserve only custom V1 overrides.
  const focus = budgetChars === 15_000 || budgetChars === DEFAULT_BUDGET_CHARS ? {} : { narrator: { focusTokens: budgetChars } };
  const config = validate({ configVersion: 2, channels, ...upgradeLegacyBindings(bindings, (id) => discarded.push(id)),
    budgetChars, context: { roles: focus } });
  for (const id of discarded) deprecated(id);
  return { config, upgraded: true };
}

function project(config: LocalConfigV2): PublicConfig {
  // Retain the old profile view without making it a second persisted source of model bindings.
  const bindings: PublicConfig['bindings'] = { ...config.roles };
  const narrator = config.roles.narrator ?? config.defaults;
  if (narrator) bindings.narrator = narrator;
  for (const [old, destination] of Object.entries(LEGACY_ROLE_ALIAS)) {
    if (!destination) continue;
    const binding = destination === 'family:world' ? config.families.world : config.roles[destination];
    if (binding) bindings[old as ProfileId] = binding;
  }
  const result = PublicConfigSchema.safeParse({
    channels: config.channels.map(({ apiKey: _apiKey, apiKeyRef: _apiKeyRef, ...channel }) => channel),
    bindings,
    budgetChars: config.budgetChars,
  });
  if (!result.success) throw new Error('Invalid public config projection');
  return result.data;
}

/** Server-side only. This includes credentials. Use a public projection at HTTP boundaries. */
export function readLocalConfig(dataDirectory = resolveDataDirectory(), { migrate = true } = {}): LocalConfigV2 {
  let raw: string;
  try {
    raw = readFileSync(join(dataDirectory, 'config.json'), 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return validate({ configVersion: 2 });
    throw new Error('Could not read local config');
  }
  let input: unknown;
  try {
    input = JSON.parse(raw.replace(/^\uFEFF/u, '')) as unknown;
  } catch {
    throw new Error('Invalid local config JSON');
  }
  const { config, upgraded } = parseConfig(input);
  if (upgraded && migrate) persistConfig(config, dataDirectory);
  return config;
}

export function readPublicConfig(dataDirectory = resolveDataDirectory()): PublicConfig {
  return project(readLocalConfig(dataDirectory));
}

/** Server-side bootstrap only. Use readPublicConfig for anything returned to clients. */
export function readRouterSettings(dataDirectory = resolveDataDirectory(), options?: { migrate?: boolean }): RouterSettings {
  return routerSettings(readLocalConfig(dataDirectory, options));
}

export function writeLocalConfig(input: unknown, dataDirectory = resolveDataDirectory()): PublicConfig {
  return updateConfig(parseConfig(input).config, dataDirectory).publicConfig;
}

interface ConfigUpdate {
  config: LocalConfigV2;
  publicConfig: PublicConfig;
  routerSettings: RouterSettings;
}

/** Write the public channel list without treating an omitted credential as a rotation. */
export function writeChannelSettings(channels: ChannelSettingsRequest, dataDirectory = resolveDataDirectory()): ConfigUpdate {
  const previous = readLocalConfig(dataDirectory);
  const stored = new Map(previous.channels.map((channel) => [channel.id, channel]));
  return updateConfig({ ...previous, channels: channels.map((channel) => {
    if (channel.apiKey !== undefined || channel.apiKeyRef !== undefined) return channel;
    const existing = stored.get(channel.id);
    if (existing?.apiKey !== undefined) return { ...channel, apiKey: existing.apiKey };
    if (existing?.apiKeyRef !== undefined) return { ...channel, apiKeyRef: existing.apiKeyRef };
    return channel;
  }) }, dataDirectory);
}

export function writeProfileBinding(id: ProfileId, binding: ProfileBinding, dataDirectory = resolveDataDirectory()): ConfigUpdate {
  const destination = legacyBindingDestination(id);
  if (destination === 'family:world') return writeBinding('family', 'world', binding, dataDirectory);
  if (destination !== null) return writeBinding('role', destination, binding, dataDirectory);
  // Old clients can still submit the retired profiles, but they never create a routable binding.
  const config = readLocalConfig(dataDirectory);
  if ([binding, ...binding.fallback].some(({ channel }) => !config.channels.some(({ id }) => id === channel))) {
    throw new InvalidLocalConfig('Invalid local config');
  }
  if (id === 'workshop_writer' || id === 'workshop_critic') deprecated(id);
  return { config, publicConfig: project(config), routerSettings: routerSettings(config) };
}

export function writeBinding(kind: 'default', id: null, binding: ProfileBinding | null, dataDirectory: string): ConfigUpdate;
export function writeBinding(kind: 'family', id: AgentFamily, binding: ProfileBinding | null, dataDirectory: string): ConfigUpdate;
export function writeBinding(kind: 'role', id: AgentRole, binding: ProfileBinding | null, dataDirectory: string): ConfigUpdate;
export function writeBinding(kind: 'default' | 'family' | 'role', id: AgentFamily | AgentRole | null,
  binding: ProfileBinding | null, dataDirectory: string): ConfigUpdate {
  const config = readLocalConfig(dataDirectory);
  if (kind === 'default') config.defaults = binding;
  else if (kind === 'family') {
    if (binding) config.families[id as AgentFamily] = binding;
    else delete config.families[id as AgentFamily];
  } else {
    if (binding) config.roles[id as AgentRole] = binding;
    else delete config.roles[id as AgentRole];
  }
  return updateConfig(config, dataDirectory);
}

export function writeContextSettings(input: ContextSettingsRequest, dataDirectory: string): ConfigUpdate {
  const config = readLocalConfig(dataDirectory);
  const { context, frontPipeline } = input;
  const roles = { ...config.context.roles };
  for (const [role, setting] of Object.entries(context?.roles ?? {})) {
    const id = role as AgentRole;
    const merged = mergeNullableFields(roles[id], setting);
    if (merged) roles[id] = merged;
    else delete roles[id];
  }
  return updateConfig({ ...config, context: { ...config.context, ...context, roles },
    frontPipeline: { ...config.frontPipeline, ...frontPipeline } }, dataDirectory);
}

export function writeConcurrencySettings(input: ConcurrencySettingsRequest, dataDirectory: string): ConfigUpdate {
  const config = readLocalConfig(dataDirectory);
  return updateConfig({ ...config, scribe: { ...config.scribe, ...input.scribe }, concurrency: { ...config.concurrency, ...input.concurrency },
    npcLife: { ...config.npcLife, ...input.npcLife }, ambient: { ...config.ambient, ...input.ambient },
    world: { ...config.world, ...input.world } }, dataDirectory);
}

function mergeNullableFields<T extends Record<string, unknown>>(
  base: T | undefined,
  patch: Record<string, unknown> | null | undefined,
): T | undefined {
  if (patch === null) return undefined;
  if (patch === undefined) return base ? { ...base } : undefined;
  const next: Record<string, unknown> = base ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return Object.keys(next).length ? (next as T) : undefined;
}

function mergeServicePatch<T extends EmbeddingRoleConfig | RerankerRoleConfig>(
  base: T | undefined,
  patch: EmbeddingRolePatch | RerankerRolePatch | null | undefined,
): T | undefined {
  if (patch === null) return undefined;
  if (patch === undefined) return base ? structuredClone(base) : undefined;
  const next: Record<string, unknown> = base ? { ...structuredClone(base) } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return Object.keys(next).length ? (next as T) : undefined;
}

export function applyRoleRoutingPatch(
  previous: LocalConfigV2,
  input: RoleRoutingPatchRequest,
  mode: 'patch' | 'put' = 'patch',
): LocalConfigV2 {
  const next: LocalConfigV2 = mode === 'put'
    ? {
        ...structuredClone(previous),
        defaults: input.defaults !== undefined ? structuredClone(input.defaults) : previous.defaults,
        families: {},
        roles: {},
        roleTuning: {},
        services: {},
        context: { ...structuredClone(previous.context), roles: {} },
      }
    : structuredClone(previous);

  if (input.defaults !== undefined) next.defaults = structuredClone(input.defaults);

  for (const [rawFamily, binding] of Object.entries(input.families ?? {})) {
    const resolved = resolveRoleRoutingTarget(rawFamily === 'season_sim' ? 'season_sim' : `family:${rawFamily}`);
    if (!resolved || resolved.kind !== 'family') throw new InvalidLocalConfig('Unknown role family');
    if (binding === null || binding === undefined) delete next.families[resolved.family];
    else next.families[resolved.family] = structuredClone(binding);
  }

  for (const [rawRole, patch] of Object.entries(input.roles ?? {})) {
    const resolved = resolveRoleRoutingTarget(rawRole);
    if (!resolved || resolved.kind !== 'role') throw new InvalidLocalConfig('Unknown agent role');
    const role = resolved.role;
    if (patch === null) {
      delete next.roles[role];
      delete next.roleTuning[role];
      delete next.context.roles[role];
      continue;
    }
    if (!patch) continue;
    if (patch.binding !== undefined) {
      if (patch.binding === null) delete next.roles[role];
      else next.roles[role] = structuredClone(patch.binding);
    }
    if (patch.tuning !== undefined) {
      const merged = mergeNullableFields<RoleTuning>(next.roleTuning[role], patch.tuning as RoleTuningPatch | null);
      if (merged) next.roleTuning[role] = merged;
      else delete next.roleTuning[role];
    }
    if (patch.context !== undefined) {
      const merged = mergeNullableFields(next.context.roles[role], patch.context as RoleContextPatch | null);
      if (merged) next.context.roles[role] = merged;
      else delete next.context.roles[role];
    }
  }

  if (input.services) {
    if (input.services.embedding !== undefined) {
      const merged = mergeServicePatch<EmbeddingRoleConfig>(next.services.embedding, input.services.embedding);
      if (merged) next.services.embedding = merged;
      else delete next.services.embedding;
    }
    if (input.services.reranker !== undefined) {
      const merged = mergeServicePatch<RerankerRoleConfig>(next.services.reranker, input.services.reranker);
      if (merged) next.services.reranker = merged;
      else delete next.services.reranker;
    }
  }

  const config = validate(next);
  validateWindows(config, () => previous);
  return config;
}

function patchFromSingleTarget(target: string, body: RoleRoutingTargetPatchRequest): RoleRoutingPatchRequest {
  const resolved = resolveRoleRoutingTarget(target);
  if (!resolved) throw new InvalidLocalConfig('Unknown role routing target');
  switch (resolved.kind) {
    case 'default': {
      if (body === null) return { defaults: null };
      const keys = Object.keys(body);
      if (!keys.every((k) => k === 'binding') || !('binding' in body)) {
        throw new InvalidLocalConfig('Default target accepts only binding or null');
      }
      const parsed = ProfileBindingSchema.nullable().safeParse(body.binding);
      if (!parsed.success) throw new InvalidLocalConfig('Invalid default binding');
      return { defaults: parsed.data };
    }
    case 'family': {
      if (body === null) return { families: { [resolved.family]: null } };
      const keys = Object.keys(body);
      if (!keys.every((k) => k === 'binding') || !('binding' in body)) {
        throw new InvalidLocalConfig('Family target accepts only binding or null');
      }
      const parsed = ProfileBindingSchema.nullable().safeParse(body.binding);
      if (!parsed.success) throw new InvalidLocalConfig('Invalid family binding');
      return { families: { [resolved.family]: parsed.data } };
    }
    case 'role': {
      if (body === null) return { roles: { [resolved.role]: null } };
      const parsed = RoleOverridePatchSchema.safeParse(body);
      if (!parsed.success) throw new InvalidLocalConfig('Invalid role override patch');
      return { roles: { [resolved.role]: parsed.data as RoleOverridePatch } };
    }
    case 'service': {
      if (resolved.service === 'embedding') {
        if (body !== null && Object.keys(body).some((k) => !['binding', 'dimensions', 'sendDimensions', 'timeoutMs', 'queryInstruction'].includes(k))) {
          throw new InvalidLocalConfig('Invalid embedding service patch');
        }
        return { services: { embedding: body as EmbeddingRolePatch | null } };
      }
      if (body !== null && Object.keys(body).some((k) => !['binding', 'topK', 'timeoutMs', 'instruction'].includes(k))) {
        throw new InvalidLocalConfig('Invalid reranker service patch');
      }
      return { services: { reranker: body as RerankerRolePatch | null } };
    }
  }
}

export function validateRoleRoutingPatch(
  input: RoleRoutingPatchRequest,
  dataDirectory = resolveDataDirectory(),
  mode: 'patch' | 'put' = 'patch',
): LocalConfigV2 {
  return applyRoleRoutingPatch(readLocalConfig(dataDirectory), input, mode);
}

export function writeRoleRouting(
  input: RoleRoutingPatchRequest,
  dataDirectory = resolveDataDirectory(),
  mode: 'patch' | 'put' = 'patch',
): ConfigUpdate {
  const next = applyRoleRoutingPatch(readLocalConfig(dataDirectory), input, mode);
  return updateConfig(next, dataDirectory);
}

export function writeRoleRoutingTarget(
  target: string,
  body: RoleRoutingTargetPatchRequest,
  dataDirectory = resolveDataDirectory(),
): ConfigUpdate {
  const patch = patchFromSingleTarget(target, body);
  return writeRoleRouting(patch, dataDirectory, 'patch');
}

export function resetRoleRouting(
  targets: readonly string[] | undefined,
  dataDirectory = resolveDataDirectory(),
): ConfigUpdate {
  const previous = readLocalConfig(dataDirectory);
  if (!targets || targets.length === 0) {
    return updateConfig({
      ...previous,
      families: {},
      roles: {},
      roleTuning: {},
      services: {},
      context: { ...previous.context, roles: {} },
    }, dataDirectory);
  }
  let current = previous;
  for (const target of targets) {
    current = applyRoleRoutingPatch(current, patchFromSingleTarget(target, null), 'patch');
  }
  return updateConfig(current, dataDirectory);
}

function routerSettings({ channels, defaults, families, roles, services, context, frontPipeline, roleTuning, concurrency, scribe }: LocalConfigV2): RouterSettings {
  return { channels, defaults, families, roles, services, context, frontPipeline, roleTuning, concurrency, scribe };
}

function updateConfig(input: unknown, dataDirectory: string): ConfigUpdate {
  const config = validate(input);
  validateWindows(config, () => readLocalConfig(dataDirectory, { migrate: false }));
  const publicConfig = project(config);
  persistConfig(config, dataDirectory);
  return { config, publicConfig, routerSettings: routerSettings(config) };
}

function persistConfig(config: LocalConfigV2, dataDirectory: string): void {
  const target = join(dataDirectory, 'config.json');
  const staging = join(dataDirectory, '.config-' + randomUUID() + '.tmp');
  let staged = false;
  try {
    mkdirSync(dataDirectory, { recursive: true });
    const fd = openSync(staging, 'wx', 0o600);
    staged = true;
    try {
      writeFileSync(fd, JSON.stringify(config, null, 2) + '\n', 'utf8');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(staging, target);
  } catch {
    if (staged) {
      try { unlinkSync(staging); } catch { /* Do not echo paths or file contents. */ }
    }
    throw new Error('Could not write local config');
  }
}
