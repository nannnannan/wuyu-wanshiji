import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CURATED_STARTER_LOCATIONS,
  LoreSearchRequestSchema,
  MORTAL_REGIONS,
  OPENING_REGIONS_META,
  type OpeningOptionsResponse,
  type StoryArcCatalog,
} from '@wuyu/shared';
import { Atlas } from './Atlas.tsx';
import { atlasCatalog, atlasVisibility, entryStoryArcs, readAtlasStoryArcs, readEntry, regionStoryArcs, searchEntries } from './catalog.ts';

const signal = new AbortController().signal;
const hit = (id: string, category = 'location_city') => ({ id, category, source: 'master' });
const city = (id: string) => ({
  id, title: '白虹城', region: 'dongcang', category: 'location_city',
  realm_visibility: 0, status: 'canon', profiles: '*', summary_compact: '青冥剑域铸剑名城',
  body_json: { landmarks: ['东街百炼坊'], hospitality: '十里落剑' },
  content_core: 'not-for-this-UI', keys: ['index-only'],
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('五域舆图', () => {
  it('keeps the four opening regions unchanged, adding the Kunlun foothills only to the map', () => {
    const regions = MORTAL_REGIONS.map(id => ({
      id, ...OPENING_REGIONS_META[id],
      defaultLocationId: CURATED_STARTER_LOCATIONS[id][0]!.id,
      locations: CURATED_STARTER_LOCATIONS[id].map(place => ({
        ...place, recommendedFor: [...place.recommendedFor], featuredNpcs: [...place.fallbackNpcs], verifiedInWorld: true,
      })),
    }));
    const person = {
      id: 'npc.dongcang.gu_yanran', title: '顾烟岚', region: 'dongcang', alignment: 'zheng',
      locationId: 'loc.dongcang.baihong_city', locationTitle: '白虹城', epithet: '慢剑庐主',
      publicHook: '观云剑庐女剑师', firstLine: '莫急，水还没滚第二沸。', featured: true,
      body_json: { arc: 'private-arc' },
    } as const;
    const catalog = atlasCatalog({ regions, heroines: [person] });
    expect(regions).toHaveLength(4);
    expect(catalog.regions.map(r => r.id)).toEqual([...MORTAL_REGIONS, 'zhongtian']);
    expect(new Set(catalog.places.map(p => p.id)).size).toBe(20);
    expect(catalog.people[0]).toMatchObject({ title: person.title, quote: person.firstLine, summary: person.publicHook });
    expect(JSON.stringify(catalog)).not.toContain('private-arc');
  });

  it('uses the engine visibility window without exceeding the highest realm', () => {
    expect(atlasVisibility('lianqi')).toBe(1);
    expect(atlasVisibility('jindan')).toBe(3);
    expect(atlasVisibility('zhenxian')).toBe(12);
  });

  it('does not fetch character dossiers, event chains, duplicate opening cards or invalid ids', async () => {
    const fetch = vi.fn(async (path: string, init: RequestInit) => {
      if (path === '/api/lore/search') {
        const { filters } = LoreSearchRequestSchema.parse(JSON.parse(String(init.body)));
        expect(filters.realmVisibilityMax).toBe(1);
        expect(filters.categories).toContain('location_city');
        expect(filters.categories).not.toContain('npc_core');
        return Response.json([
          hit('npc.dongcang.gu_yanran', 'npc_core'), hit('act.one', 'event_adventure'),
          hit('duplicate'), hit('a/../../b'), hit('town'), hit('high'), hit('private'), hit('mismatch'),
        ]);
      }
      const id = path.split('/').at(-1)!;
      if (id === 'high') return Response.json({ ...city(id), realm_visibility: 9 });
      if (id === 'private') return Response.json({ ...city(id), profiles: 'tiandao_judge' });
      if (id === 'mismatch') return Response.json({ ...city(id), category: 'npc_core' });
      return Response.json(city(id));
    });
    vi.stubGlobal('fetch', fetch);
    const result = await searchEntries('白虹', 1, signal, new Set(['duplicate']));
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/lore/search', '/api/lore/town', '/api/lore/high', '/api/lore/private', '/api/lore/mismatch',
    ]);
    expect(result.entries.map(x => x.id)).toEqual(['town']);
    expect(JSON.stringify(result.entries)).not.toContain('not-for-this-UI');
    expect(result.entries[0]).not.toHaveProperty('keys');
  });

  it('requires direct scene lookups to return the requested, visible location', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json(city('different')))
      .mockResolvedValueOnce(Response.json({ ...city('same'), category: 'canon_fac' }))
      .mockResolvedValueOnce(Response.json({ ...city('same'), status: 'deprecated' }))
      .mockResolvedValueOnce(Response.json(city('same'))));
    for (let i = 0; i < 3; i++) expect(await readEntry('same', 1, signal)).toBeUndefined();
    expect(await readEntry('same', 1, signal)).toMatchObject({ title: '白虹城', landmarks: ['东街百炼坊'] });
  });

  it('bounds parallel lookups, preserves rankings and shows usable results after a partial failure', async () => {
    const hits = Array.from({ length: 11 }, (_, i) => hit('city' + i));
    let active = 0;
    let peak = 0;
    vi.stubGlobal('fetch', async (path: string) => {
      if (path === '/api/lore/search') return Response.json(hits);
      const id = path.split('/').at(-1)!;
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return id === 'city3' ? new Response(null, { status: 404 }) : Response.json(city(id));
    });
    const result = await searchEntries('白虹', 1, signal, new Set());
    expect(peak).toBe(4);
    expect(result.partial).toBe(true);
    expect(result.entries.map(x => x.id)).toEqual(hits.filter(hit => hit.id !== 'city3').map(x => x.id));
  });

  it('does not keep paging a superseded search', async () => {
    const controller = new AbortController();
    const fetch = vi.fn(async () => {
      controller.abort();
      return Response.json([hit('city')]);
    });
    vi.stubGlobal('fetch', fetch);
    await expect(searchEntries('白虹', 1, controller.signal, new Set())).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('filters, ranks, fetches, and renders region causal story arcs inside Atlas without em-dashes', async () => {
    const sampleCatalog: StoryArcCatalog = {
      schemaVersion: 1,
      updatedAt: '2026-12-25',
      arcs: [
        {
          id: 'arc.dongcang.02_frost_corridor',
          title: '霜廊催契与潭影试剑',
          scope: 'regional',
          regions: ['dongcang'],
          tone: '暗契压境',
          premise: '幽月暗峰沿霜廊逼索旧契，镜水闸门暗藏换印图谋。',
          stakes: '若契纸落入魔阁之手，东苍水运税权尽失。',
          relatedCrisisIds: ['p-dongcang-white-flags'],
          keyNpcIds: ['npc.dongcang.lu_xingchen'],
          factionIds: ['sect.dongcang.youyue_darkpeak_oath_court'],
          acts: [
            { stage: 1, phase: 'rumor', title: '第一幕：夜茶问诺', summary: '霜廊灯火未歇。', entryIds: [] },
            { stage: 2, phase: 'escalation', title: '第二幕：潭影试剑', summary: '寒潭冰裂剑响。', entryIds: [] },
          ],
        },
        {
          id: 'arc.global.01_cross',
          title: '东苍盐道与北海暗潮',
          scope: 'cross_domain',
          regions: ['dongcang', 'beihai'],
          tone: '跨域风波',
          premise: '两域盐船暗潮互涌，牵动水路防线。',
          stakes: '南北盐运受阻。',
          relatedCrisisIds: [],
          keyNpcIds: [],
          factionIds: [],
          acts: [{ stage: 1, phase: 'rumor', title: '第一幕：盐潮起风', summary: '暗潮涌动。', entryIds: [] }],
        },
        {
          id: 'arc.xihuang.01_kiln',
          title: '神火城十三炉灰劫',
          scope: 'regional',
          regions: ['xihuang'],
          tone: '魔器脱困',
          premise: '西荒废炉余烬暗燃。',
          stakes: '沙海商路焚毁。',
          relatedCrisisIds: [],
          keyNpcIds: [],
          factionIds: [],
          acts: [{ stage: 1, phase: 'rumor', title: '第一幕：灰炉余烟', summary: '铜锤自热。', entryIds: [] }],
        },
      ],
      activeSpines: [
        {
          arcId: 'arc.global.01_cross',
          title: '东苍盐道与北海暗潮',
          scope: 'cross_domain',
          regions: ['dongcang', 'beihai'],
          currentStage: 3,
          currentPhase: 'climax',
          currentActTitle: '第三幕：锁航逼账',
          currentActSummary: '暗礁锁航。',
          stakes: '南北盐运受阻。',
          matchedBy: ['region:dongcang'],
        },
      ],
    };

    const sorted = regionStoryArcs(sampleCatalog, 'dongcang');
    expect(sorted.map((item) => item.arc.id)).toEqual(['arc.global.01_cross', 'arc.dongcang.02_frost_corridor']);
    expect(sorted[0]!.spine?.currentStage).toBe(3);

    const fetchMock = vi.fn(async () => Response.json(sampleCatalog));
    vi.stubGlobal('fetch', fetchMock);
    const fetched = await readAtlasStoryArcs(signal, 'save_demo');
    expect(fetchMock).toHaveBeenCalledWith('/api/story-arcs?saveId=save_demo', expect.any(Object));
    expect(fetched.arcs).toHaveLength(3);

    const regions = MORTAL_REGIONS.map(id => ({
      id, ...OPENING_REGIONS_META[id],
      defaultLocationId: CURATED_STARTER_LOCATIONS[id][0]!.id,
      locations: CURATED_STARTER_LOCATIONS[id].map(place => ({
        ...place, recommendedFor: [...place.recommendedFor], featuredNpcs: [...place.fallbackNpcs], verifiedInWorld: true,
      })),
    }));
    const options: OpeningOptionsResponse = {
      regions,
      heroines: [],
      talents: [],
      pastLifeOptions: [],
      defaultCharacter: { name: '归舟', originRegion: 'dongcang', obsession: '护渡', pastLifeRefs: [], talents: [] },
    } as unknown as OpeningOptionsResponse;

    const html = renderToStaticMarkup(
      createElement(Atlas, {
        options,
        saveId: 'save_demo',
        scene: { locationId: CURATED_STARTER_LOCATIONS.dongcang[0]!.id, region: 'dongcang', npcIds: [] },
        initialArcCatalog: sampleCatalog,
        inspectArc: () => {},
      }),
    );
    expect(html).toContain('此域因果主线 · 2');
    expect(html).toContain('当前入局 · 第 3 幕');
    expect(html).toContain('东苍盐道与北海暗潮');
    expect(html).toContain('霜廊催契与潭影试剑');
    expect(html).not.toContain('神火城十三炉灰劫');
    expect(html).not.toContain('——');

    const richCatalog: StoryArcCatalog = {
      ...sampleCatalog,
      arcs: [
        {
          ...sampleCatalog.arcs[0]!,
          acts: [{ stage: 1, phase: 'rumor', title: '第一幕：白虹风起', summary: '风声暗动。', entryIds: [CURATED_STARTER_LOCATIONS.dongcang[0]!.id] }],
        },
        sampleCatalog.arcs[1]!,
        sampleCatalog.arcs[2]!,
      ],
    };
    const linked = entryStoryArcs(richCatalog, CURATED_STARTER_LOCATIONS.dongcang[0]!.id);
    expect(linked.map((x) => x.arc.id)).toEqual(['arc.dongcang.02_frost_corridor']);
    expect(entryStoryArcs(richCatalog, 'loc.unknown.none')).toEqual([]);

    const detailHtml = renderToStaticMarkup(
      createElement(Atlas, {
        options,
        saveId: 'save_demo',
        scene: { locationId: CURATED_STARTER_LOCATIONS.dongcang[0]!.id, region: 'dongcang', npcIds: [] },
        initialArcCatalog: richCatalog,
        initialEntryId: CURATED_STARTER_LOCATIONS.dongcang[0]!.id,
        inspectArc: () => {},
      }),
    );
    expect(detailHtml).toContain('关联因果主线 · 1');
    expect(detailHtml).toContain('霜廊催契与潭影试剑');
    expect(detailHtml).not.toContain('——');

    const unlinkedDetailHtml = renderToStaticMarkup(
      createElement(Atlas, {
        options,
        saveId: 'save_demo',
        scene: { locationId: CURATED_STARTER_LOCATIONS.xihuang[0]!.id, region: 'xihuang', npcIds: [] },
        initialArcCatalog: richCatalog,
        initialEntryId: CURATED_STARTER_LOCATIONS.xihuang[0]!.id,
        inspectArc: () => {},
      }),
    );
    expect(unlinkedDetailHtml).not.toContain('关联因果主线');
  });
});
