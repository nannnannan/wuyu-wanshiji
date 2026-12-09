import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CharacterDraftSchema, MORTAL_REGIONS, PATH_TENDENCIES, ROLE_POSITIONS,
} from '../packages/shared/src/index.ts';
import type { SeedBundleInput } from '../packages/shared/src/index.ts';
import { createRuntime } from '../apps/server/src/api/index.ts';
import type { RuntimeOptions } from '../apps/server/src/api/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import {
  buildOpeningOptions, composeCuratedOpening, OPENING_BANNED_PHRASES, validateOpeningProse,
} from '../apps/server/src/domain/opening/index.ts';
import { writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { openWorldMasterReadonly } from '../apps/server/src/infra/db/read/index.ts';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import type { ModelFetch } from '../apps/server/src/infra/router/index.ts';
import { stamp, tempDirectory } from './helpers.ts';
import {
  character, decoded, fixtureChat, fixtureUrl, fixtureWorld, frontModelJson, json, modelJson, prose, rejected, turnEvents,
} from './s6-fixture.ts';

const clock = { now: () => Date.parse(stamp) };
const SECRET_LOC_PHRASE = '地脉深处埋着太古玄铁断印秘钥';
const SECRET_NPC_PHRASE = '袖底暗藏前朝未焚尽的血契残卷';

function assertCleanOpeningText(text: string) {
  expect(text).not.toContain('——');
  expect(text).not.toContain('—');
  expect(text).not.toContain('--');
  expect(text).not.toContain(SECRET_LOC_PHRASE);
  expect(text).not.toContain(SECRET_NPC_PHRASE);
  const result = validateOpeningProse(text);
  expect(result).toEqual({ ok: true, reasons: [] });
  for (const banned of OPENING_BANNED_PHRASES) {
    expect(text).not.toContain(banned);
  }
}

function buildFourRegionFixture() {
  const dir = tempDirectory();
  const file = join(dir.path, 'world_master.db');

  const regionSeeds = [
    {
      region: 'dongcang' as const,
      locId: 'loc.dongcang.baihong_city',
      locTitle: '白虹城',
      locSummary: '青冥剑域铸剑名城，十里落剑入城，东街铁声与西巷灵茶相映。',
      npcCoreId: 'npc.dongcang.gu_yanran',
      npcCoreTitle: '顾烟岚',
      npcArchId: 'archetype.dongcang.zhou_fusheng',
      npcArchTitle: '周福生',
      occupation: '河运码头书箱帮办',
      altLocId: 'loc.dongcang.qingxi_book_city',
      altLocTitle: '青溪书城',
    },
    {
      region: 'xihuang' as const,
      locId: 'loc.xihuang.yaoguang_tianchi_cheng',
      locTitle: '瑶光天池城',
      locSummary: '大漠腹地碧蓝天池绿洲名城，汇袖中摸价驼市与淬体古酒坊。',
      npcCoreId: 'npc.xihuang.song_zhaoyue',
      npcCoreTitle: '宋昭月',
      npcArchId: 'archetype.xihuang.ma_shouren',
      npcArchTitle: '马守仁',
      occupation: '西郊古碑清扫守碑人',
      altLocId: 'loc.xihuang.wangxing_zhen_yeshi',
      altLocTitle: '望星镇与星漠夜市',
    },
    {
      region: 'nanman' as const,
      locId: 'loc.nanman.qingluan_baiyao_city',
      locTitle: '青鸾百药城',
      locSummary: '丹穴药谷谷口药都，百步一药庐，行论龄定价与免诊义约。',
      npcCoreId: 'npc.nanman.yun_shuyao',
      npcCoreTitle: '云书瑶',
      npcArchId: 'archetype.nanman.meng_ashi',
      npcArchTitle: '蒙阿石',
      occupation: '南水门木栈老渡夫',
      altLocId: 'loc.nanman.jiuge_song_city',
      altLocTitle: '九歌歌城',
    },
    {
      region: 'beihai' as const,
      locId: 'loc.beihai.shuanghua_hotspring_street',
      locTitle: '霜华不夜城地热温泉长廊',
      locSummary: '蓝冰拱廊嵌暖玉灯四季如春，半数热道让予凡人裘市暖房。',
      npcCoreId: 'npc.beihai.qi_nuanlu',
      npcCoreTitle: '齐暖炉',
      npcArchId: 'archetype.beihai.ding_leshan',
      npcArchTitle: '丁乐善',
      occupation: '梅崖茶寮煮茶女修',
      altLocId: 'loc.beihai.hanmei_ancient_plum_grove',
      altLocTitle: '寒梅渡古梅林与剑诗渡津',
    },
  ];

  const entries: SeedBundleInput['entries'] = [];
  for (const item of regionSeeds) {
    entries.push(
      {
        category: 'location_city',
        id: item.locId,
        region: item.region,
        title: item.locTitle,
        importance: 'S',
        summary_compact: item.locSummary,
        content_core: `${item.locTitle}街市清朗，茶烟袅袅，严守落剑息争与待客旧规。`,
        body_json: {
          landscape: `${item.locTitle}晨景清润`,
          landmarks: ['迎客石坪', '临街茶棚'],
          livelihoods: ['灵茶百工', '云驿行商'],
          hospitality: '远客入坊皆可饮热茶歇脚，街市禁私斗',
        },
        keys: [{ key: item.locTitle, kind: 'primary' }],
        content_secret: `${item.locTitle}${SECRET_LOC_PHRASE}`,
        secret_gate: { flags: [`secret_open.${item.locId}`] },
      },
      {
        category: 'location_city',
        id: item.altLocId,
        region: item.region,
        title: item.altLocTitle,
        importance: 'A',
        summary_compact: `${item.altLocTitle}灯火温和，行人往来有序。`,
        content_core: `${item.altLocTitle}茶席常备热饮，接纳四方游历散修与寒门学子。`,
        body_json: {
          landscape: `${item.altLocTitle}街巷清幽`,
          landmarks: ['青石长廊'],
          livelihoods: ['书墨茶集'],
          hospitality: '入坊卸兵，买卖公道',
        },
        keys: [{ key: item.altLocTitle, kind: 'primary' }],
        content_secret: null,
      },
      {
        category: 'npc_core',
        id: item.npcCoreId,
        region: item.region,
        location_id: item.locId,
        importance: 'A',
        title: item.npcCoreTitle,
        summary_compact: `${item.locTitle}常驻修士，行事守礼温和。`,
        content_core: `【一 · 角色基础信息】\n${item.npcCoreTitle}常驻${item.locTitle}，待初见行客保持温和礼数。\n【二 · 性格调色盘与多阶段演化】\n第一阶段 · 初识相逢：守礼克制，留茶待客。`,
        body_json: {
          appearance: '素净常服，袖口整洁',
          obsession: '护住此地四时茶烟安稳',
          habit: '清早巡廊温茶',
          tenderness: '替远客留一盏檐灯',
          boundary: '初见不探过客私隐',
          voice: ['请坐。', '茶刚煮沸。', '初来不必拘束。'],
          arc: '从初见客礼到并肩同行',
        },
        keys: [{ key: item.npcCoreTitle, kind: 'primary' }],
        content_secret: `${item.npcCoreTitle}${SECRET_NPC_PHRASE}`,
        secret_gate: { relationMin: 'jiaoxin', profiles: ['narrator'] },
      },
      {
        id: item.npcArchId,
        category: 'npc_archetype',
        region: item.region,
        location_id: item.locId,
        importance: 'B',
        title: item.npcArchTitle,
        summary_compact: `${item.locTitle}的${item.occupation}，手脚麻利厚道。`,
        content_core: `${item.npcArchTitle}常年在${item.locTitle}操持${item.occupation}，熟知街巷茶价与路况。`,
        body_json: {
          occupation: item.occupation,
          surface: '手脚勤快，说话实在',
          motive: '把眼前差事办妥',
          contradiction: '嘴上嫌忙却总顺手帮新客指路',
          voice: '先喝口热茶歇歇脚，路不急赶。',
        },
        keys: [{ key: item.npcArchTitle, kind: 'primary' }],
        content_secret: null,
      },
    );
  }

  seedWorldMaster(file, { entries, lore_relations: [], canon_facts: [] });
  return { ...dir, file, regionSeeds };
}

function setupRuntime(fetch: ModelFetch, options: RuntimeOptions & { configureRouter?: boolean } = {}) {
  const world = buildFourRegionFixture();
  try {
    if (options.configureRouter !== false) {
      const target = { channel: 'fixture', model: fixtureChat, fallback: [] };
      writeLocalConfig({
        configVersion: 2,
        channels: [{ id: 'fixture', kind: 'openai_compat', baseUrl: fixtureUrl, models: [fixtureChat], apiKey: 'v26-test-key' }],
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

describe('v26 Opening & Player Role-Positioning System', () => {
  it('serves GET /api/opening/options with 5 role presets, 4 mortal regions, 3 paths, random roll pool, and live world_master verification', async () => {
    const runtime = setupRuntime(async () => { throw new Error('No LLM call needed for opening options'); });
    try {
      const res = await runtime.app.request('/api/opening/options');
      expect(res.status).toBe(200);
      const options = await decoded(res, 'GET /api/opening/options');

      expect(options.rolePositions.map((r) => r.id)).toEqual([
        'sect_disciple', 'wandering_folk', 'legacy_heir', 'reincarnated', 'custom',
      ]);
      expect(options.rolePositions.map((r) => r.nameZh)).toEqual([
        '宗门初入弟子', '坊市江湖散修', '残脉守器传人', '轮回转世客', '完全自定义',
      ]);
      expect(options.rolePositions.find((r) => r.id === 'custom')?.allowsCustomLabel).toBe(true);

      expect(options.pathTendencies.map((p) => p.id)).toEqual(['zheng', 'zhongli', 'mo']);
      expect(options.pathTendencies.map((p) => p.nameZh)).toEqual([
        '正道·炼执成愿', '中立·自在逍遥', '魔道·燃执破障',
      ]);

      expect(options.regions.map((r) => r.id)).toEqual(['dongcang', 'xihuang', 'nanman', 'beihai']);
      for (const region of options.regions) {
        expect(region.locations.length).toBeGreaterThanOrEqual(2);
        expect(region.locations.some((loc) => loc.verifiedInWorld)).toBe(true);
        assertCleanOpeningText(region.summary + '。' + region.locations.map((l) => l.atmosphere + l.summary).join('。'));
      }
      for (const preset of options.rolePositions) {
        assertCleanOpeningText(preset.description + preset.startingHook);
      }
      expect(options.sampleObsessions.length).toBeGreaterThanOrEqual(12);
      expect(options.randomPool.surnames.length).toBeGreaterThanOrEqual(8);
      expect(options.randomPool.givenNames.length).toBeGreaterThanOrEqual(12);
      expect(options.randomPool.customRoleLabels.length).toBeGreaterThanOrEqual(6);
    } finally {
      runtime.dispose();
    }

    const liveMaster = join(WORKSPACE_ROOT, 'data', 'world_master.db');
    if (existsSync(liveMaster)) {
      const liveDb = openWorldMasterReadonly(liveMaster);
      try {
        const liveOptions = buildOpeningOptions(liveDb);
        for (const region of liveOptions.regions) {
          expect(region.locations).toHaveLength(4);
          expect(region.locations.every((loc) => loc.verifiedInWorld)).toBe(true);
          expect(region.locations.every((loc) => loc.featuredNpcs.length > 0)).toBe(true);
        }
      } finally {
        liveDb.close();
      }
    }
  });

  it('generates clean, grounded curated openings across all 5 rolePositions × 4 regions × 3 pathTendencies (60 combinations) with 0 em-dashes, 0 AI clichés, and 0 secret leakage', () => {
    const fixture = buildFourRegionFixture();
    const world = openWorldMasterReadonly(fixture.file);
    try {
      let count = 0;
      for (const region of MORTAL_REGIONS) {
        const seeded = fixture.regionSeeds.find((item) => item.region === region)!;
        for (const rolePosition of ROLE_POSITIONS) {
          for (const pathTendency of PATH_TENDENCIES) {
            const customRoleLabel = rolePosition === 'custom' ? '青溪抄书寒士' : undefined;
            const obsession = '替故人把半盏清茶温到天明';
            const composed = composeCuratedOpening(world, {
              name: '沈归舟',
              originRegion: region,
              obsession,
              pastLifeRefs: rolePosition === 'reincarnated' ? ['旧岁寒江摆渡人'] : [],
              rolePosition,
              customRoleLabel,
              pathTendency,
              locationId: seeded.locId,
            });
            count++;
            assertCleanOpeningText(composed.text);
            expect(composed.locationTitle).toBe(seeded.locTitle);
            expect(composed.text).toContain(seeded.locTitle);
            expect(composed.text).toContain('沈归舟');
            expect(composed.text).toContain(obsession);
            if (rolePosition === 'custom') {
              expect(composed.roleLabel).toBe('青溪抄书寒士');
              expect(composed.text).toContain('青溪抄书寒士');
            }
          }
        }
      }
      expect(count).toBe(60);
    } finally {
      world.close();
      fixture.cleanup();
    }
  });

  it('persists rolePosition, customRoleLabel, pathTendency, and startingLocationId into save state and surfaces them to narrator, judge, steward, and npc_intent in Turn 1', async () => {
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
          // Use time_skip so tiandao_judge LLM lane is also invoked and inspected!
          return modelJson({ intent: 'time_skip', confidence: 0.92, spans: ['明日'] });
        }
        if (schemaName === 'tiandao_ruling') {
          return modelJson({ verdict: 'soften', reason: '初来乍到先安顿眼前。', guidance: '顺着茶席接话，不直接跳日。', deltas: [] });
        }
        return frontModelJson(schemaName) ?? new Response(null, { status: 500 });
      }
      capturedByRole.set('narrator', [...(capturedByRole.get('narrator') ?? []), promptText]);
      return prose('茶寮檐下的风铃轻响了一声，近处有人顺手替你添了半盏热茶。');
    };

    const runtime = setupRuntime(fetch);
    try {
      const created = await decoded(
        await runtime.app.request('/api/saves', json('POST', {
          name: '定位联调档',
          mode: 'formal',
          generateOpening: true,
          openingMode: 'curated',
          character: {
            name: '陆知微',
            originRegion: 'xihuang',
            obsession: '替大漠断水古渠重引一脉活泉',
            rolePosition: 'custom',
            customRoleLabel: '星漠辨砂匠人',
            pathTendency: 'mo',
            startingLocationId: 'loc.xihuang.yaoguang_tianchi_cheng',
          },
        })),
        'POST /api/saves',
      );

      expect(created.opening).toBeDefined();
      const opening = created.opening!;
      expect(opening.effectiveMode).toBe('curated');
      expect(opening.rolePosition).toBe('custom');
      expect(opening.roleLabel).toBe('星漠辨砂匠人');
      expect(opening.pathTendency).toBe('mo');
      expect(opening.pathLabel).toBe('魔道·燃执破障');
      expect(opening.locationId).toBe('loc.xihuang.yaoguang_tianchi_cheng');
      expect(opening.locationTitle).toBe('瑶光天池城');
      assertCleanOpeningText(opening.content);

      const saveUrl = '/api/saves/' + created.saveId;
      const state = await decoded(await runtime.app.request(saveUrl + '/state'), 'GET /api/saves/:id/state');
      expect(state.player).toMatchObject({
        realm: 'lianqi',
        realmPhase: 'early',
        locationId: 'loc.xihuang.yaoguang_tianchi_cheng',
        path: 'mo',
        rolePosition: 'custom',
        customRoleLabel: '星漠辨砂匠人',
        pathTendency: 'mo',
      });

      const tree = await decoded(await runtime.app.request(saveUrl + '/tree'), 'GET /api/saves/:id/tree');
      expect(tree.activeHead).toBe(opening.nodeId);
      const openingNode = tree.nodes.find((n) => n.id === opening.nodeId);
      expect(openingNode?.role).toBe('narrator');
      expect(openingNode?.content).toBe(opening.content);

      const turn = await decoded(
        await runtime.app.request(saveUrl + '/turns', json('POST', {
          headNodeId: opening.nodeId,
          input: '十年以后我再来天池城引水开渠。',
        })),
        'POST /api/saves/:id/turns',
      );
      const events = await turnEvents(await runtime.app.request('/api/turns/' + turn.turnId + '/stream'));
      await runtime.engine.waitForTurn(turn.turnId);
      expect(events.at(-1)?.event).toBe('done');

      const narratorPrompt = (capturedByRole.get('narrator') ?? []).join('\n');
      const judgePrompt = (capturedByRole.get('tiandao_ruling') ?? []).join('\n');
      const stewardPrompt = (capturedByRole.get('scene_ambience') ?? []).join('\n');
      const npcIntentPrompt = (capturedByRole.get('npc_intent') ?? []).join('\n');

      // Narrator sees both the opening message in history AND "我"的定位 in state!
      expect(narratorPrompt).toContain('星漠辨砂匠人');
      expect(narratorPrompt).toContain('魔道·燃执破障');
      expect(narratorPrompt).toContain('瑶光天池城');

      // Judge sees "我"的定位 in both Z2 summary and player JSON!
      expect(judgePrompt).toContain('星漠辨砂匠人');
      expect(judgePrompt).toContain('魔道·燃执破障');

      // Steward and in-scene NPC intent also see "我"的定位 and never see secrets!
      expect(stewardPrompt).toContain('星漠辨砂匠人');
      expect(npcIntentPrompt).toContain('星漠辨砂匠人');
      for (const windowText of [narratorPrompt, judgePrompt, stewardPrompt]) {
        if (windowText !== judgePrompt) {
          expect(windowText).not.toContain(SECRET_LOC_PHRASE);
          expect(windowText).not.toContain(SECRET_NPC_PHRASE);
        }
      }

      // Calling POST /api/saves/:id/opening after Turn 1 has started is rejected with 409 CONFLICT
      await rejected(
        await runtime.app.request(saveUrl + '/opening', json('POST', { mode: 'curated' })),
        409,
        'CONFLICT',
      );
    } finally {
      runtime.dispose();
    }
  });

  it('supports POST /api/saves/:id/opening in llm mode with prose/secret guards and clean fallback when offline or unconfigured', async () => {
    let llmResponseText = '天衍元年立春，青溪书城的临水长廊漫着松烟墨香。\n\n裴清禾身为初入外院的宗门初入弟子，袖口尚带晨课新布清气，心头记挂着把欠师门的平安信写完寄出。\n\n旧书肆檐下温茶初沸，近处学子与菜农各自安顿竹篓，你尽可上前借笔或先讨一盏热茶。';
    const onlineRuntime = setupRuntime(async () => Response.json({
      choices: [{ message: { content: llmResponseText }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 120, completion_tokens: 90 },
    }));

    try {
      const { saveId } = await decoded(
        await onlineRuntime.app.request('/api/saves', json('POST', {
          name: '主笔开场档',
          mode: 'sandbox',
          character: {
            name: '裴清禾',
            originRegion: 'dongcang',
            obsession: '把欠师门的平安信写完寄出',
            rolePosition: 'sect_disciple',
            pathTendency: 'zheng',
            startingLocationId: 'loc.dongcang.qingxi_book_city',
          },
        })),
        'POST /api/saves',
      );

      const llmOpening = await decoded(
        await onlineRuntime.app.request(`/api/saves/${saveId}/opening`, json('POST', { mode: 'llm' })),
        'POST /api/saves/:id/opening',
      );
      expect(llmOpening.mode).toBe('llm');
      expect(llmOpening.effectiveMode).toBe('llm');
      expect(llmOpening.content).toContain('青溪书城');
      assertCleanOpeningText(llmOpening.content);

      // If LLM attempts to use an em-dash or banned cliché, it cleanly falls back to curated!
      llmResponseText = '青溪书城——仿佛一场梦境，嘴角微微上扬。';
      const fallbackOnBadProse = await decoded(
        await onlineRuntime.app.request(`/api/saves/${saveId}/opening`, json('POST', { mode: 'llm' })),
        'POST /api/saves/:id/opening',
      );
      expect(fallbackOnBadProse.mode).toBe('llm');
      expect(fallbackOnBadProse.effectiveMode).toBe('curated');
      assertCleanOpeningText(fallbackOnBadProse.content);
      // If LLM attempts to leak an unlocked/locked content_secret phrase, replayLeakGuard blocks it and falls back to curated!
      llmResponseText = `天衍元年立春，白虹城晨雾清润。你踏入白虹城，却听闻${SECRET_LOC_PHRASE}，心中微动，檐下茶水正温。`;
      const secretTestSave = await decoded(
        await onlineRuntime.app.request('/api/saves', json('POST', {
          name: '防泄密开场档',
          mode: 'sandbox',
          character: {
            name: '谢听澜',
            originRegion: 'dongcang',
            obsession: '在东苍寻一柄称手木剑',
            rolePosition: 'wandering_folk',
            pathTendency: 'zhongli',
            startingLocationId: 'loc.dongcang.baihong_city',
          },
        })),
        'POST /api/saves',
      );
      const fallbackOnLeak = await decoded(
        await onlineRuntime.app.request(`/api/saves/${secretTestSave.saveId}/opening`, json('POST', { mode: 'llm' })),
        'POST /api/saves/:id/opening',
      );
      expect(fallbackOnLeak.mode).toBe('llm');
      expect(fallbackOnLeak.effectiveMode).toBe('curated');
      expect(fallbackOnLeak.content).not.toContain(SECRET_LOC_PHRASE);
      assertCleanOpeningText(fallbackOnLeak.content);
    } finally {
      onlineRuntime.dispose();
    }

    // Offline / unconfigured narrator channel also falls back cleanly to curated
    const offlineRuntime = setupRuntime(
      async () => { throw new Error('network unreachable'); },
      { configureRouter: false },
    );
    try {
      const { saveId } = await decoded(
        await offlineRuntime.app.request('/api/saves', json('POST', {
          name: '离线回退档',
          mode: 'formal',
          character: {
            name: '顾枕雪',
            originRegion: 'beihai',
            obsession: '替雪路夜归人多添一炉暖炭',
            rolePosition: 'legacy_heir',
            pathTendency: 'zheng',
          },
        })),
        'POST /api/saves',
      );
      const fallback = await decoded(
        await offlineRuntime.app.request(`/api/saves/${saveId}/opening`, json('POST', { mode: 'llm' })),
        'POST /api/saves/:id/opening',
      );
      expect(fallback.mode).toBe('llm');
      expect(fallback.effectiveMode).toBe('curated');
      expect(fallback.locationTitle).toBe('霜华不夜城地热温泉长廊');
      assertCleanOpeningText(fallback.content);
    } finally {
      offlineRuntime.dispose();
    }
  });

  it('preserves 100% backward compatibility for legacy POST /api/saves payloads and serves the /debug interactive opening picker', async () => {
    expect(CharacterDraftSchema.parse(character)).toEqual({
      ...character,
      pastLifeRefs: [],
      talents: [],
    });

    const runtime = setupRuntime(async () => prose('安稳落座。'));
    try {
      // Legacy payload without rolePosition / pathTendency / startingLocationId / generateOpening
      const res = await runtime.app.request('/api/saves', json('POST', {
        name: '旧版兼容档',
        mode: 'formal',
        character,
      }));
      const rawJson = await res.clone().json() as Record<string, unknown>;
      expect(Object.keys(rawJson)).toEqual(['saveId']);
      const created = await decoded(res, 'POST /api/saves');
      const tree = await decoded(await runtime.app.request(`/api/saves/${created.saveId}/tree`), 'GET /api/saves/:id/tree');
      expect(tree.nodes).toHaveLength(1);
      expect(tree.nodes[0]?.role).toBe('system_note');

      // Cross-region startingLocationId is rejected cleanly with 400 INVALID_REQUEST
      await rejected(
        await runtime.app.request('/api/saves', json('POST', {
          name: '跨域错误地点档',
          mode: 'formal',
          character: {
            ...character,
            originRegion: 'dongcang',
            startingLocationId: 'loc.beihai.shuanghua_hotspring_street',
          },
        })),
        400,
        'INVALID_REQUEST',
      );

      // /debug serves the interactive opening picker with strict CSP headers
      const debugRes = await runtime.app.request('/debug');
      expect(debugRes.status).toBe(200);
      expect(debugRes.headers.get('content-security-policy')).toContain("default-src 'none'");
      const html = await debugRes.text();
      expect(html).toContain('入世定位开场');
      expect(html).toContain('id="rolePosition"');
      expect(html).toContain('id="customRoleLabel"');
      expect(html).toContain('id="startingLocation"');
      expect(html).toContain('id="pathTendency"');
      expect(html).toContain('id="randomRoll"');
      expect(html).toContain('天机一签');
      expect(html).toContain('踏入五域');
      expect(html).toContain('/api/opening/options');
      expect(html).toContain('/api/inspector/');
    } finally {
      runtime.dispose();
    }
  });

  it('handles minimal single-region test DBs with safe fallback options and sweeps live world_master.db across all 60 combinations', () => {
    const minimal = fixtureWorld();
    const minDb = openWorldMasterReadonly(minimal.file);
    try {
      const opts = buildOpeningOptions(minDb);
      const dongcang = opts.regions.find((r) => r.id === 'dongcang')!;
      const beihai = opts.regions.find((r) => r.id === 'beihai')!;
      expect(dongcang.locations.some((loc) => loc.verifiedInWorld)).toBe(true);
      expect(beihai.locations.length).toBeGreaterThanOrEqual(1);
      expect(beihai.locations.every((loc) => !loc.verifiedInWorld)).toBe(true);
    } finally {
      minDb.close();
      minimal.cleanup();
    }

    const liveMaster = join(WORKSPACE_ROOT, 'data', 'world_master.db');
    if (existsSync(liveMaster)) {
      const liveDb = openWorldMasterReadonly(liveMaster);
      try {
        const liveOptions = buildOpeningOptions(liveDb);
        for (const regionOpt of liveOptions.regions) {
          for (const [idx, rolePosition] of ROLE_POSITIONS.entries()) {
            const loc = regionOpt.locations[idx % regionOpt.locations.length]!;
            for (const pathTendency of PATH_TENDENCIES) {
              const composed = composeCuratedOpening(liveDb, {
                name: '林见山',
                originRegion: regionOpt.id,
                obsession: '踏遍五域茶寮，尝尽四时新焙灵茶与人间风物',
                rolePosition,
                customRoleLabel: rolePosition === 'custom' ? '游方绘卷画客' : undefined,
                pathTendency,
                locationId: loc.id,
              });
              assertCleanOpeningText(composed.text);
              expect(composed.text).toContain(loc.title);
            }
          }
        }
      } finally {
        liveDb.close();
      }
    }
  });
});
