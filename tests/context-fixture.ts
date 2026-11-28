import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { LoreIndex } from '../apps/server/src/domain/lore/read/index.ts';
import { openWorldMasterReadonly } from '../apps/server/src/infra/db/read/index.ts';
import { compileCleaning } from '../apps/server/src/context/render/index.ts';
import type { ContextRequest, PathNode, ReadSnapshot, SeedBundleInput } from '../packages/shared/src/index.ts';
import { stamp, tempDirectory } from './helpers.ts';

export type Rumor = Extract<SeedBundleInput['entries'][number], { category: 'rumor_lore' }>;
export function rumor(id: string, title: string, extra: Partial<Omit<Rumor, 'id' | 'category' | 'title'>> = {}): Rumor {
  return { id, title, category: 'rumor_lore', region: 'dongcang',
    keys: [{ key: title, kind: 'primary' }], summary_compact: '百字名片用于查阅，内容不作额外假定。',
    content_core: '仅有一条公开记录，日后可以再行核对。',
    body_json: { teller: '渡工', rumor: '茶棚传闻', certainty: 'unverified', hook: '换篙' }, ...extra };
}

function npc(id: string, title: string): SeedBundleInput['entries'][number] {
  return { ...rumor(id, title), category: 'npc_core', body_json: {
    appearance: '青衣', obsession: '候船', habit: '掌灯', tenderness: '热水', boundary: '不替答应',
    voice: ['坐。', '等一等。', '慢慢说。'], arc: '照看渡口',
  } };
}

export const secret = '雪痕旧契密文唯此处';
export const highCore = '九霄隐诀公开层但对炼气不可见';
export const deadCore = '仍活着，在前庭执剑当值';
export const npcIds = ['test.npc.a', 'test.npc.b', 'test.npc.c', 'test.npc.d', 'test.npc.e'];
export const location = 'test.loc';
export const faction = 'test.faction';
const binds = { activation: 'bound' } as const;
const keyGate = (logic: 'AND_ANY' | 'AND_ALL' | 'NOT_ANY' | 'NOT_ALL'): NonNullable<Rumor['match_json']> => ({
  secondary: { logic, keys: ['暖茶', '新伞'] },
});

export const goldenBundle: SeedBundleInput = {
  entries: [
    rumor('test.constant', '天理', { activation: 'constant', region: 'global', priority: 50, importance: 'S' }),
    { ...rumor(location, '水寨'), category: 'location_city', body_json: {
      landscape: '水面', landmarks: ['桥头'], livelihoods: ['摆渡'], hospitality: '送茶',
    } },
    { ...rumor(faction, '月门', { ...binds, content_core: deadCore }), category: 'sect_force', body_json: {
      mandate: '渡河', practice: '守岸', customs: ['热茶'], boundary: '不改官路',
    } },
    ...npcIds.map((id, i) => npc(id, ['长青', '青兰', '辛芷', '边舟', '春罗'][i]!)),
    rumor('test.bound_npc', '渡时', { ...binds, bind_json: { npcs: [npcIds[0]!] } }),
    rumor('test.bound_location', '桥规', { ...binds, bind_json: { locations: [location] } }),
    rumor('test.bound_season', '春粥', { ...binds, bind_json: { seasons: [0] } }),
    rumor('test.bound_term', '节灯', { ...binds, bind_json: { solarTerms: [1] } }),
    rumor('test.bound_event', '水灯', { ...binds, bind_json: { events: ['test.event.id'] } }),
    rumor('test.bound_faction', '宗课', { ...binds, bind_json: { factions: [faction] } }),
    rumor('test.two', '寒灯', { keys: [{ key: '寒灯', kind: 'primary' }, { key: '夜盏', kind: 'alias' }] }),
    rumor('test.three', '聚气丹'),
    rumor('test.regex', '雨声', { keys: [{ key: '(?:轻雨|细雪)落', kind: 'regex' }] }),
    rumor('test.fts', '收音', { content_core: '内含极罕见的无声铃原理。' }),
    rumor('test.rel_root', '药炉', { priority: 75 }),
    rumor('test.rel_target', '泉线', { priority: 0 }),
    rumor('test.rel_second', '井绳'),
    rumor('test.and_any', '引露', { match_json: keyGate('AND_ANY') }),
    rumor('test.and_all', '引水', { match_json: keyGate('AND_ALL') }),
    rumor('test.not_any', '熬汤', { match_json: keyGate('NOT_ANY') }),
    rumor('test.not_all', '煮雪', { match_json: keyGate('NOT_ALL') }),
    rumor('test.speaker', '满仓', { match_json: { speaker: 'npc' } }),
    rumor('test.shallow', '盐末', { match_json: { scanDepth: 0, speaker: 'player' } }),
    rumor('test.dep', '纸鹤', { status: 'deprecated' }),
    rumor('test.foreign', '玄塔', { region: 'xihuang', keys: [{ key: '玄塔', kind: 'primary' }, { key: '边楼', kind: 'alias' }] }),
    rumor('test.high', '天秘', { realm_visibility: 7, content_core: highCore }),
    rumor('test.secret', '玻盏', { content_secret: secret, secret_gate: { flags: ['unlock_trial'], relationMin: 'jiaoxin', profiles: ['narrator'] } }),
    rumor('test.profile', '密章', { profiles: 'tiandao_judge' }),
    rumor('test.flavor', '市谣', { flavor_prob: 50 }),
    rumor('test.sticky', '新沙', { timed_json: { stickyTurns: 2 } }),
    rumor('test.cool_turn', '潮楼', { timed_json: { cooldownTurns: 2 } }),
    rumor('test.delay', '白伞', { timed_json: { delayTurns: 2 } }),
    rumor('test.cool_season', '雁潮', { timed_json: { cooldownSeasons: 2 } }),
    rumor('test.rec_root', '启卷', { content_core: '见梧桥、古窗、木印、铜瓮。' }),
    rumor('test.rec_first', '梧桥', { recursion: 'delay_l1', content_core: '窗下有灰土。' }),
    rumor('test.rec_late', '古窗', { recursion: 'delay_l2', content_core: '第三步才到银针。' }),
    rumor('test.rec_stop', '木印', { recursion: 'no_further', content_core: '不可从这里找到松墨。' }),
    rumor('test.rec_block', '铜瓮', { recursion: 'non_recursable' }),
    rumor('test.rec_l2', '灰土'),
    rumor('test.rec_l3', '银针'),
    rumor('test.rec_hidden_child', '松墨'),
    rumor('test.group_a', '朝雨', { keys: [{ key: '窗雨', kind: 'primary' }], priority: 100, group_key: 'weather' }),
    rumor('test.group_b', '暮雨', { keys: [{ key: '窗雨', kind: 'primary' }], priority: 1, group_key: 'weather',
      group_override: true, group_priority: 5 }),
    rumor('test.group_c', '晚潮', { keys: [{ key: '看潮', kind: 'primary' }], group_key: 'tide', group_weight: 1 }),
    rumor('test.group_d', '晨潮', { keys: [{ key: '看潮', kind: 'primary' }], group_key: 'tide', group_weight: 9 }),
    rumor('test.group_hi', '朝树', { keys: [{ key: '听叶', kind: 'primary' }], priority: 100, group_key: 'leaves' }),
    rumor('test.group_lo', '暮树', { keys: [{ key: '听叶', kind: 'primary' }], priority: 1, group_key: 'leaves' }),
    rumor('test.shadow', '古瓶', { content_core: '母库旧本只谈三孔瓶的做法。' }),
    rumor('test.dead', '旧掌柜', { content_core: deadCore }),
    rumor('test.vec', '静水', { activation: 'vector_only' }),
  ],
  lore_relations: [
    { src: 'test.rel_root', dst: 'test.rel_target', rel: 'located_in', weight: 0.5 },
    { src: 'test.rel_target', dst: 'test.rel_second', rel: 'guards' },
  ],
  canon_facts: [{ entry_id: 'test.high', subject: 'test.high', predicate: 'knows', object: highCore }],
};

export function openFixture(bundle = goldenBundle, options?: ConstructorParameters<typeof LoreIndex>[1]) {
  const tmp = tempDirectory();
  const file = join(tmp.path, 'world_master.db');
  try {
    seedWorldMaster(file, bundle);
    const db = openWorldMasterReadonly(file);
    try {
      const index = new LoreIndex(db, options);
      return { file, index, db, view: index.view(), close: () => { db.close(); tmp.cleanup(); } };
    } catch (error) {
      db.close();
      throw error;
    }
  } catch (error) {
    tmp.cleanup();
    throw error;
  }
}

export function makeSnap(revision: number, changes: Partial<ReadSnapshot> = {}): ReadSnapshot {
  return { headNodeId: 'empty', loreRevision: revision, flags: {}, messages: [], state: {
    clock: { eraName: '星历', year: 1, season: 0, seasonIndex: 4, dayInSeason: 2, shichen: 5,
      solarTerm: 1, updatedAt: stamp, lastAdvanceLocalDay: null },
    scene: { locationId: null, region: 'dongcang', npcIds: [] },
    player: { realm: 'lianqi', realmPhase: 'early', mood: '澄明', obsession: '等待归舟', lifespanYears: 20, locationId: null, items: [] },
    relations: [],
  }, ...changes };
}

export function makeReq(snap: ReadSnapshot, input: string, changes: Partial<ContextRequest> = {}): ContextRequest {
  return { saveId: 'test-save', headNodeId: snap.headNodeId, seed: 57, input, profile: 'narrator', genType: 'normal', ...changes };
}

export function pathTurns(turns: number, seasonIndex = 3): PathNode[] {
  return Array.from({ length: turns }, (_v, i) => [
    { id: 'u' + (i + 1), role: 'user', speaker: 'player', contentCanon: '玩家原话' + (i + 1), summary: null, seasonIndex } as const,
    { id: 'a' + (i + 1), role: 'narrator', speaker: npcIds[i % npcIds.length]!, contentCanon: '旁白原话' + (i + 1),
      summary: null, seasonIndex } as const,
  ]).flat();
}

export function readContent(name: string): unknown {
  return JSON.parse(readFileSync(new URL('../content/' + name, import.meta.url), 'utf8')) as unknown;
}
export function defaultCleaner() {
  return compileCleaning(readContent('cleaning-rules.json'), readContent('banned-words.json'));
}
