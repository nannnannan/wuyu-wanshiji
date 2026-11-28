import { describe, expect, it } from 'vitest';
import { advanceArc } from '../apps/server/src/domain/world/arcs.ts';
import { newsArrival, regionHops, visibleNews } from '../apps/server/src/domain/world/news.ts';
import type { News } from '../apps/server/src/domain/world/news.ts';
import { npcId, stamp } from './helpers.ts';
import { deferred, ferry, say } from './s5-fixture.ts';
import { c5, north, northActor, prompt, spin, western } from './c5-fixture.ts';

const item = (fields: Partial<News> = {}): News => ({
  id: 'news-1', seasonIndex: 4, originScope: 'location:' + ferry, originRegion: 'dongcang', scope: 'world',
  importance: 'A', publicText: '东苍新消息', omenText: null, minRealmRank: 0, ...fields,
});
const observer = (region: string, rank = 0, ids = ['player']) => ({ region, realmRank: rank, ids });
const known = (entry: News, region: string, now: number) => visibleNews([entry], observer(region), now);

describe('C5 news transport is a pure region-graph function', () => {
  it('delivers same-region news now, adjacent news after one season, and opposite news after two', () => {
    const news = item();
    expect(['dongcang', 'beihai', 'xihuang'].map((region) => newsArrival(news, region))).toEqual([4, 5, 6]);
    expect(regionHops('dongcang', 'waihai')).toBe(1);
    expect(known(news, 'dongcang', 4)).toHaveLength(1);
    expect(known(news, 'beihai', 4)).toHaveLength(0);
    expect(known(news, 'beihai', 5)).toHaveLength(1);
    expect(known(news, 'xihuang', 5)).toHaveLength(0);
    expect(known(news, 'xihuang', 6)).toHaveLength(1);
    expect(regionHops('dongcang', 'zhongtian')).toBe(Infinity);
    expect(newsArrival(news, 'zhongtian')).toBe(6);
    expect(known(news, 'dongcang', 3)).toHaveLength(0);
  });

  it('makes local announcements available throughout their own region but not to outside regions without delivery', () => {
    const news = item({ scope: 'local' });
    expect(visibleNews([news], observer('dongcang', 0, ['location:other-city']), 4)).toHaveLength(1);
    expect(known(news, 'beihai', 100)).toHaveLength(0);
    expect(visibleNews([news], observer('beihai', 0, ['npc:b']), 4, [
      { newsId: news.id, observer: 'npc:b', via: 'jade', seasonIndex: 4 },
    ])).toHaveLength(1);
  });

  it('gives under-ranked observers only the omen even with a receipt, and ignores future receipts and news', () => {
    const news = item({ originRegion: 'zhongtian', scope: 'zhongtian', omenText: '北天有一点金光', publicText: '不能提前看见的仙界全文',
      minRealmRank: 9 });
    const receipt = { newsId: news.id, observer: 'player', via: 'jade', seasonIndex: 4 };
    expect(visibleNews([news], observer('dongcang'), 6)).toEqual([{ newsId: news.id, text: news.omenText }]);
    expect(visibleNews([news], observer('dongcang'), 4, [receipt])).toEqual([{ newsId: news.id, text: news.omenText }]);
    expect(visibleNews([news], observer('dongcang', 9), 4, [receipt])).toEqual([{ newsId: news.id, text: news.publicText }]);
    expect(visibleNews([news], observer('dongcang', 9), 3, [receipt])).toEqual([]);
    expect(visibleNews([news], observer('dongcang', 9), 4, [{ ...receipt, seasonIndex: 5 }])).toEqual([]);
    expect(visibleNews([{ ...news, omenText: null }], observer('dongcang'), 6)).toEqual([]);
  });
});

function seedNews(f: ReturnType<typeof c5>, entries: readonly News[]) {
  f.raw((db) => {
    for (const n of entries) db.run(`INSERT INTO news_ledger(id,season_index,origin_scope,origin_region,scope,importance,
      public_text,omen_text,min_realm_rank,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`, n.id, n.seasonIndex,
    n.originScope, n.originRegion, n.scope, n.importance, n.publicText, n.omenText, n.minRealmRank, stamp);
  });
}
const across: News = item({ id: 'from-north', originScope: 'location:' + north, originRegion: 'beihai', seasonIndex: 0, publicText: '北海纸伞的船期已改。' });
const westernOnly = item({ id: 'western-only', originScope: 'location:' + western, originRegion: 'xihuang', seasonIndex: 0,
  publicText: '西境另一封信，本季尚未抵达北海。' });
const home = item({ id: 'local-home', seasonIndex: 0, scope: 'local', publicText: '东苍渡口的码头已开。' });
function seedRelation(f: ReturnType<typeof c5>, advances: number) {
  const resolved = { id: northActor, loreId: northActor, kind: 'core_npc', name: '北海的纸伞客', activeCircle: true, updatedAt: stamp, updatedSeq: null,
    state: { realm: 'lianqi', realmPhase: 'early', obsession: '守潮', mood: '澄明', items: [], lifespanYears: 80, locationId: north } };
  f.raw((db) => {
    for (let step = 0; step < advances; step++) db.run(`INSERT INTO state_deltas(node_id,season_index,source,op,payload_json,created_at,resolved_json)
        VALUES (?,0,'judge','relation.step',?,?,?)`, f.root,
      JSON.stringify({ op: 'relation.step', a: 'player', b: northActor, dir: 1, why: '离线关系阶段夹具' }),
      stamp, step === 0 ? JSON.stringify([resolved]) : null);
  });
}

describe('C5 jade receipts and NPC location knowledge', () => {
  it.each([['xindong', 5, false], ['qingxin', 6, true], ['daolv', 7, true]] as const)(
    'companion at %s makes only the authorized region news travel immediately',
    async (_stage, steps, receives) => {
      const f = c5({ stub: (call, base) => call.role === 'npc_companion' ? { text: '还记得茶吗？' + across.publicText } : base });
      try {
        seedRelation(f, steps);
        seedNews(f, [across, westernOnly, home]);
        const jade = await f.engine.generateCompanion(f.saveId, { npcId: northActor, threadId: 'paper-umbrella' });
        expect(jade.content.includes(across.publicText)).toBe(receives);
        const window = prompt(f.calls.find(({ role }) => role === 'npc_companion')!);
        expect(window).toContain(across.publicText);
        expect(window).not.toContain(westernOnly.publicText);
        expect(window).not.toContain(home.publicText);
        const receipts = f.raw((db) => db.all('SELECT news_id, observer, via, jade_id, season_index FROM news_receipts'));
        expect(receipts).toEqual(receives ? [{ news_id: 'from-north', observer: 'player', via: 'jade', jade_id: jade.id, season_index: 0 }] : []);
        await say(f.engine, f.saveId, '我在渡口听了一会。');
        const narration = prompt(f.calls.find(({ role }) => role === 'narrator')!);
        expect(narration.includes(across.publicText)).toBe(receives);
        expect(narration).toContain(home.publicText);
        expect(prompt(f.calls.find(({ role }) => role === 'steward.scene')!)).not.toContain(across.publicText);
      } finally { f.close(); }
    });

  it('routes both NPC windows by their own location, not the player and not the player’s private receipt', async () => {
    const f = c5({ config: { ambient: { enabled: false } } });
    try {
      f.addActivity(northActor, 'actor');
      seedNews(f, [across, westernOnly, home]);
      f.raw((db) => db.run("INSERT INTO news_receipts(news_id,observer,via,season_index) VALUES ('western-only','player','jade',0)"));
      f.engine.beginOnline(f.saveId);
      await spin();
      await f.clock.elapse(20);
      const east = prompt(f.calls.find(({ role, scope }) => role === 'npc_life' && scope === 'actor:' + npcId)!);
      const northern = prompt(f.calls.find(({ role, scope }) => role === 'npc_life' && scope === 'actor:' + northActor)!);
      expect(east).toContain(home.publicText);
      expect(east).not.toContain(across.publicText);
      expect(northern).toContain(across.publicText);
      for (const text of [east, northern]) expect(text).not.toContain(westernOnly.publicText);
    } finally { f.close(); }
  });

  it('rechecks the relation at commit and withholds a rumor if it cooled during the model call', async () => {
    const allow = deferred();
    const f = c5({ stub: async (call, base) => {
      if (call.role !== 'npc_companion') return base;
      await allow.promise;
      return { text: '记得喝茶。' + across.publicText };
    } });
    try {
      seedRelation(f, 6);
      seedNews(f, [across]);
      const pending = f.engine.generateCompanion(f.saveId, { npcId: northActor, threadId: 'cooled' });
      await spin();
      expect(prompt(f.calls.find(({ role }) => role === 'npc_companion')!)).toContain('所在地已到达新闻：' + across.publicText);
      f.raw((db) => db.run(`INSERT INTO state_deltas(node_id,season_index,source,op,payload_json,created_at)
        VALUES (?,0,'judge','relation.step',?,?)`, f.root,
      JSON.stringify({ op: 'relation.step', a: 'player', b: northActor, dir: -1, why: '关系微冷' }), stamp));
      allow.resolve();
      expect((await pending).content).toBe('记得喝茶。');
      expect(f.engine.listJade(f.saveId, 'cooled')[0]?.content).toBe('记得喝茶。');
      expect(f.raw((db) => db.get('SELECT count(*) AS n FROM news_receipts')?.n)).toBe(0);
    } finally { allow.resolve(); f.close(); }
  });
});

describe('C5 blind fortune arcs', () => {
  const id = 'fortune-letter';
  const clue = '茶盏下面压着一片银色芦叶。';
  const draft = { id, sourceRef: 'private-origin-reference', clues: [clue] };
  const fixture = () => c5({ stub(call, base) {
    return call.role === 'probe.undercurrent' && prompt(call).includes(id)
      ? { json: { hint: null, sourceIds: [], unlockSuggest: [], arcClues: [{ arcId: id, clue }, { arcId: 'unknown', clue: '伪造线索' }] } } : base;
  } });
  const arc = (f: ReturnType<typeof fixture>) => f.raw((db) => db.get('SELECT status, stage, ignored_count FROM fortune_arcs WHERE id = ?', id));

  it('never expires across thousands of seasons without an actual interaction', async () => {
    const f = fixture();
    try {
      f.engine.openFortuneArc(f.saveId, draft);
      f.engine.openFortuneArc(f.saveId, draft);
      expect(arc(f)).toEqual({ status: 'latent', stage: 0, ignored_count: 0 });
      f.engine.dial(f.saveId, 4_000);
      expect(f.engine.getState(f.saveId).clock.seasonIndex).toBe(4_000);
      expect(arc(f)).toEqual({ status: 'latent', stage: 0, ignored_count: 0 });
      await say(f.engine, f.saveId, '我想看清茶盏。');
      expect(arc(f)).toMatchObject({ status: 'noticed' });
      f.engine.dial(f.saveId, 500);
      expect(arc(f)).toEqual({ status: 'noticed', stage: 0, ignored_count: 0 });
    } finally { f.close(); }
  });

  it('counts three distinct unanswered briefings, sleeps without punishment, and clears the count on waking', async () => {
    const f = fixture();
    try {
      f.engine.openFortuneArc(f.saveId, draft);
      await say(f.engine, f.saveId, '我走到茶桌旁。');
      expect(arc(f)).toEqual({ status: 'noticed', stage: 0, ignored_count: 0 });
      for (let ignore = 1; ignore <= 3; ignore++) {
        await say(f.engine, f.saveId, '我只伸手擦窗。');
        expect(arc(f)).toMatchObject({ status: ignore < 3 ? 'noticed' : 'dormant', ignored_count: ignore });
      }
      expect(f.engine.getState(f.saveId).player).toMatchObject({ realm: 'lianqi', items: [], mood: '澄明' });
      const response = await f.engine.createTurn(f.saveId, { headNodeId: f.engine.getSave(f.saveId).activeHead!,
        input: '我回头再看那片芦叶。', arcResponses: [id] });
      await f.engine.waitForTurn(response.turnId);
      expect(arc(f)).toEqual({ status: 'noticed', stage: 0, ignored_count: 0 });
      await say(f.engine, f.saveId, clue + '我把它拾起来。');
      expect(arc(f)).toEqual({ status: 'active', stage: 1, ignored_count: 0 });
      f.engine.resolveFortuneArc(f.saveId, id);
      expect(arc(f)).toEqual({ status: 'resolved', stage: 2, ignored_count: 0 });
    } finally { f.close(); }
  });

  it('does not count a repeat view of the same frozen brief as another ignored presentation', async () => {
    const f = fixture();
    try {
      f.engine.openFortuneArc(f.saveId, draft);
      const first = await say(f.engine, f.saveId, '我握住茶盏。');
      await say(f.engine, f.saveId, '我去看花。');
      expect(arc(f)?.ignored_count).toBe(1);
      f.engine.switchBranch(f.saveId, first.nodeId);
      await say(f.engine, f.saveId, '我替友人收伞。');
      expect(arc(f)?.ignored_count).toBe(1);
    } finally { f.close(); }
  });

  it('does not expose internal stage names, raw source refs or fake arc IDs in the real HTTP response', async () => {
    const f = fixture();
    try {
      f.engine.openFortuneArc(f.saveId, draft);
      const get = () => f.http().request('/api/saves/' + f.saveId + '/state');
      expect((await (await get()).json()).fortuneArcs).toBeUndefined(); // hidden while latent
      await say(f.engine, f.saveId, '我走向茶棚。');
      const blind = await get();
      expect(blind.status).toBe(200);
      const state = await blind.json();
      expect(state.fortuneArcs).toEqual([{ id, clues: [clue] }]);
      expect(JSON.stringify(state)).not.toMatch(/noticed|sourceRef|private-origin-reference|伪造线索/u);
      f.engine.setArcVisibility(f.saveId, 'transparent');
      expect((await (await get()).json()).fortuneArcs).toEqual([{ id, clues: [clue], status: 'noticed', stage: 0 }]);
    } finally { f.close(); }
  });

  it('leaves resolved arcs unchanged and does not turn ignored latent clues into failures', () => {
    const raw = { ...draft, status: 'latent' as const, ignoredCount: 0, stage: 0, createdSeason: 0 };
    expect(advanceArc(raw, 'ignore')).toBe(raw);
    const resolved = { ...raw, status: 'resolved' as const, stage: 2 };
    expect(advanceArc(resolved, 'wake')).toBe(resolved);
    expect(advanceArc(resolved, 'ignore')).toBe(resolved);
  });

  it('counts ignored presentations cumulatively, even if another turn responds before the arc sleeps', () => {
    const raw = { ...draft, status: 'noticed' as const, ignoredCount: 0, stage: 0, createdSeason: 0 };
    const response = advanceArc(advanceArc(raw, 'ignore'), 'respond');
    expect(response).toMatchObject({ status: 'active', stage: 1, ignoredCount: 1 });
    const asleep = advanceArc(advanceArc(response, 'ignore'), 'ignore');
    expect(asleep).toMatchObject({ status: 'dormant', ignoredCount: 3 });
    expect(advanceArc(asleep, 'wake')).toMatchObject({ status: 'noticed', ignoredCount: 0 });
  });
});
