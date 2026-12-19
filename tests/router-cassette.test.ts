import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChannelProbeResponseSchema } from '../packages/shared/src/index.ts';
import { writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import { openaiCompat } from '../apps/server/src/infra/router/adapters/openai-compat.ts';
import { CapsStore, createCassetteFetch, createModelRouter, requestHash } from '../apps/server/src/infra/router/index.ts';
import type { ModelFetch } from '../apps/server/src/infra/router/index.ts';
import { tempDirectory } from './helpers.ts';
import { collect, expectedUsage, openaiFrame, probeFixtureDir, probeSse, sseHeaders, sseResponse, targets, textCall } from './router-fixtures.ts';

const url = 'https://capture.fixture.invalid/chat/completions?b=2&a=1';
const init = { method: 'POST', headers: { authorization: 'Bearer FAKE_API_KEY', 'content-type': 'application/json' }, body: '{"z":[1,2],"a":{"y":2,"x":3}}' };
afterEach(() => { vi.unstubAllEnvs(); });

describe('HTTP cassette transport', () => {
  it('hashes normalized JSON, method, and semantic URL without hashing different auth inputs', () => {
    const reference = requestHash(url, init);
    expect(reference).toMatch(/^[a-f0-9]{64}$/u);
    expect(requestHash('https://capture.fixture.invalid/chat/completions?key=OTHERSECRET&a=1&b=2#opaque', {
      method: 'post', headers: { 'x-api-key': 'OTHERSECRET', 'Content-Type': 'application/json; charset=utf-8' },
      body: '{ "a": { "x": 3, "y": 2 }, "z": [1, 2] }',
    })).toBe(reference);
    expect(requestHash(url, { ...init, body: '{"z":[2,1],"a":{"y":2,"x":3}}' })).not.toBe(reference);
    expect(requestHash(url, { ...init, method: 'PUT' })).not.toBe(reference);
  });

  it('records HTTP status and allowlisted headers only when explicitly enabled and never goes live on replay miss', async () => {
    const temp = tempDirectory();
    try {
      const fetch = vi.fn<ModelFetch>(async () => new Response('fixture busy', { status: 529,
        headers: { 'retry-after': '2', 'set-cookie': 'never saved' } }));
      vi.stubEnv('WUYU_CASSETTE_MODE', undefined);
      vi.stubEnv('WUYU_CASSETTE_DIR', temp.path);
      await expect(createCassetteFetch({ fetch })(url, init)).rejects.toMatchObject({ kind: 'parse' });
      expect(fetch).not.toHaveBeenCalled();
      expect(readdirSync(temp.path)).toEqual([]);
      vi.stubEnv('WUYU_CASSETTE_MODE', 'record');
      const capture = createCassetteFetch({ fetch });
      const recorded = await capture(url, init);
      expect(recorded.status).toBe(529);
      expect(await recorded.text()).toBe('fixture busy');
      await capture.flush();
      const file = join(temp.path, requestHash(url, init) + '.json');
      const stored = JSON.parse(readFileSync(file, 'utf8'));
      expect(stored).toMatchObject({ version: 1, status: 529, headers: { 'retry-after': '2' }, chunks: [expect.any(String)] });
      expect(JSON.stringify(stored)).not.toMatch(/set-cookie|never saved|FAKE_API_KEY|authorization/u);
      const replay = createCassetteFetch({ mode: 'replay', fetch });
      const restored = await replay(url, init);
      expect(restored.status).toBe(529);
      expect(restored.headers.get('retry-after')).toBe('2');
      expect(restored.headers.get('set-cookie')).toBeNull();
      expect(await restored.text()).toBe('fixture busy');
      await expect(replay(url + '&fresh=1', init)).rejects.toMatchObject({ kind: 'parse' });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally { temp.cleanup(); }
  });

  it('captures the full raw SSE bytes even when the terminator CRLF is split across chunks', async () => {
    const temp = tempDirectory();
    try {
      vi.stubEnv('WUYU_CASSETTE_MODE', 'record');
      const capture = createCassetteFetch({ dir: temp.path, fetch: async () => sseResponse(probeSse.openai_compat, [1]) });
      const recorded = await collect(openaiCompat.stream(await capture(url, init)));
      expect(recorded).toContainEqual({ type: 'usage', usage: expectedUsage.openai_compat });
      await capture.flush();
      const offline = createCassetteFetch({ dir: temp.path, mode: 'replay' });
      const response = await offline(url, init);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(Buffer.from(probeSse.openai_compat));
    } finally { temp.cleanup(); }
  });

  it('does not persist responses that echo a credential or streams truncated by user cancellation', async () => {
    const temp = tempDirectory();
    try {
      vi.stubEnv('WUYU_CASSETTE_MODE', 'record');
      const echo = createCassetteFetch({ dir: temp.path, fetch: async () => Response.json({ error: 'FAKE_API_KEY' }, { status: 401 }) });
      await (await echo(url, init)).json();
      expect(readdirSync(temp.path)).toEqual([]);
      const abort = new AbortController();
      const cancelled = vi.fn();
      const recorder = createCassetteFetch({ dir: temp.path, fetch: async () => new Response(new ReadableStream({
        start(stream) { stream.enqueue(Buffer.from(openaiFrame('还在生成'))); },
        cancel: cancelled,
      }), { headers: sseHeaders }) });
      const route = createModelRouter({ fetch: recorder, caps: new CapsStore({ overrideFile: false }) });
      const result = await route.call({ ...textCall, signal: abort.signal }, {
        chain: [targets.openai_compat], onEvent(event) { if (event.type === 'text') abort.abort(); },
      });
      expect(result).toMatchObject({ text: '还在生成', stopReason: 'aborted' });
      expect(cancelled).toHaveBeenCalledTimes(1);
      await recorder.flush();
      expect(readdirSync(temp.path)).toEqual([]);
    } finally { temp.cleanup(); }
  });
});

describe('embedding and channel probing', () => {
  it('normalizes OpenAI and Gemini embeddings and doesn’t send requests for unsupported Claude embeddings', async () => {
    const fetch = vi.fn<ModelFetch>(async (url, init) => {
      expect(init.signal).toBeInstanceOf(AbortSignal);
      const body = JSON.parse(String(init.body));
      if (url.endsWith('/embeddings')) {
        expect(body).toEqual({ model: 'fixture-embed', input: '竹叶' });
        return Response.json({ data: [{ embedding: [0.5, -1, 2] }] });
      }
      expect(url).toBe(targets.gemini.baseUrl + '/models/fixture-embed:embedContent');
      expect(body).toEqual({ model: 'models/fixture-embed', content: { parts: [{ text: '竹叶' }] } });
      return Response.json({ embedding: { values: [1, 0, -0.5] } });
    });
    const router = createModelRouter({ fetch, caps: new CapsStore({ overrideFile: false }) });
    expect(await router.embed('竹叶', { ...targets.openai_compat, model: 'fixture-embed' })).toEqual([0.5, -1, 2]);
    expect(await router.embed('竹叶', { ...targets.gemini, model: 'models/fixture-embed' })).toEqual([1, 0, -0.5]);
    await expect(router.embed('竹叶', targets.anthropic)).rejects.toMatchObject({ kind: 'param' });
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockResolvedValueOnce(Response.json({ data: [{ embedding: ['not a number'] }] }));
    await expect(router.embed('竹叶', targets.openai_compat)).rejects.toMatchObject({ kind: 'parse' });
  });

  it('probes all fixture providers without network and persists only basic validated capabilities, never credentials', async () => {
    const temp = tempDirectory();
    try {
      const underlying = vi.fn(async () => { throw new Error('network disabled'); });
      const overrideFile = join(temp.path, 'overrides.json');
      const router = createModelRouter({ caps: new CapsStore({ overrideFile }),
        fetch: createCassetteFetch({ dir: probeFixtureDir, mode: 'replay', fetch: underlying }) });
      for (const target of Object.values(targets)) {
        const probe = await router.probeChannel({ ...target, apiKey: 'KEY_SHOULD_NEVER_BE_OUTPUT' });
        expect(ChannelProbeResponseSchema.safeParse(probe).success).toBe(true);
        expect(probe.caps.jsonMode).toBe(target.kind === 'anthropic' ? 'tools' : 'schema');
        expect(probe.cacheProbe).toEqual({ supported: true, readTokens: expectedUsage[target.kind].cacheReadTokens,
          writeTokens: expectedUsage[target.kind].cacheWriteTokens });
        expect(JSON.stringify(probe)).not.toContain('KEY_SHOULD_NEVER_BE_OUTPUT');
        expect(new CapsStore({ overrideFile }).resolve(target).tools).toBe(true);
      }
      expect(readFileSync(overrideFile, 'utf8')).not.toContain('KEY_SHOULD_NEVER_BE_OUTPUT');
      expect(underlying).not.toHaveBeenCalled();
      expect(router.refusalStats('narrator').total).toBe(0);
    } finally { temp.cleanup(); }
  });

  it('repeats a stable cache prefix and reports observed read/write counts instead of claiming capability from the table', async () => {
    let cacheRequests = 0;
    const bodies: string[] = [];
    const fetch = vi.fn<ModelFetch>(async (_url, init) => {
      const body = JSON.parse(String(init.body));
      expect(body.max_tokens).toBe(64_000);
      if (body.system?.length) {
        expect(body.system[0]).toMatchObject({ cache_control: { type: 'ephemeral' } });
        bodies.push(String(init.body));
        const write = cacheRequests++ === 0;
        const trace = probeSse.anthropic.replace(
          '"cache_read_input_tokens":1024,"cache_creation_input_tokens":384',
          '"cache_read_input_tokens":' + (write ? 0 : 1024) + ',"cache_creation_input_tokens":' + (write ? 1024 : 0),
        );
        return sseResponse(trace);
      }
      if (body.stream) return sseResponse(probeSse.anthropic.replace('"cache_read_input_tokens":1024,"cache_creation_input_tokens":384',
        '"cache_read_input_tokens":0,"cache_creation_input_tokens":0'));
      return Response.json({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'probe_result', input: { ok: true } }] });
    });
    const router = createModelRouter({ fetch, caps: new CapsStore({ overrideFile: false }) });
    expect((await router.probeChannel(targets.anthropic)).cacheProbe).toEqual({ supported: false, readTokens: 0, writeTokens: 0 });
    expect((await router.probeChannel(targets.anthropic, { cache: true })).cacheProbe).toEqual({ supported: true, readTokens: 1024, writeTokens: 1024 });
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toBe(bodies[1]);
  });

  it('does not expose partial reply text or echoed credentials even in probe errors', async () => {
    const key = 'SYNTHETIC_KEY_REFLECTED_IN_BROKEN_SSE';
    const fetch: ModelFetch = async () => sseResponse(openaiFrame(key) + 'data: not-JSON\n\n');
    const router = createModelRouter({ fetch, caps: new CapsStore({ overrideFile: false }) });
    await expect(router.probeChannel({ ...targets.openai_compat, apiKey: key })).rejects.toMatchObject({ kind: 'parse', details: {} });
    const failure = await router.probeChannel({ ...targets.openai_compat, apiKey: key }).catch((error: unknown) => error);
    expect(JSON.stringify(failure)).not.toMatch(/partial|SYNTHETIC_KEY_REFLECTED/u);
  });
});

function runCli(args: string[], mockedFetch: string, env: NodeJS.ProcessEnv = {}) {
  const hook = 'data:text/javascript;base64,' + Buffer.from(mockedFetch).toString('base64');
  return spawnSync(process.execPath, ['--import', hook, join(WORKSPACE_ROOT, 'apps', 'server', 'src', 'cli', 'router-probe.ts'), ...args],
    { cwd: WORKSPACE_ROOT, env: { ...process.env, WUYU_CASSETTE_MODE: '', WUYU_CASSETTE_DIR: '', ...env },
      encoding: 'utf8', shell: false, timeout: 10_000 });
}

it('runs the CLI with explicit cassette and no network even if recording was enabled externally', () => {
  const result = runCli(['--cassette', probeFixtureDir], 'globalThis.fetch = () => { throw new Error("unexpected network"); };',
    { WUYU_CASSETTE_MODE: 'record' });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ ok: true, mode: 'replay', results: [
    { channel: 'openai' }, { channel: 'gemini' }, { channel: 'anthropic' },
  ] });
});

it('selects --channel from local config and never prints the selected key or raw gateway error', () => {
  const temp = tempDirectory();
  try {
    const key = 'FAKE_CLI_SECRET_DO_NOT_PRINT';
    writeLocalConfig({ channels: [{ id: 'local', kind: 'openai_compat', models: ['fixture'], apiKey: key,
      baseUrl: 'https://local.fixture.invalid/v1' }] }, temp.path);
    const mocked = 'globalThis.fetch = (url, init) => { const got = new Headers(init.headers).get("authorization");'
      + 'if (url !== "https://local.fixture.invalid/v1/chat/completions" || got !== "Bearer ' + key + '") process.exit(8);'
      + 'return Promise.resolve(Response.json({error:{message:"gateway echoed "+got}},{status:401}));};';
    const result = runCli(['--channel', 'local'], mocked, { WUYU_DATA_DIR: temp.path });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('auth');
    expect(result.stderr + result.stdout).not.toMatch(/FAKE_CLI_SECRET_DO_NOT_PRINT|gateway echoed/u);
  } finally { temp.cleanup(); }
});
