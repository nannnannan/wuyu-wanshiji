import { join } from 'node:path';
import { expect, it } from 'vitest';
import { activate } from '../apps/server/src/context/activate/index.ts';
import { createVectorRecall, LoreIndex, readSaveLore, readSavePath, VectorMatrix } from '../apps/server/src/domain/lore/read/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { migrateSave, openWritableDb } from '../apps/server/src/infra/db/index.ts';
import { openReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import { goldenBundle, makeReq, makeSnap, openFixture, rumor } from './context-fixture.ts';
import { stamp, tempDirectory } from './helpers.ts';

it('scans overlapping, suffix, folded and supplementary-plane keys without crossing speakers', async () => {
  const fixture = openFixture({ entries: [
    rumor('long', '松风渡'), rumor('short', '风渡'), rumor('different', '渡头'),
    rumor('other', '𠮷𤋮'), rumor('folded', 'ÉLAN'), rumor('regex', '轻雷', { keys: [{ kind: 'regex', key: '风[轻厚]云' }] }),
  ], lore_relations: [], canon_facts: [] });
  try {
    expect(fixture.view.scan('松风渡头𠮷𤋮 E\u0301LAN 风轻云').map(({ id }) => id))
      .toEqual(['long', 'short', 'different', 'other', 'folded', 'regex']);
    const snap = makeSnap(fixture.index.revision, { messages: [{ kind: 'turn', role: 'assistant', text: '松风' }] });
    expect((await activate(makeReq(snap, '渡头'), snap, fixture.view)).ranked.map(({ id }) => id)).not.toContain('long');
  } finally { fixture.close(); }
});

it('requires editorial approval if supplied and rejects unsafe or excess regex keys at load', () => {
  const one = { ...goldenBundle, entries: [rumor('one', '雨桥', { keys: [{ kind: 'regex', key: '风.{0,2}雨' }] })],
    lore_relations: [], canon_facts: [] };
  expect(() => openFixture(one, { approvedRegexKeys: new Set() })).toThrow('editorial whitelist');
  const approved = openFixture(one, { approvedRegexKeys: new Set(['风.{0,2}雨']) });
  try { expect(approved.view.scan('风和轻雨')).toHaveLength(1); } finally { approved.close(); }
  const unsafe = { ...one, entries: [rumor('unsafe', '险行', { keys: [{ kind: 'regex', key: '(?:风+)+$' }] })] };
  expect(() => openFixture(unsafe)).toThrow(/outside the approved syntax/u);
  const excess = { ...one, entries: Array.from({ length: 51 }, (_value, i) =>
    rumor('key.' + i, '词条' + i, { keys: [{ kind: 'regex', key: '风雨' + i }] })) };
  expect(() => openFixture(excess)).toThrow('at most 50');
});

it('keeps public/secret body caches separate and rejects an index after publication changes its revision', () => {
  const built = openFixture(goldenBundle, { bodyCacheSize: 1 });
  try {
    expect(built.view.get('test.secret')).not.toHaveProperty('content_core');
    expect(built.view.get('test.secret')).not.toHaveProperty('content_secret');
    const snap = makeSnap(built.index.revision);
    expect(built.view.publicBody('test.secret')).toContain('公开记录');
    expect(built.view.unlockedSecret('test.secret', snap, 'narrator')).toBeUndefined();
    expect(built.view.unlockedSecret('test.secret', { ...snap, flags: { unlock_trial: true },
      state: { ...snap.state, relations: [{ a: 'test.secret', b: 'player', stage: 'jiaoxin' }] },
    }, 'narrator')).toBeTruthy();
    expect(built.view.unlockedSecret('test.secret', snap, 'narrator')).toBeUndefined();
    seedWorldMaster(built.file, { entries: [rumor('new.rule', '新规')], canon_facts: [], lore_relations: [] });
    expect(() => built.view.assertRevision()).toThrow('revision changed');
    expect(new LoreIndex(built.db).view().get('new.rule')).toBeDefined();
  } finally { built.close(); }
});

it('reads a selected save branch, only completed path activations, materialized overlays and dynamic rows', async () => {
  const temp = tempDirectory();
  const master = openFixture();
  const file = join(temp.path, 'save_example.db');
  try {
    const db = openWritableDb(file);
    try {
      migrateSave(db, { mode: 'sandbox', createdAt: stamp, tz: 'UTC', worldMasterRevision: master.index.revision });
      const addNode = db.prepare('INSERT INTO nodes (id, parent_id, role, speaker, season_index, content_raw, content_canon, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      addNode.run('u', null, 'user', 'player', 3, '不进上下文的 raw', '问渡', stamp);
      addNode.run('a', 'u', 'narrator', 'test.npc.a', 3, '不进上下文的 raw', '本支回答', stamp);
      addNode.run('sibling', 'u', 'narrator', 'test.npc.b', 3, '不进上下文的 raw', '不在本分支', stamp);
      db.run("INSERT INTO heads(branch, node_id, is_active) VALUES ('a','a',1), ('b','sibling',0)");
      const run = db.prepare('INSERT INTO turn_runs(id,user_node,output_node,gen_type,seed,context_hash,status,created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      run.run('run.a', 'u', 'a', 'normal', 17, 'fixed', 'done', stamp);
      run.run('run.sib', 'u', 'sibling', 'swipe', 17, 'fixed', 'done', stamp);
      run.run('run.aborted', 'u', 'a', 'swipe', 17, 'fixed', 'aborted', stamp);
      db.run("INSERT INTO turn_activations VALUES ('run.a','test.sticky',1),('run.sib','test.cool_turn',1),('run.aborted','test.delay',1)");
      db.run("INSERT INTO world_overlay (lore_id,field,value,since_season_index,source) VALUES ('test.dead','alive','false',3,'season_sim')");
      db.run('INSERT INTO dynamic_lore (id,category,title,region,summary_compact,content_core,keys_json,created_season_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        'dyn.ferry', 'rumor_lore', '本书', 'dongcang', '只有本存档知道这一册。', '本支的内容只存公开层。', '["新版"]', 3);
    } finally { db.close(); }
    const read = openReadonlyDb(file);
    try {
      const path = readSavePath(read, 'a');
      expect(path.path.map(({ id, speaker, contentCanon }) => [id, speaker, contentCanon]))
        .toEqual([['u', 'player', '问渡'], ['a', 'test.npc.a', '本支回答']]);
      expect(path.turnActivations.map(({ loreId }) => loreId)).toEqual(['test.sticky']);
      expect(readSavePath(read, 'sibling').turnActivations.map(({ loreId }) => loreId)).toEqual(['test.cool_turn']);
      expect(() => readSavePath(read, 'nonexistent')).toThrow('missing save head');
      const lore = master.index.view(readSaveLore(read));
      const snap = makeSnap(master.index.revision, { ...path, headNodeId: 'a' });
      const result = await activate(makeReq(snap, '本书 旧掌柜'), snap, lore);
      expect(result.ranked.find(({ id }) => id === 'test.sticky')?.sticky).toBe(true);
      expect(result.ranked.find(({ id }) => id === 'test.dead')?.maxGranularity).toBe(1);
      expect(result.ranked.find(({ id }) => id === 'dyn.ferry')?.source).toBe('dynamic');
    } finally { read.close(); }
  } finally { master.close(); temp.cleanup(); }
});

it('ranks a normalized Float32 matrix after filtering region and visibility, reusing the same outcome', async () => {
  const fixture = openFixture();
  try {
    const data = [
      { id: 'test.vec', values: [80, 0] }, { id: 'test.high', values: [100, 0] },
      { id: 'test.foreign', values: [90, 0] }, { id: 'test.and_any', values: [0, 1] },
      { id: 'test.two', values: [4, 3] },
    ];
    let observed = 0;
    const provider = createVectorRecall(new VectorMatrix(data, 2), async (input) => {
      expect(input).toBe('场景摘要');
      observed++;
      return new Float32Array([2, 0]);
    });
    const snap = makeSnap(fixture.index.revision, { sceneSummary: '场景摘要' });
    const req = makeReq(snap, '');
    const result = await activate(req, snap, fixture.view, { vector: provider });
    expect(result.vector).toBe('ok');
    const projected = result.ranked.filter(({ hits }) => hits.some(({ channel }) => channel === 'vector'));
    expect(projected.map(({ id }) => id)).toEqual(['test.vec', 'test.two']);
    await activate(req, snap, fixture.view, { vector: provider });
    expect(observed).toBe(1);
    let rawCalls = 0;
    const raw = async () => ({ status: 'ok' as const, hits: ++rawCalls === 1 ? [{ id: 'test.vec', raw: 0.9 }] : [] });
    const first = await activate(req, snap, fixture.view, { vector: raw });
    const repeat = await activate(req, snap, fixture.view, { vector: raw });
    expect(rawCalls).toBe(1);
    expect(repeat.ranked).toEqual(first.ranked);
  } finally { fixture.close(); }
});
