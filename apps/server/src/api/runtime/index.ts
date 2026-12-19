import { join } from 'node:path';
import { DEFAULT_RERANK_TIMEOUT_MS, PRODUCTION_VECTOR_TIMEOUT_MS } from '../../domain/lore/read/index.ts';
import { openOrSeedWorldMaster } from '../../engine/bootstrap/index.ts';
import { createEngine, EngineError } from '../../engine/index.ts';
import type { EngineClock, Extractor, SeasonPlugin, StoryEngine } from '../../engine/index.ts';
import { createWorldReranker, createWorldVectorRecall } from '../../engine/gateway/index.ts';
import { readRouterSettings } from '../../infra/config.ts';
import { resolveDataDirectory } from '../../infra/paths/index.ts';
import { createDiagnostics } from '../../infra/diagnostics/index.ts';
import { CapsStore, ModelRouter } from '../../infra/router/index.ts';
import type { ModelFetch } from '../../infra/router/index.ts';
import { createApp } from '../app/index.ts';
import { createGlobalEvents } from '../events/index.ts';
import type { ErrorCode } from '../http/index.ts';
import { createTurnStream } from '../turn-stream/index.ts';

export interface RuntimeOptions {
  dataDirectory?: string;
  dev?: boolean;
  router?: ModelRouter;
  fetch?: ModelFetch;
  heartbeatMs?: number;
  lorePollMs?: number;
  clock?: EngineClock;
  timeZone?: string;
  extractor?: Extractor;
  seasonPlugin?: SeasonPlugin;
}

function interval(value: number | undefined, fallback: number): number {
  const ms = value ?? fallback;
  if (!Number.isSafeInteger(ms) || ms < 1 || ms > 2_147_483_647) throw new Error('Invalid server interval');
  return ms;
}

function openLocalRuntime(options: RuntimeOptions) {
  const heartbeatMs = interval(options.heartbeatMs, 15_000);
  const pollMs = interval(options.lorePollMs, 1_000);
  const dataDirectory = resolveDataDirectory(options.dataDirectory);
  const router = options.router ?? new ModelRouter({
    ...readRouterSettings(dataDirectory),
    caps: new CapsStore({ overrideFile: join(dataDirectory, 'cache', 'model-caps-overrides.json') }),
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  const world = openOrSeedWorldMaster(dataDirectory);
  const lifetime = new AbortController();
  const vectorTimeoutMs = () =>
    router.serviceSettings().embedding?.timeoutMs ?? router.contextSettings()?.vectorTimeoutMs ?? PRODUCTION_VECTOR_TIMEOUT_MS;
  const rerankTimeoutMs = () =>
    router.serviceSettings().reranker?.timeoutMs ?? router.contextSettings()?.rerankTimeoutMs ?? DEFAULT_RERANK_TIMEOUT_MS;
  try {
    return {
      world, dataDirectory, router, heartbeatMs, lifetime,
      dev: options.dev ?? process.env.NODE_ENV === 'development',
      vector: createWorldVectorRecall(world, router, lifetime.signal, {
        warmup: true,
        timeoutMs: vectorTimeoutMs,
        queryInstruction: () =>
          router.serviceSettings().embedding?.queryInstruction ?? router.contextSettings()?.vectorQueryInstruction,
      }),
      reranker: createWorldReranker(router, lifetime.signal, {
        timeoutMs: rerankTimeoutMs,
        model: () => router.serviceSettings().reranker?.binding?.model ?? router.contextSettings()?.rerankModel,
        instruction: () =>
          router.serviceSettings().reranker?.instruction ?? router.contextSettings()?.rerankInstruction,
      }),
      vectorTimeoutMs, rerankTimeoutMs,
      events: createGlobalEvents(world, lifetime.signal, heartbeatMs, pollMs),
    };
  } catch (error) {
    lifetime.abort();
    world.close();
    throw error;
  }
}

function storyError(error: unknown): ErrorCode | undefined {
  if (!(error instanceof EngineError)) return undefined;
  switch (error.code) {
    case 'invalid_event_cursor': return 'INVALID_CURSOR';
    case 'formal_no_dial': return 'FORMAL_NO_DIAL';
    case 'season_sealed': return 'SEALED';
    case 'save_uninitialized': return 'SAVE_UNINITIALIZED';
  }
  switch (error.status) {
    case 400: return 'INVALID_REQUEST';
    case 403: return 'FORBIDDEN';
    case 404: return 'NOT_FOUND';
    case 409: return 'CONFLICT';
    case 502: return error.retryable ? 'UPSTREAM_RETRYABLE' : 'UPSTREAM_UNAVAILABLE';
    case 503: return 'UNAVAILABLE';
    default: return undefined;
  }
}

export function createRuntime(options: RuntimeOptions = {}) {
  const local = openLocalRuntime(options);
  const diagnostics = createDiagnostics(local.dataDirectory);
  const { world, dataDirectory, router, heartbeatMs, lifetime, dev, vector, vectorTimeoutMs, reranker, rerankTimeoutMs, events } = local;
  let engine: StoryEngine | undefined;
  let unsubscribe: (() => void) | undefined;
  function close(): void {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    unsubscribe?.();
    try { engine?.close(); } finally { diagnostics.close(); world.close(); }
  }
  try {
    const story = createEngine({ world, dataDirectory, router, heartbeatMs, vector, vectorTimeoutMs, reranker, rerankTimeoutMs, report: diagnostics.record,
      ...(options.clock ? { clock: options.clock } : {}), ...(options.timeZone ? { timeZone: options.timeZone } : {}),
      ...(options.extractor ? { extractor: options.extractor } : {}), ...(options.seasonPlugin ? { seasonPlugin: options.seasonPlugin } : {}),
    });
    engine = story;
    unsubscribe = story.subscribeEvents(events.publish);
    const app = createApp({ world, dataDirectory, router, signal: lifetime.signal, story, dev, storyError, diagnostics,
      turnStream: createTurnStream(story, lifetime.signal), globalStream: events.stream });
    return { app, engine: story, close };
  } catch (error) {
    close();
    throw error;
  }
}
