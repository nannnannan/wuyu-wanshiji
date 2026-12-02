import { createHash } from 'node:crypto';
import { compareText } from './automaton.ts';
import { buildPublicEmbeddingText } from './embedding-text.ts';
import type { LoreView } from './lore-index.ts';

export const DEFAULT_RERANK_TIMEOUT_MS = 1_500;
export const MAX_RERANK_TIMEOUT_MS = 10_000;
export const DEFAULT_RERANK_TOP_K = 16;
export const MAX_RERANK_CORE_EXCERPT_CHARS = 220;
export const MAX_RERANK_DOC_CHARS = 420;
export const DEFAULT_RERANK_INSTRUCTION =
  'Given a player action or dialogue in a xianxia cultivation RPG, judge whether the candidate lore entry directly addresses the player intent, named person, clue, item, adventure, or causal hook.';

export type RerankStatus = 'ok' | 'disabled' | 'timeout' | 'unavailable';
export interface RerankOutcome {
  status: RerankStatus;
  scores: Readonly<Record<string, number>>;
}
export interface RerankQuery {
  text: string;
  candidateIds: readonly string[];
  instruction?: string;
}
export type RerankProvider = (
  input: { query: string; documents: readonly string[]; instruction?: string },
  signal: AbortSignal,
) => Promise<readonly { index: number; relevanceScore: number }[] | null>;
export type LoreReranker = (query: RerankQuery, view: LoreView) => Promise<RerankOutcome>;

const emptyScores: RerankOutcome['scores'] = Object.freeze({});
const emptyOutcome = (status: RerankStatus): RerankOutcome => ({ status, scores: emptyScores });
const orderedIds = (ids: readonly string[]) => [...new Set(ids)].sort(compareText);

function validateTimeout(timeoutMs: number): void {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_RERANK_TIMEOUT_MS) {
    throw new Error('Invalid rerank timeout');
  }
}

export function buildPublicRerankText(id: string, view: LoreView): string | undefined {
  const entry = view.get(id);
  if (!entry) return undefined;
  const text = buildPublicEmbeddingText({
    id, category: entry.category, title: entry.title, region: entry.region, summary_compact: entry.summary_compact,
    content_core: view.publicBody(id) ?? '', body_json: view.publicBodyFields(id) ?? {}, keys: view.keys(id),
  }, { maxCoreChars: MAX_RERANK_CORE_EXCERPT_CHARS, maxTotalChars: MAX_RERANK_DOC_CHARS });
  return text.slice(0, MAX_RERANK_DOC_CHARS).replace(/[\uD800-\uDBFF]$/u, '');
}

export function createLoreReranker(provider: RerankProvider,
  { timeoutMs = DEFAULT_RERANK_TIMEOUT_MS, cacheNamespace = '', defaultInstruction }:
    { timeoutMs?: number; cacheNamespace?: string; defaultInstruction?: string } = {},
): LoreReranker {
  validateTimeout(timeoutMs);
  const results = new Map<string, Promise<RerankOutcome>>();
  const configuredInstruction = defaultInstruction?.trim() || undefined;
  return async (query, view) => {
    const text = query.text.trim();
    if (!text) return emptyOutcome('disabled');
    const items = orderedIds(query.candidateIds).flatMap((id) => {
      const doc = buildPublicRerankText(id, view);
      return doc === undefined ? [] : [{ id, doc }];
    });
    if (!items.length) return emptyOutcome('ok');

    const instruction = query.instruction?.trim() || configuredInstruction;
    const candidatesHash = createHash('sha256').update(items.map(({ id, doc }) => id + '\0' + doc).join('\n')).digest('hex');
    const key = JSON.stringify([cacheNamespace, text, instruction ?? '', candidatesHash]);
    const previous = results.get(key);
    if (previous) {
      results.delete(key);
      results.set(key, previous);
      return previous;
    }

    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const expiry = new Promise<RerankOutcome>((done) => {
      timer = setTimeout(() => {
        done(emptyOutcome('timeout'));
        abort.abort();
      }, timeoutMs);
    });
    const work = Promise.resolve().then(() => provider({
      query: text, documents: items.map(({ doc }) => doc), ...(instruction === undefined ? {} : { instruction }),
    }, abort.signal)).then((hits) => {
      if (hits === null) return emptyOutcome('unavailable');
      const scores: Record<string, number> = Object.create(null);
      for (const { index, relevanceScore } of hits) {
        const item = items[index];
        if (!Number.isSafeInteger(index) || !item || !Number.isFinite(relevanceScore) || Object.hasOwn(scores, item.id)) {
          return emptyOutcome('unavailable');
        }
        scores[item.id] = Math.max(0, Math.min(1, relevanceScore));
      }
      return { status: 'ok', scores: Object.freeze(scores) } satisfies RerankOutcome;
    }).catch(() => emptyOutcome('unavailable'));
    const result = Promise.race([expiry, work]).finally(() => clearTimeout(timer));
    results.set(key, result);
    if (results.size > 256) results.delete(results.keys().next().value!);
    return result;
  };
}

const observed = new WeakMap<LoreReranker, WeakMap<LoreView, Map<string, Promise<RerankOutcome>>>>();

export function requestRerank(reranker: LoreReranker, query: RerankQuery, view: LoreView,
  timeoutMs = DEFAULT_RERANK_TIMEOUT_MS): Promise<RerankOutcome> {
  validateTimeout(timeoutMs);
  let views = observed.get(reranker);
  if (!views) { views = new WeakMap(); observed.set(reranker, views); }
  let queries = views.get(view);
  if (!queries) { queries = new Map(); views.set(view, queries); }
  const key = JSON.stringify([query.text.trim(), query.instruction?.trim() ?? '', orderedIds(query.candidateIds), timeoutMs]);
  const previous = queries.get(key);
  if (previous) {
    queries.delete(key);
    queries.set(key, previous);
    return previous;
  }

  let work: Promise<RerankOutcome>;
  try {
    work = Promise.resolve(reranker(query, view)).then(({ status, scores }) => ({
      status, scores: status === 'ok' ? Object.freeze({ ...scores }) : emptyScores,
    })).catch(() => emptyOutcome('unavailable'));
  } catch {
    work = Promise.resolve(emptyOutcome('unavailable'));
  }
  // Give the gateway deadline (which also aborts the provider) the first timer at the same timeout.
  let timer: ReturnType<typeof setTimeout>;
  const expiry = new Promise<RerankOutcome>((done) => {
    timer = setTimeout(() => done(emptyOutcome('timeout')), timeoutMs);
  });
  const result = Promise.race([expiry, work]).finally(() => clearTimeout(timer));
  queries.set(key, result);
  if (queries.size > 512) queries.delete(queries.keys().next().value!);
  return result;
}
