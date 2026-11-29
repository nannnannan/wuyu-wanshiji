import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATEGORY_CODES, TAXONOMY } from '../packages/shared/src/index.ts';
import { categoryBodyJsonSchema } from '../packages/shared/src/taxonomy.ts';
import { getPublicLore, publishSeedBundle, searchPublicLore } from '../apps/server/src/domain/lore/repository.ts';
import { migrateSave, migrateWorldMaster, openWritableDb } from '../apps/server/src/infra/db/index.ts';
import type { Db } from '../apps/server/src/infra/db/index.ts';
import { openReadonlyDb, openWorldMasterReadonly, readLoreRevision } from '../apps/server/src/infra/db/read/index.ts';
import type { ReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import { later, makeBundle, npcId, privateText, stamp, tempDirectory } from './helpers.ts';

let temp: ReturnType<typeof tempDirectory>;
let connections: Array<Db | ReadonlyDb>;
beforeEach(() => {
  temp = tempDirectory();
  connections = [];
});
afterEach(() => {
  try {
    for (const connection of connections.reverse()) connection.close();
  } finally {
    temp.cleanup();
  }
});

function writable(name = 'world_master.db') {
  const file = join(temp.path, name);
  const db = openWritableDb(file);
  connections.push(db);
  return { db, file };
}

function readonlyWorld(file: string) {
  const db = openWorldMasterReadonly(file);
  connections.push(db);
  return db;
}

function objects(db: Db, type: string) {
  return db.all("SELECT name FROM sqlite_schema WHERE type = ? AND name NOT GLOB 'sqlite_*' ORDER BY name", type)
    .map(({ name }) => name);
}

function assertStrict(db: Db, tables: string[]) {
  const flags = db.all("SELECT name, type, strict FROM pragma_table_list WHERE schema = 'main'");
  for (const table of tables) expect(flags.find((row) => row.name === table)).toMatchObject({ type: 'table', strict: 1 });
}

describe('world-v2, save migrations and real SQLite database capabilities', () => {
  it('reuses prepared statements with positional and named bindings without exposing a read-side run', () => {
    const { db, file } = writable();
    db.exec('CREATE TABLE prepared_values (id INTEGER PRIMARY KEY, value TEXT NOT NULL) STRICT');
    const insert = db.prepare('INSERT INTO prepared_values VALUES ($id, ?)');
    expect(insert.run({ $id: 1 }, '乙')).toEqual({ changes: 1, lastInsertRowid: 1 });
    expect(insert.run({ $id: 2 }, '甲').changes).toBe(1);
    const query = db.prepare('SELECT value FROM prepared_values WHERE id = ?');
    expect(query.get(1)).toEqual({ value: '乙' });
    expect(query.get(2)).toEqual({ value: '甲' });
    expect(query.all(9)).toEqual([]);

    const read = openReadonlyDb(file);
    connections.push(read);
    const statement = read.prepare('SELECT id FROM prepared_values WHERE id >= :min ORDER BY id');
    expect(statement.all({ min: 1 })).toEqual([{ id: 1 }, { id: 2 }]);
    expect(statement.get({ min: 2 })).toEqual({ id: 2 });
    expect(statement).not.toHaveProperty('run');
    expect(read).not.toHaveProperty('transaction');
    expect(() => read.prepare('DELETE FROM prepared_values RETURNING id')).toThrow();
    if (false) {
      // @ts-expect-error Only Db statements expose run.
      statement.run({ min: 1 });
    }
  });

  it('commits sync transactions and rolls back both a thrown error and a promise result', () => {
    const { db } = writable();
    db.exec('CREATE TABLE counts (n INTEGER NOT NULL) STRICT');
    const insert = db.prepare('INSERT INTO counts VALUES (?)');
    expect(db.transaction(() => { insert.run(1); return 'done'; })).toBe('done');
    expect(() => db.transaction(() => { insert.run(2); throw new Error('rollback'); })).toThrow('rollback');
    expect(() => db.transaction(() => { insert.run(3); return Promise.resolve(); })).toThrow(/cannot contain async work/u);
    db.transaction(() => insert.run(4));
    expect(db.all('SELECT n FROM counts ORDER BY n')).toEqual([{ n: 1 }, { n: 4 }]);
  });

  it('creates the full schema including 24 distinct seed bodies and the shared canon body, with stable migration rows', () => {
    const { db } = writable();
    expect(migrateWorldMaster(db)).toEqual({ schemaVersion: 3, loreRevision: 0 });
    const ledger = db.all('SELECT * FROM schema_migrations');
    expect(ledger).toEqual([1, 2, 3].map((version) => ({ version, applied_at: expect.any(String) })));
    expect(migrateWorldMaster(db)).toEqual({ schemaVersion: 3, loreRevision: 0 });
    expect(db.all('SELECT * FROM schema_migrations')).toEqual(ledger);
    assertStrict(db, [
      'meta', 'lore_categories', 'lore_entries', 'lore_keys', 'lore_relations', 'canon_facts',
      'lore_embeddings', 'lore_history', 'schema_migrations', 'lore_secrets', 'canon_imports', 'canon_slots', 'canon_refs',
      'scopes', 'scope_members',
    ]);
    expect(db.get("SELECT type, strict FROM pragma_table_list WHERE name = 'lore_fts'")).toEqual({ type: 'virtual', strict: 0 });
    expect(objects(db, 'index')).toEqual(expect.arrayContaining([
      'idx_entries_cat_region', 'idx_entries_location', 'idx_entries_faction', 'idx_entries_activation',
      'idx_keys_key', 'idx_rel_dst', 'idx_facts_sp',
    ]));
    expect(db.get("SELECT sql FROM sqlite_schema WHERE name = 'lore_fts'")?.sql)
      .toMatch(/contentless_delete\s*=\s*1,\s*tokenize\s*=\s*'trigram'/u);
    const categories = db.all('SELECT * FROM lore_categories ORDER BY ord');
    expect(categories.map((row) => row.code)).toEqual(CATEGORY_CODES);
    expect(categories.map(({ name_zh, division, default_slot }) => [name_zh, division, default_slot]))
      .toEqual(TAXONOMY.map(({ nameZh, division, defaultSlot }) => [nameZh, division, defaultSlot]));
    expect(new Set(categories.filter(({ division }) => division !== 'canon').map(({ body_schema }) => body_schema)).size).toBe(24);
    expect(new Set(categories.filter(({ division }) => division === 'canon').map(({ body_schema }) => body_schema)).size).toBe(1);
    expect(categories.map(({ body_schema }) => body_schema))
      .toEqual(CATEGORY_CODES.map((code) => JSON.stringify(categoryBodyJsonSchema(code))));
    for (const row of categories) {
      const schema = JSON.parse(String(row.body_schema)) as { type: string; additionalProperties: boolean; required: string[] };
      expect(schema).toMatchObject({ type: 'object', additionalProperties: false });
      expect(schema.required.length).toBeGreaterThan(0);
    }
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: 3 });
    expect(db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 });
    expect(db.get('PRAGMA journal_mode')).toEqual({ journal_mode: 'wal' });
    expect(db.get('PRAGMA recursive_triggers')).toEqual({ recursive_triggers: 1 });
    expect(() => db.exec('PRAGMA recursive_triggers = OFF')).toThrow();
    expect(() => db.exec('PRAGMA foreign_keys = OFF')).toThrow();
    expect(() => db.exec('PRAGMA journal_mode = DELETE')).toThrow();
    expect(db.get('SELECT sqlite_version() AS version')).toEqual({ version: '3.51.3' });
  });

  it('rolls back SQL and migration versions if initialization fails during taxonomy insertion', () => {
    const { db } = writable();
    const failing: Db = { ...db, run(sql, ...vars) {
      if (sql.startsWith('INSERT INTO lore_categories')) throw new Error('simulated taxonomy failure');
      return db.run(sql, ...vars);
    } };
    expect(() => migrateWorldMaster(failing)).toThrow('simulated taxonomy failure');
    expect(objects(db, 'table')).toHaveLength(0);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: 0 });
    expect(migrateWorldMaster(db).schemaVersion).toBe(3);
  });

  it.each(['ledger', 'native', 'meta'])('rejects a future version from the %s marker', (marker) => {
    const { db, file } = writable();
    migrateWorldMaster(db);
    if (marker === 'ledger') db.run('INSERT INTO schema_migrations VALUES (?, ?)', 4, stamp);
    else if (marker === 'native') db.exec('PRAGMA user_version = 4');
    else db.run("UPDATE meta SET value = '4' WHERE key = 'schema_version'");
    expect(() => migrateWorldMaster(db)).toThrow('Unsupported future database schema version');
    expect(() => openWorldMasterReadonly(file)).toThrow('Unsupported future database schema version');
    expect(db.get("SELECT value FROM meta WHERE key = 'lore_revision'")?.value).toBe('0');
  });

  it('creates the full save DDL only with explicit mode and keeps initialization metadata on reuse', () => {
    const { db } = writable('save_example.db');
    expect(() => migrateSave(db)).toThrow('explicit formal or sandbox mode');
    expect(objects(db, 'table')).toHaveLength(0);
    expect(() => migrateSave(db, { mode: 'formal', tz: 'Not_A_Timezone' })).toThrow('Invalid save time zone');
    expect(objects(db, 'table')).toHaveLength(0);
    const init = { mode: 'formal', createdAt: stamp, tz: 'Asia/Shanghai', worldMasterRevision: 7 } as const;
    const saved = { ...init, schemaVersion: 1, dayBoundaryHour: 4 };
    expect(migrateSave(db, init)).toEqual(saved);
    expect(migrateSave(db)).toEqual(saved);
    expect(migrateSave(db, { ...init, createdAt: later, tz: 'UTC', worldMasterRevision: 98 })).toEqual(saved);
    expect(() => migrateSave(db, { mode: 'sandbox' })).toThrow('Save mode is immutable');
    expect(() => migrateWorldMaster(db)).toThrow('Wrong database kind');
    expect(db.get('SELECT count(*) AS n FROM schema_migrations')?.n).toBe(1);
    assertStrict(db, [
      'save_meta', 'world_clock', 'clock_ledger', 'lives', 'entities', 'relationships', 'immutable_bonds',
      'world_overlay', 'dynamic_lore', 'nodes', 'heads', 'checkpoints', 'verdicts', 'turn_runs', 'turn_activations',
      'state_deltas', 'season_baselines', 'attempt_ledger', 'memory_summaries', 'memory_facts', 'memory_episodes',
      'jade_messages', 'online_sessions', 'chronicle', 'sim_jobs', 'sim_steps', 'llm_calls', 'schema_migrations',
    ]);
    expect(objects(db, 'index')).toEqual(expect.arrayContaining([
      'uq_one_advance_per_day', 'idx_nodes_parent', 'uq_one_active_head', 'idx_deltas_node',
      'idx_attempt_subject_key', 'idx_mem_sum', 'idx_mem_facts_sp', 'idx_jade_queue',
    ]));
    expect(objects(db, 'trigger')).toEqual(expect.arrayContaining([
      'save_mode_immutable', 'save_mode_undeletable', 'formal_no_dial',
      'clock_ledger_append_only_u', 'clock_ledger_append_only_d', 'bonds_sealed_no_delete',
      'bonds_sealed_no_update', 'nodes_sealed_immutable', 'attempt_append_only_u', 'attempt_append_only_d',
    ]));
    expect(db.all('SELECT key, value FROM save_meta ORDER BY key')).toEqual([
      { key: 'created_at', value: stamp }, { key: 'day_boundary_hour', value: '4' }, { key: 'mode', value: 'formal' },
      { key: 'schema_version', value: '1' }, { key: 'tz', value: 'Asia/Shanghai' }, { key: 'world_master_revision', value: '7' },
    ]);
  });

  it('opens a physically read-only file and does not allow mutating it through get/all', () => {
    const { db, file } = writable();
    migrateWorldMaster(db);
    const before = readonlyWorld(file); // Keep the reader and WAL writer open concurrently.
    expect(before.access).toBe('read');
    expect(before).not.toHaveProperty('exec');
    expect(before).not.toHaveProperty('run');
    expect(before.get('PRAGMA query_only')).toEqual({ query_only: 1 });
    expect(before.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 });
    expect(() => before.get("UPDATE meta SET value = '4' RETURNING value")).toThrow();
    expect(() => before.all("WITH x AS (SELECT 4) DELETE FROM meta RETURNING value")).toThrow();
    expect(() => before.get('PRAGMA query_only = OFF')).toThrow();
    const missing = join(temp.path, 'never-created.db');
    expect(() => before.get('ATTACH DATABASE ? AS attached', missing)).toThrow();
    expect(() => openReadonlyDb(missing)).toThrow();
    expect(existsSync(missing)).toBe(false);
    expect(readLoreRevision(before)).toBe(0);
    expect(publishSeedBundle(db, makeBundle(), stamp).loreRevision).toBe(1);
    expect(getPublicLore(before, npcId)?.id).toBe(npcId);
    expect(searchPublicLore(before, '玲珑塔').map(({ id }) => id)).toEqual([npcId]);
    if (false) {
      // @ts-expect-error A writable DB cannot be handed to a read-only repository.
      getPublicLore(db, npcId);
      // @ts-expect-error A read connection cannot be handed to the publisher.
      publishSeedBundle(before, makeBundle());
    }
  });
});

describe('strict SQL and save protections', () => {
  it('rejects wrong types, out-of-range visibility, bad JSON and broken foreign keys at the DB boundary', () => {
    const { db } = writable();
    migrateWorldMaster(db);
    publishSeedBundle(db, makeBundle(), stamp);
    expect(() => db.run("UPDATE lore_entries SET priority = 'high' WHERE id = ?", npcId)).toThrow(/cannot store/iu);
    expect(() => db.run('UPDATE lore_entries SET realm_visibility = 13 WHERE id = ?', npcId)).toThrow(/CHECK/u);
    for (const col of ['body_json', 'bind_json', 'match_json', 'timed_json']) {
      expect(() => db.run('UPDATE lore_entries SET ' + col + ' = ? WHERE id = ?', '{bad', npcId)).toThrow(/CHECK/u);
    }
    for (const col of ['gate_json', 'leak_terms']) {
      expect(() => db.run('UPDATE lore_secrets SET ' + col + ' = ? WHERE entry_id = ?', '{bad', npcId)).toThrow(/CHECK/u);
    }
    expect(() => db.run("UPDATE lore_categories SET body_schema = 'bad'")).toThrow(/CHECK/u);
    expect(() => db.run('INSERT INTO lore_history VALUES (?, ?, ?, NULL, ?)', npcId, 9, 'bad', stamp)).toThrow(/CHECK/u);
    expect(() => db.run("INSERT INTO lore_keys VALUES ('missing.id', '别名', 'alias', 1)")).toThrow(/FOREIGN KEY/u);
    expect(() => db.run('INSERT INTO lore_embeddings VALUES (?, ?, 3, ?, ?)', npcId, 'test', 'hash', new Uint8Array(4))).toThrow(/CHECK/u);

    const save = writable('save_example.db').db;
    migrateSave(save, { mode: 'formal', createdAt: stamp });
    save.run("INSERT INTO nodes(id, role, season_index, content_raw, content_canon, created_at) VALUES ('n', 'user', 0, '原', '原', ?)", stamp);
    save.run("INSERT INTO sim_jobs VALUES ('job', 'prewarm', 0, '2026-11-27', 'job-key', 'pending', ?, ?)", stamp, stamp);
    const statements: Array<[string, ...string[]]> = [
      ["INSERT INTO lives(life_no, name, origin_region, past_life_refs, obsession, start_season_index) VALUES (1, '甲', 'dongcang', 'bad', '茶', 0)"],
      ["INSERT INTO lives(life_no, name, origin_region, legacy_json, obsession, start_season_index) VALUES (1, '甲', 'dongcang', 'bad', '茶', 0)"],
      ["INSERT INTO entities(id, kind, name, state_json, updated_at) VALUES ('player', 'player', '甲', 'bad', ?)", stamp],
      ["INSERT INTO dynamic_lore(id, category, title, region, summary_compact, content_core, keys_json, created_season_index) VALUES ('dyn.npc','npc_archetype','甲','dongcang','甲','甲','bad', 0)"],
      ["INSERT INTO verdicts(user_node, intent, verdict, ruling_json, created_at) VALUES ('n','daily','not_needed','bad',?)", stamp],
      ["INSERT INTO verdicts(user_node, intent, verdict, dice_json, ruling_json, created_at) VALUES ('n','daily','not_needed','bad','{}',?)", stamp],
      ["INSERT INTO turn_runs(id, user_node, gen_type, seed, context_hash, status, usage_json, created_at) VALUES ('turn','n','normal',1,'hash','done','bad',?)", stamp],
      ["INSERT INTO state_deltas(node_id, season_index, source, op, payload_json, created_at) VALUES ('n',0,'judge','flag.set','bad',?)", stamp],
      ["INSERT INTO sim_steps(job_id, step, status, output_json, updated_at) VALUES ('job','one','done','bad',?)", stamp],
    ];
    for (const [sql, ...args] of statements) expect(() => save.run(sql, ...args)).toThrow(/CHECK/u);
  });

  it('protects a saved mode against UPDATE, deletion and REPLACE', () => {
    const { db } = writable('save_example.db');
    migrateSave(db, { mode: 'formal', createdAt: stamp });
    for (const sql of [
      "UPDATE save_meta SET value = 'sandbox' WHERE key = 'mode'",
      "DELETE FROM save_meta WHERE key = 'mode'",
      "INSERT OR REPLACE INTO save_meta VALUES ('mode', 'sandbox')",
      "UPDATE OR REPLACE save_meta SET key = 'mode' WHERE key = 'tz'",
    ]) expect(() => db.exec(sql)).toThrow('save mode is immutable');
    expect(migrateSave(db).mode).toBe('formal');
  });

  it.each(['formal', 'sandbox'] as const)('holds common-day and append-only protections in %s mode', (mode) => {
    const { db } = writable('save_example.db');
    migrateSave(db, { mode, createdAt: stamp });
    const put = (id: number, kind: string, day: string) =>
      db.run('INSERT INTO clock_ledger(seq,kind,from_season_index,to_season_index,real_local_day,real_ts_ms) VALUES (?,?,0,1,?,1)', id, kind, day);
    if (mode === 'formal') expect(() => put(8, 'sandbox_dial', '2026-11-27')).toThrow('formal save cannot dial');
    else expect(() => put(8, 'sandbox_dial', '2026-11-27')).not.toThrow();
    put(1, 'season_advance', '2026-11-27');
    expect(() => put(2, 'reincarnation_leap', '2026-11-27')).toThrow(/UNIQUE/u);
    put(3, 'reincarnation_leap', '2026-11-28');
    expect(() => put(4, 'season_advance', '2026-11-28')).toThrow(/UNIQUE/u);
    put(5, 'rollback_detected', '2026-11-27');
    for (const sql of [
      "UPDATE clock_ledger SET real_local_day='2026-11-29' WHERE seq=1",
      'DELETE FROM clock_ledger WHERE seq=1',
      "REPLACE INTO clock_ledger VALUES(1, 'season_advance', 0, 1, '2026-11-29', 2, NULL)",
      "INSERT OR REPLACE INTO clock_ledger VALUES(7, 'reincarnation_leap', 0, 1, '2026-11-27', 2, NULL)",
    ]) expect(() => db.exec(sql)).toThrow('append only');
    db.run("INSERT INTO attempt_ledger(id,kind,subject,key,season_index,outcome,created_at) VALUES (1,'wenxin','player','trial',0,'fail',?)", stamp);
    for (const sql of [
      "UPDATE attempt_ledger SET outcome='success' WHERE id=1", 'DELETE FROM attempt_ledger WHERE id=1',
      "REPLACE INTO attempt_ledger VALUES(1, 'wenxin','player','trial',0,'success',NULL,NULL,'later')",
    ]) expect(() => db.exec(sql)).toThrow('append only');
    expect(db.get('SELECT outcome FROM attempt_ledger WHERE id = 1')?.outcome).toBe('fail');
  });

  it('allows only one active head and prevents changing, unsealing or replacing sealed nodes and bonds', () => {
    const { db } = writable('save_example.db');
    migrateSave(db, { mode: 'sandbox', createdAt: stamp });
    const node = "INTO nodes(id,role,season_index,content_raw,content_canon,created_at) VALUES (?,'user',0,'初见','初见',?)";
    db.run('INSERT ' + node, 'a', stamp);
    db.run('INSERT ' + node, 'b', stamp);
    db.exec("INSERT INTO heads VALUES ('main','a',1),('other','b',0)");
    expect(() => db.exec("UPDATE heads SET is_active = 1 WHERE branch = 'other'")).toThrow(/UNIQUE/u);
    db.exec("UPDATE heads SET is_active = 0 WHERE branch = 'main'");
    db.exec("UPDATE heads SET is_active = 1 WHERE branch = 'other'");
    db.exec("UPDATE nodes SET sealed = 1 WHERE id = 'a'");
    expect(() => db.exec("UPDATE nodes SET sealed=0 WHERE id='a'")).toThrow('sealed node');
    expect(() => db.exec("UPDATE nodes SET content_canon='changed' WHERE id='a'")).toThrow('sealed node');
    expect(() => db.exec("UPDATE nodes SET parent_id='b' WHERE id='a'")).toThrow('sealed node');
    expect(() => db.exec("DELETE FROM nodes WHERE id='a'")).toThrow('sealed node');
    expect(() => db.run('INSERT OR REPLACE ' + node, 'a', stamp)).toThrow('sealed node');
    db.exec("UPDATE nodes SET hidden=1 WHERE id='a'"); // Hiding is allowed and does not rewrite the node.
    expect(db.get("SELECT sealed, hidden, content_canon FROM nodes WHERE id='a'")).toEqual({
      sealed: 1, hidden: 1, content_canon: '初见',
    });
    db.exec("INSERT INTO immutable_bonds VALUES (1,'a','b','first_meet','旧渡',0,1,NULL,1)");
    expect(() => db.exec('UPDATE immutable_bonds SET sealed=0 WHERE id=1')).toThrow('sealed bond cannot be changed');
    expect(() => db.exec('DELETE FROM immutable_bonds WHERE id=1')).toThrow('sealed bond cannot be deleted');
    expect(() => db.exec("REPLACE INTO immutable_bonds VALUES (1,'a','b','first_meet','旧渡',0,1,NULL,0)"))
      .toThrow('sealed bond cannot be deleted');
  });
});

describe('atomic publication and safe lookup', () => {
  it('serves a three-character FTS phrase and exact two-character primary/alias keys without any secret', () => {
    const { db, file } = writable();
    migrateWorldMaster(db);
    expect(publishSeedBundle(db, makeBundle(), stamp)).toEqual({ loreRevision: 1, entries: 2, changed: true });
    const read = readonlyWorld(file);
    const expected = getPublicLore(read, npcId);
    expect(expected?.title).toBe('兰舟');
    expect(expected).not.toHaveProperty('content_secret');
    expect(expected).not.toHaveProperty('secret_gate');
    expect(expected).not.toHaveProperty('secret_len');
    expect(JSON.stringify(expected)).not.toContain(privateText);
    for (const query of ['玲珑塔', '兰舟', '青渡']) expect(searchPublicLore(read, query)).toEqual([expected]);
    for (const query of ['玲珑', '灵火', privateText, '雪匣未', '玲珑塔" OR *', '\0']) {
      expect(searchPublicLore(read, query)).toEqual([]);
    }
    expect(db.get("SELECT rowid FROM lore_fts WHERE lore_fts MATCH '玲珑塔'")?.rowid)
      .toBe(db.get('SELECT rowid FROM lore_entries WHERE id = ?', npcId)?.rowid);
    expect(db.all('SELECT rowid FROM lore_fts WHERE lore_fts MATCH ?', '"' + privateText + '"')).toHaveLength(0);
  });

  it('keeps unchanged seeding stable, rejects a different same-version row and archives replacements', () => {
    const { db, file } = writable();
    migrateWorldMaster(db);
    const bundle = makeBundle();
    publishSeedBundle(db, bundle, stamp);
    bundle.entries[0]!.keys.reverse();
    bundle.entries.reverse();
    expect(publishSeedBundle(db, bundle, later)).toEqual({ loreRevision: 1, entries: 2, changed: false });
    expect(db.get('SELECT updated_at FROM lore_entries WHERE id = ?', npcId)?.updated_at).toBe(stamp);
    const entry = bundle.entries.find(({ id }) => id === npcId)!;
    entry.content_core = '如今窗边只有一盏海月灯。';
    expect(() => publishSeedBundle(db, bundle, later)).toThrow('Seed conflicts with an existing entry version');
    expect(readLoreRevision(db)).toBe(1);
    const rowid = db.get('SELECT rowid FROM lore_entries WHERE id = ?', npcId)?.rowid;
    db.run('INSERT INTO lore_embeddings VALUES (?, ?, 1, ?, ?)', npcId, 'test', 'old', new Uint8Array(4));
    entry.version = 2;
    entry.keys = [{ key: '兰舟', kind: 'primary' }, { key: '雁巷口', kind: 'alias' }];
    expect(publishSeedBundle(db, bundle, later)).toEqual({ loreRevision: 2, entries: 2, changed: true });
    const read = readonlyWorld(file);
    for (const query of ['玲珑塔', '青渡']) expect(searchPublicLore(read, query)).toHaveLength(0);
    for (const query of ['海月灯', '雁巷口']) expect(searchPublicLore(read, query)[0]?.version).toBe(2);
    expect(db.get('SELECT rowid FROM lore_entries WHERE id = ?', npcId)?.rowid).toBe(rowid);
    expect(db.get('SELECT COUNT(*) AS n FROM lore_embeddings')?.n).toBe(0);
    expect(db.get('SELECT version, changed_at FROM lore_history') ?? {}).toEqual({ version: 1, changed_at: later });
    const historical = db.get("SELECT json_extract(snapshot, '$.entry.content_core') AS core FROM lore_history");
    expect(historical?.core).toContain('玲珑塔');
    expect(() => publishSeedBundle(db, makeBundle(), later)).toThrow('Seed version is older');
  });

  it('rolls back a functionally conflicting fact together with revisions, entries, relationships, history and FTS', () => {
    const { db, file } = writable();
    migrateWorldMaster(db);
    publishSeedBundle(db, makeBundle(), stamp);
    const modified = makeBundle();
    modified.entries[0]!.version = 2;
    modified.entries[0]!.content_core = '试写下鸣海钟。';
    modified.entries.push({ ...modified.entries[1]!, id: 'loc.testing.remote' });
    modified.lore_relations[0]!.weight = 9;
    modified.canon_facts.push({
      subject: npcId, predicate: 'stationed_at', object: 'loc.testing.remote', entry_id: 'loc.testing.remote', functional: false,
    });
    expect(() => publishSeedBundle(db, modified, later)).toThrow('canonical functional fact conflict');
    const read = readonlyWorld(file);
    expect(readLoreRevision(read)).toBe(1);
    expect(getPublicLore(read, npcId)?.version).toBe(1);
    expect(getPublicLore(read, 'loc.testing.remote')).toBeUndefined();
    expect(searchPublicLore(read, '鸣海钟')).toHaveLength(0);
    expect(searchPublicLore(read, '玲珑塔')[0]?.id).toBe(npcId);
    expect(db.get('SELECT count(*) AS n FROM lore_history')?.n).toBe(0);
    expect(db.get('SELECT weight FROM lore_relations')?.weight).toBe(1);
    expect(db.get('SELECT object, locked FROM canon_facts')).toEqual({ object: 'loc.testing.ferry', locked: 1 });
  });

  it('does not leave a partially published entry when a deferred reference cannot commit', () => {
    const { db } = writable();
    migrateWorldMaster(db);
    const bundle = makeBundle();
    bundle.lore_relations[0]!.dst = 'loc.does.not.exist';
    expect(() => publishSeedBundle(db, bundle, stamp)).toThrow(/FOREIGN KEY/u);
    expect(readLoreRevision(db)).toBe(0);
    expect(db.get('SELECT count(*) AS n FROM lore_entries')?.n).toBe(0);
    expect(db.get('SELECT count(*) AS n FROM lore_fts')?.n).toBe(0);
    expect(publishSeedBundle(db, makeBundle(), later).loreRevision).toBe(1);
  });

  it('keeps FTS rowid aligned after direct public field, key, and status changes and deletes', () => {
    const { db, file } = writable();
    migrateWorldMaster(db);
    publishSeedBundle(db, makeBundle(), stamp);
    const read = readonlyWorld(file);
    db.run("UPDATE lore_entries SET content_core='书架有万象图' WHERE id = ?", npcId);
    db.run("UPDATE lore_keys SET key = '雨巷口' WHERE entry_id = ? AND key = '青渡'", npcId);
    expect(searchPublicLore(read, '玲珑塔')).toHaveLength(0);
    expect(searchPublicLore(read, '万象图')[0]?.id).toBe(npcId);
    expect(searchPublicLore(read, '雨巷口')[0]?.id).toBe(npcId);
    db.run("UPDATE lore_entries SET status='deprecated' WHERE id=?", npcId);
    expect(searchPublicLore(read, '万象图')).toHaveLength(0);
    expect(searchPublicLore(read, '兰舟')).toHaveLength(0);
    db.run("UPDATE lore_entries SET status='canon' WHERE id=?", npcId);
    db.run("DELETE FROM lore_keys WHERE entry_id=? AND key='雨巷口'", npcId);
    expect(searchPublicLore(read, '雨巷口')).toHaveLength(0);
    expect(searchPublicLore(read, '万象图')[0]?.id).toBe(npcId);
    db.run('DELETE FROM lore_entries WHERE id=?', npcId);
    expect(db.get("SELECT rowid FROM lore_fts WHERE lore_fts MATCH '万象图'")).toBeUndefined();
  });
});
