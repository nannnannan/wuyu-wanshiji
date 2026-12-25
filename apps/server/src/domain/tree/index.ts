import { TreeNodeSchema } from '@wuyu/shared';
import type { PathNode, TreeNode, TreeQuery, TreeSlice, TurnActivation } from '@wuyu/shared';
import type { DbReader, DbRow, ReadonlyStatement } from '../../infra/db/read/index.ts';

const treeStmts = new WeakMap<DbReader, Map<string, ReadonlyStatement>>();
function treeStmt(db: DbReader, sql: string): ReadonlyStatement {
  let cache = treeStmts.get(db);
  if (!cache) { cache = new Map(); treeStmts.set(db, cache); }
  let stmt = cache.get(sql);
  if (!stmt) { stmt = db.prepare(sql); cache.set(sql, stmt); }
  return stmt;
}

export interface StoryNode extends TreeNode {
  contentRaw: string;
  summary: string | null;
  sceneId: string | null;
  taint: string | null;
  dayInSeason: number | null;
  shichen: number | null;
  sceneSeason?: number | null;
  contentRevision?: number;
  presentNpcIds?: string[];
  businessDay?: string | null;
}

const baseColumns = `n.id, n.parent_id AS parentId, n.role, n.speaker, n.season_index AS seasonIndex,
  n.content_canon AS content, n.hidden, n.edited, n.sealed, n.created_at AS createdAt,
  n.swipe_group AS swipeGroup, n.swipe_index AS swipeIndex, n.content_raw AS contentRaw, n.summary, n.scene_id AS sceneId, n.taint,
  n.day_in_season AS dayInSeason, n.shichen`;
const modern = new WeakSet<DbReader>();
function columns(db: DbReader) {
  const version = modern.has(db) ? 9 : Number(treeStmt(db, 'PRAGMA user_version').get()?.user_version);
  if (version < 8) return baseColumns + ', NULL AS sceneSeason, 1 AS contentRevision, NULL AS businessDay';
  const v8 = baseColumns + ', n.scene_season AS sceneSeason, n.content_revision AS contentRevision, n.business_day AS businessDay';
  if (version < 9) return v8;
  modern.add(db);
  return v8 + ', n.present_npcs_json AS castJson, n.reply_truncated AS clipped';
}
function mapNode(row: DbRow): StoryNode {
  const { contentRaw, summary, sceneId, taint, dayInSeason, shichen, sceneSeason, contentRevision, businessDay, castJson, clipped, hidden, edited, sealed, swipeGroup, swipeIndex, ...rest } = row;
  if (typeof contentRaw !== 'string' || !(summary === null || typeof summary === 'string')
    || !(sceneId === null || typeof sceneId === 'string') || !(taint === null || typeof taint === 'string')
    || !(dayInSeason === null || typeof dayInSeason === 'number') || !(shichen === null || typeof shichen === 'number')) {
    throw new Error('Invalid stored tree node');
  }
  return {
    ...TreeNodeSchema.parse({ ...rest, hidden: hidden === 1, edited: edited === 1, sealed: sealed === 1,
      ...(swipeGroup === null ? {} : { swipeGroup }), ...(swipeIndex === null ? {} : { swipeIndex }) }),
    ...(castJson ? { presentNpcIds: JSON.parse(String(castJson)) as string[] } : {}),
    ...(clipped ? { truncated: true } : {}),
    contentRaw, summary, sceneId, taint, dayInSeason, shichen, sceneSeason: sceneSeason === null ? null : Number(sceneSeason),
    contentRevision: Number(contentRevision), businessDay: typeof businessDay === 'string' ? businessDay : null,
  };
}

export function readNode(db: DbReader, id: string): StoryNode | undefined {
  const row = treeStmt(db, 'SELECT ' + columns(db) + " FROM nodes n WHERE n.id = ? AND n.taint IS NOT 'sandbox_retired'").get(id);
  return row ? mapNode(row) : undefined;
}

export function activeHead(db: DbReader): string | null {
  const id = treeStmt(db, 'SELECT node_id FROM heads WHERE is_active = 1').get()?.node_id;
  return typeof id === 'string' ? id : null;
}

const ancestry = `WITH RECURSIVE path(id) AS (
  SELECT id FROM nodes WHERE id = ?
  UNION SELECT n.parent_id FROM nodes n JOIN path p ON n.id = p.id WHERE n.parent_id IS NOT NULL
)`;

// Hidden nodes still carry topology and historical state.
export function readTreePath(db: DbReader, head: string): StoryNode[] {
  const rows = db.all(ancestry + ' SELECT ' + columns(db) + ' FROM nodes n JOIN path p ON p.id = n.id', head);
  const nodes = new Map(rows.map((row) => [row.id, mapNode(row)] as const));
  const path: StoryNode[] = [];
  let current: string | null = head;
  while (current !== null) {
    const row = nodes.get(current);
    if (!row) throw new Error('Invalid or missing save head path');
    path.push(row);
    nodes.delete(current);
    current = row.parentId;
  }
  return path.reverse();
}

const visibleFloors = new WeakMap<StoryNode, Readonly<PathNode>>();
const concealedFloors = new WeakMap<StoryNode, Readonly<PathNode>>();
// Keep IDs in the prompt path for memory/activation bounds. Hidden prose and its speaker never enter the prompt.
export function promptPath(path: readonly StoryNode[], currentUserNodeId?: string): PathNode[] {
  return path.map((node, i) => {
    const concealed = node.id !== currentUserNodeId && (node.hidden || (node.role === 'user' && path[i + 1]?.role !== 'narrator'));
    const cache = concealed ? concealedFloors : visibleFloors;
    const existing = cache.get(node);
    if (existing) return existing;
    const floor = Object.freeze<PathNode>({ id: node.id, role: concealed ? 'system_note' : node.role, speaker: concealed ? null : node.speaker,
      contentCanon: concealed ? '' : node.content, summary: concealed ? null : node.summary, seasonIndex: node.seasonIndex,
      ...(!concealed && node.presentNpcIds ? { presentNpcIds: node.presentNpcIds } : {}),
      ...(node.dayInSeason === null ? {} : { dayInSeason: node.dayInSeason }),
      ...(node.sceneSeason == null ? {} : { sceneSeason: node.sceneSeason }),
      ...(node.shichen === null ? {} : { shichen: node.shichen }) });
    cache.set(node, floor);
    return floor;
  });
}

export function readActivations(db: DbReader, path: readonly StoryNode[]): TurnActivation[] {
  if (path.length === 0) return [];
  const narratorIds = path.filter(({ role }) => role === 'narrator').map(({ id }) => id);
  if (narratorIds.length === 0) return [];
  const rows = narratorIds.length === 1
    ? treeStmt(db, `SELECT r.user_node, r.output_node, a.lore_id, a.granularity, n.season_index
        FROM turn_activations a JOIN turn_runs r ON r.id = a.turn_id JOIN nodes n ON n.id = r.output_node
        WHERE r.status = 'done' AND r.output_node = ?
        ORDER BY a.lore_id, r.user_node, r.output_node`).all(narratorIds[0]!)
    : treeStmt(db, `SELECT r.user_node, r.output_node, a.lore_id, a.granularity, n.season_index
        FROM turn_activations a JOIN turn_runs r ON r.id = a.turn_id JOIN nodes n ON n.id = r.output_node
        WHERE r.status = 'done' AND r.output_node IN (SELECT value FROM json_each(?))
        ORDER BY a.lore_id, r.user_node, r.output_node`).all(JSON.stringify(narratorIds));
  return rows.map((row) => ({
    userNodeId: String(row.user_node), outputNodeId: String(row.output_node), loreId: String(row.lore_id),
    granularity: Number(row.granularity) as TurnActivation['granularity'], seasonIndex: Number(row.season_index),
  }));
}

export function readTree(db: DbReader, query: TreeQuery = {}): TreeSlice {
  const head = activeHead(db);
  const from = query.from ?? (head ? readTreePath(db, head)[0]?.id : undefined);
  if (!from) return { nodes: [], activeHead: head, truncated: false };
  if (!readNode(db, from)) throw new Error('Invalid or missing save head path');
  const limit = 500;
  const depth = Math.min(query.depth ?? 100, 100);
  const rows = db.all(`WITH RECURSIVE subtree(id, level) AS (
      SELECT ?, 0 UNION ALL SELECT n.id, s.level + 1 FROM nodes n JOIN subtree s ON n.parent_id = s.id
      WHERE s.level <= ? AND n.taint IS NOT 'sandbox_retired' LIMIT ?
    )
    SELECT ${columns(db)}, s.level FROM nodes n JOIN subtree s ON s.id = n.id
    ORDER BY s.level, n.created_at, n.swipe_index, n.id`, from, depth, limit + 1);
  return { activeHead: head, truncated: rows.length > limit || rows.some(({ level }) => Number(level) > depth),
    nodes: rows.filter(({ level }) => Number(level) <= depth).slice(0, limit).map(({ level: _, ...row }) => {
      const { contentRaw: _raw, summary: _summary, taint: _taint, sceneId: _scene, dayInSeason: _day, shichen: _shichen, sceneSeason: _season, businessDay: _dayKey, contentRevision: _revision, presentNpcIds: _cast, ...node } = mapNode(row);
      return node;
    }) };
}

export function readCheckpoints(db: DbReader) {
  return db.all('SELECT name, node_id AS nodeId, created_at AS createdAt FROM checkpoints ORDER BY name')
    .map(({ name, nodeId, createdAt }) => ({ name: String(name), nodeId: String(nodeId), createdAt: String(createdAt) }));
}
