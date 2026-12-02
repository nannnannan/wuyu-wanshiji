import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AmbientConfigSchema, BudgetCharsSchema, ChannelSettingsRequestSchema, ConcurrencyConfigSchema, ContextConfigSchema,
  DEFAULT_BUDGET_CHARS, FrontPipelineConfigSchema, legacyBindingDestination, LEGACY_ROLE_ALIAS, MAX_ROLE_WINDOW_TOKENS,
  NpcLifeConfigSchema, ProfileBindingSchema, ProfileIdSchema, PublicConfigSchema, RoleBindingsSchema, RoleTuningsSchema,
  upgradeLegacyBindings, WorldConfigSchema,
} from '@wuyu/shared';
import type {
  AgentFamily, AgentRole, ChannelSettingsRequest, ConcurrencySettingsRequest, ContextSettingsRequest,
  ProfileBinding, ProfileId, PublicConfig,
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
export const LocalConfigV2 = z.strictObject({
  configVersion: z.literal(2),
  channels: channelsSchema,
  ...RoleBindingsSchema.shape,
  roleTuning: RoleTuningsSchema.default({}),
  context: ContextConfigSchema.prefault({}),
  frontPipeline: FrontPipelineConfigSchema.prefault({}),
  concurrency: ConcurrencyConfigSchema.prefault({}),
  npcLife: NpcLifeConfigSchema.prefault({}),
  ambient: AmbientConfigSchema.prefault({}),
  world: WorldConfigSchema.prefault({}),
  budgetChars: BudgetCharsSchema.default(DEFAULT_BUDGET_CHARS),
}).superRefine(({ channels, defaults, families, roles }, ctx) => {
  const ids = new Set(channels.map(({ id }) => id));
  if (ids.size !== channels.length) ctx.addIssue({ code: 'custom', message: 'duplicate channel' });
  for (const binding of [defaults, ...Object.values(families), ...Object.values(roles)]) {
    if (binding && [binding, ...binding.fallback].some(({ channel }) => !ids.has(channel))) {
      ctx.addIssue({ code: 'custom', message: 'binding references an unknown channel' });
    }
  }
});
export type LocalConfigV2 = z.infer<typeof LocalConfigV2>;
export type RouterSettings = Pick<LocalConfigV2, 'channels' | 'defaults' | 'families' | 'roles' | 'context' | 'roleTuning' | 'concurrency'>;

export class InvalidLocalConfig extends Error {}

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
  // V1 has no calibrated model token counts. Use the unknown-model estimate, one character per token.
  const focus = budgetChars === DEFAULT_BUDGET_CHARS ? {}
    : { narrator: { focusTokens: Math.min(budgetChars, MAX_ROLE_WINDOW_TOKENS) } };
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
    roles[id] = { ...roles[id], ...setting };
  }
  return updateConfig({ ...config, context: { ...config.context, ...context, roles },
    frontPipeline: { ...config.frontPipeline, ...frontPipeline } }, dataDirectory);
}

export function writeConcurrencySettings(input: ConcurrencySettingsRequest, dataDirectory: string): ConfigUpdate {
  const config = readLocalConfig(dataDirectory);
  return updateConfig({ ...config, concurrency: { ...config.concurrency, ...input.concurrency },
    npcLife: { ...config.npcLife, ...input.npcLife }, ambient: { ...config.ambient, ...input.ambient },
    world: { ...config.world, ...input.world } }, dataDirectory);
}

function routerSettings({ channels, defaults, families, roles, context, roleTuning, concurrency }: LocalConfigV2): RouterSettings {
  return { channels, defaults, families, roles, context, roleTuning, concurrency };
}

function updateConfig(input: unknown, dataDirectory: string): ConfigUpdate {
  const config = validate(input);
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
