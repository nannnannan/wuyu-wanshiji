import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  ActiveStorySpineSchema,
  CrisisTemplateSchema,
  LensViewSchema,
  NarratorBriefSchema,
  StoryArcActSchema,
  StoryArcCatalogSchema,
  StoryArcSchema,
} from '../packages/shared/src/index.ts';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import type { NarratorBrief, StoryArcCatalog } from '../packages/shared/src/index.ts';
import { projectLens } from '../apps/server/src/engine/prompt-lens.ts';
import { createApp } from '../apps/server/src/api/index.ts';
import { activate } from '../apps/server/src/context/activate/index.ts';
import { assembleFrontLayout, frontScenePrefix } from '../apps/server/src/context/layout/index.ts';
import { chooseCrisis } from '../apps/server/src/domain/crises/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { FEATURED_HEROINE_CATALOG, resolveOpeningHeroine } from '../apps/server/src/domain/opening/index.ts';
import {
  buildStoryArcIndex,
  formatStorySpinePrompt,
  loadStoryArcCatalog,
  resolveActiveStorySpines,
} from '../apps/server/src/domain/story-arcs/index.ts';
import { createEngine, EngineError } from '../apps/server/src/engine/index.ts';
import type { EngineOptions } from '../apps/server/src/engine/index.ts';
import { createLeakGuard } from '../apps/server/src/engine/pipeline/leak-guard.ts';
import { freezeBrief } from '../apps/server/src/engine/pipeline/brief.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import { openReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import { ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { FinalResult, ModelCall, RouteOptions } from '../apps/server/src/infra/router/index.ts';
import { defaultCleaner, makeReq, makeSnap, openFixture } from './context-fixture.ts';
import { makeBundle, npcId, privateText, stamp, tempDirectory } from './helpers.ts';
import { defaultAnswer, ferry, manualClock, s5, say, target, textResult, usage } from './s5-fixture.ts';

function sampleCatalog(): StoryArcCatalog {
  return {
    schemaVersion: 1,
    updatedAt: '2026-12-25',
    arcs: [
      {
        id: 'arc.dongcang.01_grain_debt',
        title: '白旗空船与青莲血契',
        scope: 'regional',
        regions: ['dongcang'],
        tone: '魔道血劫',
        premise: '春汛大雾封港，青莲圩十二村谷种一夜被劫，幽月魔阁水鬼借机以十年血租逼压渡口佃户。',
        stakes: '若坐视不理，六十户秋收尽丧，下游水闸航道尽归魔阁掌印。',
        relatedCrisisIds: ['p-dongcang-white-flags'],
        keyNpcIds: [npcId, 'npc.dongcang.qi_zhuying'],
        factionIds: ['sect.dongcang.youyue_darkpeak_oath_court'],
        secretRealmIds: ['secret.dongcang.ink_spring'],
        acts: [
          {
            stage: 1,
            phase: 'rumor',
            title: '第一幕：白旗空船',
            summary: '渡口流传十二艘粮船吃水诡异，船工夜间失踪，灶灰缸里藏着旧竹饭牌。',
            entryIds: ['rumor.dongcang.grain_tally', 'event.dongcang.gate_check'],
            triggerHint: '探查渡口粮船或打听守闸苗嫂',
          },
          {
            stage: 2,
            phase: 'escalation',
            title: '第二幕：血印封闸',
            summary: '九出十三归血契摊在埠头，水鬼封闸断粮，暗桩截杀报官船工。',
            entryIds: ['event.dongcang.blood_lease', 'secret.dongcang.ink_spring'],
            triggerHint: '追查血契账目或潜入芦荡废窑',
          },
          {
            stage: 3,
            phase: 'climax',
            title: '第三幕：破坞焚契',
            summary: '暗水船坞现世，谷种藏于废窑深处，祁逐影率水鬼死守水闸。',
            entryIds: ['macro.dongcang.white_flags', 'npc.dongcang.qi_zhuying'],
            triggerHint: '正面强攻船坞或引正道巡河使围剿',
          },
          {
            stage: 4,
            phase: 'aftermath',
            title: '第四幕：稀秧余债',
            summary: '血契虽毁而三名船工骸骨难全，青莲圩抢插晚秧，新仇刻上界碑。',
            entryIds: ['event.dongcang.late_seedlings'],
            triggerHint: '清算干股暗线与后续秋收账目',
          },
        ],
        crossArcLinks: ['arc.dongcang.02_moon_pool', 'arc.xihuang.01_kiln_ember'],
      },
      {
        id: 'arc.dongcang.02_moon_pool',
        title: '暗峰潭底双月换壳案',
        scope: 'regional',
        regions: ['dongcang'],
        tone: '宗门权争',
        premise: '十二年一度中秋月会，暗峰潭底现双月虚影，幽月老魔图谋夺舍巡界弟子。',
        stakes: '青霄边界剑玉矿脉易主，三名真传弟子魂飞魄散。',
        relatedCrisisIds: ['p-dongcang-second-moon'],
        keyNpcIds: ['npc.dongcang.lu_xingchen'],
        factionIds: ['sect.dongcang.qingxiao_thirty_six_peaks'],
        acts: [
          {
            stage: 1,
            phase: 'rumor',
            title: '第一幕：潭影异常',
            summary: '老筏工洗桨时看见潭底浮出第二轮冷月，潭水渐黑。',
            entryIds: ['rumor.dongcang.twin_moon'],
            triggerHint: '沿银月地下河查勘潭水异象',
          },
          {
            stage: 2,
            phase: 'escalation',
            title: '第二幕：雾锁外峰',
            summary: '青霄巡脉弟子折损山雾，山脚茶棚老妇连夜捧水认魂。',
            entryIds: ['event.dongcang.moon_mist'],
            triggerHint: '循雾阵裂隙追索失踪弟子',
          },
          {
            stage: 3,
            phase: 'climax',
            title: '第三幕：潭心斩阵',
            summary: '借月换壳阵眼全开，剑气与魔扇于潭心硬撼。',
            entryIds: ['macro.dongcang.second_moon'],
          },
        ],
        crossArcLinks: ['arc.dongcang.01_grain_debt'],
      },
      {
        id: 'arc.dongcang.03_unlinked_tide',
        title: '听涛港十钟海雾劫',
        scope: 'regional',
        regions: ['dongcang'],
        tone: '魔道血劫',
        premise: '九口潮钟外响起第十声假钟，渔舟被诱入沉船死涡索珠赎命。',
        stakes: '熟水老舵手遭挑筋探墓，东苍海港航运断绝。',
        relatedCrisisIds: ['i-dongcang-tenth-bell'],
        keyNpcIds: ['npc.dongcang.jiang_wuxie'],
        factionIds: ['sect.dongcang.tinghai_shrine_tide_bells'],
        acts: [
          {
            stage: 1,
            phase: 'rumor',
            title: '第一幕：第十声钟',
            summary: '无风起雾夜，渔火灭于礁背，港内传开第十声邪钟。',
            entryIds: ['rumor.dongcang.tenth_bell'],
          },
          {
            stage: 2,
            phase: 'escalation',
            title: '第二幕：珠换人命',
            summary: '避水珠裂壳返港，寒江暗堂逼渔户凑珠赎船。',
            entryIds: ['event.dongcang.pearl_ransom'],
          },
          {
            stage: 3,
            phase: 'climax',
            title: '第三幕：沉舱碎钟',
            summary: '剑气劈沉盗来古钟，沉船暗仓死斗骤起。',
            entryIds: ['macro.dongcang.tenth_bell'],
          },
        ],
      },
      {
        id: 'arc.xihuang.01_kiln_ember',
        title: '神火城十三炉灰劫',
        scope: 'regional',
        regions: ['xihuang'],
        tone: '魔器脱困',
        premise: '西荒神火城暗藏第十三座废炉，劫灰暗燃牵动赤脉震荡。',
        stakes: '沙海商路焚毁，铸炉坊半数炉火熄灭。',
        relatedCrisisIds: ['i-xihuang-thirteenth-kiln'],
        keyNpcIds: ['npc.xihuang.yan_chijiao'],
        factionIds: ['sect.xihuang.shenhuo_whetstone_stele_sword_hall'],
        acts: [
          {
            stage: 1,
            phase: 'rumor',
            title: '第一幕：灰炉余烟',
            summary: '城西废窑夜半冒出青烟，铁匠铺铜锤自行发烫。',
            entryIds: ['rumor.xihuang.kiln_smoke'],
          },
          {
            stage: 2,
            phase: 'escalation',
            title: '第二幕：赤脉断流',
            summary: '地火管网受阻，外城炉坊接连爆裂。',
            entryIds: ['event.xihuang.kiln_crack'],
          },
          {
            stage: 3,
            phase: 'climax',
            title: '第三幕：破炉镇器',
            summary: '十三炉阵眼失控，各方强者赴炉口争锋。',
            entryIds: ['macro.xihuang.thirteenth_kiln'],
          },
        ],
      },
      {
        id: 'arc.waihai.01_lodestone_tide',
        title: '外海磁石暗潮线',
        scope: 'cross_domain',
        regions: ['waihai', 'global'],
        tone: '界海动荡',
        premise: '外海磁石沙洲移位，牵动五域商船罗盘失灵与海渊妖族北窥。',
        stakes: '跨海灵材航线停摆，沿海宗门补给断层。',
        relatedCrisisIds: [],
        keyNpcIds: ['npc.waihai.cang_hailan'],
        factionIds: ['sect.waihai.dongming_four_seas_halls'],
        acts: [
          {
            stage: 1,
            phase: 'rumor',
            title: '第一幕：罗盘偏针',
            summary: '外海返港船队罗盘集体偏西三寸，船底沾满铁砂。',
            entryIds: ['rumor.waihai.compass_drift'],
          },
          {
            stage: 2,
            phase: 'escalation',
            title: '第二幕：暗礁封港',
            summary: '两艘运矿大船触礁倾覆，四海堂加收护航重税。',
            entryIds: ['event.waihai.reef_blockade'],
          },
          {
            stage: 3,
            phase: 'climax',
            title: '第三幕：海渊裂口',
            summary: '磁石主柱沉浮海面，海渊大妖率潮兵逼近外岛。',
            entryIds: ['macro.waihai.lodestone_eruption'],
          },
        ],
      },
    ],
  };
}

describe('V5.0 · Story-Arc Spine & Causal Continuity Engine', () => {
  it('validates StoryArcCatalog, StoryArc, StoryArcAct, ActiveStorySpine, and backward-compatible NarratorBrief schemas', () => {
    const catalog = sampleCatalog();
    expect(StoryArcCatalogSchema.parse(catalog)).toEqual(catalog);
    expect(StoryArcSchema.parse(catalog.arcs[4])).toMatchObject({ scope: 'cross_domain', regions: ['waihai', 'global'] });

    expect(StoryArcActSchema.safeParse({
      stage: 5, phase: 'rumor', title: '越界幕', summary: '非法幕次', entryIds: [],
    }).success).toBe(false);
    expect(StoryArcActSchema.safeParse({
      stage: 1, phase: 'invalid_phase', title: '非法阶段', summary: '非法', entryIds: [],
    }).success).toBe(false);
    expect(StoryArcSchema.safeParse({
      ...catalog.arcs[0], regions: [],
    }).success).toBe(false);
    expect(StoryArcSchema.safeParse({
      ...catalog.arcs[0], unknownField: true,
    }).success).toBe(false);

    const legacyBrief: NarratorBrief = {
      v: 3,
      userNodeId: 'u1',
      sceneEpoch: 1,
      verdict: null,
      lore: [],
      cast: [],
      ambience: null,
      recall: [],
      hint: null,
      news: [],
      arcClues: [],
      degraded: [],
    };
    expect(NarratorBriefSchema.parse(legacyBrief)).toEqual(legacyBrief);

    const spine = ActiveStorySpineSchema.parse({
      arcId: 'arc.dongcang.01_grain_debt',
      title: '白旗空船与青莲血契',
      scope: 'regional',
      regions: ['dongcang'],
      currentStage: 1,
      currentPhase: 'rumor',
      currentActTitle: '第一幕：白旗空船',
      currentActSummary: '渡口流传十二艘粮船吃水诡异。',
      nextActTitle: '第二幕：血印封闸',
      nextActHint: '探查渡口粮船',
      stakes: '六十户秋收尽丧。',
      matchedBy: ['region:dongcang'],
    });
    expect(NarratorBriefSchema.parse({ ...legacyBrief, storySpines: [spine] }).storySpines).toEqual([spine]);
  });

  it('gracefully degrades to empty catalog when arcs.json is missing and rejects malformed files when present', () => {
    const tmp = tempDirectory();
    try {
      expect(loadStoryArcCatalog(tmp.path)).toEqual({ schemaVersion: 1, updatedAt: '', arcs: [] });
      expect(loadStoryArcCatalog(join(tmp.path, 'nonexistent', 'content'))).toEqual({
        schemaVersion: 1,
        updatedAt: '',
        arcs: [],
      });

      const contentDir = join(tmp.path, 'content', 'story-arcs');
      mkdirSync(contentDir, { recursive: true });
      const catalog = sampleCatalog();
      writeFileSync(join(contentDir, 'arcs.json'), '\uFEFF' + JSON.stringify(catalog), 'utf8');
      expect(loadStoryArcCatalog(tmp.path)).toEqual(catalog);
      expect(loadStoryArcCatalog(join(tmp.path, 'content'))).toEqual(catalog);

      writeFileSync(join(contentDir, 'arcs.json'), JSON.stringify({ schemaVersion: 2, updatedAt: '2026', arcs: [] }), 'utf8');
      expect(() => loadStoryArcCatalog(tmp.path)).toThrow();
    } finally {
      tmp.cleanup();
    }
  });

  it('builds lookup indices, scores crisis/NPC/region/cross-arc links, infers acts, and formats bounded prompts without em-dashes', () => {
    const index = buildStoryArcIndex(sampleCatalog());
    expect(index.byCrisis.get('p-dongcang-white-flags')?.map((a) => a.id)).toEqual(['arc.dongcang.01_grain_debt']);
    expect(index.byNpc.get(npcId)?.map((a) => a.id)).toEqual(['arc.dongcang.01_grain_debt']);
    expect(index.byFaction.get('sect.dongcang.qingxiao_thirty_six_peaks')?.map((a) => a.id)).toEqual(['arc.dongcang.02_moon_pool']);
    expect(index.byEntry.get('event.dongcang.blood_lease')?.map((a) => a.id)).toEqual(['arc.dongcang.01_grain_debt']);
    expect(index.byRegion.get('waihai')?.map((a) => a.id)).toEqual(['arc.waihai.01_lodestone_tide']);

    // 1) Region-only trigger selects regional arcs in stage 1 (rumor)
    const regionOnly = resolveActiveStorySpines(index, {
      region: 'xihuang',
      activeCrisisIds: [],
      activeFortuneRefs: [],
      actorIds: [],
      recentLoreIds: [],
    });
    expect(regionOnly.spines[0]).toMatchObject({
      arcId: 'arc.xihuang.01_kiln_ember',
      currentStage: 1,
      currentPhase: 'rumor',
      nextActTitle: '第二幕：赤脉断流',
    });

    // 2) NPC + crossArcLinks: arc 01 hits NPC (+35) + region (+12), boosts same-region cross-link arc 02 (+8) over arc 03,
    //    while NOT boosting cross-region arc.xihuang.01_kiln_ember
    const npcAndCross = resolveActiveStorySpines(index, {
      region: 'dongcang',
      activeCrisisIds: [],
      activeFortuneRefs: [],
      actorIds: [npcId],
      recentLoreIds: [],
    });
    expect(npcAndCross.spines.map((s) => s.arcId)).toEqual([
      'arc.dongcang.01_grain_debt',
      'arc.dongcang.02_moon_pool',
    ]);
    expect(npcAndCross.spines[0]!.currentStage).toBe(1);
    expect(npcAndCross.spines[1]!.matchedBy).toContain('cross_arc:arc.dongcang.01_grain_debt');

    // 3) Act progression: escalation -> climax -> aftermath
    const stage2 = resolveActiveStorySpines(index, {
      region: 'dongcang',
      activeCrisisIds: [],
      activeFortuneRefs: [],
      actorIds: [npcId],
      recentLoreIds: ['event.dongcang.blood_lease'],
    });
    expect(stage2.spines[0]).toMatchObject({
      arcId: 'arc.dongcang.01_grain_debt',
      currentStage: 2,
      currentPhase: 'escalation',
      nextActTitle: '第三幕：破坞焚契',
    });
    expect(stage2.boostEntryIds).toContain('event.dongcang.blood_lease');
    expect(stage2.boostEntryIds).toContain('macro.dongcang.white_flags');

    const stage4 = resolveActiveStorySpines(index, {
      region: 'dongcang',
      activeCrisisIds: [],
      activeFortuneRefs: [],
      actorIds: [npcId],
      recentLoreIds: ['event.dongcang.late_seedlings'],
    });
    expect(stage4.spines[0]).toMatchObject({
      arcId: 'arc.dongcang.01_grain_debt',
      currentStage: 4,
      currentPhase: 'aftermath',
    });
    expect(stage4.spines[0]!.nextActTitle).toBeUndefined();

    // 4) Crisis match (+100) outranks non-crisis arc even with NPC+faction+entry hits and prioritizes climax act
    const crisisWin = resolveActiveStorySpines(index, {
      region: 'dongcang',
      activeCrisisIds: ['i-dongcang-tenth-bell'],
      activeFortuneRefs: ['rumor.dongcang.twin_moon'],
      actorIds: ['npc.dongcang.lu_xingchen'],
      recentLoreIds: ['sect.dongcang.qingxiao_thirty_six_peaks'],
      maxBoostIds: 4,
    });
    expect(crisisWin.spines[0]).toMatchObject({
      arcId: 'arc.dongcang.03_unlinked_tide',
      currentStage: 3,
      currentPhase: 'climax',
    });
    expect(crisisWin.spines[0]!.matchedBy).toContain('crisis:i-dongcang-tenth-bell');
    expect(crisisWin.boostEntryIds.length).toBeLessThanOrEqual(4);
    expect(crisisWin.boostEntryIds[0]).toBe('macro.dongcang.tenth_bell');

    // 5) Prompt formatter respects maxChars and eliminates em-dashes
    const prompt420 = formatStorySpinePrompt(crisisWin.spines, 420);
    expect(prompt420).toContain('【当前因果主线与势局脉络】');
    expect(prompt420).toContain('《听涛港十钟海雾劫》');
    expect([...prompt420].length).toBeLessThanOrEqual(420);
    expect(prompt420).not.toContain('——');

    const prompt110 = formatStorySpinePrompt(crisisWin.spines, 110);
    expect([...prompt110].length).toBeLessThanOrEqual(110);
    expect(prompt110).not.toContain('——');
    expect(formatStorySpinePrompt([], 420)).toBe('');
  });

  it('activates boostEntryIds via activeArcSourceRefs in activate() while respecting realm and region gates', async () => {
    const f = openFixture({
      ...makeBundle(),
      entries: [
        ...makeBundle().entries,
        {
          id: 'rumor.dongcang.grain_tally',
          title: '青莲圩旧竹饭牌',
          category: 'rumor_lore',
          region: 'dongcang',
          summary_compact: '渡口流传十二艘粮船吃水诡异，竹饭牌藏于灶灰缸中。',
          content_core: '守闸苗嫂暗中收拢遇害船工留下的竹饭牌，等候查案之人核对吃水刻痕。',
          keys: [{ key: '竹饭牌', kind: 'primary' }],
          body_json: { teller: '苗嫂', rumor: '十二粮船夜半空舱', certainty: 'contested', hook: '核对水尺竹牌' },
        },
        {
          id: 'macro.dongcang.locked_realm',
          title: '九天玄阙秘典',
          category: 'event_tianmo',
          region: 'dongcang',
          realm_visibility: 9,
          summary_compact: '高阶天界事变，炼气修士无从知悉。',
          content_core: '此乃仙阶绝密事变。',
          keys: [{ key: '九天玄阙', kind: 'primary' }],
          body_json: { omens: ['星坠'], phases: ['天裂', '道陨'], response: ['闭关'], aftermath: '余劫未息' },
        },
      ],
    });
    try {
      const snap = makeSnap(f.index.revision);
      const req = makeReq(snap, '我只是来看看渡口风色。');
      const index = buildStoryArcIndex(sampleCatalog());
      const { boostEntryIds } = resolveActiveStorySpines(index, {
        region: 'dongcang',
        activeCrisisIds: [],
        activeFortuneRefs: [],
        actorIds: [npcId],
        recentLoreIds: [],
      });
      expect(boostEntryIds).toContain('rumor.dongcang.grain_tally');

      const withoutBoost = await activate(req, snap, f.view);
      expect(withoutBoost.candidates.find((c) => c.id === 'rumor.dongcang.grain_tally')).toBeUndefined();

      const withBoost = await activate(req, snap, f.view, {
        activeArcSourceRefs: [...boostEntryIds, 'macro.dongcang.locked_realm'],
      });
      expect(withBoost.ranked.find((c) => c.id === 'rumor.dongcang.grain_tally')?.hits).toContainEqual(
        expect.objectContaining({ channel: 'bound', detail: 'active_arc' }),
      );
      // Higher-realm entry must remain filtered out by realm visibility gate
      expect(withBoost.ranked.find((c) => c.id === 'macro.dongcang.locked_realm')).toBeUndefined();
    } finally {
      f.close();
    }
  });

  it('threads active crises and story spines through runFront -> NarratorBrief -> narrator prompt and blocks all locked secrets & em-dashes', async () => {
    const tmp = tempDirectory();
    const secretWatchword = '太古玄棺九幽密诏';
    const lockedSecretBody = '密档真相：' + secretWatchword + '，祁逐影实为私吞官盐内鬼。';
    const bundle = makeBundle();
    bundle.entries.push(
      {
        id: 'npc.dongcang.qi_zhuying',
        title: '祁逐影',
        category: 'npc_archetype',
        region: 'dongcang',
        summary_compact: '幽月魔阁水鬼头目，常驻东苍画舫运河埠。',
        content_core: '祁逐影常年在东苍水域盘剥粮船，手底养着水鬼铁钩手。',
        content_secret: lockedSecretBody,
        secret_gate: { flags: ['secret.npc.dongcang.qi_zhuying'] },
        keys: [{ key: '祁逐影', kind: 'primary' }],
        body_json: {
          occupation: '水鬼头目',
          surface: '冷笑索契',
          motive: '垄断水道血租',
          contradiction: '忌惮青霄巡使查账',
          voice: '按血指印。',
        },
      },
      {
        id: 'sect.dongcang.youyue_darkpeak_oath_court',
        title: '幽月魔阁',
        category: 'sect_force',
        region: 'dongcang',
        summary_compact: '盘踞东苍暗峰水道与阴暗山谷的魔道大宗。',
        content_core: '幽月魔阁以血契与暗税控制东苍水路，严惩叛逃门徒。',
        keys: [{ key: '幽月魔阁', kind: 'primary' }],
        body_json: { mandate: '暗峰血契', practice: '水鬼巡河', customs: ['立血契'], boundary: '违契必诛' },
      },
      {
        id: 'rumor.dongcang.grain_tally',
        title: '青莲圩竹饭牌',
        category: 'rumor_lore',
        region: 'dongcang',
        summary_compact: '守闸苗嫂收齐的竹饭牌刻着粮船吃水深浅。',
        content_core: '竹饭牌背面记有驳船暗号，现藏于苗嫂灶灰缸中。',
        keys: [{ key: '竹饭牌', kind: 'primary' }],
        body_json: { teller: '苗嫂', rumor: '十二粮船夜半空舱', certainty: 'contested', hook: '核对水尺竹牌' },
      },
    );

    const worldFile = join(tmp.path, 'world_master.db');
    seedWorldMaster(worldFile, bundle);
    const wdb = openWritableDb(worldFile);
    try {
      wdb.run('UPDATE lore_secrets SET leak_terms = ? WHERE entry_id = ?', JSON.stringify([secretWatchword]), 'npc.dongcang.qi_zhuying');
    } finally {
      wdb.close();
    }

    // Inject an arc whose summary/nextActHint deliberately embeds ——, secretHint, and locked secretWatchword
    const poisonedCatalog: StoryArcCatalog = {
      schemaVersion: 1,
      updatedAt: '2026-12-25',
      arcs: [
        {
          ...sampleCatalog().arcs[0]!,
          acts: sampleCatalog().arcs[0]!.acts.map((act) =>
            act.stage === 3
              ? {
                  ...act,
                  summary: act.summary + '——密档揭晓' + secretWatchword + '。secretHint:内鬼藏于窑底。',
                }
              : act.stage === 4
                ? { ...act, triggerHint: '查明' + secretWatchword + '——余债清算' }
                : act,
          ),
        },
      ],
    };

    const sent: { role: string; text: string }[] = [];
    const clock = manualClock();
    const router: NonNullable<EngineOptions['router']> = {
      async call<T>(call: ModelCall<T>, opts?: RouteOptions): Promise<FinalResult<T>> {
        sent.push({ role: call.role, text: call.messages.map((m) => m.text).join('\n') });
        if (call.output.type === 'json') {
          const json: unknown = call.role === 'intent_gate'
            ? { intent: 'daily', confidence: 0.9, spans: [] }
            : call.role === 'probe.lore'
              ? { picks: [] }
              : call.role === 'probe.undercurrent'
                ? { hint: null, sourceIds: [], unlockSuggest: [], arcClues: [] }
                : call.role === 'probe.memory'
                  ? { callbacks: [], continuity: [] }
                  : call.role === 'steward.scene'
                    ? { sensory: '冷雨打在芦苇湾。', crowd: '船工散去。', weather: '雨雾', rumors: [], offstage: [] }
                    : { npcId, stance: '守在渡口', desire: '查清粮船', beat: '低声提点', emotion: '沉静', withhold: [] };
          return { ...textResult(JSON.stringify(json)), json: json as T };
        }
        opts?.onEvent?.({ type: 'text', delta: defaultAnswer });
        return textResult(defaultAnswer) as FinalResult<T>;
      },
    };

    const engine = createEngine({
      dataDirectory: tmp.path,
      worldFile,
      clock,
      timeZone: 'Asia/Shanghai',
      storyArcs: poisonedCatalog,
      router,
    });

    try {
      // 1) Engine catalog API + HTTP GET /api/story-arcs + caching by loreRevision
      expect(engine.storyArcCatalog().arcs).toHaveLength(1);
      expect(engine.storyArcCatalog({ region: 'xihuang' }).arcs).toHaveLength(0);
      expect(engine.storyArcCatalog({ region: 'dongcang', scope: 'regional' }).arcs).toHaveLength(1);

      const worldRead = openReadonlyDb(worldFile);
      let app!: ReturnType<typeof createApp>;
      try {
        app = createApp({
          world: worldRead,
          dataDirectory: tmp.path,
          router: new ModelRouter({ fetch: async () => { throw new Error('offline'); } }),
          dev: true,
          story: engine,
          signal: new AbortController().signal,
          storyError: (err) => (err instanceof EngineError && err.status === 404 ? 'NOT_FOUND' : undefined),
          turnStream: () => new Response(null, { status: 200 }),
          globalStream: () => new Response(null, { status: 200 }),
        });
        const httpAll = await app.request('/api/story-arcs');
        expect(httpAll.status).toBe(200);
        const parsedAll = StoryArcCatalogSchema.parse(await httpAll.json());
        expect(parsedAll.arcs).toHaveLength(1);
        expect(parsedAll.activeSpines).toBeUndefined();
        const httpFiltered = await app.request('/api/story-arcs?region=xihuang');
        expect(httpFiltered.status).toBe(200);
        expect(StoryArcCatalogSchema.parse(await httpFiltered.json()).arcs).toHaveLength(0);
        const httpBad = await app.request('/api/story-arcs?region=invalid_region');
        expect(httpBad.status).toBe(400);
        const httpMissingSave = await app.request('/api/story-arcs?saveId=nonexistent_save');
        expect(httpMissingSave.status).toBe(404);

        // 2) Create save, draw periodic crisis p-dongcang-white-flags, check live activeSpines & run a turn
        const { saveId } = engine.createSave({
          name: 'V5 因果主线档',
          mode: 'sandbox',
          character: { name: '归舟', originRegion: 'dongcang', obsession: '护住青莲圩船工', pastLifeRefs: [], talents: [] },
        });
        engine.patchCrisisConfig(saveId, { irregularEnabled: false });
        const catalog = engine.crisisCatalog({ poolType: 'periodic', region: 'dongcang', realm: 'lianqi' });
        const gameState = engine.state(saveId);
        const crisisState = engine.listCrises(saveId);
        let drawSeed = '';
        for (let i = 0; i < 500; i++) {
          const candidate = 'v5-white-flags-' + i;
          const picked = chooseCrisis(catalog, crisisState, gameState, { poolType: 'periodic' }, candidate);
          if (typeof picked === 'object' && picked.id === 'p-dongcang-white-flags') {
            drawSeed = candidate;
            break;
          }
        }
        expect(drawSeed).not.toBe('');
        const drawn = engine.drawCrisis(saveId, { poolType: 'periodic', seed: drawSeed });
        expect(drawn.crisis?.templateId).toBe('p-dongcang-white-flags');

        // Live activeStorySpines & GET /api/story-arcs?saveId=... surface climax spine and strip locked secrets
        const liveSpines = engine.activeStorySpines(saveId);
        expect(liveSpines).toHaveLength(1);
        expect(liveSpines[0]).toMatchObject({
          arcId: 'arc.dongcang.01_grain_debt',
          currentStage: 3,
          currentPhase: 'climax',
        });
        expect(JSON.stringify(liveSpines)).not.toContain(secretWatchword);
        expect(JSON.stringify(liveSpines)).not.toContain('secretHint');
        expect(JSON.stringify(liveSpines)).not.toContain('——');

        const httpSave = await app.request('/api/story-arcs?saveId=' + encodeURIComponent(saveId));
        expect(httpSave.status).toBe(200);
        const saveCatalog = StoryArcCatalogSchema.parse(await httpSave.json());
        expect(saveCatalog.activeSpines).toEqual(liveSpines);

        const head = engine.getSave(saveId).activeHead!;
        const turn = await engine.createTurn(saveId, { headNodeId: head, input: '我冒雨走到运河埠，查看白旗和空粮船。' });
        await engine.waitForTurn(turn.turnId);

        // Verify crisis villain + boostEntryIds activated inside inspector candidates
        const insp = engine.inspector(turn.turnId)!;
        const activeArcHits = insp.candidates.filter((c) => c.hits?.some((h) => h.channel === 'bound' && h.detail === 'active_arc'));
        expect(activeArcHits.map((c) => c.id)).toEqual(
          expect.arrayContaining(['npc.dongcang.qi_zhuying', 'sect.dongcang.youyue_darkpeak_oath_court']),
        );

        // Verify persisted NarratorBrief in turn_briefs has storySpines in climax and zero leaked secret/em-dash
        const saveDb = openWritableDb(join(tmp.path, 'saves', 'save_' + saveId + '.db'));
        try {
          const bytes = saveDb.get('SELECT brief_gz FROM turn_briefs WHERE user_node = ?', turn.userNodeId)?.brief_gz as Uint8Array;
          const brief = NarratorBriefSchema.parse(JSON.parse(gunzipSync(bytes).toString('utf8')));
          expect(brief.storySpines).toHaveLength(1);
          expect(brief.storySpines![0]).toMatchObject({
            arcId: 'arc.dongcang.01_grain_debt',
            currentStage: 3,
            currentPhase: 'climax',
            nextActTitle: '第四幕：稀秧余债',
          });
          expect(JSON.stringify(brief.storySpines)).not.toContain(secretWatchword);
          expect(JSON.stringify(brief.storySpines)).not.toContain('secretHint');
          expect(JSON.stringify(brief.storySpines)).not.toContain('——');
        } finally {
          saveDb.close();
        }

        // Verify narrator prompt contains 【当前因果主线与势局脉络】 and zero secret leakage / em-dashes
        const narratorCall = sent.findLast((c) => c.role === 'narrator')!;
        expect(narratorCall.text).toContain('【本轮导演简报】');
        expect(narratorCall.text).toContain('【当前因果主线与势局脉络】');
        expect(narratorCall.text).toContain('《白旗空船与青莲血契》');
        expect(narratorCall.text).toContain('第3幕·劫难高潮');
        expect(narratorCall.text).not.toContain(secretWatchword);
        expect(narratorCall.text).not.toContain(lockedSecretBody);
        expect(narratorCall.text).not.toContain('secretHint');
        expect(narratorCall.text).not.toContain('——');

        // Verify PromptLens (recorded + preview) exposes public spine and storyTrace without leaking private cues
        const narratorHead = engine.getSave(saveId).activeHead!;
        const lensView = LensViewSchema.parse(engine.promptLens(saveId, narratorHead));
        const spineBlock = lensView.blocks.find((b) => b.title === '当前因果主线与势局脉络');
        expect(spineBlock?.group).toBe('lore');
        expect(spineBlock?.text).toContain('《白旗空船与青莲血契》');
        expect(lensView.blocks.some((b) => b.title === '本轮导演简报' && b.group === 'protected' && b.text === undefined)).toBe(true);
        expect(lensView.storyTrace?.spines).toHaveLength(1);
        expect(lensView.storyTrace?.spines[0]).toMatchObject({ arcId: 'arc.dongcang.01_grain_debt', currentPhase: 'climax' });
        expect(lensView.storyTrace?.arcSources.map((s) => s.id)).toEqual(
          expect.arrayContaining(['npc.dongcang.qi_zhuying', 'sect.dongcang.youyue_darkpeak_oath_court']),
        );
        expect(JSON.stringify(lensView)).not.toContain(secretWatchword);
        expect(JSON.stringify(lensView)).not.toContain(lockedSecretBody);
        expect(lensView.blocks.filter((b) => b.text).map((b) => b.text).join('\n')).not.toMatch(/在场人物意图|未明线索/u);

        const previewView = LensViewSchema.parse(engine.previewLens(saveId, { input: '查看运河埠。' }));
        expect(previewView.storyTrace?.spines[0]?.arcId).toBe('arc.dongcang.01_grain_debt');
        expect(previewView.storyTrace?.arcSources.some((s) => s.id === 'npc.dongcang.qi_zhuying')).toBe(true);
        expect(JSON.stringify(previewView)).not.toContain(secretWatchword);

        const httpLens = await app.request('/api/saves/' + encodeURIComponent(saveId) + '/lens?nodeId=' + encodeURIComponent(narratorHead));
        expect(httpLens.status).toBe(200);
        expect(LensViewSchema.parse(await httpLens.json())).toEqual(lensView);

        // Verify persisted frozen mode after reopening engine preserves exact blocks and storyTrace
        engine.close();
        const reopened = createEngine({
          dataDirectory: tmp.path,
          worldFile,
          clock,
          timeZone: 'Asia/Shanghai',
          storyArcs: poisonedCatalog,
          router,
        });
        try {
          const frozenLens = LensViewSchema.parse(reopened.promptLens(saveId, narratorHead));
          expect(frozenLens.mode).toBe('frozen');
          expect(frozenLens.blocks).toEqual(lensView.blocks);
          expect(frozenLens.storyTrace).toEqual(lensView.storyTrace);
        } finally {
          reopened.close();
        }
      } finally {
        worldRead.close();
      }
    } finally {
      try { engine.close(); } catch { /* already closed above */ }
      tmp.cleanup();
    }
  });

  it('gracefully trims or omits story spines under tight window budgets and strips secret terms in freezeBrief & layout', () => {
    const f = openFixture();
    try {
      const snap = makeSnap(f.index.revision);
      const deps = { lore: f.view, cleaner: defaultCleaner(), z1Core: '五域常驻底规。' };
      const prefix = frontScenePrefix(snap, deps, []);
      const guard = createLeakGuard([{ loreId: 'test.secret', term: '禁止外泄之密语' }]);

      const brief = freezeBrief({
        userNodeId: 'u-v5',
        sceneEpoch: prefix.sceneEpoch,
        verdict: {
          id: 1,
          intent: 'daily',
          dice: null,
          model: null,
          userNodeId: 'u-v5',
          createdAt: stamp,
          ruling: { verdict: 'not_needed', reason: '日常', guidance: '自然接续', deltas: [] },
        },
        lore: [],
        cast: [],
        ambience: null,
        memory: { callbacks: [], continuity: [] },
        undercurrent: { hint: null, sourceIds: [], unlockSuggest: [], arcClues: [] },
        news: [],
        degraded: [],
        guard,
        storySpines: [
          {
            arcId: 'arc.test.01',
            title: '测试长弧——附带破折号',
            scope: 'regional',
            regions: ['dongcang'],
            currentStage: 2,
            currentPhase: 'escalation',
            currentActTitle: '第二幕：试炼',
            currentActSummary: '普通公开局势。这里混入了一句禁止外泄之密语。另一句公开走势仍在延续。',
            nextActTitle: '第三幕：决断',
            nextActHint: '继续查探禁止外泄之密语或旧渡账目。',
            stakes: '若败则渡口倾覆——且不可逆转。content_secret',
            matchedBy: ['region:dongcang'],
          },
        ],
      });

      expect(JSON.stringify(brief.storySpines)).not.toContain('禁止外泄之密语');
      expect(JSON.stringify(brief.storySpines)).not.toContain('——');
      expect(JSON.stringify(brief.storySpines)).not.toContain('content_secret');
      expect(brief.storySpines![0]!.currentActSummary).toContain('普通公开局势。');
      expect(brief.storySpines![0]!.currentActSummary).toContain('另一句公开走势仍在延续。');

      // Normal window renders 【当前因果主线与势局脉络】
      const normal = assembleFrontLayout(makeReq(snap, '我望向江面。'), snap, deps, {
        prefix,
        brief,
        visibility: snap,
        activation: { ranked: [], candidates: [], groups: [], vector: 'disabled' },
        uncertainties: [],
      });
      const normalText = normal.messages.map((m) => m.text).join('\n');
      expect(normalText).toContain('【当前因果主线与势局脉络】');
      expect(normalText).not.toContain('——');

      // Measure baseline without storySpines so tightBudget sits strictly below full-spine size
      const baseline = assembleFrontLayout(makeReq(snap, '我望向江面。'), snap, deps, {
        prefix,
        brief: { ...brief, storySpines: undefined },
        visibility: snap,
        activation: { ranked: [], candidates: [], groups: [], vector: 'disabled' },
        uncertainties: [],
      });
      const baselineChars = baseline.messages.reduce((n, m) => n + [...m.text].length, 0);
      const tightBudget = baselineChars + 40;
      const normalChars = normal.messages.reduce((n, m) => n + [...m.text].length, 0);
      expect(normalChars).toBeGreaterThan(tightBudget);

      const tight = assembleFrontLayout(makeReq(snap, '我望向江面。', { budgetChars: tightBudget }), snap, deps, {
        prefix,
        brief,
        visibility: snap,
        activation: { ranked: [], candidates: [], groups: [], vector: 'disabled' },
        uncertainties: [],
      });
      expect(tight.messages.reduce((n, m) => n + [...m.text].length, 0)).toBeLessThanOrEqual(tightBudget);
      expect(tight.inspector.uncertainties).toContainEqual(expect.objectContaining({ code: 'focus_clamped' }));
    } finally {
      f.close();
    }
  });

  it('validates the compiled production content/story-arcs/arcs.json (30 arcs, 72/72 crises) and resolves real crisis/NPC spines', () => {
    const contentRoot = join(WORKSPACE_ROOT, 'content');
    const catalog = loadStoryArcCatalog(contentRoot);
    expect(catalog.arcs.length).toBeGreaterThanOrEqual(30);
    expect(StoryArcCatalogSchema.parse(catalog)).toEqual(catalog);

    const periodic = JSON.parse(readFileSync(join(contentRoot, 'crisis-pools', 'periodic.json'), 'utf8')) as unknown[];
    const irregular = JSON.parse(readFileSync(join(contentRoot, 'crisis-pools', 'irregular.json'), 'utf8')) as unknown[];
    const crises = [...periodic, ...irregular].map((item) => CrisisTemplateSchema.parse(item));
    expect(crises).toHaveLength(72);

    const coveredCrises = new Set(catalog.arcs.flatMap((arc) => arc.relatedCrisisIds));
    for (const crisis of crises) {
      expect(coveredCrises.has(crisis.id), 'missing crisis anchor: ' + crisis.id).toBe(true);
    }

    const corpusText = JSON.stringify(catalog);
    expect(corpusText).not.toContain('——');
    for (const secret of crises.map((c) => c.secretHint).filter(Boolean)) {
      expect(corpusText).not.toContain(secret!);
    }

    const index = buildStoryArcIndex(catalog);
    const beihaiCrisis = resolveActiveStorySpines(index, {
      region: 'beihai',
      activeCrisisIds: ['p-beihai-bone-bells'],
      activeFortuneRefs: [],
      actorIds: ['npc.beihai.xiao_duming'],
      recentLoreIds: [],
    });
    expect(beihaiCrisis.spines.length).toBeGreaterThanOrEqual(1);
    expect(beihaiCrisis.spines[0]).toMatchObject({
      arcId: 'arc.beihai.01_guxing_bone_bells_and_springs',
      currentPhase: 'climax',
    });
    expect(beihaiCrisis.boostEntryIds.length).toBeGreaterThan(0);

    const prompt = formatStorySpinePrompt(beihaiCrisis.spines, 420);
    expect(prompt).toContain('【当前因果主线与势局脉络】');
    expect([...prompt].length).toBeLessThanOrEqual(420);
    expect(prompt).not.toContain('——');
  });

  it('fixes Nanman opening fallbackLocationIds and excludes predatory mo villains from opening heroines', () => {
    const bai = FEATURED_HEROINE_CATALOG.find((item) => item.id === 'npc.nanman.bai_zhixian');
    const yan = FEATURED_HEROINE_CATALOG.find((item) => item.id === 'npc.nanman.yan_honglian');
    expect(bai?.fallbackLocationId).toBe('loc.nanman.baicao_free_clinic_square');
    expect(yan?.fallbackLocationId).toBe('loc.nanman.honglian_redcliff_tavern');

    const tmp = tempDirectory();
    try {
      const worldFile = join(tmp.path, 'opening-check.db');
      const bundle = makeBundle();
      bundle.entries.push({
        id: 'npc.xihuang.lie_hongying',
        title: '烈红缨',
        category: 'npc_core',
        region: 'xihuang',
        alignment: 'mo',
        summary_compact: '西荒赤霄魔殿元婴少殿主，强征血税、嗜杀夺锋。',
        content_core: '烈红缨嗜杀夺锋。',
        keys: [{ key: '烈红缨', kind: 'primary' }],
        body_json: {
          gender: 'female',
          appearance: '红甲长戟',
          obsession: '独夺燃心断戟',
          habit: '擦戟',
          tenderness: '绝不手软',
          boundary: '违令必斩',
          voice: ['滚。', '再进一步断肋。', '拿命来换。'],
          arc: '血战到底',
        },
      });
      seedWorldMaster(worldFile, bundle);
      const db = openReadonlyDb(worldFile);
      try {
        expect(resolveOpeningHeroine(db, 'npc.xihuang.lie_hongying')).toBeUndefined();
      } finally {
        db.close();
      }
    } finally {
      tmp.cleanup();
    }
  });

  it('projectLens exposes clean public story-spine block while preserving total chars and masking watchword leaks', () => {
    const cleanSpine = '【当前因果主线与势局脉络】\n- 《白旗空船与青莲血契》（第3幕·劫难高潮）：运河封闸逼租。';
    const state = '当前状态\n【本轮导演简报】\n在场人物意图：暗中试探。\n未明线索：南港契纸。\n' + cleanSpine;
    const messages = [
      { kind: 'system' as const, zone: 'Z1' as const, text: '总纲' },
      { kind: 'injection' as const, label: 'state' as const, depth: 1 as const, text: state + '\n回忆：旧船。' },
      { kind: 'turn' as const, role: 'user' as const, nodeId: 'u1', text: '去渡口。' },
    ];
    const safety = { guard: createLeakGuard([{ loreId: 'sec', term: '秘藏血契真名' }]) };
    const blocks = projectLens({ messages, stateBodyEnd: state.length }, new Set(['u1']), 'u1', safety);
    expect(blocks.reduce((n, b) => n + b.chars, 0)).toBe(messages.reduce((n, m) => n + [...m.text].length, 0));
    expect(blocks.find((b) => b.title === '当前因果主线与势局脉络')?.text).toBe(cleanSpine);
    expect(blocks.find((b) => b.title === '本轮导演简报')?.group).toBe('protected');
    expect(JSON.stringify(blocks)).not.toMatch(/暗中试探|南港契纸/u);

    // Fail-closed if a secret watchword appears in the spine section
    const leakedState = '当前状态\n【本轮导演简报】\n在场人物意图：试探。\n【当前因果主线与势局脉络】\n含秘藏血契真名。';
    const maskedBlocks = projectLens(
      { messages: [{ kind: 'injection', label: 'state', depth: 1, text: leakedState }], stateBodyEnd: leakedState.length },
      new Set(),
      undefined,
      safety,
    );
    expect(maskedBlocks.some((b) => b.title === '当前因果主线与势局脉络')).toBe(false);
    expect(JSON.stringify(maskedBlocks)).not.toContain('秘藏血契真名');
  });
});

// Keep helper import checked in case needed in future expansions
void s5;
void say;
void privateText;
void target;
void usage;
void vi;
