import { gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { EntityStateSchema } from '../packages/shared/src/index.ts';
import { migrateSave, openWritableDb, upgradeSaveV2, upgradeSaveV3, upgradeSaveV4 } from '../apps/server/src/infra/db/index.ts';
import type { Db } from '../apps/server/src/infra/db/index.ts';
import { readDatabaseVersion, SAVE_SCHEMA_VERSION } from '../apps/server/src/infra/db/read/index.ts';
import { CapsStore, ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { ModelCall, RouteOptions } from '../apps/server/src/infra/router/index.ts';
import { stamp } from './helpers.ts';
import { prose } from './s6-fixture.ts';
import { s5, say } from './s5-fixture.ts';

const tables = [
  'activity_scores', 'agent_tasks', 'deferred_effects', 'fortune_arcs', 'news_ledger', 'news_receipts',
  'proposal_queue', 'scene_locks', 'scope_directives', 'scope_reports', 'season_clusters', 'turn_briefs',
] as const;
const later = '2026-11-28T04:00:00.000Z';
const publicState = { obsession: '守渡口', mood: '澄明', lifespanYears: 72, items: [], locationId: null };
const legacyState = { realm: 'lianqi_6', ...publicState };
const canonicalBytes = JSON.stringify({ realm: 'yuanying', realmPhase: 'late', ...publicState }, null, 2);
const legacyDelta = '{ "op":"realm.set", "target":"player", "to":"lianqi_7" }';
const deltaSql = `INSERT INTO state_deltas(node_id, season_index, source, op, payload_json, created_at)
  VALUES ('sealed-turn', 0, 'judge', 'realm.set', ?, ?)`;

function saveV3(db: Db) {
  expect(migrateSave(db, { mode: 'sandbox', createdAt: stamp, tz: 'UTC' }).schemaVersion).toBe(1);
  expect(upgradeSaveV2(db, stamp).schemaVersion).toBe(2);
  expect(upgradeSaveV3(db, stamp).schemaVersion).toBe(3);
  db.run("INSERT INTO nodes(id, role, season_index, content_raw, content_canon, sealed, created_at) VALUES ('root','system_note',0,'封印','封印',1,?)", stamp);
  db.run("INSERT INTO nodes(id, parent_id, role, season_index, content_raw, content_canon, created_at) VALUES ('sealed-turn','root','user',0,'试炼','试炼',?)", stamp);
  const baseline = gzipSync(JSON.stringify({ state: legacyState }));
  db.run("INSERT INTO season_baselines VALUES (0, ?, 'root', ?)", baseline, stamp);
  db.run("INSERT INTO sandbox_baselines VALUES ('sealed-turn', 0, ?, ?)", baseline, stamp);
  db.run(deltaSql, legacyDelta, stamp);
  db.run("UPDATE nodes SET sealed = 1 WHERE id = 'sealed-turn'");
  db.run(`INSERT INTO attempt_ledger(kind, subject, key, season_index, outcome, created_at)
    VALUES ('breakthrough','player','lianqi_6->lianqi_7',0,'fail',?)`, stamp);
  db.run("INSERT INTO state_flags VALUES ('already_unlocked', 'true')");
  for (const [id, kind, name, json] of [
    ['player', 'player', '归舟', JSON.stringify(legacyState)],
    ['old-same-name', 'core_npc', '同名大境', JSON.stringify({ ...publicState, realm: 'jindan' })],
    ['canonical', 'core_npc', '新值', canonicalBytes],
  ] as const) db.run(`INSERT INTO entities(id,kind,name,state_json,updated_seq,updated_at) VALUES (?,?,?,?,17,?)`, id, kind, name, json, stamp);
  db.run("INSERT INTO llm_calls(profile,channel,model,status,created_at) VALUES ('narrator','old','old-model','ok',?)", stamp);
}

const immutableRows = (db: Db) => ({
  nodes: db.all('SELECT * FROM nodes ORDER BY id'),
  deltas: db.all('SELECT * FROM state_deltas ORDER BY seq'),
  attempts: db.all('SELECT * FROM attempt_ledger ORDER BY id'),
  season: db.all('SELECT * FROM season_baselines ORDER BY season_index'),
  sandbox: db.all('SELECT * FROM sandbox_baselines ORDER BY committed_head'),
  flags: db.all('SELECT * FROM state_flags ORDER BY key'),
});

it('migrates V3 additively, changes only legacy realm fields in live entity rows, preserves every sealed row, and is idempotent', () => {
  const db = openWritableDb(':memory:');
  try {
    saveV3(db);
    const immutable = immutableRows(db);
    const existingTelemetry = db.get('SELECT * FROM llm_calls');
    const upgraded = upgradeSaveV4(db, later);
    expect(upgraded).toMatchObject({ schemaVersion: 4, mode: 'sandbox', createdAt: stamp, tz: 'UTC' });
    expect(SAVE_SCHEMA_VERSION).toBe(9);
    expect(readDatabaseVersion(db, 'save')).toBe(4);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: 4 });
    expect(db.all('SELECT * FROM schema_migrations ORDER BY version')).toEqual([1, 2, 3, 4].map((version) =>
      ({ version, applied_at: version === 4 ? later : stamp })));
    expect(db.get("SELECT value FROM save_meta WHERE key = 'arc_visibility'")?.value).toBe('blind');
    expect(db.all('PRAGMA table_list').filter(({ name }) => tables.some((t) => t === name))
      .map(({ name, strict }) => [name, strict]).sort()).toEqual(tables.map((name) => [name, 1]));
    const column = (table: string, name: string) => db.all('PRAGMA table_info(' + table + ')').find((entry) => entry.name === name);
    expect(column('sim_jobs', 'plan_json')).toMatchObject({ type: 'TEXT', notnull: 0 });
    expect(column('entities', 'version')).toMatchObject({ type: 'INTEGER', notnull: 1, dflt_value: '0' });
    for (const name of ['role', 'scope', 'task_id']) expect(column('llm_calls', name)).toMatchObject({ type: 'TEXT', notnull: 0 });
    expect(db.get('SELECT * FROM llm_calls')).toEqual({ ...existingTelemetry, role: null, scope: null, task_id: null });
    expect(db.all("SELECT name FROM sqlite_schema WHERE name IN ('idx_tasks_runnable','idx_tasks_rate','idx_proposals_queued') ORDER BY name")
      .map(({ name }) => name)).toEqual(['idx_proposals_queued', 'idx_tasks_rate', 'idx_tasks_runnable']);

    const entities = db.all('SELECT id,state_json,updated_seq,updated_at,version FROM entities ORDER BY id');
    expect(entities.find(({ id }) => id === 'canonical')?.state_json).toBe(canonicalBytes);
    expect(JSON.parse(String(entities.find(({ id }) => id === 'player')?.state_json)))
      .toEqual({ ...publicState, realm: 'lianqi', realmPhase: 'middle' });
    expect(JSON.parse(String(entities.find(({ id }) => id === 'old-same-name')?.state_json)))
      .toEqual({ ...publicState, realm: 'jindan', realmPhase: 'early' });
    expect(entities.every(({ updated_seq, updated_at, version }) => updated_seq === 17 && updated_at === stamp && version === 0)).toBe(true);
    expect(EntityStateSchema.parse(legacyState)).toEqual({ ...publicState, realm: 'lianqi', realmPhase: 'middle' });
    expect(immutableRows(db)).toEqual(immutable);
    expect(() => db.run("UPDATE state_deltas SET payload_json = '{}' WHERE node_id = 'sealed-turn'")).toThrow('sealed delta');
    expect(() => db.run('DELETE FROM attempt_ledger')).toThrow('append only');
    expect(() => db.run('DELETE FROM season_baselines')).toThrow('sealed baseline');
    expect(db.all('PRAGMA foreign_key_check')).toEqual([]);

    expect(upgradeSaveV4(db, stamp)).toEqual(upgraded);
    expect(db.get('SELECT applied_at FROM schema_migrations WHERE version = 4')?.applied_at).toBe(later);
    expect(db.all('SELECT id,state_json,updated_seq,updated_at,version FROM entities ORDER BY id')).toEqual(entities);
    expect(immutableRows(db)).toEqual(immutable);
  } finally { db.close(); }
});

it('rolls back the schema and every entity rewrite when a V4 normalization fails', () => {
  const db = openWritableDb(':memory:');
  try {
    saveV3(db);
    const rows = db.all('SELECT * FROM entities ORDER BY id');
    db.exec(`CREATE TRIGGER fail_v4 BEFORE UPDATE OF state_json ON entities
      WHEN (SELECT count(*) FROM entities WHERE json_type(state_json, '$.realmPhase') IS NOT NULL) > 1
      BEGIN SELECT RAISE(ABORT, 'fixture normalization failure'); END`);
    expect(() => upgradeSaveV4(db, later)).toThrow('fixture normalization failure');
    expect(readDatabaseVersion(db, 'save')).toBe(3);
    expect(db.get("SELECT name FROM sqlite_schema WHERE name = 'agent_tasks'")).toBeUndefined();
    expect(db.get("SELECT value FROM save_meta WHERE key = 'arc_visibility'")).toBeUndefined();
    expect(db.all('SELECT * FROM entities ORDER BY id')).toEqual(rows);
    db.exec('DROP TRIGGER fail_v4');
    expect(upgradeSaveV4(db, later).schemaVersion).toBe(4);
  } finally { db.close(); }
});

it('keeps V4 table constraints live without starting any of the future jobs', () => {
  const db = openWritableDb(':memory:');
  try {
    saveV3(db);
    upgradeSaveV4(db, later);
    for (const table of tables) expect(db.get('SELECT COUNT(*) AS count FROM ' + table)?.count).toBe(0);
    const task = (id: string, key: string, priority: number) => db.run(`INSERT INTO agent_tasks
      (id,role,scope,kind,scope_key,idempotency_key,input_hash,priority,status,created_at,updated_at)
      VALUES (?, 'actor.npc', 'actor:fixture', 'season', 'scope', ?, 'hash', ?, 'pending', ?, ?)`, id, key, priority, stamp, stamp);
    task('fixture', 'idempotent', 1);
    expect(() => task('duplicate', 'idempotent', 1)).toThrow(/UNIQUE/u);
    expect(() => task('bad-priority', 'different', 4)).toThrow(/CHECK/u);
    expect(() => db.run("INSERT INTO proposal_queue(task_id,source,ops_json,read_set_json,status,created_at) VALUES ('missing','fixture','[]','{}','queued',?)", stamp))
      .toThrow(/FOREIGN KEY/u);
    expect(() => db.run("INSERT INTO proposal_queue(task_id,source,ops_json,read_set_json,status,created_at) VALUES ('fixture','fixture','{','{}','queued',?)", stamp))
      .toThrow(/CHECK/u);
    expect(() => db.run("INSERT INTO scope_reports VALUES ('scope',0,'invalid','{}',NULL,?)", stamp)).toThrow(/CHECK/u);
    expect(() => db.run("INSERT INTO news_receipts VALUES ('missing','player','system',NULL,0)")).toThrow(/FOREIGN KEY/u);
  } finally { db.close(); }
});

it('opens saves at the current version and only persists model telemetry under the caller’s identity', async () => {
  const router = new ModelRouter({
    fetch: async (_url, init) => JSON.parse(String(init.body)).stream ? prose('归舟望向渡口。') : new Response(null, { status: 401 }),
    caps: new CapsStore({ overrideFile: false }),
    channels: [{ id: 'fixture', kind: 'openai_compat', baseUrl: 'https://telemetry.fixture.invalid/v1' }],
    defaults: { channel: 'fixture', model: 'offline-model', fallback: [] },
  });
  let narratorIdentity: Pick<ModelCall, 'scope' | 'taskId'> | undefined;
  const game = s5({ router: { call: <T>(call: ModelCall<T>, opts?: RouteOptions) => {
    if (call.role !== 'narrator') return router.call(call, opts);
    narratorIdentity = call;
    return router.call({ ...call, scope: 'scene:old-ferry', taskId: 'offline-test-task' }, opts);
  } } });
  try {
    const save = game.save();
    const turn = await say(game.engine, save);
    game.raw(save, (db) => {
      expect(readDatabaseVersion(db, 'save')).toBe(SAVE_SCHEMA_VERSION);
      expect(narratorIdentity).toBeDefined();
      expect(db.all("SELECT turn_id,profile,role,scope,task_id,channel,model,status FROM llm_calls WHERE role = 'narrator'")).toEqual([{
        turn_id: turn.turnId, profile: 'narrator', role: 'narrator', scope: narratorIdentity?.scope ?? null, task_id: narratorIdentity?.taskId ?? null,
        channel: 'fixture', model: 'offline-model', status: 'ok',
      }]);
      expect(db.all("SELECT kind,role,base_head FROM agent_tasks WHERE kind <> 'front'")).toEqual([
        {kind:'lore_scribe',role:'lore_scribe',base_head:turn.nodeId},
      ]);
      expect(db.get("SELECT COUNT(*) AS count FROM llm_calls c JOIN agent_tasks t ON c.task_id = t.id WHERE t.kind = 'front'")?.count).toBeGreaterThan(0);
    });
  } finally { game.cleanup(); }
});
