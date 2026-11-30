-- The old ledgers and their sealed rows are never rewritten. Only projections are rebuilt.
CREATE TABLE IF NOT EXISTS scene_projection (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  sub_location TEXT,
  present_npcs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(present_npcs_json)),
  companions_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(companions_json))
) STRICT;
INSERT OR IGNORE INTO scene_projection(id, sub_location, present_npcs_json, companions_json) VALUES (1, NULL, '[]', '[]');

CREATE TABLE IF NOT EXISTS commitments (
  id TEXT PRIMARY KEY,
  counterparty TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('promise', 'debt', 'rendezvous', 'quest')),
  summary TEXT NOT NULL CHECK (length(summary) <= 240),
  status TEXT NOT NULL CHECK (status IN ('open', 'fulfilled', 'broken', 'expired')),
  opened_season INTEGER NOT NULL,
  due_season INTEGER,
  location_id TEXT,
  source_node TEXT NOT NULL REFERENCES nodes(id),
  updated_seq INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_commitments_open ON commitments(status, counterparty, due_season) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS memory_fact_retractions (
  fact_id INTEGER NOT NULL REFERENCES memory_facts(id),
  by_node_id TEXT NOT NULL REFERENCES nodes(id),
  superseded_by_fact_id INTEGER REFERENCES memory_facts(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (fact_id, by_node_id)
) STRICT;

CREATE TABLE IF NOT EXISTS memory_hooks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) <= 80),
  summary TEXT NOT NULL CHECK (length(summary) <= 400),
  origin_node TEXT NOT NULL REFERENCES nodes(id),
  season_index INTEGER NOT NULL,
  related_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(related_ids_json)),
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS memory_hook_events (
  seq INTEGER PRIMARY KEY,
  hook_id TEXT NOT NULL REFERENCES memory_hooks(id),
  node_id TEXT NOT NULL REFERENCES nodes(id),
  status TEXT NOT NULL CHECK (status IN ('open', 'progressed', 'resolved', 'dormant')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_hook_events_hook ON memory_hook_events(hook_id, seq);

CREATE TABLE IF NOT EXISTS memory_entities (
  doc_kind TEXT NOT NULL CHECK (doc_kind IN ('summary', 'episode', 'fact', 'hook')),
  doc_id TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  season_index INTEGER NOT NULL,
  PRIMARY KEY (doc_kind, doc_id, entity_id)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_memory_entities_lookup ON memory_entities(entity_id, doc_kind, season_index DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
  doc_ref UNINDEXED, owner UNINDEXED, text, tokenize = 'trigram'
);

CREATE TABLE world_overlay_v5 (
  lore_id TEXT NOT NULL,
  field TEXT NOT NULL CHECK (field IN (
    'status','alive','realm','location_id','faction_id','content_note','title_alias','public_append','persona_shift'
  )),
  value TEXT NOT NULL,
  since_season_index INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('season_sim','judge','extractor','steward','reincarnation_leap','sandbox')),
  delta_seq INTEGER,
  PRIMARY KEY (lore_id, field)
) STRICT;
INSERT INTO world_overlay_v5 SELECT * FROM world_overlay;
DROP TABLE world_overlay;
ALTER TABLE world_overlay_v5 RENAME TO world_overlay;

ALTER TABLE dynamic_lore ADD COLUMN location_id TEXT;
ALTER TABLE dynamic_lore ADD COLUMN faction_id TEXT;
ALTER TABLE dynamic_lore ADD COLUMN importance TEXT NOT NULL DEFAULT 'B' CHECK (importance IN ('S','A','B'));
ALTER TABLE dynamic_lore ADD COLUMN activation TEXT NOT NULL DEFAULT 'keyword' CHECK (activation IN ('bound','keyword'));
ALTER TABLE dynamic_lore ADD COLUMN bind_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(bind_json));
ALTER TABLE dynamic_lore ADD COLUMN body_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(body_json));
ALTER TABLE dynamic_lore ADD COLUMN updated_node TEXT;

CREATE VIRTUAL TABLE IF NOT EXISTS dynamic_lore_fts USING fts5(
  lore_id UNINDEXED, title, summary_compact, content_core, keys_text, tokenize = 'trigram'
);

-- Numbered source rows use their existing identifiers. Dynamic lore uses its projection rowid
-- internally so that changing a body or restoring a branch replaces precisely one FTS document.
CREATE TRIGGER dynamic_lore_fts_v5_insert AFTER INSERT ON dynamic_lore BEGIN
  INSERT INTO dynamic_lore_fts(rowid, lore_id, title, summary_compact, content_core, keys_text)
  VALUES (NEW.rowid, NEW.id, NEW.title, NEW.summary_compact, NEW.content_core, NEW.keys_json);
END;
CREATE TRIGGER dynamic_lore_fts_v5_update AFTER UPDATE OF title, summary_compact, content_core, keys_json ON dynamic_lore
  WHEN OLD.title <> NEW.title OR OLD.summary_compact <> NEW.summary_compact OR OLD.content_core <> NEW.content_core OR OLD.keys_json <> NEW.keys_json BEGIN
  DELETE FROM dynamic_lore_fts WHERE rowid = OLD.rowid;
  INSERT INTO dynamic_lore_fts(rowid, lore_id, title, summary_compact, content_core, keys_text)
  VALUES (NEW.rowid, NEW.id, NEW.title, NEW.summary_compact, NEW.content_core, NEW.keys_json);
END;
CREATE TRIGGER dynamic_lore_fts_v5_delete AFTER DELETE ON dynamic_lore BEGIN
  DELETE FROM dynamic_lore_fts WHERE rowid = OLD.rowid;
END;

-- The single writer appends source rows and adds the additional scene/related entity bindings.
-- These triggers index even the minimum source data and never change an existing memory row.
CREATE TRIGGER memory_summary_v5_insert AFTER INSERT ON memory_summaries BEGIN
  INSERT INTO memory_fts(doc_ref, owner, text) VALUES ('summary:' || NEW.id, NEW.owner, NEW.text);
  INSERT OR IGNORE INTO memory_entities VALUES ('summary', NEW.id, NEW.owner, NEW.season_index);
END;
CREATE TRIGGER memory_episode_v5_insert AFTER INSERT ON memory_episodes BEGIN
  INSERT INTO memory_fts(doc_ref, owner, text) VALUES ('episode:' || NEW.id, NEW.owner, NEW.text);
  INSERT OR IGNORE INTO memory_entities VALUES ('episode', NEW.id, NEW.owner, NEW.season_index);
END;
CREATE TRIGGER memory_fact_v5_insert AFTER INSERT ON memory_facts WHEN NEW.retracted = 0 BEGIN
  INSERT INTO memory_fts(doc_ref, owner, text) VALUES ('fact:' || NEW.id, NEW.subject, NEW.predicate || ' ' || NEW.object);
  INSERT OR IGNORE INTO memory_entities VALUES ('fact', NEW.id, NEW.subject, NEW.season_index);
  INSERT OR IGNORE INTO memory_entities SELECT 'fact', NEW.id, NEW.object, NEW.season_index WHERE length(NEW.object) <= 160;
END;
CREATE TRIGGER memory_hook_v5_insert AFTER INSERT ON memory_hooks BEGIN
  INSERT INTO memory_fts(doc_ref, owner, text) VALUES ('hook:' || NEW.id, 'world', NEW.title || ' ' || NEW.summary);
  INSERT OR IGNORE INTO memory_entities
    SELECT 'hook', NEW.id, value, NEW.season_index FROM json_each(NEW.related_ids_json) WHERE type = 'text';
END;

CREATE INDEX idx_memory_l1_endpoint ON memory_summaries(to_node) WHERE level = 1 AND owner = 'world';
CREATE INDEX idx_chronicle_season ON chronicle(season_index);
