import { describe, expect, it, vi } from 'vitest';
import { createRuntime } from '../apps/server/src/api/index.ts';
import { assembleFrontLayout, frontScenePrefix } from '../apps/server/src/context/layout/index.ts';
import { readNews } from '../apps/server/src/domain/world/index.ts';
import { writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { ASSUMED_MODEL_WINDOW_TOKENS, FrontPipelineConfigSchema, frontTimeouts, roleWindowSettings, usableInputWindow } from '../packages/shared/src/index.ts';
import type { NarratorBrief, PathNode, ReadSnapshot, SceneNews } from '../packages/shared/src/index.ts';
import { c5, prompt, spin } from './c5-fixture.ts';
import { defaultCleaner, goldenBundle, highCore, location, makeReq, makeSnap, openFixture, pathTurns } from './context-fixture.ts';
import { npcId, stamp } from './helpers.ts';
import { deferred, finished, s5, say } from './s5-fixture.ts';
import { decoded, fixtureWorld, json, rejected } from './s6-fixture.ts';

type Fixture = ReturnType<typeof openFixture>;
const setup = (f:Fixture, path:PathNode[], memory:ReadSnapshot['memory'], windowTokens:number,
  options:{news?:SceneNews[];lore?:NarratorBrief['lore'];recall?:NarratorBrief['recall'];excerpt?:number}={})=>{
  const snap=makeSnap(f.index.revision,{path,headNodeId:path.at(-1)?.id??'root',memory});
  const input='我在桥上望着水。';
  const req=makeReq(snap,input);
  const deps={lore:f.view,cleaner:defaultCleaner(),z1Core:'公开叙事。',
    modelBudget:{settings:{...roleWindowSettings(undefined,'narrator'),windowTokens,maxOutputTokens:1000},
      narratorExcerptTokens:options.excerpt??4500}};
  const prefix=frontScenePrefix(snap,deps,[]);
  const brief:NarratorBrief={v:3,userNodeId:'current',sceneEpoch:prefix.sceneEpoch,verdict:null,cast:[],ambience:null,
    hint:null,arcClues:[],degraded:[],lore:options.lore??[],news:options.news??[],recall:options.recall??[]};
  const result=assembleFrontLayout(req,snap,deps,{prefix,visibility:snap,brief,uncertainties:[],
    activation:{ranked:brief.lore.map(({id})=>({id})),candidates:[],groups:[],vector:'disabled'}});
  const text=result.messages.map(m=>m.text).join('\n');
  return {result,prefix,text};
};
const managed = {
  dailySummaryBudget:12000,crisisBudget:0,
  entries:Array.from({length:4},(_,i)=>({slot:'dailySummaries' as const,id:'day'+i,source:'user_edited_note' as const,
    text:'【日录·置顶卷'+i+'】'+'手记'.repeat(1490)+'\n'})),
};

describe('真实主笔装配窗口',()=>{
  it.each([8000,16000,32000])('P1-09 · %i prior four actual exchanges outrank multiple pinned notes',windowTokens=>{
    const f=openFixture();
    try {
      const path=pathTurns(16).map(n=>({...n,contentCanon:n.contentCanon+'字'.repeat(500)+'尾'+n.id}));
      const {result}=setup(f,path,{managed},windowTokens);
      for(const floor of path.slice(-8))expect(result.messages).toContainEqual(expect.objectContaining({kind:'turn',nodeId:floor.id,text:floor.contentCanon}));
      const {budget,history}=result.inspector;
      expect(history.rawTurns).toBeGreaterThanOrEqual(4);
      expect(budget.capacity).toBe(usableInputWindow(windowTokens,1000));
      expect(budget.used).toBe(result.messages.reduce((n,m)=>n+[...m.text].length,0));
      expect(budget.used).toBeLessThanOrEqual(budget.capacity!);
      if(windowTokens===8000)expect(budget.excluded).toBeGreaterThan(0);
    } finally {f.close();}
  });
  it('P1-09 · an exceptionally long last response preserves its question and Unicode ending',()=>{
    const f=openFixture();
    try {
      const path=pathTurns(8);
      path.at(-1)!.contentCanon='段落'.repeat(9000)+'完好结尾🌱';
      const {result,text}=setup(f,path,{managed},8000);
      expect(text).toContain('玩家原话8');
      expect(text).toContain('完好结尾🌱');
      expect(text).not.toContain('\uFFFD');
      expect(result.inspector.budget.truncated).toBeGreaterThan(0);
      expect(result.inspector.budget.used).toBeLessThanOrEqual(result.inspector.budget.capacity!);
    } finally {f.close();}
  });
  it('P1-08 · 300 historical rumors stay out of the fixed prefix and only fresh, active or matched records return',()=>{
    const s=s5(), f=openFixture();
    try {
      const id=s.save(),observer={region:'dongcang',realmRank:0,ids:['player']};
      const {live,related,news}=s.raw(id,db=>{
        const add=db.prepare(`INSERT INTO news_ledger(id,season_index,origin_scope,origin_region,scope,importance,public_text,created_at)
          VALUES (?,?,'world','global','world','A',?,?)`);
        db.transaction(()=>{
          for(let i=0;i<300;i++)add.run('old'+i,0,'往年旧闻'+i+'·潮汐'+i+'。'+'海'.repeat(50),stamp);
          add.run('effect',399,'仍在封航。',stamp);
          add.run('fresh',400,'新鲜消息。',stamp);
          add.run('duplicate',400,'新鲜消息。',stamp);
        });
        const query=readNews(db,400,new Set());
        return { live:query.at(observer), related:readNews(db,400,new Set(),['潮汐99。']).at(observer),
          news:query.rows.map(({id,publicText})=>({newsId:id,text:publicText})) };
      });
      expect(live.map(n=>n.freshness)).toEqual(['new','active']);
      expect(related.map(n=>n.freshness)).toEqual(['new','active','archive']);
      expect(related.at(-1)?.text).toContain('潮汐99。');
      const {result,prefix,text}=setup(f,pathTurns(4),{},8000,{news});
      expect(prefix.Z1.text+prefix.Z2.text).not.toContain('往年旧闻');
      expect((text.match(/往年旧闻/gu)??[]).length).toBeGreaterThan(8);
      const wide=setup(f,pathTurns(4),{},1_000_000,{news});
      expect(wide.text.match(/往年旧闻/gu)).toHaveLength(300);
      expect(result.inspector.budget.used).toBeLessThanOrEqual(result.inspector.budget.capacity!);
    }finally{s.cleanup();f.close();}
  });
  it('P1-15 · restricted physical location keeps only its name, retired locations carry no card at all',()=>{
    const bundle=structuredClone(goldenBundle);
    const loc=bundle.entries.find(e=>e.id===location)!;
    Object.assign(loc,{realm_visibility:7,content_core:highCore});
    const f=openFixture(bundle);
    try {
      const snap=makeSnap(f.index.revision);
      const scene={...snap.state.scene,locationId:location};
      const deps={lore:f.view,cleaner:defaultCleaner(),z1Core:'当前地点。'};
      const visible={...snap,state:{...snap.state,scene}};
      const prefix=frontScenePrefix(visible,deps,[]);
      expect(prefix.Z2.text).toContain('已抵达水寨');
      expect(prefix.Z2.text).not.toContain(highCore);
      expect(prefix.stableLore.has(location)).toBe(false);
      const retired={...f.view,get:(id:string)=>{
        const row=f.view.get(id);
        return row && id===location?{...row,status:'deprecated' as const}:row;
      }};
      expect(frontScenePrefix(visible,{...deps,lore:retired},[]).Z2.text).not.toContain('水寨');
    }finally{f.close();}
  });
  it('P2-23 · a large card is downgraded and never suppresses the next small item',()=>{
    const f=openFixture();
    try {
      const expanded={...f,view:{...f.view,publicBody:(id:string)=>id==='test.fts'?'大'.repeat(12000):f.view.publicBody(id)}};
      const {result,text}=setup(expanded,[],{},8000,{excerpt:500,lore:[
        {id:'test.fts',granularity:3,relevance:1},{id:'test.two',granularity:3,relevance:.9},
      ]});
      const placed=result.inspector.candidates;
      expect(placed.find(c=>c.id==='test.fts')?.placed?.granularity).toBeLessThan(3);
      expect(placed.find(c=>c.id==='test.two')?.placed).toBeDefined();
      expect(text).toContain('寒灯');
      expect(result.inspector.budget.truncated).toBeGreaterThan(0);
    }finally{f.close();}
  });
  it('P2-01/17 · deduplicates raw floors, day evidence and recalled fact IDs and reports only delivered summaries',()=>{
    const f=openFixture();
    try {
      const path=pathTurns(24);
      const {result,text}=setup(f,path,{
        facts:[{id:11,subject:'player',predicate:'携带',object:'茶杯',nodeId:'a23'}],
        summaries:[{id:8,level:1,owner:'world',fromNode:'u1',toNode:'a1',seasonIndex:0,text:'老渡口',supersededBy:null}],
        managed:{dailySummaryBudget:400,crisisBudget:0,entries:[
          {slot:'dailySummaries',id:'old',text:'不应重复自动材料',source:'auto_fact',sourceNodeIds:['u23','a23']},
          {slot:'dailySummaries',id:'edit',text:'手改信件',source:'user_edited_note',sourceNodeIds:['u23','a23']},
        ]},
      },8000,{recall:[{ref:'fact:11',text:'不应重复的节拍',why:''},{ref:'summary:8',text:'老渡口',why:''},{ref:'summary:8',text:'重复摘要',why:''}]});
      expect(text).not.toMatch(/不应重复|重复摘要/u);
      expect(text).toContain('手改信件');
      expect(text).toContain('账本硬事实、玩家叙事修订、自动摘要');
      expect(result.inspector.history.rawTurns).toBe(24);
      expect(result.inspector.history.summariesUsed).toEqual([]);
      expect(text).not.toContain('老渡口');
      expect(result.inspector.contextUsage?.dailySummaries.ids).toEqual(['edit']);
    }finally{f.close();}
  });
});

it('P1-10 · HTTP catalog separates nominal focus, excerpt, available input and assumed model windows, rejecting 8K minus 8K',async()=>{
  const f=fixtureWorld();
  const fetch=vi.fn(async()=>{throw new Error('unexpected network');});
  writeLocalConfig({configVersion:2,channels:[{id:'local',kind:'openai_compat',baseUrl:'https://fixture.invalid',models:['my-unknown-model']}],
    defaults:{channel:'local',model:'my-unknown-model',fallback:[]}},f.path);
  const rt=createRuntime({dataDirectory:f.path,fetch});
  const put=(narrator:unknown)=>rt.app.request('/api/settings/context',json('PUT',{context:{roles:{narrator}}}));
  async function read(){
    const settings=await decoded(await rt.app.request('/api/settings/roles'),'GET /api/settings/roles');
    return settings.groups.flatMap(g=>g.roles).find(r=>r.role==='narrator')!.context;
  }
  try{
    const initial=await read();
    expect(initial).toMatchObject({focusTokens:1000000,focusSource:'default',effectiveFocus:1000000,narratorSoftExcerptTokens:1000000,
      windowAssumed:true,excerptSource:'default',modelWindowTokens:ASSUMED_MODEL_WINDOW_TOKENS,
      effectiveWindow:ASSUMED_MODEL_WINDOW_TOKENS});
    await rejected(await put({windowTokens:8000,maxOutputTokens:8000}),400,'INVALID_SETTINGS');
    expect(await read()).toEqual(initial);
    await decoded(await put({focusTokens:200000,windowTokens:8000,maxOutputTokens:1000}),'PUT /api/settings/context');
    expect(await read()).toMatchObject({focusSource:'role',excerptSource:'legacy_focus',effectiveFocus:7000,effectiveWindow:7000});
    await decoded(await put({narratorSoftExcerptTokens:2400}),'PUT /api/settings/context');
    expect(await read()).toMatchObject({focusTokens:200000,narratorSoftExcerptTokens:2400,effectiveFocus:2400,excerptSource:'role'});
    expect(fetch).not.toHaveBeenCalled();
  }finally{rt.close();f.cleanup();}
});

it('P1-17 · legacy zero waits are bounded, a timed-out memory probe falls back to a scene, a promise and facts',async()=>{
  const waiting=deferred(),entered=deferred();
  let hang=false;
  const f=c5({config:{frontPipeline:{safetyTimeoutMs:0,castTimeoutMs:0}},
    extractor:()=>({deltas:[{op:'pact.open',id:'promise',counterparty:npcId,kind:'promise',summary:'明日赴石桥',dueSeason:1}]}),
    async stub(call,base){
    if(hang&&call.role==='probe.memory'){entered.resolve();await waiting.promise;}
    return base;
  }});
  try{
    const expected=frontTimeouts(FrontPipelineConfigSchema.parse({}));
    expect(expected).toEqual({safety:45000,cast:30000});
    expect(frontTimeouts(FrontPipelineConfigSchema.parse({disableTimeout:true}))).toEqual({safety:0,cast:0});
    const previous=await say(f.engine,f.saveId);
    await f.clock.elapse(800);
    hang=true;
    f.calls.length=0;
    f.raw(db=>{
      db.run("INSERT INTO memory_summaries(level,owner,season_index,text,created_at) VALUES (1,'world',0,'河畔旧场幕',?)",stamp);
      expect(db.get("SELECT summary FROM commitments WHERE id='promise'")?.summary).toBe('明日赴石桥');
      db.run("INSERT INTO memory_facts(subject,predicate,object,node_id,season_index,confidence) VALUES ('player','保管','蓝绸信物',?,0,1)",f.root);
    });
    const run=await f.engine.turn(f.saveId,{headNodeId:previous.nodeId,input:'拾起信物。'});
    await entered.promise;await spin();
    await f.clock.elapse(expected.cast-1);
    expect(f.calls.some(c=>c.role==='narrator')).toBe(false);
    await f.clock.elapse(1);
    await finished(f.engine,run);
    const prose=prompt(f.calls.find(c=>c.role==='narrator')!);
    expect(prose.includes('河畔旧场幕')).toBe(true);
    expect(prose.includes('明日赴石桥')).toBe(true);
    expect(prose.includes('蓝绸信物')).toBe(true);
    expect(f.engine.inspector(run.turnId)?.front).toMatchObject({waitMs:expected,degraded:expect.arrayContaining(['probe.memory:timeout'])});
  }finally{waiting.resolve();f.close();}
});

it('P2-01 · memory probe excludes an episode eight floors back when those floors already fit the real narrator',async()=>{
  const f=c5({extractor:()=>({})});
  try{
    const first=await say(f.engine,f.saveId);
    f.raw(db=>db.run("INSERT INTO memory_episodes(owner,node_id,season_index,text,importance,created_at) VALUES ('player',?,0,'重叠回忆不应再检索',10,?)",first.nodeId,stamp));
    for(let i=0;i<4;i++)await say(f.engine,f.saveId,'继续喝第'+i+'口茶。');
    const probe=prompt(f.calls.findLast(c=>c.role==='probe.memory')!);
    const narrator=f.calls.findLast(c=>c.role==='narrator')!;
    expect(probe).not.toContain('重叠回忆不应再检索');
    expect(narrator.messages.some(m=>m.kind==='turn' && m.nodeId===first.nodeId)).toBe(true);
  }finally{f.close();}
});
