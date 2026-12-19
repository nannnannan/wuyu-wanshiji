import { readFileSync } from 'node:fs';
import { REALM_LADDER, SEASONS_PER_YEAR } from '@wuyu/shared';
import type { RealmStage, SceneNews } from '@wuyu/shared';
import { z } from 'zod';
import type { DbReader } from '../../infra/db/read/index.ts';

type Graph = Readonly<Record<string, readonly string[]>>;
const graph: Graph = z.object({ neighbors: z.record(z.string(), z.array(z.string())) })
  .parse(JSON.parse(readFileSync(new URL('../../../../../content/region-graph.json', import.meta.url), 'utf8'))).neighbors;

export function regionHops(from: string, to: string, edges: Graph = graph): number {
  if (from === to || from === 'global') return 0;
  const seen = new Set([from]);
  let ring = [from];
  for (let hops = 1; ring.length; hops++) {
    const next: string[] = [];
    for (const region of ring) for (const neighbor of edges[region] ?? []) {
      if (neighbor === to) return hops;
      if (!seen.has(neighbor)) { seen.add(neighbor); next.push(neighbor); }
    }
    ring = next;
  }
  return Infinity;
}

const newsScope = z.enum(['local', 'regional', 'world', 'zhongtian']);
const newsSchema = z.object({
  id: z.string(), seasonIndex: z.int().nonnegative(), originScope: z.string(), originRegion: z.string(),
  scope: newsScope, importance: z.enum(['S', 'A', 'B']), publicText: z.string(), omenText: z.string().nullable(), minRealmRank: z.int(),
  loreId: z.string().nullable().optional(),
});
export type News = z.infer<typeof newsSchema>;
type Receipt = { newsId: string; observer: string; seasonIndex: number; via: string };
export type NewsObserver = { region: string; realmRank: number; ids: readonly string[] };
export const realmRank = (realm: RealmStage) => REALM_LADDER.find(({ id }) => id === realm)!.rank;

export function newsArrival(news: News, region: string): number {
  if (news.scope === 'local' && news.originRegion !== region) return Infinity;
  return news.seasonIndex + Math.min(regionHops(news.originRegion, region), 2);
}

/** Hand delivery bypasses travel time, never the season or the Zhongtian realm gate. */
export function visibleNews(rows: readonly News[], observer: NewsObserver, now: number, receipts: readonly Receipt[] = []) {
  const delivered = new Set<string>();
  for (const receipt of receipts) if (receipt.seasonIndex <= now && observer.ids.includes(receipt.observer)) delivered.add(receipt.newsId);
  return rows.flatMap((news) => {
    if (now < news.seasonIndex || (!delivered.has(news.id) && now < newsArrival(news, observer.region))) return [];
    const text = news.scope === 'zhongtian' && observer.realmRank < news.minRealmRank ? news.omenText : news.publicText;
    return text ? [{ newsId: news.id, text }] : [];
  });
}

const influence = { S: 2 * SEASONS_PER_YEAR, A: SEASONS_PER_YEAR, B: 2 } as const;
const recency = { new: 0, active: 1, archive: 2 } as const;
/** Transport and embargo checks need complete rows. Only relevant, delivered public records reach each model. */
export function readNews(db: DbReader, now: number, path: ReadonlySet<string>, terms: readonly string[] = []) {
  const rows = db.all(`SELECT l.id, l.season_index AS seasonIndex, l.origin_scope AS originScope, l.origin_region AS originRegion,
    l.scope, l.importance, l.public_text AS publicText, l.omen_text AS omenText, l.min_realm_rank AS minRealmRank, l.lore_ref AS loreId,
    coalesce(j.from_head, q.bind_node) AS bind_node
    FROM news_ledger AS l LEFT JOIN proposal_queue AS q ON q.task_id = l.job_id
    LEFT JOIN sim_jobs AS j ON j.id = l.job_id
    WHERE l.season_index <= ? AND (q.seq IS NULL OR q.status IN ('applied', 'rebased')) ORDER BY l.season_index, l.id`, now)
    .flatMap(({ bind_node, ...row }) => typeof bind_node !== 'string' || path.has(bind_node) ? [newsSchema.parse(row)] : []);
  const receipts = db.all(`SELECT r.news_id AS newsId, r.observer, r.via, r.season_index AS seasonIndex, q.bind_node
    FROM news_receipts r LEFT JOIN proposal_queue q ON q.task_id = r.jade_id
    LEFT JOIN jade_messages j ON j.id = r.jade_id
    WHERE r.season_index <= ? AND (q.seq IS NULL OR q.status IN ('applied', 'rebased'))
    AND (j.id IS NULL OR j.status IN ('delivered', 'read'))`, now)
    .flatMap(({ newsId, observer, via, seasonIndex, bind_node }) => typeof bind_node === 'string' && !path.has(bind_node) ? []
      : [{ newsId: String(newsId), observer: String(observer), via: String(via), seasonIndex: Number(seasonIndex) }]);
  // C4 used presence receipts as explicit addresses for targeted messages before regional delivery existed.
  // Preserve those addressed messages; newly published local news needs no receipt to travel within its region.
  const localOrigins = new Map(rows.filter(({ scope }) => scope === 'local').map(({ id, originScope }) => [id, originScope]));
  const addressed = new Set(receipts.filter(({ via, newsId, observer }) => {
    const origin = localOrigins.get(newsId);
    return via === 'presence' && origin && observer !== origin && 'location:' + observer !== origin;
  }).map(({ newsId }) => newsId));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return { rows, at: (observer: NewsObserver): SceneNews[] => {
    const received = new Map<string, number>();
    for (const receipt of receipts) if (observer.ids.includes(receipt.observer)) {
      received.set(receipt.newsId, Math.min(receipt.seasonIndex, received.get(receipt.newsId) ?? Infinity));
    }
    const visible = visibleNews(rows.filter(({ id }) => !addressed.has(id) || received.has(id)), observer, now, receipts);
    const ranked = visible.flatMap(({ newsId, text }) => {
      const row = byId.get(newsId)!;
      const arrival = Math.min(addressed.has(newsId) ? Infinity : newsArrival(row, observer.region), received.get(newsId) ?? Infinity);
      const age = now - arrival;
      const freshness = age === 0 ? 'new' as const : age <= influence[row.importance] ? 'active' as const : 'archive' as const;
      if (freshness === 'archive' && !terms.some((term) => term.length >= 2 && text.includes(term))) return [];
      return [{ newsId, text, freshness, age, weight: influence[row.importance] }];
    }).sort((a, b) => recency[a.freshness] - recency[b.freshness] || b.weight - a.weight || a.age - b.age);
    const seen = new Set<string>();
    const result: SceneNews[] = [];
    for (const { newsId, text, freshness } of ranked) {
      const key = text.replace(/\s+/gu, '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      result.push({ newsId, text, freshness });
    }
    return result;
  } };
}
