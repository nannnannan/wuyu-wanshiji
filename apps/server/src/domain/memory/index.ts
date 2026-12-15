export * from './daily.ts';
import { z } from 'zod';
import { CommitmentSchema, ContextFactSchema, MemoryEpisodeSchema, MemoryHookSchema, MemorySummarySchema, NonemptyStringSchema, RegionSchema, ScopeIdSchema } from '@wuyu/shared';
import type { Commitment, PathNode, ReadSnapshot } from '@wuyu/shared';
import { literalFtsQuery, literalTrigramTerms } from '../../infra/db/read/index.ts';
import type { DbReader, DbRow, ReadonlyStatement } from '../../infra/db/read/index.ts';

const shortText = z.string().trim().min(1).max(4_000);
const relatedIds = z.array(NonemptyStringSchema).max(8).optional();
export const MemoryDraftSchema = z.strictObject({
  summaries: z.array(z.strictObject({ level: z.literal([1, 2, 3]), owner: NonemptyStringSchema.default('world'), text: shortText })).max(12).default([]),
  facts: z.array(z.strictObject({ subject: NonemptyStringSchema, predicate: NonemptyStringSchema, object: shortText,
    confidence: z.number().min(0).max(1).default(1), supersedesFactId: z.int().positive().optional() })).max(24).default([]),
  episodes: z.array(z.strictObject({ owner: NonemptyStringSchema, text: shortText, importance: z.int().min(1).max(10), relatedIds })).max(24).default([]),
  hooks: z.array(z.strictObject({ action: z.enum(['open', 'progress', 'resolve']), hookId: NonemptyStringSchema.max(160).optional(),
    title: shortText.max(80), summary: shortText.max(400), relatedIds })).max(4).optional(),
});
export type MemoryDraft = z.infer<typeof MemoryDraftSchema>;
export const JadeDraftSchema = z.strictObject({
  sender: NonemptyStringSchema, threadId: NonemptyStringSchema, content: shortText,
  kind: z.enum(['scheduled', 'reactive', 'player_reply', 'npc_reply']).default('scheduled'),
  deliverAfterOnlineMin: z.int().nonnegative().default(0),
});
export type JadeDraft = z.input<typeof JadeDraftSchema>;
export const ChronicleDraftSchema = z.strictObject({
  scope: z.union([RegionSchema, z.literal(['world', 'personal']),
    ScopeIdSchema.refine((id) => id.startsWith('region:') || id.startsWith('subregion:'))]).default('world'),
  title: NonemptyStringSchema, text: shortText,
});

export function readJade(db: DbReader, threadId?: string) {
  return db.all(`SELECT id, sender, thread_id AS threadId, season_index AS seasonIndex, kind, content,
    deliver_after_online_min AS deliverAfterOnlineMin, status, delivered_at AS deliveredAt, read_at AS readAt,
    created_at AS createdAt FROM jade_messages WHERE (? IS NULL OR thread_id = ?) ORDER BY created_at, rowid`,
  threadId ?? null, threadId ?? null).map((row) => z.strictObject({
    id: z.string(), sender: z.string(), threadId: z.string(), seasonIndex: z.int(), kind: JadeDraftSchema.shape.kind.unwrap(),
    content: z.string(), deliverAfterOnlineMin: z.int().nullable(), status: z.enum(['queued', 'delivered', 'read', 'expired']),
    deliveredAt: z.string().nullable(), readAt: z.string().nullable(), createdAt: z.string(),
  }).parse(row));
}
export type JadeMessage = ReturnType<typeof readJade>[number];

export function jadeThread(db: DbReader, threadId: string, npcId: string, seasonIndex: number): PathNode[] {
  const messages = readJade(db, threadId).filter((msg) => msg.seasonIndex <= seasonIndex
    && (msg.status === 'delivered' || msg.status === 'read') && (msg.sender === 'player' || msg.sender === npcId));
  return messages.slice(-10).map((msg) => ({
    id: msg.id, role: msg.sender === 'player' ? 'user' : 'narrator', speaker: msg.sender,
    contentCanon: msg.content, summary: null, seasonIndex: msg.seasonIndex,
  }));
}

export function readChronicle(db: DbReader, throughSeason?: number, path?: ReadonlySet<string>) {
  const hidden = new Set(path ? db.all('SELECT chronicle_id,node_id FROM crisis_events').filter((r) => !path.has(String(r.node_id))).map((r) => r.chronicle_id) : []);
  return db.all(`SELECT id, season_index AS seasonIndex, scope, title, text, job_id AS jobId, created_at AS createdAt
    FROM chronicle WHERE (? IS NULL OR season_index <= ?) ORDER BY season_index, id`, throughSeason ?? null, throughSeason ?? null).filter((row) => !hidden.has(row.id))
    .map((row) => z.strictObject({ id: z.int(), seasonIndex: z.int(), scope: ChronicleDraftSchema.shape.scope.unwrap(),
      title: z.string(), text: z.string(), jobId: z.string().nullable(), createdAt: z.string() }).parse(row));
}

export interface MemoryQuery {
  locationId?: string | null;
  actorIds?: readonly string[];
  terms?: readonly string[];
  /** Historical snapshots use the replayed pact states, never today's projection. */
  commitments?: readonly Commitment[];
}
const commitmentLimit = 12;
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const memoryStatements = new WeakMap<DbReader, Map<string, ReadonlyStatement>>();
function statement(db: DbReader, sql: string): ReadonlyStatement {
  let cache = memoryStatements.get(db);
  if (!cache) { cache = new Map(); memoryStatements.set(db, cache); }
  let stmt = cache.get(sql);
  if (!stmt) { stmt = db.prepare(sql); cache.set(sql, stmt); }
  return stmt;
}
export function commitmentReminder(pact: Commitment): string {
  return '未结约定「' + pact.summary + '」' + (pact.dueSeason === null ? '' : '（到期季序 ' + pact.dueSeason + '）');
}
export function readOpenCommitments(db: DbReader, actors: readonly string[], season: number, historical?: readonly Commitment[]): Commitment[] {
  if (historical) {
    const present = new Set(actors);
    return historical.filter(({ status, counterparty, dueSeason }) => status === 'open'
      && (present.has(counterparty) || (dueSeason !== null && dueSeason <= season + 1)))
      .sort((a, b) => Number(present.has(b.counterparty)) - Number(present.has(a.counterparty))
        || (a.dueSeason ?? Infinity) - (b.dueSeason ?? Infinity) || a.openedSeason - b.openedSeason || byText(a.id, b.id))
      .slice(0, commitmentLimit);
  }
  return statement(db, `SELECT id, counterparty, kind, summary, status, opened_season AS openedSeason, due_season AS dueSeason,
    location_id AS locationId, source_node AS sourceNode, updated_seq AS updatedSeq FROM commitments
    WHERE status = 'open' AND (counterparty IN (SELECT value FROM json_each(?1)) OR due_season <= ?2)
    ORDER BY (counterparty IN (SELECT value FROM json_each(?1))) DESC, due_season IS NULL, due_season, opened_season, id LIMIT ?3`).all(
  JSON.stringify(actors), season + 1, commitmentLimit).map((row) => CommitmentSchema.parse(row));
}

const kinds = ['summary', 'episode', 'fact', 'hook'] as const;
type DocKind = typeof kinds[number];
const entityLimit = 24;
const perTermLimit = 16;
const summaryColumns = `id, level, owner, from_node AS fromNode, to_node AS toNode, season_index AS seasonIndex,
  text, superseded_by AS supersededBy`;
const summaryBounds = 'd.from_node AS fromNode, d.to_node AS toNode, newer.from_node AS newerFrom, newer.to_node AS newerTo';
const summaryJoin = 'LEFT JOIN memory_summaries newer ON newer.id = d.superseded_by';
const kindTables = { summary: 'memory_summaries', episode: 'memory_episodes', fact: 'memory_facts', hook: 'memory_hooks' } as const;
const pathConstraints = {
  summary: `AND (d.from_node IS NULL OR d.from_node IN path) AND (d.to_node IS NULL OR d.to_node IN path)
    AND NOT EXISTS (SELECT 1 FROM memory_summaries newer WHERE newer.id = d.superseded_by
      AND newer.from_node IN path AND newer.to_node IN path)`,
  episode: 'AND (d.node_id IS NULL OR d.node_id IN path)',
  fact: `AND (d.node_id IS NULL OR d.node_id IN path) AND d.retracted = 0 AND NOT EXISTS (
    SELECT 1 FROM memory_fact_retractions WHERE fact_id = d.id AND by_node_id IN path)`,
  hook: `AND d.origin_node IN path AND (SELECT status FROM memory_hook_events WHERE hook_id = d.id AND node_id IN path
    ORDER BY seq DESC LIMIT 1) IN ('open', 'progressed')`,
};

/** Source text is loaded by primary key only after bounded FTS and entity lookups. An off-branch
 * flood can exhaust a shortlist, so replay the affected indexed seek with path filtering before LIMIT. */
type MemoryPath = readonly { id: string }[] | ReadonlyMap<string, number> | ReadonlySet<string>;
export function readMemory(db: DbReader, path: MemoryPath, season: number,
  query: MemoryQuery = {}): NonNullable<ReadSnapshot['memory']> {
  const members = 'has' in path ? path : new Set(path.map(({ id }) => id));
  const onPath = (node: unknown) => node === null || (typeof node === 'string' && members.has(node));
  const activeSummary = ({ fromNode, toNode, newerFrom, newerTo }: DbRow) => onPath(fromNode) && onPath(toNode)
    && !(typeof newerFrom === 'string' && typeof newerTo === 'string' && members.has(newerFrom) && members.has(newerTo));
  let packedPath: string | undefined;
  const pathParam = () => packedPath ??= JSON.stringify([...members.keys()]);
  const focus = new Map<string, number>([['player', 1]]);
  if (query.locationId) focus.set(query.locationId, 5);
  for (const id of new Set(query.actorIds?.slice(0, 24))) if (!focus.has(id)) focus.set(id, 3);
  const pools = { summary: new Map<string, number>(), episode: new Map<string, number>(), fact: new Map<string, number>(), hook: new Map<string, number>() };
  const accumulate = (kind: DocKind, id: string, score: number) => pools[kind].set(id, (pools[kind].get(id) ?? 0) + score);
  const indexed = statement(db, `SELECT doc_id FROM memory_entities WHERE entity_id = ? AND doc_kind = ? AND season_index <= ?
    ORDER BY season_index DESC, rowid DESC LIMIT ${entityLimit} OFFSET ?`);
  const seeks = new Map<DocKind, [string, number, DbRow[]][]>();
  for (const kind of kinds) {
    const wanted = kind === 'summary' ? new Map([...focus, ['world', 1]]) : focus;
    for (const [id, weight] of wanted) {
      const hits = indexed.all(id, kind, season, 0);
      if (hits.length === entityLimit) {
        const list = seeks.get(kind) ?? [];
        list.push([id, weight, hits]);
        seeks.set(kind, list);
      }
      for (const { doc_id } of hits) accumulate(kind, String(doc_id), weight);
    }
  }
  const terms = literalTrigramTerms(query.terms ?? [], 16);
  if (terms.length) {
    // FTS can stop at the bounded posting-list head. Distinct terms each get a quota, so a
    // generic word cannot drown out an old, distinctive name. Rank with scene joins below.
    const fts = statement(db, `SELECT doc_ref FROM memory_fts WHERE memory_fts MATCH ? ORDER BY rowid DESC LIMIT ${perTermLimit}`);
    for (const term of terms) for (const { doc_ref } of fts.all(literalFtsQuery([term]))) {
      const ref = String(doc_ref), split = ref.indexOf(':');
      const kind = ref.slice(0, split) as DocKind;
      if (kinds.includes(kind)) accumulate(kind, ref.slice(split + 1), 5);
    }
  }

  // Quotas preserve different kinds of evidence within Top-24, plus a separate open-hook lane.
  const fetchRows = (kind: DocKind, ids: readonly string[]): DbRow[] => {
    if (!ids.length) return [];
    const inIds = kind === 'hook' ? 'SELECT value FROM json_each(?)' : 'SELECT CAST(value AS INTEGER) FROM json_each(?)';
    const table = kindTables[kind];
    // Rank on compact metadata. Don't copy historical prose across the SQLite boundary
    // until the final Top-K has been selected.
    const cols = {
      summary: `d.id, ${summaryBounds}, d.season_index AS seasonIndex`,
      episode: 'id, node_id AS nodeId, season_index AS seasonIndex, importance',
      fact: 'id, node_id AS nodeId, season_index AS seasonIndex',
      hook: 'id, origin_node AS originNode, season_index AS seasonIndex',
    }[kind];
    const rows = statement(db, `SELECT ${cols} FROM ${table} d ${kind === 'summary' ? summaryJoin : ''}
      WHERE d.id IN (${inIds}) AND d.season_index <= ?`
      + (kind === 'fact' ? ' AND retracted = 0' : '')).all(JSON.stringify(ids), season);
    if (kind === 'fact' && rows.length) {
      const withdrawn = new Set(statement(db, `SELECT fact_id, by_node_id FROM memory_fact_retractions
        WHERE fact_id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(rows.map(({ id }) => id)))
        .filter(({ by_node_id }) => onPath(by_node_id)).map(({ fact_id }) => fact_id));
      return rows.filter(({ id, nodeId }) => onPath(nodeId) && !withdrawn.has(id!));
    }
    if (kind === 'summary') return rows.filter(activeSummary);
    if (kind === 'episode') return rows.filter(({ nodeId }) => onPath(nodeId));
    if (kind === 'hook' && rows.length) {
      const last = statement(db, 'SELECT status, note, node_id FROM memory_hook_events WHERE hook_id = ? ORDER BY seq DESC LIMIT 24');
      return rows.flatMap((row) => {
        if (!onPath(row.originNode)) return [];
        const recent = last.all(row.id!);
        const event = recent.find(({ node_id }) => onPath(node_id)) ?? (recent.length < 24 ? undefined : db.get(`SELECT status, note FROM memory_hook_events
          WHERE hook_id = ? AND node_id IN (SELECT value FROM json_each(?)) ORDER BY seq DESC LIMIT 1`, row.id!, pathParam()));
        return event?.status === 'open' || event?.status === 'progressed'
          ? [{ ...row, status: event.status, note: event.note! }] : [];
      });
    }
    return rows;
  };
  const select = (kind: DocKind, limit: number) => {
    const ranked = pools[kind];
    if (!ranked.size) return [];
    const rows = fetchRows(kind, [...ranked.keys()]);
    const valid = new Set(rows.map(({ id }) => String(id)));
    const hydrated = new Set(ranked.keys());
    for (const [id, weight, picked] of seeks.get(kind) ?? []) {
      let found = picked.filter(({ doc_id }) => valid.has(String(doc_id))).length;
      if (found >= limit) continue;
      const addMore = (hits: DbRow[]) => {
        const keys = hits.map(({ doc_id }) => String(doc_id));
        const missing = keys.filter((key) => !hydrated.has(key));
        for (const row of fetchRows(kind, missing)) { valid.add(String(row.id)); rows.push(row); }
        for (const key of keys) { accumulate(kind, key, weight); hydrated.add(key); }
        return keys.filter((key) => valid.has(key)).length;
      };
      let examined = picked;
      // Usually a suffix is just from a later turn in this season. Seek a couple of
      // extra index pages before resorting to a full branch-membership expression.
      const considered = new Set(picked.map(({ doc_id }) => doc_id));
      for (let page = 1; page <= 3 && found < limit && examined.length === entityLimit; page++) {
        examined = indexed.all(id, kind, season, page * entityLimit);
        found += addMore(examined);
        for (const { doc_id } of examined) considered.add(doc_id);
      }
      if (found >= limit || examined.length < entityLimit) continue;
      const more = statement(db, `WITH path(id) AS MATERIALIZED (SELECT value FROM json_each(?))
        SELECT i.doc_id FROM memory_entities i CROSS JOIN ${kindTables[kind]} d ON d.id = ${kind === 'hook' ? 'i.doc_id' : 'CAST(i.doc_id AS INTEGER)'}
        WHERE i.entity_id = ? AND i.doc_kind = ? AND i.season_index <= ? ${pathConstraints[kind]}
        ORDER BY i.season_index DESC, i.rowid DESC LIMIT ${entityLimit}`).all(pathParam(), id, kind, season);
      addMore(more.filter(({ doc_id }) => !considered.has(doc_id)));
    }
    return rows.sort((a, b) => ranked.get(String(b.id))! - ranked.get(String(a.id))!
      || Number(b.importance ?? 0) - Number(a.importance ?? 0) || Number(b.seasonIndex) - Number(a.seasonIndex)
      || (typeof a.id === 'number' ? Number(b.id) - a.id : byText(String(b.id), String(a.id)))).slice(0, limit);
  };

  const documents = (kind: DocKind, hits: readonly DbRow[], columns: string) => {
    if (!hits.length) return [];
    const byId = new Map(statement(db, `SELECT ${columns} FROM ${kindTables[kind]} WHERE id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(hits.map(({ id }) => id))).map((row) => [row.id, row]));
    return hits.map(({ id }) => byId.get(id)!);
  };

  const selectedSummaries = select('summary', 8);
  // Keep a recent world anchor at each level even if a search focuses on one era or one NPC.
  const anchor = statement(db, `SELECT d.id, ${summaryBounds} FROM memory_summaries d ${summaryJoin}
    WHERE d.owner = 'world' AND d.level = ? AND d.season_index <= ? ORDER BY d.season_index DESC, d.id DESC LIMIT 8`);
  for (const level of [1, 2, 3]) {
    const recent = anchor.all(level, season);
    const hit = recent.find(activeSummary) ?? (recent.length < 8 ? undefined
      : statement(db, `WITH path(id) AS MATERIALIZED (SELECT value FROM json_each(?))
        SELECT d.id FROM memory_summaries d WHERE d.owner = 'world' AND d.level = ? AND d.season_index <= ? ${pathConstraints.summary}
        ORDER BY d.season_index DESC, d.id DESC LIMIT 1`).get(pathParam(), level, season));
    if (hit && !selectedSummaries.some(({ id }) => id === hit.id)) selectedSummaries.push(hit);
  }
  const summaries = documents('summary', selectedSummaries, summaryColumns).map((row) => MemorySummarySchema.parse(row));
  const facts = documents('fact', select('fact', 6), 'id, subject, predicate, object, node_id AS nodeId').map((row) => ContextFactSchema.parse(row));
  const episodes = documents('episode', select('episode', 10), 'id, owner, text, node_id AS nodeId, season_index AS seasonIndex')
    .map((row) => MemoryEpisodeSchema.parse(row));
  const selectedHooks = select('hook', 6);
  const hooks = documents('hook', selectedHooks, 'id, title, summary, origin_node AS originNode, season_index AS seasonIndex, related_ids_json')
    .map(({ related_ids_json, ...row }, i) => MemoryHookSchema.parse({ ...row, status: selectedHooks[i]!.status,
      summary: selectedHooks[i]!.note || row.summary, relatedIds: JSON.parse(String(related_ids_json)) }));
  const chronicle = statement(db, `SELECT scope, season_index AS seasonIndex, text FROM chronicle
    WHERE season_index = coalesce((SELECT from_season_index FROM clock_ledger WHERE kind='season_advance'
      AND to_season_index=? ORDER BY seq DESC LIMIT 1), ?)
    AND NOT EXISTS (SELECT 1 FROM crisis_events e WHERE e.chronicle_id=chronicle.id) ORDER BY id LIMIT 32`).all(season, season - 1)
    .flatMap(({ scope, seasonIndex, text }) => {
      const region = RegionSchema.safeParse(scope === 'world' ? 'global' : String(scope).replace(/^region:/u, ''));
      return region.success ? [{ region: region.data, seasonIndex: Number(seasonIndex), text: String(text) }] : [];
    });
  return { summaries, facts, episodes, chronicle, hooks, commitments: readOpenCommitments(db, query.actorIds ?? [], season, query.commitments) };
}
