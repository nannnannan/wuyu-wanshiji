import { describe, expect, it } from 'vitest';
import { DEFAULT_CONTEXT_PREFERENCES as preferences } from '@wuyu/shared';
import type { DailySummary, SaveCrisis } from '@wuyu/shared';
import { checkedChanges, dayChanges, dayForm, exclusion, filterDays, previewContext, sameUsage } from './memory.ts';

const day=(id:string,patch:Partial<DailySummary>={}):DailySummary=>({
  id,saveId:'A',branchId:'branch',gameYear:1,realDayKey:'2026-12-14',season:0,title:id,summaryText:'风从江上来。',
  keyEvents:[],obsessionShifts:[],relationChanges:[],crisisNotes:[],sourceNodeIds:[],sourceTurnCount:0,
  generationMode:'deterministic',pinned:false,priority:50,includedInContext:true,archived:false,editedByUser:false,
  revision:1,createdAt:'2026-12-14T05:00:00Z',updatedAt:'2026-12-14T05:00:00Z',...patch,
});
const event=(response:string|null)=>({stage:'erupted' as const,gameYear:1,realDayKey:'2026-12-14',text:'桥断了。',response,createdAt:'2026-12-14T06:00:00Z'});
const crisis:SaveCrisis={
  id:'c',templateId:'t',title:'断桥',poolType:'irregular',category:'河桥',regions:['global'],stage:'erupted',
  startYear:1,publicText:'桥断了。',events:[event('旧记录'),event('渡船接应'),event(null)],
};

describe('日录与下一轮预算',()=>{
  it('does not roll back independent changes in another tab or overwrite the same preference',()=>{
    const current={...preferences,dailySummaryBudget:36};
    expect(checkedChanges(preferences,{...preferences,autoSummaries:false,crisisBudget:0},current))
      .toEqual({autoSummaries:false,crisisBudget:0});
    expect(()=>checkedChanges(preferences,{...preferences,dailySummaryBudget:21},current)).toThrow('已在别处更改');
    expect(()=>checkedChanges(preferences,preferences,current)).toThrow();
  });
  const days=[
    day('甲'),day('丙',{pinned:true,priority:0}),day('乙',{priority:90}),
    day('丁',{archived:true,pinned:true,priority:100}),day('戊',{includedInContext:false,priority:99}),
    day('己',{gameYear:2}),day('庚',{gameYear:1,realDayKey:'2026-12-15'}),
  ];
  it('excludes muted and archived rows before applying pin, priority, day, year and count',()=>{
    expect(previewContext(preferences,days,[]).dailySummaries.ids).toEqual(['丙','乙','庚','己','甲']);
    const capped={...preferences,maxDailySummaries:4};
    const {dailySummaries:s}=previewContext(capped,days,[]);
    expect(s.ids).toEqual(['丙','乙','庚','己']);
    expect(days[0]!.id).toBe('甲');
    expect(exclusion(days[0]!,capped,s)).toBe('超出条数');
    expect(filterDays(days,'pinned','').map(r=>r.id)).toEqual(['丙','丁']);
    expect(filterDays(days,'active','第２年').map(r=>r.id)).toEqual(['己']);
    expect(filterDays(days,'muted','江上').map(r=>r.id)).toEqual(['戊']);
  });
  it('respects the minimum space, collapses whitespace, counts Unicode points and leaves room for ellipsis and LF',()=>{
    const d=day('甲',{summaryText:'春   水\n一🌱二三四五六七'});
    const small=previewContext({...preferences,dailySummaryBudget:11},[d],[]);
    expect(small.dailySummaries.ids).toEqual([]);
    const {dailySummaries:s}=previewContext({...preferences,dailySummaryBudget:12},[d,day('乙')],[]);
    expect(s.pieces).toEqual([{id:'甲',title:'甲',text:'【日录·甲】春 水 …\n',chars:12,truncated:true}]);
    const full=previewContext(preferences,[d],[]).dailySummaries;
    expect(full.usedChars).toBe([...'【日录·甲】春 水 一🌱二三四五六七\n'].length);
  });
  it('uses the last response even when a later event only changes the stage',()=>{
    const {dailySummaries,crises}=previewContext({...preferences,dailySummariesEnabled:false},days,[crisis]);
    expect(dailySummaries).toMatchObject({ids:[],usedChars:0,budgetChars:0});
    expect(crises.ids).toEqual(['c']);
    expect(crises.pieces[0]?.text).toBe('【危机·断桥】桥断了。 应对：渡船接应\n');
    const disabled=previewContext({...preferences,maxDailySummaries:0,crisisBudget:0},days,[crisis]);
    expect(disabled.dailySummaries.ids).toEqual([]);
    expect(disabled.crises.ids).toEqual([]);
    expect(sameUsage(crises,{...crises,ids:['another']})).toBe(false);
    expect(sameUsage(crises,{...crises,usedChars:0})).toBe(false);
    expect(sameUsage(crises,{...crises})).toBe(true);
  });
  it('never sends unchanged text while editing metadata, including zero priority and unpin',()=>{
    const s=days[1]!;
    expect(dayChanges(s,{...dayForm(s),pinned:false,summaryText:'  '+s.summaryText})).toEqual({pinned:false});
    const first=days[0]!;
    expect(dayChanges(first,{...dayForm(first),priority:0,includedInContext:false})).toEqual({priority:0,includedInContext:false});
    expect(dayChanges(s,{...dayForm(s),title:' 修订 '})).toEqual({title:'修订'});
    expect(dayChanges(s,{...dayForm(s),summaryText:'甲'.repeat(6001)})).toEqual({summaryText:'甲'.repeat(6001)});
    for(const invalid of [{},{priority:-1},{title:' '},{summaryText:' '}]) {
      expect(()=>dayChanges(s,{...dayForm(s),...invalid})).toThrow();
    }
  });
});
