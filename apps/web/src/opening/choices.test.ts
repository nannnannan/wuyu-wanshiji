import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe as suite, expect, it, vi } from 'vitest';
import {
  CURATED_STARTER_LOCATIONS,
  MORTAL_REGIONS,
  OPENING_REGIONS_META,
  type OpeningHeroineOption,
  type OpeningOptionsResponse,
  type StoryArcCatalog,
} from '@wuyu/shared';
import { Creation } from './Creation.tsx';
import { allot, describe, inclinations, needsOpening, readRegionStoryPreview, rotate, selectMatches, selectOpeningArcPreview, type Draft } from './choices.ts';

const example:OpeningHeroineOption = {
  id:'npc.dongcang.gu_yanran', title:'顾烟岚', region:'dongcang', locationId:'loc.dongcang.baihong_city',
  locationTitle:'白虹城', featured:true, alignment:'zheng', epithet:'南楼烹茶 · 慢剑庐主',
  publicHook:'观云剑庐女剑师', firstLine:'莫急，水还没滚第二沸。',
};
const other:OpeningHeroineOption = {
  ...example, id:'npc.xihuang.song_zhaoyue', region:'xihuang', title:'宋昭月',
  locationTitle:'瑶光天池城', publicHook:'昭阳剑阁',epithet:'天池明月 · 护水剑首',featured:false,
};
const draft: Draft = {
  name:' 沈归舟 ', role:'wandering_folk', path:'zhongli', custom:'旧身份',
  region:'beihai', location:'loc.beihai.zhaoxin_everwarm_pavilion',
  gifts:' 木灵根， 辨药、 ,,', past:'  ', obsession:' 守护故人 ',
};

suite('初见与入世',()=>{
  it.each(inclinations)('passes $id independently of path and stance, without rewriting the answer',({id,prompts})=>{
    const c=describe({...draft,path:'mo',polarity:id,stance:'withdrawn'},example);
    expect(c).toMatchObject({pathTendency:'mo',obsessionPolarity:id,villainStance:'withdrawn',obsession:'守护故人'});
    expect(describe({...draft,polarity:id,stance:''},null)).not.toHaveProperty('villainStance');
    expect(allot(id,prompts[0])).not.toBe(prompts[0]);
  });
  it('will not repeat an opening if the server already wrote it or the response is inconclusive',()=>{
    const root = {id:'a',parentId:null,role:'system_note',speaker:null,seasonIndex:0,content:'',hidden:false,
      edited:false,sealed:false,createdAt:'2026-12-12T04:00:00.000Z'};
    const empty = {nodes:[root],activeHead:'a',truncated:false};
    expect(needsOpening(empty)).toBe(true);
    expect(needsOpening({...empty, nodes:[root,{...root,id:'b',role:'narrator',content:'茶',parentId:'a'}],activeHead:'b'})).toBe(false);
    expect(needsOpening({...empty,truncated:true})).toBe(false);
    expect(needsOpening({})).toBe(false);
    expect(needsOpening({...empty,activeHead:'b'})).toBe(false);
  });
  it('keeps the last partial group usable, with no duplicates in small libraries',()=>{
    expect(rotate([1,2,3,4],3,6)).toEqual([4,1,2,3]);
    expect(rotate([],0,6)).toEqual([]);
    expect(rotate(Array.from({length:20},(_,i)=>i),18,6)).toEqual([18,19,0,1,2,3]);
  });
  it('combines free text with an explicit filter',()=>{
    const list = [example,other];
    expect(selectMatches(list,'featured','')).toEqual([example]);
    expect(selectMatches(list,'',' 宋 昭　月')).toEqual([other]);
    expect(selectMatches(list,'dongcang','剑庐')).toEqual([example]);
    expect(selectMatches(list,'xihuang','白虹')).toEqual([]);
    expect(selectMatches(list,'','烹茶')).toEqual([example]);
  });
  it('lets the server determine the actual meeting place instead of overriding it with an unrelated town',()=>{
    expect(describe(draft,example)).toEqual({
      name:'沈归舟', rolePosition:'wandering_folk', pathTendency:'zhongli', originRegion:'dongcang',
      openingHeroineId:example.id, talents:['木灵根','辨药'], pastLifeRefs:[], obsession:'守护故人',
    });
  });
  it('keeps the solo choice, custom identity and past life',()=>{
    const c=describe({...draft,role:'custom',past:' 行旅 '},null);
    expect(c).toMatchObject({originRegion:'beihai', startingLocationId:draft.location, customRoleLabel:'旧身份',pastLifeRefs:['行旅']});
    expect(c).not.toHaveProperty('openingHeroineId');
  });
  it('rejects empty and invalid drafts without posting a save',()=>{
    expect(()=>describe({...draft,name:' '},null)).toThrow();
    expect(()=>describe({...draft,obsession:'  '},example)).toThrow();
    expect(()=>describe({...draft,role:'custom',custom:'字'.repeat(41)},example)).toThrow();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('fetches, prioritizes regional arcs, and renders regional story-arc preview cards in Creation without em-dashes or secrets', async () => {
    const sampleArcs: StoryArcCatalog = {
      schemaVersion: 1,
      updatedAt: '2026-12-25',
      arcs: [
        {
          id: 'arc.global.01_test',
          title: '跨疆青灯岁市风波',
          scope: 'cross_domain',
          regions: ['global', 'dongcang'],
          tone: '跨域风波',
          premise: '岁市暗潮涌动——secretHint:不该出现',
          stakes: '商路封锁。',
          relatedCrisisIds: ['p-v3-global-v3_yan_wan_e'],
          keyNpcIds: [],
          factionIds: [],
          acts: [{ stage: 1, phase: 'rumor', title: '第一幕：风起', summary: '岁市起风。', triggerHint: '听见茶摊议论青灯岁市。', entryIds: [] }],
        },
        {
          id: 'arc.dongcang.01_test',
          title: '幽月暗峰白旗夺魂',
          scope: 'regional',
          regions: ['dongcang'],
          tone: '魔道血劫',
          premise: '幽月魔阁沿镜水逼索血契。',
          stakes: '渡口船工受困。',
          relatedCrisisIds: ['p-dongcang-white-flags', 'p-dongcang-second-moon'],
          keyNpcIds: [],
          factionIds: [],
          acts: [{ stage: 1, phase: 'rumor', title: '第一幕：白旗空船', summary: '白旗飘过闸口。', triggerHint: '夜探镜水闸口听船工议论。', entryIds: [] }],
        },
        {
          id: 'arc.xihuang.01_test',
          title: '红尺枯渠血契',
          scope: 'regional',
          regions: ['xihuang'],
          tone: '矿脉血契',
          premise: '红尺水渠生变。',
          stakes: '矿工断水。',
          relatedCrisisIds: [],
          keyNpcIds: [],
          factionIds: [],
          acts: [{ stage: 1, phase: 'rumor', title: '第一幕：红尺起雾', summary: '水尺现裂纹。', entryIds: [] }],
        },
      ],
    };

    const picked = selectOpeningArcPreview(sampleArcs, 'dongcang', 3);
    expect(picked.map((a) => a.id)).toEqual(['arc.dongcang.01_test', 'arc.global.01_test']);
    expect(picked[1]!.premise).not.toContain('——');
    expect(picked[1]!.premise).not.toContain('secretHint');

    const fetchMock = vi.fn(async () => Response.json(sampleArcs));
    vi.stubGlobal('fetch', fetchMock);
    const loaded = await readRegionStoryPreview('dongcang', new AbortController().signal, 3);
    expect(fetchMock).toHaveBeenCalledWith('/api/story-arcs?region=dongcang', expect.any(Object));
    expect(loaded[0]!.id).toBe('arc.dongcang.01_test');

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
      rolePositions: [{ id: 'wandering_folk', nameZh: '行脚散客', description: '自由身', allowsCustomLabel: false, tagline: '独行四方' }],
      pathTendencies: [{ id: 'zhongli', nameZh: '随心' }],
      randomPool: { surnames: ['沈'], givenNames: ['归舟'], customRoleLabels: ['渡客'] },
    } as unknown as OpeningOptionsResponse;

    const html = renderToStaticMarkup(
      createElement(Creation, {
        woman: null,
        options,
        ready: false,
        enter: () => {},
        back: () => {},
        settings: () => {},
        onBusy: () => {},
        busy: false,
        initialArcCatalog: sampleArcs,
      }),
    );
    expect(html).toContain('东苍 · 酝酿中的因果风向');
    expect(html).toContain('幽月暗峰白旗夺魂');
    expect(html).toContain('2 场危机');
    expect(html).toContain('跨疆青灯岁市风波');
    expect(html).not.toContain('红尺枯渠血契');
    expect(html).not.toContain('——');
    expect(html).not.toContain('secretHint');
  });
});
