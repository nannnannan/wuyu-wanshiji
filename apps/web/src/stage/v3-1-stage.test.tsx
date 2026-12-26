import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DEFAULT_CONTEXT_PREFERENCES, DEFAULT_NARRATIVE_PRESET as preset, type ContextManagement, type StoryArcCatalog, type TreeNode } from '@wuyu/shared';
import { Presets } from '../presets/index.ts';
import { type Archive } from '../almanac/index.ts';
import type { Turns } from '../turns/index.ts';
import { Chronicle } from './Scrolls.tsx';
import { Story } from './Story.tsx';
import { Almanac } from './Almanac.tsx';
import { StageArcTrigger } from './Stage.tsx';

// Keep the actual page tree, replacing only the browser portal in the Node test environment.
vi.mock('../ui/index.ts',async importOriginal=>{
  const mod=await importOriginal<typeof import('../ui/index.ts')>();
  return {...mod,Panel:({title,width,children}:{title:string;width:number;children:ReactNode})=>
    <section data-width={width}><h2>{title}</h2>{children}</section>};
});

const noop=()=>{};
const slot={ids:[],usedChars:0,budgetChars:0};
const management:ContextManagement={headNodeId:'a',revision:0,preferences:DEFAULT_CONTEXT_PREFERENCES,preset,
  preview:{dailySummaries:slot,crises:slot},active:[],pinned:[],archived:[],muted:[]};
const archive={key:'test',head:'a',saveId:'demo',api:{target:noop},markDirty:noop,crises:{},catalog:{},
  journal:{data:{management,rows:[]}}} as unknown as Archive;

it('opens the wide two-pane preset editor with ten navigable pages and a clean save state',()=>{
  const html=renderToStaticMarkup(<Presets archive={archive} settings={noop} close={noop} studio={noop}/>);
  expect(html).toContain('data-width="1090"');
  expect(html).toContain('行文预设');
  expect(html.match(/<strong><svg/gu)).toHaveLength(10);
  expect(html).toContain('酒馆预设');
  for(const label of ['五域均衡','慢热细品','凌厉求道','行文目录','返回行文目录','第三人称','保存预设'])expect(html).toContain(label);
  expect(html).not.toContain('尚未保存');
});

it.each(['days','studio','crises'] as const)('keeps the four tab archive and the crisis tabs separate for %s',initial=>{
  const html=renderToStaticMarkup(<Almanac initial={initial} archive={archive} status={undefined} close={noop}
    presets={noop} settings={noop} instance=""/>);
  if(initial==='crises'){
    expect(html).toContain('危机图鉴');
    expect(html).not.toContain('人物与关系');
  } else {
    for(const label of ['日录总结','记忆工坊','人物与关系','后台任务'])expect(html).toContain(label);
    expect(html).not.toContain('危机图鉴');
    expect(html).toContain(initial==='days'?'本次粒度':'保留最近原文轮数');
  }
});

it.each([false,true])('renders distinct remake actions and respects the length hint toggle %s',enabled=>{
  const base={speaker:null,hidden:false,sealed:false,edited:false,seasonIndex:0,createdAt:'2026-12-15T01:00:00Z'};
  const nodes:TreeNode[]=[{...base,id:'r',parentId:null,role:'system_note',content:''},
    {...base,id:'u',parentId:'r',role:'user',content:'去渡口。'},
    {...base,id:'a',parentId:'u',role:'narrator',content:'渡口已至。',truncated:true}];
  const turns={detail:{saveId:'demo'},path:nodes,tree:{nodes,activeHead:'a',truncated:false}} as unknown as Turns;
  const html=renderToStaticMarkup(<Story turns={turns} generation={{...preset.generation,
    swipeMode:enabled?'rebuild_latest':'reuse_frozen',truncationHint:enabled}}
    opening={undefined} locked={false} modelReady settings={noop} inspecting={noop} reply="" setReply={noop} clue={null} clearClue={noop}/>);
  expect(html).toContain('重建重 roll');
  expect(html).toContain(enabled?'沿用换稿':'换稿');
  expect(html.includes('本段因长度上限停笔')).toBe(enabled);
  expect(html.includes('续写补全')).toBe(enabled);
});

it('renders the 因果主线 tab inside Chronicle with active spines, empty fallback, and jump action without secrets or em-dashes', () => {
  const turns={detail:{saveId:'demo'},path:[],tree:{nodes:[],activeHead:'a',truncated:false},state:{fortuneArcs:[]}} as unknown as Turns;
  const storyCatalog: StoryArcCatalog = {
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
        relatedCrisisIds: ['p-dongcang-white-flags'],
        keyNpcIds: [],
        factionIds: [],
        acts: [
          { stage: 1, phase: 'rumor', title: '第一幕', summary: '风起。', entryIds: [] },
          { stage: 2, phase: 'escalation', title: '第二幕', summary: '激化。', entryIds: [] },
          { stage: 3, phase: 'climax', title: '第三幕', summary: '爆发。', entryIds: [] },
          { stage: 4, phase: 'aftermath', title: '第四幕', summary: '余波。', entryIds: [] },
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
        matchedBy: ['crisis:p-dongcang-white-flags'],
      },
    ],
  };

  const liveHtml = renderToStaticMarkup(
    <Chronicle turns={turns} close={noop} follow={noop} archive={archive} navigate={noop}
      openArc={noop} initialStoryArcs={storyCatalog} initialPage={2} />,
  );
  expect(liveHtml).toContain('因果主线');
  expect(liveHtml).toContain('幽月暗峰白旗夺魂与魂绫血路');
  expect(liveHtml).toContain('第 3/4 幕 · 劫难高潮');
  expect(liveHtml).toContain('白旗空船连发');
  expect(liveHtml).toContain('代价警示：运河航道封死，春荒断粮。');
  expect(liveHtml).toContain('查看全貌');
  expect(liveHtml).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);

  const emptyHtml = renderToStaticMarkup(
    <Chronicle turns={turns} close={noop} follow={noop} archive={archive} navigate={noop}
      openArc={noop} initialStoryArcs={{ ...storyCatalog, activeSpines: [] }} initialPage={2} />,
  );
  expect(emptyHtml).toContain('当前分支尚未踏入任何因果主线');
  expect(emptyHtml).toContain('浏览五域图鉴 · 因果主线');

  const noneTrigger = renderToStaticMarkup(
    <StageArcTrigger archive={archive} onOpenArc={noop} initialStoryArcs={{ ...storyCatalog, activeSpines: [] }} />,
  );
  expect(noneTrigger).toBe('');

  const multiCatalog: StoryArcCatalog = {
    ...storyCatalog,
    arcs: [
      ...storyCatalog.arcs,
      {
        ...storyCatalog.arcs[0]!,
        id: 'arc.xihuang.02_heat',
        title: '胡杨古渠初起风声',
        regions: ['xihuang'],
      },
    ],
    activeSpines: [
      {
        arcId: 'arc.xihuang.02_heat',
        title: '胡杨古渠初起风声',
        scope: 'regional',
        regions: ['xihuang'],
        currentStage: 1,
        currentPhase: 'rumor',
        currentActTitle: '第一幕',
        currentActSummary: '初起。',
        stakes: '水契将变。',
        matchedBy: ['region:xihuang'],
      },
      {
        ...storyCatalog.activeSpines![0]!,
        title: '幽月暗峰白旗夺魂与魂绫血路——secretHint:绝密',
      },
    ],
  };
  const liveTrigger = renderToStaticMarkup(
    <StageArcTrigger archive={archive} onOpenArc={noop} initialStoryArcs={multiCatalog} />,
  );
  expect(liveTrigger).toContain('因果主线 2 线');
  expect(liveTrigger).toContain('《幽月暗峰白旗夺魂与魂绫血路');
  expect(liveTrigger).toContain('第 3/4 幕');
  expect(liveTrigger).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);
});
