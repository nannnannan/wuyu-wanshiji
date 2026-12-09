import {
  createLoreReranker, createVectorRecall, DEFAULT_RERANK_INSTRUCTION, DEFAULT_RERANK_TIMEOUT_MS, DEFAULT_VECTOR_TIMEOUT_MS,
  formatVectorQueryInput, readVectorIndex, shouldRequestEmbeddingDimensions,
} from '../../domain/lore/read/index.ts';
import type { LoreReranker, RerankOutcome, StoredVectorIndex, VectorMatrix, VectorOutcome, VectorRecall } from '../../domain/lore/read/index.ts';
import { readLoreRevision } from '../../infra/db/read/index.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import type { ModelRouter, ModelSpec } from '../../infra/router/index.ts';

type EmbeddingRouter = Pick<ModelRouter, 'embed' | 'embeddingTarget'> & Partial<Pick<ModelRouter, 'serviceSettings'>>;
export interface WorldVectorRecallOptions {
  timeoutMs?: number | (() => number);
  queryInstruction?: string | (() => string | undefined);
  warmup?: boolean;
}
const skip = (status: 'disabled' | 'unavailable'): VectorOutcome => ({ status, hits: [] });

function sameTarget(a: ModelSpec, b: ModelSpec): boolean {
  return a.channel === b.channel && a.kind === b.kind && a.model === b.model && a.baseUrl === b.baseUrl && a.apiKey === b.apiKey;
}

type CachedVectorState = { revision: number; dataVersion: number; index?: StoredVectorIndex; failed: boolean };

/** Read-only wiring from the current world database and configured router to a ContextDeps.vector. */
export function createWorldVectorRecall(db: ReadonlyDb, router: EmbeddingRouter, signal?: AbortSignal,
  options: WorldVectorRecallOptions = {}): VectorRecall {
  let cached: CachedVectorState | undefined;
  let active: { target: ModelSpec; dimension: number; hasWorldMatrix: boolean; timeoutMs: number;
    requestDimensions: number | undefined; queryInstruction: string | undefined; recall: VectorRecall } | undefined;

  function ensureIndex(revision: number, dataVersion: number): CachedVectorState {
    if (!cached || cached.revision !== revision || cached.dataVersion !== dataVersion) {
      active = undefined;
      cached = { revision, dataVersion, failed: false };
      try {
        const index = readVectorIndex(db);
        if (index) cached.index = index;
      } catch { cached.failed = true; }
    }
    return cached;
  }

  if (options.warmup && !signal?.aborted) {
    try {
      const dataVersion = db.get('PRAGMA data_version')?.data_version;
      if (typeof dataVersion === 'number') {
        ensureIndex(readLoreRevision(db), dataVersion);
      }
    } catch {
      // Startup warmup is non-fatal; unreadable or uninitialized state defers to on-demand handling.
    }
  }

  return async (query, view) => {
    if (signal?.aborted) return skip('unavailable');
    try {
      // An embedding rebuild can commit without changing the public lore revision.
      const dataVersion = db.get('PRAGMA data_version')?.data_version;
      if (typeof dataVersion !== 'number') return skip('unavailable');
      const state = ensureIndex(view.revision, dataVersion);
      if (state.failed) return skip('unavailable');

      const svc = router.serviceSettings?.().embedding;
      let matrix: VectorMatrix | undefined;
      let target: ModelSpec | undefined;
      let dimension: number;
      let requestDimensions: number | undefined;

      if (state.index) {
        matrix = state.index.matrix;
        dimension = matrix.dimension;
        target = router.embeddingTarget(state.index.model);
        if (!target || target.model !== state.index.model) {
          active = undefined;
          return skip('disabled');
        }
        requestDimensions = svc?.sendDimensions === false
          ? undefined
          : svc?.sendDimensions === true
            ? dimension
            : state.index.requestDimensions;
      } else {
        target = router.embeddingTarget();
        if (!target || !view.dynamicVectors) {
          active = undefined;
          return skip('disabled');
        }
        dimension = svc?.dimensions ?? target.embeddingDimensions ?? 4096;
        if (!view.dynamicVectors(target.model, dimension)) {
          return skip('disabled');
        }
        const send = svc?.sendDimensions ?? shouldRequestEmbeddingDimensions(target.model, undefined, dimension);
        requestDimensions = send ? dimension : undefined;
      }

      const timeoutMs = (typeof options.timeoutMs === 'function' ? options.timeoutMs() : options.timeoutMs) ?? DEFAULT_VECTOR_TIMEOUT_MS;
      const queryInstruction = (typeof options.queryInstruction === 'function'
        ? options.queryInstruction() : options.queryInstruction)?.trim() || undefined;
      const hasWorldMatrix = Boolean(matrix);
      if (!active || !sameTarget(active.target, target) || active.dimension !== dimension
        || active.hasWorldMatrix !== hasWorldMatrix || active.timeoutMs !== timeoutMs
        || active.requestDimensions !== requestDimensions || active.queryInstruction !== queryInstruction) {
        const currentTarget = target;
        const recall = createVectorRecall(matrix, (text, timeout) => router.embed(
          formatVectorQueryInput(currentTarget.model, text, queryInstruction), currentTarget, {
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            ...(requestDimensions === undefined ? {} : { dimensions: requestDimensions }),
          },
        ), timeoutMs, { model: currentTarget.model, dimension });
        active = { target: currentTarget, dimension, hasWorldMatrix, timeoutMs, requestDimensions, queryInstruction, recall };
      }
      return await active.recall(query, view);
    } catch { return skip('unavailable'); }
  };
}

type RerankRouter = Pick<ModelRouter, 'rerank' | 'rerankTarget'>;
export interface WorldRerankerOptions {
  timeoutMs?: number | (() => number);
  model?: string | (() => string | undefined);
  instruction?: string | (() => string | undefined);
}

export function createWorldReranker(router: RerankRouter, signal?: AbortSignal, options: WorldRerankerOptions = {}): LoreReranker {
  let active: { target: ModelSpec; timeoutMs: number; instruction: string; reranker: LoreReranker } | undefined;
  const empty: RerankOutcome['scores'] = Object.freeze({});
  return async (query, view) => {
    if (signal?.aborted) return { status: 'unavailable', scores: empty };
    try {
      const model = typeof options.model === 'function' ? options.model() : options.model;
      const target = router.rerankTarget(model);
      if (!target) {
        active = undefined;
        return { status: 'disabled', scores: empty };
      }
      const timeoutMs = (typeof options.timeoutMs === 'function' ? options.timeoutMs() : options.timeoutMs) ?? DEFAULT_RERANK_TIMEOUT_MS;
      const configured = typeof options.instruction === 'function' ? options.instruction() : options.instruction;
      const instruction = configured?.trim() || DEFAULT_RERANK_INSTRUCTION;
      if (!active || !sameTarget(active.target, target) || active.timeoutMs !== timeoutMs || active.instruction !== instruction) {
        const reranker = createLoreReranker((input, timeout) => router.rerank(input.query, input.documents, target, {
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          topN: input.documents.length,
          ...(input.instruction ? { instruction: input.instruction } : {}),
        }), { timeoutMs, cacheNamespace: target.channel + ':' + target.model, defaultInstruction: instruction });
        active = { target, timeoutMs, instruction, reranker };
      }
      return await active.reranker(query, view);
    } catch { return { status: 'unavailable', scores: empty }; }
  };
}
