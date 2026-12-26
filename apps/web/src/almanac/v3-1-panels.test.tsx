import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_CONTEXT_PREFERENCES, DEFAULT_NARRATIVE_PRESET, OFFSTAGE_LABEL } from '@wuyu/shared';
import type { CastMember, ContextManagement, DailySummary, MemoryQueue } from '@wuyu/shared';
import { Journal } from './Journal.tsx';
import { Studio } from './Studio.tsx';
import { CastDetail, RelationMap } from './CastMemory.tsx';
import { TaskList } from './TaskQueue.tsx';
import { memoryTabs, WorkTabs, type EditGuard } from './Workbench.tsx';
import { archiveApi } from './gateway.ts';
import type { Archive } from './useArchive.ts';

const time='2026-12-14T01:00:00Z';
const day:DailySummary={
  id:'one',saveId:'save',branchId:'head',title:'天青',summaryText:'渡头收帆。\n'+OFFSTAGE_LABEL+'对岸闭市。',
  realDayKey:'2026-12-14',gameYear:1,season:0,editedByUser:false,generationMode:'llm',revision:2,createdAt:time,updatedAt:time,
  keyEvents:[],relationChanges:[],obsessionShifts:[],crisisNotes:[],sourceNodeIds:[],sourceTurnCount:1,
  pinned:true,archived:false,includedInContext:true,priority:0,
};
const slot={ids:[],usedChars:0,budgetChars:0};
const management:ContextManagement={
  headNodeId:'head',revision:0,preferences:DEFAULT_CONTEXT_PREFERENCES,active:['one'],pinned:['one'],archived:[],muted:[],
  preview:{dailySummaries:slot,crises:slot},actual:{dailySummaries:slot,crises:slot},preset:DEFAULT_NARRATIVE_PRESET,
};
const blank={scope:'save',loading:false,reload(){}};
const archive:Archive={
  saveId:'save',head:'head',key:'save',api:archiveApi('save'),journal:{...blank,data:{rows:[day],management}},
  newer:false,comparison:undefined,latest:undefined,markDirty(){},async compare(){},clearComparison(){},
  crises:blank,catalog:blank,action:'',blocked:false,async refreshBranch(){},message:undefined,notify(){},
  async run(){return false;},reload(){},
};
const guard:EditGuard={changed:false,dirty(){},leave:()=>true};
const actor:CastMember={npcId:'npc.0',name:'兰舟',present:true,stage:'friendly',gap:'同日早些时候',
  facts:['守着旧渡'],episodes:['茶棚闲话'],promises:['明日赴约'],memoryCount:3};
const queue:MemoryQueue={headNodeId:'head',disabled:['memory_compactor'],
  scribePool:{enabled:true,maxParallel:2,autoFillTables:true,autoFillLore:true,running:0,queued:1},tasks:[
  {id:'t',kind:'extractor',target:'渡口',attempts:0,status:'pending',updatedAt:time,reason:null,retryable:false},
  {id:'m',kind:'scene',target:'旧渡',attempts:2,status:'failed',updatedAt:time,reason:'原文已保留。',retryable:true},
  {id:'d',kind:'daily',target:'天青',attempts:1,status:'done',updatedAt:time,reason:null,retryable:false},
]};
const noop=()=>{};
afterEach(()=>vi.unstubAllGlobals());

it('switches all five work tabs through their actions and respects EditGuard',()=>{
  const select=vi.fn();
  const render=(allow:boolean)=>{
    const nav=WorkTabs({labels:memoryTabs,value:'days' as keyof typeof memoryTabs,guard:{...guard,leave:()=>allow},
      archive,select,refresh:noop});
    const html=renderToStaticMarkup(nav);
    for(const label of Object.values(memoryTabs))expect(html).toContain(label);
    function click(node:ReactNode){
      Children.forEach(node,n=>{
        if(!isValidElement<{children?:ReactNode;onClick?:()=>void;'aria-pressed'?:boolean}>(n))return;
        if(n.type==='button' && n.props['aria-pressed']===false)n.props.onClick?.();
        else click(n.props.children);
      });
    }
    click(nav);
  };
  render(false);
  expect(select).not.toHaveBeenCalled();
  render(true);
  expect(select.mock.calls.map(args=>args[0])).toEqual(['studio','cast','tasks','lore']);
});

it('renders all four pages with cuts, counts, accessible relations and disabled-role hints',()=>{
  const parts=[
    <Journal key="d" archive={archive} guard={guard} status={undefined}/>,
    <Studio key="s" archive={archive} guard={guard} presets={noop}/>,
    <CastDetail key="c" archive={archive} guard={guard} member={actor} members={[actor]}/>,
    <TaskList key="t" queue={queue} retry={noop} blocked={false} settings={noop}/>,
  ].map(element=>renderToStaticMarkup(element));
  expect(parts[0]).toContain('历史版本（最近 3 版）');
  expect(parts[0]).toContain('class="out-of-scene"');
  expect(parts[1]).toContain('单人记忆召回下限');
  expect(parts[1]).toContain('当轮实际');
  expect(parts[1]).toContain('0 字');
  for(const s of ['关系星图','<svg','相熟','守着旧渡','明日赴约','人设校准条','同日早些时候'])expect(parts[2]).toContain(s);
  for(const s of ['记忆压实已停用','已尝试 0 次','重新排队','场幕压缩','日录精炼','增量抽取'])expect(parts[3]).toContain(s);
  expect(parts.join('')).not.toMatch(/\u2014{2}|content_secret|secretHint|op\.why|moodNote|\bnotes\b/u);
  const none=renderToStaticMarkup(<RelationMap active={{...actor,stage:null}} members={[]}/>);
  expect(none).not.toContain('<line');
});

it('validates new public projections and encodes NPC and daily target IDs',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({headNodeId:'head',members:[{...actor,notes:'hidden'}]}))
    .mockResolvedValueOnce(Response.json({revision:1,headNodeId:'head',config:DEFAULT_NARRATIVE_PRESET,patches:[]}))
    .mockResolvedValueOnce(Response.json(day))
    .mockResolvedValueOnce(Response.json({...queue,tasks:[{...queue.tasks[0],input_json:'private'}]}));
  vi.stubGlobal('fetch',fetch);
  const signal=new AbortController().signal,api=archiveApi('a/b');
  const stamp={expectedHeadNodeId:'head',expectedRevision:0};
  await expect(api.cast(signal)).rejects.toThrow('读到的资料与当前版本不符');
  await api.savePatch('n/p',{...stamp,note:'旧称'},signal);
  await api.restore('d/1',{...stamp,versionId:2},signal);
  await expect(api.tasks(signal)).rejects.toThrow('读到的资料与当前版本不符');
  expect(fetch.mock.calls[1]?.[0]).toBe('/api/saves/a%2Fb/npc-patches/n%2Fp');
  expect(fetch.mock.calls[2]?.[0]).toBe('/api/saves/a%2Fb/daily-summaries/d%2F1/restore');
  expect(()=>api.savePatch('n',{...stamp,note:'茶'.repeat(151)},signal)).toThrow();
  expect(fetch).toHaveBeenCalledTimes(4);
});


it('renders the dedicated slots, manual fill, public editor and filtered records without sending private fields',async()=>{
  const {LoreEditor,filterLore}=await import('./DynamicLore.tsx');
  const entry={id:'dyn.dongcang.lamp',title:'青蒲灯',category:'treasure_artifact' as const,region:'dongcang' as const,
    summary_compact:'兰舟挂在旧渡的灯。',content_core:'外面罩着一层薄纸。',keys:['纸灯']};
  const data={entries:[entry],overlays:[{loreId:'loc.ferry',title:'旧渡',field:'content_note' as const,value:'今夜停航。',sinceSeasonIndex:4}]};
  expect(filterLore(data,'纸灯')).toEqual({entries:[entry],overlays:[]});
  expect(filterLore(data,'停航')).toEqual({entries:[],overlays:data.overlays});
  const edited=renderToStaticMarkup(<LoreEditor entry={entry} archive={archive} guard={guard} refresh={()=>{}}/>);
  for(const label of ['青蒲灯','名片摘要','公开正文','触发词','删除词条','保存词条'])expect(edited).toContain(label);
  const listed=renderToStaticMarkup(<TaskList queue={{...queue,tasks:[{...queue.tasks[0]!,kind:'lore_scribe'}]}}
    retry={noop} settings={noop} fill={noop} blocked={false}/>);
  for(const label of ['司书专属并发池','为当前回合补填词条','运行中 0 / 2','排队 1','司书·填词条'])expect(listed).toContain(label);
  expect(edited+listed).not.toMatch(/\u2014|secretHint|content_secret|op\.why|\bnotes\b/u);
});

it('validates dynamic lore, fences hidden metadata and uses the active save for all four lore endpoints',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({entries:[],overlays:[]}))
    .mockResolvedValueOnce(Response.json({ok:true})).mockResolvedValueOnce(Response.json({ok:true}))
    .mockResolvedValueOnce(Response.json({taskId:'t',nodeId:'n'}))
    .mockResolvedValueOnce(Response.json({entries:[],overlays:[],notes:'internal'}));
  vi.stubGlobal('fetch',fetch);
  const api=archiveApi('a/b'), signal=new AbortController().signal;
  await api.dynamicLore(signal);
  await api.editLore('l/1',{title:'新灯'},signal);
  await api.deleteLore('l/1',signal);
  await api.runScribe(signal,'n');
  expect(fetch.mock.calls.map(([url,opts])=>[opts.method??'GET',url,opts.body && JSON.parse(opts.body)])).toEqual([
    ['GET','/api/saves/a%2Fb/dynamic-lore',undefined],['PATCH','/api/saves/a%2Fb/dynamic-lore/l%2F1',{title:'新灯'}],
    ['DELETE','/api/saves/a%2Fb/dynamic-lore/l%2F1',undefined],['POST','/api/saves/a%2Fb/lore-scribe/run',{nodeId:'n'}],
  ]);
  await expect(api.dynamicLore(signal)).rejects.toThrow('读到的资料与当前版本不符');
});

it('renders story-arc attribution badges and jump controls on Crisis Cases and Catalog without em-dashes or secrets', async () => {
  const { Cases, Catalog } = await import('./Crisis.tsx');
  const { findArcsForCrisis } = await import('./crisis.ts');
  const arcCatalog = {
    schemaVersion: 1 as const,
    updatedAt: '2026-12-25',
    arcs: [
      {
        id: 'arc.dongcang.01_test',
        title: '幽月暗峰白旗夺魂与魂绫血路——secretHint:绝密',
        scope: 'regional' as const,
        regions: ['dongcang' as const],
        tone: '魔道血劫',
        premise: '白旗空船现渡口。',
        stakes: '航道停摆。',
        relatedCrisisIds: ['p-dongcang-white-flags'],
        keyNpcIds: [],
        factionIds: [],
        acts: [
          { stage: 1, phase: 'rumor' as const, title: '第一幕', summary: '风起。', entryIds: [] },
          { stage: 2, phase: 'escalation' as const, title: '第二幕', summary: '激化。', entryIds: [] },
          { stage: 3, phase: 'climax' as const, title: '第三幕', summary: '爆发。', entryIds: [] },
          { stage: 4, phase: 'aftermath' as const, title: '第四幕', summary: '余波。', entryIds: [] },
        ],
      },
    ],
    activeSpines: [
      {
        arcId: 'arc.dongcang.01_test',
        title: '幽月暗峰白旗夺魂与魂绫血路',
        scope: 'regional' as const,
        regions: ['dongcang' as const],
        currentStage: 3,
        currentPhase: 'climax' as const,
        currentActTitle: '第三幕：借月夺舍',
        currentActSummary: '白旗连发。',
        stakes: '航道停摆。',
        matchedBy: ['crisis:p-dongcang-white-flags'],
      },
    ],
  };

  const links = findArcsForCrisis(arcCatalog, 'p-dongcang-white-flags');
  expect(links).toHaveLength(1);
  expect(links[0]!.title).not.toContain('——');
  expect(links[0]!.title).not.toContain('secretHint');
  expect(links[0]!.currentStage).toBe(3);

  const tpl = {
    id: 'p-dongcang-white-flags',
    poolType: 'periodic' as const,
    title: '白旗下的空粮船',
    category: '春汛夺粮',
    regions: ['dongcang' as const],
    minRealm: 'lianqi' as const,
    maxRealm: 'zhenxian' as const,
    weight: 10,
    cooldownYears: 3,
    villainNpcIds: [],
    factionIds: [],
    omen: '雾起空船。',
    eruption: '夺粮封闸。',
    escalation: '血租逼契。',
    resolutionHooks: ['烧契。'],
  };
  const crisisArchive: Archive = {
    ...archive,
    catalog: { ...blank, data: [tpl] },
    crises: {
      ...blank,
      data: {
        active: [{
          id: 'c-1',
          templateId: 'p-dongcang-white-flags',
          poolType: 'periodic',
          title: '白旗下的空粮船',
          category: '春汛夺粮',
          regions: ['dongcang'],
          stage: 'erupted',
          publicText: '白旗空船顺流而下。',
          startYear: 2,
          events: [{ stage: 'erupted', gameYear: 2, realDayKey: '2026-12-25', text: '白旗空船顺流而下。', response: null, createdAt: time }],
        }],
        history: [],
        cooldowns: [],
        config: { periodicEnabled: true, irregularEnabled: true, irregularProbability: 0.25, maxActivePeriodic: 2, maxActiveIrregular: 1 },
      },
    },
  };

  const casesHtml = renderToStaticMarkup(
    <Cases archive={crisisArchive} guard={guard} target={{}} go={noop} openArc={noop} initialArcCatalog={arcCatalog} history={false} />,
  );
  const catalogHtml = renderToStaticMarkup(
    <Catalog archive={crisisArchive} guard={guard} target={{ template: 'p-dongcang-white-flags' }} go={noop} openArc={noop} initialArcCatalog={arcCatalog} />,
  );
  for (const html of [casesHtml, catalogHtml]) {
    expect(html).toContain('归属因果主线：《幽月暗峰白旗夺魂与魂绫血路');
    expect(html).toContain('当前第 3/4 幕');
    expect(html).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);
  }
});
