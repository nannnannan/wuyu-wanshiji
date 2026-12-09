-- Dynamic lore embeddings are regenerable public projections tied to active branch dynamic_lore rows.
CREATE TABLE IF NOT EXISTS dynamic_lore_vectors (
  lore_id TEXT PRIMARY KEY REFERENCES dynamic_lore(id) ON DELETE CASCADE,
  model TEXT NOT NULL CHECK (length(trim(model)) > 0),
  dim INTEGER NOT NULL CHECK (dim > 0 AND dim <= 8192),
  text_hash TEXT NOT NULL CHECK (length(trim(text_hash)) > 0),
  vec BLOB NOT NULL CHECK (length(vec) = dim * 4),
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_dynamic_lore_vectors_model_dim
  ON dynamic_lore_vectors(model, dim);

-- Retain computed public embeddings by content hash so branch switches and swipes restore
-- known vectors locally without repeating upstream API calls, while live recall only scores
-- rows currently projected in dynamic_lore_vectors.
CREATE TABLE IF NOT EXISTS dynamic_lore_vector_cache (
  text_hash TEXT NOT NULL CHECK (length(trim(text_hash)) > 0),
  model TEXT NOT NULL CHECK (length(trim(model)) > 0),
  dim INTEGER NOT NULL CHECK (dim > 0 AND dim <= 8192),
  vec BLOB NOT NULL CHECK (length(vec) = dim * 4),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (text_hash, model, dim)
) STRICT;

CREATE TRIGGER dynamic_lore_vectors_v6_update
  AFTER UPDATE OF category, title, region, summary_compact, content_core, keys_json, body_json ON dynamic_lore
  WHEN OLD.category <> NEW.category OR OLD.title <> NEW.title OR OLD.region <> NEW.region
    OR OLD.summary_compact <> NEW.summary_compact OR OLD.content_core <> NEW.content_core
    OR OLD.keys_json <> NEW.keys_json OR OLD.body_json <> NEW.body_json BEGIN
  DELETE FROM dynamic_lore_vectors WHERE lore_id = OLD.id;
END;
