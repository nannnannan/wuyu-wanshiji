import {
  AGENT_FAMILIES, AGENT_ROLES, AgentFamilySchema, aliasesForRole, canDisableRole, FAMILY_NAME_ZH,
  ASSUMED_MODEL_WINDOW_TOKENS, modelEmbeddingDimensions, modelId, modelWindowTokens, narratorExcerpt, resolveRoleBinding, ROLE_SPECS, roleWindowSettings,
  SERVICE_ROLE_NAME_ZH, supportsEmbedding,
} from '@wuyu/shared';
import type { AgentRole, BindingTarget, ChannelWrite, ProfileBinding, RoleRoutingResponse, RoleSettingsResponse, ServiceBindingSource } from '@wuyu/shared';
import { clampBudget } from '../../context/budget/index.ts';
import {
  DEFAULT_RERANK_INSTRUCTION, DEFAULT_RERANK_TIMEOUT_MS, DEFAULT_RERANK_TOP_K, PRODUCTION_VECTOR_TIMEOUT_MS,
  shouldRequestEmbeddingDimensions,
} from '../../domain/lore/read/index.ts';
import type { LocalConfigV2 } from '../../infra/config.ts';

const embeddingPatterns = [/^Qwen\/Qwen3-(?:VL-)?Embedding-/iu, /(?:^|[\/_-])embed(?:ding)?(?:[\/_-]|$)/iu];
const rerankPatterns = [/^Qwen\/Qwen3-(?:VL-)?Reranker-/iu, /(?:^|[\/_-])rerank(?:er)?(?:[\/_-]|$)/iu];

/** Pre-turn limits. The actual remaining allowance also depends on that turn's required messages. */
function roleBudget(config: LocalConfigV2, role: AgentRole, channels: Map<string, ChannelWrite>, target: BindingTarget | null) {
  const { defaultModelWindowTokens, ...budget } = roleWindowSettings(config.context, role);
  const known = target ? modelWindowTokens(channels.get(target.channel), target.model) : undefined;
  const windowAssumed = !!target && known === undefined;
  const modelWindow = known ?? (windowAssumed ? ASSUMED_MODEL_WINDOW_TOKENS : defaultModelWindowTokens);
  const excerpt = role === 'narrator' ? narratorExcerpt(config.context) : undefined;
  const applied = clampBudget({ ...budget, focusTokens: excerpt?.tokens ?? budget.focusTokens });
  return { ...budget, ...applied, windowAssumed, modelWindowTokens: modelWindow,
    focusSource: config.context.roles[role]?.focusTokens !== undefined ? 'role' as const : 'default' as const,
    ...(excerpt ? { narratorSoftExcerptTokens: excerpt.tokens, excerptSource: excerpt.source } : {}) };
}

/** Explicit projection. Neither channel records nor resolved, credential-bearing router specs reach HTTP. */
export function roleSettingsCatalog(config: LocalConfigV2): RoleSettingsResponse {
  const channels = new Map(config.channels.map((channel) => [channel.id, channel]));
  return {
    defaults: config.defaults,
    groups: AgentFamilySchema.options.map((family) => ({
      family, nameZh: FAMILY_NAME_ZH[family], binding: config.families[family] ?? null,
      roles: AGENT_FAMILIES[family].map((role) => {
        const { nameZh, scopeKind, lane, secret } = ROLE_SPECS[role];
        const selected = resolveRoleBinding(role, config);
        const effective = selected
          ? { channel: selected.binding.channel, model: selected.binding.model, source: selected.source } : null;
        return { role, nameZh, advanced: true, scopeKind, lane, secret, effective,
          context: roleBudget(config, role, channels, effective), tuning: config.roleTuning[role] ?? {} };
      }),
    })),
  };
}

function orderedChannels(
  channels: readonly ChannelWrite[],
  capable: (channel: ChannelWrite) => boolean,
  defaultChannelId?: string,
): ChannelWrite[] {
  const ordered: ChannelWrite[] = [];
  const seen = new Set<string>();
  if (defaultChannelId) {
    const def = channels.find((c) => c.id === defaultChannelId);
    if (def && capable(def)) {
      seen.add(def.id);
      ordered.push(def);
    }
  }
  for (const channel of channels) {
    if (!seen.has(channel.id) && capable(channel)) {
      seen.add(channel.id);
      ordered.push(channel);
    }
  }
  return ordered;
}

function resolveEffectiveEmbedding(config: LocalConfigV2, byId: ReadonlyMap<string, ChannelWrite>) {
  const svc = config.services.embedding;
  const timeoutMs = svc?.timeoutMs ?? config.context.vectorTimeoutMs ?? PRODUCTION_VECTOR_TIMEOUT_MS;
  const queryInstruction = svc?.queryInstruction ?? config.context.vectorQueryInstruction;
  const build = (channel: ChannelWrite, model: string, source: ServiceBindingSource) => {
    const dimensions = svc?.dimensions ?? modelEmbeddingDimensions(channel, model);
    const sendDimensions = svc?.sendDimensions ?? shouldRequestEmbeddingDimensions(model, undefined, dimensions);
    return {
      channel: channel.id,
      kind: channel.kind,
      model,
      source,
      ...(dimensions === undefined ? {} : { dimensions }),
      sendDimensions,
      timeoutMs,
      ...(queryInstruction === undefined ? {} : { queryInstruction }),
    };
  };

  if (svc?.binding) {
    const channel = byId.get(svc.binding.channel);
    if (channel && supportsEmbedding(channel.kind)) return build(channel, svc.binding.model, 'service');
    return null;
  }

  const candidates = orderedChannels(config.channels, (c) => supportsEmbedding(c.kind), config.defaults?.channel);
  for (const channel of candidates) {
    for (const entry of channel.models ?? []) {
      const candidate = modelId(entry);
      const hasDim = typeof entry === 'object' && entry.dimensions !== undefined;
      if (!hasDim && !embeddingPatterns.some((p) => p.test(candidate))) continue;
      const source: ServiceBindingSource = channel.id === config.defaults?.channel ? 'default' : 'auto';
      return build(channel, candidate, source);
    }
  }
  if (config.defaults) {
    const defCh = byId.get(config.defaults.channel);
    if (defCh && supportsEmbedding(defCh.kind) && (!defCh.models?.length || embeddingPatterns.some((p) => p.test(config.defaults!.model)))) {
      return build(defCh, config.defaults.model, 'default');
    }
  }
  return null;
}

function resolveEffectiveReranker(config: LocalConfigV2, byId: ReadonlyMap<string, ChannelWrite>) {
  const svc = config.services.reranker;
  const topK = svc?.topK ?? config.context.rerankTopK ?? DEFAULT_RERANK_TOP_K;
  const timeoutMs = svc?.timeoutMs ?? config.context.rerankTimeoutMs ?? DEFAULT_RERANK_TIMEOUT_MS;
  const instruction = svc?.instruction ?? config.context.rerankInstruction ?? DEFAULT_RERANK_INSTRUCTION;
  const build = (channel: ChannelWrite, model: string, source: ServiceBindingSource) => ({
    channel: channel.id,
    kind: channel.kind,
    model,
    source,
    topK,
    timeoutMs,
    instruction,
  });

  if (svc?.binding) {
    const channel = byId.get(svc.binding.channel);
    if (channel && channel.kind === 'openai_compat') return build(channel, svc.binding.model, 'service');
    return null;
  }

  const candidates = orderedChannels(config.channels, (c) => c.kind === 'openai_compat', config.defaults?.channel);
  const explicitModel = config.context.rerankModel?.trim();
  if (explicitModel) {
    for (const channel of candidates) {
      if (channel.models?.some((e) => modelId(e) === explicitModel)) {
        return build(channel, explicitModel, 'context');
      }
    }
    if (config.defaults) {
      const defCh = byId.get(config.defaults.channel);
      if (defCh && defCh.kind === 'openai_compat' && !defCh.models?.length) {
        return build(defCh, explicitModel, 'context');
      }
    }
    return null;
  }

  for (const pattern of rerankPatterns) {
    for (const channel of candidates) {
      for (const entry of channel.models ?? []) {
        const candidate = modelId(entry);
        if (!pattern.test(candidate)) continue;
        const source: ServiceBindingSource = channel.id === config.defaults?.channel ? 'default' : 'auto';
        return build(channel, candidate, source);
      }
    }
    if (config.defaults && pattern.test(config.defaults.model)) {
      const defCh = byId.get(config.defaults.channel);
      if (defCh && defCh.kind === 'openai_compat') return build(defCh, config.defaults.model, 'default');
    }
  }
  return null;
}

function projectEffectiveBinding(
  selected: { binding: ProfileBinding; source: 'role' | 'family' | 'default' } | undefined,
  byId: ReadonlyMap<string, ChannelWrite>,
) {
  if (!selected) return null;
  const channel = byId.get(selected.binding.channel);
  if (!channel) return null;
  return {
    channel: selected.binding.channel,
    kind: channel.kind,
    model: selected.binding.model,
    fallback: selected.binding.fallback.map(({ channel: fbChannel, model }) => ({ channel: fbChannel, model })),
    source: selected.source,
  };
}

/** Redacted per-role routing and parameter snapshot. Raw apiKey and apiKeyRef never cross this boundary. */
export function roleRoutingCatalog(config: LocalConfigV2): RoleRoutingResponse {
  const byId = new Map(config.channels.map((channel) => [channel.id, channel]));
  return {
    scribe: config.scribe, defaultModelWindowTokens: config.context.defaultModelWindowTokens,
    channels: config.channels.map(({ apiKey, apiKeyRef, ...publicChannel }) => ({
      ...publicChannel,
      hasCredential: Boolean(apiKey || apiKeyRef),
      credentialSource: apiKey !== undefined ? 'inline' : apiKeyRef !== undefined ? 'env_ref' : 'none',
    })),
    defaults: config.defaults,
    families: AgentFamilySchema.options.map((family) => {
      const binding = config.families[family] ?? null;
      const effectiveSource = binding
        ? { binding, source: 'family' as const }
        : config.defaults
          ? { binding: config.defaults, source: 'default' as const }
          : undefined;
      return {
        family,
        nameZh: FAMILY_NAME_ZH[family],
        aliases: family === 'world' ? ['season_sim'] : [],
        binding,
        effective: projectEffectiveBinding(effectiveSource, byId),
      };
    }),
    roles: AGENT_ROLES.map((role) => {
      const { family, nameZh, scopeKind, lane, secret } = ROLE_SPECS[role];
      const binding = config.roles[role] ?? null;
      const selected = resolveRoleBinding(role, config);
      const effective = projectEffectiveBinding(selected, byId);
      return {
        role,
        family,
        nameZh,
        aliases: aliasesForRole(role),
        canDisable: canDisableRole(role),
        scopeKind,
        lane,
        secret,
        binding,
        effective,
        tuning: config.roleTuning[role] ?? {},
        context: roleBudget(config, role, byId, effective),
      };
    }),
    services: {
      embedding: {
        nameZh: SERVICE_ROLE_NAME_ZH.embedding,
        config: config.services.embedding ?? {},
        effective: resolveEffectiveEmbedding(config, byId),
      },
      reranker: {
        nameZh: SERVICE_ROLE_NAME_ZH.reranker,
        config: config.services.reranker ?? {},
        effective: resolveEffectiveReranker(config, byId),
      },
    },
  };
}
