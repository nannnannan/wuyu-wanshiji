import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { absoluteWorldTime, chineseNumber, relativeWorldTime, worldTimeLabel } from '../apps/server/src/domain/clock/index.ts';
import { promptPath, readNode, readTree, readTreePath } from '../apps/server/src/domain/tree/index.ts';
import { migrateSave, openWritableDb, upgradeSaveV2, upgradeSaveV3 } from '../apps/server/src/infra/db/index.ts';
import type { Db } from '../apps/server/src/infra/db/index.ts';
import { readDatabaseVersion, SAVE_SCHEMA_VERSION } from '../apps/server/src/infra/db/read/index.ts';
import { TreeSliceSchema } from '../packages/shared/src/index.ts';
import { stamp } from './helpers.ts';
import { s5, say, successful } from './s5-fixture.ts';

const at = (seasonIndex: number, dayInSeason: number, shichen: number) => ({ seasonIndex, dayInSeason, shichen });

// Only used on temporary test saves created by the current engine. Remove later additions
// so the reopen path sees a complete, consistent old schema rather than a faked version marker.
function oldSaveFixture(db: Db, version: 2 | 3) {
  db.transaction(() => {
    db.exec(`
      DROP TABLE daily_summary_versions; DROP TABLE npc_patches; DROP TABLE rebuilt_turn_contexts;
      DROP INDEX idx_jade_delivered;
      ALTER TABLE jade_messages DROP COLUMN delivered_node_id; ALTER TABLE jade_messages DROP COLUMN origin_node_id;
      ALTER TABLE nodes DROP COLUMN reply_truncated; ALTER TABLE nodes DROP COLUMN present_npcs_json;
      DROP TABLE memory_provenance; DROP INDEX idx_chronicle_close; DROP INDEX idx_memory_changed_nodes;
      DROP INDEX idx_memory_ineligible; DROP INDEX idx_daily_tasks;
      ALTER TABLE chronicle DROP COLUMN close_node_id; ALTER TABLE sim_jobs DROP COLUMN input_fingerprint;
      ALTER TABLE nodes DROP COLUMN scene_season; ALTER TABLE nodes DROP COLUMN content_revision;
      ALTER TABLE nodes DROP COLUMN business_day;
      DROP TABLE crisis_cooldowns; DROP TABLE crisis_events; DROP TABLE save_crises;
      DROP TABLE crisis_config; DROP TABLE daily_summaries; DROP TABLE context_preferences;
      DROP TRIGGER formal_daily_quota;
      DROP INDEX idx_clock_advance_day;
      CREATE UNIQUE INDEX uq_one_advance_per_day ON clock_ledger(real_local_day)
        WHERE kind IN ('season_advance','reincarnation_leap');
      DROP TRIGGER dynamic_lore_vectors_v6_update;
      DROP TABLE dynamic_lore_vectors; DROP TABLE dynamic_lore_vector_cache;
      DROP TRIGGER memory_summary_v5_insert; DROP TRIGGER memory_episode_v5_insert; DROP TRIGGER memory_fact_v5_insert;
      DROP TRIGGER dynamic_lore_fts_v5_insert; DROP TRIGGER dynamic_lore_fts_v5_update; DROP TRIGGER dynamic_lore_fts_v5_delete;
      DROP TABLE memory_hook_events; DROP TABLE memory_hooks; DROP TABLE memory_fact_retractions;
      DROP TABLE memory_entities; DROP TABLE memory_fts; DROP TABLE dynamic_lore_fts;
      DROP TABLE commitments; DROP TABLE scene_projection;
      DROP INDEX idx_memory_l1_endpoint; DROP INDEX idx_chronicle_season;
      ALTER TABLE dynamic_lore DROP COLUMN location_id; ALTER TABLE dynamic_lore DROP COLUMN faction_id;
      ALTER TABLE dynamic_lore DROP COLUMN importance; ALTER TABLE dynamic_lore DROP COLUMN activation;
      ALTER TABLE dynamic_lore DROP COLUMN bind_json; ALTER TABLE dynamic_lore DROP COLUMN body_json; ALTER TABLE dynamic_lore DROP COLUMN updated_node;
      ALTER TABLE world_overlay RENAME TO world_overlay_new;
      CREATE TABLE world_overlay (
        lore_id TEXT NOT NULL, field TEXT NOT NULL CHECK (field IN ('status','alive','realm','location_id','faction_id','content_note')),
        value TEXT NOT NULL, since_season_index INTEGER NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('season_sim','judge','reincarnation_leap','sandbox')),
        delta_seq INTEGER, PRIMARY KEY (lore_id, field)
      ) STRICT;
      INSERT INTO world_overlay SELECT * FROM world_overlay_new;
      DROP TABLE world_overlay_new;
      DELETE FROM save_meta WHERE key = 'scene_projection_kind';
      DROP TABLE deferred_effects; DROP TABLE proposal_queue; DROP TABLE agent_tasks;
      DROP TABLE scene_locks; DROP TABLE turn_briefs; DROP TABLE scope_reports; DROP TABLE scope_directives;
      DROP TABLE season_clusters; DROP TABLE news_receipts; DROP TABLE news_ledger;
      DROP TABLE fortune_arcs; DROP TABLE activity_scores;
      ALTER TABLE sim_jobs DROP COLUMN plan_json;
      ALTER TABLE entities DROP COLUMN version;
      ALTER TABLE llm_calls DROP COLUMN role;
      ALTER TABLE llm_calls DROP COLUMN scope;
      ALTER TABLE llm_calls DROP COLUMN task_id;
      DELETE FROM save_meta WHERE key = 'arc_visibility';
    `);
    if (version === 2) db.exec('ALTER TABLE nodes DROP COLUMN shichen; ALTER TABLE nodes DROP COLUMN day_in_season');
    db.run('DELETE FROM schema_migrations WHERE version > ?', version);
    db.run("UPDATE save_meta SET value = ? WHERE key = 'schema_version'", String(version));
    db.exec('PRAGMA user_version = ' + version);
    expect(readDatabaseVersion(db, 'save')).toBe(version);
  });
}

describe('P1 · deterministic world time labels', () => {
  it.each([
    [0, '零'], [1, '一'], [10, '十'], [11, '十一'], [20, '二十'], [21, '二十一'],
    [101, '一百零一'], [105, '一百零五'], [110, '一百一十'], [1000, '一千'], [1001, '一千零一'],
    [1015, '一千零一十五'], [1030, '一千零三十'], [9999, '九千九百九十九'],
  ])('writes %i in Chinese as %s', (value, expected) => {
    expect(chineseNumber(value)).toBe(expected);
  });

  it('formats the first year, four seasons, and only known days', () => {
    expect([0, 1, 2, 3].map((seasonIndex) => absoluteWorldTime('天衍', { seasonIndex }, 'season')))
      .toEqual(['天衍元年·春', '天衍元年·夏', '天衍元年·秋', '天衍元年·冬']);
    expect(absoluteWorldTime('天衍', at(10, 12, 3), 'season')).toBe('天衍三年·秋');
    expect(absoluteWorldTime('天衍', { seasonIndex: 10 }, 'day')).toBe('天衍三年·秋');
    expect(absoluteWorldTime('天衍', at(10, 12, 3), 'day')).toBe('天衍三年·秋·第十二日');
  });

  it.each([
    [1, '昨日'], [2, '前日'], [3, '三日前'], [10, '十日前'], [11, '十余日前'], [20, '十余日前'],
    [21, '二十余日前'], [29, '二十余日前'], [30, '月余前'], [59, '月余前'], [60, '两月余前'], [89, '两月余前'],
  ])('handles the day-distance boundary %i', (days, text) => {
    expect(relativeWorldTime(at(7, 90, 0), at(7, 90 - days, 11), 'day')).toEqual({ text });
  });

  it.each([
    [0, '今日凌晨'], [1, '今日凌晨'], [2, '今晨'], [4, '今晨'], [5, '今午'], [7, '今午'],
    [8, '今日傍晚'], [9, '今日傍晚'], [10, '今夜'], [11, '今夜'],
  ])('names the part of the day at shichen %i', (shichen, text) => {
    expect(relativeWorldTime({ seasonIndex: 2, dayInSeason: 7 }, at(2, 7, shichen), 'day')).toEqual({ text });
  });

  it('handles same-day recency and preserves known precision', () => {
    expect(relativeWorldTime(at(2, 7, 6), at(2, 7, 6), 'day')).toEqual({ text: '方才' });
    expect(relativeWorldTime(at(2, 7, 7), at(2, 7, 6), 'day')).toEqual({ text: '方才' });
    expect(relativeWorldTime(at(2, 7, 8), at(2, 7, 6), 'day')).toEqual({ text: '今午' });
    expect(relativeWorldTime(at(2, 7, 8), { seasonIndex: 2, dayInSeason: 7 }, 'day')).toEqual({ text: '今日' });
    expect(relativeWorldTime(at(2, 7, 8), at(2, 1, 1), 'season')).toEqual({ text: '本季' });
    expect(relativeWorldTime(at(2, 7, 8), { seasonIndex: 2 }, 'day')).toEqual({ text: '本季' });
    expect(relativeWorldTime({ seasonIndex: 2 }, at(2, 7, 8), 'day')).toEqual({ text: '本季' });
  });

  it.each([
    [4, 3, '上季'], [1, 0, '上季'], [3, 0, '今岁春'], [13, 10, '去岁秋'], [13, 6, '前岁秋'],
    [12, 0, '三年前'], [36, 0, '九年前'], [40, 0, '十载前'], [48, 0, '十二载前'], [396, 0, '九十九载前'],
    [400, 0, '百余年前'], [600, 0, '百余年前'], [796, 0, '百余年前'], [800, 0, '二百余年前'],
    [1360, 0, '三百余年前'], [3996, 0, '九百余年前'], [4000, 0, '千载之前'],
  ])('uses the season or year difference between %i and %i', (now, then, text) => {
    expect(relativeWorldTime({ seasonIndex: now }, { seasonIndex: then }, 'day')).toEqual({ text });
  });

  it.each([
    [at(2, 90, 11), at(3, 1, 0)],
    [at(2, 1, 11), at(2, 2, 0)],
    [at(2, 1, 1), at(2, 1, 2)],
  ])('flags future stamps at the season, day and shichen boundaries', (now, then) => {
    expect(relativeWorldTime(now, then, 'day')).toEqual({ text: '时序待核', anomaly: 'future' });
    expect(worldTimeLabel('天衍', now, then, 'day')).toMatchObject({ relative: '时序待核', anomaly: 'future' });
  });

  it('never flags an ordered pair and returns the same label on 100 repeats', () => {
    const worldStamp = fc.record({
      seasonIndex: fc.integer({ min: 0, max: 4_000 }),
      dayInSeason: fc.integer({ min: 1, max: 90 }),
      shichen: fc.integer({ min: 0, max: 11 }),
    });
    fc.assert(fc.property(worldStamp, worldStamp, fc.boolean(), (a, b, sameSeason) => {
      if (sameSeason) b = { ...b, seasonIndex: a.seasonIndex };
      const compare = a.seasonIndex - b.seasonIndex || a.dayInSeason - b.dayInSeason || a.shichen - b.shichen;
      const [now, then] = compare < 0 ? [b, a] : [a, b];
      expect(relativeWorldTime(now, then, 'day')).not.toHaveProperty('anomaly');
      expect(relativeWorldTime(now, then, 'season')).not.toHaveProperty('anomaly');
    }), { seed: 1938475, numRuns: 300 });
    const repeated = () => worldTimeLabel('天衍', at(13, 50, 5), at(10, 12, 3), 'day');
    expect(Array.from({ length: 100 }, repeated)).toEqual(Array(100).fill({
      absolute: '天衍三年·秋·第十二日', relative: '去岁秋',
    }));
  });
});

describe('P1 · save-v3 migration and node timestamps', () => {
  it('keeps V1 and V2 explicit, upgrades existing rows to nullable timestamps, and is idempotent', () => {
    const db = openWritableDb(':memory:');
    try {
      expect(() => upgradeSaveV3(db, stamp)).toThrow('V2');
      expect(readDatabaseVersion(db, 'save')).toBe(0);
      expect(migrateSave(db, { mode: 'formal', createdAt: stamp, tz: 'UTC' }).schemaVersion).toBe(1);
      db.run("INSERT INTO nodes(id, role, season_index, content_raw, content_canon, created_at) VALUES ('old', 'user', 0, '原话', '原话', ?)", stamp);
      db.run("INSERT INTO heads VALUES ('active', 'old', 1)");
      expect(() => upgradeSaveV3(db, stamp)).toThrow('V2');
      expect(upgradeSaveV2(db, stamp).schemaVersion).toBe(2);
      expect(upgradeSaveV2(db, stamp).schemaVersion).toBe(2);
      expect(db.all('PRAGMA table_info(nodes)').map(({ name }) => name)).not.toContain('day_in_season');
      const upgraded = upgradeSaveV3(db, stamp);
      expect(upgraded).toMatchObject({ schemaVersion: 3, mode: 'formal', tz: 'UTC' });
      expect(upgradeSaveV3(db, '2026-11-28T00:00:00.000Z')).toEqual(upgraded);
      expect(readDatabaseVersion(db, 'save')).toBe(3);
      expect(db.get('PRAGMA user_version')).toEqual({ user_version: 3 });
      expect(db.get('SELECT version, applied_at FROM schema_migrations WHERE version = 3')).toEqual({ version: 3, applied_at: stamp });
      expect(db.get("SELECT value FROM save_meta WHERE key = 'schema_version'")).toEqual({ value: '3' });
      expect(readNode(db, 'old')).toMatchObject({ content: '原话', dayInSeason: null, shichen: null });
      expect(promptPath(readTreePath(db, 'old'))[0]).not.toHaveProperty('dayInSeason');
      expect(promptPath(readTreePath(db, 'old'))[0]).not.toHaveProperty('shichen');
      for (const badDay of [0, 91]) {
        expect(() => db.run('UPDATE nodes SET day_in_season = ? WHERE id = ?', badDay, 'old')).toThrow('CHECK constraint');
      }
      for (const badHour of [-1, 12]) {
        expect(() => db.run('UPDATE nodes SET shichen = ? WHERE id = ?', badHour, 'old')).toThrow('CHECK constraint');
      }
      db.run("UPDATE nodes SET day_in_season = 90, shichen = 11 WHERE id = 'old'");
      expect(promptPath(readTreePath(db, 'old'))[0]).toMatchObject({ dayInSeason: 90, shichen: 11 });
      expect(TreeSliceSchema.parse(readTree(db))).toEqual(readTree(db));
    } finally { db.close(); }
  });

  it('writes the actual branch clock for new player, narrator, closing and baseline nodes', async () => {
    const f = s5({ judgement: successful([{ op: 'time.advance', shichen: 35 }]),
      extractor: () => ({ deltas: [{ op: 'time.advance', shichen: 1 }] }) });
    try {
      const saveId = f.save();
      const root = f.engine.getSave(saveId).activeHead!;
      expect(f.raw(saveId, (db) => readDatabaseVersion(db, 'save'))).toBe(SAVE_SCHEMA_VERSION);
      const turn = await say(f.engine, saveId, '三年后，我回到旧渡。');
      const before = f.raw(saveId, (db) => promptPath(readTreePath(db, turn.nodeId)));
      expect(before).toMatchObject([
        { id: root, seasonIndex: 0, dayInSeason: 1, shichen: 0 },
        { id: turn.userNodeId, seasonIndex: 0, dayInSeason: 1, shichen: 0 },
        { id: turn.nodeId, seasonIndex: 0, dayInSeason: 3, shichen: 11 },
      ]);
      await f.clock.elapse(60_000);
      expect(f.engine.state(saveId).clock).toMatchObject({ dayInSeason: 4, shichen: 0 });
      const job = await f.engine.advance(saveId);
      if (!('jobId' in job)) throw new Error(job.reason);
      expect(await f.engine.waitForSeasonJob(saveId, job.jobId)).toBe('committed');
      const head = f.engine.getSave(saveId).activeHead!;
      const after = f.raw(saveId, (db) => promptPath(readTreePath(db, head)));
      expect(after.slice(-2)).toMatchObject([
        { role: 'system_note', seasonIndex: 0, dayInSeason: 4, shichen: 0 },
        { role: 'system_note', seasonIndex: 4, dayInSeason: 1, shichen: 0 },
      ]);
      expect(after.slice(0, before.length)).toEqual(before);
      const publicTree = f.raw(saveId, (db) => readTree(db));
      expect(publicTree.nodes).toHaveLength(5);
      for (const node of publicTree.nodes) {
        expect(node).not.toHaveProperty('dayInSeason');
        expect(node).not.toHaveProperty('shichen');
      }
      expect(f.engine.getNode(turn.nodeId)).not.toHaveProperty('dayInSeason');
      expect(f.engine.getNode(turn.nodeId)).not.toHaveProperty('shichen');
    } finally { f.cleanup(); }
  });

  it('reopens a V2-shaped on-disk save without backfilling its old nodes', async () => {
    const f = s5({ extractor: () => ({}) });
    try {
      const saveId = f.save();
      const first = await say(f.engine, saveId);
      f.engine.close();
      f.raw(saveId, (db) => oldSaveFixture(db, 2));
      f.reopen();
      expect(f.engine.getSave(saveId).activeHead).toBe(first.nodeId);
      const second = await say(f.engine, saveId);
      f.raw(saveId, (db) => {
        expect(readDatabaseVersion(db, 'save')).toBe(SAVE_SCHEMA_VERSION);
        expect(readNode(db, first.nodeId)).toMatchObject({ dayInSeason: null, shichen: null });
        expect(readNode(db, second.nodeId)).toMatchObject({ dayInSeason: 1, shichen: 0 });
      });
    } finally { f.cleanup(); }
  });

  it('resumes the selected-answer extraction timer after restarting a V3 save without first opening it', async () => {
    const extracted: string[] = [];
    const f = s5({ extractor: ({ nodeId }) => {
      extracted.push(nodeId);
      return { deltas: [{ op: 'time.advance', shichen: 2 }] };
    } });
    try {
      const saveId = f.save();
      const turn = await say(f.engine, saveId);
      f.engine.close();
      f.raw(saveId, (db) => oldSaveFixture(db, 3));
      f.reopen();
      await f.clock.elapse(60_000);
      expect(extracted).toEqual([turn.nodeId]);
      expect(f.engine.state(saveId).clock.shichen).toBe(2);
    } finally { f.cleanup(); }
  });
});
