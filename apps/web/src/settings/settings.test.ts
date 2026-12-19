import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AGENT_ROLES, AgentFamilySchema, FAMILY_NAME_ZH, ROLE_SPECS, RoleRoutingResponseSchema,
} from '@wuyu/shared';
import {
  buildChannel, checkPatch, mergeChannels, nextId, removedBindings, roleBinding, serviceChannels, unlistedModel, usersOf, validateWindows,
} from './logic.ts';
import type { Channel } from './logic.ts';
import { loadCatalog, previewRouting, saveRouting } from './network.ts';
import { runtimePatch } from './runtime-fields.ts';
import { Channels } from './Channels.tsx';
import { Assignment } from './Assignment.tsx';
import { Runtime } from './Runtime.tsx';

const source: Channel = {
  id: 'main', name: '主笔通道', kind: 'openai_compat', hasCredential: true, credentialSource: 'env_ref',
  baseUrl: 'https://gateway.invalid/v1', rpmLimit: null, minDispatchGapMs: 0,
  models: [{ id: 'writer', contextWindowTokens: 128000 }, { id: 'vec', dimensions: 4096 }],
};
const alt: Channel = { id: 'alt', kind: 'anthropic', hasCredential: false, credentialSource: 'none' };
const primary = { channel: 'main', model: 'writer', fallback: [] };
const secondary = { channel: 'alt', model: 'other', fallback: [{ channel: 'main', model: 'reserve' }] };

function fixture() {
  return RoleRoutingResponseSchema.parse({
    channels: [source, alt], defaults: primary,
    families: AgentFamilySchema.options.map(family => ({
      family, nameZh: FAMILY_NAME_ZH[family], aliases: [], binding: null, effective: null,
    })),
    roles: AGENT_ROLES.map(id => {
      const { role, family, scopeKind, lane, nameZh, secret } = ROLE_SPECS[id];
      return { role, family, scopeKind, lane, nameZh, secret, aliases: [], canDisable: false,
        tuning: {}, context: { windowTokens: 128000, focusTokens: 0, maxOutputTokens: 4096 },
        binding: null, effective: null };
    }),
    services: {
      embedding: { nameZh: '向量嵌入', config: {}, effective: null },
      reranker: { nameZh: '精排重排', config: {}, effective: null },
    },
  });
}

function form(fields: Record<string, string>) {
  const input = new FormData();
  for (const [key, value] of Object.entries(fields)) input.set(key, value);
  return input;
}

it('saves Responses as a separate generation protocol and keeps it out of retrieval', () => {
  const saved = buildChannel(form({id:'responses', kind:'openai_responses', baseUrl:'https://relay.invalid/v1', models:'writer'}));
  expect(saved).toMatchObject({kind:'openai_responses', models:['writer']});
  const row:Channel = { ...source, id:'responses', kind:'openai_responses' };
  expect(serviceChannels('embedding', [row,source])).toEqual([source]);
  expect(serviceChannels('reranker', [row,source])).toEqual([source]);
  expect(() => buildChannel(form({id:'main',kind:'openai_responses', baseUrl:source.baseUrl!}),source)).toThrow('重新填写凭据');
});

function channelForm(overrides: Record<string, string> = {}) {
  return form({
    id: 'main', kind: 'openai_compat', baseUrl: source.baseUrl!, models: 'writer\nvec', source: 'key',
    secret: '', minDispatchGapMs: '0', ...overrides,
  });
}

describe('模型通道', () => {
  it('preserves the channel ID, model metadata, and explicit zeros without sending credential flags', () => {
    const update = buildChannel(channelForm({ id: 'changed', name: '新名', models: 'vec，writer\nnext' }), source);
    expect(update).toEqual({
      id: 'main', name: '新名', kind: source.kind, baseUrl: source.baseUrl, minDispatchGapMs: 0,
      rpmLimit: null, models: [source.models![1], source.models![0], 'next'],
    });
    expect(mergeChannels([source, alt], source, update)).toEqual([update, { id: 'alt', kind: 'anthropic' }]);
  });

  it('only sends the manually entered credential, accepting a bare environment variable name', () => {
    const env = buildChannel(channelForm({ source: 'env', secret: ' TEST_TOKEN ' }), source);
    expect(env.apiKeyRef).toBe('env:TEST_TOKEN');
    expect(env).not.toHaveProperty('apiKey');
    const key = buildChannel(channelForm({ secret: 'demo-only' }), source);
    expect(key.apiKey).toBe('demo-only');
    expect(key).not.toHaveProperty('apiKeyRef');
    expect(() => buildChannel(channelForm({ source: 'env', secret: 'bad-name' }))).toThrow(/变量名/);
  });

  it('protects credentials when the endpoint or protocol changes', () => {
    const moved = { baseUrl: 'https://new.invalid/v1' };
    expect(() => buildChannel(channelForm(moved), source)).toThrow(/重新填写/);
    expect(() => buildChannel(channelForm({ kind: 'gemini' }), source)).toThrow(/重新填写/);
    expect(buildChannel(channelForm({ ...moved, secret: 'new-only' }), source)).toHaveProperty('baseUrl', moved.baseUrl);
    expect(buildChannel(channelForm({ baseUrl: source.baseUrl + '/' }), source)).not.toHaveProperty('apiKey');
  });

  it('rejects userinfo, query, fragments and invalid identifiers without echoing form contents', () => {
    for (const url of ['https://secret@site.invalid', 'https://site.invalid/?token=secret', 'https://site.invalid/#secret']) {
      expect(() => buildChannel(channelForm({ baseUrl: url }))).toThrow(/^接口地址[^]*。$/u);
    }
    expect(() => buildChannel(channelForm({ id: '../bad' }))).toThrow(/编号/);
    expect(() => buildChannel(channelForm({ models: 'same,same' }))).toThrow(/重复/);
  });

  it('detects cross-tab conflicts and retains new unedited rows', () => {
    const update = buildChannel(channelForm(), source);
    expect(() => mergeChannels([{ ...source, name: 'changed' }], source, update)).toThrow(/别处修改/);
    expect(() => mergeChannels([source], undefined, update)).toThrow(/用过/);
    expect(mergeChannels([source, alt], source, null)).toEqual([{ id: 'alt', kind: 'anthropic' }]);
    expect(nextId([source, { ...alt, id: 'line-2' }])).toBe('line-3');
  });

  it('lists explicit fallback, family and service bindings before removal', () => {
    const data = fixture();
    data.defaults = secondary;
    data.families[0]!.binding = primary;
    data.roles[0]!.binding = secondary;
    data.services.embedding.config.binding = { channel: 'main', model: 'vec' };
    expect(usersOf(source.id, data)).toEqual(['默认模型', '前台', '意图分诊', '向量嵌入']);
    const gemini: Channel = { ...alt, id: 'native', kind: 'gemini' };
    expect(serviceChannels('embedding', [source, alt, gemini])).toEqual([source, gemini]);
    expect(serviceChannels('reranker', [source, alt, gemini])).toEqual([source]);
  });
});

describe('模型分派', () => {
  it('resolves draft overrides and null resets in role, family, default order for all 22 roles', () => {
    const data = fixture();
    expect(data.roles).toHaveLength(22);
    for (const item of data.roles) {
      const { family, role } = item;
      expect(roleBinding(data, {}, role).effective).toEqual(primary);
      const families = { [family]: secondary };
      expect(roleBinding(data, { families }, role).effective).toEqual(secondary);
      expect(roleBinding(data, { families, roles: { [role]: { binding: primary } } }, role).source).toBe('单独指定');
      expect(roleBinding(data, { families, roles: { [role]: { binding: null } } }, role).effective).toEqual(secondary);
      expect(roleBinding(data, { defaults: null, families: { [family]: null } }, role).effective).toBeNull();
    }
  });

  it('uses sparse updates and preserves explicit null resets, zeros and booleans', () => {
    const patch = {
      roles: { npc_life: { binding: null, tuning: { enabled: false, temperature: 0 }, context: { focusTokens: null } } },
      services: { embedding: { sendDimensions: false }, reranker: { topK: 3 } },
    };
    expect(checkPatch(patch)).toEqual(patch);
    expect(() => checkPatch({ roles: { narrator: { tuning: { temperature: 3 } } } })).toThrow(/范围/);
    expect(() => checkPatch({ defaults: { ...primary, model: '  ' } })).toThrow(/模型名/);
    expect(() => checkPatch({ defaults: { ...primary, fallback: [{ channel: 'main', model: '' }] } })).toThrow(/模型名/);
  });
});

describe('设置页面', () => {
  it('renders an existing channel and a first-use form without exposing a stored credential', () => {
    const props = { data: fixture(), dirty: false, change: vi.fn(), run: vi.fn(), saved: vi.fn(), navigate: vi.fn() };
    const existing = renderToStaticMarkup(createElement(Channels, props));
    expect(existing).toContain('留空沿用现有凭据');
    expect(existing).toContain('>测试连接</button>');
    expect(existing).not.toContain('确认测试');
    expect(existing).not.toContain('apiKey');
    const empty = renderToStaticMarkup(createElement(Channels, {
      ...props, data: { ...props.data, channels: [], defaults: null },
    }));
    expect(empty).toContain('添加模型通道');
    expect(empty).toContain('把首行模型设为全局默认');
    expect(empty).not.toContain('>测试连接</button>');
    expect(props.run).not.toHaveBeenCalled();
  });

  it('exposes every role and family, both retrieval services and sparse runtime settings', () => {
    const props = { data: fixture(), dirty: false, change: vi.fn(), run: vi.fn(), saved: vi.fn(), navigate: vi.fn() };
    const roles = renderToStaticMarkup(createElement(Assignment, { ...props, services: false }));
    for (const role of props.data.roles) expect(roles).toContain(role.nameZh);
    for (const group of props.data.families) expect(roles).toContain(group.nameZh + '组');
    const services = renderToStaticMarkup(createElement(Assignment, { ...props, services: true }));
    expect(services).toContain('向量嵌入');
    expect(services).toContain('精排重排');
    const runtime = renderToStaticMarkup(createElement(Runtime, props));
    expect(runtime).toContain('不修改');
    expect(runtime).toContain('并发与日常');
    expect(props.run).not.toHaveBeenCalled();
  });
});

describe('全局运行参数', () => {
  it('submits only touched fields to the appropriate write-only endpoint', () => {
    const inputs = form({ 'context.lorePool': '', 'context.minRelevance': '0', 'frontPipeline.mode': 'adaptive',
      'concurrency.backgroundMaxParallel': '4', 'npcLife.enabled': 'false', 'npcLife.globalPerHour': '0' });
    expect(runtimePatch('context', inputs)).toEqual({ context: { minRelevance: 0 }, frontPipeline: { mode: 'adaptive' } });
    expect(runtimePatch('concurrency', inputs)).toEqual({
      concurrency: { backgroundMaxParallel: 4 }, npcLife: { enabled: false, globalPerHour: null },
    });
  });
  it('rejects empty forms and out-of-range values without writing', () => {
    expect(() => runtimePatch('context', form({}))).toThrow(/填写/);
    expect(() => runtimePatch('context', form({ 'context.lorePool': '2' }))).toThrow(/范围/);
    expect(() => runtimePatch('concurrency', form({ 'concurrency.perChannelDefault': '2000' }))).toThrow(/范围/);
  });
});

describe('本机请求', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('validates locally and on the server before PATCH; GET and validate never probe', async () => {
    const data = fixture();
    const fetch = vi.fn(async (path: string, init: RequestInit) => {
      expect(init.mode).toBe('same-origin');
      expect(path.startsWith('/api/settings/role-routing')).toBe(true);
      return Response.json(path.endsWith('/validate') ? { valid: true, routing: data } : data);
    });
    vi.stubGlobal('fetch', fetch);
    expect(await loadCatalog()).toEqual(data);
    await previewRouting({});
    await saveRouting({ defaults: primary });
    expect(fetch.mock.calls.map(([path, init]) => init.method + ' ' + path)).toEqual([
      'GET /api/settings/role-routing', 'POST /api/settings/role-routing/validate',
      'POST /api/settings/role-routing/validate', 'PATCH /api/settings/role-routing',
    ]);
    expect(fetch.mock.calls[2]![1].body).toEqual(fetch.mock.calls[3]![1].body);
  });

  it('does not commit on rejected validation or expose unexpected data', async () => {
    const fetch = vi.fn(async () => Response.json({ valid: false, apiKey: 'test-only' }));
    vi.stubGlobal('fetch', fetch);
    await expect(saveRouting({ defaults: primary })).rejects.toThrow('设置内容与当前版本不符，请确认本机服务版本。');
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(saveRouting({ defaults: { ...primary, model: '' } })).rejects.toThrow(/模型名/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('stops after validation if an impatient user closes the dialog before the write',async()=>{
    const ac=new AbortController();
    const fetch=vi.fn(async()=>{
      ac.abort();
      return Response.json({valid:true,routing:fixture()});
    });
    vi.stubGlobal('fetch',fetch);
    await expect(saveRouting({},ac.signal)).rejects.toMatchObject({name:'AbortError'});
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});


describe('司书、通道清理和不限输出',()=>{
  it('warns only when the selected channel has a nonempty list and the bound model is missing',()=>{
    const data=fixture();
    const stale={...primary,model:'old-model'};
    expect(unlistedModel(stale,data.channels)).toBe(true);
    expect(unlistedModel(primary,data.channels)).toBe(false);
    expect(unlistedModel({...primary,model:'vec'},data.channels)).toBe(false);
    expect(unlistedModel(secondary,data.channels)).toBe(false);
    expect(unlistedModel(null,data.channels)).toBe(false);
    expect(unlistedModel(stale,[{...source,models:[]}])).toBe(false);
  });
  it('clears only affected primary and backup overrides, preserving direct parameters and unrelated models',()=>{
    const data=fixture();
    data.families.find(f=>f.family==='memory')!.binding=primary;
    data.roles.find(r=>r.role==='narrator')!.binding=primary;
    data.roles.find(r=>r.role==='lore_scribe')!.binding={...secondary,fallback:[primary,...secondary.fallback]};
    const impact=removedBindings(data,source,['vec','writer-renamed']);
    expect(impact.names).toHaveLength(3);
    expect(impact.defaultRemoved).toBe(true);
    expect(impact.patch).toEqual({families:{memory:null},roles:{narrator:{binding:null},lore_scribe:{binding:secondary}}});
    expect(removedBindings(data,source,['vec','writer']).names).toEqual([]);
    expect(removedBindings(data,source,[]).names).toEqual(impact.names);
    expect(roleBinding(data,impact.patch,'narrator').source).toBe('随默认');
  });
  it('keeps unlimited output empty, supports exact positive budgets and rejects nonpositive remaining input',()=>{
    const data=fixture();
    const narrator=data.roles.find(r=>r.role==='narrator')!;
    narrator.context={windowTokens:1_000_000,focusTokens:1_000_000,modelWindowTokens:8192};
    const patch=(maxOutputTokens:number|null)=>({roles:{narrator:{context:{maxOutputTokens}}}});
    for(const value of [null,1,999_999])expect(()=>validateWindows(data,checkPatch(patch(value)))).not.toThrow();
    for(const value of [1_000_000,1_000_001])expect(()=>validateWindows(data,checkPatch(patch(value)))).toThrow('总窗口');
    expect(checkPatch(patch(null))).toEqual(patch(null));
    expect(runtimePatch('context',form({'context.defaultModelWindowTokens':'4000001'})))
      .toEqual({context:{defaultModelWindowTokens:4_000_001}});
    expect(runtimePatch('concurrency',form({'scribe.autoFillLore':'false','scribe.maxParallel':'3'})))
      .toEqual({scribe:{autoFillLore:false,maxParallel:3}});
    expect(()=>runtimePatch('concurrency',form({'scribe.maxParallel':'0'}))).toThrow('范围');
  });
});
