import { ContextBondSchema, ContextFactSchema, MemorySummarySchema, PathNodeSchema, TurnActivationSchema } from '@wuyu/shared';
import type { PathNode, ReadSnapshot, TurnActivation } from '@wuyu/shared';
import type { ReadonlyDb } from '../../../infra/db/read/index.ts';

const pathSql = `WITH RECURSIVE path(id) AS (
  SELECT id FROM nodes WHERE id = ?
  UNION SELECT n.parent_id FROM nodes AS n JOIN path AS p ON n.id = p.id WHERE n.parent_id IS NOT NULL
)`;

// No default to the latest head. The caller chooses a branch, and aborted or sibling runs never count.
/** @deprecated 仅供旧格式兼容和测试。线上请用当前分支的引擎快照。 */
export function readSavePath(db: ReadonlyDb, headNodeId: string): {
  path: PathNode[];
  turnActivations: TurnActivation[];
  memory: NonNullable<ReadSnapshot['memory']>;
} {
  const rows = db.all(pathSql + `
    SELECT n.id, n.parent_id, n.role, n.speaker, n.content_canon AS contentCanon,
      n.summary, n.season_index AS seasonIndex FROM nodes AS n JOIN path AS p ON n.id = p.id
  `, headNodeId);
  const nodes = new Map(rows.map(({ parent_id, ...row }) => [
    row.id, { parent: parent_id, node: PathNodeSchema.parse(row) },
  ] as const));
  const path: PathNode[] = [];
  const visited = new Set<string>();
  let current: string | null = headNodeId;
  while (current !== null) {
    const row = nodes.get(current);
    if (!row || visited.has(current) || (row.parent !== null && typeof row.parent !== 'string')) {
      throw new Error('Invalid or missing save head path');
    }
    path.push(row.node);
    visited.add(current);
    current = row.parent;
  }
  path.reverse();
  const turnActivations = db.all(pathSql + `
    SELECT r.user_node AS userNodeId, r.output_node AS outputNodeId, a.lore_id AS loreId,
      a.granularity, n.season_index AS seasonIndex
    FROM turn_activations AS a JOIN turn_runs AS r ON r.id = a.turn_id JOIN nodes AS n ON n.id = r.output_node
    WHERE r.status = 'done' AND r.user_node IN path AND r.output_node IN path
    ORDER BY a.lore_id, r.user_node, r.output_node
  `, headNodeId).map((row) => TurnActivationSchema.parse(row));
  const summaries = db.all(`
    SELECT id, level, owner, from_node AS fromNode, to_node AS toNode, season_index AS seasonIndex,
      text, superseded_by AS supersededBy FROM memory_summaries ORDER BY id
  `).map((row) => MemorySummarySchema.parse(row));
  const bonds = db.all(`
    SELECT id, a, b, summary, source_node AS sourceNode, sealed FROM immutable_bonds ORDER BY id
  `).map(({ sealed, ...row }) => ContextBondSchema.parse({ ...row, sealed: sealed === 1 }));
  const facts = db.all(`
    SELECT subject, predicate, object, node_id AS nodeId FROM memory_facts WHERE retracted = 0 ORDER BY id
  `).map((row) => ContextFactSchema.parse(row));
  return { path, turnActivations, memory: { summaries, bonds, facts } };
}
