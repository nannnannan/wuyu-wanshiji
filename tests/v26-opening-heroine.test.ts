import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROLE_POSITIONS } from '../packages/shared/src/index.ts';
import type { SeedBundleInput } from '../packages/shared/src/index.ts';
import { createRuntime } from '../apps/server/src/api/index.ts';
import type { RuntimeOptions } from '../apps/server/src/api/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import {
  buildOpeningOptions, composeCuratedOpening, FEATURED_HEROINE_CATALOG, OPENING_BANNED_PHRASES,
  resolveOpeningHeroine, validateOpeningProse,
} from '../apps/server/src/domain/opening/index.ts';
import { replayLeakGuard } from '../apps/server/src/engine/pipeline/index.ts';
import { writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { openWorldMasterReadonly } from '../apps/server/src/infra/db/read/index.ts';
import { openingWorld } from './opening-world.ts';
import type { ModelFetch } from '../apps/server/src/infra/router/index.ts';
import { stamp, tempDirectory } from './helpers.ts';
import {
  decoded, fixtureChat, fixtureUrl, frontModelJson, json, modelJson, prose, rejected, turnEvents,
} from './s6-fixture.ts';

const clock = { now: () => Date.parse(stamp) };
const SECRET_LOC_PHRASE = '冰阶地脉下封存着太古玄武残印真名';
const SECRET_HEROINE_PHRASE = '左袖暗格藏有先师临终托付的孤本寒星剑契';
const STAGE_2_3_PHRASE = '与你结为生死道侣后彻夜为你温茶塞被角';

const EARLY_INTIMACY_OR_SPOILER_RE = /心上人|意中人|情敌|吃醋|飞醋|合葬|新婚|求娶|求偶|道侣|定情|倾心(?![阙阁])|心悦|怀里|被角|内袖|枕边|同睡|双修|偷亲|夫君|娘子|贤婿|护夫|假道侣|实为|实则|实乃|背地|私下|暗中|掉马|伪装|假装|地下赌坊|暗卫|细作|密探|第二阶段|第三阶段/u;

function assertCleanProse(text: string) {
  expect(text).not.toContain('——');
  expect(text).not.toContain('—');
  expect(text).not.toContain('--');
  expect(text).not.toContain(SECRET_LOC_PHRASE);
  expect(text).not.toContain(SECRET_HEROINE_PHRASE);
  expect(text).not.toContain(STAGE_2_3_PHRASE);
  expect(validateOpeningProse(text)).toEqual({ ok: true, reasons: [] });
  for (const banned of OPENING_BANNED_PHRASES) {
    expect(text).not.toContain(banned);
  }
}

function buildHeroineFixture() {
  const dir = tempDirectory();
  const file = join(dir.path, 'world_master.db');

  const entries: SeedBundleInput['entries'] = [
    {
      category: 'location_city',
      id: 'loc.dongcang.baihong_city',
      region: 'dongcang',
      title: '白虹城',
      importance: 'S',
      summary_compact: '青冥剑域铸剑名城，十里落剑入城，东街百炼铁声与西巷灵茶清香相映。',
      content_core: '白虹城街市清朗，茶烟袅袅，严守落剑息争与待客旧规。',
      body_json: {
        landscape: '清溪穿东街石渠而过，淬火水雾混着雨前茶香',
        landmarks: ['南楼茶席', '百炼坊'],
        livelihoods: ['铸剑', '灵茶'],
        hospitality: '十里落剑入城，远客皆可饮热茶歇脚',
      },
      keys: [{ key: '白虹城', kind: 'primary' }],
      content_secret: SECRET_LOC_PHRASE,
      secret_gate: { flags: ['secret_open.baihong'] },
    },
    {
      category: 'location_city',
      id: 'loc.xihuang.yaoguang_tianchi_cheng',
      region: 'xihuang',
      title: '瑶光天池城',
      importance: 'S',
      summary_compact: '大漠腹地碧蓝天池绿洲名城，汇袖中摸价驼市与古酒坊。',
      content_core: '瑶光天池城水波清润，商旅往来守共水古礼。',
      body_json: {
        landscape: '红石穹顶与胡杨长堤映在碧蓝天池水面',
        landmarks: ['天池长堤'],
        livelihoods: ['驼市行商'],
        hospitality: '共水不争，茶锅常沸',
      },
      keys: [{ key: '瑶光天池城', kind: 'primary' }],
      content_secret: null,
    },
    {
      category: 'location_city',
      id: 'loc.nanman.jiuge_song_city',
      region: 'nanman',
      title: '九歌歌城',
      importance: 'S',
      summary_compact: '九歌灵渊碧潭畔依崖层叠的吊脚云城，以歌会友。',
      content_core: '九歌歌城流泉成调，花街早摊飘着甜米酒清香。',
      body_json: {
        landscape: '吊脚木楼悬着银铃与蜡染云锦',
        landmarks: ['临水花街'],
        livelihoods: ['采风制琴'],
        hospitality: '入城卸兵，以歌待客',
      },
      keys: [{ key: '九歌歌城', kind: 'primary' }],
      content_secret: null,
    },
    {
      category: 'location_city',
      id: 'loc.beihai.hanmei_ancient_plum_grove',
      region: 'beihai',
      title: '寒梅渡古梅林与剑诗渡津',
      importance: 'S',
      summary_compact: '玄冰裂谷口三百株傲雪古梅林与石阶渡津，留热雪茶棚待客。',
      content_core: '寒梅渡古梅映雪盛放，热雪茶棚炉汤微沸，严守采瓣不折枝旧约。',
      body_json: {
        landscape: '蓝冰峡水畔三百株老梅映雪盛放',
        landmarks: ['热雪茶棚', '剑诗石壁'],
        livelihoods: ['摆渡护路'],
        hospitality: '热茶免费自取，采瓣不折枝',
      },
      keys: [{ key: '寒梅渡古梅林与剑诗渡津', kind: 'primary' }],
      content_secret: SECRET_LOC_PHRASE,
      secret_gate: { flags: ['secret_open.hanmei'] },
    },
    // Direct location_id featured heroine
    {
      category: 'npc_core',
      id: 'npc.dongcang.gu_yanran',
      region: 'dongcang',
      alignment: 'zheng',
      location_id: 'loc.dongcang.baihong_city',
      importance: 'A',
      title: '顾烟岚',
      summary_compact: `观云剑庐金丹女剑师，常在白虹城南楼邀客品雨前镜水茶；${STAGE_2_3_PHRASE}。`,
      content_core: [
        '【一 · 角色基础信息】',
        '基本信息：',
        '顾烟岚，观云剑庐女剑师，常驻白虹城南楼烹茶试招。',
        '外貌特征：',
        '穿青灰粗葛宽袖剑衫，腰悬翠微清鸣剑与白瓷闻香小茶杯。',
        '背景设定：',
        '执掌观云剑庐日常授艺。',
        '关系设定：',
        '待初见行客温雅守礼。',
        '【二 · 性格调色盘与多阶段演化】',
        '底色：温雅从容。',
        '跨阶段通用衍生：斟茶沉稳。',
        '第一阶段 · 初识相逢：守礼留白，不探隐私。',
        `第二阶段 · 熟稔同行：常留松子新茶。`,
        `第三阶段 · 倾心托付：${STAGE_2_3_PHRASE}。`,
        '【三 · 人物三面性】',
        '第一面 · 南楼待客',
        '触发条件：茶楼初见陌生行客',
        '能量状态：平和舒展',
        '语料：',
        '「莫急，水还没滚第二沸，急着落杯反而泡苦了雨前嫩芽。」',
        '「观云剑庐茶粗糙，贵客不嫌松针落进盏里，便随时来歇脚。」',
        '身体行为模式：缓手提壶注水',
        '功能：维持清雅体面的社交分寸',
        '第二面 · 拆招试剑',
        '触发条件：同道论剑',
        '能量状态：专注',
        '语料：',
        '「看清这一箸的收势。」',
        '身体行为模式：执竹筷点画',
        '功能：以剑会友',
        '第三面 · 深夜独酌',
        '触发条件：第三阶段心上人独处',
        '能量状态：松弛',
        '语料：',
        '「今夜风凉，坐近些。」',
        '身体行为模式：轻拨灯芯',
        '功能：安放真情',
        '过渡：',
        '第一面转向第二面：搁杯执筷，眼神转清。',
        '渗透：',
        '第一面运行中第二面：听见好剑鸣时指尖轻叩杯沿。',
        '【四 · 二次解释（对角色的理解与思考）】',
        '关于温雅：重分寸而非无底线迎合。',
        '总结：知礼重诺的剑庐主人。',
      ].join('\n'),
      body_json: {
        gender: 'female',
        appearance: '穿青灰粗葛宽袖剑衫，腰悬翠微清鸣剑与白瓷闻香小茶杯',
        obsession: '在漫长剑途寻得一局知音对弈',
        habit: '临窗支炉烹雨前镜水茶',
        tenderness: STAGE_2_3_PHRASE,
        boundary: '初见不探过客来历私隐',
        voice: ['莫急，水还没滚第二沸。', '坐下喝完这盏茶。', '今夜风凉，坐近些。'],
        arc: STAGE_2_3_PHRASE,
        uniquenessTag: '私密唯一标签不可外泄',
      },
      keys: [{ key: '顾烟岚', kind: 'primary' }],
      content_secret: SECRET_HEROINE_PHRASE,
      secret_gate: { relationMin: 'jiaoxin', profiles: ['narrator'] },
    },
    // Heroine whose location_id is null, resolved via located_in relation in lore_relations!
    {
      category: 'npc_core',
      id: 'npc.beihai.lin_zhaoxue',
      region: 'beihai',
      alignment: 'zheng',
      location_id: null,
      importance: 'A',
      title: '林照雪',
      summary_compact: `北海冰灯守夜庵守夜灯女，以厚冰壳封入不灭暖焰引路；${STAGE_2_3_PHRASE}。`,
      content_core: [
        '【一 · 角色基础信息】',
        '基本信息：',
        '林照雪，北海冰灯守夜庵传人，常驻寒梅渡巡雪挂灯。',
        '外貌特征：',
        '发辫系红布条，手提厚冰壳暖焰引路灯。',
        '【二 · 性格调色盘与多阶段演化】',
        '底色：热忱守责。',
        '跨阶段通用衍生：每五十步查验冰灯。',
        '第一阶段 · 初识相逢：热心指路，分文不取。',
        '第二阶段 · 熟稔同行：留热汤待归。',
        `第三阶段 · 倾心托付：${STAGE_2_3_PHRASE}。`,
        '【三 · 人物三面性】',
        '第一面 · 巡雪引路',
        '触发条件：风雪渡口初见旅人',
        '能量状态：明快稳定',
        '语料：',
        '「避雪食宿分文不取，先去茶棚喝碗热汤暖暖手吧。」',
        '身体行为模式：提灯引路',
        '功能：护持雪路行人平安',
        '第二面 · 蕴火修灯',
        '触发条件：修补冰灯',
        '能量状态：沉静',
        '语料：',
        '「冰壳厚三寸最耐北风。」',
        '身体行为模式：指尖凝火',
        '功能：守住庵门手艺',
        '第三面 · 暖炕夜话',
        '触发条件：第三阶段倾心人面前',
        '能量状态：柔和',
        '语料：',
        '「这盏小灯专门留给你。」',
        '身体行为模式：拨亮灯芯',
        '功能：交付安心',
        '过渡：',
        '第一面转向第二面：收起风帽专心验灯。',
        '渗透：',
        '第一面运行中第二面：说话时顺手替路灯挡风。',
        '【四 · 二次解释（对角色的理解与思考）】',
        '关于热忱：守规助人而非轻信盲从。',
        '总结：风雪渡口的守灯人。',
      ].join('\n'),
      body_json: {
        gender: 'female',
        appearance: '发辫系醒目红布条，手提厚冰壳暖焰引路灯',
        obsession: '让雪夜行路人都能看见归途暖光',
        habit: '沿渡口石阶挂冰灯',
        tenderness: STAGE_2_3_PHRASE,
        boundary: '不收避雪旅人银钱',
        voice: ['先去茶棚喝碗热汤暖暖手吧。', '冰壳厚三寸最耐北风。', '这盏小灯专门留给你。'],
        arc: STAGE_2_3_PHRASE,
        uniquenessTag: '守夜冰灯私密标签',
      },
      keys: [{ key: '林照雪', kind: 'primary' }],
      content_secret: SECRET_HEROINE_PHRASE,
      secret_gate: { relationMin: 'jiaoxin', profiles: ['narrator'] },
    },
    // Heroine with neither location_id nor located_in -> falls back to region default location_city
    {
      category: 'npc_core',
      id: 'npc.xihuang.tang_xinyue',
      region: 'xihuang',
      alignment: 'mo',
      location_id: null,
      importance: 'A',
      title: '唐新月',
      summary_compact: '胡杨孤灯堡少堡主，白日守夜市古玩摊拨算听真。',
      content_core: '【一 · 角色基础信息】\n基本信息：\n唐新月，胡杨孤灯堡少堡主。\n外貌特征：\n右腕戴九粒胡杨木算珠。',
      body_json: {
        gender: 'female',
        appearance: '右腕戴九粒胡杨木算珠，发插青铜星磁小钗',
        obsession: '护住古渠下游活命水',
        habit: '拨算珠听陨铁敲音',
        tenderness: STAGE_2_3_PHRASE,
        boundary: '银钱两清概不赊欠',
        voice: ['敲音听真，落秤不悔。', '算盘珠子从不认生面孔。', '收好你的水囊。'],
        arc: STAGE_2_3_PHRASE,
      },
      keys: [{ key: '唐新月', kind: 'primary' }],
      content_secret: null,
    },
    // Male npc_core (must NEVER appear in heroines or be accepted as openingHeroineId)
    {
      category: 'npc_core',
      id: 'npc.dongcang.lin_jichuan',
      region: 'dongcang',
      alignment: 'zheng',
      location_id: 'loc.dongcang.baihong_city',
      importance: 'A',
      title: '林霁川',
      summary_compact: '青霄剑宗青年剑修，常驻白虹城巡街。',
      content_core: '林霁川行事端方磊落。',
      body_json: {
        gender: 'male',
        appearance: '青衫束袖，佩长剑',
        obsession: '磨砺春风剑意',
        habit: '晨起巡街',
        tenderness: '照拂同门',
        boundary: '严守剑律',
        voice: ['请留步。', '城内禁私斗。', '多谢配合。'],
        arc: '挚友并肩',
      },
      keys: [{ key: '林霁川', kind: 'primary' }],
      content_secret: null,
    },
    // Another local npc_archetype in baihong_city to prove openingHeroineId focuses Scene 1 on the chosen heroine
    {
      category: 'npc_archetype',
      id: 'archetype.dongcang.zhou_fusheng',
      region: 'dongcang',
      location_id: 'loc.dongcang.baihong_city',
      importance: 'B',
      title: '周福生',
      summary_compact: '白虹城河运码头书箱帮办，手脚麻利。',
      content_core: '周福生常年在码头帮办书箱。',
      body_json: {
        gender: 'male',
        occupation: '河运码头书箱帮办',
        surface: '手脚勤快',
        motive: '挣安稳工钱',
        contradiction: '嘴上嫌忙却爱指路',
        voice: '先喝口茶歇歇脚。',
      },
      keys: [{ key: '周福生', kind: 'primary' }],
      content_secret: null,
    },
  ];

  const lore_relations: SeedBundleInput['lore_relations'] = [
    {
      src: 'npc.beihai.lin_zhaoxue',
      dst: 'loc.beihai.hanmei_ancient_plum_grove',
      rel: 'located_in',
      weight: 1,
      note: null,
    },
  ];

  seedWorldMaster(file, { entries, lore_relations, canon_facts: [] });
  return { ...dir, file };
}

function setupHeroineRuntime(fetch: ModelFetch, options: RuntimeOptions & { configureRouter?: boolean } = {}) {
  const world = buildHeroineFixture();
  try {
    if (options.configureRouter !== false) {
      const target = { channel: 'fixture', model: fixtureChat, fallback: [] };
      writeLocalConfig({
        configVersion: 2,
        channels: [{ id: 'fixture', kind: 'openai_compat', baseUrl: fixtureUrl, models: [fixtureChat], apiKey: 'v261-test-key' }],
        defaults: target,
      }, world.path);
    }
    const runtime = createRuntime({ clock, timeZone: 'Asia/Shanghai', dev: true, ...options, dataDirectory: world.path, fetch });
    return { ...world, ...runtime, dispose() { runtime.close(); world.cleanup(); } };
  } catch (error) {
    world.cleanup();
    throw error;
  }
}

describe('v26.1 Beginner-Friendly Heroine-First Opening System', () => {
  it('serves GET /api/opening/options with Stage-1-only female heroines, located_in/region location fallbacks, and audits all 298 live world_master.db heroines', async () => {
    const runtime = setupHeroineRuntime(async () => { throw new Error('No LLM call needed'); });
    try {
      const res = await runtime.app.request('/api/opening/options');
      expect(res.status).toBe(200);
      const options = await decoded(res, 'GET /api/opening/options');

      expect(options.heroines.map((h) => h.id)).toEqual([
        'npc.dongcang.gu_yanran',
        'npc.xihuang.tang_xinyue',
        'npc.beihai.lin_zhaoxue',
      ]);
      // Male npc_core is strictly excluded
      expect(options.heroines.some((h) => h.id === 'npc.dongcang.lin_jichuan')).toBe(false);

      // Direct location_city resolution
      const gu = options.heroines.find((h) => h.id === 'npc.dongcang.gu_yanran')!;
      expect(gu.featured).toBe(true);
      expect(gu.locationId).toBe('loc.dongcang.baihong_city');
      expect(gu.locationTitle).toBe('白虹城');

      // located_in relation fallback resolution
      const lin = options.heroines.find((h) => h.id === 'npc.beihai.lin_zhaoxue')!;
      expect(lin.featured).toBe(false);
      expect(lin.locationId).toBe('loc.beihai.hanmei_ancient_plum_grove');
      expect(lin.locationTitle).toBe('寒梅渡古梅林与剑诗渡津');
      expect(lin.firstLine).toBe('避雪食宿分文不取，先去茶棚喝碗热汤暖暖手吧。');

      // Region default starter location fallback resolution
      const tang = options.heroines.find((h) => h.id === 'npc.xihuang.tang_xinyue')!;
      expect(tang.featured).toBe(true);
      expect(tang.locationId).toBe('loc.xihuang.yaoguang_tianchi_cheng');
      expect(tang.locationTitle).toBe('瑶光天池城');

      for (const h of options.heroines) {
        expect([...h.epithet].length).toBeGreaterThanOrEqual(4);
        expect([...h.epithet].length).toBeLessThanOrEqual(14);
        expect(h.firstLine).not.toMatch(/[()（）[\]【】「」『』“”]/u);
        assertCleanProse(`${h.title}，${h.epithet}。${h.publicHook}「${h.firstLine}」` + '初春晨风清朗，街巷茶烟温润，正是入世好时节。');
        expect(EARLY_INTIMACY_OR_SPOILER_RE.test(h.publicHook)).toBe(false);
        expect(h.publicHook).not.toContain('私密唯一标签');
      }
    } finally {
      runtime.dispose();
    }

    {
      const liveDb = openWorldMasterReadonly(openingWorld);
      try {
        const liveOptions = buildOpeningOptions(liveDb);
        expect(liveOptions.heroines.length).toBeGreaterThanOrEqual(200);

        const featured = liveOptions.heroines.filter((h) => h.featured);
        expect(featured).toHaveLength(FEATURED_HEROINE_CATALOG.length);
        // Featured heroines are sorted strictly before non-featured heroines
        const firstNonFeaturedIdx = liveOptions.heroines.findIndex((h) => !h.featured);
        expect(firstNonFeaturedIdx).toBe(featured.length);

        // Male NPCs and pure-evil v3_ villains are never exposed in the romantic opening heroine roster
        expect(liveOptions.heroines.some((h) => h.id === 'npc.dongcang.hua_xichao')).toBe(false);
        expect(liveOptions.heroines.some((h) => h.id === 'npc.nanman.shen_baicao')).toBe(false);
        expect(liveOptions.heroines.some((h) => h.id === 'npc.beihai.qi_nuanlu')).toBe(false);
        expect(resolveOpeningHeroine(liveDb, 'npc.dongcang.hua_xichao')).toBeUndefined();
        expect(liveOptions.heroines.some((h) => h.id === 'npc.dongcang.v3_yu_panguan')).toBe(false);
        expect(liveOptions.heroines.some((h) => h.id === 'npc.nanman.v3_li_gudi')).toBe(false);
        expect(resolveOpeningHeroine(liveDb, 'npc.dongcang.v3_yu_panguan')).toBeUndefined();
        expect(resolveOpeningHeroine(liveDb, 'npc.nanman.v3_li_gudi')).toBeUndefined();

        for (const [idx, heroine] of liveOptions.heroines.entries()) {
          expect([...heroine.epithet].length).toBeGreaterThanOrEqual(4);
          expect([...heroine.epithet].length).toBeLessThanOrEqual(14);
          expect(heroine.firstLine).not.toMatch(/[()（）[\]【】「」『』“”]/u);
          expect(EARLY_INTIMACY_OR_SPOILER_RE.test(heroine.epithet)).toBe(false);
          expect(EARLY_INTIMACY_OR_SPOILER_RE.test(heroine.publicHook)).toBe(false);

          // Every heroine's resolved locationId is a verified canon location_city in her mortal region
          const locRow = liveDb.get(
            "SELECT category, region, status FROM lore_entries WHERE id = ? LIMIT 1",
            heroine.locationId,
          );
          expect(locRow).toEqual({ category: 'location_city', region: heroine.region, status: 'canon' });

          // Compose full curated opening and verify 0 secret leaks, 0 banned words, 0 em-dashes
          const rolePosition = ROLE_POSITIONS[idx % ROLE_POSITIONS.length]!;
          const composed = composeCuratedOpening(liveDb, {
            name: '沈归舟',
            originRegion: heroine.region,
            obsession: '踏遍五域茶寮，尝尽四时新焙灵茶与人间风物',
            rolePosition,
            customRoleLabel: rolePosition === 'custom' ? '青溪抄书寒士' : undefined,
            pathTendency: heroine.alignment,
            locationId: heroine.locationId,
            heroine,
          });
          assertCleanProse(composed.text);
          expect(composed.text).toContain(heroine.title);
          expect(composed.text).toContain(heroine.locationTitle);
          expect(composed.text).toContain(`「${heroine.firstLine}」`);
          expect(composed.suggestedReplies).toHaveLength(3);

          const guard = replayLeakGuard(liveDb, [heroine.id, heroine.locationId]);
          expect(guard.hits(composed.text + '\n' + composed.suggestedReplies.join('\n'))).toEqual([]);
        }
      } finally {
        liveDb.close();
      }
    }
  });

  it('auto-aligns region & location, places openingHeroineId into Scene 1 npcIds, returns 3 suggestedReplies, and wires Turn 1 directly to her', async () => {
    const capturedByRole = new Map<string, string[]>();
    const fetch: ModelFetch = async (_url, init) => {
      const body = JSON.parse(String(init.body)) as {
        stream?: boolean;
        messages?: Array<{ role: string; content: string }>;
        response_format?: { json_schema: { name: string } };
      };
      const promptText = JSON.stringify(body.messages ?? []);
      if (!body.stream) {
        const schemaName = body.response_format?.json_schema.name ?? 'unknown';
        capturedByRole.set(schemaName, [...(capturedByRole.get(schemaName) ?? []), promptText]);
        if (schemaName === 'intent_proposal') {
          return modelJson({ intent: 'daily', confidence: 0.95, spans: [] });
        }
        if (schemaName === 'npc_intent') {
          return modelJson({
            npcId: 'npc.beihai.lin_zhaoxue',
            stance: '热心指路',
            desire: '递上热汤招呼避寒',
            beat: '提醒渡口冰阶规矩',
            emotion: '明朗温和',
            withhold: [],
          });
        }
        return frontModelJson(schemaName) ?? new Response(null, { status: 500 });
      }
      capturedByRole.set('narrator', [...(capturedByRole.get('narrator') ?? []), promptText]);
      return prose('@npc.beihai.lin_zhaoxue「山路风急，先把这碗热汤喝了暖暖手，渡口采瓣不折枝的旧规记牢便好。」');
    };

    const runtime = setupHeroineRuntime(fetch);
    try {
      // Caller leaves originRegion as 'dongcang' without startingLocationId, while choosing Beihai heroine '林照雪'
      const created = await decoded(
        await runtime.app.request('/api/saves', json('POST', {
          name: '初见照雪档',
          mode: 'formal',
          generateOpening: true,
          openingMode: 'curated',
          character: {
            name: '陈听澜',
            originRegion: 'dongcang',
            obsession: '替雪路夜归人多添一炉暖炭',
            rolePosition: 'sect_disciple',
            pathTendency: 'zheng',
            openingHeroineId: 'npc.beihai.lin_zhaoxue',
          },
        })),
        'POST /api/saves',
      );

      expect(created.opening).toBeDefined();
      const opening = created.opening!;
      expect(opening.region).toBe('beihai');
      expect(opening.locationId).toBe('loc.beihai.hanmei_ancient_plum_grove');
      expect(opening.locationTitle).toBe('寒梅渡古梅林与剑诗渡津');
      expect(opening.heroineId).toBe('npc.beihai.lin_zhaoxue');
      expect(opening.heroineTitle).toBe('林照雪');
      expect(opening.suggestedReplies).toHaveLength(3);
      expect(opening.suggestedReplies?.[0]).toContain('林照雪');
      expect(opening.content).toContain('林照雪');
      expect(opening.content).toContain('寒梅渡古梅林与剑诗渡津');
      expect(opening.content).toContain('「避雪食宿分文不取，先去茶棚喝碗热汤暖暖手吧。」');
      assertCleanProse(opening.content);
      for (const reply of opening.suggestedReplies ?? []) {
        expect(reply).not.toContain('——');
      }

      const saveUrl = '/api/saves/' + created.saveId;
      const state = await decoded(await runtime.app.request(saveUrl + '/state'), 'GET /api/saves/:id/state');
      expect(state.scene.region).toBe('beihai');
      expect(state.scene.locationId).toBe('loc.beihai.hanmei_ancient_plum_grove');
      expect(state.scene.npcIds).toEqual(['npc.beihai.lin_zhaoxue']);
      expect(state.player.locationId).toBe('loc.beihai.hanmei_ancient_plum_grove');

      // Beginner clicks suggestedReplies[0] to send Turn 1 immediately
      const turn = await decoded(
        await runtime.app.request(saveUrl + '/turns', json('POST', {
          headNodeId: opening.nodeId,
          input: opening.suggestedReplies![0]!,
        })),
        'POST /api/saves/:id/turns',
      );
      const events = await turnEvents(await runtime.app.request('/api/turns/' + turn.turnId + '/stream'));
      await runtime.engine.waitForTurn(turn.turnId);
      expect(events.at(-1)?.event).toBe('done');

      const narratorPrompt = (capturedByRole.get('narrator') ?? []).join('\n');
      const stewardPrompt = (capturedByRole.get('scene_ambience') ?? []).join('\n');
      const npcIntentPrompt = (capturedByRole.get('npc_intent') ?? []).join('\n');

      expect(narratorPrompt).toContain('林照雪');
      expect(narratorPrompt).toContain('寒梅渡古梅林与剑诗渡津');
      expect(npcIntentPrompt).toContain('林照雪');
      expect(stewardPrompt).toContain('寒梅渡古梅林与剑诗渡津');

      // Stage 1 narrator & steward prompts never leak secrets or Stage-3 intimacy
      expect(narratorPrompt).not.toContain(SECRET_LOC_PHRASE);
      expect(narratorPrompt).not.toContain(SECRET_HEROINE_PHRASE);
      expect(narratorPrompt).not.toContain(STAGE_2_3_PHRASE);
      expect(stewardPrompt).not.toContain(SECRET_LOC_PHRASE);
      expect(stewardPrompt).not.toContain(SECRET_HEROINE_PHRASE);
    } finally {
      runtime.dispose();
    }
  });

  it('supports heroine-centered LLM opening mode with Stage-1 leak/prose guards and rejects invalid openingHeroineId with 400', async () => {
    let llmText = [
      '天衍元年立春，白虹城晨雾清润，东街百炼铁声隔着石渠远远传来。',
      '苏枕雪身为初入山门的宗门初入弟子，怀着寻访剑道良师的心念踏上西巷南楼木阶。',
      '临窗竹席前，顾烟岚穿一袭青灰粗葛宽袖剑衫，正守着小泥炉慢煮雨前镜水茶。见新客驻足，她抬眸温和开口：「莫急，水还没滚第二沸，先坐下歇口气吧。」',
    ].join('\n\n');
    let lastCapturedPrompt = '';

    const runtime = setupHeroineRuntime(async (_url, init) => {
      const body = JSON.parse(String(init.body)) as { messages?: unknown };
      lastCapturedPrompt = JSON.stringify(body.messages ?? []);
      return Response.json({
        choices: [{ message: { content: llmText }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 160, completion_tokens: 110 },
      });
    });

    try {
      // Invalid / nonexistent / male / non-npc_core openingHeroineId returns clean 400 INVALID_REQUEST
      for (const badId of ['npc.dongcang.does_not_exist', 'npc.dongcang.lin_jichuan', 'loc.dongcang.baihong_city', 'archetype.dongcang.zhou_fusheng']) {
        await rejected(
          await runtime.app.request('/api/saves', json('POST', {
            name: '非法女主档',
            mode: 'formal',
            generateOpening: true,
            character: {
              name: '苏枕雪',
              originRegion: 'dongcang',
              obsession: '在白虹城寻访慢剑真意',
              openingHeroineId: badId,
            },
          })),
          400,
          'INVALID_REQUEST',
        );
      }

      // Valid heroine in LLM opening mode
      const { saveId } = await decoded(
        await runtime.app.request('/api/saves', json('POST', {
          name: '主笔女主档',
          mode: 'sandbox',
          character: {
            name: '苏枕雪',
            originRegion: 'dongcang',
            obsession: '在白虹城寻访慢剑真意',
            rolePosition: 'sect_disciple',
            pathTendency: 'zheng',
            openingHeroineId: 'npc.dongcang.gu_yanran',
          },
        })),
        'POST /api/saves',
      );

      const llmOpening = await decoded(
        await runtime.app.request(`/api/saves/${saveId}/opening`, json('POST', { mode: 'llm' })),
        'POST /api/saves/:id/opening',
      );
      expect(llmOpening.mode).toBe('llm');
      expect(llmOpening.effectiveMode).toBe('llm');
      expect(llmOpening.heroineId).toBe('npc.dongcang.gu_yanran');
      expect(llmOpening.heroineTitle).toBe('顾烟岚');
      expect(llmOpening.suggestedReplies).toHaveLength(3);
      expect(llmOpening.content).toContain('顾烟岚');
      expect(llmOpening.content).toContain('白虹城');
      assertCleanProse(llmOpening.content);

      // Verify LLM prompt itself NEVER received content_secret, Stage 2/3, tenderness, arc, or uniquenessTag
      expect(lastCapturedPrompt).toContain('顾烟岚');
      expect(lastCapturedPrompt).not.toContain(SECRET_HEROINE_PHRASE);
      expect(lastCapturedPrompt).not.toContain(SECRET_LOC_PHRASE);
      expect(lastCapturedPrompt).not.toContain(STAGE_2_3_PHRASE);
      expect(lastCapturedPrompt).not.toContain('私密唯一标签');

      // If LLM leaks a secret or omits heroine name, it falls back deterministically to curated heroine opening
      const { saveId: leakSaveId } = await decoded(
        await runtime.app.request('/api/saves', json('POST', {
          name: '泄密回退档',
          mode: 'sandbox',
          character: {
            name: '苏枕雪',
            originRegion: 'dongcang',
            obsession: '在白虹城寻访慢剑真意',
            openingHeroineId: 'npc.dongcang.gu_yanran',
          },
        })),
        'POST /api/saves',
      );
      llmText = `天衍元年立春，白虹城南楼茶香袅袅，顾烟岚${SECRET_HEROINE_PHRASE}，抬眼邀客入座。`;
      const fallback = await decoded(
        await runtime.app.request(`/api/saves/${leakSaveId}/opening`, json('POST', { mode: 'llm' })),
        'POST /api/saves/:id/opening',
      );
      expect(fallback.mode).toBe('llm');
      expect(fallback.effectiveMode).toBe('curated');
      expect(fallback.heroineId).toBe('npc.dongcang.gu_yanran');
      expect(fallback.content).toContain('顾烟岚');
      expect(fallback.content).not.toContain(SECRET_HEROINE_PHRASE);
      assertCleanProse(fallback.content);

      // Solo opening ("独自入世") without openingHeroineId preserves V2.6 behavior + 3 solo suggestedReplies
      const soloCreated = await decoded(
        await runtime.app.request('/api/saves', json('POST', {
          name: '独自入世档',
          mode: 'formal',
          generateOpening: true,
          openingMode: 'curated',
          character: {
            name: '林怀瑾',
            originRegion: 'dongcang',
            obsession: '在白虹城听雨看剑',
            rolePosition: 'wandering_folk',
            pathTendency: 'zhongli',
          },
        })),
        'POST /api/saves',
      );
      expect(soloCreated.opening?.heroineId).toBeNull();
      expect(soloCreated.opening?.heroineTitle).toBeNull();
      expect(soloCreated.opening?.suggestedReplies).toHaveLength(3);
      const soloState = await decoded(await runtime.app.request(`/api/saves/${soloCreated.saveId}/state`), 'GET /api/saves/:id/state');
      // Both local NPCs in baihong_city are inferred in solo mode, just like V2.6
      expect(soloState.scene.npcIds).toEqual([
        'archetype.dongcang.zhou_fusheng',
        'npc.dongcang.gu_yanran',
        'npc.dongcang.lin_jichuan',
      ]);
    } finally {
      runtime.dispose();
    }
  });

  it('serves the redesigned beginner-first /debug UI with heroine card grid, region tabs, role pills, collapsible advanced <details>, and starter reply chips under strict CSP', async () => {
    const runtime = setupHeroineRuntime(async () => prose('好。'));
    try {
      const res = await runtime.app.request('/debug');
      expect(res.status).toBe(200);
      const csp = res.headers.get('content-security-policy') ?? '';
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("script-src 'unsafe-inline'");
      expect(csp).toContain("connect-src 'self'");

      const html = await res.text();
      // Zero inline event handler attributes (onclick= etc.)
      expect(html).not.toMatch(/\son[a-z]+\s*=/iu);

      // Step 1: Heroine picker, region tabs, search, shuffle, solo toggle
      expect(html).toContain('选一位初见结缘的女主');
      expect(html).toContain('id="heroineTabs"');
      expect(html).toContain('data-filter="featured"');
      expect(html).toContain('精选推荐');
      expect(html).toContain('id="heroineSearch"');
      expect(html).toContain('id="shuffleHeroines"');
      expect(html).toContain('换一批');
      expect(html).toContain('id="soloToggle"');
      expect(html).toContain('独自入世（不指定）');
      expect(html).toContain('id="heroineGrid"');
      expect(html).toContain('初见 · 踏入五域');

      // Step 2: 5 Role position pill buttons + Name + Obsession + Random roll
      expect(html).toContain('id="rolePills"');
      expect(html).toContain('data-role="sect_disciple"');
      expect(html).toContain('data-role="wandering_folk"');
      expect(html).toContain('data-role="legacy_heir"');
      expect(html).toContain('data-role="reincarnated"');
      expect(html).toContain('data-role="custom"');
      expect(html).toContain('id="randomRoll"');
      expect(html).toContain('天机一签');

      // Collapsible <details> advanced settings
      expect(html).toContain('<details class="advanced-panel" id="advancedSettings">');
      expect(html).toContain('更多进阶设定');
      expect(html).toContain('id="pathTendency"');
      expect(html).toContain('id="startingLocation"');
      expect(html).toContain('id="openingMode"');
      expect(html).toContain('id="saves"');

      // Step 3: Clickable starter reply chips above #input
      expect(html).toContain('id="suggestedRepliesBox"');
      expect(html).toContain('id="suggestedRepliesList"');
      expect(html).toContain('破冰快捷回复');
    } finally {
      runtime.dispose();
    }
  });
});
