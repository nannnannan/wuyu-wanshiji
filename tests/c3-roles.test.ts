import { expect, it, vi } from 'vitest';
import { AGENT_FAMILIES, AGENT_ROLES, BudgetCharsSchema, LEGACY_ROLE_ALIAS, ProfileIdSchema, roleForProfile, ROLE_SPECS } from '../packages/shared/src/index.ts';
import type { AgentRole, ChannelWrite } from '../packages/shared/src/index.ts';
import { CapsStore, ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { AttemptRecord, ModelCall, ModelFetch } from '../apps/server/src/infra/router/index.ts';
import { openaiJson } from './router-fixtures.ts';
import { s5, say } from './s5-fixture.ts';
import { prose } from './s6-fixture.ts';

const channel = (id: string, maxConcurrent?: number): ChannelWrite => ({
  id, kind: 'openai_compat', baseUrl: 'https://' + id + '.fixture.invalid/v1',
  ...(maxConcurrent === undefined ? {} : { maxConcurrent }),
});
const target = (channel: string, model = 'test-' + channel) => ({ channel, model });
const binding = (id: string) => ({ ...target(id), fallback: [] });
const call = (role: AgentRole, text = '本地回放'): ModelCall => ({
  role, messages: [{ kind: 'turn', role: 'user', text }], output: { type: 'text' },
  priority: ROLE_SPECS[role].priority, stream: false, maxOutputTokens: ROLE_SPECS[role].defaults.maxOutputTokens,
});
const offlineCaps = () => new CapsStore({ overrideFile: false });

it('registers exactly the r3 roles, groups, scope rules, output and focus defaults, with deprecated profiles only as aliases', () => {
  expect(AGENT_FAMILIES).toEqual({
    front: ['intent_gate', 'probe.lore', 'probe.undercurrent', 'probe.memory', 'steward.scene', 'npc_intent', 'tiandao_judge', 'narrator'],
    memory: ['extractor', 'memory_compactor'], companion: ['npc_companion', 'npc_life'],
    world: ['macro.tiandao', 'macro.region', 'macro.location', 'macro.faction', 'actor.npc',
      'council.cluster', 'council.region', 'council.world', 'chronicle.historian'],
  });
  expect(Object.values(AGENT_FAMILIES).flat()).toEqual(AGENT_ROLES);
  expect(new Set(AGENT_ROLES).size).toBe(21);
  expect(Object.keys(ROLE_SPECS)).toEqual(AGENT_ROLES);
  const tokenTable = [
    [20_000, 320], [300_000, 8_000], [300_000, 8_000], [300_000, 8_000], [150_000, 4_000], [150_000, 2_000],
    [300_000, 4_000], [200_000, 8_000], [100_000, 4_000], [300_000, 8_000], [150_000, 2_000], [150_000, 2_000],
    [500_000, 16_000], [400_000, 16_000], [150_000, 8_000], [200_000, 8_000], [150_000, 8_000],
    [150_000, 8_000], [300_000, 16_000], [400_000, 16_000], [200_000, 16_000],
  ];
  expect(AGENT_ROLES.map((role) => {
    const spec = ROLE_SPECS[role];
    expect(AGENT_FAMILIES[spec.family]).toContain(role);
    expect(spec).toMatchObject({ role, nameZh: expect.stringMatching(/\p{Script=Han}/u), secret: expect.stringMatching(/^(none|unlocked|self|region|full)$/u),
      lane: expect.stringMatching(/^(gate|wait|none)$/u), priority: expect.any(Number), output: expect.any(String),
      purity: { kind: spec.scopeKind, allow: expect.any(Array) }, fallback: expect.any(String) });
    expect(spec.purity.allow.length).toBeGreaterThan(0);
    expect(spec.cachePlan[0]).toBe('BP1');
    expect(ProfileIdSchema.parse(role)).toBe(role);
    return [spec.defaults.focusTokens, spec.defaults.maxOutputTokens];
  })).toEqual(tokenTable);
  expect(LEGACY_ROLE_ALIAS).toEqual({
    season_director: 'family:world', 'season_director.region': 'macro.region', 'season_director.npc_batch': 'actor.npc',
    'season_director.chief': 'council.world', 'season_director.historian': 'chronicle.historian',
    workshop_writer: null, workshop_critic: null,
  });
  for (const id of Object.keys(LEGACY_ROLE_ALIAS)) expect(ProfileIdSchema.parse(id)).toBe(id);
  expect(roleForProfile('season_director', 'chief')).toBe('council.world');
  expect(roleForProfile('season_director', 'season_director.npc_batch')).toBe('actor.npc');
  expect(roleForProfile('season_director.historian')).toBe('chronicle.historian');
  expect(roleForProfile('workshop_writer')).toBeUndefined();
  expect(BudgetCharsSchema.parse(4_000_000)).toBe(4_000_000);
  expect(BudgetCharsSchema.safeParse(4_000_001).success).toBe(false);
  expect(BudgetCharsSchema.safeParse(7_999).success).toBe(false);
});

it('resolves exactly one chain per role, then family, then defaults, and reports the missing-binding hint', async () => {
  const fetch = vi.fn<ModelFetch>(async (url) => url.includes('own.fixture.invalid')
    ? Response.json({ error: { message: 'fixture rejects selected channel' } }, { status: 401 })
    : openaiJson('备用模型接通'));
  const router = new ModelRouter({ fetch, caps: offlineCaps(), channels: ['own', 'backup', 'front', 'general'].map((id) => channel(id)),
    defaults: binding('general'), families: { front: binding('front') },
    roles: { narrator: { ...target('own'), fallback: [target('backup')] } } });
  expect(router.resolveRole('narrator')).toEqual({ chain: [target('own'), target('backup')], source: 'role' });
  expect(router.resolveRole('intent_gate')).toEqual({ chain: [target('front')], source: 'family' });
  expect(router.resolveRole('memory_compactor')).toEqual({ chain: [target('general')], source: 'default' });
  expect((await router.call(call('narrator'))).target?.channel).toBe('backup');
  expect(fetch.mock.calls.map(([url]) => new URL(url).hostname)).toEqual(['own.fixture.invalid', 'backup.fixture.invalid']);

  router.updateSettings({ defaults: null, roles: {}, families: {} });
  expect(() => router.resolveRole('narrator')).toThrow(expect.objectContaining({ kind: 'param', details: { hint: 'no_model_for_role' } }));
  await expect(router.call(call('actor.npc'))).rejects.toMatchObject({ kind: 'param', details: { hint: 'no_model_for_role' } });
});

it('routes all 21 roles with only one default, emitting role, scope and task ID without resolving keys into the receipt', async () => {
  const records: AttemptRecord[] = [];
  const fetch = vi.fn<ModelFetch>(async () => openaiJson('默认模型回答'));
  const router = new ModelRouter({ channels: [{ ...channel('general'), apiKey: 'test-secret-router-only' }],
    defaults: binding('general'), caps: offlineCaps(), fetch, onAttempt: (attempt) => { records.push(attempt); } });
  const results = await Promise.all(AGENT_ROLES.map((role, i) => router.call({
    ...call(role), scope: 'fixture:' + i, taskId: 'task-' + i,
  })));
  expect(results.every(({ target }) => target?.channel === 'general')).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(21);
  expect(records).toEqual(expect.arrayContaining(AGENT_ROLES.map((role, i) =>
    expect.objectContaining({ role, scope: 'fixture:' + i, taskId: 'task-' + i, status: 'ok' }))));
  expect(JSON.stringify({ results, records })).not.toContain('test-secret-router-only');
});

it('takes the conservative fallback from RoleSpec, never from the deprecated telemetry label', async () => {
  const fetch: ModelFetch = async () => Response.json({ error: { message: 'offline failed' } }, { status: 401 });
  const router = new ModelRouter({ channels: [channel('offline')], defaults: binding('offline'), caps: offlineCaps(), fetch });
  expect(ROLE_SPECS.tiandao_judge.fallback).toBe('conservative');
  await expect(router.call({ ...call('tiandao_judge'), profile: 'narrator' })).resolves.toMatchObject({
    degradation: { kind: 'conservative', applyStateChanges: false, replyStyle: 'gentle', reason: 'auth' },
  });
  await expect(router.call({ ...call('narrator'), profile: 'tiandao_judge' })).rejects.toMatchObject({ kind: 'auth' });
});

it('freezes a soften verdict with no authoritative state changes when the actual judge route fails offline', async () => {
  const fetch = vi.fn<ModelFetch>(async (url) => url.startsWith('https://judge.')
    ? Response.json({ error: { message: 'offline judge failure' } }, { status: 401 }) : prose('归舟在渡口停下脚步。'));
  const router = new ModelRouter({ channels: [channel('judge'), channel('story')], caps: offlineCaps(), fetch,
    roles: { tiandao_judge: binding('judge'), narrator: binding('story') } });
  const game = s5({ router });
  try {
    const save = game.save();
    const before = game.engine.getState(save);
    const turn = await say(game.engine, save, '三年后，我回到旧渡。');
    expect(game.engine.getVerdict(turn.userNodeId)).toMatchObject({ intent: 'time_skip', ruling: { verdict: 'not_needed', deltas: [] } });
    expect(game.engine.getState(save).clock.seasonIndex).toBe(before.clock.seasonIndex);
    expect(game.engine.getState(save).player).toEqual(before.player);
    expect(fetch.mock.calls.map(([url]) => new URL(url).hostname)).toEqual(['judge.fixture.invalid', 'story.fixture.invalid']);
  } finally { game.cleanup(); }
});

it('enforces distinct measured per-channel hard caps of 2, 50, and the unconfigured default of 12', async () => {
  const gate = Promise.withResolvers<void>();
  const entered = new Map<string, number>();
  const running = new Map<string, number>();
  const peak = new Map<string, number>();
  const fetch: ModelFetch = async (url) => {
    const id = new URL(url).hostname.split('.')[0]!;
    const active = (running.get(id) ?? 0) + 1;
    running.set(id, active);
    entered.set(id, (entered.get(id) ?? 0) + 1);
    peak.set(id, Math.max(active, peak.get(id) ?? 0));
    await gate.promise;
    running.set(id, running.get(id)! - 1);
    return openaiJson('排队成功');
  };
  // Start above the cap and stop pacing here so the measured peak tests the hard cap, not slow start.
  const channels = [channel('a', 2), channel('b', 50), channel('c')]
    .map((row) => ({ ...row, initialConcurrent: 64, minDispatchGapMs: 0 }));
  const router = new ModelRouter({ fetch, caps: offlineCaps(), channels,
    roles: { narrator: binding('a'), 'probe.lore': binding('b'), 'probe.memory': binding('c') } });
  const pending = ([['narrator', 7], ['probe.lore', 56], ['probe.memory', 38]] as const).flatMap(([role, count]) =>
    Array.from({ length: count }, () => router.call(call(role))));
  try {
    await vi.waitFor(() => expect(Object.fromEntries(entered)).toEqual({ a: 2, b: 50, c: 12 }));
  } finally { gate.resolve(); await Promise.all(pending); }
  expect(Object.fromEntries(entered)).toEqual({ a: 7, b: 56, c: 38 });
  expect(Object.fromEntries(peak)).toEqual({ a: 2, b: 50, c: 12 });
});

it('wakes existing waiters when the floor is raised and drains before starting new ones when the ceiling is lowered', async () => {
  const gates = Array.from({ length: 5 }, () => Promise.withResolvers<void>());
  const started: number[] = [];
  const fetch: ModelFetch = async (_url, init) => {
    const { messages } = JSON.parse(String(init.body)) as { messages: { content: string }[] };
    const id = Number(messages.at(-1)?.content);
    started.push(id);
    await gates[id]!.promise;
    return openaiJson('完成' + id);
  };
  const unpaced = { ...channel('a'), minDispatchGapMs: 0 };
  const router = new ModelRouter({ fetch, caps: offlineCaps(), defaults: binding('a'), channels: [unpaced], concurrency: { perChannelDefault: 1 } });
  const pending = gates.map((_gate, i) => router.call(call('narrator', String(i))));
  try {
    await vi.waitFor(() => expect(started).toEqual([0]));
    router.updateSettings({ concurrency: { perChannelDefault: 3 }, channels: [{ ...unpaced, minConcurrent: 3 }] });
    await vi.waitFor(() => expect(started).toEqual([0, 1, 2]));
    router.updateSettings({ channels: [{ ...unpaced, maxConcurrent: 1 }] });
    gates[0]!.resolve();
    gates[1]!.resolve();
    await Promise.all(pending.slice(0, 2));
    expect(started).toEqual([0, 1, 2]);
    gates[2]!.resolve();
    await vi.waitFor(() => expect(started).toEqual([0, 1, 2, 3]));
    gates[3]!.resolve();
    await vi.waitFor(() => expect(started).toEqual([0, 1, 2, 3, 4]));
  } finally {
    for (const gate of gates) gate.resolve();
    expect((await Promise.all(pending)).map(({ text }) => text)).toEqual(['完成0', '完成1', '完成2', '完成3', '完成4']);
  }
});
