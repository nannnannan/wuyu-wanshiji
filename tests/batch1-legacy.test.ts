import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { migrateSave, openWritableDb, upgradeSaveV2, upgradeSaveV3 } from '../apps/server/src/infra/db/index.ts';
import { readDatabaseVersion } from '../apps/server/src/infra/db/read/index.ts';
import { stamp } from './helpers.ts';
import { s5 } from './s5-fixture.ts';

it('upgrades unpatched V4 in the startup scan and isolates corrupt and unmigratable saves without disclosing contents', () => {
  const f = s5();
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const good = f.save(), saves = join(f.temp.path, 'saves');
    const baseline = f.raw(good, (db) => db.get('SELECT snapshot_gz FROM season_baselines')!.snapshot_gz!);
    const player = f.raw(good, (db) => db.get("SELECT state_json FROM entities WHERE id='player'")!.state_json!);
    const v4 = readFileSync(new URL('../apps/server/src/infra/db/migrations/save-v4.sql', import.meta.url), 'utf8');
    for (const saveId of ['old', 'bad-upgrade']) {
      const db = openWritableDb(join(saves, 'save_' + saveId + '.db'));
      try {
        migrateSave(db, { mode: 'formal', tz: 'UTC', createdAt: stamp });
        upgradeSaveV2(db, stamp);
        upgradeSaveV3(db, stamp);
        // Intentionally bypass upgradeSaveV4, which also installs the later C5 extension.
        db.exec(v4);
        db.run('INSERT INTO schema_migrations VALUES (4, ?)', stamp);
        db.exec("PRAGMA user_version=4; UPDATE save_meta SET value='4' WHERE key='schema_version'");
        db.run("INSERT INTO save_meta VALUES ('save_id',?), ('name','旧档')", saveId);
        db.run("INSERT INTO nodes(id,role,season_index,content_raw,content_canon,created_at) VALUES ('root','system_note',0,'','',?)", stamp);
        db.run("INSERT INTO heads VALUES ('active','root',1)");
        db.run("INSERT INTO season_baselines VALUES (0,?,'root',?)", baseline, stamp);
        db.run("INSERT INTO world_clock VALUES (1,'天衍',1,0,0,1,0,0,NULL,?,?,0)", Date.parse(stamp), stamp);
        db.run("INSERT INTO lives(life_no,name,origin_region,obsession,start_season_index) VALUES (1,'归舟','dongcang','等雨歇',0)");
        db.run("INSERT INTO entities(id,kind,name,state_json,updated_at) VALUES ('player','player','归舟',?,?)", player, stamp);
        expect(readDatabaseVersion(db, 'save')).toBe(4);
        expect(db.all('PRAGMA table_info(agent_tasks)').map((row) => row.name)).not.toContain('input_json');
        if (saveId === 'bad-upgrade') db.exec('CREATE TABLE dynamic_lore_fts(private_marker TEXT) STRICT');
      } finally { db.close(); }
    }
    writeFileSync(join(saves, 'save_broken.db'), 'private_marker_not_a_database');
    for (let pass = 0; pass < 2; pass++) {
      const e = f.reopen();
      // Check the disk version before invoking lazy loading via getSave().
      f.raw('old', (db) => {
        expect(readDatabaseVersion(db, 'save')).toBe(9);
        expect(db.all('PRAGMA table_info(agent_tasks)').map((row) => row.name)).toContain('input_json');
        expect(db.all('SELECT version FROM schema_migrations ORDER BY version').map((row) => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
        expect(db.all('PRAGMA foreign_key_check')).toEqual([]);
      });
      expect(e.listSaves().map((s) => s.saveId).sort()).toEqual([good, 'old'].sort());
      expect(e.getSave('old')).toMatchObject({ name: '旧档', activeHead: 'root' });
      expect(e.getState('old').clock.year).toBe(1);
      expect(e.getSave(good).name).toBe('旧渡光阴');
      expect(e.getState(good).player.realm).toBe('lianqi');
      for (const id of ['broken', 'bad-upgrade']) expect(() => e.getSave(id)).toThrow(expect.objectContaining({ status: 422 }));
    }
    const notices = warning.mock.calls.flat().join('\n');
    expect(notices).toContain('bad-upgrade');
    expect(notices).toContain('broken');
    expect(notices).not.toContain('private_marker');
    expect(notices).not.toContain(f.temp.path);
    expect(f.sent).toEqual([]);
  } finally { warning.mockRestore(); f.cleanup(); }
});
