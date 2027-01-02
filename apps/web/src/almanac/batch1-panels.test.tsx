import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { DEFAULT_CONTEXT_PREFERENCES, type ContextManagement, type DailySummary } from '@wuyu/shared';
import { Journal } from './Journal.tsx';
import { Studio } from './Studio.tsx';
import { WorkTabs, type EditGuard } from './Workbench.tsx';
import { archiveApi } from './gateway.ts';
import { dayForm, draftSlot } from './memory.ts';
import type { Archive } from './useArchive.ts';

const day:DailySummary={
  id:'day',saveId:'test',branchId:'head',title:'旧渡',summaryText:'服务端正文。',realDayKey:'2026-12-14',gameYear:1,season:0,
  editedByUser:true,generationMode:'manual',revision:9,createdAt:'2026-12-14T01:00:00Z',updatedAt:'2026-12-14T02:00:00Z',
  keyEvents:[],relationChanges:[],obsessionShifts:[],crisisNotes:[],sourceNodeIds:[],sourceTurnCount:1,
  pinned:true,archived:false,includedInContext:true,priority:50,
  pendingAuto:{text:'午后送回斗笠。',sourceNodeIds:['n3'],sourceTurnCount:1},
};
const management:ContextManagement={
  headNodeId:'head',revision:4,preferences:DEFAULT_CONTEXT_PREFERENCES,active:['day'],pinned:['day'],archived:[],muted:[],
  preview:{dailySummaries:{ids:[],usedChars:0,budgetChars:1200},crises:{ids:[],usedChars:0,budgetChars:480}},
  memoryFailures:[{id:'task',summaryId:day.id,reason:'日录精炼失败。'},{id:'scene',reason:'场幕未完成。'}],
};
const empty={scope:'test',loading:false,reload(){}};
const archive:Archive={
  saveId:'test',head:'head',key:'test',api:archiveApi('test'),journal:{...empty,data:{rows:[day],management}},
  newer:true,comparison:undefined,latest:undefined,markDirty(){},async compare(){},clearComparison(){},
  crises:empty,storyArcs:empty,catalog:empty,action:'',blocked:false,async refreshBranch(){},message:undefined,notify(){},
  async run(){return false;},reload(){},
};
const guard:EditGuard={changed:true,dirty(){},leave:()=>false};

it('a restored earlier revision renders side by side with the new server text and cannot silently submit',()=>{
  const map=new Map<string,string>();
  vi.stubGlobal('sessionStorage',{getItem:(key:string)=>map.get(key)??null,setItem:(key:string,value:string)=>map.set(key,value)});
  try{
    const before={...dayForm(day),priorityText:'50',summaryText:'我的草稿🌱'};
    draftSlot('test','head','day',8,before).save(before);
    const html=renderToStaticMarkup(<Journal archive={archive} guard={guard} status={undefined}/>);
    expect(html).toContain('服务端正文。');
    expect(html).toContain('我的草稿🌱');
    expect(html).toContain('以此版为底继续编辑');
    expect(html).toContain('rows="13"');
    expect(html).toContain('5 字');
    expect(html).toMatch(/<button type="submit" class="primary" disabled=""/u);
    expect(html).toContain('午后送回斗笠');
    expect(html).toContain('追加到手稿');
    expect(html).toContain('忽略');
    const tabs=renderToStaticMarkup(<WorkTabs labels={{days:'日录'}} value="days" select={()=>{}} refresh={()=>{}} guard={guard} archive={archive}/>);
    expect(tabs).toContain('刷新对照');
  } finally {vi.unstubAllGlobals();}
});

it('the workshop renders a separate retry for each job type and a changed preferences comparison',()=>{
  const conflict={...archive,latest:{headNodeId:'head',revision:5,preferences:{...management.preferences,dailySummaryBudget:999}}};
  const html=renderToStaticMarkup(<Studio archive={conflict} guard={guard}/>);
  expect(html).toContain('日录字数 999');
  expect(html).toContain('重试场幕整理');
  expect(html).toContain('重试日录精炼');
  expect(html).toContain('可能产生费用');
});
