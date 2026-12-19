-- ALTER TABLE ADD COLUMN is guarded by the V7 -> V8 transaction (SQLite has no ADD COLUMN IF NOT EXISTS).
ALTER TABLE nodes ADD COLUMN content_revision INTEGER NOT NULL DEFAULT 1 CHECK(content_revision > 0);
ALTER TABLE nodes ADD COLUMN scene_season INTEGER CHECK(scene_season BETWEEN 0 AND 3);
ALTER TABLE nodes ADD COLUMN business_day TEXT;
ALTER TABLE chronicle ADD COLUMN close_node_id TEXT REFERENCES nodes(id);
ALTER TABLE sim_jobs ADD COLUMN input_fingerprint TEXT;
ALTER TABLE context_preferences ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0);
ALTER TABLE daily_summaries ADD COLUMN content_revision INTEGER NOT NULL DEFAULT 1 CHECK(content_revision > 0);
ALTER TABLE daily_summaries ADD COLUMN covered_through_node_id TEXT REFERENCES nodes(id);
ALTER TABLE daily_summaries ADD COLUMN covered_crisis_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE daily_summaries ADD COLUMN covered_delta_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE daily_summaries ADD COLUMN pending_auto_json TEXT CHECK(pending_auto_json IS NULL OR json_valid(pending_auto_json));
ALTER TABLE daily_summaries ADD COLUMN stale INTEGER NOT NULL DEFAULT 0 CHECK(stale IN (0,1));
ALTER TABLE daily_summaries ADD COLUMN stale_reason TEXT;
ALTER TABLE daily_summaries ADD COLUMN season_known INTEGER NOT NULL DEFAULT 0 CHECK(season_known IN (0,1));
ALTER TABLE daily_summaries ADD COLUMN source_fingerprint TEXT NOT NULL DEFAULT '';
ALTER TABLE daily_summaries ADD COLUMN refinement_reason TEXT;

CREATE TABLE IF NOT EXISTS memory_provenance(
  doc_ref TEXT PRIMARY KEY, source_nodes_json TEXT NOT NULL CHECK(json_valid(source_nodes_json)),
  stale INTEGER NOT NULL DEFAULT 0 CHECK(stale IN (0,1)), compacted INTEGER NOT NULL DEFAULT 0 CHECK(compacted IN (0,1))
) STRICT;
CREATE INDEX IF NOT EXISTS idx_memory_provenance_stale ON memory_provenance(doc_ref) WHERE stale=1;
CREATE INDEX IF NOT EXISTS idx_memory_provenance_compact ON memory_provenance(doc_ref) WHERE compacted=1 AND stale=0;
CREATE INDEX IF NOT EXISTS idx_memory_changed_nodes ON nodes(id) WHERE hidden=1 OR edited=1;
CREATE INDEX IF NOT EXISTS idx_memory_ineligible ON response_effects(node_id) WHERE status='ineligible';
CREATE INDEX IF NOT EXISTS idx_chronicle_close ON chronicle(close_node_id);
CREATE INDEX IF NOT EXISTS idx_daily_tasks ON agent_tasks(kind,status) WHERE kind='daily';

-- A V7 manuscript already covers the source ledger entries known at its last edit.
UPDATE daily_summaries SET covered_delta_seq=coalesce((
  SELECT max(d.seq) FROM state_deltas d JOIN json_each(daily_summaries.source_node_ids_json) s ON d.node_id=s.value
  WHERE d.created_at<=daily_summaries.updated_at),0),
  covered_crisis_seq=coalesce((SELECT max(e.seq) FROM crisis_events e JOIN json_each(daily_summaries.source_node_ids_json) s
  ON e.node_id=s.value WHERE e.created_at<=daily_summaries.updated_at AND e.real_day_key=daily_summaries.real_day_key
  AND e.game_year=daily_summaries.game_year),0);

-- A V7 draft has no source versions. Be conservative about edits and aborted replies.
UPDATE daily_summaries SET included_in_context=0 WHERE edited_by_user=0 AND summary_text='今日尚无公开记事。';
UPDATE daily_summaries SET stale=1, stale_reason='旧卷来源曾修改、隐藏或中断，请重新整理。'
WHERE EXISTS (SELECT 1 FROM json_each(source_node_ids_json) src JOIN nodes n ON n.id=src.value
  LEFT JOIN response_effects e ON e.node_id=n.id LEFT JOIN nodes p ON p.id=n.parent_id
  WHERE n.hidden=1 OR n.edited=1 OR (e.status='ineligible' AND p.role='user'));
