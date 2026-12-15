import { describe, expect, it } from 'vitest';
import type { TreeNode } from '@wuyu/shared';
import { branchChoices, branchGraph, chapters, editions, years, verdictLabel, visibleNotes } from './reading.ts';

function note(id:string,parentId:string|null,overrides: Partial<TreeNode>={}):TreeNode {
  return {id,parentId,role:'narrator',speaker:null,seasonIndex:0,content:id,hidden:false,edited:false,
    sealed:false,createdAt:'2026-12-12T03:30:00.000Z', ...overrides};
}

describe('天机录与分支',()=>{
  it('stops each branch at a fork or endpoint, with the current path distinguished',()=>{
    const a=note('a',null);
    const b=note('b','a',{role:'user'}),c=note('c','a',{role:'user'});
    const d=note('d','b'),e=note('e','b'),f=note('f','c');
    const graph=branchGraph([a,b,c,d,e,f],[a,b,e]);
    expect(graph.forks.map(g=>g.id)).toEqual(['b','a']);
    expect(graph.forks[1]?.paths).toEqual([
      {start:b,tip:b,span:1,selected:true},{start:c,tip:f,span:2,selected:false},
    ]);
    expect(graph.forks[0]?.paths.map(p=>p.selected)).toEqual([false,true]);
    expect(graph.other).toEqual([]);
  });
  it('keeps editions of the selected parent in order without offering hidden or sealed replies',()=>{
    const a=note('a','q',{swipeIndex:0});
    const b=note('b','q',{swipeIndex:1});
    const rows=[b,note('alternate','other'),note('s','q',{sealed:true}),a,note('h','q',{hidden:true})];
    expect(editions(rows,b)).toEqual([a,b]);
    expect(editions(rows,undefined)).toEqual([]);
    expect(editions(rows,{...a,sealed:true})).toEqual([]);
  });
  it('folds legacy quarters into years and preserves sandbox visits in reverse chronological order',()=>{
    const a=note('a',null,{seasonIndex:0,sealed:true});
    const b=note('b','a',{seasonIndex:1,sealed:true});
    const c=note('c','b',{seasonIndex:4});
    const d=note('d','c',{seasonIndex:0});
    expect(years([a,b,c,d])).toEqual([
      {year:1,entries:[d],sealed:false},{year:2,entries:[c],sealed:false},{year:1,entries:[a,b],sealed:true},
    ]);
  });
  it('retains the season when system notes are empty, without fabricating an event',()=>{
    const first=note('初见',null,{sealed:true});
    const hidden=note('藏',first.id,{hidden:true,sealed:true});
    const next=note('季初',hidden.id,{role:'system_note',content:'',seasonIndex:1});
    const seal=note('封存',hidden.id,{role:'system_note',content:'',sealed:true});
    expect(visibleNotes([first,hidden,seal,next])).toEqual([first,next]);
    expect(chapters([first,hidden,next])).toEqual([
      {index:1,sealed:false,entries:[]},{index:0,sealed:true,entries:[first]},
    ]);
  });
  it('separates return visits to earlier seasons in a sandbox',()=>{
    const entries=[note('甲',null),note('乙','甲',{seasonIndex:2}),note('丙','乙')];
    expect(chapters(entries).map(c=>c.index)).toEqual([0,2,0]);
  });
  it('keeps other endings and the divergence point available outside the current path',()=>{
    const prompt=note('问',null,{role:'user'});
    const a=note('第一稿',prompt.id);
    const b=note('第二稿',prompt.id);
    const c=note('另一句',a.id,{role:'user'});
    const d=note('另一支',c.id);
    expect(branchChoices([prompt,a,b,c,d],[prompt,b])).toEqual([d,a]);
  });
  it('keeps ordinary speech free of unsolicited verdicts and shows the server decision',()=>{
    expect(verdictLabel({id:1,intent:'daily',verdict:'not_needed'})).toBe('');
    expect(verdictLabel({id:2,intent:'realm_claim',verdict:'reject'})).toContain('境界 · 未成');
    expect(verdictLabel({id:3,intent:'time_skip',verdict:'soften'})).toContain('待续');
  });
});
