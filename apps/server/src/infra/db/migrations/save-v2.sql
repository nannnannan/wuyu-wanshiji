-- Keep V1 intact; these are additive runtime capabilities.
CREATE TRIGGER save_mode_no_rekey BEFORE UPDATE OF key ON save_meta
  WHEN NEW.key = 'mode' BEGIN SELECT RAISE(ABORT, 'save mode is immutable'); END;
CREATE TRIGGER clock_anchor_monotone BEFORE UPDATE OF monotonic_anchor_ms ON world_clock
  WHEN NEW.monotonic_anchor_ms < OLD.monotonic_anchor_ms
  BEGIN SELECT RAISE(ABORT, 'clock anchor cannot decrease'); END;
CREATE TRIGGER formal_no_clock_rewind BEFORE UPDATE OF season_index ON world_clock
  WHEN NEW.season_index < OLD.season_index AND (SELECT value FROM save_meta WHERE key = 'mode') = 'formal'
  BEGIN SELECT RAISE(ABORT, 'formal save cannot rewind the season'); END;
CREATE TRIGGER formal_season_requires_ledger BEFORE UPDATE OF season_index ON world_clock
  WHEN NEW.season_index > OLD.season_index AND (SELECT value FROM save_meta WHERE key = 'mode') = 'formal'
    AND NOT EXISTS (
      SELECT 1 FROM clock_ledger WHERE from_season_index = OLD.season_index AND to_season_index = NEW.season_index
      AND (kind = 'reincarnation_leap' OR (kind = 'season_advance' AND NEW.season_index = OLD.season_index + 1))
    )
  BEGIN SELECT RAISE(ABORT, 'formal season requires an advance ledger entry'); END;
CREATE TRIGGER clock_no_delete BEFORE DELETE ON world_clock
  BEGIN SELECT RAISE(ABORT, 'clock cannot be replaced'); END;

CREATE TRIGGER verdict_frozen BEFORE UPDATE ON verdicts BEGIN SELECT RAISE(ABORT, 'frozen verdict'); END;
CREATE TRIGGER formal_no_node_delete BEFORE DELETE ON nodes
  WHEN (SELECT value FROM save_meta WHERE key = 'mode') = 'formal'
  BEGIN SELECT RAISE(ABORT, 'formal save cannot delete nodes'); END;
CREATE TRIGGER formal_no_verdict_delete BEFORE DELETE ON verdicts
  WHEN (SELECT value FROM save_meta WHERE key = 'mode') = 'formal'
  BEGIN SELECT RAISE(ABORT, 'frozen verdict'); END;
CREATE UNIQUE INDEX uq_verdict_attempt ON attempt_ledger(verdict_id) WHERE verdict_id IS NOT NULL;
CREATE INDEX idx_node_swipes ON nodes(swipe_group, swipe_index);
CREATE INDEX idx_runs_user ON turn_runs(user_node, created_at);
CREATE INDEX idx_runs_output ON turn_runs(output_node);
CREATE INDEX idx_deltas_season_seq ON state_deltas(season_index, seq);
ALTER TABLE state_deltas ADD COLUMN resolved_json TEXT CHECK (resolved_json IS NULL OR json_valid(resolved_json));
CREATE TRIGGER sealed_delta_insert BEFORE INSERT ON state_deltas
  WHEN EXISTS (SELECT 1 FROM nodes WHERE id = NEW.node_id AND sealed = 1)
  BEGIN SELECT RAISE(ABORT, 'sealed delta'); END;
CREATE TRIGGER sealed_delta_update BEFORE UPDATE ON state_deltas
  WHEN EXISTS (SELECT 1 FROM nodes WHERE id IN (OLD.node_id, NEW.node_id) AND sealed = 1)
  BEGIN SELECT RAISE(ABORT, 'sealed delta'); END;
CREATE TRIGGER sealed_delta_delete BEFORE DELETE ON state_deltas
  WHEN EXISTS (SELECT 1 FROM nodes WHERE id = OLD.node_id AND sealed = 1)
  BEGIN SELECT RAISE(ABORT, 'sealed delta'); END;
CREATE TABLE state_flags (key TEXT PRIMARY KEY, value_json TEXT NOT NULL CHECK (json_valid(value_json))) STRICT;

ALTER TABLE memory_summaries ADD COLUMN sealed INTEGER NOT NULL DEFAULT 0 CHECK (sealed IN (0,1));
CREATE TRIGGER sealed_summary_update BEFORE UPDATE ON memory_summaries
  WHEN OLD.sealed = 1 BEGIN SELECT RAISE(ABORT, 'sealed summary'); END;
CREATE TRIGGER sealed_summary_delete BEFORE DELETE ON memory_summaries
  WHEN OLD.sealed = 1 BEGIN SELECT RAISE(ABORT, 'sealed summary'); END;

CREATE UNIQUE INDEX uq_baseline_head ON season_baselines(committed_head);
CREATE TRIGGER season_baseline_update BEFORE UPDATE ON season_baselines BEGIN SELECT RAISE(ABORT, 'sealed baseline'); END;
CREATE TRIGGER season_baseline_delete BEFORE DELETE ON season_baselines BEGIN SELECT RAISE(ABORT, 'sealed baseline'); END;
CREATE TABLE sandbox_baselines (
  committed_head TEXT PRIMARY KEY REFERENCES nodes(id),
  season_index INTEGER NOT NULL CHECK (season_index >= 0),
  snapshot_gz BLOB NOT NULL,
  committed_at TEXT NOT NULL
) STRICT;
CREATE TRIGGER sandbox_baseline_mode BEFORE INSERT ON sandbox_baselines
  WHEN (SELECT value FROM save_meta WHERE key = 'mode') IS NOT 'sandbox'
  BEGIN SELECT RAISE(ABORT, 'formal save cannot fork the clock'); END;
CREATE TRIGGER sandbox_baseline_update BEFORE UPDATE ON sandbox_baselines BEGIN SELECT RAISE(ABORT, 'sealed baseline'); END;
CREATE TRIGGER sandbox_baseline_delete BEFORE DELETE ON sandbox_baselines BEGIN SELECT RAISE(ABORT, 'sealed baseline'); END;

CREATE TABLE turn_contexts (
  user_node TEXT PRIMARY KEY REFERENCES nodes(id),
  assembled_gz BLOB NOT NULL
) STRICT;
CREATE TABLE turn_events (
  turn_id TEXT NOT NULL REFERENCES turn_runs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK (seq > 0),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  PRIMARY KEY (turn_id, seq)
) STRICT;
CREATE TABLE response_effects (
  node_id TEXT PRIMARY KEY REFERENCES nodes(id),
  status TEXT NOT NULL CHECK (status IN ('unselected','pending','applied','rejected','ineligible')),
  due_ms INTEGER,
  ticket INTEGER NOT NULL DEFAULT 0 CHECK (ticket >= 0),
  accepted_text TEXT NOT NULL,
  segments_json TEXT NOT NULL CHECK (json_valid(segments_json)),
  CHECK ((due_ms IS NOT NULL) = (status = 'pending'))
) STRICT;
CREATE INDEX idx_response_due ON response_effects(due_ms) WHERE status = 'pending';
ALTER TABLE sim_jobs ADD COLUMN from_head TEXT REFERENCES nodes(id);
ALTER TABLE online_sessions ADD COLUMN online_ms INTEGER CHECK (online_ms >= 0);
ALTER TABLE world_clock ADD COLUMN rollback_locked INTEGER NOT NULL DEFAULT 0 CHECK (rollback_locked IN (0,1));
