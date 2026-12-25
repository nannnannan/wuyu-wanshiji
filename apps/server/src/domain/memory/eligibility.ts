import type { DbReader, ReadonlyStatement } from '../../infra/db/read/index.ts';

const stmts = new WeakMap<DbReader, Map<string, ReadonlyStatement>>();
function stmt(db: DbReader, sql: string): ReadonlyStatement {
  let cache = stmts.get(db);
  if (!cache) { cache = new Map(); stmts.set(db, cache); }
  let compiled = cache.get(sql);
  if (!compiled) { compiled = db.prepare(sql); cache.set(sql, compiled); }
  return compiled;
}

/** Opening prose also has an ineligible effect, but its parent is the root, not a player's question. */
export function ineligibleMemoryNodes(db: DbReader): Set<string> {
  return new Set(stmt(db, `SELECT n.id FROM response_effects e JOIN nodes n ON n.id = e.node_id
    JOIN nodes p ON p.id = n.parent_id WHERE e.status = 'ineligible' AND p.role = 'user'`).all().map(({ id }) => String(id)));
}

export function isMemoryEligibleNode(node: { id: string; role: string; hidden?: boolean },
  ineligible: ReadonlySet<string>): boolean {
  return !node.hidden && node.role !== 'system_note' && !ineligible.has(node.id);
}

export type MemoryPath = readonly { id: string }[] | ReadonlyMap<string, number> | ReadonlySet<string>;

/** A compacted interval is valid only on the path containing both its endpoints.
 * Old one-turn summaries lack a kind. Only an applied task proves that such a row is a compaction. */
export function memoryVisibility(db: DbReader, path: MemoryPath) {
  const positions = 'get' in path ? path : new Map(('has' in path ? [...path] : path.map(({ id }) => id)).map((id, i) => [id, i]));
  const hidden = ineligibleMemoryNodes(db);
  const edited = new Set<string>();
  for (const row of stmt(db, 'SELECT id, hidden, edited FROM nodes WHERE hidden=1 OR edited=1').all()) {
    if (row.hidden) hidden.add(String(row.id));
    if (row.edited) edited.add(String(row.id));
  }
  const stale = new Set(stmt(db, 'SELECT doc_ref FROM memory_provenance WHERE stale=1').all().map(({ doc_ref }) => String(doc_ref)));
  const visible = (id: unknown) => id === null || (typeof id === 'string' && positions.has(id) && (hidden.size === 0 || !hidden.has(id)));
  const provByRef = stmt(db, 'SELECT 1 FROM memory_provenance WHERE doc_ref = ?');
  const validSource = (ref: string, id: unknown) => visible(id) && (stale.size === 0 || !stale.has(ref))
    && (edited.size === 0 || !(edited.has(String(id)) && !provByRef.get(ref)));
  // A legacy multi-turn summary did not record its interior sources. An edit anywhere
  // inside the interval invalidates it, including edits made before this save was upgraded.
  const changed = hidden.size === 0 && edited.size === 0 ? [] : [...hidden, ...edited].flatMap((id) => positions.get(id) ?? []);
  const provSummary = stmt(db, "SELECT 1 FROM memory_provenance WHERE doc_ref = 'summary:' || ? AND stale=0");
  const validRange = (id: unknown, from: unknown, to: unknown) => {
    if (!visible(from) || !visible(to) || (stale.size > 0 && stale.has('summary:' + id))) return false;
    if (!changed.length) return true;
    const start = positions.get(String(from)), end = positions.get(String(to));
    return start === undefined || end === undefined || !changed.some((i) => start <= i && i <= end)
      || !!provSummary.get(String(id));
  };
  let covered: Map<number, number> | undefined;
  const coveredBy = (nodeId: unknown) => {
    if (!covered) {
      covered = new Map<number, number>();
      const ranges = stmt(db, `SELECT d.id, d.from_node, d.to_node, p.compacted FROM memory_summaries d
        LEFT JOIN memory_provenance p ON p.doc_ref = 'summary:' || d.id
        WHERE d.level=1 AND d.owner='world' AND (p.doc_ref IS NULL OR (p.compacted=1 AND p.stale=0)) ORDER BY d.id`).all();
      const compactorCheck = ranges.length ? stmt(db, `SELECT 1 FROM agent_tasks t JOIN proposal_queue q ON q.task_id=t.id
        WHERE t.role='memory_compactor' AND t.scope=? AND q.status IN ('applied','rebased')
        AND json_extract(t.output_json, '$.summaries[0].text') = (SELECT text FROM memory_summaries WHERE id=?)`) : undefined;
      for (const { id, from_node, to_node, compacted } of ranges) {
        const start = positions.get(String(from_node)), end = positions.get(String(to_node));
        if (start === undefined || end === undefined || start >= end || !validRange(id, from_node, to_node)) continue;
        if (!compacted && end === start + 1 && !compactorCheck!.get('memory_segment:' + from_node + ':' + to_node, id!)) continue;
        for (let i = start + 1; i <= end; i++) covered.set(i, Number(id));
      }
    }
    return covered.get(positions.get(String(nodeId)) ?? -1);
  };
  return { positions, hidden, stale, visible, validSource, validRange, coveredBy };
}
