import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { AGENT_ROLES, ContextConfigSchema, ROLE_SPECS, roleWindowSettings } from '../packages/shared/src/index.ts';
import { createRuntime } from '../apps/server/src/api/index.ts';
import { clampBudget } from '../apps/server/src/context/budget/index.ts';
import { LocalConfigV2, readLocalConfig, readPublicConfig, readRouterSettings } from '../apps/server/src/infra/config.ts';
import { CapsStore, ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { ModelCall, ModelFetch } from '../apps/server/src/infra/router/index.ts';
import { tempDirectory } from './helpers.ts';
import { openaiJson } from './router-fixtures.ts';
import { character, decoded, fixtureWorld, frontModelJson, json, prose, rejected } from './s6-fixture.ts';

const apiKey = 'c3-fixture-private-plain-key';
const envReference = 'env:WUYU_C3_TEST_KEY_REFERENCE';
const providers = [
  { id: 'wide', kind: 'openai_compat', baseUrl: 'https://wide.fixture.invalid/v1', apiKey, models: ['open'] },
  { id: 'narrow', kind: 'openai_compat', baseUrl: 'https://narrow.fixture.invalid/v1', apiKeyRef: envReference,
    models: [{ id: 'tight', contextWindowTokens: 200_000 }], maxConcurrent: 50 },
] as const;
const wide = { channel: 'wide', model: 'open', fallback: [] };
const narrow = { channel: 'narrow', model: 'tight', fallback: [] };

it('upgrades V1 on read, writes V2 once, preserves keys and drops retired workshop bindings without logging their content', () => {
  const temp = tempDirectory();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const file = join(temp.path, 'config.json');
    const raw = { configVersion: 1, channels: providers, budgetChars: 24_000, bindings: {
      season_director: narrow, narrator: { ...wide, fallback: [{ channel: narrow.channel, model: narrow.model }] }, npc_companion: narrow,
      'season_director.region': narrow, 'macro.region': wide, 'season_director.npc_batch': narrow,
      'season_director.chief': wide, 'season_director.historian': narrow,
      workshop_writer: { channel: 'dropped-channel-not-logged', model: apiKey },
      workshop_critic: { channel: 'dropped-channel-not-logged', model: envReference },
    } };
    writeFileSync(file, '\uFEFF' + JSON.stringify(raw), 'utf8');

    const config = readLocalConfig(temp.path);
    expect(config.configVersion).toBe(2);
    expect(config.defaults).toEqual(raw.bindings.narrator);
    expect(config.families).toEqual({ world: narrow });
    expect(config.roles).toEqual({ npc_companion: narrow, 'macro.region': wide, 'actor.npc': narrow,
      'council.world': wide, 'chronicle.historian': narrow });
    expect(config.context.roles).toEqual({ narrator: { focusTokens: 24_000 } });
    const bytes = readFileSync(file, 'utf8');
    expect(JSON.parse(bytes)).toEqual(config);
    expect(bytes).toContain(apiKey);
    expect(bytes).toContain(envReference);
    expect(bytes).not.toMatch(/dropped-channel|workshop_/u);
    expect(warn.mock.calls).toHaveLength(2);
    expect(warn.mock.calls.flat().join(' ')).toMatch(/workshop_writer.*workshop_critic/u);
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/fixture-private|c3_test|dropped-channel/iu);
    expect(readLocalConfig(temp.path)).toEqual(config);
    expect(readFileSync(file, 'utf8')).toBe(bytes);
    expect(warn).toHaveBeenCalledTimes(2);
    const legacy = readPublicConfig(temp.path);
    expect(legacy.bindings['season_director.chief']).toEqual(wide);
    expect(legacy.bindings.narrator).toEqual(raw.bindings.narrator);
    expect(JSON.stringify(legacy)).not.toContain(apiKey);
  } finally { warn.mockRestore(); temp.cleanup(); }
});

it('upgrades an unversioned file without narrator to the first supported binding and uses the full default window at the old stock budget', () => {
  const temp = tempDirectory();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const file = join(temp.path, 'config.json');
    writeFileSync(file, JSON.stringify({ channels: providers, bindings: {
      workshop_writer: wide, 'season_director.region': narrow, tiandao_judge: wide,
    } }), 'utf8');
    const config = readLocalConfig(temp.path);
    expect(config.defaults).toEqual(narrow);
    expect(config.roles).toEqual({ 'macro.region': narrow, tiandao_judge: wide });
    expect(config.context.roles).toEqual({});
    expect(roleWindowSettings(config.context, 'narrator').focusTokens).toBe(1_000_000);
    expect(readRouterSettings(temp.path)).not.toHaveProperty('bindings');
  } finally { warn.mockRestore(); temp.cleanup(); }
});

it('enforces the exact defaults, configuration ranges, and absence of offline, intent-count and hint caps', () => {
  const config = LocalConfigV2.parse({ configVersion: 2 });
  expect(config.context).toEqual({ defaultModelWindowTokens: 1_000_000, roles: {}, lorePool: 300, loreShards: 'auto', minRelevance: 0.35 });
  expect(config.frontPipeline).toEqual({ mode: 'adaptive', safetyTimeoutMs: 0, castTimeoutMs: 0,
    loreMinFloorMs: 4_500, loreStragglerGraceMs: 2_500, softDeadlineMs: 1_800 });
  expect(config.concurrency).toEqual({ perChannelDefault: 12, seasonMaxParallel: 64, backgroundMaxParallel: 16 });
  expect(config.npcLife).toEqual({ enabled: true, perActorIntervalMin: 30, globalPerHour: null, actorTierFloor: 'A' });
  expect(config.ambient).toEqual({ enabled: true, locationIntervalMin: 30, scope: 'current_region' });
  expect(config.world).toEqual({ actorTierFloor: 'B' });
  expect(LocalConfigV2.safeParse({ configVersion: 2,
    channels: [{ ...providers[1], maxConcurrent: 1_024 }],
    concurrency: { perChannelDefault: 1_024, seasonMaxParallel: 1_024, backgroundMaxParallel: 1_024 },
    npcLife: { perActorIntervalMin: 1, globalPerHour: null },
    roleTuning: { npc_life: { enabled: false }, memory_compactor: { enabled: false }, 'macro.location': { enabled: false } },
  }).success).toBe(true);
  for (const safetyTimeoutMs of [0, 5_000, 3_600_000]) {
    expect(LocalConfigV2.parse({ configVersion: 2, frontPipeline: { safetyTimeoutMs } }).frontPipeline.safetyTimeoutMs).toBe(safetyTimeoutMs);
  }
  for (const safetyTimeoutMs of [-1, 1, 4_999, 5_000.5, 3_600_001, '5000', null]) {
    expect(LocalConfigV2.safeParse({ configVersion: 2, frontPipeline: { safetyTimeoutMs } }).success).toBe(false);
  }
  for (const invalid of [
    { frontPipeline: { npcIntentMax: 6 } }, { frontPipeline: { hintMaxChars: 240 } }, { context: { hintMaxChars: 240 } },
    { npcLife: { runOffline: true } }, { npcLife: { offlineEnabled: false } }, { npcLife: { perActorIntervalMin: 0 } },
    { concurrency: { perChannelDefault: 1025 } }, { concurrency: { seasonMaxParallel: 1025 } },
    { concurrency: { backgroundMaxParallel: 1025 } }, { channels: [{ ...providers[0], maxConcurrent: 0 }] },
    { channels: [{ ...providers[0], maxConcurrent: 1025 }] }, { roleTuning: { narrator: { enabled: false } } },
    { context: { defaultModelWindowTokens: 0 } }, { context: { roles: { narrator: { windowTokens: 0 } } } },
    { context: { roles: { narrator: { focusTokens: -1 } } } }, { context: { roles: { narrator: { maxOutputTokens: 0 } } } },
  ]) expect(LocalConfigV2.safeParse({ configVersion: 2, ...invalid }).success).toBe(false);
});

it('uses the whole window and deducts only an explicit output allowance and fixed input', () => {
  for (const role of AGENT_ROLES) {
    const configured = roleWindowSettings(undefined, role);
    expect(configured.windowTokens).toBe(1_000_000);
    expect(clampBudget(configured)).toEqual({
      effectiveWindow: 1_000_000, effectiveFocus: ROLE_SPECS[role].defaults.focusTokens,
    });
  }
  const narrator = roleWindowSettings(undefined, 'narrator');
  expect(clampBudget({ ...narrator, modelWindowTokens: 200_000, fixedUsed: 14_000 }))
    .toEqual({ effectiveWindow: 1_000_000, effectiveFocus: 986_000 });
  expect(clampBudget({ ...narrator, modelWindowTokens: 200_000, windowTokens: 90_000, fixedUsed: 14_000 }))
    .toEqual({ effectiveWindow: 90_000, effectiveFocus: 76_000 });
  expect(clampBudget({ ...narrator, modelWindowTokens: 8_000, maxOutputTokens: 8_000 })).toEqual({ effectiveWindow: 0, effectiveFocus: 0, clampedTo: 0 });
  expect(clampBudget({ ...narrator, modelWindowTokens: 200_000, maxOutputTokens: 1_000, fixedUsed: 200_000 }).effectiveFocus).toBe(0);
});

it('exposes the six settings routes with four groups, 22 advanced roles, effective source and model reference, and no secrets', async () => {
  const fixture = fixtureWorld();
  const configFile = join(fixture.path, 'config.json');
  writeFileSync(configFile, JSON.stringify({ configVersion: 2, channels: providers, roleTuning: { narrator: { temperature: 0.4 } } }), 'utf8');
  const fetch = vi.fn<ModelFetch>(async () => { throw new Error('Unexpected model traffic'); });
  const runtime = createRuntime({ dataDirectory: fixture.path, fetch });
  const { app } = runtime;
  const put = (route: string, body: unknown) => app.request('/api/settings/' + route, json('PUT', body));
  async function catalog() {
    const response = await app.request('/api/settings/roles');
    const raw = await response.clone().text();
    expect(raw).not.toMatch(/apiKey|fixture-private|WUYU_C3_TEST_KEY_REFERENCE/u);
    return decoded(response, 'GET /api/settings/roles');
  }
  try {
    const empty = await catalog();
    expect(empty.defaults).toBeNull();
    expect(empty.groups.map(({ family, roles }) => [family, roles.length])).toEqual([
      ['front', 8], ['memory', 3], ['companion', 2], ['world', 9],
    ]);
    expect(empty.groups.flatMap(({ roles }) => roles.map(({ role }) => role))).toEqual(AGENT_ROLES);
    expect(empty.groups.every(({ roles }) => roles.every(({ advanced, effective }) => advanced && effective === null))).toBe(true);
    expect(await decoded(await put('defaults', wide), 'PUT /api/settings/defaults')).toEqual(wide);
    expect(await decoded(await put('families/front', narrow), 'PUT /api/settings/families/:family')).toEqual(narrow);
    expect(await decoded(await put('roles/narrator', narrow), 'PUT /api/settings/roles/:role')).toEqual(narrow);
    const current = await catalog();
    const lookup = (role: string) => current.groups.flatMap(({ roles }) => roles).find((item) => item.role === role);
    expect(lookup('narrator')).toMatchObject({
      advanced: true, effective: { channel: 'narrow', model: 'tight', source: 'role' },
      context: { windowTokens: 1_000_000, focusTokens: 1_000_000, modelWindowTokens: 200_000, effectiveWindow: 1_000_000 },
      tuning: { temperature: 0.4 },
    });
    expect(lookup('intent_gate')?.effective?.source).toBe('family');
    expect(lookup('actor.npc')?.effective?.source).toBe('default');

    const context = await decoded(await put('context', { frontPipeline: { safetyTimeoutMs: 42_000 },
      context: { roles: { narrator: { focusTokens: 120_000 } }, lorePool: 600 } }), 'PUT /api/settings/context');
    expect(context).toMatchObject({ frontPipeline: { mode: 'adaptive', safetyTimeoutMs: 42_000 },
      context: { lorePool: 600, roles: { narrator: { focusTokens: 120_000 } } } });
    expect(await decoded(await put('context', { context: { roles: { narrator: { maxOutputTokens: 4096 } } } }), 'PUT /api/settings/context'))
      .toMatchObject({ frontPipeline: { safetyTimeoutMs: 42_000 }, context: { roles: { narrator: { focusTokens: 120_000, maxOutputTokens: 4096 } } } });
    expect(await decoded(await put('context', { frontPipeline: { safetyTimeoutMs: 0 } }), 'PUT /api/settings/context'))
      .toMatchObject({ frontPipeline: { safetyTimeoutMs: 0 } });
    expect(await decoded(await put('concurrency', { concurrency: { perChannelDefault: 75 }, npcLife: { perActorIntervalMin: 1, globalPerHour: null },
      ambient: { locationIntervalMin: 2 }, world: { regionScopes: ['region:dongcang'] } }), 'PUT /api/settings/concurrency'))
      .toMatchObject({ concurrency: { perChannelDefault: 75, backgroundMaxParallel: 16, seasonMaxParallel: 64 },
        npcLife: { perActorIntervalMin: 1, globalPerHour: null }, ambient: { locationIntervalMin: 2 },
        world: { actorTierFloor: 'B', regionScopes: ['region:dongcang'] } });

    expect(await decoded(await put('roles/narrator', null), 'PUT /api/settings/roles/:role')).toBeNull();
    const narrator = (await catalog()).groups[0]!.roles.find(({ role }) => role === 'narrator');
    expect(narrator?.effective?.source).toBe('family');
    await decoded(await put('families/front', null), 'PUT /api/settings/families/:family');
    expect((await catalog()).groups[0]!.roles.find(({ role }) => role === 'narrator')?.effective?.source).toBe('default');

    const before = readFileSync(configFile);
    await rejected(await put('roles/workshop_writer', wide), 400, 'INVALID_REQUEST');
    await rejected(await put('families/unknown', wide), 400, 'INVALID_REQUEST');
    await rejected(await put('defaults', { ...wide, fallback: [{ channel: 'not-configured', model: 'nope' }] }), 400, 'INVALID_SETTINGS');
    await rejected(await put('context', { frontPipeline: { npcIntentMax: 6 } }), 400, 'INVALID_REQUEST');
    await rejected(await put('concurrency', { npcLife: { allowOffline: true } }), 400, 'INVALID_REQUEST');
    await rejected(await app.request('/api/settings/roles', { headers: { Origin: 'https://other.fixture.invalid' } }), 403, 'CROSS_ORIGIN');
    expect(readFileSync(configFile)).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  } finally { runtime.close(); fixture.cleanup(); }
});

it('keeps the old profile write contract and maps a legacy sub-profile to a live V2 role binding', async () => {
  const fixture = fixtureWorld();
  writeFileSync(join(fixture.path, 'config.json'), JSON.stringify({ channels: providers, bindings: { narrator: wide } }), 'utf8');
  const runtime = createRuntime({ dataDirectory: fixture.path, fetch: async () => { throw new Error('Unexpected fetch'); } });
  try {
    const route = '/api/profiles/season_director.historian/binding';
    const body = { channel: 'narrow', model: 'tight' };
    expect(await decoded(await runtime.app.request(route, json('PUT', body)), 'PUT /api/profiles/:id/binding')).toEqual(narrow);
    expect(await decoded(await runtime.app.request(route), 'GET /api/profiles/:id/binding')).toEqual(narrow);
    const result = await decoded(await runtime.app.request('/api/settings/roles'), 'GET /api/settings/roles');
    expect(result.groups[3]!.roles.find(({ role }) => role === 'chronicle.historian')?.effective).toEqual({ ...body, source: 'role' });
    expect(readLocalConfig(fixture.path).defaults).toEqual(wide);
  } finally { runtime.close(); fixture.cleanup(); }
});

it('treats channel size as advisory in turn assembly and reserves the configured output', async () => {
  const fixture = fixtureWorld();
  const fetch = vi.fn<ModelFetch>(async (_url, init) => {
    const body = JSON.parse(String(init.body));
    return body.stream ? prose('归舟与兰舟沿渡口散步。') : frontModelJson(body.response_format?.json_schema.name) ?? new Response(null, { status: 401 });
  });
  const compact = { id: 'tiny', kind: 'openai_compat', baseUrl: 'https://tiny.fixture.invalid/v1',
    models: [{ id: 'chat', contextWindowTokens: 8_000 }] };
  const binding = { channel: 'tiny', model: 'chat', fallback: [] };
  writeFileSync(join(fixture.path, 'config.json'), JSON.stringify({ configVersion: 2, channels: [compact], defaults: binding }), 'utf8');
  const runtime = createRuntime({ dataDirectory: fixture.path, fetch, dev: true });
  try {
    const { app, engine } = runtime;
    const budget = { context: { roles: { narrator: { maxOutputTokens: 1_000, focusTokens: 0 } } } };
    await decoded(await app.request('/api/settings/context', json('PUT', budget)), 'PUT /api/settings/context');
    const { saveId } = engine.createSave({ mode: 'formal', name: '离线窗口测试', character: { ...character, pastLifeRefs: [], talents: [] } });
    const { turnId } = await engine.createTurn(saveId, { headNodeId: engine.getSave(saveId).activeHead!, input: '灯'.repeat(8_000) });
    await engine.waitForTurn(turnId);
    expect(engine.readTurnEvents(turnId).at(-1)?.event).toBe('done');
    const inspector = await decoded(await app.request('/api/inspector/' + turnId), 'GET /api/inspector/:turnId');
    expect(inspector).toMatchObject({
      context: { windowTokens: 1_000_000, fixedUsed: expect.any(Number), effectiveWindow: 999_000, effectiveFocus: 0, maxOutputTokens: 1_000 },
      input: { originalChars: 8_000, usedChars: 8_000 },
    });
    if (!('context' in inspector)) throw new Error('Missing full inspector');
    expect(inspector.context?.fixedUsed).toBeGreaterThan(8_000);
    expect(inspector.uncertainties?.some(note => ['window_clamped_by_model','input_clipped'].includes(note.code)) ?? false).toBe(false);
    const narrator = fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body))).filter(({ stream }) => stream === true);
    expect(narrator).toHaveLength(1);
    expect(narrator[0]).toMatchObject({ model: 'chat', max_completion_tokens: 1_000 });
  } finally { runtime.close(); fixture.cleanup(); }
});

it('respects fallback order even when a model advertises a smaller window', async () => {
  const fetch = vi.fn<ModelFetch>(async (url) => url.startsWith('https://first.')
    ? Response.json({ error: { message: 'offline denied' } }, { status: 401 }) : openaiJson('大窗接续'));
  const channels = ['first', 'tiny', 'roomy'].map((id) => ({
    id, kind: 'openai_compat' as const, baseUrl: 'https://' + id + '.fixture.invalid/v1',
    models: [{ id: 'chat', contextWindowTokens: id === 'tiny' ? 4_000 : 40_000 }],
  }));
  const router = new ModelRouter({ channels, caps: new CapsStore({ overrideFile: false }), fetch,
    defaults: { channel: 'first', model: 'chat', fallback: [{ channel: 'tiny', model: 'chat' }, { channel: 'roomy', model: 'chat' }] },
    context: ContextConfigSchema.parse({ roles: { narrator: { maxOutputTokens: 1_000 } } }),
  });
  const call: ModelCall = { role: 'narrator', messages: [{ kind: 'turn', role: 'user', text: 'a'.repeat(4_000) }],
    maxOutputTokens: 1_000, priority: 0, output: { type: 'text' }, stream: false };
  expect((await router.call(call)).target?.channel).toBe('tiny');
  expect(fetch.mock.calls.map(([url]) => new URL(url).hostname)).toEqual(['first.fixture.invalid', 'tiny.fixture.invalid']);
});
