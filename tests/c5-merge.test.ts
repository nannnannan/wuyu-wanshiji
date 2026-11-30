import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DELTA_POLICY, mergeKind, SCOPE_POLICY } from '../packages/shared/src/index.ts';
import type { DeltaOp } from '../packages/shared/src/index.ts';
import { readPace } from '../apps/server/src/domain/state/read/index.ts';
import type { StoredEntity } from '../apps/server/src/domain/state/read/index.ts';
import { openSaveWriter } from '../apps/server/src/engine/ledger-writer.ts';
import { migrateSave, openWritableDb, upgradeSaveV2, upgradeSaveV3, upgradeSaveV4 } from '../apps/server/src/infra/db/index.ts';
import { openReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import type { ReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import { npcId, stamp, tempDirectory } from './helpers.ts';
import { ferry, grove, manualClock } from './s5-fixture.ts';

const other = 'npc.testing.other';
const actor = 'actor:' + npcId;
const house = 'location:' + ferry;
const mood: DeltaOp = { op: 'mood.shift', target: npcId, to: '微澜', why: '一片落叶' };
const relation: DeltaOp = { op: 'relation.step', a: npcId, b: other, dir: 1, why: '相帮渡水' };
const patch = (loreId: string, value: string): DeltaOp => ({ op: 'overlay.set', loreId, field: 'content_note', value });
const named = (id: string): StoredEntity => ({
  id, loreId: id, kind: 'core_npc', name: id === npcId ? '兰舟' : '另一位道友', activeCircle: true, updatedAt: stamp, updatedSeq: null,
  state: { realm: 'lianqi', realmPhase: 'early', obsession: '看潮', mood: '澄明', items: [], lifespanYears: 80, locationId: ferry },
});
function fixture() {
  const tmp = tempDirectory();
  const path = join(tmp.path, 'merge.db');
  const clock = manualClock();
  const pace = readPace(JSON.parse(readFileSync(new URL('../content/pace-table.json', import.meta.url), 'utf8')));
  const catalog = { locationRegion: (id: string) => id === ferry || id === grove ? 'dongcang' as const : undefined,
    npc: (id: string) => id === npcId || id === other ? named(id) : undefined,
    itemGrade: (id: string) => (id === 'pill.tea' || id === 'treasure.lamp')
      ? { grade: 'fanqi' as const, stackable: id === 'pill.tea' } : undefined,
    loreExists: (id: string) => [npcId, other, ferry, grove].includes(id), conflictsWithCanon: () => false };
  const options = { clock, pace, catalog };
  let writer = openSaveWriter(path, options, { id: 'merge', name: '合并', mode: 'sandbox', tz: 'UTC',
    worldRevision: 1, character: { name: '归舟', originRegion: 'dongcang', obsession: '等雨', pastLifeRefs: [], talents: [] },
    locationId: ferry, npcs: [named(npcId), named(other)] });
  const read = <T>(fn: (db: ReadonlyDb) => T): T => {
    const db = openReadonlyDb(path);
    try { return fn(db); } finally { db.close(); }
  };
  return { get writer() { return writer; }, read, clock, catalog,
    restart() { writer.close(); writer = openSaveWriter(path, options); },
    close() { writer.close(); tmp.cleanup(); } };
}

describe('C5 single writer and scope authority', () => {
  it('exposes only enqueue/drainOnce for proposals and commits one at a time while a turn is streaming', () => {
    const f = fixture();
    try {
      const w = f.writer;
      expect(Object.keys(w.merger)).toEqual(['enqueue', 'drainOnce']);
      const base = w.mergeBasis();
      w.reserveNew(w.head(), '我在这里读书。', () => 1);
      const later = w.merger.enqueue({ source: 'npc_life', scope: actor, ops: [{ op: 'flag.set', key: 'life.' + npcId + '.tea', value: true }], basis: base });
      const first = w.merger.enqueue({ source: 'steward', scope: house, ops: [patch(ferry, '茶摊开了。')], basis: base });
      expect(f.read((db) => db.get('SELECT count(*) AS n FROM state_deltas')?.n)).toBe(0);
      expect(f.read((db) => db.get('SELECT status FROM turn_runs')?.status)).toBe('streaming');
      expect(w.merger.drainOnce()).toEqual({ seq: first, status: 'applied' });
      expect(f.read((db) => db.all('SELECT status FROM proposal_queue ORDER BY seq').map(({ status }) => status))).toEqual(['queued', 'applied']);
      expect(w.merger.drainOnce()).toEqual({ seq: later, status: 'applied' });
      expect(w.merger.drainOnce()).toBeUndefined();
    } finally { f.close(); }
  });

  it('rejects an entire life batch when one op moves another actor or touches someone else’s flag', () => {
    const f = fixture();
    try {
      for (const denied of [
        { op: 'location.move', target: other, to: grove },
        { ...mood, target: other },
        { op: 'relation.step', a: 'player', b: other, dir: 1, why: '不属于本人' },
        { op: 'flag.set', key: 'life.' + other + '.tea', value: true },
      ]) {
        f.writer.merger.enqueue({ source: 'npc_life', scope: actor, ops: [mood, denied], basis: f.writer.mergeBasis() });
        expect(f.writer.merger.drainOnce()).toMatchObject({ status: 'rejected', reason: 'scope_forbidden' });
      }
      expect(f.read((db) => db.get('SELECT count(*) AS n FROM state_deltas')?.n)).toBe(0);
      expect(DELTA_POLICY['location.move']).not.toContain('npc_life');
      expect(SCOPE_POLICY.actor(npcId, { op: 'location.move', target: npcId, to: grove })).toBe(true);
      expect(SCOPE_POLICY.actor(npcId, { op: 'realm.set', target: other, to: 'lianqi', phase: 'middle' })).toBe(false);
      expect(SCOPE_POLICY.actor(npcId, relation)).toBe(true);
      f.writer.merger.enqueue({ source: 'system', scope: actor,
        ops: [{ op: 'flag.set', key: 'life.' + other + '.tea', value: true }], basis: f.writer.mergeBasis() });
      expect(f.writer.merger.drainOnce()).toMatchObject({ status: 'rejected', reason: 'scope_forbidden' });
    } finally { f.close(); }
  });

  it('drains a stream-time batch in single-row transactions and records the local drain cost', () => {
    const f = fixture();
    try {
      const w = f.writer;
      w.reserveNew(w.head(), '我等风停。', () => 1);
      const basis = w.mergeBasis();
      const key = 'life.' + npcId + '.count';
      for (let i = 0; i < 60; i++) w.merger.enqueue({ source: 'npc_life', scope: actor, basis, ops: [{ op: 'flag.set', key, value: i }] });
      const times: number[] = [];
      for (let i = 0; i < 60; i++) {
        const start = performance.now();
        const receipt = w.merger.drainOnce();
        if (i >= 10) times.push(performance.now() - start);
        expect(receipt).toMatchObject({ seq: i + 1, status: 'applied' });
      }
      expect(w.merger.drainOnce()).toBeUndefined();
      expect(w.snapshot().snap.flags?.[key]).toBe(59);
      times.sort((a, b) => a - b);
      console.log('[C5 streaming drain] n=50 includes read + SQLite transaction; p95=' + times[47]!.toFixed(3)
        + 'ms max=' + times.at(-1)!.toFixed(3) + 'ms');
    } finally { f.close(); }
  });

  it('lets a steward annotate its own place but rejects another place, another field, and another namespace', () => {
    const f = fixture();
    try {
      const w = f.writer;
      const submit = (...ops: DeltaOp[]) => {
        w.merger.enqueue({ source: 'steward', scope: house, ops, basis: w.mergeBasis() });
        return w.merger.drainOnce();
      };
      expect(submit(patch(grove, '越域'))).toMatchObject({ reason: 'scope_forbidden' });
      expect(submit({ op: 'overlay.set', loreId: ferry, field: 'alive', value: 'false' })).toMatchObject({ reason: 'scope_forbidden' });
      expect(submit({ op: 'flag.set', key: 'scope.' + grove + '.wind', value: true })).toMatchObject({ reason: 'scope_forbidden' });
      expect(submit(patch(ferry, '门口多了一盏灯。'), { op: 'flag.set', key: 'scope.' + ferry + '.lamp', value: true }))
        .toMatchObject({ status: 'applied' });
      expect(f.read((db) => db.all('SELECT lore_id, field, value FROM world_overlay'))).toEqual([
        { lore_id: ferry, field: 'content_note', value: '门口多了一盏灯。' },
      ]);
      expect(w.snapshot().snap.flags?.['scope.' + ferry + '.lamp']).toBe(true);
    } finally { f.close(); }
  });
});

describe('C5 locks, rebase and front priority', () => {
  it('rejects moving a locked actor, parks thoughts through restart, and exposes a surface offstage note on departure', () => {
    const f = fixture();
    try {
      const w = f.writer;
      w.lockScene(1, ferry, [npcId, other]);
      expect(f.read((db) => db.all('SELECT entity_id, scene_epoch FROM scene_locks ORDER BY entity_id')))
        .toEqual([npcId, other, 'player'].sort().map((entity_id) => ({ entity_id, scene_epoch: 1 })));
      w.merger.enqueue({ source: 'npc_life', scope: actor, ops: [{ op: 'location.move', target: npcId, to: grove }], basis: w.mergeBasis() });
      expect(w.merger.drainOnce()).toMatchObject({ reason: 'scene_locked' });
      const deferred = w.merger.enqueue({ source: 'npc_life', scope: actor, ops: [mood], basis: w.mergeBasis() });
      expect(w.merger.drainOnce()).toEqual({ seq: deferred, status: 'deferred', reason: 'scene_exit' });
      expect(w.actorEvidence(npcId).actor.state.mood).toBe('澄明');
      expect(f.read((db) => db.get('SELECT entity_id, release_on FROM deferred_effects'))).toEqual({ entity_id: npcId, release_on: 'scene_exit' });
      f.restart();
      const live = f.writer;
      live.lockScene(2, ferry, [npcId]);
      expect(live.merger.drainOnce()).toBeUndefined(); // Epoch changed, but this person did not leave.
      live.lockScene(3, ferry, [other]);
      expect(live.merger.drainOnce(false)).toEqual({ seq: deferred, status: 'applied' });
      expect(live.actorEvidence(npcId).actor.state.mood).toBe('微澜');
      expect(f.read((db) => db.get('SELECT count(*) AS n FROM deferred_effects')?.n)).toBe(0);
      const evidence = live.frontEvidence(live.snapshot().snap, []);
      expect(evidence.report?.offstage.join('')).toContain('兰舟离场');
      expect(evidence.report?.offstage.join('')).not.toContain('一片落叶');
    } finally { f.close(); }
  });

  it('releases C5 scene locks at the existing quarterly commit without using a C6 plan', () => {
    const f = fixture();
    try {
      const w = f.writer;
      w.lockScene(1, ferry, [npcId]);
      const seq = w.merger.enqueue({ source: 'npc_life', scope: actor, ops: [mood], basis: w.mergeBasis() });
      expect(w.merger.drainOnce()).toMatchObject({ status: 'deferred' });
      const job = w.prepareSeason('merge');
      if ('locked' in job) throw new Error('Fresh save should be able to commit a season');
      w.jobStatus(job.id, 'awaiting_commit');
      w.commitSeason(job, []);
      expect(f.read((db) => db.get('SELECT count(*) AS n FROM scene_locks')?.n)).toBe(0);
      expect(w.merger.drainOnce(false)).toEqual({ seq, status: 'rebased' });
      expect(w.actorEvidence(npcId).actor.state.mood).toBe('微澜');
      expect(w.state().clock.seasonIndex).toBe(1);
    } finally { f.close(); }
  });

  it('rechecks both endpoints of a relation, rebases mood and preserves versions across replay and reopen', () => {
    const f = fixture();
    try {
      const w = f.writer;
      const sameBase = w.mergeBasis();
      for (const delta of [mood, relation, { ...mood, to: '圆融' }]) {
        w.merger.enqueue({ source: 'npc_life', scope: actor, ops: [delta], basis: sameBase });
      }
      expect([w.merger.drainOnce(), w.merger.drainOnce(), w.merger.drainOnce()].map((d) => d?.status))
        .toEqual(['applied', 'rebased', 'rebased']);
      expect(w.state().relations).toMatchObject([{ stage: 'acquainted' }]);
      expect(w.mergeBasis().versions).toMatchObject({ [npcId]: 3, [other]: 1, player: 0 });
      expect(f.read((db) => db.all('SELECT source FROM state_delta_merge_sources ORDER BY seq').map(({ source }) => source)))
        .toEqual(['npc_life', 'npc_life', 'npc_life']);
      f.restart();
      expect(f.writer.snapshot().snap.npcMeta?.[npcId]?.state?.mood).toBe('圆融');
      expect(f.writer.mergeBasis().versions).toMatchObject({ [npcId]: 3, [other]: 1 });
    } finally { f.close(); }
  });

  it('rejects stale replacement overlays and gives a foreground-written flag priority over an older proposal', () => {
    const f = fixture();
    try {
      const w = f.writer;
      const basis = w.mergeBasis();
      const submit = (value: string) => w.merger.enqueue({ source: 'steward', scope: house, ops: [patch(ferry, value)], basis });
      submit('第一份'); submit('不能覆盖旧版本');
      expect(w.merger.drainOnce()).toMatchObject({ status: 'applied' });
      expect(w.merger.drainOnce()).toMatchObject({ status: 'rejected', reason: 'stale_base' });
      const key = 'scope.' + ferry + '.lamp';
      const run = w.reserveNew(w.head(), '我请天道认定。', () => 1);
      w.freeze(run, { intent: 'karma', gate: null, dice: null, model: null,
        ruling: { verdict: 'allow', reason: '可核实', guidance: '按裁定记账', deltas: [{ op: 'flag.set', key, value: '裁定' }] } });
      w.merger.enqueue({ source: 'steward', scope: house, basis, ops: [{ op: 'flag.set', key, value: '后台' }] });
      expect(w.merger.drainOnce()).toMatchObject({ status: 'rejected', reason: 'foreground_flag' });
      expect(w.snapshot().snap.flags?.[key]).toBe('裁定');
    } finally { f.close(); }
  });

  it('rejects a queued batch whose originating branch is no longer on the active path', () => {
    const f = fixture();
    try {
      const w = f.writer, root = w.head();
      w.reserveNew(root, '甲分支', () => 1);
      const basis = w.mergeBasis();
      w.merger.enqueue({ source: 'npc_life', scope: actor, ops: [mood], basis });
      w.switchBranch(root);
      w.reserveNew(root, '乙分支', () => 1);
      expect(w.merger.drainOnce()).toMatchObject({ status: 'rejected', reason: 'base_superseded' });
      expect(w.actorEvidence(npcId).actor.state.mood).toBe('澄明');
    } finally { f.close(); }
  });

  it('distinguishes stackable grants from unique rewards and deduplicates append-only bonds and spawns at the writer', () => {
    const f = fixture();
    try {
      const w = f.writer;
      const grant = (id: string): DeltaOp => ({ op: 'item.add', target: 'player', item: { id, count: 1 }, provenance: '依裁定领取' });
      const note: DeltaOp = { op: 'bond.add', bond: { a: 'player', b: npcId, kind: 'rescue', summary: '一起过河。' } };
      const spawn: DeltaOp = { op: 'entity.spawn', draft: { category: 'npc_archetype', title: '舟客', region: 'dongcang',
        summary_compact: '从雨中来。', content_core: '撑伞等人。', keys: ['白伞', '渡客'] } };
      expect([grant('pill.tea'), grant('treasure.lamp'), note, spawn].map((op) =>
        mergeKind(op, op.op === 'item.add' && f.catalog.itemGrade(op.item.id)?.stackable === true)))
        .toEqual(['commutative', 'replace', 'append', 'append']);
      const commit = (deltas: DeltaOp[]) => {
        const run = w.reserveNew(w.head(), '有凭证可以领取。', () => 1);
        w.freeze(run, { intent: 'item_claim', gate: null, dice: null, model: null,
          ruling: { verdict: 'allow', reason: '有凭证。', guidance: '依次领取。', deltas } });
        // A completed reply makes the next identical player input a new turn, not an in-place retry.
        w.finish(run, { raw: '凭证已核过。', canon: '凭证已核过。', segments: [], status: 'done', totalMs: 0,
          notes: { softHits: [], hardHits: [] } });
      };
      commit([grant('pill.tea'), grant('treasure.lamp'), note, spawn]);
      commit([grant('pill.tea'), { ...note, bond: { ...note.bond, a: npcId, b: 'player' } },
        { ...spawn, draft: { ...spawn.draft, keys: ['渡客', '白伞'] } }]);
      expect(() => commit([grant('treasure.lamp')])).toThrow('unique_item_exists');
      expect(w.state().player.items).toMatchObject([{ id: 'pill.tea', count: 2 }, { id: 'treasure.lamp', count: 1 }]);
      expect(f.read((db) => db.get('SELECT count(*) AS n FROM immutable_bonds')?.n)).toBe(1);
      expect(f.read((db) => db.get('SELECT count(*) AS n FROM dynamic_lore')?.n)).toBe(1);
    } finally { f.close(); }
  });
});

it('upgrades an already-existing C4 V4 save additively, leaving the raw sealed rows and version marker unchanged', () => {
  const db = openWritableDb(':memory:');
  try {
    migrateSave(db, { mode: 'formal', tz: 'UTC', createdAt: stamp });
    upgradeSaveV2(db, stamp);
    upgradeSaveV3(db, stamp);
    db.exec(readFileSync(new URL('../apps/server/src/infra/db/migrations/save-v4.sql', import.meta.url), 'utf8'));
    db.run('INSERT INTO schema_migrations VALUES (4, ?)', stamp);
    db.run("UPDATE save_meta SET value = '4' WHERE key = 'schema_version'");
    db.exec('PRAGMA user_version = 4');
    db.run(`INSERT INTO agent_tasks(id,role,scope,kind,scope_key,idempotency_key,input_hash,priority,status,created_at,updated_at)
      VALUES ('cached','probe.memory','scene:test','front','scene:test','cached','fixture',0,'done',?,?)`, stamp, stamp);
    const prior = db.get("SELECT id, status, output_json FROM agent_tasks WHERE id = 'cached'");
    expect(upgradeSaveV4(db, stamp).schemaVersion).toBe(4);
    expect(upgradeSaveV4(db, stamp).schemaVersion).toBe(4);
    expect(db.get("SELECT id, status, output_json FROM agent_tasks WHERE id = 'cached'")).toEqual(prior);
    expect(db.all('PRAGMA foreign_key_check')).toEqual([]);
    expect(db.get("SELECT name FROM sqlite_schema WHERE name = 'state_delta_merge_sources'")).toBeTruthy();
  } finally { db.close(); }
});
