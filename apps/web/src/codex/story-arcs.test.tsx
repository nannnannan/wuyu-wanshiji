import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  StoryArcCatalogSchema,
  type LensView,
  type PublicCrisisTemplate,
  type StoryArcCatalog,
} from '@wuyu/shared';
import { Codex, Detail } from './Codex.tsx';
import { StoryArcDetail, StoryArcsView } from './StoryArcs.tsx';
import { LensBody } from '../lens/index.ts';
import {
  STORY_ARC_REGIONS,
  filterStoryArcs,
  findLinkedStoryArcsForLore,
  formatStoryArcChronicleMarkdown,
  readStoryArcCatalog,
  readStoryCrisisMap,
  resolvePublicLoreTitles,
  storyArcRegionName,
  storyArcStamp,
  summarizeStoryArcProgress,
} from './story-arcs.ts';

const sampleCatalog: StoryArcCatalog = {
  schemaVersion: 1,
  updatedAt: '2026-12-25',
  arcs: [
    {
      id: 'arc.dongcang.01_test',
      title: '白旗空船与青莲血契',
      scope: 'regional',
      regions: ['dongcang'],
      tone: '魔道血劫',
      premise: '春汛大雾封港，青莲圩十二村谷种一夜被劫。',
      stakes: '若坐视不理，六十户秋收尽丧，下游水闸航道归魔阁掌印。',
      relatedCrisisIds: ['p-dongcang-white-flags'],
      keyNpcIds: ['npc.dongcang.qi_zhuying'],
      factionIds: ['sect.dongcang.youyue_darkpeak_oath_court'],
      secretRealmIds: ['secret.dongcang.ink_spring'],
      acts: [
        {
          stage: 1,
          phase: 'rumor',
          title: '第一幕：白旗空船',
          summary: '守闸老船工在芦苇湾发现空粮船。',
          entryIds: ['rumor.dongcang.grain_tally'],
          triggerHint: '春汛起雾时前往画舫运河埠。',
        },
        {
          stage: 2,
          phase: 'escalation',
          title: '第二幕：血印封闸',
          summary: '水鬼在埠头摊开九出十三归血契。',
          entryIds: ['event.dongcang.blood_lease'],
        },
        {
          stage: 3,
          phase: 'climax',
          title: '第三幕：破坞焚契',
          summary: '暗水船坞现世，谷种藏于废窑深处。',
          entryIds: ['macro.dongcang.white_flags'],
        },
        {
          stage: 4,
          phase: 'aftermath',
          title: '第四幕：稀秧余债',
          summary: '血契毁尽而三名老船工骸骨难全。',
          entryIds: ['event.dongcang.late_seedlings'],
        },
      ],
      crossArcLinks: ['arc.global.01_test'],
    },
    {
      id: 'arc.global.01_test',
      title: '外海磁石暗潮与盐匣',
      scope: 'cross_domain',
      regions: ['global', 'waihai', 'beihai'],
      tone: '界海动荡',
      premise: '外海磁石沙洲移位，盐匣倒漂回南港。',
      stakes: '跨海灵材航线断绝，沿海渔岛结下数十年血仇。',
      relatedCrisisIds: ['p-global-winter-drift'],
      keyNpcIds: ['npc.waihai.ao_mingzhu'],
      factionIds: ['sect.waihai.dongming_four_seas_halls'],
      acts: [
        {
          stage: 1,
          phase: 'rumor',
          title: '第一幕：罗盘偏针',
          summary: '返港船队罗盘集体偏西三寸。',
          entryIds: ['rumor.waihai.compass'],
        },
        {
          stage: 2,
          phase: 'escalation',
          title: '第二幕：黑礁封港',
          summary: '四海堂加收护航重税。',
          entryIds: ['event.waihai.reef'],
        },
        {
          stage: 3,
          phase: 'climax',
          title: '第三幕：海渊裂口',
          summary: '磁石主柱浮海，各方争夺古图。',
          entryIds: ['macro.waihai.tide'],
        },
      ],
      crossArcLinks: ['arc.dongcang.01_test'],
    },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe('Web Codex 因果主线', () => {
  it('formats all seven regions, computes seals, and filters/sorts arcs by region, scope, text query, and activeSpines', () => {
    expect(STORY_ARC_REGIONS).toEqual(['dongcang', 'xihuang', 'nanman', 'beihai', 'zhongtian', 'waihai', 'global']);
    expect(STORY_ARC_REGIONS.map(storyArcRegionName)).toEqual(['东苍', '西荒', '南蛮', '北海', '中天', '外海', '五域跨疆']);
    expect(storyArcStamp(sampleCatalog.arcs[0]!)).toBe('苍');
    expect(storyArcStamp(sampleCatalog.arcs[1]!)).toBe('跨');

    expect(filterStoryArcs(sampleCatalog.arcs, { q: '', region: 'waihai', scope: '' }).map((a) => a.id))
      .toEqual(['arc.global.01_test']);
    expect(filterStoryArcs(sampleCatalog.arcs, { q: '', region: '', scope: 'regional' }).map((a) => a.id))
      .toEqual(['arc.dongcang.01_test']);
    expect(filterStoryArcs(sampleCatalog.arcs, { q: '九出十三归', region: '', scope: '' }).map((a) => a.id))
      .toEqual(['arc.dongcang.01_test']);
    expect(filterStoryArcs(sampleCatalog.arcs, { q: '不存在的词条', region: '', scope: '' })).toEqual([]);

    const activeSpines = [
      {
        arcId: 'arc.global.01_test',
        title: '外海磁石暗潮与盐匣',
        scope: 'cross_domain' as const,
        regions: ['global', 'waihai', 'beihai'] as ('global' | 'waihai' | 'beihai')[],
        currentStage: 2,
        currentPhase: 'escalation' as const,
        currentActTitle: '第二幕：黑礁封港',
        currentActSummary: '四海堂加收护航重税。',
        stakes: '跨海灵材航线断绝。',
        matchedBy: ['region:waihai'],
      },
    ];
    expect(filterStoryArcs(sampleCatalog.arcs, { q: '', region: '', scope: '' }, activeSpines).map((a) => a.id))
      .toEqual(['arc.global.01_test', 'arc.dongcang.01_test']);
    expect(filterStoryArcs(sampleCatalog.arcs, { q: '', region: '', scope: '', onlyActive: true }, activeSpines).map((a) => a.id))
      .toEqual(['arc.global.01_test']);
  });

  it('validates /api/story-arcs (with optional ?saveId=), /api/crises/catalog, and public-only lore title resolution', async () => {
    const crisis: PublicCrisisTemplate = {
      id: 'p-dongcang-white-flags',
      poolType: 'periodic',
      title: '白旗下的空粮船',
      category: '春汛夺粮',
      regions: ['dongcang'],
      minRealm: 'lianqi',
      maxRealm: 'zhenxian',
      weight: 12,
      cooldownYears: 3,
      villainNpcIds: ['npc.dongcang.qi_zhuying'],
      factionIds: ['sect.dongcang.youyue_darkpeak_oath_court'],
      omen: '雾起空船。',
      eruption: '水鬼立血契。',
      escalation: '截杀报官船工。',
      resolutionHooks: ['烧毁血契。', '背上血租。'],
    };
    const loreEntry = {
      id: 'npc.dongcang.qi_zhuying',
      title: '祁逐影',
      category: 'npc_archetype',
      region: 'dongcang',
      location_id: null,
      faction_id: null,
      alignment: 'mo',
      importance: 'A',
      activation: 'keyword',
      priority: 50,
      realm_visibility: 0,
      summary_compact: '幽月魔阁水鬼头目，盘剥东苍运河埠。',
      content_core: '祁逐影常驻东苍画舫运河埠。',
      body_json: { occupation: '水鬼头目', surface: '冷笑', motive: '夺租', contradiction: '忌查账', voice: '按手印。' },
      bind_json: {},
      match_json: {},
      recursion: 'normal',
      group_key: null,
      group_priority: 0,
      group_override: 0,
      group_weight: 100,
      timed_json: {},
      flavor_prob: null,
      profiles: '*',
      status: 'canon',
      version: 1,
      schema_version: 1,
      batch_id: null,
      updated_at: '2026-12-25T00:00:00Z',
      keys: [{ key: '祁逐影', kind: 'primary', weight: 1 }],
      source: 'canon',
      canon_id: null,
      normative: 0,
      content_hash: '0'.repeat(64),
      public_tokens: 12,
    };

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleCatalog))
      .mockResolvedValueOnce(Response.json({ ...sampleCatalog, activeSpines: [] }))
      .mockResolvedValueOnce(Response.json([crisis]))
      .mockResolvedValueOnce(Response.json(loreEntry))
      .mockResolvedValueOnce(Response.json({ ...loreEntry, id: 'npc.secret.hidden', profiles: 'tiandao_judge' }))
      .mockResolvedValueOnce(Response.json({ bad: true }));
    vi.stubGlobal('fetch', fetchMock);

    const signal = new AbortController().signal;
    expect(await readStoryArcCatalog(signal)).toEqual(sampleCatalog);
    expect(await readStoryArcCatalog(signal, 'save_demo')).toEqual({ ...sampleCatalog, activeSpines: [] });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/story-arcs');
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/story-arcs?saveId=save_demo');
    expect((await readStoryCrisisMap(signal)).get('p-dongcang-white-flags')?.title).toBe('白旗下的空粮船');
    const resolved = await resolvePublicLoreTitles(['npc.dongcang.qi_zhuying', 'npc.secret.hidden', 'BAD ID'], signal);
    expect(resolved.get('npc.dongcang.qi_zhuying')).toEqual({ id: 'npc.dongcang.qi_zhuying', title: '祁逐影' });
    expect(resolved.has('npc.secret.hidden')).toBe(false);
    await expect(readStoryArcCatalog(signal)).rejects.toThrow();
  });

  it('renders live-save 当前入局 badges, stage highlight, and active filter tabs inside Codex without em-dashes or private leakage', () => {
    const liveCatalog: StoryArcCatalog = {
      ...sampleCatalog,
      activeSpines: [
        {
          arcId: 'arc.dongcang.01_test',
          title: '白旗空船与青莲血契',
          scope: 'regional',
          regions: ['dongcang'],
          currentStage: 3,
          currentPhase: 'climax',
          currentActTitle: '第三幕：破坞焚契',
          currentActSummary: '暗水船坞现世，谷种藏于废窑深处。',
          nextActTitle: '第四幕：稀秧余债',
          nextActHint: '清算干股暗线与后续秋收账目',
          stakes: '若坐视不理，六十户秋收尽丧。',
          matchedBy: ['crisis:p-dongcang-white-flags'],
        },
      ],
    };
    const liveHtml = renderToStaticMarkup(
      <Codex saveId="demo" head="root" initialTab="arcs" initialArcCatalog={liveCatalog} />,
    );
    expect(liveHtml).toContain('全部主线 (2)');
    expect(liveHtml).toContain('当前入局 (1)');
    expect(liveHtml).toContain('当前入局 · 第 3 幕');
    expect(liveHtml).toContain('当前入局 · 第 3 幕 · 劫难高潮');
    expect(liveHtml).toContain('当下所处');
    expect(liveHtml).toContain('data-active="true"');
    expect(liveHtml).toContain('后续动向：清算干股暗线与后续秋收账目');
    expect(liveHtml).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);
  });

  it('renders the 因果主线 tab inside Codex and StoryArcDetail without em-dashes or private leakage', () => {
    const html = renderToStaticMarkup(
      <Codex saveId="demo" head="root" initialTab="arcs" initialArcCatalog={sampleCatalog} />,
    );
    expect(html).toContain('因果主线');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('白旗空船与青莲血契');
    expect(html).toContain('势局真实代价');
    expect(html).toContain('四幕因果脉络');
    expect(html).toContain('第一幕：白旗空船');
    expect(html).toContain('第四幕：稀秧余债');
    expect(html).toContain('触发机缘：春汛起雾时前往画舫运河埠。');
    expect(html).toContain('跨线因果呼应');
    expect(html).toContain('外海磁石暗潮与盐匣');
    expect(html).toContain('返回主线目录');
    expect(html).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);

    const jumpedHtml = renderToStaticMarkup(
      <Codex
        saveId="demo"
        head="root"
        initialTab="arcs"
        initialArcCatalog={sampleCatalog}
        initialArcId={sampleCatalog.arcs[1]!.id}
      />,
    );
    expect(jumpedHtml).toContain('data-reading="true"');
    expect(jumpedHtml).toContain('外海磁石暗潮与盐匣');
    expect(jumpedHtml).toContain(sampleCatalog.arcs[1]!.premise);
    expect(jumpedHtml).toContain('区域因果星图');

    const crises = new Map<string, PublicCrisisTemplate>([
      [
        'p-dongcang-white-flags',
        {
          id: 'p-dongcang-white-flags',
          poolType: 'periodic',
          title: '白旗下的空粮船',
          category: '春汛夺粮',
          regions: ['dongcang'],
          minRealm: 'lianqi',
          maxRealm: 'zhenxian',
          weight: 12,
          cooldownYears: 3,
          villainNpcIds: [],
          factionIds: [],
          omen: '雾起空船。',
          eruption: '血契逼租。',
          escalation: '封闸断粮。',
          resolutionHooks: ['焚契。', '背租。'],
        },
      ],
    ]);
    const loreTitles = new Map([['npc.dongcang.qi_zhuying', { id: 'npc.dongcang.qi_zhuying', title: '祁逐影' }]]);
    const detailHtml = renderToStaticMarkup(
      <StoryArcDetail
        arc={sampleCatalog.arcs[0]!}
        allArcs={sampleCatalog.arcs}
        crises={crises}
        loreTitles={loreTitles}
        readingBack
        onBack={() => {}}
        onSelectArc={() => {}}
        onOpenLore={() => {}}
      />,
    );
    expect(detailHtml).toContain('白旗下的空粮船 · 定期');
    expect(detailHtml).toContain('祁逐影');
    expect(detailHtml).toContain('区域因果星图');
    expect(detailHtml).toContain('viewBox="0 0 640 310"');
    expect(detailHtml).toContain('外海磁石暗潮与盐匣');
    expect(detailHtml).not.toMatch(/——|secretHint|content_secret/u);

    const viewHtml = renderToStaticMarkup(
      <StoryArcsView headerSwitch={<div />} initialCatalog={{ schemaVersion: 1, updatedAt: '', arcs: [] }} />,
    );
    expect(viewHtml).toContain('尚未编制因果主线目录');

    const lensView: LensView = {
      mode: 'recorded',
      kind: 'normal',
      headNodeId: 'a1',
      blocks: [
        { group: 'lore', role: 'system', title: '当前因果主线与势局脉络', chars: 24, text: '【当前因果主线与势局脉络】\n白旗空船。' },
      ],
      notice: [],
      storyTrace: {
        spines: [
          {
            arcId: 'arc.dongcang.01_grain_debt',
            title: '白旗空船与青莲血契',
            scope: 'regional',
            regions: ['dongcang'],
            currentStage: 3,
            currentPhase: 'climax',
            currentActTitle: '第三幕：闸口焚契',
            currentActSummary: '封闸断粮。',
            stakes: '春荒断炊。',
            matchedBy: ['crisis:p-dongcang-white-flags', 'actor:npc.dongcang.qi_zhuying'],
          },
        ],
        arcSources: [
          { id: 'npc.dongcang.qi_zhuying', title: '祁逐影', placed: true, slot: 'C', granularity: 3 },
          { id: 'sect.dongcang.youyue', title: '幽月暗峰', placed: false, reason: '窗口预算已满' },
        ],
      },
    };
    const lensHtml = renderToStaticMarkup(<LensBody view={lensView} />);
    expect(lensHtml).toContain('因果主线与激活追踪');
    expect(lensHtml).toContain('白旗空船与青莲血契');
    expect(lensHtml).toContain('已入窗 · C槽 · 正文');
    expect(lensHtml).toContain('未入窗 · 窗口预算已满');
    expect(lensHtml).not.toContain('——');
  });

  it('renders compiled production content/story-arcs/arcs.json cleanly in both list and 30-arc panorama views with zero em-dashes', () => {
    const raw = JSON.parse(readFileSync(new URL('../../../../content/story-arcs/arcs.json', import.meta.url), 'utf8')) as unknown;
    const catalog = StoryArcCatalogSchema.parse(raw);
    expect(catalog.arcs.length).toBe(30);
    const liveCatalog: StoryArcCatalog = {
      ...catalog,
      activeSpines: [
        {
          arcId: catalog.arcs[0]!.id,
          title: catalog.arcs[0]!.title,
          scope: catalog.arcs[0]!.scope,
          regions: catalog.arcs[0]!.regions,
          currentStage: 3,
          currentPhase: 'climax',
          currentActTitle: catalog.arcs[0]!.acts[2]!.title,
          currentActSummary: catalog.arcs[0]!.acts[2]!.summary,
          stakes: catalog.arcs[0]!.stakes,
          matchedBy: ['region:' + catalog.arcs[0]!.regions[0]],
        },
      ],
    };

    const listHtml = renderToStaticMarkup(
      <Codex saveId="prod-check" head="root" initialTab="arcs" initialArcCatalog={liveCatalog} />,
    );
    expect(listHtml).toContain('30 / 30 条主线');
    expect(listHtml).toContain('五域星图总览');
    expect(listHtml).toContain('清单详情');
    expect(listHtml).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);

    const panoHtml = renderToStaticMarkup(
      <StoryArcsView
        saveId="prod-check"
        headerSwitch={<div />}
        initialCatalog={liveCatalog}
        initialViewMode="panorama"
      />,
    );
    expect(panoHtml).toContain('data-panorama="true"');
    expect(panoHtml).toContain('viewBox="0 0 900 576"');
    expect(panoHtml).toContain('五域三十线因果星盘：共 30 条主线');
    expect(panoHtml).toContain('北海寒靛');
    expect(panoHtml).toContain('东苍青碧');
    expect(panoHtml).toContain('西荒炽金');
    expect(panoHtml).toContain('南蛮丹朱');
    expect(panoHtml).toContain('中天玄玉');
    expect(panoHtml).toContain('跨疆星环');
    expect(panoHtml).toContain('arc-pano-pulse');
    expect(panoHtml).toContain('第3幕');
    expect(panoHtml.match(/class="arc-pano-star/g)?.length).toBe(30);
    expect(panoHtml.match(/class="arc-pano-edge/g)?.length).toBeGreaterThanOrEqual(25);
    expect(panoHtml).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);

    expect(listHtml).toContain('含定期危机');
    expect(listHtml).toContain('含不定期危机');
    expect(listHtml).toContain('复制因果摘录');

    const withIrregular = catalog.arcs.filter((a) => a.relatedCrisisIds.some((id) => id.startsWith('i-')));
    expect(filterStoryArcs(catalog.arcs, { q: '', region: '', scope: '', crisisType: 'irregular' })).toEqual(withIrregular);
    const withPeriodic = catalog.arcs.filter((a) => a.relatedCrisisIds.some((id) => id.startsWith('p-')));
    expect(filterStoryArcs(catalog.arcs, { q: '', region: '', scope: '', crisisType: 'periodic' })).toEqual(withPeriodic);

    const poisonedArc = {
      ...catalog.arcs[0]!,
      premise: catalog.arcs[0]!.premise + '——secretHint:绝密',
      stakes: catalog.arcs[0]!.stakes + ' content_secret affinity_hidden',
    };
    const md = formatStoryArcChronicleMarkdown(poisonedArc, liveCatalog.activeSpines![0]);
    expect(md).toContain(`# 《${catalog.arcs[0]!.title}》`);
    expect(md).toContain('当前入局');
    expect(md).toContain('## 四幕因果脉络');
    expect(md).toContain('## 关联危机');
    expect(md).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);

    const loreMap = new Map([
      ['npc.dongcang.qi_zhuying', { id: 'npc.dongcang.qi_zhuying', title: '祁逐影' }],
      ['sect.dongcang.youyue_darkpeak_oath_court', { id: 'sect.dongcang.youyue_darkpeak_oath_court', title: '幽月暗峰誓盟阁' }],
    ]);
    const crisisMap = new Map<string, PublicCrisisTemplate>([
      [
        'p-dongcang-white-flags',
        {
          id: 'p-dongcang-white-flags',
          poolType: 'periodic',
          title: '白旗下的空粮船',
          category: '春汛夺粮',
          regions: ['dongcang'],
          minRealm: 'lianqi',
          maxRealm: 'zhenxian',
          weight: 12,
          cooldownYears: 3,
          villainNpcIds: ['npc.dongcang.qi_zhuying'],
          factionIds: ['sect.dongcang.youyue_darkpeak_oath_court'],
          omen: '雾起空船。',
          eruption: '夺粮封闸。',
          escalation: '血租逼契。',
          resolutionHooks: ['烧契。'],
        },
      ],
    ]);
    expect(filterStoryArcs(catalog.arcs, { q: '祁逐影', region: '', scope: '' }, [], crisisMap, loreMap).length).toBeGreaterThanOrEqual(1);
    expect(filterStoryArcs(catalog.arcs, { q: '幽月暗峰誓盟阁', region: '', scope: '' }, [], crisisMap, loreMap).length).toBeGreaterThanOrEqual(1);
    expect(filterStoryArcs(catalog.arcs, { q: '白旗下的空粮船', region: '', scope: '' }, [], crisisMap, loreMap).length).toBeGreaterThanOrEqual(1);

    const progress = summarizeStoryArcProgress(catalog.arcs, liveCatalog.activeSpines, crisisMap);
    expect(progress).toMatchObject({
      totalArcs: 30,
      activeArcCount: 1,
      advancedStages: 3,
      maxStage: 3,
      hottestArcId: catalog.arcs[0]!.id,
    });
    expect(progress.activeCrisisCount).toBeGreaterThanOrEqual(1);

    const richHtml = renderToStaticMarkup(
      <StoryArcsView
        saveId="prod-check"
        headerSwitch={<div />}
        initialCatalog={liveCatalog}
        initialCrises={crisisMap}
        initialLoreTitles={loreMap}
      />,
    );
    expect(richHtml).toContain('全档因果进度总览');
    expect(richHtml).toContain('聚焦最热');
    expect(richHtml).toContain('祁逐影');
    expect(richHtml).toContain('幽月暗峰誓盟阁');
    expect(richHtml).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);

    const linkedForNpc = findLinkedStoryArcsForLore(catalog.arcs, 'npc.dongcang.qi_zhuying');
    expect(linkedForNpc.length).toBeGreaterThanOrEqual(1);
    const activeMap = new Map(liveCatalog.activeSpines!.map((s) => [s.arcId, s]));
    const detailStampHtml = renderToStaticMarkup(
      <Detail
        entry={{
          id: 'npc.dongcang.qi_zhuying',
          title: '祁逐影',
          category: 'npc_archetype',
          region: 'dongcang',
          source: 'master',
          seen: true,
          seenReasons: ['初见'],
          summary: '幽月暗峰水鬼头目。',
          content: '祁逐影常驻东苍画舫。',
          related: [],
          headNodeId: 'root',
        }}
        trail={['npc.dongcang.qi_zhuying']}
        visit={() => {}}
        back={() => {}}
        linkedArcs={linkedForNpc}
        activeSpines={activeMap}
        onOpenArc={() => {}}
      />,
    );
    expect(detailStampHtml).toContain('关联因果主线');
    expect(detailStampHtml).toContain(linkedForNpc[0]!.title);
    expect(detailStampHtml).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);
  });
});
