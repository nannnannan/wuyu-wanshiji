-- Keep the historical quarter ordinal and ledger spelling. A formal step now spans four quarters.
DROP TRIGGER formal_season_requires_ledger;
CREATE TRIGGER formal_season_requires_ledger BEFORE UPDATE OF season_index, year ON world_clock
  WHEN (NEW.season_index <> OLD.season_index OR NEW.year <> OLD.year)
    AND (SELECT value FROM save_meta WHERE key = 'mode') = 'formal'
    AND NOT EXISTS (
      SELECT 1 FROM clock_ledger WHERE from_season_index = OLD.season_index AND to_season_index = NEW.season_index
      AND (kind = 'reincarnation_leap' OR (kind = 'season_advance'
        AND NEW.season_index = OLD.season_index + 4 AND NEW.year = OLD.year + 1))
    )
  BEGIN SELECT RAISE(ABORT, 'formal year requires an advance ledger entry'); END;

-- The mode lives in save_meta, which a partial unique index cannot inspect. Enforce the
-- same day key inside SQLite, under its writer lock, only for formal saves.
DROP INDEX uq_one_advance_per_day;
CREATE INDEX idx_clock_advance_day ON clock_ledger(real_local_day)
  WHERE kind IN ('season_advance', 'reincarnation_leap');
CREATE TRIGGER formal_daily_quota BEFORE INSERT ON clock_ledger
  WHEN NEW.kind IN ('season_advance', 'reincarnation_leap')
    AND (SELECT value FROM save_meta WHERE key = 'mode') = 'formal'
    AND EXISTS (SELECT 1 FROM clock_ledger WHERE real_local_day = NEW.real_local_day
      AND kind IN ('season_advance', 'reincarnation_leap'))
  BEGIN SELECT RAISE(ABORT, 'formal daily quota already used'); END;

-- The branch anchor is a story node. Readers resolve the closest ancestor per day/year.
CREATE TABLE daily_summaries (
  id TEXT PRIMARY KEY, save_id TEXT NOT NULL, branch_id TEXT NOT NULL REFERENCES nodes(id),
  real_day_key TEXT NOT NULL, game_year INTEGER NOT NULL CHECK(game_year > 0),
  season INTEGER NOT NULL CHECK(season BETWEEN 0 AND 3),
  title TEXT NOT NULL, summary_text TEXT NOT NULL,
  key_events_json TEXT NOT NULL CHECK(json_valid(key_events_json)),
  relation_changes_json TEXT NOT NULL CHECK(json_valid(relation_changes_json)),
  obsession_shifts_json TEXT NOT NULL CHECK(json_valid(obsession_shifts_json)),
  crisis_notes_json TEXT NOT NULL CHECK(json_valid(crisis_notes_json)),
  source_node_ids_json TEXT NOT NULL CHECK(json_valid(source_node_ids_json)),
  source_turn_count INTEGER NOT NULL CHECK(source_turn_count >= 0),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN (0,1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
  included_in_context INTEGER NOT NULL DEFAULT 1 CHECK(included_in_context IN (0,1)),
  priority INTEGER NOT NULL DEFAULT 50 CHECK(priority BETWEEN 0 AND 100),
  edited_by_user INTEGER NOT NULL DEFAULT 0 CHECK(edited_by_user IN (0,1)),
  generation_mode TEXT NOT NULL CHECK(generation_mode IN ('deterministic','llm','manual')),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(real_day_key, game_year, branch_id)
) STRICT;
CREATE TABLE context_preferences (
  save_id TEXT PRIMARY KEY, preferences_json TEXT NOT NULL CHECK(json_valid(preferences_json))
) STRICT;
CREATE TABLE crisis_config (
  save_id TEXT PRIMARY KEY, config_json TEXT NOT NULL CHECK(json_valid(config_json)),
  draw_seq INTEGER NOT NULL DEFAULT 0
) STRICT;

-- A public template snapshot survives subsequent catalog edits. Events, not a mutable
-- global pointer, determine the stage for each path through the story tree.
CREATE TABLE save_crises (
  id TEXT PRIMARY KEY, save_id TEXT NOT NULL, branch_id TEXT NOT NULL REFERENCES nodes(id),
  template_id TEXT NOT NULL, pool_type TEXT NOT NULL CHECK(pool_type IN ('periodic','irregular')),
  template_json TEXT NOT NULL CHECK(json_valid(template_json)),
  start_year INTEGER NOT NULL, seed TEXT NOT NULL, created_at TEXT NOT NULL
) STRICT;
CREATE TABLE crisis_events (
  seq INTEGER PRIMARY KEY, crisis_id TEXT NOT NULL REFERENCES save_crises(id),
  node_id TEXT NOT NULL REFERENCES nodes(id), game_year INTEGER NOT NULL, real_day_key TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('latent','erupted','escalating','resolved','subsided')),
  public_text TEXT NOT NULL, response TEXT, chronicle_id INTEGER REFERENCES chronicle(id),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_crisis_node ON crisis_events(node_id, seq);
CREATE INDEX idx_crisis_path ON crisis_events(crisis_id, seq);
CREATE UNIQUE INDEX idx_crisis_chronicle ON crisis_events(chronicle_id);
CREATE INDEX idx_crisis_day ON crisis_events(real_day_key, game_year);
CREATE TABLE crisis_cooldowns (
  event_seq INTEGER PRIMARY KEY REFERENCES crisis_events(seq), crisis_id TEXT NOT NULL REFERENCES save_crises(id), template_id TEXT NOT NULL, until_year INTEGER NOT NULL
) STRICT;
