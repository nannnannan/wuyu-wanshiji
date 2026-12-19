import {
  ChannelSettingsRequestSchema, ChannelWriteSchema, DEFAULT_MODEL_WINDOW_TOKENS, modelId, ProfileBindingSchema, RoleRoutingPatchRequestSchema, supportsEmbedding,
} from '@wuyu/shared';
import type {
  AgentRole, ChannelConfig, ChannelWrite, ProfileBinding, ProviderKind, RoleRoutingChannelSummary,
  RoleRoutingPatchRequest, RoleRoutingResponse, ServiceRole,
} from '@wuyu/shared';

export const providers = {
  openai_compat: { name: 'OpenAI 兼容', url: 'https://api.openai.com/v1' },
  openai_responses: { name: 'OpenAI Responses', url: 'https://api.openai.com/v1' },
  gemini: { name: 'Gemini 原生', url: 'https://generativelanguage.googleapis.com/v1beta' },
  anthropic: { name: 'Claude 原生', url: 'https://api.anthropic.com/v1' },
} as const;

export type Channel = RoleRoutingChannelSummary;
export type Catalog = RoleRoutingResponse;
export type RoutePatch = RoleRoutingPatchRequest;
export type Guard = 'clean' | 'dirty' | 'saving';

export function publicChannel({ credentialSource: _source, hasCredential: _set, ...channel }: Channel): ChannelConfig {
  return channel;
}

export function nextId(channels: Channel[]): string {
  let id = 'main';
  for (let n = 2; channels.some(c => c.id === id); n++) id = 'line-' + n;
  return id;
}

function validateModel(id: string) {
  if (!id.trim() || id.trim() !== id || /[\u0000-\u001F\u007F]/u.test(id) || id.length > 200) {
    throw new Error('请填写完整的模型名，长度最多 200 个字符，首尾不要留空格。');
  }
}

function address(channel: ChannelConfig): string {
  return new URL(channel.baseUrl || providers[channel.kind].url).href.replace(/\/+$/u, '');
}

export function buildChannel(form: FormData, original?: Channel): ChannelWrite {
  const read = (key: string) => String(form.get(key) ?? '').trim();
  const id = original?.id ?? read('id');
  if (!original && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/u.test(id)) {
    throw new Error('通道编号请用字母或数字开头，可加点、短横线和下划线，最多 64 位。');
  }
  const kind = read('kind') as ProviderKind;
  const channel: ChannelWrite = { id, kind };
  if (read('name')) channel.name = read('name');
  if (read('baseUrl')) channel.baseUrl = read('baseUrl');
  const models = read('models').split(/[\n,，]/u).map(name => name.trim()).filter(Boolean);
  if (new Set(models).size !== models.length) throw new Error('同一通道的模型名不能重复。');
  if (models.length || original?.models) {
    channel.models = models.map(model => {
      validateModel(model);
      // A listed model may also carry a token limit or the actual embedding dimensions.
      const previous = original?.models?.find(entry => modelId(entry) === model);
      const field = 'model-window:' + model;
      if (!form.has(field)) return previous ?? model;
      const dimensions = typeof previous === 'object' ? previous.dimensions : undefined;
      const size = read(field);
      return !size && dimensions === undefined ? model : { id: model,
        ...(dimensions === undefined ? {} : { dimensions }), ...(size ? { contextWindowTokens: Number(size) } : {}) };
    });
  }
  for (const field of ['maxConcurrent', 'minConcurrent', 'initialConcurrent', 'rpmLimit', 'minDispatchGapMs'] as const) {
    if (read(field)) channel[field] = Number(read(field));
    else if (field === 'rpmLimit' && original?.rpmLimit === null) channel.rpmLimit = null;
  }
  const secret = read('secret');
  if (secret) {
    if (read('source') === 'env') {
      if (!/^(env:)?[a-zA-Z_][a-zA-Z0-9_]*$/u.test(secret)) throw new Error('请填写环境变量名，例如 WUYU_API_KEY。');
      channel.apiKeyRef = secret.startsWith('env:') ? secret : 'env:' + secret;
    } else {
      if (/[\r\n]/u.test(secret)) throw new Error('密钥不能换行。');
      channel.apiKey = secret;
    }
  }
  const parsed = ChannelWriteSchema.safeParse(channel);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.some(issue => issue.path[0] === 'baseUrl')
      ? '接口地址需以 http 或 https 开头，不能带账号、密钥、查询参数或片段。'
      : '通道设置有误，请检查模型名和请求限制。');
  }
  if (original?.hasCredential && !secret && (original.kind !== kind || address(original) !== address(channel))) {
    throw new Error('接口或协议已更换。为避免沿用旧密钥，请重新填写凭据，或新建一个通道。');
  }
  return parsed.data;
}

// The channel API replaces the whole list. Re-read it before writing so a change
// in another tab cannot silently remove unrelated channels or resurrect old rows.
export function mergeChannels(fresh: Channel[], original: Channel | undefined, replacement: ChannelWrite | null) {
  const current = fresh.find(c => c.id === (original?.id ?? replacement?.id));
  if (original && JSON.stringify(current) !== JSON.stringify(original)) {
    throw new Error('这个通道已在别处修改，请重新读取设置后再编辑。');
  }
  if (!original && current) throw new Error('这个通道编号已经用过，请另取一个。');
  const rows: ChannelWrite[] = fresh.map(publicChannel);
  if (original) rows.splice(rows.findIndex(c => c.id === original.id), 1, ...(replacement ? [replacement] : []));
  else if (replacement) rows.push(replacement);
  const parsed = ChannelSettingsRequestSchema.safeParse(rows);
  if (!parsed.success) throw new Error('请核对通道设置后再保存。');
  return parsed.data;
}

export function usersOf(id: string, data: Catalog): string[] {
  const names: string[] = [];
  const uses = (binding: ProfileBinding | null) =>
    binding && [binding, ...binding.fallback].some(t => t.channel === id);
  if (uses(data.defaults)) names.push('默认模型');
  for (const item of [...data.families, ...data.roles]) {
    if (uses(item.binding)) names.push(item.nameZh);
  }
  for (const service of Object.values(data.services)) {
    if (service.config.binding?.channel === id) names.push(service.nameZh);
  }
  return names;
}

export function serviceChannels(service: ServiceRole, channels: Channel[]) {
  return channels.filter(c => service === 'embedding' ? supportsEmbedding(c.kind) : c.kind === 'openai_compat');
}

export function unlistedModel(target: Pick<ProfileBinding,'channel'|'model'> | null, channels: Channel[]) {
  const models = channels.find(c => c.id === target?.channel)?.models;
  return !!(target?.model && models?.length && !models.some(m => modelId(m) === target.model));
}

// Stage only bindings affected by this edit. Never reset the role's other preferences or unrelated backups.
export function removedBindings(data: Catalog, original: Channel | undefined, models: string[]) {
  const removed = new Set(original?.models?.map(modelId).filter(name => !models.includes(name)));
  const affected = (target: {channel:string; model:string}) => target.channel === original?.id && removed.has(target.model);
  const names: string[] = [];
  const patch: RoutePatch = {};
  function next(binding: ProfileBinding | null, label: string) {
    if (!binding || ![binding,...binding.fallback].some(affected)) return;
    names.push(label + '（' + [binding,...binding.fallback].filter(affected).map(t => t.model).join('、') + '）');
    if (affected(binding)) return null;
    return { ...binding, fallback: binding.fallback.filter(t => !affected(t)) };
  }
  for (const family of data.families) {
    const binding = next(family.binding, family.nameZh + '组');
    if (binding !== undefined) (patch.families ??= {})[family.family] = binding;
  }
  for (const role of data.roles) {
    const binding = next(role.binding, role.nameZh);
    if (binding !== undefined) (patch.roles ??= {})[role.role] = { binding };
  }
  return { names, patch, defaultRemoved: !!data.defaults && affected(data.defaults) };
}

export function validateWindows(data: Catalog, patch: RoutePatch) {
  for (const role of data.roles) {
    const change = patch.roles?.[role.role]?.context;
    if (!change) continue;
    const window = change.windowTokens === null ? data.defaultModelWindowTokens ?? DEFAULT_MODEL_WINDOW_TOKENS
      : change.windowTokens ?? role.context.windowTokens;
    const output = change.maxOutputTokens === undefined ? role.context.maxOutputTokens : change.maxOutputTokens;
    if (output != null && output >= window) throw new Error(role.nameZh + '的最大输出须小于总窗口，留空则不限。');
  }
}

export function checkPatch(patch: RoutePatch): RoutePatch {
  const check = (binding: ProfileBinding | null | undefined) => {
    if (!binding) return;
    for (const target of [binding, ...binding.fallback]) validateModel(target.model);
    if (!ProfileBindingSchema.safeParse(binding).success) throw new Error('请选择模型所在的通道。');
  };
  check(patch.defaults);
  for (const binding of Object.values(patch.families ?? {})) check(binding);
  for (const role of Object.values(patch.roles ?? {})) check(role?.binding);
  for (const service of Object.values(patch.services ?? {})) {
    if (service?.binding) validateModel(service.binding.model);
  }
  const result = RoleRoutingPatchRequestSchema.safeParse(patch);
  if (!result.success) throw new Error('参数超出范围，请检查折叠项中的数值和指令。');
  return result.data;
}

export function roleBinding(data: Catalog, patch: RoutePatch, id: AgentRole) {
  const role = data.roles.find(r => r.role === id)!;
  const group = data.families.find(f => f.family === role.family)!;
  const own = patch.roles?.[id];
  const binding = own === null ? null : own?.binding !== undefined ? own.binding : role.binding;
  const family = patch.families?.[role.family];
  const parent = family === undefined ? group.binding : family;
  const defaults = patch.defaults === undefined ? data.defaults : patch.defaults;
  return {
    binding, effective: binding ?? parent ?? defaults,
    source: binding ? '单独指定' : parent ? '随分组' : defaults ? '随默认' : '未分配',
  };
}
