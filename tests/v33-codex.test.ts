import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createRuntime } from '../apps/server/src/api/index.ts';
import { publishSeedBundle, seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import { openReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import { CodexDetailSchema, CodexListSchema } from '../packages/shared/src/index.ts';
import { c5, spin } from './c5-fixture.ts';
import { rumor } from './context-fixture.ts';
import { makeBundle, npcId, privateText, tempDirectory } from './helpers.ts';
import { ferry, finished, grove, plainItem, rareItem, s5, say } from './s5-fixture.ts';
import { character, decoded, json, rejected } from './s6-fixture.ts';

const listRoute = 'GET /api/saves/:id/codex';
const detailRoute = 'GET /api/saves/:id/codex/:loreId';

async function fixture() {
  const tmp = tempDirectory();
  const file = join(tmp.path, 'world_master.db');
  const world = makeBundle();
  for (const row of world.entries) {
    if (row.category === 'npc_core') {
      row.summary_compact = '旧渡茶客，倾心后与你共赴年约。';
      row.body_json.appearance = '青衣，第三阶段才会佩上新簪。';
    }
    if (row.category === 'location_city') {
      row.content_core = '浅水处有停船的**石桥**（`[[ref:WY-V12-LEX-003]]`）。';
    }
  }
  world.entries.push(
    rumor('rumor.beihai.tide', '冰潮', { region: 'beihai', summary_compact: '只有北海冬季的暖廊里传唱的旧歌。' }),
    rumor('rumor.testing.high', '境界封存', { realm_visibility: 7 }),
    rumor('rumor.testing.private', '后台用纸', { profiles: 'tiandao_judge' }),
    rumor('rumor.testing.leak', '危险抄本', { summary_compact: '旧抄本误载了' + privateText + '的全文。' }),
    rumor('rumor.testing.hidden', '退役抄本', { status: 'deprecated' }),
  );
  world.lore_relations.push({ src: ferry, dst: 'rumor.beihai.tide', rel: 'located_in' },
    { src: ferry, dst: 'rumor.testing.private', rel: 'located_in' });
  seedWorldMaster(file, world);
  const fetch = vi.fn(async () => { throw new Error('Reading the codex must never call a model'); });
  const runtime = createRuntime({ dataDirectory: tmp.path, dev: false, fetch });
  const { app } = runtime;
  const { saveId } = await decoded(await app.request('/api/saves', json('POST', {
    name: '临江', mode: 'formal', character: { ...character, startingLocationId: ferry },
  })), 'POST /api/saves');
  const url = '/api/saves/' + saveId + '/codex';
  return {
    ...runtime, file, url, fetch, saveId, saveFile: join(tmp.path, 'saves', 'save_' + saveId + '.db'),
    list: async (q = '') => decoded(await app.request(url + q), listRoute),
    detail: async (q: string) => decoded(await app.request(url + '/' + q), detailRoute),
    cleanup() { runtime.close(); tmp.cleanup(); },
  };
}

describe('V3.3 · 图鉴的玩家可见范围', () => {
  it('shows the scene first, paginates and filters public cards without touching the save or the network', async () => {
    const f = await fixture();
    const reader = openReadonlyDb(f.saveFile);
    try {
      const version = reader.get('PRAGMA data_version');
      const seen = await f.list();
      expect(seen).toMatchObject({ scope: 'seen', page: 1, pageSize: 24, total: 2, seenCount: 2, publicCount: 3 });
      expect(seen.items.map(c => c.id)).toEqual([ferry, npcId]);
      expect(seen.items.every(c => c.seen && c.source === 'master')).toBe(true);
      expect((await f.list('?scope=all&pageSize=1&page=3')).items).toEqual([
        expect.objectContaining({ id: 'rumor.beihai.tide', seen: false }),
      ]);
      expect((await f.list('?scope=all&pageSize=2&page=3')).items).toEqual([]);
      const byRegion = await f.list('?scope=all&region=beihai');
      expect(byRegion).toMatchObject({ total: 1, seenCount: 2, publicCount: 3, categories: [{ category: 'rumor_lore', count: 1 }] });
      expect(byRegion.regions).toEqual([{ region: 'dongcang', count: 2 }, { region: 'beihai', count: 1 }]);
      expect((await f.list('?q=冰潮')).total).toBe(0);
      expect((await f.list('?scope=all&q=暖%20廊')).total).toBe(1);
      expect((await f.list('?scope=all&category=rumor_lore&region=dongcang')).total).toBe(0);
      expect((await f.list('?scope=all&q=%25')).total).toBe(0);
      expect(f.fetch).not.toHaveBeenCalled();
      expect(reader.get('PRAGMA data_version')).toEqual(version);
    } finally { reader.close(); f.cleanup(); }
  });

  it('never exposes future characterization, secrets, inaccessible links or their matches and counts', async () => {
    const f = await fixture();
    try {
      const here = await f.detail(ferry);
      expect(here.content).toBe('浅水处有停船的石桥。');
      expect(here.seenReasons).toContain('当前落脚处');
      expect(here.related.map(r => r.id)).toEqual([npcId]);
      const allHere = await f.detail(ferry + '?scope=all');
      expect(allHere.related.map(r => r.id)).toEqual([npcId, 'rumor.beihai.tide']);
      const actor = await f.detail(npcId);
      expect(actor.content).toBe('青衣。');
      expect(actor.summary).toBe('旧渡茶客。');
      expect(JSON.stringify([here, allHere, actor])).not.toMatch(/雪匣未开旧事|玲珑塔|问清一桩故人心愿|content_secret|body_json|secret_gate|affinity|后台用纸|倾心后|第三阶段|新簪|LEX-003/u);
      await rejected(await f.app.request(f.url + '/rumor.beihai.tide'), 404, 'NOT_FOUND');
      expect((await f.detail('rumor.beihai.tide?scope=all')).seen).toBe(false);
      for (const id of ['high', 'leak', 'private', 'hidden', 'missing']) {
        await rejected(await f.app.request(f.url + '/rumor.testing.' + id + '?scope=all'), 404, 'NOT_FOUND');
      }
      for (const q of [privateText, '后台用纸', '境界封存', '危险抄本', '退役抄本', '玲珑塔', '故人心愿', '青渡', '倾心后', '新簪', '共赴年约', 'LEX-003']) {
        expect(await f.list('?scope=all&q=' + encodeURIComponent(q))).toMatchObject({ total: 0, categories: [], regions: [], items: [] });
      }
      expect(CodexDetailSchema.safeParse({ ...here, body_json: {} }).success).toBe(false);
      expect(CodexListSchema.safeParse({ ...await f.list(), secret: privateText }).success).toBe(false);
    } finally { f.cleanup(); }
  });

  it('rejects malformed filters and duplicate fields, including on the detail and production HTTP paths', async () => {
    const f = await fixture();
    try {
      for (const query of ['?scope=debug', '?scope=all&scope=seen', '?category=bad', '?region=other', '?page=0', '?pageSize=61',
        '?page=1.5', '?pageSize=1e1', '?q=%00', '?q=' + '长'.repeat(121), '?head=stale', '/' + ferry + '?q=extra']) {
        await rejected(await f.app.request(f.url + query), 400, 'INVALID_REQUEST');
      }
      await rejected(await f.app.request('/api/saves/missing/codex'), 404, 'NOT_FOUND');
      await rejected(await f.app.request(f.url, { headers: { origin: 'https://other.invalid' } }), 403, 'CROSS_ORIGIN');
    } finally { f.cleanup(); }
  });

  it('rebuilds only the catalog when the world revision changes', async () => {
    const f = await fixture();
    try {
      expect((await f.list('?scope=all&q=芦苇灯笼')).total).toBe(0);
      const writer = openWritableDb(f.file);
      try {
        publishSeedBundle(writer, { entries: [rumor('rumor.testing.updated', '芦苇灯笼')], lore_relations: [], canon_facts: [] });
      } finally { writer.close(); }
      expect((await f.list('?scope=all&q=芦苇灯笼')).items[0]?.id).toBe('rumor.testing.updated');
      expect(f.fetch).not.toHaveBeenCalled();
    } finally { f.cleanup(); }
  });

  it('invalidates cached pages, direct details and links when visibility changes without a new story node', async () => {
    const f = await fixture();
    const db = openWritableDb(f.saveFile);
    try {
      const initial = await f.list('?scope=all');
      const changeRealm = (realm: string) =>
        db.run("UPDATE entities SET state_json=json_set(state_json,'$.realm',?) WHERE id='player'", realm);
      changeRealm('dacheng');
      expect((await f.detail('rumor.testing.high?scope=all')).headNodeId).toBe(initial.headNodeId);
      changeRealm('lianqi');
      await rejected(await f.app.request(f.url + '/rumor.testing.high?scope=all'), 404, 'NOT_FOUND');
      db.run("INSERT INTO world_overlay(lore_id,field,value,since_season_index,source) VALUES (?, 'status','deprecated',0,'judge')", npcId);
      expect(await f.list('?scope=all')).toMatchObject({ headNodeId: initial.headNodeId, total: 2, seenCount: 1 });
      expect((await f.detail(ferry)).related).toEqual([]);
      await rejected(await f.app.request(f.url + '/' + npcId + '?scope=all'), 404, 'NOT_FOUND');
    } finally { db.close(); f.cleanup(); }
  });
});

describe('V3.3 · 图鉴跟随存档和分支', () => {
  it('counts only positive activations on the selected completed reply, never hidden, edited or sibling replies', async () => {
    const f = s5({ extractor: () => ({}) });
    try {
      const id = f.save('sandbox'), other = f.save('sandbox'), e = f.engine;
      const turn = await say(e, id);
      const alternative = await e.swipe(turn.nodeId);
      const altNode = await finished(e, alternative);
      // Give two independently selectable replies different frozen receipts.
      f.raw(id, db => {
        db.run('DELETE FROM turn_activations');
        db.run('INSERT INTO turn_activations VALUES (?,?,1),(?,?,0),(?,?,2)',
          turn.turnId, plainItem, turn.turnId, grove, alternative.turnId, rareItem);
      });
      const ids = (save = id) => e.codex(save).items.map(c => c.id);
      expect(ids()).toContain(plainItem);
      expect(ids()).not.toContain(rareItem);
      expect(ids()).not.toContain(grove);
      expect(ids(other)).not.toContain(plainItem);
      e.select(altNode);
      expect(ids()).toContain(rareItem);
      expect(ids()).not.toContain(plainItem);
      e.hide(altNode, true);
      expect(ids()).not.toContain(rareItem);
      e.hide(altNode, false);
      expect(ids()).toContain(rareItem);
      e.edit(altNode, '渡口的风停了，船夫把灯挂在竹篙上。');
      expect(ids()).not.toContain(rareItem);
      e.switchBranch(id, turn.nodeId);
      expect(ids()).toContain(plainItem);
      e.hide(turn.userNodeId, true);
      expect(ids()).not.toContain(plainItem);
      e.hide(turn.userNodeId, false);
      f.reopen();
      expect(f.engine.codex(id).items.map(row => row.id)).toContain(plainItem);
    } finally { f.cleanup(); }
  });

  it('shows a public scribe entry, invalidates it with its source and never revives deleted text via search', async () => {
    const quote = '兰舟把青蒲灯挂到渡口。';
    const f = c5({ extractor: () => ({}), stub(call, base) {
      if (call.role === 'narrator') return { text: quote + '灯罩上留着一小片新补过的蒲纸。' };
      if (call.role === 'lore_scribe') return { json: { newEntries: [{
        idHint: 'Green Lamp', category: 'treasure_artifact', title: '青蒲灯', region: 'dongcang',
        summary_compact: '渡口新添的灯。', content_core: '竹架罩一层蒲纸。', keys: ['青蒲灯'], quote, confidence: 0.9,
      }], updateEntries: [], overlays: [] } };
      return base;
    } });
    try {
      const id = f.saveId, e = f.engine;
      const turn = await say(e, id, '兰舟带来什么？');
      await spin(); await f.clock.elapse(5); await spin();
      const key = 'dyn.dongcang.green-lamp';
      expect(e.codexDetail(id, key)).toMatchObject({ source: 'dynamic', seen: true, content: '竹架罩一层蒲纸。' });
      e.hide(turn.nodeId, true);
      expect(e.codex(id, { scope: 'all', q: '青蒲灯' }).total).toBe(0);
      e.hide(turn.nodeId, false);
      expect(e.codex(id, { q: '青蒲灯' }).total).toBe(1);
      e.deleteDynamicLore(id, key);
      expect(e.codex(id, { scope: 'all', q: '青蒲灯' }).total).toBe(0);
    } finally { f.close(); }
  });
});
