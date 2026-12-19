-- V8's per-save revision protects preferences and calibration edits together.
ALTER TABLE context_preferences ADD COLUMN narrative_preset_json TEXT NOT NULL DEFAULT '{}'
  CHECK(json_valid(narrative_preset_json) AND json_type(narrative_preset_json)='object');
CREATE TABLE npc_patches (
  save_id TEXT NOT NULL REFERENCES context_preferences(save_id) ON DELETE CASCADE,
  npc_id TEXT NOT NULL, note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 150),
  updated_at TEXT NOT NULL, PRIMARY KEY(save_id,npc_id)
) STRICT;

-- A version restores editable prose only. Never roll back ledger or visibility metadata.
CREATE TABLE daily_summary_versions (
  version_id INTEGER PRIMARY KEY AUTOINCREMENT,
  summary_id TEXT NOT NULL REFERENCES daily_summaries(id) ON DELETE CASCADE,
  title TEXT NOT NULL, summary_text TEXT NOT NULL,
  generation_mode TEXT NOT NULL CHECK(generation_mode IN ('manual','llm','deterministic')),
  updated_at TEXT NOT NULL, source_node_ids_json TEXT NOT NULL CHECK(json_valid(source_node_ids_json))
) STRICT;
CREATE INDEX idx_daily_version ON daily_summary_versions(summary_id,version_id DESC);

-- A reply owns its cast stamp, length stop and (only on a rebuild) its own frozen context.
ALTER TABLE nodes ADD COLUMN present_npcs_json TEXT CHECK(present_npcs_json IS NULL OR json_valid(present_npcs_json));
ALTER TABLE nodes ADD COLUMN reply_truncated INTEGER NOT NULL DEFAULT 0 CHECK(reply_truncated IN (0,1));
CREATE TABLE rebuilt_turn_contexts (
  turn_id TEXT PRIMARY KEY REFERENCES turn_runs(id) ON DELETE CASCADE,
  context_gz BLOB NOT NULL, brief_gz BLOB NOT NULL
) STRICT;

-- A pre-V9 letter with no verifiable delivery branch cannot be used as daily evidence.
ALTER TABLE daily_summaries ADD COLUMN covered_jade_ids_json TEXT NOT NULL DEFAULT '[]'
  CHECK(json_valid(covered_jade_ids_json) AND json_type(covered_jade_ids_json)='array');
ALTER TABLE jade_messages ADD COLUMN origin_node_id TEXT REFERENCES nodes(id);
ALTER TABLE jade_messages ADD COLUMN delivered_node_id TEXT REFERENCES nodes(id);
CREATE INDEX idx_jade_delivered ON jade_messages(season_index,delivered_at) WHERE delivered_node_id IS NOT NULL;
