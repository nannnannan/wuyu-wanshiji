import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BudgetCharsSchema, ChannelSettingsRequestSchema, ProfileBindingSchema, ProfileIdSchema, PublicConfigSchema } from '@wuyu/shared';
import type { ChannelSettingsRequest, ProfileBinding, ProfileId, PublicConfig } from '@wuyu/shared';
import { z } from 'zod';
import { resolveDataDirectory } from './paths/index.ts';

const localConfig = z.strictObject({
  channels: ChannelSettingsRequestSchema.default([]),
  bindings: z.partialRecord(ProfileIdSchema, ProfileBindingSchema).default({}),
  budgetChars: BudgetCharsSchema.default(15_000),
}).superRefine(({ channels, bindings }, ctx) => {
  const ids = new Set(channels.map(({ id }) => id));
  if (ids.size !== channels.length) ctx.addIssue({ code: 'custom', message: 'duplicate channel' });
  for (const binding of Object.values(bindings)) {
    if (binding && [binding, ...binding.fallback].some(({ channel }) => !ids.has(channel))) {
      ctx.addIssue({ code: 'custom', message: 'binding references an unknown channel' });
    }
  }
});
type LocalConfig = z.infer<typeof localConfig>;
export type RouterSettings = Pick<LocalConfig, 'channels' | 'bindings'>;

export class InvalidLocalConfig extends Error {}

function validate(input: unknown): LocalConfig {
  const result = localConfig.safeParse(input);
  if (!result.success) throw new InvalidLocalConfig('Invalid local config');
  return result.data;
}

function project(config: LocalConfig): PublicConfig {
  const result = PublicConfigSchema.safeParse({
    channels: config.channels.map(({ id, kind, name, baseUrl, models }) => ({
      id, kind, name, baseUrl, models,
    })),
    bindings: config.bindings,
    budgetChars: config.budgetChars,
  });
  if (!result.success) throw new Error('Invalid public config projection');
  return result.data;
}

function readLocalConfig(dataDirectory: string): LocalConfig {
  let raw: string;
  try {
    raw = readFileSync(join(dataDirectory, 'config.json'), 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return validate({});
    throw new Error('Could not read local config');
  }
  let input: unknown;
  try {
    input = JSON.parse(raw.replace(/^\uFEFF/u, '')) as unknown;
  } catch {
    throw new Error('Invalid local config JSON');
  }
  return validate(input);
}

export function readPublicConfig(dataDirectory = resolveDataDirectory()): PublicConfig {
  return project(readLocalConfig(dataDirectory));
}

/** Server-side bootstrap only. Use readPublicConfig for anything returned to clients. */
export function readRouterSettings(dataDirectory = resolveDataDirectory()): RouterSettings {
  const { channels, bindings } = readLocalConfig(dataDirectory);
  return { channels, bindings };
}

export function writeLocalConfig(input: unknown, dataDirectory = resolveDataDirectory()): PublicConfig {
  return updateConfig(input, dataDirectory).publicConfig;
}

interface ConfigUpdate {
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
  const previous = readLocalConfig(dataDirectory);
  return updateConfig({ ...previous, bindings: { ...previous.bindings, [id]: binding } }, dataDirectory);
}

function updateConfig(input: unknown, dataDirectory: string): ConfigUpdate {
  const config = validate(input);
  const publicConfig = project(config);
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
  return { publicConfig, routerSettings: { channels: config.channels, bindings: config.bindings } };
}
