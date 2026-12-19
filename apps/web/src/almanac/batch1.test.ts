import { afterEach, expect, it, vi } from 'vitest';
import { DailySummaryPatchSchema, DEFAULT_CONTEXT_PREFERENCES, previewEntries, type DailySummary } from '@wuyu/shared';
import { dayForm, draftSlot, previewContext, sameUsage } from './memory.ts';
import { archiveApi } from './gateway.ts';

const day=(id:string):DailySummary=>({
  id,title:'卷名'+id,summaryText:'春水初生。'+'云开见月。'.repeat(240)+'未结承诺是明日赴约。',
  realDayKey:'2026-12-14',gameYear:1,season:0,sourceNodeIds:[],sourceTurnCount:1,saveId:'save',branchId:'branch',
  keyEvents:[],obsessionShifts:[],relationChanges:[],crisisNotes:[],pinned:true,priority:50,archived:false,
  editedByUser:true,includedInContext:true,generationMode:'manual',revision:7,contentRevision:4,sourceFingerprint:'source',
  createdAt:'2026-12-14T05:00:00Z',updatedAt:'2026-12-14T12:34:56Z',
});
afterEach(()=>vi.unstubAllGlobals());

it('P2-07/08 · preview and prompt quota agree, protect each body and the closing promise, and detect a same-length edit',()=>{
  const prefs={...DEFAULT_CONTEXT_PREFERENCES,dailySummaryBudget:1200};
  const days=['a','b','c','d'].map(day);
  const full=previewContext(DEFAULT_CONTEXT_PREFERENCES,days,[]).dailySummaries;
  expect(full.usedChars).toBeGreaterThan(1200);
  expect(full.pieces.every(p=>!p.truncated)).toBe(true);
  const preview=previewContext(prefs,days,[]);
  expect(preview).toEqual(previewEntries(prefs,days,[]));
  expect(preview.dailySummaries.usedChars).toBeLessThanOrEqual(1200);
  expect(preview.dailySummaries.ids).toHaveLength(4);
  for(const piece of preview.dailySummaries.pieces){
    expect(piece.chars).toBeGreaterThanOrEqual(260);
    expect(piece.text).toContain('明日赴约。');
  }
  const changed=days.map(s=>({...s,contentRevision:5,summaryText:s.summaryText.replace('春水','雪水')}));
  const next=previewContext(prefs,changed,[]).dailySummaries;
  expect(next.usedChars).toBe(preview.dailySummaries.usedChars);
  expect(sameUsage(preview.dailySummaries,next)).toBe(false);
  const tiny=previewContext({...prefs,dailySummaryBudget:12},[{...days[0]!,title:'题'.repeat(119)}],[]);
  expect(tiny.dailySummaries.pieces[0]?.text).toContain('春水');
  expect(tiny.dailySummaries.usedChars).toBeLessThanOrEqual(12);
  const stale={...days[0]!,stale:true};
  expect(previewContext(prefs,[stale],[]).dailySummaries.ids).toEqual([]);
});

it('P2-13 · draft scope includes save, head, record and revision, including an unfinished invalid title',()=>{
  const map=new Map<string,string>();
  vi.stubGlobal('sessionStorage',{getItem:(key:string)=>map.get(key)??null,setItem:(k:string,v:string)=>map.set(k,v),removeItem:(key:string)=>map.delete(key)});
  const initial=dayForm(day('a')), draft={...initial,title:'',summaryText:'本地亲笔🌱'};
  const slot=draftSlot('s','head','a',7,initial);
  expect(slot.save(draft)).toBe(true);
  expect([...map.keys()].some(k=>k.endsWith('["s","head","a",7]'))).toBe(true);
  expect(draftSlot('s','head','a',7,initial).read()).toEqual({version:7,value:draft});
  expect(draftSlot('s','head','a',8,initial).read()).toEqual({version:7,value:draft});
  expect(draftSlot('s2','head','a',7,initial).read()).toBeUndefined();
  expect(draftSlot('s','other','a',7,initial).read()).toBeUndefined();
  expect(draftSlot('s','head','b',7,initial).read()).toBeUndefined();
  slot.clear();
  expect(slot.read()).toBeUndefined();
  vi.stubGlobal('sessionStorage',undefined);
  expect(slot.save(draft)).toBe(false);
});

it('P0-01 · transport sends the captured version with all mutations and keeps the 409 copy available',async()=>{
  const latest={headNodeId:'root',revision:7,summary:day('a')};
  const guard={expectedHeadNodeId:'root',expectedRevision:6};
  const fetch=vi.fn(async (_path:string,_init:RequestInit)=>Response.json({code:'CONFLICT',message:'已有更新',latest},{status:409}));
  vi.stubGlobal('fetch',fetch);
  const api=archiveApi('save'),signal=new AbortController().signal;
  for(const call of [
    ()=>api.edit('a',{...guard,title:'手稿'},signal),
    ()=>api.generate({...guard,expectedSummaryId:'a',overwriteEdited:true},signal),
    ()=>api.preferences({...guard,crisisBudget:20},signal),
    ()=>api.remove('a',guard,signal),
  ])await expect(call()).rejects.toMatchObject({status:409,code:'CONFLICT',latest});
  expect(fetch).toHaveBeenCalledTimes(4);
  for(const [,init] of fetch.mock.calls)expect(JSON.parse(String(init.body))).toMatchObject(guard);
});

it('P3-03 · 6000 Unicode code points are accepted, including surrogate pairs',()=>{
  const guard={expectedHeadNodeId:'root',expectedRevision:2};
  const data={...guard,title:'🖋'.repeat(120),summaryText:'🌱'.repeat(6000)};
  expect(DailySummaryPatchSchema.safeParse(data).success).toBe(true);
  expect(DailySummaryPatchSchema.safeParse({...data,summaryText:data.summaryText+'一'}).success).toBe(true);
  expect(DailySummaryPatchSchema.safeParse({...data,title:data.title+'一'}).success).toBe(false);
});


it('keeps a long day and a short one in full when the combined text fits the chosen budget',()=>{
  const long={...day('long'),summaryText:'潮'.repeat(8100)+'暮色将至。',priority:100};
  const short={...day('short'),summaryText:'灯亮了。',priority:5};
  const result=previewContext({...DEFAULT_CONTEXT_PREFERENCES,dailySummaryBudget:9000},[long,short],[]).dailySummaries;
  expect(result.pieces.map(p=>p.truncated)).toEqual([false,false]);
  expect(result.pieces[0]?.text).toContain(long.summaryText);
});
