import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_CONTEXT_PREFERENCES, type ContextManagement, type DailySummary, type StoryArcCatalog } from '@wuyu/shared';
import { Journal } from './Journal.tsx';
import { Studio } from './Studio.tsx';
import { WorkTabs, type EditGuard } from './Workbench.tsx';
import { archiveApi, readAlmanacStoryArcs } from './gateway.ts';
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
  crises:empty,catalog:empty,action:'',blocked:false,async refreshBranch(){},message:undefined,notify(){},
  async run(){return false;},reload(){},
};
const guard:EditGuard={changed:true,dirty(){},leave:()=>false};

afterEach(() => vi.unstubAllGlobals());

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
    expect(html).toContain('活档因果主线进程');
    expect(html).toContain('暂无入局');
    const tabs=renderToStaticMarkup(<WorkTabs labels={{days:'日录'}} value="days" select={()=>{}} refresh={()=>{}} guard={guard} archive={archive}/>);
    expect(tabs).toContain('刷新对照');
  } finally {vi.unstubAllGlobals();}
});

it('renders active story-arc progress in Journal with Codex jump link and blocks secrets or em-dashes', async () => {
  const catalog: StoryArcCatalog = {
    schemaVersion: 1,
    updatedAt: '2026-12-25',
    arcs: [
      {
        id: 'arc.dongcang.01_test',
        title: '幽月暗峰白旗夺魂与魂绫血路',
        scope: 'regional',
        regions: ['dongcang'],
        tone: '魔道血劫',
        premise: '白旗空船现渡口。',
        stakes: '运河航道封死，春荒断粮。',
        relatedCrisisIds: ['p-dongcang-white-flags', 'p-dongcang-second-moon'],
        keyNpcIds: [],
        factionIds: [],
        acts: [
          { stage: 1, phase: 'rumor', title: '第一幕：白旗空船', summary: '风起渡口。', entryIds: [] },
          { stage: 2, phase: 'escalation', title: '第二幕：霜廊催契', summary: '查账霜廊。', entryIds: [] },
          { stage: 3, phase: 'climax', title: '第三幕：借月夺舍', summary: '白旗危机爆发。', entryIds: [] },
          { stage: 4, phase: 'aftermath', title: '第四幕：残闸血契', summary: '冷石断盟。', entryIds: [] },
        ],
      },
    ],
    activeSpines: [
      {
        arcId: 'arc.dongcang.01_test',
        title: '幽月暗峰白旗夺魂与魂绫血路',
        scope: 'regional',
        regions: ['dongcang'],
        currentStage: 3,
        currentPhase: 'climax',
        currentActTitle: '第三幕：借月夺舍——secretHint:不可泄',
        currentActSummary: '白旗空船连发。',
        stakes: '运河航道封死，春荒断粮。content_secret',
        matchedBy: ['crisis:p-dongcang-white-flags', 'actor:npc.dongcang.qi_zhuying'],
      },
    ],
  };

  const fetchMock = vi.fn(async () => Response.json(catalog));
  vi.stubGlobal('fetch', fetchMock);
  const fetched = await readAlmanacStoryArcs('test', new AbortController().signal);
  expect(fetchMock).toHaveBeenCalledWith('/api/story-arcs?saveId=test', expect.any(Object));
  expect(fetched.activeSpines).toHaveLength(1);

  const html = renderToStaticMarkup(
    <Journal archive={archive} guard={guard} status={undefined} initialArcCatalog={catalog} openArc={() => {}} />,
  );
  expect(html).toContain('活档因果主线进程');
  expect(html).toContain('1 条入局');
  expect(html).toContain('幽月暗峰白旗夺魂与魂绫血路');
  expect(html).toContain('第 3/4 幕 · 劫难高潮');
  expect(html).toContain('已历因果节点 2 处');
  expect(html).toContain('含 2 场关联危机');
  expect(html).toContain('关联危机');
  expect(html).toContain('在场人物');
  expect(html).toContain('查看星图与四幕详情');
  expect(html).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);
});

it('the workshop renders a separate retry for each job type and a changed preferences comparison',()=>{
  const conflict={...archive,latest:{headNodeId:'head',revision:5,preferences:{...management.preferences,dailySummaryBudget:999}}};
  const html=renderToStaticMarkup(<Studio archive={conflict} guard={guard}/>);
  expect(html).toContain('日录字数 999');
  expect(html).toContain('重试场幕整理');
  expect(html).toContain('重试日录精炼');
  expect(html).toContain('可能产生费用');
});
