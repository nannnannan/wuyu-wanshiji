import { gzipSync } from 'node:zlib';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import {
  ART_GRADES, CATEGORY_BODY_SCHEMAS, CRAFT_RANKS, DeltaOpSchema, EntityStateSchema, ItemRefSchema,
  REALM_LADDER, REALM_MAJORS, REALM_PHASES, REALM_VISIBILITY_ORDINALS, ReadSnapshotSchema, RealmStageSchema, SeedBundleSchema, TREASURE_GRADES,
  TreasureGradeSchema, VEIN_GRADES, YAO_STAGES, nextRealmStep, normalizeLegacyRealm, normalizeLegacyRealmWithPhase,
  normalizeLegacyTreasureGrade, normalizeLegacyVisibility, realmLabel, realmRank, realmVisibility,
} from '../packages/shared/src/index.ts';
import type { RealmPhase, RealmStage, TreasureGrade } from '../packages/shared/src/index.ts';
import { assembleContext } from '../apps/server/src/context/index.ts';
import { realmName, visibilityCap } from '../apps/server/src/context/activate/gates.ts';
import { getProfile } from '../apps/server/src/context/profiles/index.ts';
import { cooldownUntil, normalizeAttemptKey, readAttempts, readVerdict } from '../apps/server/src/domain/ledger/index.ts';
import { entity, readMaterializedState, replayState } from '../apps/server/src/domain/state/read/index.ts';
import { appendDeltas, materialize, readPace } from '../apps/server/src/domain/state/write/index.ts';
import type { CatalogLookup, Pace } from '../apps/server/src/domain/state/write/index.ts';
import { localIntent } from '../apps/server/src/engine/intent-rules/index.ts';
import type { Db } from '../apps/server/src/infra/db/index.ts';
import { defaultCleaner, makeReq, makeSnap, openFixture, readContent } from './context-fixture.ts';
import { diceSave, npcId, s5, say, successful } from './s5-fixture.ts';
import { stamp } from './helpers.ts';

type PaceFile = { schemaVersion: number; maxShichenPerTurn: number;
  stages: { stage: RealmStage; phase: RealmPhase; maxItemGrade: TreasureGrade; gate: string }[] };
const paceInput = readContent('pace-table.json') as PaceFile;
const oldStages = ['lianqi_1', 'lianqi_2', 'lianqi_3', 'lianqi_4', 'lianqi_5', 'lianqi_6', 'lianqi_7', 'lianqi_8', 'lianqi_9',
  'zhuji', 'jindan', 'yuanying', 'renxian', 'dixian', 'tianxian'] as const;
const oldPhases = ['early', 'early', 'early', 'middle', 'middle', 'middle', 'late', 'late', 'peak',
  'early', 'early', 'early', 'early', 'early', 'early'] as const;
const oldGrades = ['faqi', 'lingqi', 'fabao', 'natal', 'xianqi'] as const;
const mappedGrades = ['fanqi', 'lingqi', 'fabao', 'fabao', 'xianqi'] as const;

it('exposes all C1 realms, phases, and five ladders in canonical order', () => {
  expect(REALM_MAJORS).toEqual(['lianqi', 'zhuji', 'jindan', 'yuanying', 'huashen', 'lianxu', 'heti', 'dacheng', 'dujie',
    'renxian', 'dixian', 'tianxian', 'zhenxian']);
  expect(REALM_PHASES).toEqual(['early', 'middle', 'late', 'peak']);
  expect(REALM_LADDER.map(({ id }) => id)).toEqual(REALM_MAJORS);
  expect(REALM_LADDER.map(({ rank }) => rank)).toEqual(REALM_VISIBILITY_ORDINALS);
  expect(REALM_LADDER.map(({ visibility }) => visibility)).toEqual(REALM_VISIBILITY_ORDINALS);
  expect(CRAFT_RANKS).toEqual(['chukui', 'qiaoshou', 'dajia', 'zongshi', 'shengshou', 'xianshi']);
  expect(ART_GRADES).toEqual(['fanfa', 'lingfa', 'xuanfa', 'daofa', 'xianfa', 'taigu']);
  expect(TREASURE_GRADES).toEqual(['fanqi', 'lingqi', 'fabao', 'tongtian', 'xianqi', 'zhenjie']);
  expect(VEIN_GRADES).toEqual(['fanmai', 'lingmai', 'baomai', 'shengmai', 'zumai']);
  expect(YAO_STAGES).toEqual(['kailing', 'tongmai', 'yaodan', 'huaxing', 'yaowang', 'yaozun', 'yaosheng', 'yaoxian']);
});

it('takes lifespan, nine questions, and the lethal mortal thresholds from WY-V12-LEX-008', () => {
  expect(REALM_LADDER.map(({ lifespan }) => lifespan)).toEqual([
    [100, 120], [200, 240], [500, 600], [1000, 1200], 2000, 3500, 5000, 8000, 10000,
    '与天地同寿', '与天地同寿', '与天地同寿', '跳出光阴永恒',
  ]);
  expect(REALM_LADDER.slice(0, 9).map(({ wenxin }) => wenxin)).toEqual([
    '一问初心', '二问立骨', '三问故人', '四问真我', '五问山河', '六问不麻', '七问道极', '八问传薪', '九问永恒',
  ]);
  expect(REALM_LADDER.filter(({ lethal }) => lethal).map(({ id }) => id)).toEqual(['heti', 'dacheng', 'dujie']);
});

it('maps every legacy realm and treasure and keeps their order monotone', () => {
  const rankOfLegacy = (i: number) => {
    const step = normalizeLegacyRealmWithPhase(oldStages[i])!;
    return realmRank(step.major) * 4 + REALM_PHASES.indexOf(step.phase!);
  };
  for (const [i, old] of oldStages.entries()) {
    const major = i < 9 ? 'lianqi' : old;
    expect(normalizeLegacyRealm(old)).toBe(major);
    expect(RealmStageSchema.parse(old)).toBe(major);
    expect(normalizeLegacyRealmWithPhase(old)).toEqual({ major, phase: oldPhases[i] });
  }
  for (const [i, old] of oldGrades.entries()) {
    expect(normalizeLegacyTreasureGrade(old)).toBe(mappedGrades[i]);
    expect(TreasureGradeSchema.parse(old)).toBe(mappedGrades[i]);
  }
  fc.assert(fc.property(fc.nat(oldStages.length - 1), fc.nat(oldStages.length - 1), fc.nat(4), fc.nat(4),
    (a, b, g1, g2) => {
      expect(rankOfLegacy(Math.min(a, b))).toBeLessThanOrEqual(rankOfLegacy(Math.max(a, b)));
      const gradeRank = (i: number) => TREASURE_GRADES.indexOf(TreasureGradeSchema.parse(oldGrades[i]));
      expect(gradeRank(Math.min(g1, g2))).toBeLessThanOrEqual(gradeRank(Math.max(g1, g2)));
    }), { seed: 4426, numRuns: 500 });
  expect(RealmStageSchema.safeParse('lianqi_10').success).toBe(false);
});

it('infers phase before normalizing entities, old deltas, and legacy lore bodies', () => {
  const base = { obsession: '归舟', mood: '澄明', lifespanYears: 80, locationId: null, items: [{ id: 'blade', grade: 'natal' }] };
  const op = { op: 'realm.set', target: 'player' };
  for (const [i, old] of oldStages.entries()) {
    const major = i < 9 ? 'lianqi' : old;
    expect(EntityStateSchema.parse({ ...base, realm: old })).toMatchObject({
      realm: major, realmPhase: oldPhases[i], items: [{ id: 'blade', count: 1, grade: 'fabao', natal: true }],
    });
    expect(DeltaOpSchema.parse({ ...op, to: old })).toEqual({ ...op, to: major, phase: oldPhases[i] });
  }
  expect(EntityStateSchema.parse({ ...base, realm: 'jindan' }).realmPhase).toBe('early');
  expect(EntityStateSchema.parse({ ...base, realm: 'jindan', realmPhase: 'late' }).realmPhase).toBe('late');
  expect(EntityStateSchema.parse({ ...base, realm: 'zhenxian', realmPhase: 'peak' })).not.toHaveProperty('realmPhase');
  expect(DeltaOpSchema.parse({ ...op, to: 'zhenxian', phase: 'late' })).toEqual({ ...op, to: 'zhenxian' });
  expect(DeltaOpSchema.safeParse({ ...op, to: 'jindan', phase: 'invalid' }).success).toBe(false);
  expect(ItemRefSchema.parse({ id: 'blade', grade: 'faqi' })).toEqual({ id: 'blade', count: 1, grade: 'fanqi' });
  expect(CATEGORY_BODY_SCHEMAS.realm_tribulation.parse({
    stage: 'lianqi_3', signs: ['观息'], lifespanYears: 100, trial: '问心',
  })).toMatchObject({ stage: 'lianqi', phase: 'early' });
  expect(CATEGORY_BODY_SCHEMAS.art_technique.parse({
    path: 'neutral', entryRealm: 'lianqi_8', practice: '凝息', effects: ['宁静'], risks: ['勿贪多'],
  })).toMatchObject({ entryRealm: 'lianqi', entryPhase: 'late' });
  expect(CATEGORY_BODY_SCHEMAS.treasure_artifact.parse({
    grade: 'natal', materials: ['竹'], care: '擦净', effect: '示例',
  })).toMatchObject({ grade: 'fabao', natal: true });
});

it('offers all six art grades to manuals, medicines, arrays and talisman lore without requiring a grade in old rows', () => {
  const seeds = SeedBundleSchema.parse(readContent('seeds/seed-entries.json')).entries;
  for (const category of ['art_technique', 'pill_medicine', 'formation_array', 'talisman_puppet_gu'] as const) {
    const body = seeds.find((entry) => entry.category === category)!.body_json;
    const schema = CATEGORY_BODY_SCHEMAS[category];
    expect(schema.safeParse(body).success).toBe(true);
    for (const grade of ART_GRADES) expect(schema.parse({ ...body, grade }).grade).toBe(grade);
    expect(schema.safeParse({ ...body, grade: 'zhenjie' }).success).toBe(false);
  }
  const wire = JSON.stringify(DeltaOpSchema.toJSONSchema({ target: 'draft-07', io: 'input' }));
  expect(wire).toContain(JSON.stringify(REALM_MAJORS));
  expect(wire).toContain(JSON.stringify(REALM_PHASES));
  expect(wire).toContain(JSON.stringify(TREASURE_GRADES));
  expect(wire).not.toContain('lianqi_');
});

it('converts legacy visibility only on the old scale and publishes the updated seed bundle within SQLite CHECK', () => {
  expect(REALM_VISIBILITY_ORDINALS.map(normalizeLegacyVisibility)).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 9, 10, 11]);
  expect(REALM_MAJORS.map(realmVisibility)).toEqual(REALM_VISIBILITY_ORDINALS);
  const raw = readContent('seeds/seed-entries.json');
  const seeds = SeedBundleSchema.parse(raw);
  const byId = (id: string) => seeds.entries.find((entry) => entry.id === id);
  expect(byId('realm.zhongtian.ascension')).toMatchObject({ realm_visibility: 2, body_json: { stage: 'renxian', lifespanYears: null } });
  expect(byId('secret.dongcang.reed_mirror')).toMatchObject({ realm_visibility: 0, body_json: { entryRealm: 'lianqi', entryPhase: 'middle' } });
  expect(byId('art.beihai.warmwick')).toMatchObject({ body_json: { entryRealm: 'lianqi', entryPhase: 'late' } });
  expect(byId('treasure.dongcang.qingshuang')).toMatchObject({ body_json: { grade: 'fabao', natal: true } });
  expect(JSON.stringify(raw)).not.toMatch(/"(?:lianqi_[1-9]|faqi)"|"grade":"natal"/u);
  const f = openFixture(seeds);
  try {
    expect(f.db.get('SELECT count(*) AS n FROM lore_entries WHERE realm_visibility NOT BETWEEN 0 AND 12')).toEqual({ n: 0 });
  } finally { f.close(); }
});

it('walks every small step and treats True Immortal as one terminal step', () => {
  const steps = [
    ...REALM_MAJORS.slice(0, -1).flatMap((major) => REALM_PHASES.map((phase) => ({ major, phase }))),
    { major: 'zhenxian', phase: undefined } as const,
  ];
  for (const [i, step] of steps.entries()) expect(nextRealmStep(step.major, step.phase)).toEqual(steps[i + 1]);
  expect(nextRealmStep('dujie', 'peak')).toEqual({ major: 'renxian', phase: 'early' });
  expect(nextRealmStep('tianxian', 'peak')).toEqual({ major: 'zhenxian' });
  expect(nextRealmStep('zhenxian', 'peak')).toBeUndefined();
  expect(realmLabel('jindan', 'late')).toBe('金丹后期');
  expect(realmName('zhenxian', 'peak')).toBe('真仙·超脱');
  for (const claim of ['我已踏入化神', '我已踏入炼虚', '我已踏入合体', '我已踏入大乘', '我已踏入渡劫', '我已踏入真仙']) {
    expect(localIntent(claim).intent).toBe('realm_claim');
  }
});

it('uses only the major realm for activation, keeps the one-rank lookahead, and caps it at 12', () => {
  const snap = makeSnap(1);
  const req = makeReq(snap, '查阅旧卷');
  for (const phase of REALM_PHASES) {
    snap.state.player.realm = 'jindan';
    snap.state.player.realmPhase = phase;
    expect(visibilityCap(req, snap, getProfile('narrator'))).toBe(3);
  }
  snap.state.player.realm = 'zhenxian';
  expect(visibilityCap(req, snap, getProfile('narrator'))).toBe(12);
  snap.state.player.realm = 'lianqi';
  expect(visibilityCap({ ...req, profile: 'tiandao_judge' }, snap, getProfile('tiandao_judge'))).toBe(12);
});

it('assembles the same prompt bytes from a legacy opening realm and its normalized form', async () => {
  const f = openFixture();
  try {
    const current = makeSnap(f.index.revision);
    const legacy = ReadSnapshotSchema.parse({ ...current, state: { ...current.state,
      player: { ...current.state.player, realm: 'lianqi_1', realmPhase: undefined },
    } });
    const deps = { lore: f.view, cleaner: defaultCleaner(), z1Core: '' };
    for (const subProfile of ['chief', 'historian']) {
      const req = makeReq(current, '继续推演', { profile: 'season_director', subProfile });
      const [oldRead, currentRead] = await Promise.all([assembleContext(req, legacy, deps), assembleContext(req, current, deps)]);
      expect(oldRead.messages).toEqual(currentRead.messages);
      expect(oldRead.contextHash).toBe(currentRead.contextHash);
      expect(JSON.stringify(oldRead.messages)).toContain('炼气初期');
    }
  } finally { f.close(); }
});

it('validates every v2 pace cell and rejects gaps, duplicates, legacy IDs and level-unlocked 镇界', () => {
  expect(paceInput.schemaVersion).toBe(2);
  const pace = readPace(paceInput);
  expect(pace.maxShichenPerTurn).toBe(36);
  expect(pace.maxGrade.size).toBe(52);
  const caps = ['lingqi', 'lingqi', 'fabao', 'fabao', 'tongtian', 'tongtian', 'tongtian', 'tongtian', 'tongtian',
    'xianqi', 'xianqi', 'xianqi', 'xianqi'];
  for (const [i, stage] of REALM_MAJORS.entries()) {
    for (const phase of REALM_PHASES) expect(pace.maxGrade.get(stage + '/' + phase)).toBe(caps[i]);
  }
  const [first, ...rest] = paceInput.stages;
  expect(() => readPace({ ...paceInput, stages: rest })).toThrow(/Incomplete/u);
  expect(() => readPace({ ...paceInput, stages: [rest[0], ...rest] })).toThrow(/duplicate/u);
  expect(() => readPace({ ...paceInput, stages: [{ ...first, stage: 'lianqi_1' }, ...rest] })).toThrow();
  expect(() => readPace({ ...paceInput, stages: paceInput.stages.map((rule) =>
    rule.stage === 'zhenxian' ? { ...rule, maxItemGrade: 'zhenjie' } : rule) })).toThrow(/ceiling/u);
});

it('reads the original 15-row v1 pace table, preserving restrictive legacy ceilings and filling new realms', () => {
  const legacy = { schemaVersion: 1, maxShichenPerTurn: 20, stages: oldStages.map((stage, i) => ({
    stage, maxItemGrade: i < 6 ? 'faqi' : i < 10 ? 'lingqi' : i === 10 ? 'fabao' : i === 11 ? 'natal' : 'xianqi',
    gate: '按旧口径裁定',
  })) };
  const pace = readPace(legacy);
  expect(pace.maxShichenPerTurn).toBe(20);
  expect(REALM_PHASES.map((phase) => pace.maxGrade.get('lianqi/' + phase))).toEqual(['fanqi', 'fanqi', 'lingqi', 'lingqi']);
  expect(pace.maxGrade.get('yuanying/late')).toBe('fabao');
  expect(pace.maxGrade.get('heti/peak')).toBe('tongtian');
  expect(pace.maxGrade.get('zhenxian/early')).toBe('xianqi');
  expect(() => readPace({ ...legacy, stages: legacy.stages.slice(1) })).toThrow(/Incomplete/u);
});

function withSave<T>(run: (db: Db, root: string) => T): T {
  const f = s5();
  try {
    const saveId = f.save();
    const root = f.engine.getSave(saveId).activeHead!;
    return f.raw(saveId, (db) => run(db, root));
  } finally { f.cleanup(); }
}

function addNode(db: Db, id: string, parent: string, season = 0) {
  db.run(`INSERT INTO nodes (id, parent_id, role, speaker, season_index, content_raw, content_canon, created_at)
    VALUES (?, ?, 'user', 'player', ?, '测试记录', '测试记录', ?)`, id, parent, season, stamp);
}

it('replays and materializes a sealed S5 lianqi_3 delta and natal item without changing the historical bytes', () => withSave((db, root) => {
  const initial = replayState(db, root).state;
  const player = entity(initial, 'player')!;
  const oldPlayer = { ...player.state, realm: 'lianqi_2', realmPhase: undefined, items: [{ id: 'blade', grade: 'natal' }] };
  const oldBase = gzipSync(JSON.stringify({ ...initial, clock: { ...initial.clock, season: 1, solarTerm: 6, seasonIndex: 1 },
    entities: initial.entities.map((row) => row.id === player.id ? { ...row, state: oldPlayer } : row) }));
  db.run(`INSERT INTO clock_ledger (kind, from_season_index, to_season_index, real_local_day, real_ts_ms)
    VALUES ('season_advance', 0, 1, '2026-11-27', ?)`, Date.parse(stamp));
  addNode(db, 'c1.base', root, 1);
  db.run('INSERT INTO season_baselines VALUES (1, ?, ?, ?)', oldBase, 'c1.base', stamp);
  addNode(db, 'c1.old', 'c1.base', 1);
  const op = { op: 'realm.set', target: 'player', to: 'lianqi_3' };
  const payload = JSON.stringify(op);
  const ruling = JSON.stringify(successful([op]));
  const verdict = db.run(`INSERT INTO verdicts (user_node, intent, verdict, ruling_json, created_at)
    VALUES ('c1.old', 'realm_claim', 'allow', ?, ?)`, ruling, stamp);
  db.run(`INSERT INTO state_deltas (node_id, season_index, source, op, payload_json, verdict_id, created_at)
    VALUES ('c1.old', 1, 'judge', 'realm.set', ?, ?, ?)`, payload, Number(verdict.lastInsertRowid), stamp);
  db.run("UPDATE nodes SET sealed = 1 WHERE id = 'c1.old'");
  db.run("UPDATE entities SET state_json = ? WHERE id = 'player'", JSON.stringify({ ...oldPlayer, realm: 'lianqi_8' }));
  expect(readMaterializedState(db, () => undefined).player).toMatchObject({ realm: 'lianqi', realmPhase: 'late' });
  const replay = replayState(db, 'c1.old');
  expect(replay.deltas[0]?.op).toMatchObject({ to: 'lianqi', phase: 'early' });
  expect(readVerdict(db, 'c1.old')?.ruling.deltas).toEqual([{ ...op, to: 'lianqi', phase: 'early' }]);
  db.transaction(() => materialize(db, replay.state));
  const stored = JSON.parse(String(db.get("SELECT state_json FROM entities WHERE id = 'player'")?.state_json));
  expect(stored).toMatchObject({ realm: 'lianqi', realmPhase: 'early', items: [{ id: 'blade', grade: 'fabao', natal: true }] });
  expect(db.get("SELECT payload_json FROM state_deltas WHERE node_id = 'c1.old'")?.payload_json).toBe(payload);
  expect(db.get("SELECT ruling_json FROM verdicts WHERE user_node = 'c1.old'")?.ruling_json).toBe(ruling);
  expect(Buffer.from(db.get('SELECT snapshot_gz FROM season_baselines WHERE season_index = 1')!.snapshot_gz as Uint8Array)).toEqual(oldBase);
  expect(() => db.run("UPDATE state_deltas SET payload_json = '{}' WHERE node_id = 'c1.old'")).toThrow('sealed delta');
}));

it('writes legal phases only, rejects skips and legendary-level unlocks, and writes canonical legacy inputs', () => withSave((db, root) => {
  const { state } = replayState(db, root);
  const npc = entity(state, npcId)!.state;
  const catalog: CatalogLookup = {
    locationRegion: () => undefined, npc: () => undefined, loreExists: () => false, conflictsWithCanon: () => false,
    itemGrade: (id) => id === 'relic' ? { grade: 'zhenjie' } : id === 'natal' ? { grade: 'fabao', natal: true } : { grade: 'xianqi' },
  };
  db.run(`INSERT INTO sim_jobs (id, kind, from_season_index, real_local_day, idempotency_key, status, created_at, updated_at)
    VALUES ('c1.job', 'season_advance', 0, '2026-11-27', 'c1.job', 'awaiting_commit', ?, ?)`, stamp, stamp);
  let id = 0;
  const write = (op: unknown, pace: Pace = readPace(paceInput)) => {
    const nodeId = 'c1.write.' + ++id;
    addNode(db, nodeId, root);
    return db.transaction(() => appendDeltas({ db, state, pathDeltas: [], nodeId, userNodeId: nodeId, at: stamp,
      pace, catalog, provenance: { kind: 'season_sim', jobId: 'c1.job' } }, [op]));
  };
  const change = { op: 'realm.set', target: npcId };
  expect(() => write({ ...change, to: 'lianqi', phase: 'late' })).toThrow('realm_not_adjacent');
  expect(() => write({ ...change, to: 'lianqi_3' })).toThrow('realm_not_adjacent');
  expect(() => write({ ...change, to: 'zhuji' })).toThrow('realm_not_adjacent');
  const [middle] = write({ ...change, to: 'lianqi_4' });
  const stored = JSON.parse(String(db.get('SELECT payload_json FROM state_deltas WHERE seq = ?', middle!.seq)?.payload_json));
  expect(stored).toEqual({ ...change, to: 'lianqi', phase: 'middle' });
  Object.assign(npc, { realm: 'dujie', realmPhase: 'peak' });
  expect(() => write({ ...change, to: 'renxian', phase: 'middle' })).toThrow('realm_not_adjacent');
  write({ ...change, to: 'renxian' });
  expect(npc).toMatchObject({ realm: 'renxian', realmPhase: 'early' });
  Object.assign(npc, { realm: 'tianxian', realmPhase: 'peak' });
  write({ ...change, to: 'zhenxian' });
  expect(npc.realm).toBe('zhenxian');
  expect(npc).not.toHaveProperty('realmPhase');
  expect(() => write({ ...change, to: 'zhenxian' })).toThrow('realm_not_adjacent');
  const reward = { op: 'item.add', target: npcId, provenance: '测试物品上限' };
  const pace = readPace(paceInput);
  expect(() => write({ ...reward, item: { id: 'relic' } })).toThrow('pace_item_grade');
  expect(() => write({ ...reward, item: { id: 'relic' } },
    { ...pace, maxGrade: new Map(pace.maxGrade).set('zhenxian/early', 'zhenjie') })).toThrow('pace_item_grade');
  write({ ...reward, item: { id: 'permitted' } });
  write({ ...reward, item: { id: 'natal', grade: 'natal' } });
  expect(npc.items).toEqual([{ id: 'permitted', count: 1, grade: 'xianqi' }, { id: 'natal', count: 1, grade: 'fabao', natal: true }]);
}));

function oldAttempt(db: Db, kind: 'breakthrough' | 'wenxin' | 'duel', key: string, until: number) {
  db.run(`INSERT INTO attempt_ledger (kind, subject, key, season_index, outcome, cooldown_until_season, created_at)
    VALUES (?, 'player', ?, 0, 'fail', ?, ?)`, kind, key, until, stamp);
}

it('resolves old and new cooldown aliases without editing or crossing other attempt kinds', () => withSave((db) => {
  const legacy = 'lianqi_3->lianqi_4';
  const key = 'lianqi/early->lianqi/middle';
  expect(normalizeAttemptKey(legacy)).toBe(key);
  expect(normalizeAttemptKey('lianqi_1->lianqi_2')).toBe(key);
  expect(normalizeAttemptKey('lianqi_9->zhuji')).toBe('lianqi/peak->zhuji/early');
  expect(normalizeAttemptKey('yuanying->renxian')).toBe('yuanying/early->yuanying/middle');
  expect(normalizeAttemptKey(key)).toBe(key);
  oldAttempt(db, 'breakthrough', legacy, 3);
  oldAttempt(db, 'breakthrough', key, 2);
  oldAttempt(db, 'wenxin', 'lianqi_5', 4);
  oldAttempt(db, 'duel', 'lianqi_5', 5);
  const gate = { kind: 'breakthrough', subject: 'player', key } as const;
  expect(cooldownUntil(db, gate, 2)).toBe(3);
  expect(cooldownUntil(db, { ...gate, key: legacy }, 3)).toBeNull();
  expect(cooldownUntil(db, { ...gate, key: 'lianqi/middle->lianqi/late' }, 0)).toBeNull();
  expect(cooldownUntil(db, { ...gate, subject: npcId }, 0)).toBeNull();
  expect(cooldownUntil(db, { kind: 'wenxin', subject: 'player', key: 'lianqi' }, 0)).toBe(4);
  expect(readAttempts(db).map((row) => row.key)).toEqual(['lianqi_5', 'lianqi', key, key]);
  expect(db.get('SELECT key FROM attempt_ledger WHERE id = 1')?.key).toBe(legacy);
  expect(() => db.run('UPDATE attempt_ledger SET key = ? WHERE id = 1', key)).toThrow('append only');
}));

it('blocks a new S5 breakthrough before rolling or judging when the old key is still cooling', async () => {
  const f = s5({ judgement: successful([{ op: 'realm.set', target: 'player', to: 'lianqi_4' }]) });
  try {
    const save = f.save();
    f.raw(save, (db) => oldAttempt(db, 'breakthrough', 'lianqi_3->lianqi_4', 1));
    const turn = await say(f.engine, save, '我要突破到炼气中期。');
    expect(f.engine.getVerdict(turn.userNodeId)).toMatchObject({ dice: null, ruling: { verdict: 'reject' } });
    expect(f.sent.some((call) => call.profile === 'tiandao_judge')).toBe(false);
    expect(f.engine.getState(save).player).toMatchObject({ realm: 'lianqi', realmPhase: 'early' });
    expect(f.raw(save, (db) => db.all('SELECT key FROM attempt_ledger'))).toEqual([{ key: 'lianqi_3->lianqi_4' }]);
  } finally { f.cleanup(); }
});

it('routes the new phase gate through the offline judge and persists only canonical values', async () => {
  const gate = { kind: 'breakthrough', subject: 'player', key: 'lianqi/early->lianqi/middle' } as const;
  const f = s5({ saveName: diceSave(gate, true), judgement: successful([{ op: 'realm.set', target: 'player', to: 'lianqi_4' }]) });
  try {
    const save = f.save();
    const turn = await say(f.engine, save, '我已稳住吐纳，想突破到炼气中期。');
    const judge = f.sent.find((call) => call.profile === 'tiandao_judge');
    expect(JSON.stringify(judge?.messages)).toContain('to=lianqi、phase=middle');
    expect(JSON.stringify(judge?.messages)).toContain('初期功课已有实证');
    expect(f.engine.getState(save).player).toMatchObject({ realm: 'lianqi', realmPhase: 'middle' });
    f.raw(save, (db) => {
      const op = { op: 'realm.set', target: 'player', to: 'lianqi', phase: 'middle' };
      expect(JSON.parse(String(db.get('SELECT ruling_json FROM verdicts WHERE user_node = ?', turn.userNodeId)?.ruling_json)).deltas)
        .toEqual([op]);
      expect(JSON.parse(String(db.get("SELECT payload_json FROM state_deltas WHERE op = 'realm.set'")?.payload_json))).toEqual(op);
      expect(db.get('SELECT key FROM attempt_ledger')?.key).toBe(gate.key);
    });
  } finally { f.cleanup(); }
});
