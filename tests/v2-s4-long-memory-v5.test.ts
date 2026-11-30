import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { activate } from '../apps/server/src/context/activate/index.ts';
import { formatOverlayBanner, frontScenePrefix, sceneActors } from '../apps/server/src/context/layout/index.ts';
import { planMemory } from '../apps/server/src/context/layout/memory.ts';
import { getProfile } from '../apps/server/src/context/profiles/index.ts';
import { compileCleaning } from '../apps/server/src/context/render/index.ts';
import { clockAtSeason } from '../apps/server/src/domain/clock/index.ts';
import { LoreIndex, readSaveLore } from '../apps/server/src/domain/lore/read/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { readMemory } from '../apps/server/src/domain/memory/index.ts';
import { packState, readPace, replayState } from '../apps/server/src/domain/state/read/index.ts';
import type { ReplayState, StoredEntity } from '../apps/server/src/domain/state/read/index.ts';
import { readTreePath } from '../apps/server/src/domain/tree/index.ts';
import { createEngine } from '../apps/server/src/engine/index.ts';
import { openSaveWriter } from '../apps/server/src/engine/ledger-writer.ts';
import { probeMemory } from '../apps/server/src/engine/pipeline/probe-memory.ts';
import { migrateSave, openWritableDb, upgradeSaveV2, upgradeSaveV3, upgradeSaveV4, upgradeSaveV5 } from '../apps/server/src/infra/db/index.ts';
import { openReadonlyDb, openWorldMasterReadonly, readDatabaseVersion } from '../apps/server/src/infra/db/read/index.ts';
import type { ReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import type { FinalResult, ModelCall, RouteOptions } from '../apps/server/src/infra/router/index.ts';
import { estimateTokens } from '../apps/server/src/infra/tokens.ts';
import { ContextConfigSchema, DeltaOpSchema } from '../packages/shared/src/index.ts';
import type { DeltaOp, ReadSnapshot } from '../packages/shared/src/index.ts';
import { makeBundle, npcId, stamp, tempDirectory } from './helpers.ts';
import { finished, grove, manualClock, say, settle, successful, target, textResult, usage } from './s5-fixture.ts';

const lake = 'loc.dongcang.qianjing_lake';
const art = 'art.testing.ferry_lights';
const character = { name: '归舟', originRegion: 'dongcang' as const, obsession: '替故人留灯', pastLifeRefs: [], talents: [] };
const cleaner = compileCleaning([], { schemaVersion: 1, hard: [], soft: [] });
const pace = readPace(JSON.parse(readFileSync(new URL('../content/pace-table.json', import.meta.url), 'utf8')));
const read = <T>(file: string, f: (db: ReadonlyDb) => T): T => {
  const db = openReadonlyDb(file);
  try { return f(db); } finally { db.close(); }
};
const prompt = (call: ModelCall) => call.messages.map(({ text }) => text).join('\n');
const pctl = (sorted: number[], frac: number) => sorted[Math.ceil(sorted.length * frac) - 1]!;

function seed(file: string) {
  const bundle = makeBundle();
  const [actor, place] = bundle.entries;
  if (actor?.category !== 'npc_core' || place?.category !== 'location_city') throw new Error('Fixture category mismatch');
  bundle.entries = [
    { ...actor, location_id: lake },
    { ...place, id: lake, title: '千镜湖', importance: 'S', keys: [{ key: '千镜湖', kind: 'primary' }], content_core: '静水石桥常年有苔。' },
    { ...place, id: grove, title: '松林', keys: [{ key: '松林', kind: 'primary' }] },
    { id: art, title: '照渡术', region: 'dongcang', category: 'art_technique', summary_compact: '可以照亮野渡石阶的入门术。',
      content_core: '夜渡将灯点在手心。', body_json: { path: 'neutral', entryRealm: 'lianqi', practice: '燃灯', effects: [], risks: [] },
      keys: [{ key: '照渡术', kind: 'primary' }] },
  ];
  bundle.lore_relations = [{ src: npcId, dst: lake, rel: 'located_in' }];
  bundle.canon_facts = [];
  seedWorldMaster(file, bundle);
}

function game() {
  const tmp = tempDirectory();
  const worldFile = join(tmp.path, 'world_master.db');
  seed(worldFile);
  const clock = manualClock();
  const calls: ModelCall[] = [];
  const replies: string[] = [];
  const extraction: unknown[] = [];
  let serial = 0;
  const router = { async call<T>(call: ModelCall<T>, opts?: RouteOptions): Promise<FinalResult<T>> {
    calls.push(call);
    if (call.role === 'narrator') {
      const text = replies.shift() ?? '竹叶飞过石阶，杯里的茶还是温的。';
      opts?.onEvent?.({ type: 'text', delta: text });
      return { text, usage, target, stopReason: 'end' };
    }
    let json: unknown;
    switch (call.role) {
      case 'extractor': json = extraction.shift() ?? {}; break;
      case 'memory_compactor': json = { summaries: [{ level: 1, owner: 'world', text: '场幕压实标本。' }] }; break;
      case 'intent_gate': json = { intent: 'daily', confidence: 0.99, spans: [] }; break;
      case 'tiandao_judge': json = successful(); break;
      case 'probe.memory': json = { callbacks: [], continuity: [] }; break;
      case 'probe.lore': json = { picks: [] }; break;
      case 'probe.undercurrent': json = { hint: null, sourceIds: [], unlockSuggest: [], arcClues: [] }; break;
      case 'steward.scene': json = { sensory: '', crowd: '', weather: '', rumors: [], offstage: [] }; break;
      case 'npc_intent': json = { npcId, stance: '候在石桥头', desire: '等人', beat: '递茶', emotion: '澄明', withhold: [] }; break;
      default: throw new Error('Unexpected offline role: ' + call.role);
    }
    return { ...textResult(JSON.stringify(json)), json: json as T };
  } };
  const open = () => createEngine({ worldFile, dataDirectory: tmp.path, router, clock, timeZone: 'UTC', newId: () => 's4-' + (++serial) });
  let engine = open();
  const { saveId } = engine.createSave({ name: 'V2-S4 验收', mode: 'sandbox', character });
  const saveFile = join(tmp.path, 'saves', `save_${saveId}.db`);
  const callText = (start: number, role: ModelCall['role']) => calls.slice(start).filter((call) => call.role === role).map(prompt).join('\n');
  const tick = async () => { await clock.elapse(1_100); await settle(); };
  return {
    get engine() { return engine; }, saveId, saveFile, calls, replies, extraction, tick, callText,
    read: <T>(f: (db: ReadonlyDb) => T) => read(saveFile, f),
    async say(input: string, answer?: string, draft?: unknown) {
      if (answer) replies.push(answer);
      extraction.push(draft ?? {});
      return say(engine, saveId, input);
    },
    restart() { engine.close(); engine = open(); },
    close() { engine.close(); tmp.cleanup(); },
  };
}

const sceneShift = (answer: string, location: string, enteredNpcIds: string[] = [], departedNpcIds: string[] = []) =>
  ({ scene: { changed: true, movedToLocationId: location, enteredNpcIds, departedNpcIds, confidence: .98, evidenceQuote: answer } });
const proposal = (op: DeltaOp, evidenceQuote: string) => ({ op, confidence: .99, evidenceQuote });

it('injects an open pact on reunion and near its due season, clears it on settlement, and restores it on Swipe and branch changes', async () => {
  const f = game();
  try {
    f.engine.dial(f.saveId, 1);
    const open = '兰舟与你约好秋分带灯赴旧石桥。';
    const due = '过一季前替兰舟还伞';
    await f.say('和兰舟立个约。', open, { stateProposals: [
      proposal({ op: 'pact.open', id: 'pact.autumn', counterparty: '兰舟', kind: 'rendezvous', summary: '秋分带灯赴旧石桥', dueSeason: 4, locationId: '千镜湖' }, open),
      proposal({ op: 'pact.open', id: 'pact.umbrella', counterparty: '兰舟', kind: 'debt', summary: due, dueSeason: 2 }, open),
    ] });
    await f.tick();
    expect(f.read((db) => db.all('SELECT id,counterparty,opened_season,status FROM commitments ORDER BY id'))).toEqual([
      { id: 'pact.autumn', counterparty: npcId, opened_season: 1, status: 'open' },
      { id: 'pact.umbrella', counterparty: npcId, opened_season: 1, status: 'open' },
    ]);
    const departure = '你离开千镜湖，独自走入松林。';
    await f.say('去松林。', departure, sceneShift(departure, '松林', [], ['兰舟']));
    await f.tick();
    expect(f.engine.state(f.saveId).scene).toMatchObject({ locationId: grove, npcIds: [] });
    let mark = f.calls.length;
    const reunion = '你踏回千镜湖的石桥，兰舟转身来迎你。';
    const returned = await f.say('慢慢回去。', reunion, sceneShift(reunion, '千镜湖', ['兰舟']));
    await f.tick();
    expect(f.callText(mark, 'narrator')).toContain('未结约定「' + due);
    expect(f.callText(mark, 'narrator')).not.toContain('未结约定「秋分带灯赴旧石桥');
    mark = f.calls.length;
    const settlement = '你将约好的灯交给兰舟，兰舟确认秋分之约已经履行。';
    const settled = await f.say('把灯递给兰舟。', settlement, { stateProposals: [
      proposal({ op: 'pact.settle', id: 'pact.autumn', status: 'fulfilled' }, settlement),
      proposal({ op: 'overlay.set', loreId: '兰舟', field: 'title_alias', value: '旧桥掌灯人' }, settlement),
    ] });
    await f.tick();
    for (const role of ['narrator', 'probe.memory', 'npc_intent'] as const) {
      expect(f.callText(mark, role)).toContain('未结约定「秋分带灯赴旧石桥');
    }
    expect(f.read((db) => db.get("SELECT status FROM commitments WHERE id = 'pact.autumn'")?.status)).toBe('fulfilled');
    expect(f.read((db) => db.get("SELECT source,value FROM world_overlay WHERE field = 'title_alias'")))
      .toEqual({ source: 'extractor', value: '旧桥掌灯人' });
    f.replies.push('灯还在你的手里，兰舟邀你坐下再说。');
    const alternative = await finished(f.engine, await f.engine.swipe(settled.nodeId));
    f.engine.select(alternative);
    expect(f.read((db) => db.get("SELECT status FROM commitments WHERE id = 'pact.autumn'")?.status)).toBe('open');
    expect(f.read((db) => db.get("SELECT value FROM world_overlay WHERE field = 'title_alias'"))).toBeUndefined();
    f.engine.select(settled.nodeId);
    mark = f.calls.length;
    await f.say('在桥头小坐。');
    await f.tick();
    for (const role of ['narrator', 'probe.memory', 'npc_intent'] as const) {
      expect(f.callText(mark, role)).not.toContain('未结约定「秋分带灯赴旧石桥');
    }
    f.engine.switchBranch(f.saveId, returned.nodeId);
    expect(f.read((db) => db.get("SELECT status FROM commitments WHERE id = 'pact.autumn'")?.status)).toBe('open');
    expect(f.read((db) => db.get("SELECT value FROM world_overlay WHERE field = 'title_alias'"))).toBeUndefined();
    expect(f.read((db) => db.get('SELECT present_npcs_json FROM scene_projection')?.present_npcs_json)).toBe(JSON.stringify([npcId]));
  } finally { f.close(); }
});

it('indexes Extractor V2 retractions and hook events, but folds only the selected branch and leaves old facts untouched', async () => {
  const f = game();
  try {
    const fact = (object: string, supersedesFactId?: number) => ({ subject: 'player', predicate: 'saw_at_shore', object, confidence: .98,
      ...(supersedesFactId === undefined ? {} : { supersedesFactId }) });
    const old = await f.say('去看石桥下的暗纹。', '你以为石桥下是折枝纹。', { memory: {
      facts: [fact('折枝纹')], episodes: [{ owner: 'player', text: '往事中记着蓝釉鲸纹的形状。', importance: 9, relatedIds: ['千镜湖'] }],
      hooks: [{ action: 'open', title: '桥下纹路', summary: '纹路尚未辨清', relatedIds: ['千镜湖'] }],
    } });
    await f.tick();
    const ids = f.read((db) => ({ factId: Number(db.get('SELECT id FROM memory_facts')!.id), hookId: String(db.get('SELECT id FROM memory_hooks')!.id) }));
    const applied = await f.say('带着蓝釉鲸纹再去辨认。', '看清楚了，原来是鱼尾纹。', { memory: {
      facts: [fact('鱼尾纹', ids.factId), { ...fact('不应落账', ids.factId), predicate: 'different_kind' }],
      hooks: [{ action: 'progress', hookId: ids.hookId, title: '桥下纹路', summary: '已找到鱼尾纹' }],
    } });
    await f.tick();
    expect(f.calls.filter(({ role }) => role === 'extractor').map(prompt).at(-1)).toContain('"id":"' + ids.hookId + '"');
    const memory = (head: string) => f.read((db) => readMemory(db, readTreePath(db, head), 0,
      { locationId: lake, actorIds: [npcId], terms: ['桥下纹路', '蓝釉鲸纹'] }));
    expect(memory(applied.nodeId).facts).toMatchObject([{ object: '鱼尾纹' }]);
    expect(memory(applied.nodeId).hooks).toMatchObject([{ id: ids.hookId, summary: '已找到鱼尾纹', status: 'progressed' }]);
    const resolved = await f.say('沿桥看完。', '你明白了纹路的来历。', { memory: {
      hooks: [{ action: 'resolve', hookId: ids.hookId, title: '桥下纹路', summary: '已确认来历' }],
    } });
    await f.tick();
    expect(memory(resolved.nodeId).hooks).toEqual([]);
    f.engine.switchBranch(f.saveId, old.nodeId);
    const b = await f.say('靠在石桥上歇脚。');
    await f.tick();
    // More sibling results than the indexed shortlists can hold must not mask B's old memory.
    const crowded = openWritableDb(f.saveFile);
    try {
      const add = crowded.prepare("INSERT INTO memory_episodes(owner,node_id,season_index,text,importance,created_at) VALUES ('player',?,0,'另支蓝釉鲸纹',10,?)");
      crowded.transaction(() => { for (let i = 0; i < 130; i++) add.run(applied.nodeId, stamp); });
    } finally { crowded.close(); }
    expect(memory(b.nodeId).facts).toMatchObject([{ id: ids.factId, object: '折枝纹' }]);
    expect(memory(b.nodeId).hooks).toMatchObject([{ id: ids.hookId, summary: '纹路尚未辨清', status: 'open' }]);
    expect(memory(b.nodeId).episodes).toMatchObject([{ text: '往事中记着蓝釉鲸纹的形状。' }]);
    f.read((db) => {
      expect(db.all('SELECT fact_id,by_node_id FROM memory_fact_retractions')).toEqual([{ fact_id: ids.factId, by_node_id: applied.nodeId }]);
      expect(db.all('SELECT object,retracted FROM memory_facts ORDER BY id')).toEqual([{ object: '折枝纹', retracted: 0 }, { object: '鱼尾纹', retracted: 0 }]);
      expect(db.all('SELECT status FROM memory_hook_events ORDER BY seq')).toEqual([{ status: 'open' }, { status: 'progressed' }, { status: 'resolved' }]);
      expect(db.get('SELECT doc_ref FROM memory_fts WHERE memory_fts MATCH ? ORDER BY rowid LIMIT 1', '"蓝釉鲸纹"'))
        .toEqual({ doc_ref: 'episode:1' });
      expect(db.get("SELECT 1 FROM memory_entities WHERE doc_kind = 'episode' AND doc_id = '1' AND entity_id = ?", lake)).toBeDefined();
    });
  } finally { f.close(); }
});

function writerFixture() {
  const dir = tempDirectory();
  const worldFile = join(dir.path, 'world_master.db');
  const saveFile = join(dir.path, 'writer.db');
  seed(worldFile);
  const master = openWorldMasterReadonly(worldFile);
  const index = new LoreIndex(master);
  const npcs: StoredEntity[] = [{ id: npcId, loreId: npcId, kind: 'core_npc', name: '兰舟', activeCircle: true, updatedAt: stamp, updatedSeq: null,
    state: { realm: 'lianqi', realmPhase: 'early', obsession: '等归人', mood: '澄明', lifespanYears: 80, items: [], locationId: lake } }];
  const options = { clock: manualClock(), pace, catalog: {
    npc: (id: string) => npcs.find((row) => row.id === id), locationRegion: (id: string) => [lake, grove].includes(id) ? 'dongcang' as const : undefined,
    isArt: (id: string) => id === art, loreExists: (id: string) => !!index.view().get(id), itemGrade: () => undefined, conflictsWithCanon: () => false,
  } };
  let writer = openSaveWriter(saveFile, options, { id: 'l1', name: '记忆验收', mode: 'sandbox', tz: 'UTC', worldRevision: index.revision,
    character, locationId: lake, npcs });
  const play = (input: string, deltas: DeltaOp[] = []) => {
    const run = writer.reserveNew(writer.head(), input, () => 11);
    writer.freeze(run, { gate: null, dice: null, model: 'offline', intent: 'daily', ruling: { ...successful(), verdict: 'allow', deltas } });
    writer.finish(run, { canon: input, raw: input, status: 'done', notes: { hardHits: [], softHits: [] }, segments: [], totalMs: 1 });
    return writer.head();
  };
  return { get writer() { return writer; }, worldFile, saveFile, index, play, read: <T>(f: (db: ReadonlyDb) => T) => read(saveFile, f),
    seedSave(f: (db: ReturnType<typeof openWritableDb>) => void) {
      writer.close();
      const raw = openWritableDb(saveFile);
      try { raw.transaction(() => f(raw)); } finally { raw.close(); writer = openSaveWriter(saveFile, options); }
    },
    close() { writer.close(); master.close(); dir.cleanup(); },
  };
}

it('recalls bound and lexical save lore alongside the readonly master after 20 seasons, and rewinds lore, overlays and arts with the branch', async () => {
  const f = writerFixture();
  const fingerprint = () => ({ hash: createHash('sha256').update(readFileSync(f.worldFile)).digest('hex'), mtimeMs: statSync(f.worldFile).mtimeMs });
  const before = fingerprint();
  try {
    const root = f.writer.head();
    f.play('在千镜湖立一座听潮书院。', [{ op: 'entity.spawn', draft: { category: 'sect_force', title: '听潮书院', region: 'dongcang',
      summary_compact: '生在水岸的书院。', content_core: '石阶下有潮汐纸船。', keys: ['小纸船学堂'], location_id: lake,
      importance: 'A', activation: 'bound', body_json: { doctrine: '听潮读书' } } }]);
    const sect = f.read((db) => String(db.get("SELECT id FROM dynamic_lore WHERE category = 'sect_force'")!.id));
    const founded = f.play('替书院建一处回澜码头。', [{ op: 'entity.spawn', draft: { category: 'location_city', title: '回澜码头', region: 'dongcang',
      summary_compact: '供书院停船处。', content_core: '码头边有三方青石。', keys: ['三石港'], faction_id: sect, activation: 'bound',
      bind_json: { locations: [lake], npcs: [npcId] } } }]);
    const dock = f.read((db) => String(db.get("SELECT id FROM dynamic_lore WHERE category = 'location_city'")!.id));
    const pinned = f.index.view(f.writer.snapshot().lore);
    expect(pinned.bound({ locationId: lake, factionId: sect })).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: sect, detail: 'location:' + lake }), expect.objectContaining({ id: dock, detail: 'faction:' + sect }),
    ]));
    const evolved = f.play('书院修好了云纱浮鼓。', [
      { op: 'lore.evolve', loreId: sect, patch: { content_core: '廊上悬起云纱浮鼓。', keys: ['浮鼓书院'], body_json: { doctrine: '听鼓辨潮' } } },
      { op: 'art.learn', target: 'player', artId: art, mastery: 4 },
    ]);
    const append = '院门晚一刻开放。' + '长'.repeat(130) + '续记末尾';
    f.writer.merger.enqueue({ source: 'system', basis: f.writer.mergeBasis(), ops: [
      { op: 'overlay.set', loreId: sect, field: 'title_alias', value: '新潮先生的学堂' },
      { op: 'overlay.set', loreId: sect, field: 'public_append', value: append },
      { op: 'overlay.set', loreId: npcId, field: 'persona_shift', value: '遇事先等对方说完再开口。' },
    ] });
    expect(f.writer.merger.drainOnce()).toMatchObject({ status: 'applied' });
    expect(DeltaOpSchema.safeParse({ op: 'overlay.set', loreId: sect, field: 'public_append', value: '长'.repeat(600) }).success).toBe(true);
    expect(DeltaOpSchema.safeParse({ op: 'overlay.set', loreId: sect, field: 'public_append', value: '长'.repeat(601) }).success).toBe(false);
    expect(pinned.fts(['云纱浮鼓'])).toEqual([]);
    const focused = f.writer.snapshot();
    const view = f.index.view(focused.lore);
    expect(view.scan('路过新潮先生的学堂').map(({ id }) => id)).toContain(sect);
    expect(view.publicBodyFields(sect)).toEqual({ doctrine: '听鼓辨潮' });
    expect(formatOverlayBanner(sect, view)).toContain(append);
    expect(frontScenePrefix(focused.snap, { lore: view, cleaner, z1Core: '' }, sceneActors(focused.snap, view)).Z2.text)
      .toContain('现世性情（以此为准）：遇事先等对方说完再开口。');
    expect(focused.snap.state.player.arts).toEqual([{ id: art, mastery: 4 }]);
    f.writer.switchBranch(founded);
    const rewound = f.index.view(f.writer.snapshot().lore);
    expect(rewound.scan('新潮先生的学堂')).toEqual([]);
    expect(rewound.fts(['云纱浮鼓'])).toEqual([]);
    expect(rewound.fts(['潮汐纸船']).map(({ id }) => id)).toContain(sect);
    expect(f.writer.state().player.arts).toBeUndefined();
    f.writer.switchBranch(root);
    expect(f.read((db) => db.all('SELECT lore_id FROM dynamic_lore_fts'))).toEqual([]);
    f.writer.switchBranch(evolved);
    f.play('去松林一带。', [{ op: 'scene.shift', locationId: grove }]);
    f.writer.dial(20);
    const away = f.writer.snapshot();
    const awayView = f.index.view(away.lore);
    expect(awayView.bound({ locationId: grove }).map(({ id }) => id)).not.toContain(sect);
    expect(awayView.fts(['云纱浮鼓', '静水石桥']).map(({ id }) => id)).toEqual(expect.arrayContaining([sect, lake]));
    f.play('回到千镜湖，不提书院。', [{ op: 'scene.shift', locationId: lake, enter: [npcId], subLocation: '旧石阶' }]);
    const back = f.writer.snapshot();
    expect(back.snap.state.clock.seasonIndex).toBe(20);
    const indexed = f.read((db) => {
      const dual = f.index.view(readSaveLore(db), db);
      expect(dual.bound({ locationId: lake }).map(({ id }) => id)).toEqual(expect.arrayContaining([sect, dock]));
      expect(dual.fts(['浮鼓书院']).map(({ id }) => id)).toContain(sect);
      return db.get('SELECT location_id,importance,activation,updated_node FROM dynamic_lore WHERE id = ?', sect);
    });
    expect(indexed).toMatchObject({ location_id: lake, importance: 'A', activation: 'bound' });
    const active = await activate({ saveId: 'l1', profile: 'narrator', headNodeId: back.snap.headNodeId, input: '我沿堤慢慢走。', genType: 'normal', seed: 4 },
      back.snap, f.index.view(back.lore));
    expect(active.ranked.find(({ id }) => id === sect)?.hits).toContainEqual(expect.objectContaining({ channel: 'bound' }));
    expect(active.ranked.find(({ id }) => id === art)?.hits).toContainEqual(expect.objectContaining({ channel: 'bound', detail: 'learned_art' }));
    expect(fingerprint()).toEqual(before);
  } finally { f.close(); }
});

it.each([2, 3, 4])('upgrades a genuine V%i save in place without touching sealed nodes, deltas, summaries, bonds or their triggers', (version) => {
  const db = openWritableDb(':memory:');
  try {
    migrateSave(db, { mode: 'formal', createdAt: stamp, tz: 'UTC' });
    upgradeSaveV2(db, stamp);
    if (version >= 3) upgradeSaveV3(db, stamp);
    if (version >= 4) upgradeSaveV4(db, stamp);
    expect(readDatabaseVersion(db, 'save')).toBe(version);
    db.run("INSERT INTO nodes(id,role,season_index,content_raw,content_canon,created_at) VALUES ('sealed','narrator',0,'原话','原话',?)", stamp);
    db.run("INSERT INTO state_deltas(node_id,season_index,source,op,payload_json,created_at) VALUES ('sealed',0,'system','flag.set',?,?)",
      '{ "op":"flag.set", "key":"old", "value":true }', stamp);
    db.run("UPDATE nodes SET sealed = 1 WHERE id = 'sealed'");
    db.run("INSERT INTO memory_summaries(level,from_node,to_node,season_index,text,created_at,sealed) VALUES (1,'sealed','sealed',0,'旧场幕遗珠',?,1)", stamp);
    db.run("INSERT INTO memory_episodes(owner,node_id,season_index,text,importance,created_at) VALUES ('player','sealed',0,'旧情节遗珠',7,?)", stamp);
    db.run("INSERT INTO memory_facts(subject,predicate,object,node_id,season_index) VALUES ('player','saw','旧事实遗珠','sealed',0)");
    db.run("INSERT INTO immutable_bonds(a,b,kind,summary,season_index,life_no,source_node,sealed) VALUES ('lan','player','vow','旧约',0,1,'sealed',1)");
    db.run("INSERT INTO dynamic_lore(id,category,title,region,summary_compact,content_core,created_node,created_season_index) VALUES ('dyn.old','rumor_lore','旧词条','dongcang','旧词条遗珠','原始词条正文','sealed',0)");
    db.run("INSERT INTO world_overlay VALUES ('dyn.old','status','old',0,'season_sim',1)");
    if (version < 3) upgradeSaveV3(db, stamp);
    if (version < 4) upgradeSaveV4(db, stamp);
    const original = () => ({
      rows: ['nodes', 'state_deltas', 'memory_summaries', 'memory_episodes', 'memory_facts', 'immutable_bonds'].map((table) => db.all('SELECT * FROM ' + table)),
      durable: db.all("SELECT name, rootpage, sql FROM sqlite_schema WHERE name = 'state_deltas' OR name GLOB 'sealed_*' OR name = 'formal_no_node_delete' ORDER BY name"),
    });
    const before = original();
    expect(upgradeSaveV5(db, stamp).schemaVersion).toBe(5);
    expect(upgradeSaveV5(db, stamp).schemaVersion).toBe(5);
    expect(readDatabaseVersion(db, 'save')).toBe(5);
    expect(db.get('PRAGMA user_version')?.user_version).toBe(5);
    expect(original()).toEqual(before);
    expect(db.all('SELECT doc_ref FROM memory_fts WHERE memory_fts MATCH ? ORDER BY doc_ref', '"遗珠" OR "旧场幕" OR "旧情节" OR "旧事实"'))
      .toEqual([{ doc_ref: 'episode:1' }, { doc_ref: 'fact:1' }, { doc_ref: 'summary:1' }]);
    expect(db.get('SELECT lore_id FROM dynamic_lore_fts WHERE dynamic_lore_fts MATCH ?', '"原始词条"')?.lore_id).toBe('dyn.old');
    expect(db.get('SELECT field,value FROM world_overlay')).toEqual({ field: 'status', value: 'old' });
    expect(db.all('PRAGMA foreign_key_check')).toEqual([]);
  } finally { db.close(); }
});

it('rolls the entire V5 migration back on backfill failure and can retry without index duplicates', () => {
  const db = openWritableDb(':memory:');
  try {
    migrateSave(db, { mode: 'formal', createdAt: stamp, tz: 'UTC' });
    upgradeSaveV2(db, stamp); upgradeSaveV3(db, stamp); upgradeSaveV4(db, stamp);
    db.run("INSERT INTO memory_episodes(owner,season_index,text,importance,created_at) VALUES ('player',0,'旧情节',4,?)", stamp);
    db.exec('CREATE TABLE dynamic_lore_fts(blocker TEXT) STRICT');
    expect(() => upgradeSaveV5(db, stamp)).toThrow();
    expect(readDatabaseVersion(db, 'save')).toBe(4);
    expect(db.get("SELECT name FROM sqlite_schema WHERE name = 'scene_projection'")).toBeUndefined();
    expect(db.all('PRAGMA table_info(dynamic_lore)').map(({ name }) => name)).not.toContain('updated_node');
    db.exec('DROP TABLE dynamic_lore_fts');
    upgradeSaveV5(db, stamp);
    expect(db.all('SELECT doc_ref FROM memory_fts')).toEqual([{ doc_ref: 'episode:1' }]);
  } finally { db.close(); }
});

it('automatically submits L1 on the eighth complete turn despite per-turn scene beats and preserves the latest four raw turns', async () => {
  const f = game();
  const turns: { nodeId: string; userNodeId: string }[] = [];
  try {
    for (let i = 0; i < 8; i++) {
      turns.push(await f.say('第 ' + i + ' 场玩家楼层', '第 ' + i + ' 场叙事楼层。', { memory: { sceneBeat: '单轮节拍' } }));
      await f.tick();
      if (i === 6) expect(f.calls.filter(({ role }) => role === 'memory_compactor')).toHaveLength(0);
    }
    const calls = f.calls.filter(({ role }) => role === 'memory_compactor');
    expect(calls).toHaveLength(1);
    expect(prompt(calls[0]!)).toContain('第 3 场叙事楼层');
    expect(prompt(calls[0]!)).not.toMatch(/第 [4-7] 场[玩家叙事]+楼层/u);
    f.read((db) => {
      const summary = db.get("SELECT id,from_node,to_node FROM memory_summaries WHERE text = '场幕压实标本。'");
      expect(summary).toMatchObject({ from_node: turns[0]!.userNodeId, to_node: turns[3]!.nodeId });
      expect(db.all("SELECT entity_id FROM memory_entities WHERE doc_kind = 'summary' AND doc_id = ? ORDER BY entity_id", String(summary!.id)))
        .toEqual(expect.arrayContaining([{ entity_id: lake }, { entity_id: npcId }]));
      expect(db.all('SELECT content_canon FROM nodes WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(turns.slice(4).map(({ nodeId }) => nodeId))))
        .toHaveLength(4);
    });
  } finally { f.close(); }
});

it('queues an early location-triggered L1 durably, runs it as soon as the old range leaves the raw window, and does not require eight turns', async () => {
  const f = game();
  try {
    const travel = '你走进松林，兰舟留在千镜湖。';
    const first = await f.say('到松林去。', travel, sceneShift(travel, '松林', [], ['兰舟']));
    await f.tick();
    expect(f.read((db) => db.get("SELECT status, json_extract(input_json,'$.waiting') AS waiting FROM agent_tasks WHERE role = 'memory_compactor'")))
      .toEqual({ status: 'pending', waiting: 1 });
    expect(f.calls.filter(({ role }) => role === 'memory_compactor')).toHaveLength(0);
    f.restart();
    for (let i = 0; i < 4; i++) { await f.say('我路过松林 ' + i + '。'); await f.tick(); }
    expect(f.calls.filter(({ role }) => role === 'memory_compactor')).toHaveLength(1);
    expect(f.read((db) => db.get("SELECT from_node,to_node FROM memory_summaries WHERE text = '场幕压实标本。'")))
      .toEqual({ from_node: first.userNodeId, to_node: first.nodeId });
  } finally { f.close(); }
});

it('promotes both turns of a shifted scene together, keeps branch-local beats, and leaves recent prose verbatim', async () => {
  const f = game();
  try {
    const oldBeat = '桥畔读信节拍。', travelBeat = '动身去松林节拍。';
    const firstProse = '兰舟把来信放在石桌上。你读了两遍，才把信沿原来的折痕收好。';
    const first = await f.say('我在石桥边拆信。', firstProse, { memory: { sceneBeat: oldBeat } });
    await f.tick();
    const memoryAt = (head: string) => f.read((db) => readMemory(db, readTreePath(db, head), 0).summaries ?? []);
    expect(memoryAt(first.nodeId)).toMatchObject([{ text: oldBeat, supersededBy: null }]);

    const mark = f.calls.length;
    const travel = '你收好信走进松林，兰舟留在千镜湖。';
    const second = await f.say('我带着信去松林。', travel,
      { ...sceneShift(travel, '松林', [], ['兰舟']), memory: { sceneBeat: travelBeat } });
    await f.tick();
    expect(f.callText(mark, 'probe.memory')).toContain('我带着信去松林。');
    expect(f.callText(mark, 'probe.memory')).not.toContain(oldBeat);
    expect(f.callText(mark, 'narrator')).toContain(firstProse);
    const waiting = () => f.read((db) => db.get("SELECT * FROM agent_tasks WHERE role = 'memory_compactor'")!);
    const marker = waiting();
    expect(marker).toMatchObject({ status: 'pending', scope: 'memory_scene:' + second.nodeId, base_head: second.nodeId });
    expect(JSON.parse(String(marker.input_json))).toMatchObject({ waiting: true });

    f.replies.push('你还在石桥边，兰舟替你把信放回匣里。');
    const oldBranch = await finished(f.engine, f.engine.swipe(second.nodeId));
    const thirdProse = '两个时辰过去了。你捡起一根松针。';
    await f.say('我在松林坐两个时辰。', thirdProse, { timeAdvanceShichen: 2, memory: { sceneBeat: '松林坐候节拍。' } });
    await f.tick();
    for (let i = 4; i <= 5; i++) { await f.say('我沿着松林走，第' + i + '次。'); await f.tick(); }
    expect(f.calls.filter(({ role }) => role === 'memory_compactor')).toHaveLength(0);
    expect(waiting()).toMatchObject({ id: marker.id, status: 'pending', scope: marker.scope, idempotency_key: marker.idempotency_key });

    const sixth = await f.say('我在松林停下。');
    await f.tick();
    const calls = f.calls.filter(({ role }) => role === 'memory_compactor');
    expect(calls).toHaveLength(1);
    expect(prompt(calls[0]!)).toContain(firstProse);
    expect(prompt(calls[0]!)).toContain(travel);
    expect(prompt(calls[0]!)).not.toContain(thirdProse);
    const range = { from: first.userNodeId, to: second.nodeId, automatic: true };
    const scope = 'memory_segment:' + range.from + ':' + range.to;
    const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const baseSeq = f.read((db) => db.get('SELECT max(seq) AS seq FROM state_deltas')!.seq);
    expect(baseSeq).toBeGreaterThan(Number(marker.base_seq));
    expect(waiting()).toMatchObject({ id: marker.id, scope, scope_key: scope, base_head: range.to, base_seq: baseSeq,
      input_hash: hash(range), idempotency_key: hash(['memory_compactor', scope, hash(range)]), input_json: JSON.stringify(range), status: 'done' });
    const compacted = f.read((db) => {
      const summary = db.get("SELECT id, from_node, to_node FROM memory_summaries WHERE text = '场幕压实标本。'")!;
      expect(summary).toMatchObject({ from_node: range.from, to_node: range.to });
      expect(db.all('SELECT text, superseded_by FROM memory_summaries WHERE superseded_by IS NOT NULL ORDER BY id'))
        .toEqual([oldBeat, travelBeat].map((text) => ({ text, superseded_by: summary.id })));
      expect(db.all('SELECT summary, content_canon FROM nodes WHERE id IN (?, ?) ORDER BY rowid', first.nodeId, second.nodeId))
        .toEqual([firstProse, travel].map((content_canon) => ({ summary: null, content_canon })));
      return summary.id;
    });
    expect(memoryAt(sixth.nodeId).map(({ text }) => text)).toEqual(expect.arrayContaining(['场幕压实标本。', '松林坐候节拍。']));
    expect(memoryAt(sixth.nodeId).map(({ text }) => text)).not.toContain(oldBeat);
    expect(memoryAt(sixth.nodeId).map(({ text }) => text)).not.toContain(travelBeat);
    f.engine.switchBranch(f.saveId, oldBranch);
    expect(memoryAt(f.engine.getSave(f.saveId).activeHead!)).toMatchObject([{ text: oldBeat, supersededBy: compacted }]);
  } finally { f.close(); }
});

it('keeps a waiting scene marker when the same shift queues an earlier eligible segment', async () => {
  const f = game();
  try {
    const turns: { nodeId: string; userNodeId: string }[] = [];
    for (let i = 1; i <= 10; i++) {
      const travel = '你走进松林，兰舟留在千镜湖。';
      turns.push(await f.say('第 ' + i + ' 轮。', i === 6 ? travel : undefined, i === 6 ? sceneShift(travel, '松林', [], ['兰舟']) : undefined));
      await f.tick();
      if (i === 6) expect(f.read((db) => db.all(`SELECT status, base_head, json_extract(input_json, '$.waiting') AS waiting
        FROM agent_tasks WHERE role = 'memory_compactor' ORDER BY rowid`))).toEqual([
        { status: 'done', base_head: turns[1]!.nodeId, waiting: null }, { status: 'pending', base_head: turns[5]!.nodeId, waiting: 1 },
      ]);
      if (i === 9) expect(f.calls.filter(({ role }) => role === 'memory_compactor')).toHaveLength(1);
    }
    expect(f.calls.filter(({ role }) => role === 'memory_compactor')).toHaveLength(2);
    expect(f.read((db) => db.all("SELECT from_node, to_node FROM memory_summaries WHERE level = 1 ORDER BY id"))).toEqual([
      { from_node: turns[0]!.userNodeId, to_node: turns[1]!.nodeId },
      { from_node: turns[2]!.userNodeId, to_node: turns[5]!.nodeId },
    ]);
  } finally { f.close(); }
});

it('uses a compacted multi-turn scene ahead of a newer single-turn beat for the adjacent history summary', () => {
  const f = writerFixture();
  try {
    const first = f.play('第一轮。'), second = f.play('第二轮。'), beatEnd = f.play('第三轮。'), head = f.play('第四轮。');
    const { snap, lore } = f.writer.snapshot();
    const path = snap.path;
    const from = (id: string) => path[path.findIndex((floor) => floor.id === id) - 1]!.id;
    const req = { saveId: 'l1', profile: 'narrator', headNodeId: head, genType: 'normal', seed: 1 } as const;
    const summaries = [
      { id: 1, level: 1, owner: 'world', fromNode: from(first), toNode: second, seasonIndex: 0, text: '前两轮场幕', supersededBy: null },
      { id: 2, level: 1, owner: 'world', fromNode: from(beatEnd), toNode: beatEnd, seasonIndex: 0, text: '第三轮节拍', supersededBy: null },
    ] as const;
    const { lines } = planMemory(req, { ...snap, memory: { ...snap.memory, summaries } }, getProfile('narrator'), f.index.view(lore), path, from(head), []);
    expect(lines.flatMap(({ summaryId }) => summaryId ?? [])).toEqual([1]);
  } finally { f.close(); }
});

it('retires a sandbox leaf without deleting any node or erasing its branch ledger', () => {
  const f = writerFixture();
  try {
    const leaf = f.play('留下一个稍候再探的旧分支。', [{ op: 'art.learn', target: 'player', artId: art }]);
    f.writer.deleteSandboxLeaf(leaf);
    expect(f.writer.tree().nodes.some(({ id }) => id === leaf)).toBe(false);
    expect(f.writer.ownsNode(leaf)).toBe(false);
    expect(f.read((db) => db.get('SELECT hidden, taint FROM nodes WHERE id = ?', leaf))).toEqual({ hidden: 1, taint: 'sandbox_retired' });
  } finally { f.close(); }
});

it('keeps real snapshot plus indexed recall under 8 ms p95 at 3,000 turns and bounds the actual probe payload below 6,000 tokens', async () => {
  const f = writerFixture();
  try {
    const count = 3_000, seasons = 60;
    const key = (role: string, i: number) => role + String(i).padStart(25, '0');
    const b = (i: number) => key('b', i), u = (i: number) => key('u', i), a = (i: number) => key('a', i);
    const rare = '星砂雁纹';
    const root = f.writer.head();
    f.seedSave((db) => {
      const initial: ReplayState = replayState(db, root).state;
      const addNode = db.prepare(`INSERT INTO nodes(id,parent_id,role,speaker,season_index,content_raw,content_canon,created_at)
        VALUES (?,?,?,?,?,?,?,?)`);
      const base = db.prepare('INSERT INTO season_baselines VALUES (?,?,?,?)');
      const run = db.prepare("INSERT INTO turn_runs(id,user_node,output_node,gen_type,seed,context_hash,status,created_at) VALUES (?,?,?,'normal',1,'offline','done',?)");
      const activation = db.prepare('INSERT INTO turn_activations VALUES (?,?,1)');
      for (let i = 0; i < 150; i++) initial.dynamic.push({ id: 'dyn.stress.' + i, category: 'rumor_lore', title: '旅途词条' + i,
        region: 'dongcang', summary_compact: '一条存档独有的消息。', content_core: '每一条在不同石阶听来。'.repeat(16) + i,
        keys: ['旅途别称' + i], promoted: false, createdNode: root, createdSeasonIndex: 0, location_id: lake, activation: 'bound' });
      let parent = root;
      let season = 0;
      for (let i = 0; i < count; i++) {
        const next = Math.floor(i / (count / seasons));
        if (next !== season) {
          season = next;
          addNode.run(b(season), parent, 'system_note', null, season, '', '', stamp);
          base.run(season, packState({ ...initial, clock: clockAtSeason(initial.clock, season, stamp) }), b(season), stamp);
          parent = b(season);
        }
        const input = i >= 2_880 ? `我想起${rare}和岸边的旧日风声。${i}` : '在湖边等雨歇。';
        const reply = '兰舟听了旧日风声，又看了看湖面。';
        addNode.run(u(i), parent, 'user', 'player', season, input, input, stamp);
        addNode.run(a(i), u(i), 'narrator', npcId, season, reply, reply, stamp);
        run.run(key('r', i), u(i), a(i), stamp);
        activation.run(key('r', i), i % 2 ? lake : npcId);
        parent = a(i);
      }
      db.run('UPDATE heads SET node_id = ? WHERE is_active = 1', parent);
      db.run('UPDATE world_clock SET season_index = ? WHERE id = 1', season);
      const episode = db.prepare('INSERT INTO memory_episodes(owner,node_id,season_index,text,importance,created_at) VALUES (?,?,?,?,?,?)');
      const fact = db.prepare('INSERT INTO memory_facts(subject,predicate,object,node_id,season_index) VALUES (?,?,?,?,?)');
      const summary = db.prepare('INSERT INTO memory_summaries(level,owner,from_node,to_node,season_index,text,created_at) VALUES (?,\'world\',?,?,?,?,?)');
      const link = db.prepare('INSERT OR IGNORE INTO memory_entities VALUES (?,?,?,?)');
      for (let i = 0; i < 4_000; i++) {
        const turn = Math.floor(i * count / 4_000), s = Math.floor(turn / 50);
        const id = episode.run(i % 2 ? 'player' : npcId, a(turn), s,
          (i === 77 ? rare + '藏在归来的石桥底下。' : '湖畔的旧日风声。'.repeat(44)) + i, i % 10 + 1, stamp).lastInsertRowid;
        if (i % 3 === 0) link.run('episode', String(id), lake, s);
      }
      for (let i = 0; i < 2_000; i++) {
        const turn = Math.floor(i * count / 2_000), s = Math.floor(turn / 50);
        fact.run(i % 2 ? npcId : 'player', '记得事物', '渡头的记事。'.repeat(58) + i, a(turn), s);
      }
      for (let s = 0; s < seasons; s++) for (const level of [1, 2, 3]) {
        const id = summary.run(level, u(s * 50), a(s * 50 + 19), s, '那一季的雾从远山缓缓铺到水面。'.repeat(32), stamp).lastInsertRowid;
        link.run('summary', String(id), lake, s);
      }
      const dyn = db.prepare(`INSERT INTO dynamic_lore(id,category,title,region,summary_compact,content_core,keys_json,created_node,created_season_index,location_id,activation)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
      for (const row of initial.dynamic) dyn.run(row.id, row.category, row.title, row.region, row.summary_compact, row.content_core,
        JSON.stringify(row.keys), root, 0, lake, 'bound');
    });

    f.read((db) => {
      for (const [table, number] of [['turn_runs', count], ['season_baselines', seasons], ['memory_episodes', 4_000], ['memory_facts', 2_000], ['dynamic_lore', 150]] as const) {
        expect(db.get('SELECT count(*) AS count FROM ' + table)?.count).toBe(number);
      }
      expect(db.all(`EXPLAIN QUERY PLAN SELECT doc_id FROM memory_entities WHERE entity_id = ? AND doc_kind = 'episode'
        AND season_index <= 59 ORDER BY season_index DESC LIMIT 24`, lake).map(({ detail }) => detail).join(' ')).toContain('idx_memory_entities_lookup');
      expect(db.all('EXPLAIN QUERY PLAN SELECT doc_ref FROM memory_fts WHERE memory_fts MATCH ?', rare)
        .map(({ detail }) => detail).join(' ')).toContain('VIRTUAL TABLE INDEX');
    });
    for (let i = count - 120; i < count - 100; i++) f.writer.snapshot(a(i), u(i));
    const times: number[] = [], probes: number[] = [];
    const router = { async call<T>(call: ModelCall<T>): Promise<FinalResult<T>> {
      probes.push(estimateTokens(prompt(call)));
      return { text: '{}', stopReason: 'end', target, usage, json: { callbacks: [], continuity: [] } as T };
    } };
    for (let i = count - 100; i < count; i++) {
      const start = performance.now();
      const { snap } = f.writer.snapshot(a(i), u(i));
      times.push(performance.now() - start);
      expect(snap.memory.episodes?.some(({ text }) => text.includes(rare))).toBe(true);
      expect(snap.path).toHaveLength(1 + 2 * (i + 1) + Math.floor(i / 50));
    }
    // Measure full probe payloads separately; model-window construction and stub transport
    // don't belong in the SQLite/snapshot interval.
    for (let i = count - 100; i < count; i += 5) {
      const { snap, lore } = f.writer.snapshot(a(i), u(i));
      const req = { saveId: 'l1', profile: 'narrator', headNodeId: snap.headNodeId, genType: 'normal', seed: 1 } as const;
      const input = snap.path.findLast(({ role }) => role === 'user')!.contentCanon;
      await probeMemory({ prepared: { req, snap: snap as ReadSnapshot, deps: { lore: f.index.view(lore), cleaner, z1Core: '' } }, input,
        config: ContextConfigSchema.parse({}), recent: snap.path.slice(-6), actors: [npcId], evidence: { actorPlans: new Map(), news: [], localNews: [], jade: [] } },
      { router, taskId: 'offline', signal: new AbortController().signal, onWindow() {}, onViolation(note) { throw new Error(note.detail); } });
    }
    times.sort((a, b) => a - b);
    const p95 = pctl(times, .95), maxTokens = Math.max(...probes);
    process.stdout.write(`[V2-S4 indexed snapshot] n=${times.length} p50=${pctl(times, .5).toFixed(3)}ms p95=${p95.toFixed(3)}ms max=${times.at(-1)!.toFixed(3)}ms probe.n=${probes.length} probe.max=${maxTokens} tokens\n`);
    expect(p95).toBeLessThan(8);
    expect(probes).toHaveLength(20);
    expect(maxTokens).toBeGreaterThan(1_000);
    expect(maxTokens).toBeLessThan(6_000);
  } finally { f.close(); }
}, 20_000);
