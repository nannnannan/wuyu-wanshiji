import { describe, expect, it } from 'vitest';
import type { TreeNode } from '@wuyu/shared';
import { branchChoices, chapters, verdictLabel, visibleNotes } from './reading.ts';

function note(id:string,parentId:string|null,overrides: Partial<TreeNode>={}):TreeNode {
  return {id,parentId,role:'narrator',speaker:null,seasonIndex:0,content:id,hidden:false,edited:false,
    sealed:false,createdAt:'2026-12-12T03:30:00.000Z', ...overrides};
}

describe('天机录与分支',()=>{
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
    expect(verdictLabel({id:2,intent:'realm_claim',verdict:'reject'})).toContain('境界 · 未准');
    expect(verdictLabel({id:3,intent:'time_skip',verdict:'soften'})).toContain('酌情调整');
  });
});
