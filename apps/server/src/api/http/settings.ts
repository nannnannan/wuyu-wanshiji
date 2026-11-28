import {
  AGENT_FAMILIES, AgentFamilySchema, FAMILY_NAME_ZH, modelWindowTokens, resolveRoleBinding, ROLE_SPECS, roleWindowSettings,
} from '@wuyu/shared';
import type { RoleSettingsResponse } from '@wuyu/shared';
import { clampBudget } from '../../context/budget/index.ts';
import type { LocalConfigV2 } from '../../infra/config.ts';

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
        const { defaultModelWindowTokens, ...budget } = roleWindowSettings(config.context, role);
        const modelWindow = effective ? modelWindowTokens(channels.get(effective.channel), effective.model) : undefined;
        const { clampedTo } = clampBudget({ ...budget, defaultModelWindowTokens,
          ...(modelWindow === undefined ? {} : { modelWindowTokens: modelWindow }) });
        return { role, nameZh, advanced: true, scopeKind, lane, secret, effective,
          context: { ...budget, ...(clampedTo === undefined ? {} : { clampedTo }) }, tuning: config.roleTuning[role] ?? {} };
      }),
    })),
  };
}
