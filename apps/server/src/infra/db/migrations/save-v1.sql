-- ===== 存档元信息与双档隔离 =====
CREATE TABLE save_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
-- 必备键：mode('formal'|'sandbox')、schema_version、world_master_revision、created_at、tz、day_boundary_hour('4')
CREATE TRIGGER save_mode_immutable BEFORE UPDATE ON save_meta
  WHEN OLD.key = 'mode' OR NEW.key = 'mode' BEGIN SELECT RAISE(ABORT, 'save mode is immutable'); END;
CREATE TRIGGER save_mode_undeletable BEFORE DELETE ON save_meta
  WHEN OLD.key = 'mode' BEGIN SELECT RAISE(ABORT, 'save mode is immutable'); END;
CREATE TRIGGER save_mode_valid BEFORE INSERT ON save_meta
  WHEN NEW.key = 'mode' AND NEW.value NOT IN ('formal', 'sandbox')
  BEGIN SELECT RAISE(ABORT, 'invalid save mode'); END;

-- ===== 双层时钟 =====
CREATE TABLE world_clock (
  id                     INTEGER PRIMARY KEY CHECK (id = 1),
  era_name               TEXT NOT NULL,
  year                   INTEGER NOT NULL,
  season                 INTEGER NOT NULL CHECK (season BETWEEN 0 AND 3),
  season_index           INTEGER NOT NULL CHECK (season_index >= 0),   -- 单调递增
  day_in_season          INTEGER NOT NULL CHECK (day_in_season BETWEEN 1 AND 90),
  shichen                INTEGER NOT NULL CHECK (shichen BETWEEN 0 AND 11),
  solar_term             INTEGER NOT NULL CHECK (solar_term BETWEEN 0 AND 23),
  last_advance_local_day TEXT,                 -- 'YYYY-MM-DD'，按 04:00 换日计算
  monotonic_anchor_ms    INTEGER NOT NULL,     -- 见过的最大现实时间，用来发现系统时钟回拨
  updated_at             TEXT NOT NULL
) STRICT;

CREATE TABLE clock_ledger (                    -- 只追加，不随分支回滚
  seq               INTEGER PRIMARY KEY,
  kind              TEXT NOT NULL CHECK (kind IN ('season_advance','reincarnation_leap','sandbox_dial','rollback_detected')),
  from_season_index INTEGER NOT NULL,
  to_season_index   INTEGER NOT NULL,
  real_local_day    TEXT NOT NULL,
  real_ts_ms        INTEGER NOT NULL,
  job_id            TEXT
) STRICT;
-- 数据库兜底的"一天最多推进一季"：普通推进和轮回跃迁共享同一天的额度
CREATE UNIQUE INDEX uq_one_advance_per_day ON clock_ledger(real_local_day)
  WHERE kind IN ('season_advance','reincarnation_leap');
-- 正式档禁止拨钟
CREATE TRIGGER formal_no_dial BEFORE INSERT ON clock_ledger
  WHEN NEW.kind = 'sandbox_dial' AND (SELECT value FROM save_meta WHERE key = 'mode') IS NOT 'sandbox'
  BEGIN SELECT RAISE(ABORT, 'formal save cannot dial the clock'); END;
CREATE TRIGGER clock_ledger_append_only_u BEFORE UPDATE ON clock_ledger BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER clock_ledger_append_only_d BEFORE DELETE ON clock_ledger BEGIN SELECT RAISE(ABORT,'append only'); END;

-- ===== 玩家多世与道果 =====
CREATE TABLE lives (
  life_no            INTEGER PRIMARY KEY,
  name               TEXT NOT NULL,
  origin_region      TEXT NOT NULL CHECK (origin_region IN ('dongcang','xihuang','nanman','beihai')),
  past_life_refs     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(past_life_refs)),  -- 前世碎片（母库 underworld_reincarnation 或自编）
  obsession          TEXT NOT NULL,                     -- 执念陈述
  path               TEXT NOT NULL DEFAULT 'undecided' CHECK (path IN ('zheng','mo','undecided','yuanrong')),
  start_season_index INTEGER NOT NULL,
  end_season_index   INTEGER,
  end_cause          TEXT CHECK (end_cause IN ('lifespan','sacrifice','battle','ascension')),
  legacy_json        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(legacy_json))      -- 遗泽、记忆碎片、带入下一世的羁绊
) STRICT;

-- ===== 物化状态（当前活动路径的结果，可由基线 + 增量重放得到） =====
CREATE TABLE entities (
  id            TEXT PRIMARY KEY,               -- 'player' / 母库 id / 'dyn.<ulid>'
  kind          TEXT NOT NULL CHECK (kind IN ('player','core_npc','archetype_npc','dynamic')),
  lore_id       TEXT,                           -- 指向母库或 dynamic_lore
  name          TEXT NOT NULL,
  state_json    TEXT NOT NULL CHECK (json_valid(state_json)),   -- 境界、执念、道心、寿元、物品、位置（Zod: EntityState）
  active_circle INTEGER NOT NULL DEFAULT 0 CHECK (active_circle IN (0,1)),  -- 活跃圈 Top 5–8
  updated_seq   INTEGER,                        -- 最后一次影响它的 state_deltas.seq
  updated_at    TEXT NOT NULL
) STRICT;

CREATE TABLE relationships (
  a               TEXT NOT NULL,
  b               TEXT NOT NULL,
  stage           TEXT NOT NULL CHECK (stage IN
                  ('stranger','acquainted','friendly','confidant','jiaoxin','xindong','qingxin','daolv','estranged','rival')),
  affinity_hidden INTEGER NOT NULL DEFAULT 0 CHECK (affinity_hidden BETWEEN -100 AND 100),  -- 内部刻度，永不展示给玩家
  notes           TEXT NOT NULL DEFAULT '',
  updated_seq     INTEGER,
  PRIMARY KEY (a, b),
  CHECK (a < b)                                  -- 规范化：一对关系只存一行
) STRICT;

CREATE TABLE immutable_bonds (                   -- 永久羁绊：初遇 / 护道 / 誓约 / 告白 / 结契
  id           INTEGER PRIMARY KEY,
  a            TEXT NOT NULL,
  b            TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('first_meet','rescue','vow','confession','daolv_rite','parting','reunion_promise')),
  summary      TEXT NOT NULL CHECK (length(summary) <= 150),
  season_index INTEGER NOT NULL,
  life_no      INTEGER NOT NULL,
  source_node  TEXT,
  sealed       INTEGER NOT NULL DEFAULT 0 CHECK (sealed IN (0,1))   -- 季度落定后 =1：永不压缩、永不删除、跨世继承
) STRICT;
CREATE TRIGGER bonds_sealed_no_delete BEFORE DELETE ON immutable_bonds
  WHEN OLD.sealed = 1 BEGIN SELECT RAISE(ABORT, 'sealed bond cannot be deleted'); END;
CREATE TRIGGER bonds_sealed_no_update BEFORE UPDATE ON immutable_bonds
  WHEN OLD.sealed = 1 BEGIN SELECT RAISE(ABORT, 'sealed bond cannot be changed'); END;

CREATE TABLE world_overlay (                     -- 对母库的动态覆盖：某宗门被灭、某人已飞升…
  lore_id            TEXT NOT NULL,
  field              TEXT NOT NULL CHECK (field IN ('status','alive','realm','location_id','faction_id','content_note')),
  value              TEXT NOT NULL,
  since_season_index INTEGER NOT NULL,
  source             TEXT NOT NULL CHECK (source IN ('season_sim','judge','reincarnation_leap','sandbox')),
  delta_seq          INTEGER,
  PRIMARY KEY (lore_id, field)
) STRICT;

CREATE TABLE dynamic_lore (                      -- 存档内的动态生灵与临时设定（相当于酒馆的 Chat Lore，优先级最高）
  id                   TEXT PRIMARY KEY,         -- 'dyn.<ulid>'
  category             TEXT NOT NULL,
  title                TEXT NOT NULL,
  region               TEXT NOT NULL,
  summary_compact      TEXT NOT NULL CHECK (length(summary_compact) <= 120),
  content_core         TEXT NOT NULL,
  keys_json            TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(keys_json)),
  promoted             INTEGER NOT NULL DEFAULT 0 CHECK (promoted IN (0,1)),   -- 投缘晋升为常驻道友
  created_node         TEXT,
  created_season_index INTEGER NOT NULL
) STRICT;

-- ===== 消息树（第一层记忆：原始楼层） =====
CREATE TABLE nodes (
  id            TEXT PRIMARY KEY,                -- ULID
  parent_id     TEXT REFERENCES nodes(id),
  role          TEXT NOT NULL CHECK (role IN ('user','narrator','system_note')),
  speaker       TEXT,                            -- 'player' 或主回应 NPC id
  season_index  INTEGER NOT NULL,
  scene_id      TEXT,
  content_raw   TEXT NOT NULL,                   -- 原样
  content_canon TEXT NOT NULL,                   -- 输出清洗后版本，后续上下文只用它
  summary       TEXT,                            -- 单楼摘要（深层历史压缩时使用）
  swipe_group   TEXT,                            -- 同一个用户节点下的叙事候选属于同一组
  swipe_index   INTEGER,
  hidden        INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
  edited        INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0,1)),
  taint         TEXT,                            -- 编辑被判为越权时的标记
  sealed        INTEGER NOT NULL DEFAULT 0 CHECK (sealed IN (0,1)),   -- 季度落定后冻结
  created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX idx_nodes_parent ON nodes(parent_id);
-- Hiding remains a display-only operation. Sealing cannot be undone, including by REPLACE.
CREATE TRIGGER nodes_sealed_immutable BEFORE UPDATE OF
  id, parent_id, role, speaker, season_index, scene_id, content_raw, content_canon, summary,
  swipe_group, swipe_index, edited, taint, sealed ON nodes
  WHEN OLD.sealed = 1 BEGIN SELECT RAISE(ABORT, 'sealed node'); END;
CREATE TRIGGER nodes_sealed_no_delete BEFORE DELETE ON nodes
  WHEN OLD.sealed = 1 BEGIN SELECT RAISE(ABORT, 'sealed node'); END;

CREATE TABLE heads (
  branch    TEXT PRIMARY KEY,
  node_id   TEXT NOT NULL REFERENCES nodes(id),
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0,1))
) STRICT;
CREATE UNIQUE INDEX uq_one_active_head ON heads(is_active) WHERE is_active = 1;

CREATE TABLE checkpoints (name TEXT PRIMARY KEY, node_id TEXT NOT NULL REFERENCES nodes(id), created_at TEXT NOT NULL) STRICT;

-- ===== 回合运行、裁定、激活历史 =====
CREATE TABLE verdicts (                          -- 冻结在用户节点上：swipe 复用，不重新掷骰
  id          INTEGER PRIMARY KEY,
  user_node   TEXT NOT NULL UNIQUE REFERENCES nodes(id),
  intent      TEXT NOT NULL,                     -- daily / time_skip / realm_claim / item_claim / duel / karma / god_mode / ooc
  verdict     TEXT NOT NULL CHECK (verdict IN ('not_needed','allow','soften','reject')),
  dice_json   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(dice_json)),  -- 代码掷骰结果（种子、赔率、结果）
  ruling_json TEXT NOT NULL CHECK (json_valid(ruling_json)),             -- 世界内理由、接梗指引、增量提案
  model       TEXT,
  created_at  TEXT NOT NULL
) STRICT;

CREATE TABLE turn_runs (
  id           TEXT PRIMARY KEY,
  user_node    TEXT NOT NULL REFERENCES nodes(id),
  output_node  TEXT REFERENCES nodes(id),
  gen_type     TEXT NOT NULL CHECK (gen_type IN ('normal','swipe','continue','after_edit')),
  seed         INTEGER NOT NULL,
  verdict_id   INTEGER REFERENCES verdicts(id),
  context_hash TEXT NOT NULL,
  inspector_gz BLOB,                             -- gzip 压缩的 Inspector 快照（每档保留最近 300 回合）
  status       TEXT NOT NULL CHECK (status IN ('streaming','done','aborted','failed')),
  ttft_ms      INTEGER,
  total_ms     INTEGER,
  usage_json   TEXT CHECK (usage_json IS NULL OR json_valid(usage_json)),
  created_at   TEXT NOT NULL
) STRICT;

CREATE TABLE turn_activations (                  -- 定时效果（sticky/cooldown）从这里沿活动路径推导
  turn_id     TEXT NOT NULL REFERENCES turn_runs(id) ON DELETE CASCADE,
  lore_id     TEXT NOT NULL,
  granularity INTEGER NOT NULL CHECK (granularity BETWEEN 0 AND 3),
  PRIMARY KEY (turn_id, lore_id)
) STRICT;

-- ===== 事件账本（绑定节点） + 季度基线 =====
CREATE TABLE state_deltas (
  seq          INTEGER PRIMARY KEY,
  node_id      TEXT NOT NULL REFERENCES nodes(id),     -- 绑定在哪一楼：切分支时随路径生效 / 失效
  season_index INTEGER NOT NULL,
  source       TEXT NOT NULL CHECK (source IN ('extractor','judge','season_sim','system','sandbox')),
  op           TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  verdict_id   INTEGER REFERENCES verdicts(id),
  created_at   TEXT NOT NULL
) STRICT;
CREATE INDEX idx_deltas_node ON state_deltas(node_id);

CREATE TABLE season_baselines (                  -- 每季落定时的全量状态快照；同时作为滚动备份
  season_index   INTEGER PRIMARY KEY,
  snapshot_gz    BLOB NOT NULL,
  committed_head TEXT NOT NULL,
  committed_at   TEXT NOT NULL
) STRICT;

-- ===== 不随分支回滚的尝试账本 =====
CREATE TABLE attempt_ledger (
  id                    INTEGER PRIMARY KEY,
  kind                  TEXT NOT NULL CHECK (kind IN ('breakthrough','wenxin','duel','fortune')),
  subject               TEXT NOT NULL,
  key                   TEXT NOT NULL,           -- 例如 'lianqi_3->lianqi_4'
  season_index          INTEGER NOT NULL,
  outcome               TEXT NOT NULL CHECK (outcome IN ('success','fail','deferred')),
  cooldown_until_season INTEGER,
  verdict_id            INTEGER,
  created_at            TEXT NOT NULL
) STRICT;
CREATE INDEX idx_attempt_subject_key ON attempt_ledger(subject, key);
CREATE TRIGGER attempt_append_only_u BEFORE UPDATE ON attempt_ledger BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER attempt_append_only_d BEFORE DELETE ON attempt_ledger BEGIN SELECT RAISE(ABORT,'append only'); END;

-- ===== 第二层记忆：摘要金字塔；第三层：长期事实三元组 =====
CREATE TABLE memory_summaries (
  id            INTEGER PRIMARY KEY,
  level         INTEGER NOT NULL CHECK (level IN (1,2,3)),   -- 1 场景摘要  2 季度摘要  3 一世摘要
  owner         TEXT NOT NULL DEFAULT 'world',               -- 'world' 或 NPC id（NPC 视角记忆）
  from_node     TEXT,
  to_node       TEXT,                                        -- 绑定节点区间：不在活动路径上就忽略
  season_index  INTEGER NOT NULL,
  text          TEXT NOT NULL,
  superseded_by INTEGER REFERENCES memory_summaries(id),
  created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX idx_mem_sum ON memory_summaries(owner, level, season_index);

CREATE TABLE memory_facts (
  id           INTEGER PRIMARY KEY,
  subject      TEXT NOT NULL,
  predicate    TEXT NOT NULL,
  object       TEXT NOT NULL,
  node_id      TEXT,
  season_index INTEGER NOT NULL,
  confidence   REAL NOT NULL DEFAULT 1.0,
  retracted    INTEGER NOT NULL DEFAULT 0 CHECK (retracted IN (0,1))
) STRICT;
CREATE INDEX idx_mem_facts_sp ON memory_facts(subject, predicate) WHERE retracted = 0;

CREATE TABLE memory_episodes (                   -- NPC 各自的情节记忆（传音和重逢时用）
  id           INTEGER PRIMARY KEY,
  owner        TEXT NOT NULL,
  node_id      TEXT,
  season_index INTEGER NOT NULL,
  text         TEXT NOT NULL,
  importance   INTEGER NOT NULL CHECK (importance BETWEEN 1 AND 10),
  vec          BLOB,
  created_at   TEXT NOT NULL
) STRICT;

-- ===== 传音玉简、在线时长、天机录 =====
CREATE TABLE jade_messages (
  id                      TEXT PRIMARY KEY,
  sender                  TEXT NOT NULL,
  thread_id               TEXT NOT NULL,
  season_index            INTEGER NOT NULL,
  kind                    TEXT NOT NULL CHECK (kind IN ('scheduled','reactive','player_reply','npc_reply')),
  content                 TEXT NOT NULL,
  deliver_after_online_min INTEGER,                 -- 按"本季累计在线分钟"投递
  status                  TEXT NOT NULL CHECK (status IN ('queued','delivered','read','expired')),
  delivered_at            TEXT,
  read_at                 TEXT,
  created_at              TEXT NOT NULL
) STRICT;
CREATE INDEX idx_jade_queue ON jade_messages(status, deliver_after_online_min);

CREATE TABLE online_sessions (
  id             INTEGER PRIMARY KEY,
  season_index   INTEGER NOT NULL,
  started_at     TEXT NOT NULL,
  ended_at       TEXT,
  online_minutes INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE chronicle (
  id           INTEGER PRIMARY KEY,
  season_index INTEGER NOT NULL,
  scope        TEXT NOT NULL,                     -- 'world' / 'dongcang' / … / 'personal'
  title        TEXT NOT NULL,
  text         TEXT NOT NULL,
  job_id       TEXT,
  created_at   TEXT NOT NULL
) STRICT;

-- ===== 季度推演 Checkpoint（BP-02.5 使用，本阶段建表） =====
CREATE TABLE sim_jobs (
  id                TEXT PRIMARY KEY,
  kind              TEXT NOT NULL CHECK (kind IN ('season_advance','reincarnation_leap','prewarm')),
  from_season_index INTEGER NOT NULL,
  real_local_day    TEXT NOT NULL,
  idempotency_key   TEXT NOT NULL UNIQUE,         -- save_id + from_season_index + kind
  status            TEXT NOT NULL CHECK (status IN ('pending','running','awaiting_commit','committed','failed','abandoned')),
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
) STRICT;
CREATE TABLE sim_steps (
  job_id      TEXT NOT NULL REFERENCES sim_jobs(id),
  step        TEXT NOT NULL,                      -- 'L1.region.dongcang' / 'L2.chief' / 'L3.historian' …
  status      TEXT NOT NULL CHECK (status IN ('pending','running','done','failed','skipped')),
  input_hash  TEXT,
  output_json TEXT CHECK (output_json IS NULL OR json_valid(output_json)),
  attempts    INTEGER NOT NULL DEFAULT 0,
  error       TEXT,
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (job_id, step)
) STRICT;

-- ===== 遥测（按档裁剪） =====
CREATE TABLE llm_calls (
  id          INTEGER PRIMARY KEY,
  turn_id     TEXT,
  profile     TEXT NOT NULL,
  channel     TEXT NOT NULL,
  model       TEXT NOT NULL,
  ttft_ms     INTEGER,
  total_ms    INTEGER,
  in_tokens   INTEGER,
  out_tokens  INTEGER,
  cache_read  INTEGER,
  cache_write INTEGER,
  status      TEXT NOT NULL,                      -- ok / aborted / refused / error:<class>
  created_at  TEXT NOT NULL
) STRICT;
