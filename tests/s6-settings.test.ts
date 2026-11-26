import { expect, it, vi } from 'vitest';
import { createApp } from '../apps/server/src/api/app/index.ts';
import type { StoryRoutes } from '../apps/server/src/api/app/index.ts';
import { DEFAULT_PORT, serverPort, SERVER_HOST } from '../apps/server/src/api/listen/index.ts';
import { readRouterSettings, writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { openWorldMasterReadonly } from '../apps/server/src/infra/db/read/index.ts';
import { CapsStore, ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { ModelFetch } from '../apps/server/src/infra/router/index.ts';
import { npcId, privateText } from './helpers.ts';
import { decoded, fixtureChat, fixtureUrl, fixtureWorld, json, modelJson, prose, rejected } from './s6-fixture.ts';

const secret = 's6-test-key-only-for-request-header';
const otherSecret = 'second-offline-test-key';
const reference = 'env:WUYU_S6_FIXTURE_ONLY_TOKEN';
const origin = 'http://127.0.0.1:3721';
const baseChannel = { kind: 'openai_compat' as const, baseUrl: fixtureUrl, models: [fixtureChat] };

function setup(fetch: ModelFetch) {
  const fixture = fixtureWorld();
  writeLocalConfig({ channels: [
    { id: 'private', ...baseChannel, apiKey: secret }, { id: 'reference', ...baseChannel, apiKeyRef: reference },
  ], bindings: { narrator: { channel: 'private', model: fixtureChat } } }, fixture.path);
  const world = openWorldMasterReadonly(fixture.file);
  const stop = new AbortController();
  const router = new ModelRouter({ ...readRouterSettings(fixture.path), caps: new CapsStore({ overrideFile: false }), fetch });
  // Settings and public lore do not depend on any game or database writer methods.
  const story = new Proxy({} as StoryRoutes, { get() { throw new Error('Unexpected story call'); } });
  const app = createApp({ dataDirectory: fixture.path, world, signal: stop.signal, router, story, dev: false,
    turnStream: () => { throw new Error('Unexpected turn stream'); },
    globalStream: () => { throw new Error('Unexpected global stream'); }, storyError: () => undefined });
  return { app, router, data: fixture.path, close() { stop.abort(); world.close(); fixture.cleanup(); } };
}

it('preserves both credential kinds on omission, keeps probes private, and rebinds the running router', async () => {
  vi.stubEnv('WUYU_S6_FIXTURE_ONLY_TOKEN', otherSecret);
  const fetch = vi.fn<ModelFetch>(async (_url, init) => {
    const bearer = new Headers(init.headers).get('authorization');
    if (bearer === 'Bearer wrong-key') return Response.json({ error: { message: 'upstream reflected wrong-key and ' + secret } }, { status: 401 });
    const body = JSON.parse(String(init.body)) as { model: string; tools?: unknown; stream?: boolean };
    if (body.stream) return prose('通道就绪');
    if (body.tools) return Response.json({ error: { param: 'tools', code: 'unsupported_parameter', message: 'unsupported parameter tools' } }, { status: 400 });
    return modelJson({ ok: true });
  });
  const fixture = setup(fetch);
  const { app, router } = fixture;
  try {
    const channels = await decoded(await app.request('/api/settings/channels'), 'GET /api/settings/channels');
    expect(channels.every((channel) => !('apiKey' in channel) && !('apiKeyRef' in channel))).toBe(true);
    const changed = channels.map((channel) => ({ ...channel, name: 'Offline fixture ' + channel.id }));
    const saved = await app.request(origin + '/api/settings/channels', json('PUT', changed, { Origin: origin, 'Sec-Fetch-Site': 'same-origin' }));
    expect(await decoded(saved, 'PUT /api/settings/channels')).toEqual(changed);
    const persisted = readRouterSettings(fixture.data);
    expect(persisted.channels.find(({ id }) => id === 'private')?.apiKey).toBe(secret);
    expect(persisted.channels.find(({ id }) => id === 'reference')?.apiKeyRef).toBe(reference);

    const probe = await app.request('/api/channels/reference/probe', { method: 'POST' });
    expect(await probe.clone().text()).not.toMatch(/s6-test-key|second-offline-test-key|WUYU_S6_FIXTURE_ONLY_TOKEN/u);
    expect((await decoded(probe, 'POST /api/channels/:id/probe')).cacheProbe.supported).toBe(false);
    expect(fetch.mock.calls.every(([, init]) => new Headers(init.headers).get('authorization') === 'Bearer ' + otherSecret)).toBe(true);

    const binding = { channel: 'reference', model: fixtureChat, fallback: [] };
    const bound = await app.request('/api/profiles/narrator/binding', json('PUT', binding));
    expect(await decoded(bound, 'PUT /api/profiles/:id/binding')).toEqual(binding);
    expect(await decoded(await app.request('/api/profiles/narrator/binding'), 'GET /api/profiles/:id/binding')).toEqual(binding);
    await router.call({ profile: 'narrator', priority: 0, stream: true, maxOutputTokens: 24,
      messages: [{ kind: 'turn', role: 'user', text: 'fixture' }], output: { type: 'text' } });
    expect(new Headers(fetch.mock.calls.at(-1)?.[1].headers).get('authorization')).toBe('Bearer ' + otherSecret);
    await rejected(await app.request('/api/profiles/narrator/binding', json('PUT', { ...binding, channel: 'absent' })), 400, 'INVALID_SETTINGS');
    await rejected(await app.request('/api/settings/channels', json('PUT', [...changed, changed[0]])), 400, 'INVALID_SETTINGS');

    const wrong = changed.map((channel) => channel.id === 'private' ? { ...channel, apiKey: 'wrong-key' } : channel);
    expect(await decoded(await app.request('/api/settings/channels', json('PUT', wrong)), 'PUT /api/settings/channels')).toEqual(changed);
    const failed = await rejected(await app.request('/api/channels/private/probe', { method: 'POST' }), 502, 'UPSTREAM_AUTH');
    expect(JSON.stringify(failed)).not.toMatch(/wrong-key|reflected|s6-test-key/u);
  } finally { fixture.close(); vi.unstubAllEnvs(); }
});

it('blocks cross-origin reads and mutations before config or probe work and rejects malformed JSON', async () => {
  const fetch = vi.fn<ModelFetch>(async () => { throw new Error(secret); });
  const fixture = setup(fetch);
  const { app } = fixture;
  try {
    const external = 'https://external.fixture.invalid';
    const before = readRouterSettings(fixture.data);
    const badWrite = json('PUT', [], { Origin: external });
    await rejected(await app.request(origin + '/api/settings/channels', badWrite), 403, 'CROSS_ORIGIN');
    await rejected(await app.request(origin + '/api/settings/channels', { headers: { 'Sec-Fetch-Site': 'cross-site' } }), 403, 'CROSS_ORIGIN');
    await rejected(await app.request(origin + '/api/channels/private/probe', {
      method: 'POST', headers: { Origin: 'http://127.0.0.1:3722' },
    }), 403, 'CROSS_ORIGIN');
    await rejected(await app.request(external + '/api/settings/channels'), 403, 'CROSS_ORIGIN');
    await rejected(await app.request(origin + '/api/settings/channels', { headers: { Host: 'rebound.fixture.invalid' } }), 403, 'CROSS_ORIGIN');
    await rejected(await app.request(origin + '/api/events', { headers: { Origin: 'null' } }), 403, 'CROSS_ORIGIN');
    await rejected(await app.request(origin + '/api/settings/channels', { method: 'PUT', body: '[]' }), 400, 'INVALID_REQUEST');
    await rejected(await app.request(origin + '/api/settings/channels', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{not json',
    }), 400, 'INVALID_REQUEST');
    await rejected(await app.request('/api/profiles/not_a_profile/binding'), 400, 'INVALID_REQUEST');
    expect(readRouterSettings(fixture.data)).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  } finally { fixture.close(); }
});

it('does not mix old and new channel settings inside an in-flight failover', async () => {
  vi.stubEnv('WUYU_S6_FIXTURE_ONLY_TOKEN', otherSecret);
  let pendingError: (response: Response) => void = () => {};
  const nextUrl = 'https://updated.fixture.invalid/v1';
  const fetch = vi.fn<ModelFetch>((_url, init) => {
    if (new Headers(init.headers).get('authorization') === 'Bearer ' + secret) {
      return new Promise((resolve) => { pendingError = resolve; });
    }
    return Promise.resolve(prose('离线可用'));
  });
  const fixture = setup(fetch);
  const { app, router } = fixture;
  const stop = new AbortController();
  const call = () => router.call({ profile: 'narrator', priority: 0, stream: true, maxOutputTokens: 24,
    messages: [{ kind: 'turn', role: 'user', text: 'fixture' }], output: { type: 'text' }, signal: stop.signal });
  try {
    const fallback = { channel: 'reference', model: fixtureChat };
    await decoded(await app.request('/api/profiles/narrator/binding', json('PUT', {
      channel: 'private', model: fixtureChat, fallback: [fallback],
    })), 'PUT /api/profiles/:id/binding');
    const first = call();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await decoded(await app.request('/api/settings/channels', json('PUT', [
      { id: 'private', ...baseChannel, baseUrl: nextUrl, apiKey: 'new-channel-key' },
      { id: 'reference', ...baseChannel, baseUrl: nextUrl, apiKey: 'new-fallback-key' },
    ])), 'PUT /api/settings/channels');
    pendingError(Response.json({ error: { message: 'offline failure' } }, { status: 401 }));
    expect((await first).target?.channel).toBe('reference');
    expect(fetch.mock.calls[1]?.[0]).toBe(fixtureUrl + '/chat/completions');
    expect(new Headers(fetch.mock.calls[1]?.[1].headers).get('authorization')).toBe('Bearer ' + otherSecret);
    expect((await call()).target?.channel).toBe('private');
    expect(fetch.mock.calls[2]?.[0]).toBe(nextUrl + '/chat/completions');
    expect(new Headers(fetch.mock.calls[2]?.[1].headers).get('authorization')).toBe('Bearer new-channel-key');
  } finally { stop.abort(); fixture.close(); vi.unstubAllEnvs(); }
});

it('projects public lore, runs filters against the existing DAO, and hides dev endpoints in production', async () => {
  const fixture = setup(async () => { throw new Error('Unexpected external traffic'); });
  const { app } = fixture;
  try {
    expect(await decoded(await app.request('/api/health'), 'GET /api/health')).toMatchObject({ ok: true, loreRevision: 1 });
    const lore = await app.request('/api/lore/' + npcId);
    expect(await lore.clone().text()).not.toContain(privateText);
    expect(await decoded(lore, 'GET /api/lore/:id')).toMatchObject({ id: npcId, title: '兰舟' });
    const search = (query: string, filters?: object) => app.request('/api/lore/search', json('POST', { query, filters }));
    expect(await decoded(await search('兰舟'), 'POST /api/lore/search')).toMatchObject([{ id: npcId, hits: [{ channel: 'keyword' }] }]);
    expect(await decoded(await search('玲珑塔'), 'POST /api/lore/search')).toMatchObject([{ id: npcId, hits: [{ channel: 'fts' }] }]);
    expect(await decoded(await search('玲珑塔', { regions: ['xihuang'] }), 'POST /api/lore/search')).toEqual([]);
    expect(await decoded(await search(privateText), 'POST /api/lore/search')).toEqual([]);
    await rejected(await app.request('/debug'), 404, 'NOT_FOUND');
    await rejected(await app.request('/api/inspector/offline?diff=other'), 404, 'NOT_FOUND');
    expect((await app.request('/api/events', { method: 'HEAD' })).status).toBe(204);
  } finally { fixture.close(); }
});

it('selects a loopback-only address and validates the environment override', () => {
  expect(SERVER_HOST).toBe('127.0.0.1');
  expect(serverPort({})).toBe(DEFAULT_PORT);
  expect(serverPort({ WUYU_PORT: '8777', PORT: '8111' })).toBe(8777);
  expect(serverPort({ PORT: '8111' })).toBe(8111);
  for (const invalid of ['-1', '0', 'abc', '0.0.0.0', '65536']) expect(() => serverPort({ WUYU_PORT: invalid })).toThrow();
});
