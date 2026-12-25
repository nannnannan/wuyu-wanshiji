export * from './daily.ts';
export * from './archive.ts';
export * from './eligibility.ts';
export { playerWorldbook, readPlayerPage } from './player-book.ts';
import { memoryVisibility } from './eligibility.ts';
import type { MemoryPath } from './eligibility.ts';
import { z } from 'zod';
import { CommitmentSchema, ContextFactSchema, MemoryEpisodeSchema, MemoryHookSchema, MemorySummarySchema, NonemptyStringSchema, RegionSchema, ScopeIdSchema } from '@wuyu/shared';
import type { Commitment, PathNode, ReadSnapshot } from '@wuyu/shared';
import { literalFtsQuery, literalTrigramTerms } from '../../infra/db/read/index.ts';
import type { DbReader, DbRow, ReadonlyStatement } from '../../infra/db/read/index.ts';

const shortText = z.string().trim().min(1);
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

export function readJade(db: DbReader, threadId?: string, path?: ReadonlySet<string>) {
  const branch=path ? JSON.stringify([...path]) : undefined;
  // Keep legacy mailbox records readable. V9 evidence follows both ends of the delivery.
  const where=branch ? ` AND (origin_node_id IS NULL OR origin_node_id IN (SELECT value FROM json_each(?)))
    AND (delivered_node_id IS NULL OR delivered_node_id IN (SELECT value FROM json_each(?)))` : '';
  return db.all(`SELECT id, sender, thread_id AS threadId, season_index AS seasonIndex, kind, content,
    deliver_after_online_min AS deliverAfterOnlineMin, status, delivered_at AS deliveredAt, read_at AS readAt,
    created_at AS createdAt FROM jade_messages WHERE (? IS NULL OR thread_id = ?) ${where} ORDER BY created_at, rowid`,
  threadId ?? null, threadId ?? null,...(branch ? [branch,branch] : [])).map((row) => z.strictObject({
    id: z.string(), sender: z.string(), threadId: z.string(), seasonIndex: z.int(), kind: JadeDraftSchema.shape.kind.unwrap(),
    content: z.string(), deliverAfterOnlineMin: z.int().nullable(), status: z.enum(['queued', 'delivered', 'read', 'expired']),
    deliveredAt: z.string().nullable(), readAt: z.string().nullable(), createdAt: z.string(),
  }).parse(row));
}
export type JadeMessage = ReturnType<typeof readJade>[number];

export function jadeThread(db: DbReader, threadId: string, npcId: string, seasonIndex: number, path?: ReadonlySet<string>): PathNode[] {
  const messages = readJade(db, threadId, path).filter((msg) => msg.seasonIndex <= seasonIndex
    && (msg.status === 'delivered' || msg.status === 'read') && (msg.sender === 'player' || msg.sender === npcId));
  return messages.map((msg) => ({
    id: msg.id, role: msg.sender === 'player' ? 'user' : 'narrator', speaker: msg.sender,
    contentCanon: msg.content, summary: null, seasonIndex: msg.seasonIndex,
  }));
}

export function readChronicle(db: DbReader, throughSeason?: number, path?: ReadonlySet<string>) {
  const hidden = new Set(path ? db.all('SELECT chronicle_id,node_id FROM crisis_events').filter((r) => !path.has(String(r.node_id))).map((r) => r.chronicle_id) : []);
  return db.all(`SELECT id, season_index AS seasonIndex, scope, title, text, job_id AS jobId, created_at AS createdAt
    FROM chronicle WHERE (? IS NULL OR season_index <= ?)
    AND (? IS NULL OR close_node_id IS NULL OR close_node_id IN (SELECT value FROM json_each(?3)))
    ORDER BY season_index, id`, throughSeason ?? null, throughSeason ?? null, path ? JSON.stringify([...path]) : null).filter((row) => !hidden.has(row.id))
    .map((row) => z.strictObject({ id: z.int(), seasonIndex: z.int(), scope: ChronicleDraftSchema.shape.scope.unwrap(),
      title: z.string(), text: z.string(), jobId: z.string().nullable(), createdAt: z.string() }).parse(row));
}

export interface MemoryQuery {
  locationId?: string | null;
  actorIds?: readonly string[];
  terms?: readonly string[];
  entityMatches?: readonly string[];
  ownersOnly?: readonly string[];
  actorRecall?: { min: number; max: number; groups: readonly (readonly string[])[] };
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
  if (!statement(db, "SELECT 1 FROM commitments WHERE status = 'open' LIMIT 1").get()) return [];
  const actorJson = JSON.stringify(actors);
  return statement(db, `SELECT id, counterparty, kind, summary, status, opened_season AS openedSeason, due_season AS dueSeason,
    location_id AS locationId, source_node AS sourceNode, updated_seq AS updatedSeq FROM commitments
    WHERE status = 'open' AND (counterparty IN (SELECT value FROM json_each(?1)) OR due_season <= ?2)
    ORDER BY (counterparty IN (SELECT value FROM json_each(?1))) DESC, due_season IS NULL, due_season, opened_season, id LIMIT ?3`).all(
  actorJson, season + 1, commitmentLimit).map((row) => CommitmentSchema.parse(row));
}

const kinds = ['summary', 'episode', 'fact', 'hook'] as const;
type DocKind = typeof kinds[number];
const entityLimit = 24;
const perTermLimit = 16;
const summaryColumns = `id, level, owner, from_node AS fromNode, to_node AS toNode, season_index AS seasonIndex,
  text, superseded_by AS supersededBy`;
const summaryBounds = 'd.from_node AS fromNode, d.to_node AS toNode, d.level, d.owner';
const kindTables = { summary: 'memory_summaries', episode: 'memory_episodes', fact: 'memory_facts', hook: 'memory_hooks' } as const;
const pathConstraints = {
  summary: 'AND (d.from_node IS NULL OR d.from_node IN path) AND (d.to_node IS NULL OR d.to_node IN path)',
  episode: 'AND (d.node_id IS NULL OR d.node_id IN path)',
  fact: `AND (d.node_id IS NULL OR d.node_id IN path) AND d.retracted = 0 AND NOT EXISTS (
    SELECT 1 FROM memory_fact_retractions WHERE fact_id = d.id AND by_node_id IN path)`,
  hook: `AND d.origin_node IN path AND (SELECT status FROM memory_hook_events WHERE hook_id = d.id AND node_id IN path
    ORDER BY seq DESC LIMIT 1) IN ('open', 'progressed')`,
};

/** Source text is loaded by primary key only after bounded FTS and entity lookups. An off-branch
 * flood can exhaust a shortlist, so replay the affected indexed seek with path filtering before LIMIT. */
export function readMemory(db: DbReader, path: MemoryPath, season: number,
  query: MemoryQuery = {}): NonNullable<ReadSnapshot['memory']> {
  const { positions: members, validSource, validRange, visible: onPath, coveredBy } = memoryVisibility(db, path);
  const owners = query.ownersOnly && new Set(query.ownersOnly);
  const activeSummary = ({ id, level, owner, fromNode, toNode }: DbRow) => {
    if ((owners && !owners.has(String(owner))) || !validRange(id, fromNode, toNode)) return false;
    if (level !== 1 || owner !== 'world' || members.get(String(toNode)) !== (members.get(String(fromNode)) ?? -2) + 1) return true;
    const replacement = coveredBy(toNode);
    return replacement === undefined || replacement === id;
  };
  let packedPath: string | undefined;
  const pathParam = () => packedPath ??= JSON.stringify([...members.keys()].filter(onPath));
  const focus = new Map<string, number>([['player', 1]]);
  if (query.locationId) focus.set(query.locationId, 5);
  for (const id of new Set(query.actorIds?.slice(0, 24))) if (!focus.has(id)) focus.set(id, 3);
  // Trigram FTS cannot index a two-character name. Resolve exact names and aliases
  // to the same entity postings used by the scene, without expanding the cast.
  for (const id of query.entityMatches?.slice(0, 8) ?? []) focus.set(id, 6);
  const short = query.terms?.filter((term) => /^\p{Script=Han}{2}$/u.test(term)).slice(0, 8);
  if (short?.length) {
    for (const name of short) focus.set(name, 6);
    for (const { id, lore_id } of statement(db, `SELECT id, lore_id FROM entities
      WHERE name IN (SELECT value FROM json_each(?)) LIMIT 16`).all(JSON.stringify(short))) {
      focus.set(String(id), 6);
      if (lore_id) focus.set(String(lore_id), 6);
    }
  }
  const pools = { summary: new Map<string, number>(), episode: new Map<string, number>(), fact: new Map<string, number>(), hook: new Map<string, number>() };
  const accumulate = (kind: DocKind, id: string, score: number) => pools[kind].set(id, (pools[kind].get(id) ?? 0) + score);
  const flags = statement(db, `SELECT
    EXISTS(SELECT 1 FROM memory_summaries) AS s,
    EXISTS(SELECT 1 FROM memory_episodes) AS e,
    EXISTS(SELECT 1 FROM memory_facts) AS f,
    EXISTS(SELECT 1 FROM memory_hooks) AS h,
    EXISTS(SELECT 1 FROM memory_entities WHERE doc_kind='summary') AS es,
    EXISTS(SELECT 1 FROM memory_entities WHERE doc_kind='episode') AS ee,
    EXISTS(SELECT 1 FROM memory_entities WHERE doc_kind='fact') AS ef,
    EXISTS(SELECT 1 FROM memory_entities WHERE doc_kind='hook') AS eh,
    EXISTS(SELECT 1 FROM memory_fact_retractions) AS r,
    EXISTS(SELECT 1 FROM chronicle) AS c,
    EXISTS(SELECT 1 FROM commitments WHERE status='open') AS o`).get()!;
  const hasAny: Record<DocKind, boolean> = {
    summary: !!flags.s,
    episode: !!flags.e,
    fact: !!flags.f,
    hook: !!flags.h,
  };
  const hasEntity: Record<DocKind, boolean> = {
    summary: !!flags.es,
    episode: !!flags.ee,
    fact: !!flags.ef,
    hook: !!flags.eh,
  };
  const indexed = statement(db, `SELECT doc_id FROM memory_entities WHERE entity_id = ? AND doc_kind = ? AND season_index <= ?
    ORDER BY season_index DESC, rowid DESC LIMIT ${entityLimit} OFFSET ?`);
  const seeks = new Map<DocKind, [string, number, DbRow[]][]>();
  const zeroEpisodeEntities = new Set<string>();
  for (const kind of kinds) {
    if (!hasAny[kind] || !hasEntity[kind]) continue;
    const wanted = owners && (kind === 'summary' || kind === 'episode') ? new Map([...owners].map((id) => [id, 3]))
      : kind === 'summary' ? new Map([...focus, ['world', 1]]) : focus;
    for (const [id, weight] of wanted) {
      const hits = indexed.all(id, kind, season, 0);
      if (kind === 'episode' && hits.length === 0) zeroEpisodeEntities.add(id);
      if (hits.length === entityLimit) {
        const list = seeks.get(kind) ?? [];
        list.push([id, weight, hits]);
        seeks.set(kind, list);
      }
      for (const { doc_id } of hits) accumulate(kind, String(doc_id), weight);
    }
  }
  const hasRetractions = hasAny.fact && !!flags.r;
  // Quotas preserve different kinds of evidence within Top-24, plus a separate open-hook lane.
  const fetchRows = (kind: DocKind, ids: readonly string[]): DbRow[] => {
    if (!ids.length) return [];
    const inIds = kind === 'hook' ? 'SELECT value FROM json_each(?)' : 'SELECT CAST(value AS INTEGER) FROM json_each(?)';
    const table = kindTables[kind];
    // Rank on compact metadata. Don't copy historical prose across the SQLite boundary
    // until the final Top-K has been selected.
    const cols = {
      summary: `d.id, ${summaryBounds}, d.season_index AS seasonIndex`,
      episode: 'id, node_id AS nodeId, season_index AS seasonIndex, importance, owner',
      fact: 'id, node_id AS nodeId, season_index AS seasonIndex',
      hook: 'id, origin_node AS originNode, season_index AS seasonIndex',
    }[kind];
    const rows = statement(db, `SELECT ${cols} FROM ${table} d
      WHERE d.id IN (${inIds}) AND d.season_index <= ?`
      + (kind === 'fact' ? ' AND retracted = 0' : '')).all(JSON.stringify(ids), season);
    if (kind === 'fact' && rows.length) {
      const withdrawn = hasRetractions
        ? new Set(statement(db, `SELECT fact_id, by_node_id, superseded_by_fact_id FROM memory_fact_retractions
          WHERE fact_id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(rows.map(({ id }) => id)))
          .filter(({ by_node_id, superseded_by_fact_id }) => validSource('fact:' + superseded_by_fact_id, by_node_id)).map(({ fact_id }) => fact_id))
        : undefined;
      return rows.filter(({ id, nodeId }) => validSource('fact:' + id, nodeId) && (!withdrawn || !withdrawn.has(id!)));
    }
    if (kind === 'summary') return rows.filter(activeSummary);
    if (kind === 'episode') return rows.filter(({ id, nodeId, owner }) => (!owners || owners.has(String(owner))) && validSource('episode:' + id, nodeId));
    if (kind === 'hook' && rows.length) {
      const last = statement(db, 'SELECT seq, status, note, node_id FROM memory_hook_events WHERE hook_id = ? ORDER BY seq DESC LIMIT 24');
      return rows.flatMap((row) => {
        if (!validSource('hook:' + row.id, row.originNode)) return [];
        const recent = last.all(row.id!);
        const usable = ({ seq, node_id }: DbRow) => validSource('hook-event:' + seq, node_id);
        const event = recent.find(usable) ?? (recent.length < 24 ? undefined : db.all(`SELECT seq, status, note, node_id FROM memory_hook_events
          WHERE hook_id = ? AND node_id IN (SELECT value FROM json_each(?)) ORDER BY seq DESC`, row.id!, pathParam()).find(usable));
        return event?.status === 'open' || event?.status === 'progressed'
          ? [{ ...row, status: event.status, note: event.note! }] : [];
      });
    }
    return rows;
  };
  // Continue an exhausted posting list by rowid until this branch has its quota.
  // Repeated trigrams in the same phrase often share a page of hits.
  const checked = new Map<string, boolean>();
  const fts = statement(db, 'SELECT rowid, doc_ref FROM memory_fts WHERE memory_fts MATCH ? AND rowid < ? ORDER BY rowid DESC LIMIT ?');
  const ftsPreflight = statement(db, 'SELECT rowid, doc_ref, text FROM memory_fts WHERE memory_fts MATCH ? ORDER BY rowid DESC LIMIT 32');
  const ftsTerms = literalTrigramTerms(query.terms ?? [], 16);
  if (ftsTerms.length && (hasAny.summary || hasAny.episode || hasAny.fact || hasAny.hook)) {
    const probe = ftsTerms.length > 1 ? ftsPreflight.all(literalFtsQuery(ftsTerms)) : undefined;
    if (probe && probe.length === 0) {
      // Zero documents match any FTS term in this query.
    } else if (probe && probe.length < 32) {
      const refs = probe.map(({ doc_ref }) => String(doc_ref));
      for (const kind of kinds) {
        if (!hasAny[kind]) continue;
        const prefix = kind + ':';
        const ids = refs.filter((ref) => ref.startsWith(prefix) && !checked.has(ref)).map((ref) => ref.slice(prefix.length));
        if (!ids.length) continue;
        for (const id of ids) checked.set(prefix + id, false);
        for (const row of fetchRows(kind, ids)) checked.set(prefix + row.id, true);
      }
      const lowerTexts = probe.map((row) => String(row.text).toLowerCase());
      for (const term of ftsTerms) {
        const needle = term.toLowerCase();
        let remaining = perTermLimit;
        for (let idx = 0; idx < refs.length; idx++) {
          const ref = refs[idx]!;
          if (!checked.get(ref) || !lowerTexts[idx]!.includes(needle)) continue;
          const split = ref.indexOf(':');
          accumulate(ref.slice(0, split) as DocKind, ref.slice(split + 1), 5);
          if (!--remaining) break;
        }
      }
    } else {
      const orderedTerms = [...ftsTerms].sort((a, b) => a.length - b.length);
      const emptySubstrings: string[] = [];
      for (const term of orderedTerms) {
        if (emptySubstrings.some((sub) => term.includes(sub))) continue;
        let remaining = perTermLimit, before = Number.MAX_SAFE_INTEGER, matchedAny = false;
        for (let size = perTermLimit; remaining; size = 128) {
          const hits = fts.all(literalFtsQuery([term]), before, size);
          if (hits.length) matchedAny = true;
          const refs = hits.map(({ doc_ref }) => String(doc_ref));
          for (const kind of kinds) {
            if (!hasAny[kind]) continue;
            const prefix = kind + ':';
            const ids = refs.filter((ref) => ref.startsWith(prefix) && !checked.has(ref)).map((ref) => ref.slice(prefix.length));
            if (!ids.length) continue;
            for (const id of ids) checked.set(prefix + id, false);
            for (const row of fetchRows(kind, ids)) checked.set(prefix + row.id, true);
          }
          for (const ref of refs) if (checked.get(ref)) {
            const split = ref.indexOf(':');
            accumulate(ref.slice(0, split) as DocKind, ref.slice(split + 1), 5);
            if (!--remaining) break;
          }
          if (hits.length < size) break;
          before = Number(hits.at(-1)!.rowid);
        }
        if (!matchedAny) emptySubstrings.push(term);
      }
    }
  }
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
        ${owners && (kind === 'episode' || kind === 'summary') ? 'AND d.owner = i.entity_id' : ''}
        ORDER BY i.season_index DESC, i.rowid DESC LIMIT ${entityLimit}`).all(pathParam(), id, kind, season);
      addMore(more.filter(({ doc_id }) => !considered.has(doc_id)));
    }
    const ordered = rows.sort((a, b) => ranked.get(String(b.id))! - ranked.get(String(a.id))!
      || Number(b.importance ?? 0) - Number(a.importance ?? 0) || Number(b.seasonIndex) - Number(a.seasonIndex)
      || (typeof a.id === 'number' ? Number(b.id) - a.id : byText(String(b.id), String(a.id))));
    const recall = query.actorRecall;
    if (kind !== 'episode' || !recall?.groups.length) return ordered.slice(0,limit);
    // First reserve each participant's own memories, then spend spare slots in the original relevance order.
    const buckets = new Map<string,DbRow[]>();
    const groups = recall.groups.map(ids => {
      const rows: DbRow[] = [];
      for (const id of ids) buckets.set(id,rows);
      return rows;
    });
    for (const row of ordered) buckets.get(String(row.owner))?.push(row);
    // Co-present people share postings. A busy companion must not bury another person's few genuine memories.
    const own = statement(db,`SELECT d.id,d.owner,d.node_id AS nodeId,d.importance,d.season_index AS seasonIndex
      FROM memory_entities i CROSS JOIN memory_episodes d ON d.id=CAST(i.doc_id AS INTEGER)
      WHERE i.entity_id=? AND i.doc_kind='episode' AND d.owner=i.entity_id AND i.season_index<=?
      ORDER BY i.season_index DESC,i.rowid DESC LIMIT 24 OFFSET ?`);
    const ownCheck = statement(db, `SELECT 1 FROM memory_entities WHERE entity_id=? AND doc_kind='episode' AND season_index<=? LIMIT 1`);
    for (const [index,group] of groups.entries()) {
      if (group.length >= recall.min) continue;
      for (const owner of new Set(recall.groups[index]!)) {
        if (owners && !owners.has(owner)) continue;
        if (zeroEpisodeEntities.has(owner) || !ownCheck.get(owner, season)) continue;
        for (let offset = 0; group.length < recall.min; offset += entityLimit) {
          const candidates = own.all(owner,season,offset);
          for (const row of candidates) {
            if (valid.has(String(row.id)) || !validSource('episode:'+row.id,row.nodeId)) continue;
            group.push(row);
            ordered.push(row);
            valid.add(String(row.id));
            if (group.length >= recall.min) break;
          }
          if (candidates.length < entityLimit) break;
        }
      }
    }
    const keep = new Set(groups.flatMap(rows => rows.slice(0,recall.min)));
    const allowed = new Set(groups.flatMap(rows => rows.slice(0,recall.max)));
    const room = Math.max(limit,keep.size,recall.max);
    for (const row of ordered) {
      if (keep.size >= room) break;
      if (!buckets.has(String(row.owner)) || allowed.has(row)) keep.add(row);
    }
    return ordered.filter(row => keep.has(row));
  };

  const documents = (kind: DocKind, hits: readonly DbRow[], columns: string) => {
    if (!hits.length) return [];
    const byId = new Map(statement(db, `SELECT ${columns} FROM ${kindTables[kind]} WHERE id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(hits.map(({ id }) => id))).map((row) => [row.id, row]));
    return hits.map(({ id }) => byId.get(id)!);
  };

  const selectedSummaries = hasAny.summary ? select('summary', 8) : [];
  // Keep a recent world anchor at each level even if a search focuses on one era or one NPC.
  if (hasAny.summary && (!owners || owners.has('world'))) {
    const anchorAll = statement(db, `SELECT id, fromNode, toNode, level, owner FROM (
        SELECT d.id, ${summaryBounds}, d.season_index AS s FROM memory_summaries d
        WHERE d.owner = 'world' AND d.level = 1 AND d.season_index <= ?1 ORDER BY d.season_index DESC, d.id DESC LIMIT 8
      ) UNION ALL SELECT id, fromNode, toNode, level, owner FROM (
        SELECT d.id, ${summaryBounds}, d.season_index AS s FROM memory_summaries d
        WHERE d.owner = 'world' AND d.level = 2 AND d.season_index <= ?1 ORDER BY d.season_index DESC, d.id DESC LIMIT 8
      ) UNION ALL SELECT id, fromNode, toNode, level, owner FROM (
        SELECT d.id, ${summaryBounds}, d.season_index AS s FROM memory_summaries d
        WHERE d.owner = 'world' AND d.level = 3 AND d.season_index <= ?1 ORDER BY d.season_index DESC, d.id DESC LIMIT 8
      )`).all(season);
    for (const level of [1, 2, 3] as const) {
      const recent = anchorAll.filter((r) => Number(r.level) === level);
      const hit = recent.find(activeSummary) ?? (recent.length < 8 ? undefined
        : statement(db, `WITH path(id) AS MATERIALIZED (SELECT value FROM json_each(?))
          SELECT d.id, ${summaryBounds} FROM memory_summaries d WHERE d.owner = 'world' AND d.level = ? AND d.season_index <= ? ${pathConstraints.summary}
          ORDER BY d.season_index DESC, d.id DESC`).all(pathParam(), level, season).find(activeSummary));
      if (hit && !selectedSummaries.some(({ id }) => id === hit.id)) selectedSummaries.push(hit);
    }
  }
  const summaries = documents('summary', selectedSummaries, summaryColumns).map((row) => ({
    id: Number(row.id),
    level: Number(row.level) as 1 | 2 | 3,
    owner: String(row.owner),
    fromNode: row.fromNode === null ? null : String(row.fromNode),
    toNode: row.toNode === null ? null : String(row.toNode),
    seasonIndex: Number(row.seasonIndex),
    text: String(row.text),
    supersededBy: row.supersededBy === null ? null : Number(row.supersededBy),
  }));
  const facts = hasAny.fact
    ? documents('fact', select('fact', 6), 'id, subject, predicate, object, node_id AS nodeId').map((row) => ({
      id: Number(row.id),
      subject: String(row.subject),
      predicate: String(row.predicate),
      object: String(row.object),
      nodeId: row.nodeId === null ? null : String(row.nodeId),
    }))
    : [];
  const episodes = hasAny.episode
    ? documents('episode', select('episode', 10), 'id, owner, text, node_id AS nodeId, season_index AS seasonIndex')
      .map((row) => ({
        id: Number(row.id),
        owner: String(row.owner),
        text: String(row.text),
        nodeId: row.nodeId === null ? null : String(row.nodeId),
        seasonIndex: Number(row.seasonIndex),
      }))
    : [];
  const selectedHooks = hasAny.hook ? select('hook', 6) : [];
  const hooks = selectedHooks.length
    ? documents('hook', selectedHooks, 'id, title, summary, origin_node AS originNode, season_index AS seasonIndex, related_ids_json')
      .map(({ related_ids_json, ...row }, i) => MemoryHookSchema.parse({ ...row, status: selectedHooks[i]!.status,
        summary: selectedHooks[i]!.note || row.summary, relatedIds: JSON.parse(String(related_ids_json)) }))
    : [];
  // Reuse the already indexed branch for the last year's records. Serializing thousands of
  // node IDs on every turn costs more than this lookup, even when there are no chronicles.
  const chronicle = flags.c
    ? statement(db, `SELECT scope, season_index AS seasonIndex, text, close_node_id FROM chronicle
      WHERE season_index = coalesce((SELECT from_season_index FROM clock_ledger WHERE kind='season_advance'
        AND to_season_index=? ORDER BY seq DESC LIMIT 1), ?)
      AND NOT EXISTS (SELECT 1 FROM crisis_events e WHERE e.chronicle_id=chronicle.id) ORDER BY id`).all(season, season - 1)
      .filter(row => onPath(row.close_node_id))
      .flatMap(({ scope, seasonIndex, text }) => {
        const region = RegionSchema.safeParse(scope === 'world' ? 'global' : String(scope).replace(/^region:/u, ''));
        return region.success ? [{ region: region.data, seasonIndex: Number(seasonIndex), text: String(text) }] : [];
      })
    : [];
  const commitments = (query.commitments || flags.o)
    ? readOpenCommitments(db, query.actorIds ?? [], season, query.commitments).filter(pact => onPath(pact.sourceNode))
    : [];
  return { summaries, facts, episodes, chronicle, hooks, commitments };
}
