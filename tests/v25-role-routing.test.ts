import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGENT_ROLES } from '../packages/shared/src/index.ts';
import { createApp } from '../apps/server/src/api/app/index.ts';
import type { StoryRoutes } from '../apps/server/src/api/app/index.ts';
import { readLocalConfig, readRouterSettings, writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { openWorldMasterReadonly } from '../apps/server/src/infra/db/read/index.ts';
import { CapsStore, ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { ModelFetch } from '../apps/server/src/infra/router/index.ts';
import { decoded, fixtureWorld, json, modelJson, prose, rejected } from './s6-fixture.ts';

const plainSecret = 'sk-role-routing-private-secret-01';
const writerSecret = 'sk-writer-anthropic-secret-02';
const embedSecretRef = 'env:WUYU_V25_EMBED_TOKEN';
const embedResolvedSecret = 'sk-resolved-embed-env-03';

const channels = [
  {
    id: 'shared-gw',
    kind: 'openai_compat' as const,
    name: '共享主网关',
    baseUrl: 'https://shared.fixture.invalid/v1',
    apiKey: plainSecret,
    models: [
      { id: 'deepseek-v3', contextWindowTokens: 128_000 },
      { id: 'Qwen/Qwen3-Embedding-8B', dimensions: 4096 },
      'Qwen/Qwen3-Reranker-8B',
    ],
  },
  {
    id: 'writer-claude',
    kind: 'anthropic' as const,
    name: '主笔专线',
    baseUrl: 'https://claude.fixture.invalid/v1',
    apiKey: writerSecret,
    models: [{ id: 'claude-sonnet-4-6', contextWindowTokens: 200_000 }],
  },
  {
    id: 'judge-gemini',
    kind: 'gemini' as const,
    name: '天道推演专线',
    baseUrl: 'https://gemini.fixture.invalid/v1beta',
    apiKey: 'sk-gemini-judge-04',
    models: [{ id: 'gemini-2.5-pro', contextWindowTokens: 1_000_000 }],
  },
  {
    id: 'vec-dedicated',
    kind: 'openai_compat' as const,
    name: '向量重排专线',
    baseUrl: 'https://vec.fixture.invalid/v1',
    apiKeyRef: embedSecretRef,
    models: [
      { id: 'Qwen/Qwen3-Embedding-8B', dimensions: 4096 },
      'Qwen/Qwen3-Reranker-8B',
    ],
  },
];

function createTestHarness(fetch: ModelFetch) {
  const fixture = fixtureWorld();
  writeLocalConfig({
    configVersion: 2,
    channels,
    defaults: { channel: 'shared-gw', model: 'deepseek-v3', fallback: [] },
  }, fixture.path);
  const world = openWorldMasterReadonly(fixture.file);
  const stop = new AbortController();
  const router = new ModelRouter({
    ...readRouterSettings(fixture.path),
    caps: new CapsStore({ overrideFile: false }),
    fetch,
  });
  const story = new Proxy({} as StoryRoutes, {
    get() { throw new Error('Unexpected story engine call'); },
  });
  const app = createApp({
    dataDirectory: fixture.path,
    world,
    signal: stop.signal,
    router,
    story,
    dev: false,
    turnStream: () => { throw new Error('Unexpected turn stream'); },
    globalStream: () => { throw new Error('Unexpected global stream'); },
    storyError: () => undefined,
  });
  return {
    app,
    router,
    dataDir: fixture.path,
    configFile: join(fixture.path, 'config.json'),
    close() {
      stop.abort();
      world.close();
      fixture.cleanup();
    },
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Feature 1: Per-role independent API / model / parameter routing endpoints', () => {
  it('redacts all raw apiKey and apiKeyRef secrets on GET while projecting default inheritance across all 22 roles and services', async () => {
    vi.stubEnv('WUYU_V25_EMBED_TOKEN', embedResolvedSecret);
    const harness = createTestHarness(async () => { throw new Error('No network traffic on GET'); });
    try {
      const res = await harness.app.request('/api/settings/role-routing');
      const rawText = await res.clone().text();
      expect(rawText).not.toContain(plainSecret);
      expect(rawText).not.toContain(writerSecret);
      expect(rawText).not.toContain(embedSecretRef);
      expect(rawText).not.toContain(embedResolvedSecret);
      expect(rawText).not.toContain('"apiKey"');
      expect(rawText).not.toContain('"apiKeyRef"');

      const snapshot = await decoded(res, 'GET /api/settings/role-routing');
      expect(snapshot.channels.map((ch) => ({
        id: ch.id, hasCredential: ch.hasCredential, credentialSource: ch.credentialSource,
      }))).toEqual([
        { id: 'shared-gw', hasCredential: true, credentialSource: 'inline' },
        { id: 'writer-claude', hasCredential: true, credentialSource: 'inline' },
        { id: 'judge-gemini', hasCredential: true, credentialSource: 'inline' },
        { id: 'vec-dedicated', hasCredential: true, credentialSource: 'env_ref' },
      ]);

      expect(snapshot.roles.map((r) => r.role)).toEqual(AGENT_ROLES);
      for (const entry of snapshot.roles) {
        expect(entry.binding).toBeNull();
        expect(entry.effective).toEqual({
          channel: 'shared-gw',
          kind: 'openai_compat',
          model: 'deepseek-v3',
          fallback: [],
          source: 'default',
        });
      }
      expect(snapshot.roles.find((r) => r.role === 'narrator')?.aliases).toEqual(['main_writer']);
      expect(snapshot.roles.find((r) => r.role === 'tiandao_judge')?.aliases).toEqual(['judge']);
      expect(snapshot.roles.find((r) => r.role === 'steward.scene')?.aliases).toEqual(['steward']);
      expect(snapshot.families.find((f) => f.family === 'world')?.aliases).toEqual(['season_sim']);

      // Embedding and reranker inherit the default channel when it offers compatible models.
      expect(snapshot.services.embedding.effective).toMatchObject({
        channel: 'shared-gw',
        kind: 'openai_compat',
        model: 'Qwen/Qwen3-Embedding-8B',
        source: 'default',
        dimensions: 4096,
        sendDimensions: false,
      });
      expect(snapshot.services.reranker.effective).toMatchObject({
        channel: 'shared-gw',
        kind: 'openai_compat',
        model: 'Qwen/Qwen3-Reranker-8B',
        source: 'default',
      });
    } finally {
      harness.close();
    }
  });

  it('applies PATCH/PUT per-role overrides, persists atomically to config.json, and hot-reloads the live ModelRouter without restart', async () => {
    vi.stubEnv('WUYU_V25_EMBED_TOKEN', embedResolvedSecret);
    const seenRequests: Array<{ url: string; auth: string | null; googKey: string | null; body: Record<string, unknown> }> = [];
    const fetch = vi.fn<ModelFetch>(async (url, init) => {
      const headers = new Headers(init.headers);
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      seenRequests.push({
        url,
        auth: headers.get('authorization'),
        googKey: headers.get('x-goog-api-key'),
        body,
      });
      if (url.endsWith('/embeddings')) {
        return Response.json({ data: [{ index: 0, embedding: [0.6, 0.8] }] });
      }
      if (url.endsWith('/rerank')) {
        return Response.json({ results: [{ index: 0, relevance_score: 0.92 }] });
      }
      if (url.includes('claude.fixture.invalid')) {
        return Response.json({
          content: [{ type: 'text', text: '春潮带雨晚来急，野渡无人舟自横。' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 30, output_tokens: 16 },
        });
      }
      if (url.includes('gemini.fixture.invalid')) {
        return Response.json({
          candidates: [{ content: { parts: [{ text: '天道允准' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 8 },
        });
      }
      if (body.stream) return prose('默认通道应答');
      return modelJson({ ok: true });
    });

    const harness = createTestHarness(fetch);
    try {
      // 1. Batch PATCH using both canonical role names and aliases + services
      const patchRes = await harness.app.request('/api/settings/role-routing', json('PATCH', {
        families: {
          season_sim: { channel: 'judge-gemini', model: 'gemini-2.5-pro', fallback: [] },
        },
        roles: {
          main_writer: {
            binding: {
              channel: 'writer-claude',
              model: 'claude-sonnet-4-6',
              fallback: [{ channel: 'shared-gw', model: 'deepseek-v3' }],
            },
            tuning: { temperature: 0.85, topP: 0.92 },
            context: { focusTokens: 160_000, maxOutputTokens: 6_000 },
          },
          judge: {
            binding: { channel: 'judge-gemini', model: 'gemini-2.5-pro', fallback: [] },
            tuning: { temperature: 0.15, thinking: 'high', topK: 32 },
          },
          npc_life: {
            tuning: { enabled: false },
          },
        },
        services: {
          embedding: {
            binding: { channel: 'vec-dedicated', model: 'Qwen/Qwen3-Embedding-8B' },
            dimensions: 4096,
            sendDimensions: false,
            timeoutMs: 2_200,
          },
          reranker: {
            binding: { channel: 'vec-dedicated', model: 'Qwen/Qwen3-Reranker-8B' },
            topK: 12,
            timeoutMs: 1_800,
          },
        },
      }));
      const updated = await decoded(patchRes, 'PATCH /api/settings/role-routing');
      const roleOf = (id: string) => updated.roles.find((r) => r.role === id)!;

      expect(roleOf('narrator').effective).toEqual({
        channel: 'writer-claude',
        kind: 'anthropic',
        model: 'claude-sonnet-4-6',
        fallback: [{ channel: 'shared-gw', model: 'deepseek-v3' }],
        source: 'role',
      });
      expect(roleOf('narrator').tuning).toEqual({ temperature: 0.85, topP: 0.92 });
      expect(roleOf('narrator').context).toMatchObject({ focusTokens: 160_000, maxOutputTokens: 6_000 });
      expect(roleOf('tiandao_judge').effective?.channel).toBe('judge-gemini');
      expect(roleOf('macro.region').effective).toEqual({
        channel: 'judge-gemini',
        kind: 'gemini',
        model: 'gemini-2.5-pro',
        fallback: [],
        source: 'family',
      });
      expect(roleOf('extractor').effective?.source).toBe('default');
      expect(roleOf('npc_life').tuning).toEqual({ enabled: false });
      expect(updated.services.embedding.effective).toMatchObject({
        channel: 'vec-dedicated',
        model: 'Qwen/Qwen3-Embedding-8B',
        source: 'service',
        timeoutMs: 2_200,
      });
      expect(updated.services.reranker.effective).toMatchObject({
        channel: 'vec-dedicated',
        model: 'Qwen/Qwen3-Reranker-8B',
        source: 'service',
        topK: 12,
      });

      // 2. Single-target PATCH on /api/settings/role-routing/:target
      const singleRes = await harness.app.request('/api/settings/role-routing/steward', json('PATCH', {
        binding: { channel: 'judge-gemini', model: 'gemini-2.5-flash', fallback: [] },
        tuning: { temperature: 0.5 },
      }));
      const afterSingle = await decoded(singleRes, 'PATCH /api/settings/role-routing/:target');
      expect(afterSingle.roles.find((r) => r.role === 'steward.scene')?.effective).toMatchObject({
        channel: 'judge-gemini',
        model: 'gemini-2.5-flash',
        source: 'role',
      });

      // 3. Verify atomic persistence on disk preserves secrets
      const diskConfig = readLocalConfig(harness.dataDir);
      expect(diskConfig.channels.find((c) => c.id === 'shared-gw')?.apiKey).toBe(plainSecret);
      expect(diskConfig.channels.find((c) => c.id === 'vec-dedicated')?.apiKeyRef).toBe(embedSecretRef);
      expect(diskConfig.roles.narrator?.channel).toBe('writer-claude');

      // 4. Verify live ModelRouter hot-reload without restarting server
      const writerOut = await harness.router.call({
        role: 'narrator',
        priority: 0,
        stream: false,
        maxOutputTokens: 10_000,
        messages: [{ kind: 'turn', role: 'user', text: '向渡口望去' }],
        output: { type: 'text' },
      });
      expect(writerOut.target).toEqual({ channel: 'writer-claude', kind: 'anthropic', model: 'claude-sonnet-4-6' });
      expect(seenRequests.at(-1)?.url).toBe('https://claude.fixture.invalid/v1/messages');
      // maxOutputTokens clamped to narrator override 6000, temperature 0.85 applied
      expect(seenRequests.at(-1)?.body).toMatchObject({ max_tokens: 6_000, temperature: 0.85 });

      const judgeOut = await harness.router.call({
        role: 'tiandao_judge',
        priority: 0,
        stream: false,
        maxOutputTokens: 1024,
        messages: [{ kind: 'turn', role: 'user', text: '裁定此招' }],
        output: { type: 'text' },
      });
      expect(judgeOut.target).toEqual({ channel: 'judge-gemini', kind: 'gemini', model: 'gemini-2.5-pro' });
      expect(seenRequests.at(-1)?.googKey).toBe('sk-gemini-judge-04');
      expect(seenRequests.at(-1)?.body.generationConfig).toMatchObject({
        temperature: 0.15,
        topK: 32,
        thinkingConfig: { thinkingBudget: 4096 },
      });

      const embedTarget = harness.router.embeddingTarget('Qwen/Qwen3-Embedding-8B');
      expect(embedTarget?.channel).toBe('vec-dedicated');
      await harness.router.embed('青石桥头', embedTarget!);
      expect(seenRequests.at(-1)?.url).toBe('https://vec.fixture.invalid/v1/embeddings');
      expect(seenRequests.at(-1)?.auth).toBe('Bearer ' + embedResolvedSecret);

      const rerankTarget = harness.router.rerankTarget();
      expect(rerankTarget?.channel).toBe('vec-dedicated');
      await harness.router.rerank('寻人', ['兰舟在渡口'], rerankTarget!);
      expect(seenRequests.at(-1)?.url).toBe('https://vec.fixture.invalid/v1/rerank');

      // 5. Selective reset & full reset
      const resetSome = await decoded(
        await harness.app.request('/api/settings/role-routing/reset', json('POST', { targets: ['judge', 'embedding'] })),
        'POST /api/settings/role-routing/reset',
      );
      expect(resetSome.roles.find((r) => r.role === 'tiandao_judge')?.effective?.source).toBe('default');
      expect(resetSome.roles.find((r) => r.role === 'narrator')?.effective?.source).toBe('role');
      expect(resetSome.services.embedding.effective?.source).toBe('default');

      const resetAll = await decoded(
        await harness.app.request('/api/settings/role-routing/reset', json('POST', {})),
        'POST /api/settings/role-routing/reset',
      );
      expect(resetAll.roles.every((r) => r.binding === null && r.effective?.source === 'default')).toBe(true);
      expect(resetAll.families.every((f) => f.binding === null)).toBe(true);
      expect(resetAll.services.embedding.config).toEqual({});
      expect(resetAll.services.reranker.config).toEqual({});
    } finally {
      harness.close();
    }
  });

  it('supports non-mutating POST /validate dry-runs and rejects invalid channels, roles, capabilities, and model names', async () => {
    const harness = createTestHarness(async () => { throw new Error('Unexpected network call'); });
    try {
      const beforeBytes = readFileSync(harness.configFile, 'utf8');

      // Dry-run validate succeeds without touching disk or live router
      const dryRun = await decoded(
        await harness.app.request('/api/settings/role-routing/validate', json('POST', {
          roles: { narrator: { binding: { channel: 'writer-claude', model: 'claude-sonnet-4-6', fallback: [] } } },
        })),
        'POST /api/settings/role-routing/validate',
      );
      expect(dryRun.valid).toBe(true);
      expect(dryRun.routing.roles.find((r) => r.role === 'narrator')?.effective?.channel).toBe('writer-claude');
      expect(readFileSync(harness.configFile, 'utf8')).toBe(beforeBytes);
      expect(harness.router.resolveRole('narrator').chain[0]?.channel).toBe('shared-gw');

      // Rejections: unknown channel, wrong provider capability for embedding/reranker, unknown role, disabling mandatory role, padded model name
      await rejected(
        await harness.app.request('/api/settings/role-routing', json('PATCH', {
          roles: { narrator: { binding: { channel: 'non-existent-channel', model: 'gpt-4o' } } },
        })),
        400,
        'INVALID_SETTINGS',
      );
      await rejected(
        await harness.app.request('/api/settings/role-routing', json('PATCH', {
          services: { embedding: { binding: { channel: 'writer-claude', model: 'claude-embed' } } },
        })),
        400,
        'INVALID_SETTINGS',
      );
      await rejected(
        await harness.app.request('/api/settings/role-routing', json('PATCH', {
          services: { reranker: { binding: { channel: 'judge-gemini', model: 'gemini-rerank' } } },
        })),
        400,
        'INVALID_SETTINGS',
      );
      await rejected(
        await harness.app.request('/api/settings/role-routing', json('PATCH', {
          roles: { narrator: { tuning: { enabled: false } } },
        })),
        400,
        'INVALID_SETTINGS',
      );
      await rejected(
        await harness.app.request('/api/settings/role-routing', json('PATCH', {
          roles: { narrator: { binding: { channel: 'shared-gw', model: '  padded-model  ' } } },
        })),
        400,
        'INVALID_SETTINGS',
      );
      await rejected(
        await harness.app.request('/api/settings/role-routing/not_a_valid_role', json('PATCH', {
          binding: { channel: 'shared-gw', model: 'deepseek-v3' },
        })),
        400,
        'INVALID_REQUEST',
      );
      await rejected(
        await harness.app.request('/api/settings/role-routing/validate', json('POST', {
          services: { embedding: { binding: { channel: 'missing', model: 'Qwen/Qwen3-Embedding-8B' } } },
        })),
        400,
        'INVALID_SETTINGS',
      );

      // PUT replaces existing per-role overrides declaratively
      await decoded(
        await harness.app.request('/api/settings/role-routing', json('PATCH', {
          roles: { extractor: { binding: { channel: 'judge-gemini', model: 'gemini-2.5-pro' } } },
        })),
        'PATCH /api/settings/role-routing',
      );
      const replaced = await decoded(
        await harness.app.request('/api/settings/role-routing', json('PUT', {
          roles: { narrator: { binding: { channel: 'writer-claude', model: 'claude-sonnet-4-6' } } },
        })),
        'PUT /api/settings/role-routing',
      );
      expect(replaced.roles.find((r) => r.role === 'narrator')?.effective?.source).toBe('role');
      expect(replaced.roles.find((r) => r.role === 'extractor')?.effective?.source).toBe('default');
    } finally {
      harness.close();
    }
  });
});
