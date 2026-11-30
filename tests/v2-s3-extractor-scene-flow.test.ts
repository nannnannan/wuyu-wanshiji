import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRuntime } from '../apps/server/src/api/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { readMemory } from '../apps/server/src/domain/memory/index.ts';
import { replayState } from '../apps/server/src/domain/state/read/index.ts';
import { writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { openReadonlyDb, readDatabaseVersion, SAVE_SCHEMA_VERSION } from '../apps/server/src/infra/db/read/index.ts';
import type { DbReader } from '../apps/server/src/infra/db/read/index.ts';
import type { GlobalStreamEvent } from '../packages/shared/src/index.ts';
import { makeBundle, privateText, tempDirectory } from './helpers.ts';
import { deferred, denied, finished, manualClock, s5, say, settle, successful } from './s5-fixture.ts';
import { character, decoded, fixtureChat, fixtureUrl, frontModelJson, modelJson, nextGlobal, prose } from './s6-fixture.ts';

const city = 'loc.dongcang.baihong_city';
const lake = 'wy-v07-geo-008';
const tea = 'loc.dongcang.jingshui_tea_roastery';
const grotto = 'secret.dongcang.huichao';
const lin = 'npc.dongcang.lin_jichuan';
const fan = 'archetype.dongcang.fan_shuyao';
const angler = 'npc.dongcang.jingshui_chuidiaoweng';
const artifact = 'treasure.dongcang.tianxin';
const cityCast = [fan, lin];
const bridge = '千镜湖·石桥头';
const arrival = '你到了千镜湖石桥头，撞见镜水垂钓翁收线。';
const withLin = '你与林霁川并肩到了千镜湖石桥头，镜水垂钓翁正收线。';
const byCity = '你仍站在白虹城门下，林霁川和范疏瑶也都没有走。';
const elapsed = '两个时辰过去了。';
const promptExtractor = 'offline-prompt-extractor';
const scene = (evidenceQuote = arrival, companions: string[] = []) => ({ changed: true, movedToLocationId: '千镜水国',
  subLocation: bridge, enteredNpcIds: ['镜水垂钓翁'], companionNpcIds: companions, confidence: 0.96, evidenceQuote });

function fixture(hasExtractorBinding = true, promptMode = false) {
  const temp = tempDirectory();
  const clock = manualClock();
  const answers: string[] = [];
  const extracts: (() => unknown | Promise<unknown>)[] = [];
  const rulings: unknown[] = [];
  const calls: { at: number; messages: string }[] = [];
  const updates: Extract<GlobalStreamEvent, { event: 'state_updated' }>['data'][] = [];
  try {
    const bundle = makeBundle();
    const [npc, location] = bundle.entries;
    if (npc?.category !== 'npc_core' || location?.category !== 'location_city') throw new Error('Unexpected fixture');
    bundle.entries = [
      { ...location, id: city, title: '白虹城', importance: 'S', keys: [{ key: '白虹城', kind: 'primary' }] },
      { ...location, id: tea, title: '镜水茶坊', location_id: lake, keys: [{ key: '镜水茶坊', kind: 'primary' }] },
      { id: lake, title: '东苍 · 千镜水国', category: 'canon_geo', region: 'dongcang', summary_compact: '千镜湖临着水乡，老石桥通往东岸。',
        content_core: '湖有石桥。', body_json: { volume: 7, belonging: '东苍', categoryLabel: '舆图', layerMode: 'public' },
        keys: [{ key: '东苍 · 千镜水国', kind: 'primary' }, { key: '千镜水国', kind: 'alias' }] },
      { id: grotto, title: '回潮洞', category: 'secret_realm', region: 'dongcang', summary_compact: '湖畔的石洞里每天晨昏都有潮声。', content_core: '洞中有潮声。',
        body_json: { entryRealm: 'lianqi', window: '晨昏', dangers: [], resources: [] }, keys: [{ key: '回潮洞', kind: 'primary' }] },
      { ...npc, id: lin, title: '林霁川', location_id: city, keys: [{ key: '林霁川', kind: 'primary' }] },
      { id: fan, title: '范疏瑶', category: 'npc_archetype', location_id: city, region: 'dongcang',
        summary_compact: '她在白虹城开了一家卖香的小店。', content_core: '在城内经营香铺。', keys: [{ key: '范疏瑶', kind: 'primary' }],
        body_json: { occupation: '店主', surface: '温和', motive: '照看铺子', contradiction: '有顾虑', voice: '客人慢走。' } },
      { ...npc, id: angler, title: '镜水垂钓翁', location_id: tea, keys: [{ key: '镜水垂钓翁', kind: 'primary' }] },
      { id: artifact, title: '天心剑', category: 'treasure_artifact', region: 'dongcang', summary_compact: '一柄只在白虹城传闻里出现的仙器。',
        content_core: '此剑只在传闻中出现。', body_json: { grade: 'xianqi', materials: [], care: '收鞘', effect: '示意' },
        keys: [{ key: '天心剑', kind: 'primary' }] },
    ];
    bundle.lore_relations = [];
    bundle.canon_facts = [{ subject: angler, predicate: 'stationed_at', object: tea, entry_id: angler, locked: true }];
    seedWorldMaster(join(temp.path, 'world_master.db'), bundle);
    const binding = { channel: 'offline', model: fixtureChat, fallback: [] };
    writeLocalConfig({ configVersion: 2, channels: [{ id: 'offline', kind: 'openai_compat', models: [fixtureChat, promptExtractor], baseUrl: fixtureUrl,
      apiKey: 'fixture-only', minDispatchGapMs: 0 }], ...(hasExtractorBinding ? { defaults: binding,
        ...(promptMode ? { roles: { extractor: { ...binding, model: promptExtractor } } } : {}) } : { roles: { narrator: binding } }) }, temp.path);
    const start = () => createRuntime({ dataDirectory: temp.path, clock, seasonPlugin: { steps: [] }, fetch: async (url, init) => {
      if (url !== fixtureUrl + '/chat/completions') throw new Error('Unexpected offline URL');
      const body = JSON.parse(String(init.body)) as {
        stream?: boolean; model: string; response_format?: { json_schema: { name: string } }; tools?: unknown; messages?: unknown;
      };
      if (body.stream) return prose(answers.shift() ?? byCity);
      if (body.model === promptExtractor) expect(body.response_format ?? body.tools).toBeUndefined();
      const name = body.model === promptExtractor ? 'raw_extraction_proposal' : body.response_format?.json_schema.name;
      if (name === 'raw_extraction_proposal') {
        calls.push({ at: clock.now(), messages: JSON.stringify(body.messages) });
        return modelJson(await extracts.shift()?.() ?? {});
      }
      if (name === 'intent_proposal') return modelJson({ intent: 'daily', confidence: 0.98, spans: [] });
      if (name === 'tiandao_ruling') return modelJson(rulings.shift() ?? denied);
      return frontModelJson(name) ?? new Response(null, { status: 401 });
    } });
    let runtime = start();
    const watch = () => runtime.engine.subscribeEvents((event) => { if (event.event === 'state_updated') updates.push(event.data); });
    watch();
    const { saveId } = runtime.engine.createSave({ name: '场景流转', mode: 'formal', character: { ...character, pastLifeRefs: [], talents: [] } });
    const read = <T>(fn: (db: DbReader) => T): T => {
      const db = openReadonlyDb(join(temp.path, 'saves', `save_${saveId}.db`));
      try { return fn(db); } finally { db.close(); }
    };
    const status = (id: string) => read((db) => db.get('SELECT status, due_ms FROM response_effects WHERE node_id = ?', id));
    const actor = (id: string) => read((db) => {
      const row = db.get('SELECT name, lore_id, kind, state_json FROM entities WHERE id = ?', id);
      return row && { name: row.name, loreId: row.lore_id, kind: row.kind, state: JSON.parse(String(row.state_json)) as unknown };
    });
    return { get app() { return runtime.app; }, get engine() { return runtime.engine; }, saveId, calls, updates, clock, read, status, actor, rulings,
      reply(answer: string, extract?: unknown | (() => unknown | Promise<unknown>)) {
        answers.push(answer);
        extracts.push(typeof extract === 'function' ? extract as () => unknown : () => extract ?? {});
      },
      async tick(ms = 800) { await clock.elapse(ms); for (let i = 0; i < 8; i++) await settle(); },
      reopen() { runtime.close(); runtime = start(); watch(); },
      close() { runtime.close(); temp.cleanup(); },
    };
  } catch (error) { temp.cleanup(); throw error; }
}

describe('V2-S3 · selected-reply extraction and branch-local scene flow', () => {
  it('dispatches at 800 ms, enters canon geography, materializes the angler and pushes a committed HTTP SSE event', async () => {
    const f = fixture();
    try {
      expect(f.engine.state(f.saveId).scene).toEqual({ region: 'dongcang', locationId: city, npcIds: cityCast });
      expect(f.actor(angler)).toBeUndefined();
      const reader = (await f.app.request('/api/events')).body!.getReader();
      expect((await nextGlobal(reader)).event).toBe('lore_revision');
      f.reply(arrival, { scene: { ...scene(), movedToLocationId: lake },
        memory: { episodes: [{ owner: '镜水垂钓翁', text: '在桥头见面。', importance: 5 }] } });
      const turn = await say(f.engine, f.saveId, '我独自去千镜湖。');
      const finishedAt = f.clock.now();
      expect(f.status(turn.nodeId)).toEqual({ status: 'pending', due_ms: finishedAt + 800 });
      await f.tick(799);
      expect(f.calls).toEqual([]);
      expect(f.updates).toEqual([]);
      expect(f.engine.state(f.saveId).scene.locationId).toBe(city);
      await f.tick(1);
      const after = { region: 'dongcang', locationId: lake, subLocation: bridge, npcIds: [angler], companions: [] };
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]).toMatchObject({ at: finishedAt + 800, messages: expect.stringContaining('Standard Entity/Place ID Menu') });
      for (const id of [lake, city, angler, lin, fan]) expect(f.calls[0]!.messages).toContain(id);
      expect(f.calls[0]!.messages).not.toContain(privateText);
      expect(f.status(turn.nodeId)).toEqual({ status: 'applied', due_ms: null });
      expect(await nextGlobal(reader)).toMatchObject({ event: 'state_updated', data: { saveId: f.saveId, headNodeId: turn.nodeId, scene: after } });
      expect(f.updates).toEqual([{ saveId: f.saveId, headNodeId: turn.nodeId, scene: after }]);
      expect((await decoded(await f.app.request(`/api/saves/${f.saveId}/state`), 'GET /api/saves/:id/state')).scene).toEqual(after);
      expect(f.actor(angler)).toMatchObject({ name: '镜水垂钓翁', loreId: angler, kind: 'core_npc',
        state: { region: 'dongcang', locationId: lake, realm: 'lianqi', alive: true } });
      expect(f.actor(lin)?.state).toMatchObject({ locationId: city });
      expect(f.actor(fan)?.state).toMatchObject({ locationId: city });
      f.read((db) => {
        expect(readDatabaseVersion(db, 'save')).toBe(SAVE_SCHEMA_VERSION);
        expect(db.all('SELECT node_id, op FROM state_deltas')).toEqual([{ node_id: turn.nodeId, op: 'scene.shift' }]);
        expect(db.all('SELECT node_id, owner FROM memory_episodes')).toEqual([{ node_id: turn.nodeId, owner: angler }]);
        expect(db.all('SELECT entity_id, head_at_lock FROM scene_locks ORDER BY entity_id')).toEqual(
          [angler, 'player'].map((entity_id) => ({ entity_id, head_at_lock: turn.nodeId })));
      });
      await f.tick(800);
      expect(f.updates).toHaveLength(1);
      await reader.cancel();

      const next = await say(f.engine, f.saveId, '我在桥头向垂钓翁打招呼。');
      expect(f.engine.inspector(next.turnId)?.front?.lanes.filter(({ role }) => role === 'npc_intent').map(({ scope }) => scope))
        .toEqual(['actor:' + angler]);
    } finally { f.close(); }
  });

  it('moves just the named companion, including on a later location.move to a secret realm', async () => {
    const f = fixture();
    try {
      f.reply(withLin, { scene: scene(withLin, ['林霁川']) });
      await say(f.engine, f.saveId, '我与林霁川同行。');
      await f.tick();
      expect(f.engine.state(f.saveId).scene).toMatchObject({ locationId: lake, npcIds: [angler, lin], companions: [lin] });
      expect(f.actor(lin)?.state).toMatchObject({ locationId: lake });
      expect(f.actor(fan)?.state).toMatchObject({ locationId: city });
      const second = '你与林霁川继续赶路，一同进了回潮洞。';
      f.reply(second, { stateProposals: [{ op: { op: 'location.move', target: '玩家', to: '回潮洞' },
        confidence: 0.91, evidenceQuote: second }] });
      await say(f.engine, f.saveId, '我们继续赶路。');
      await f.tick();
      expect(f.engine.state(f.saveId).scene).toMatchObject({ locationId: grotto, subLocation: null, npcIds: [lin], companions: [lin] });
      expect(f.actor(lin)?.state).toMatchObject({ locationId: grotto });
      expect(f.actor(angler)?.state).toMatchObject({ locationId: lake });
      expect(f.actor(fan)?.state).toMatchObject({ locationId: city });
    } finally { f.close(); }
  });

  it('strips explanatory wire fields and commits one scene shift on the first prompt-mode attempt', async () => {
    const f = fixture(true, true);
    try {
      const proposal = (op: unknown) => ({ op, confidence: 0.95, evidenceQuote: arrival, reasoning: '提案说明' });
      f.reply(arrival, { explanation: '抽取说明', scene: { ...scene(), reasoning: '场景说明' }, stateProposals: [
        proposal({ op: 'scene.shift', locationId: lake, subLocation: bridge, enter: [angler], companions: [] }),
        proposal({ op: 'scene.shift', locationId: lake, enter: ['镜水垂钓翁'] }),
        proposal({ op: 'location.move', to: '千镜水国', target: '玩家' }),
        proposal({ op: 'scene.shift', locationId: grotto }),
      ], memory: { explanation: '记忆说明',
        episodes: [{ owner: 'player', text: '遇见钓翁。', importance: 5, explanation: '往事说明' }],
        facts: [{ subject: 'player', predicate: 'saw', object: angler, confidence: 0.95, explanation: '事实说明' }],
        hooks: [{ action: 'open', title: '老翁收线', summary: '老翁有话待说。', explanation: '伏笔说明' }],
      } });
      const { nodeId, turnId } = await say(f.engine, f.saveId, '我走到湖边的石桥。');
      await f.tick();
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]!.messages).toContain('场景变化只填 scene，不在 stateProposals 重复填 scene.shift 或玩家移动。');
      expect(f.engine.state(f.saveId).scene).toMatchObject({ locationId: lake, subLocation: bridge, npcIds: [angler] });
      expect(f.engine.inspector(turnId)?.uncertainties?.filter(({ code }) => code === 'extraction_item_dropped').flatMap(({ refs }) => refs))
        .toEqual(['stateProposals[3].scene.shift:duplicate_scene_shift']);
      f.read((db) => {
        expect(db.all("SELECT status FROM llm_calls WHERE role = 'extractor'")).toEqual([{ status: 'ok' }]);
        expect(db.all('SELECT node_id, op FROM state_deltas')).toEqual([{ node_id: nodeId, op: 'scene.shift' }]);
        expect(db.all('SELECT text FROM memory_episodes')).toEqual([{ text: '遇见钓翁。' }]);
        expect(db.all('SELECT object FROM memory_facts')).toEqual([{ object: angler }]);
        expect(db.all('SELECT title FROM memory_hooks')).toEqual([{ title: '老翁收线' }]);
      });
    } finally { f.close(); }
  });

  it('commits the first explicit stage but not later no-op scene shifts or player moves', async () => {
    const f = fixture();
    try {
      const unchanged = { scene: { changed: true, movedToLocationId: city, confidence: .95, evidenceQuote: byCity } };
      f.reply(byCity, unchanged);
      const first = await say(f.engine, f.saveId);
      await f.tick();
      f.read((db) => expect(replayState(db, first.nodeId).state.scene?.presentNpcIds).toEqual(cityCast));
      f.reply(byCity, unchanged);
      await say(f.engine, f.saveId);
      await f.tick();
      f.reply(byCity, { stateProposals: [{ op: { op: 'location.move', target: 'player', to: city }, confidence: .95, evidenceQuote: byCity }] });
      await say(f.engine, f.saveId);
      await f.tick();
      expect(f.calls).toHaveLength(3);
      expect(f.read((db) => db.all('SELECT node_id, op FROM state_deltas'))).toEqual([{ node_id: first.nodeId, op: 'scene.shift' }]);
    } finally { f.close(); }
  });

  it('skips unauthorized, hallucinated, malformed and unproven items, without losing valid scene, time or memory', async () => {
    const f = fixture();
    try {
      const answer = elapsed + arrival + '老翁说起天心剑，只当是旧闻。';
      const proposal = (op: unknown, confidence = 0.97, evidenceQuote = arrival) => ({ op, confidence, evidenceQuote });
      f.reply(answer, { scene: { ...scene(), enteredNpcIds: ['镜水垂钓翁', 'npc.fake.ghost'] }, timeAdvanceShichen: 2,
        stateProposals: [
          proposal({ op: 'realm.set', target: 'player', to: 'jindan' }),
          proposal({ op: 'item.add', target: 'player', item: { id: 'treasure.fake.star' }, provenance: arrival }),
          proposal({ op: 'item.add', target: 'player', item: { id: '天心剑' }, provenance: arrival }),
          proposal({ op: 'flag.set', key: 'secret.example', value: 'full' }),
          proposal({ op: 'time.advance', shichen: 11 }, 0.71),
          proposal({ op: 'time.advance', shichen: 11 }, 1, '这是原文没写的时辰。'),
          { op: { op: 'time.advance', shichen: 11 }, confidence: 1 },
          proposal({ op: 'inventory.grant', target: 'player' }),
          proposal({ op: 'item.remove', target: 'player', itemId: '天心剑', why: '提案引用了存在但没有持有的物品。' }),
          proposal({ op: 'relation.step', a: '玩家', b: '镜水垂钓翁', dir: 1, why: '桥头初识。' }),
          proposal({ op: 'relation.step', a: 'player', b: angler, dir: 1, why: '桥头初识。' }),
        ], memory: { sceneBeat: '来到千镜湖。', episodes: [{ owner: '镜水垂钓翁', text: '在桥头初识。', importance: 7 }, { nope: true }],
          facts: [
            { subject: '镜水垂钓翁', predicate: 'met_at', object: '千镜水国', confidence: 0.94 },
            { subject: 'player', predicate: 'realm', object: '金丹', confidence: 1 },
            { subject: '镜水垂钓翁', predicate: 'stationed_at', object: '白虹城', confidence: 1 },
          ], hooks: [{ action: 'open', title: '桥头旧闻', summary: '记下钓翁说起的旧闻。' }] } });
      const turn = await say(f.engine, f.saveId, '我去湖边走走。');
      await f.tick();
      expect(f.engine.state(f.saveId)).toMatchObject({ clock: { shichen: 2 }, player: { realm: 'lianqi', items: [] },
        scene: { locationId: lake, npcIds: [angler] }, relations: [{ stage: 'acquainted' }] });
      f.read((db) => {
        expect(db.all('SELECT op, node_id FROM state_deltas ORDER BY seq')).toEqual(['scene.shift', 'relation.step', 'time.advance']
          .map((op) => ({ op, node_id: turn.nodeId })));
        expect(db.all('SELECT subject, predicate, object, node_id FROM memory_facts')).toEqual([
          { subject: angler, predicate: 'met_at', object: lake, node_id: turn.nodeId },
        ]);
        expect(db.all('SELECT owner, node_id FROM memory_episodes ORDER BY id')).toEqual([
          { owner: angler, node_id: turn.nodeId },
        ]);
        expect(db.all('SELECT title, origin_node FROM memory_hooks')).toEqual([{ title: '桥头旧闻', origin_node: turn.nodeId }]);
        expect(db.all('SELECT status FROM memory_hook_events')).toEqual([{ status: 'open' }]);
        expect(db.all('SELECT to_node FROM memory_summaries')).toEqual([{ to_node: turn.nodeId }]);
        expect(db.all('SELECT key FROM state_flags')).toEqual([]);
      });
      const inspector = f.engine.inspector(turn.turnId);
      expect(inspector?.stateWrites).toContainEqual({ source: 'extractor', status: 'accepted' });
      const dropped = inspector?.uncertainties?.filter(({ code }) => code === 'extraction_item_dropped').flatMap(({ refs }) => refs ?? []);
      expect(dropped).toEqual(expect.arrayContaining(['scene.enter[1]:unknown_scene_actor',
        'stateProposals[0].realm.set:source_forbidden:realm.set', 'stateProposals[1].item.add:unknown_item',
        'stateProposals[2].item.add:source_forbidden:item.add', 'stateProposals[3].flag.set:source_forbidden:flag.set',
        'stateProposals[4].time.advance:low_confidence', 'stateProposals[5].time.advance:unmatched_evidence',
        'stateProposals[6].time.advance:missing_evidence', 'stateProposals[7]:invalid_shape', 'item.remove:missing_item',
        'memory.episodes[1]:invalid_shape', 'memory.facts[1]:state_fact_requires_ledger', 'memory.facts[2]:canon_fact_conflict']));
      expect(dropped).not.toContain('relation.step:relation_step_limit');
      expect(f.calls).toHaveLength(1); // The malformed item did not make the router retry the entire draft.
      expect(f.updates.map(({ headNodeId }) => headNodeId)).toEqual([turn.nodeId]);
    } finally { f.close(); }
  });

  it('replays A and B independently after Swipe, including after reopening the save', async () => {
    const f = fixture();
    try {
      f.reply(arrival, { scene: scene(), memory: { episodes: [{ owner: 'player', text: '曾在湖边遇见钓翁。', importance: 7 }] } });
      const a = await say(f.engine, f.saveId);
      await f.tick();
      const atLake = f.engine.state(f.saveId);
      expect(atLake.scene).toMatchObject({ locationId: lake, npcIds: [angler], subLocation: bridge });
      f.reply(byCity);
      const b = await finished(f.engine, f.engine.swipe(a.nodeId));
      expect(f.engine.getSave(f.saveId).activeHead).toBe(a.nodeId);
      expect(f.status(b)?.status).toBe('unselected');
      f.engine.select(b);
      expect(f.engine.state(f.saveId).scene).toEqual({ region: 'dongcang', locationId: city, npcIds: cityCast });
      expect(f.actor(angler)).toBeUndefined();
      expect(f.engine.state(f.saveId, a.nodeId)).toEqual(atLake);
      f.read((db) => {
        const branch = replayState(db, b);
        expect(branch.path.map(({ id }) => id)).not.toContain(a.nodeId);
        expect(branch.state.scene).toBeUndefined();
        expect(readMemory(db, branch.path, branch.state.clock.seasonIndex).episodes).toEqual([]);
        expect(db.all('SELECT node_id FROM memory_episodes')).toEqual([{ node_id: a.nodeId }]);
        expect(db.all('SELECT head_at_lock FROM scene_locks')).not.toContainEqual({ head_at_lock: a.nodeId });
      });
      await f.tick();
      f.reopen();
      expect(f.engine.state(f.saveId).scene).toEqual({ region: 'dongcang', locationId: city, npcIds: cityCast });
      f.engine.switchBranch(f.saveId, a.nodeId);
      expect(f.engine.state(f.saveId)).toEqual(atLake);
      expect(f.actor(angler)?.state).toMatchObject({ locationId: lake });
      await f.tick();
      expect(f.calls).toHaveLength(2);
      expect(f.updates.map(({ headNodeId }) => headNodeId)).toEqual([a.nodeId, b]);
    } finally { f.close(); }
  });

  it('never emits or commits late extraction from a reply deselected while its request was in flight', async () => {
    const f = fixture();
    const held = deferred<unknown>();
    try {
      f.reply(arrival, () => held.promise);
      const a = await say(f.engine, f.saveId);
      f.reply(byCity);
      const b = await finished(f.engine, f.engine.swipe(a.nodeId));
      await f.tick();
      expect(f.calls).toHaveLength(1);
      expect(f.updates).toHaveLength(0);
      f.engine.select(b);
      held.resolve({ scene: scene() });
      await f.tick();
      expect(f.engine.state(f.saveId).scene.locationId).toBe(city);
      expect(f.engine.state(f.saveId, a.nodeId).scene.locationId).toBe(city);
      expect(f.actor(angler)).toBeUndefined();
      expect(f.read((db) => db.all('SELECT op FROM state_deltas'))).toEqual([]);
      expect(f.updates.map(({ headNodeId }) => headNodeId)).toEqual([b]);
    } finally { held.resolve({}); f.close(); }
  });

  it('keeps a same-city resident offstage and can explicitly clear a sub-location', async () => {
    const f = fixture();
    try {
      const part = '范疏瑶告辞，你与林霁川留在白虹城茶摊。';
      f.reply(part, { scene: { changed: true, subLocation: '城门茶摊', departedNpcIds: ['范疏瑶'], confidence: 0.92, evidenceQuote: part } });
      const a = await say(f.engine, f.saveId);
      await f.tick();
      expect(f.engine.state(f.saveId).scene).toMatchObject({ npcIds: [lin], locationId: city, subLocation: '城门茶摊' });
      expect(f.actor(fan)?.state).toMatchObject({ locationId: city });
      const back = '你和林霁川离开茶摊，重新走上白虹城街面。';
      f.reply(back, { scene: { changed: true, subLocation: null, confidence: 0.93, evidenceQuote: back } });
      await say(f.engine, f.saveId);
      await f.tick();
      expect(f.engine.state(f.saveId).scene).toMatchObject({ npcIds: [lin], locationId: city, subLocation: null });
      expect(f.engine.state(f.saveId, a.nodeId).scene.subLocation).toBe('城门茶摊');
    } finally { f.close(); }
  });

  it('resolves a save-local place from dynamic lore and accepts scene.shift from the judge', async () => {
    const f = fixture();
    try {
      f.rulings.push(successful([{ op: 'entity.spawn', draft: { title: '浮灯洞', category: 'canon_rlm', region: 'dongcang',
        summary_compact: '白虹城外的无名岩窟。', content_core: '岩窟石壁有微光。', keys: ['浮灯洞'] } }]));
      f.reply('你听说了城外的浮灯洞。');
      await say(f.engine, f.saveId, '我答应这个誓约。');
      const place = String(f.read((db) => db.get("SELECT id FROM dynamic_lore WHERE title = '浮灯洞'"))?.id);
      expect(place).toMatch(/^dyn\./u);
      expect(f.engine.state(f.saveId).scene.npcIds).toEqual(cityCast);
      const arrival = '你来到浮灯洞。';
      f.reply(arrival, { scene: { changed: true, movedToLocationId: '浮灯洞', confidence: 0.95, evidenceQuote: arrival } });
      await say(f.engine, f.saveId, '我去浮灯洞。');
      await f.tick();
      expect(f.engine.state(f.saveId).scene).toMatchObject({ locationId: place, region: 'dongcang', npcIds: [] });
      expect(f.calls.at(-1)?.messages).toContain(place);
      f.rulings.push(successful([{ op: 'scene.shift', locationId: grotto, subLocation: '回潮洞洞口' }]));
      f.reply('你站在回潮洞洞口。');
      const judged = await say(f.engine, f.saveId, '我再确认这份誓约。');
      expect(f.engine.state(f.saveId).scene).toMatchObject({ locationId: grotto, subLocation: '回潮洞洞口' });
      expect(f.read((db) => db.get('SELECT source FROM state_deltas WHERE node_id = ? AND op = ?', judged.userNodeId, 'scene.shift')))
        .toEqual({ source: 'judge' });
    } finally { f.close(); }
  });

  it('does not turn matching narrator prose into a state write when the frozen verdict rejects it', async () => {
    const f = fixture();
    try {
      f.reply(arrival, { scene: scene() });
      const turn = await say(f.engine, f.saveId, '我要立下这份誓约。');
      expect(f.engine.getVerdict(turn.userNodeId)?.ruling.verdict).toBe('reject');
      await f.tick();
      expect(f.engine.state(f.saveId).scene.locationId).toBe(city);
      expect(f.actor(angler)).toBeUndefined();
      expect(f.engine.inspector(turn.turnId)?.uncertainties).toContainEqual(expect.objectContaining({
        code: 'extraction_item_dropped', refs: ['scene:verdict_does_not_allow_delta'],
      }));
    } finally { f.close(); }
  });

  it('uses the conservative time rule when the router has no extractor binding', async () => {
    const f = fixture(false);
    try {
      f.reply(elapsed);
      await say(f.engine, f.saveId, '我等待两个时辰。');
      await f.tick();
      expect(f.calls).toEqual([]);
      expect(f.engine.state(f.saveId).clock.shichen).toBe(2);
    } finally { f.close(); }
  });

  it('carries the replayed cast and sub-location across an ordinary v4 season baseline', async () => {
    const f = fixture();
    try {
      f.reply(withLin, { scene: scene(withLin, ['林霁川']) });
      await say(f.engine, f.saveId);
      await f.tick();
      const stage = f.engine.state(f.saveId).scene;
      expect(stage).toMatchObject({ locationId: lake, subLocation: bridge, companions: [lin], npcIds: [angler, lin] });
      const job = await f.engine.advance(f.saveId);
      if (!('jobId' in job)) throw new Error(job.reason);
      expect(await f.engine.waitForSeasonJob(f.saveId, job.jobId)).toBe('committed');
      f.reopen();
      expect(f.engine.state(f.saveId)).toMatchObject({ clock: { seasonIndex: 1 }, scene: stage });
      expect(f.read((db) => readDatabaseVersion(db, 'save'))).toBe(SAVE_SCHEMA_VERSION);
    } finally { f.close(); }
  });

  it('honors a custom delay and flushes the exact previous output before preparing a fast follow-up', async () => {
    const extracted: string[] = [];
    const f = s5({ extractionDelayMs: 1_250, extractor: ({ nodeId }) => {
      extracted.push(nodeId);
      return { deltas: [{ op: 'time.advance', shichen: 1 }] };
    } });
    try {
      const saveId = f.save();
      const a = await say(f.engine, saveId);
      expect(f.raw(saveId, (db) => db.get('SELECT due_ms FROM response_effects WHERE node_id = ?', a.nodeId)))
        .toEqual({ due_ms: f.clock.now() + 1_250 });
      await f.clock.elapse(1_249);
      expect(extracted).toEqual([]);
      const b = await say(f.engine, saveId, '我看一眼天色。');
      expect(extracted).toEqual([a.nodeId]);
      expect(f.engine.state(saveId).clock.shichen).toBe(1);
      await f.clock.elapse(1_250);
      expect(extracted).toEqual([a.nodeId, b.nodeId]);
    } finally { f.cleanup(); }
  });
});
