CREATE TABLE lore_packs (
  batch_code    TEXT PRIMARY KEY CHECK (batch_code GLOB 'B[0-2][0-9]'),
  category      TEXT NOT NULL REFERENCES lore_categories(code),
  wave          TEXT NOT NULL,
  milestones    TEXT NOT NULL CHECK (json_valid(milestones)),
  bundle_sha256 TEXT NOT NULL,
  meta_sha256   TEXT NOT NULL,
  entries       INTEGER NOT NULL CHECK (entries >= 0),
  imported_at   TEXT NOT NULL
) STRICT;

CREATE TABLE lore_pack_entries (
  entry_id   TEXT PRIMARY KEY REFERENCES lore_entries(id) ON DELETE CASCADE,
  batch_code TEXT NOT NULL REFERENCES lore_packs(batch_code) ON DELETE CASCADE,
  shard_no   INTEGER NOT NULL,
  milestone  TEXT NOT NULL CHECK (milestone IN ('M1','M2','M3','M4'))
) STRICT;
CREATE INDEX idx_pack_entries_batch ON lore_pack_entries(batch_code);

CREATE TABLE pack_scope_members (
  scope_id   TEXT NOT NULL,
  lore_id    TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('resident','member','landmark','history','secret_lore')),
  batch_code TEXT NOT NULL REFERENCES lore_packs(batch_code) ON DELETE CASCADE,
  PRIMARY KEY (scope_id, lore_id, role)
) STRICT;
