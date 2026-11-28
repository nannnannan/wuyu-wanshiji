CREATE TABLE agent_tasks (
  id TEXT PRIMARY KEY, role TEXT NOT NULL, scope TEXT, kind TEXT NOT NULL,
  scope_key TEXT NOT NULL, idempotency_key TEXT NOT NULL UNIQUE, input_hash TEXT NOT NULL,
  base_head TEXT, base_seq INTEGER, priority INTEGER NOT NULL CHECK (priority BETWEEN 0 AND 3),
  status TEXT NOT NULL CHECK (status IN ('pending','running','done','failed','superseded','abandoned')),
  attempts INTEGER NOT NULL DEFAULT 0, lease_until_ms INTEGER,
  output_json TEXT CHECK (output_json IS NULL OR json_valid(output_json)), error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finished_at_ms INTEGER
) STRICT;
CREATE INDEX idx_tasks_runnable ON agent_tasks(status, priority, created_at);
CREATE INDEX idx_tasks_rate ON agent_tasks(role, scope, finished_at_ms);

CREATE TABLE proposal_queue (
  seq INTEGER PRIMARY KEY, task_id TEXT REFERENCES agent_tasks(id), source TEXT NOT NULL, scope TEXT,
  ops_json TEXT NOT NULL CHECK (json_valid(ops_json)), read_set_json TEXT NOT NULL CHECK (json_valid(read_set_json)),
  status TEXT NOT NULL CHECK (status IN ('queued','applied','rebased','deferred','rejected')),
  reason TEXT, bind_node TEXT REFERENCES nodes(id), created_at TEXT NOT NULL, decided_at TEXT
) STRICT;
CREATE INDEX idx_proposals_queued ON proposal_queue(status, seq);

CREATE TABLE scene_locks (entity_id TEXT PRIMARY KEY, scene_epoch INTEGER NOT NULL, head_at_lock TEXT NOT NULL, locked_at TEXT NOT NULL) STRICT;
CREATE TABLE deferred_effects (id INTEGER PRIMARY KEY, entity_id TEXT NOT NULL, proposal_seq INTEGER NOT NULL REFERENCES proposal_queue(seq),
  release_on TEXT NOT NULL CHECK (release_on IN ('scene_exit','season_commit')), created_at TEXT NOT NULL) STRICT;
CREATE TABLE turn_briefs (user_node TEXT PRIMARY KEY REFERENCES nodes(id), brief_gz BLOB NOT NULL, created_at TEXT NOT NULL) STRICT;

CREATE TABLE scope_reports (
  scope TEXT NOT NULL, season_index INTEGER NOT NULL, source TEXT NOT NULL CHECK (source IN ('season','ambient','life')),
  report_json TEXT NOT NULL CHECK (json_valid(report_json)), job_id TEXT, created_at TEXT NOT NULL,
  PRIMARY KEY (scope, season_index, source, created_at)
) STRICT;
CREATE TABLE scope_directives (
  job_id TEXT NOT NULL, from_scope TEXT NOT NULL, to_scope TEXT NOT NULL,
  directive_json TEXT NOT NULL CHECK (json_valid(directive_json)), PRIMARY KEY (job_id, from_scope, to_scope)
) STRICT;
CREATE TABLE season_clusters (
  job_id TEXT NOT NULL, cluster_id TEXT NOT NULL, scope TEXT NOT NULL, claim_ids_json TEXT NOT NULL CHECK (json_valid(claim_ids_json)),
  resolution TEXT NOT NULL CHECK (resolution IN ('deterministic','council','pending')), ruling_json TEXT CHECK (ruling_json IS NULL OR json_valid(ruling_json)),
  PRIMARY KEY (job_id, cluster_id)
) STRICT;
ALTER TABLE sim_jobs ADD COLUMN plan_json TEXT CHECK (plan_json IS NULL OR json_valid(plan_json));

CREATE TABLE news_ledger (
  id TEXT PRIMARY KEY, season_index INTEGER NOT NULL, origin_scope TEXT NOT NULL, origin_region TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('local','regional','world','zhongtian')),
  importance TEXT NOT NULL CHECK (importance IN ('S','A','B')),
  public_text TEXT NOT NULL, omen_text TEXT, min_realm_rank INTEGER NOT NULL DEFAULT 0,
  lore_ref TEXT, job_id TEXT, created_at TEXT NOT NULL
) STRICT;
CREATE TABLE news_receipts (news_id TEXT NOT NULL REFERENCES news_ledger(id), observer TEXT NOT NULL,
  via TEXT NOT NULL CHECK (via IN ('jade','presence','system')), jade_id TEXT, season_index INTEGER NOT NULL,
  PRIMARY KEY (news_id, observer)) STRICT;

CREATE TABLE fortune_arcs (id TEXT PRIMARY KEY, source_ref TEXT NOT NULL, stage INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('latent','noticed','active','dormant','resolved')),
  ignored_count INTEGER NOT NULL DEFAULT 0, clues_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(clues_json)),
  created_season INTEGER NOT NULL, updated_seq INTEGER) STRICT;

CREATE TABLE activity_scores (entity_id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('actor','location','faction')),
  score REAL NOT NULL, tier TEXT NOT NULL CHECK (tier IN ('S','A','B','C')), season_index INTEGER NOT NULL) STRICT;
ALTER TABLE entities ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE llm_calls ADD COLUMN role TEXT;
ALTER TABLE llm_calls ADD COLUMN scope TEXT;
ALTER TABLE llm_calls ADD COLUMN task_id TEXT;

INSERT OR IGNORE INTO save_meta(key, value) VALUES ('arc_visibility', 'blind');
