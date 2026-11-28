-- Additive V4 extension. Keep the sealed delta table and its original CHECK intact.
CREATE TABLE IF NOT EXISTS state_delta_merge_sources (
  seq INTEGER PRIMARY KEY REFERENCES state_deltas(seq) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('npc_life', 'steward'))
) STRICT;
CREATE TRIGGER IF NOT EXISTS merge_source_immutable BEFORE UPDATE ON state_delta_merge_sources
BEGIN SELECT RAISE(ABORT, 'immutable merge source'); END;
CREATE TRIGGER IF NOT EXISTS merge_source_sealed_delete BEFORE DELETE ON state_delta_merge_sources
WHEN EXISTS (SELECT 1 FROM state_deltas d JOIN nodes n ON n.id = d.node_id WHERE d.seq = OLD.seq AND n.sealed = 1)
BEGIN SELECT RAISE(ABORT, 'sealed delta'); END;
ALTER TABLE agent_tasks ADD COLUMN input_json TEXT CHECK (input_json IS NULL OR json_valid(input_json));
ALTER TABLE agent_tasks ADD COLUMN notes_json TEXT CHECK (notes_json IS NULL OR json_valid(notes_json));
ALTER TABLE proposal_queue ADD COLUMN base_head TEXT;
ALTER TABLE proposal_queue ADD COLUMN base_seq INTEGER;
ALTER TABLE proposal_queue ADD COLUMN effects_json TEXT CHECK (effects_json IS NULL OR json_valid(effects_json));
ALTER TABLE scene_locks ADD COLUMN scene_scope TEXT;

-- Retain the version clock even when switching to a branch where an entity does not exist.
CREATE TABLE IF NOT EXISTS entity_versions (id TEXT PRIMARY KEY, version INTEGER NOT NULL) STRICT;
INSERT OR IGNORE INTO entity_versions SELECT id, version FROM entities;
INSERT OR IGNORE INTO save_meta(key, value) SELECT 'delta_seq_highwater', CAST(coalesce(max(seq), 0) AS TEXT) FROM state_deltas;
CREATE INDEX IF NOT EXISTS idx_tasks_scope_active ON agent_tasks(role, scope_key, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_proposals_task ON proposal_queue(task_id) WHERE task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_deferred_actor ON deferred_effects(entity_id, proposal_seq);

CREATE TABLE IF NOT EXISTS fortune_arc_responses (
  arc_id TEXT NOT NULL REFERENCES fortune_arcs(id),
  shown_user_node TEXT NOT NULL,
  PRIMARY KEY (arc_id, shown_user_node)
) STRICT;
