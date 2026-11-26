CREATE TABLE meta (
  key   TEXT PRIMARY KEY,       -- schema_version / lore_revision / taxonomy_version / embedding_model / embedding_dim
  value TEXT NOT NULL
) STRICT;

CREATE TABLE lore_categories (
  code         TEXT PRIMARY KEY,                       -- 'npc_core'
  ord          INTEGER NOT NULL UNIQUE CHECK (ord BETWEEN 1 AND 24),
  division     TEXT NOT NULL CHECK (division IN ('law','realm_force','beings','arts_items','events')),
  name_zh      TEXT NOT NULL,
  default_slot TEXT NOT NULL CHECK (default_slot IN ('A','B','C')),
  body_schema  TEXT NOT NULL CHECK (json_valid(body_schema))   -- 该品类 body_json 的 JSON Schema（由 Zod 导出）
) STRICT;

CREATE TABLE lore_entries (
  id               TEXT PRIMARY KEY,                   -- 'npc.dongcang.su_wanqing'
  category         TEXT NOT NULL REFERENCES lore_categories(code),
  title            TEXT NOT NULL,
  region           TEXT NOT NULL CHECK (region IN ('global','dongcang','xihuang','nanman','beihai','zhongtian')),
  location_id      TEXT REFERENCES lore_entries(id),
  faction_id       TEXT REFERENCES lore_entries(id),
  alignment        TEXT NOT NULL DEFAULT 'none'
                   CHECK (alignment IN ('zheng','zhongli','mo','tianting','difu','none')),
  importance       TEXT NOT NULL DEFAULT 'B' CHECK (importance IN ('S','A','B')),
  activation       TEXT NOT NULL DEFAULT 'keyword'
                   CHECK (activation IN ('constant','bound','keyword','vector_only','manual')),
  priority         INTEGER NOT NULL DEFAULT 50 CHECK (priority BETWEEN 0 AND 100),
  realm_visibility INTEGER NOT NULL DEFAULT 0 CHECK (realm_visibility BETWEEN 0 AND 12), -- 境界序数：多高境界才"知道"
  summary_compact  TEXT NOT NULL CHECK (length(summary_compact) BETWEEN 10 AND 120),     -- 百字名片
  content_core     TEXT NOT NULL,                      -- 公开表层
  content_secret   TEXT,                               -- 隐秘里层（执念根源、软肋、心动底牌）
  secret_gate      TEXT CHECK (secret_gate IS NULL OR json_valid(secret_gate)),
  body_json        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(body_json)),   -- 品类专属字段：语感样本、物价、境界、配伍…
  bind_json        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(bind_json)),   -- 场景/人物/节气/事件硬绑定
  match_json       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(match_json)),  -- scanDepth / speaker / secondary
  recursion        TEXT NOT NULL DEFAULT 'normal'
                   CHECK (recursion IN ('normal','non_recursable','no_further','delay_l1','delay_l2')),
  group_key        TEXT,
  group_priority   INTEGER NOT NULL DEFAULT 0,
  group_override   INTEGER NOT NULL DEFAULT 0 CHECK (group_override IN (0,1)),
  group_weight     INTEGER NOT NULL DEFAULT 100 CHECK (group_weight > 0),
  timed_json       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(timed_json)),
  flavor_prob      INTEGER CHECK (flavor_prob IS NULL OR flavor_prob BETWEEN 1 AND 100),  -- 仅 rumor_lore 可用（应用层校验）
  profiles         TEXT NOT NULL DEFAULT '*',          -- '*' 或逗号分隔的 ProfileId
  status           TEXT NOT NULL DEFAULT 'canon' CHECK (status IN ('canon','deprecated')),
  version          INTEGER NOT NULL DEFAULT 1,
  schema_version   INTEGER NOT NULL,
  batch_id         TEXT,
  core_len         INTEGER GENERATED ALWAYS AS (length(content_core)) STORED,
  secret_len       INTEGER GENERATED ALWAYS AS (coalesce(length(content_secret),0)) STORED,
  updated_at       TEXT NOT NULL
) STRICT;
CREATE INDEX idx_entries_cat_region ON lore_entries(category, region) WHERE status = 'canon';
CREATE INDEX idx_entries_location   ON lore_entries(location_id)      WHERE location_id IS NOT NULL;
CREATE INDEX idx_entries_faction    ON lore_entries(faction_id)       WHERE faction_id IS NOT NULL;
CREATE INDEX idx_entries_activation ON lore_entries(activation)       WHERE status = 'canon';

CREATE TABLE lore_keys (
  entry_id TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  key      TEXT NOT NULL CHECK (length(key) >= 2),
  kind     TEXT NOT NULL CHECK (kind IN ('primary','alias','regex')),
  weight   REAL NOT NULL DEFAULT 1.0,
  PRIMARY KEY (entry_id, key, kind)
) STRICT;
CREATE INDEX idx_keys_key ON lore_keys(key);

CREATE TABLE lore_relations (
  src    TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  dst    TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  rel    TEXT NOT NULL,     -- master_of / disciple_of / daolv / sworn / rival / member_of / located_in
                            -- produces / ingredient_of / crafted_from / guards / counter_of / origin_of
  weight REAL NOT NULL DEFAULT 1.0,
  note   TEXT,
  PRIMARY KEY (src, dst, rel)
) STRICT;
CREATE INDEX idx_rel_dst ON lore_relations(dst);

CREATE TABLE canon_facts (               -- 设定事实账本（主-谓-宾）
  id         INTEGER PRIMARY KEY,
  subject    TEXT NOT NULL,
  predicate  TEXT NOT NULL,
  object     TEXT NOT NULL,
  entry_id   TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  functional INTEGER NOT NULL DEFAULT 1 CHECK (functional IN (0,1)),  -- 1：同主同谓只能有一个宾语（用于冲突检测）
  locked     INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0,1))
) STRICT;
CREATE INDEX idx_facts_sp ON canon_facts(subject, predicate);
CREATE UNIQUE INDEX uq_canon_fact_owner ON canon_facts(subject, predicate, object, entry_id);
CREATE TRIGGER canon_facts_functional_insert BEFORE INSERT ON canon_facts
  WHEN EXISTS (
    SELECT 1 FROM canon_facts AS f WHERE f.subject = NEW.subject AND f.predicate = NEW.predicate
      AND f.object <> NEW.object AND (f.functional = 1 OR NEW.functional = 1)
  )
  BEGIN SELECT RAISE(ABORT, 'canonical functional fact conflict'); END;
CREATE TRIGGER canon_facts_functional_update BEFORE UPDATE OF subject, predicate, object, functional ON canon_facts
  WHEN EXISTS (
    SELECT 1 FROM canon_facts AS f WHERE f.id <> OLD.id
      AND f.subject = NEW.subject AND f.predicate = NEW.predicate
      AND f.object <> NEW.object AND (f.functional = 1 OR NEW.functional = 1)
  )
  BEGIN SELECT RAISE(ABORT, 'canonical functional fact conflict'); END;

-- 全文索引：无内容表 + 可删除；rowid 对齐 lore_entries.rowid；不索引 content_secret（防里层被搜出来）
CREATE VIRTUAL TABLE lore_fts USING fts5(
  title, summary_compact, content_core, keys_text,
  content = '', contentless_delete = 1, tokenize = 'trigram'
);

-- One public projection feeds FTS; secret text, gates and body JSON never enter it.
CREATE VIEW lore_fts_public_documents AS
  SELECT e.rowid, e.title, e.summary_compact, e.content_core,
    coalesce((SELECT group_concat(k.key, ' ' ORDER BY k.key, k.kind) FROM lore_keys AS k
      WHERE k.entry_id = e.id AND k.kind IN ('primary', 'alias')), '') AS keys_text
    FROM lore_entries AS e WHERE e.status = 'canon';
CREATE TRIGGER lore_fts_entry_insert AFTER INSERT ON lore_entries
  BEGIN
    INSERT INTO lore_fts(rowid, title, summary_compact, content_core, keys_text)
      SELECT * FROM lore_fts_public_documents WHERE rowid = NEW.rowid;
  END;
CREATE TRIGGER lore_fts_entry_update AFTER UPDATE ON lore_entries
  WHEN OLD.rowid <> NEW.rowid OR OLD.title <> NEW.title OR OLD.summary_compact <> NEW.summary_compact
    OR OLD.content_core <> NEW.content_core OR OLD.status <> NEW.status
  BEGIN
    DELETE FROM lore_fts WHERE rowid = OLD.rowid;
    INSERT INTO lore_fts(rowid, title, summary_compact, content_core, keys_text)
      SELECT * FROM lore_fts_public_documents WHERE rowid = NEW.rowid;
  END;
CREATE TRIGGER lore_fts_entry_delete BEFORE DELETE ON lore_entries
  BEGIN DELETE FROM lore_fts WHERE rowid = OLD.rowid; END;
CREATE TRIGGER lore_fts_key_insert AFTER INSERT ON lore_keys
  WHEN NEW.kind IN ('primary', 'alias')
  BEGIN
    DELETE FROM lore_fts WHERE rowid = (SELECT rowid FROM lore_entries WHERE id = NEW.entry_id);
    INSERT INTO lore_fts(rowid, title, summary_compact, content_core, keys_text)
      SELECT * FROM lore_fts_public_documents WHERE rowid = (SELECT rowid FROM lore_entries WHERE id = NEW.entry_id);
  END;
CREATE TRIGGER lore_fts_key_delete AFTER DELETE ON lore_keys
  WHEN OLD.kind IN ('primary', 'alias')
  BEGIN
    DELETE FROM lore_fts WHERE rowid = (SELECT rowid FROM lore_entries WHERE id = OLD.entry_id);
    INSERT INTO lore_fts(rowid, title, summary_compact, content_core, keys_text)
      SELECT * FROM lore_fts_public_documents WHERE rowid = (SELECT rowid FROM lore_entries WHERE id = OLD.entry_id);
  END;
CREATE TRIGGER lore_fts_key_update AFTER UPDATE OF entry_id, key, kind ON lore_keys
  WHEN NEW.kind IN ('primary', 'alias') OR OLD.kind IN ('primary', 'alias')
  BEGIN
    DELETE FROM lore_fts WHERE rowid IN (SELECT rowid FROM lore_entries WHERE id IN (NEW.entry_id, OLD.entry_id));
    INSERT INTO lore_fts(rowid, title, summary_compact, content_core, keys_text)
      SELECT * FROM lore_fts_public_documents
        WHERE rowid IN (SELECT rowid FROM lore_entries WHERE id IN (NEW.entry_id, OLD.entry_id));
  END;

CREATE TABLE lore_embeddings (
  entry_id  TEXT PRIMARY KEY REFERENCES lore_entries(id) ON DELETE CASCADE,
  model     TEXT NOT NULL,
  dim       INTEGER NOT NULL,
  text_hash TEXT NOT NULL,                              -- 嵌入源文本（标题 + 名片 + 公开层）哈希，变了就重算
  vec       BLOB NOT NULL CHECK (length(vec) = dim * 4) -- Float32 小端
) STRICT;

CREATE TABLE lore_history (               -- 每次发布的旧版本快照，用于回滚与审计
  entry_id   TEXT NOT NULL,
  version    INTEGER NOT NULL,
  snapshot   TEXT NOT NULL CHECK (json_valid(snapshot)),
  batch_id   TEXT,
  changed_at TEXT NOT NULL,
  PRIMARY KEY (entry_id, version)
) STRICT;
