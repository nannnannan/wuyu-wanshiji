-- Run inside the world rebuild transaction with foreign keys temporarily off.
-- Drop dependent FTS objects before rebuilding, and retain lore_entries.rowid.
DROP TRIGGER lore_fts_entry_insert;
DROP TRIGGER lore_fts_entry_update;
DROP TRIGGER lore_fts_entry_delete;
DROP TRIGGER lore_fts_key_insert;
DROP TRIGGER lore_fts_key_update;
DROP TRIGGER lore_fts_key_delete;
DROP VIEW lore_fts_public_documents;
DROP TABLE lore_fts;

CREATE TABLE lore_categories_v2 (
  code TEXT PRIMARY KEY,
  ord INTEGER NOT NULL UNIQUE CHECK (ord BETWEEN 1 AND 40),
  division TEXT NOT NULL CHECK (division IN ('law','realm_force','beings','arts_items','events','canon')),
  name_zh TEXT NOT NULL,
  default_slot TEXT NOT NULL CHECK (default_slot IN ('A','B','C')),
  body_schema TEXT NOT NULL CHECK (json_valid(body_schema))
) STRICT;
INSERT INTO lore_categories_v2 SELECT * FROM lore_categories;
DROP TABLE lore_categories;
ALTER TABLE lore_categories_v2 RENAME TO lore_categories;

CREATE TABLE lore_entries_v2 (
  id               TEXT PRIMARY KEY,
  category         TEXT NOT NULL REFERENCES lore_categories(code),
  title            TEXT NOT NULL,
  region           TEXT NOT NULL CHECK (region IN ('global','dongcang','xihuang','nanman','beihai','zhongtian')),
  location_id      TEXT REFERENCES lore_entries(id),
  faction_id       TEXT REFERENCES lore_entries(id),
  alignment        TEXT NOT NULL DEFAULT 'none' CHECK (alignment IN ('zheng','zhongli','mo','tianting','difu','none')),
  importance       TEXT NOT NULL DEFAULT 'B' CHECK (importance IN ('S','A','B')),
  activation       TEXT NOT NULL DEFAULT 'keyword' CHECK (activation IN ('constant','bound','keyword','vector_only','manual')),
  priority         INTEGER NOT NULL DEFAULT 50 CHECK (priority BETWEEN 0 AND 100),
  realm_visibility INTEGER NOT NULL DEFAULT 0 CHECK (realm_visibility BETWEEN 0 AND 12),
  summary_compact  TEXT NOT NULL CHECK (length(summary_compact) BETWEEN 10 AND 120),
  content_core     TEXT NOT NULL,
  body_json        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(body_json)),
  bind_json        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(bind_json)),
  match_json       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(match_json)),
  recursion        TEXT NOT NULL DEFAULT 'normal' CHECK (recursion IN ('normal','non_recursable','no_further','delay_l1','delay_l2')),
  group_key        TEXT,
  group_priority   INTEGER NOT NULL DEFAULT 0,
  group_override   INTEGER NOT NULL DEFAULT 0 CHECK (group_override IN (0,1)),
  group_weight     INTEGER NOT NULL DEFAULT 100 CHECK (group_weight > 0),
  timed_json       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(timed_json)),
  flavor_prob      INTEGER CHECK (flavor_prob IS NULL OR flavor_prob BETWEEN 1 AND 100),
  profiles         TEXT NOT NULL DEFAULT '*',
  status           TEXT NOT NULL DEFAULT 'canon' CHECK (status IN ('canon','deprecated')),
  version          INTEGER NOT NULL DEFAULT 1,
  schema_version   INTEGER NOT NULL,
  batch_id         TEXT,
  core_len         INTEGER GENERATED ALWAYS AS (length(content_core)) STORED,
  updated_at       TEXT NOT NULL,
  source           TEXT NOT NULL DEFAULT 'seed' CHECK (source IN ('seed','canon')),
  canon_id         TEXT UNIQUE,
  has_secret       INTEGER NOT NULL DEFAULT 0 CHECK (has_secret IN (0,1)),
  normative        INTEGER NOT NULL DEFAULT 0 CHECK (normative IN (0,1)),
  content_hash     TEXT NOT NULL DEFAULT '',
  public_tokens    INTEGER NOT NULL DEFAULT 0 CHECK (public_tokens >= 0),
  CHECK ((source = 'seed' AND canon_id IS NULL) OR (source = 'canon' AND canon_id IS NOT NULL AND lower(canon_id) = id))
) STRICT;
INSERT INTO lore_entries_v2 (
  rowid, id, category, title, region, location_id, faction_id, alignment, importance, activation, priority,
  realm_visibility, summary_compact, content_core, body_json, bind_json, match_json, recursion, group_key,
  group_priority, group_override, group_weight, timed_json, flavor_prob, profiles, status, version,
  schema_version, batch_id, updated_at, has_secret
)
SELECT rowid, id, category, title, region, location_id, faction_id, alignment, importance, activation, priority,
  realm_visibility, summary_compact, content_core, body_json, bind_json, match_json, recursion, group_key,
  group_priority, group_override, group_weight, timed_json, flavor_prob, profiles, status, version,
  schema_version, batch_id, updated_at, content_secret IS NOT NULL
FROM lore_entries;

CREATE TABLE lore_secrets (
  entry_id   TEXT PRIMARY KEY REFERENCES lore_entries(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  gate_json  TEXT NOT NULL CHECK (json_valid(gate_json)),
  leak_terms TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(leak_terms) AND json_type(leak_terms) = 'array'),
  body_len   INTEGER GENERATED ALWAYS AS (length(body)) STORED
) STRICT;
INSERT INTO lore_secrets(entry_id, body, gate_json)
  SELECT id, content_secret, coalesce(secret_gate, '{}') FROM lore_entries WHERE content_secret IS NOT NULL;

DROP TABLE lore_entries;
ALTER TABLE lore_entries_v2 RENAME TO lore_entries;
CREATE INDEX idx_entries_cat_region ON lore_entries(category, region) WHERE status = 'canon';
CREATE INDEX idx_entries_location   ON lore_entries(location_id) WHERE location_id IS NOT NULL;
CREATE INDEX idx_entries_faction    ON lore_entries(faction_id) WHERE faction_id IS NOT NULL;
CREATE INDEX idx_entries_activation ON lore_entries(activation) WHERE status = 'canon';

CREATE TRIGGER lore_has_secret_insert_guard AFTER INSERT ON lore_entries
  WHEN NEW.has_secret <> EXISTS(SELECT 1 FROM lore_secrets WHERE entry_id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'has_secret is derived from lore_secrets'); END;
CREATE TRIGGER lore_has_secret_update_guard BEFORE UPDATE OF has_secret ON lore_entries
  WHEN NEW.has_secret <> EXISTS(SELECT 1 FROM lore_secrets WHERE entry_id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'has_secret is derived from lore_secrets'); END;
CREATE TRIGGER lore_secret_insert AFTER INSERT ON lore_secrets
  BEGIN UPDATE lore_entries SET has_secret = 1 WHERE id = NEW.entry_id; END;
CREATE TRIGGER lore_secret_delete AFTER DELETE ON lore_secrets
  BEGIN UPDATE lore_entries SET has_secret = 0 WHERE id = OLD.entry_id; END;
CREATE TRIGGER lore_secret_move AFTER UPDATE OF entry_id ON lore_secrets WHEN OLD.entry_id <> NEW.entry_id
  BEGIN
    UPDATE lore_entries SET has_secret = 0 WHERE id = OLD.entry_id;
    UPDATE lore_entries SET has_secret = 1 WHERE id = NEW.entry_id;
  END;

CREATE VIRTUAL TABLE lore_fts USING fts5(content_core, content = '', contentless_delete = 1, tokenize = 'trigram');
CREATE VIEW lore_fts_public_documents AS
  SELECT rowid, content_core FROM lore_entries WHERE status = 'canon';
INSERT INTO lore_fts(rowid, content_core) SELECT * FROM lore_fts_public_documents;
CREATE TRIGGER lore_fts_entry_insert AFTER INSERT ON lore_entries
  BEGIN INSERT INTO lore_fts(rowid, content_core) SELECT * FROM lore_fts_public_documents WHERE rowid = NEW.rowid; END;
CREATE TRIGGER lore_fts_entry_update AFTER UPDATE ON lore_entries
  WHEN OLD.rowid <> NEW.rowid OR OLD.content_core <> NEW.content_core OR OLD.status <> NEW.status
  BEGIN
    DELETE FROM lore_fts WHERE rowid = OLD.rowid;
    INSERT INTO lore_fts(rowid, content_core) SELECT * FROM lore_fts_public_documents WHERE rowid = NEW.rowid;
  END;
CREATE TRIGGER lore_fts_entry_delete BEFORE DELETE ON lore_entries
  BEGIN DELETE FROM lore_fts WHERE rowid = OLD.rowid; END;

CREATE TABLE canon_refs (
  src TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  dst TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  section TEXT NOT NULL CHECK (section IN ('index','public','secret','meta')),
  occurrences INTEGER NOT NULL DEFAULT 1 CHECK (occurrences > 0),
  PRIMARY KEY (src, dst, section)
) STRICT;
CREATE INDEX idx_canon_refs_dst ON canon_refs(dst, section);

CREATE TABLE canon_slots (
  slot_id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  direction TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','filled')),
  filled_by TEXT REFERENCES lore_entries(id)
) STRICT;
CREATE INDEX idx_canon_slots_entry ON canon_slots(entry_id);
CREATE TABLE canon_imports (
  batch_id TEXT PRIMARY KEY,
  index_sha256 TEXT NOT NULL,
  plan_sha256 TEXT NOT NULL,
  added INTEGER NOT NULL,
  changed INTEGER NOT NULL,
  removed INTEGER NOT NULL,
  unchanged INTEGER NOT NULL,
  lore_revision_after INTEGER NOT NULL,
  imported_at TEXT NOT NULL
) STRICT;

CREATE TABLE scopes (
  id TEXT PRIMARY KEY,
  level INTEGER NOT NULL CHECK (level BETWEEN 0 AND 2),
  kind TEXT NOT NULL CHECK (kind IN ('heaven','region','subregion','location','faction')),
  parent TEXT REFERENCES scopes(id),
  lore_id TEXT REFERENCES lore_entries(id),
  region TEXT NOT NULL CHECK (region IN ('global','dongcang','xihuang','nanman','beihai','zhongtian')),
  cross_region INTEGER NOT NULL DEFAULT 0 CHECK (cross_region IN (0,1))
) STRICT;
CREATE INDEX idx_scopes_parent ON scopes(parent);
CREATE TABLE scope_members (
  scope_id TEXT NOT NULL REFERENCES scopes(id) ON DELETE CASCADE,
  lore_id TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('self','resident','member','landmark','history','secret_lore')),
  PRIMARY KEY (scope_id, lore_id, role)
) STRICT;
CREATE INDEX idx_scope_members_lore ON scope_members(lore_id);
