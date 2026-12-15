import { describe as suite, expect, it } from 'vitest';
import type { OpeningHeroineOption } from '@wuyu/shared';
import { allot, describe, inclinations, needsOpening, rotate, selectMatches, type Draft } from './choices.ts';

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
});
