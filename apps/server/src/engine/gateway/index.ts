import { createVectorRecall, readVectorIndex } from '../../domain/lore/read/index.ts';
import type { StoredVectorIndex, VectorOutcome, VectorRecall } from '../../domain/lore/read/index.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import type { ModelRouter, ModelSpec } from '../../infra/router/index.ts';

type EmbeddingRouter = Pick<ModelRouter, 'embed' | 'embeddingTarget'>;
const skip = (status: 'disabled' | 'unavailable'): VectorOutcome => ({ status, hits: [] });

function sameTarget(a: ModelSpec, b: ModelSpec): boolean {
  return a.channel === b.channel && a.kind === b.kind && a.model === b.model && a.baseUrl === b.baseUrl && a.apiKey === b.apiKey;
}

/** Read-only wiring from the current world database and configured router to a ContextDeps.vector. */
export function createWorldVectorRecall(db: ReadonlyDb, router: EmbeddingRouter, signal?: AbortSignal): VectorRecall {
  let cached: { revision: number; dataVersion: number; index?: StoredVectorIndex; failed: boolean } | undefined;
  let active: { target: ModelSpec; recall: VectorRecall } | undefined;
  return async (query, view) => {
    if (signal?.aborted) return skip('unavailable');
    try {
      // An embedding rebuild can commit without changing the public lore revision.
      const dataVersion = db.get('PRAGMA data_version')?.data_version;
      if (typeof dataVersion !== 'number') return skip('unavailable');
      if (!cached || cached.revision !== view.revision || cached.dataVersion !== dataVersion) {
        active = undefined;
        cached = { revision: view.revision, dataVersion, failed: false };
        try {
          const index = readVectorIndex(db);
          if (index) cached.index = index;
        } catch { cached.failed = true; }
      }
      if (cached.failed) return skip('unavailable');
      if (!cached.index) return skip('disabled');
      const target = router.embeddingTarget(cached.index.model);
      if (!target || target.model !== cached.index.model) {
        active = undefined;
        return skip('disabled');
      }
      if (!active || !sameTarget(active.target, target)) {
        const recall = createVectorRecall(cached.index.matrix, (text, timeout) => router.embed(text, target, {
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        }));
        active = { target, recall };
      }
      return await active.recall(query, view);
    } catch { return skip('unavailable'); }
  };
}
