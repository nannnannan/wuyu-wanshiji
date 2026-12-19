import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_ROLES, ASSUMED_MODEL_WINDOW_TOKENS, BudgetCharsSchema, ContextConfigSchema, DEFAULT_BUDGET_CHARS,
  DEFAULT_CONTEXT_PREFERENCES, DEFAULT_MODEL_WINDOW_TOKENS, MemoryScheduleSchema, narratorSoftExcerptTokens,
  ROLE_SPECS, RoleContextSchema, roleWindowSettings, usableInputWindow,
} from '../packages/shared/src/index.ts';
import { clampBudget } from '../apps/server/src/context/budget/index.ts';
import { ROLE_PROMPTS } from '../apps/server/src/context/profiles/index.ts';
import { createRuntime } from '../apps/server/src/api/runtime/index.ts';
import { LoreScribeProposalSchema } from '../apps/server/src/engine/lore-scribe.ts';
import { probeMemory } from '../apps/server/src/engine/pipeline/probe-memory.ts';
import { callTask } from '../apps/server/src/engine/tasks/index.ts';
import { CapsStore, ModelRouter, RouterError, type ModelCall } from '../apps/server/src/infra/router/index.ts';
import { anthropic } from '../apps/server/src/infra/router/adapters/anthropic.ts';
import { gemini } from '../apps/server/src/infra/router/adapters/gemini.ts';
import { openaiCompat } from '../apps/server/src/infra/router/adapters/openai-compat.ts';
import { readLocalConfig, writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { c5, localSecret, prompt, spin } from './c5-fixture.ts';
import { defaultCleaner, makeReq, makeSnap, openFixture } from './context-fixture.ts';
import { openaiJson, targets, textCall } from './router-fixtures.ts';
import { defaultAnswer, deferred, ferry, npcId, finished, s5, say, settle, textResult } from './s5-fixture.ts';
import { decoded, fixtureWorld, json, modelJson } from './s6-fixture.ts';

afterEach(()=>vi.restoreAllMocks());
const caps=new CapsStore({overrideFile:false});
const million=1_000_000;
describe('V3.2 · no implicit input shrinkage or output token fields',()=>{
  it('uses one million across all roles and keeps role prompts public-facing and free of cultivation vetoes',()=>{
    expect([DEFAULT_MODEL_WINDOW_TOKENS,ASSUMED_MODEL_WINDOW_TOKENS,DEFAULT_BUDGET_CHARS,narratorSoftExcerptTokens])
      .toEqual([million,million,million,million]);
    expect(AGENT_ROLES).toHaveLength(22);
    for(const role of AGENT_ROLES) {
      expect(ROLE_SPECS[role].defaults).toEqual({focusTokens:million,maxOutputTokens:undefined});
      expect(ROLE_PROMPTS[role].trim().length).toBeGreaterThan(40);
      expect(ROLE_PROMPTS[role]).not.toMatch(/\u2014|20%|防口胡|破境冷却|禁止修炼|强制拦截|必须阻止/u);
    }
    expect(ROLE_SPECS.lore_scribe).toMatchObject({nameZh:'司书·填词条',family:'memory',secret:'none',scopeKind:'turn',
      priority:1,lane:'none',cachePlan:['BP1'],fallback:'noop',output:'LoreScribeProposal'});
    expect(DEFAULT_CONTEXT_PREFERENCES).toMatchObject({dailySummaryBudget:million,crisisBudget:million,maxDailySummaries:10_000});
    for(const n of [1,3,15,5_000_001]) {
      expect(BudgetCharsSchema.parse(n)).toBe(n);
      expect(MemoryScheduleSchema.parse({preserveRecentFloors:n}).preserveRecentFloors).toBe(n);
      expect(ContextConfigSchema.parse({defaultModelWindowTokens:n}).defaultModelWindowTokens).toBe(n);
      expect(RoleContextSchema.parse({windowTokens:n,focusTokens:n,maxOutputTokens:n,narratorSoftExcerptTokens:n}).focusTokens).toBe(n);
    }
    expect(usableInputWindow(million,undefined,8192)).toBe(million);
    expect(clampBudget({windowTokens:million,modelWindowTokens:8192,maxOutputTokens:1000,focusTokens:million}))
      .toEqual({effectiveWindow:7192,effectiveFocus:7192,clampedTo:7192});
  });
  it.each([undefined,321_987])('builds real wire bodies with output setting %s',maxOutputTokens=>{
    const call={...textCall,maxOutputTokens};
    for(const maxOutputField of ['max_tokens','max_completion_tokens'] as const) {
      const body=JSON.parse(String(openaiCompat.build(call,targets.openai_compat,
        {...caps.resolve(targets.openai_compat),maxOutputField}).init.body));
      expect(Object.keys(body).filter(k=>k.startsWith('max'))).toEqual(maxOutputTokens?[maxOutputField]:[]);
      expect(body[maxOutputField]).toBe(maxOutputTokens);
    }
    const gem=JSON.parse(String(gemini.build(call,targets.gemini,caps.resolve(targets.gemini)).init.body));
    expect(gem.generationConfig?.maxOutputTokens).toBe(maxOutputTokens);
    if(!maxOutputTokens)expect(JSON.stringify(gem)).not.toMatch(/maxOutputTokens|max_tokens|max_completion_tokens/u);
    const claude=JSON.parse(String(anthropic.build(call,targets.anthropic,caps.resolve(targets.anthropic)).init.body));
    expect(claude.max_tokens).toBe(maxOutputTokens??64_000);
  });
  it('permits a full million-character task; only a real overflow is a local window error',async()=>{
    const calls:ModelCall[]=[];
    const send=(n:number)=>callTask({async call(call){calls.push(call);return {text:'ok',stopReason:'end',usage:textResult('').usage};}},
      {id:'fixture',role:'extractor',scope:'turn:n'},[{kind:'turn',role:'user',text:'月'.repeat(n)}],
      {type:'text'},ContextConfigSchema.parse({}),new AbortController().signal);
    await expect(send(million)).resolves.toMatchObject({text:'ok'});
    await expect(send(million+1)).rejects.toMatchObject({details:{hint:'context_window_exceeded'}});
    expect(calls).toHaveLength(1);
    expect(calls[0]?.maxOutputTokens).toBeUndefined();
  });
  it('ignores stock V1 and V2 budgets; neither the player nor the stream loses the 32,001st character',async()=>{
    const f=s5({budgetChars:15_000,extractor:()=>({})});
    try {
      const id=f.save();
      for(const config of [{channels:[],bindings:{},budgetChars:15_000},{configVersion:2,budgetChars:15_000}]) {
        writeLocalConfig(config,f.temp.path);
        expect(roleWindowSettings(readLocalConfig(f.temp.path).context,'narrator').focusTokens).toBe(million);
      }
      const input='请看渡口的旧账。'+'稻'.repeat(35_000)+'最后一张纸';
      const response='灯'.repeat(35_000)+'@npc.boat「还差一笔。」';
      f.prose.push(response);
      const turn=await say(f.engine,id,input);
      const call=f.sent.find(c=>c.role==='narrator')!;
      expect(call.stream).toBe(true);
      expect(call.maxOutputTokens).toBeUndefined();
      expect(prompt(call)).toContain(input);
      expect(f.engine.getNode(turn.nodeId).content).toBe(response);
      expect(f.engine.segments(turn.nodeId).at(-1)).toMatchObject({speaker:'npc.boat',text:'还差一笔。'});
    }finally{f.cleanup();}
  });
});


describe('Opening and daily writing',()=>{
  const good='清溪城外似乎刚落过雨，门前的脚印还盛着水。仿佛听到舟铃，掌柜抬起头\u2014\u2014他把账册朝你推了推，问你可还记得那笔寄存。';
  it('keeps an abbreviated place, soft words and substantive text even with a length finish; cleans the dash',async()=>{
    const f=s5({script:()=>textResult(good,'length')});
    const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
    try {
      const opening=await f.engine.createOpening(f.save(),{mode:'llm'});
      expect(opening.effectiveMode).toBe('llm');
      expect(opening.content).toContain('抬起头，他');
      expect(opening.content).not.toMatch(/\u2014/u);
      expect(opening.fallbackReason).toBeUndefined();
      expect(f.sent.at(-1)?.maxOutputTokens).toBeUndefined();
      expect(warn).not.toHaveBeenCalled();
    }finally{f.cleanup();}
  });
  it.each(['empty','too_short','hard_hit','request_error','stopReason=refusal','stopReason=safety'])('reports only a safe opening reason for %s',async reason=>{
    const cleaner=defaultCleaner();
    const f=s5({cleaner:{...cleaner,output(text){
      const clean=cleaner.output(text);
      if(text.includes('测试硬词'))clean.hardHits.push('测试硬词');
      return clean;
    }},script(){
      if(reason==='request_error')throw new Error('authorization: test-key-123 content_secret');
      if(reason==='empty')return textResult('');
      if(reason==='too_short')return textResult('灯'.repeat(39));
      if(reason==='hard_hit')return textResult(good+'测试硬词');
      return textResult(good,reason.endsWith('refusal')?'refusal':'safety');
    }});
    const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
    try {
      const opening=await f.engine.createOpening(f.save(),{mode:'llm'});
      expect(opening).toMatchObject({effectiveMode:'curated',fallbackReason:reason});
      expect(warn).toHaveBeenCalledWith('[opening] fallback to curated',expect.objectContaining({reasons:[reason],saveId:opening.saveId}));
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/清溪城外|测试硬词|authorization|test-key|content_secret/iu);
    }finally{f.cleanup();}
  });
  it('sends complete daily evidence above the old 6K input and does not reserve 800 or 2,000 output tokens',async()=>{
    const f=s5({extractor:()=>({}),script(call){
      if(call.role==='memory_compactor')return {...textResult(''),json:{summaryText:'归舟和兰舟核过渡口的账册。'}};
      return textResult(defaultAnswer+'水'.repeat(6500)+'末尾的账单。');
    }});
    try {
      const id=f.save();
      await say(f.engine,id);
      await f.clock.elapse(800);
      await f.engine.generateDailySummary(id,{mode:'llm'});
      const call=f.sent.find(c=>c.role==='memory_compactor')!;
      expect(prompt(call)).toContain('末尾的账单');
      expect(call.maxOutputTokens).toBeUndefined();
    }finally{f.cleanup();}
  });
});
const quote='兰舟把青蒲灯挂到渡口。';
const entry={idHint:'Green Lamp',category:'treasure_artifact',title:'青蒲灯',region:'dongcang',
  summary_compact:'渡口\u2014\u2014新添的灯。',content_core:'竹架\u2014\u2014罩一层蒲纸。',keys:['青蒲灯','蒲纸灯'],quote,confidence:0.9};
const empty={newEntries:[],updateEntries:[],overlays:[]};
const newLamp={...empty,newEntries:[entry]};
const baseText=quote+'灯罩上留着一小片新补过的蒲纸。';
const fillText=async(f:ReturnType<typeof c5>)=>{await spin();await f.clock.elapse(5);await spin();};


describe('V3.2 · per-save scribe and public projections',()=>{
  it('commits evidence through the writer, updates the same id, indexes, round-trips the four HTTP endpoints and replays deletion',async()=>{
    let draft:unknown={newEntries:[entry,entry,{...entry,title:'兰舟'},
      {...entry,title:'无凭',quote:'不在原文'},{...entry,title:'未必',confidence:0.59}],
      updateEntries:[],overlays:[{loreId:ferry,field:'content_note',value:'渡口多了一盏青蒲灯。',quote,confidence:0.6}]};
    const embedded:string[]=[];
    const f=c5({extractor:()=>({}),dynamicEmbedder:()=>({
      model:'local-test',signature:'test-vector',dim:2,sendDimensions:false,
      async embedBatch(texts){embedded.push(...texts);return texts.map(()=>[1,0]);}
    }),stub(call,base){
      if(call.role==='narrator')return {text:baseText};
      if(call.role==='lore_scribe')return {json:draft};
      return base;
    }});
    const master=readFileSync(f.worldFile);
    try {
      const e=f.engine,id=f.saveId,app=f.http();
      const base='/api/saves/'+id;
      const list=async()=>decoded(await app.request(base+'/dynamic-lore'),'GET /api/saves/:id/dynamic-lore');
      const t=await say(e,id,'兰舟带来什么？');
      await fillText(f);
      const calls=f.calls.filter(c=>c.role==='lore_scribe');
      expect(calls).toHaveLength(1);
      expect(calls[0]!.output).toMatchObject({type:'json',name:'lore_scribe_proposal'});
      expect(calls[0]!.maxOutputTokens).toBeUndefined();
      expect(calls[0]!.structuredModePreference).toBe('auto');
      expect(prompt(calls[0]!)).toContain(quote);
      expect(prompt(calls[0]!)).toContain('兰舟带来什么');
      expect(prompt(calls[0]!)).not.toMatch(/content_secret|secretHint|暗舵绝对密语|op\.why|notes|此人生平内页/u);
      const first=await list();
      expect(first.entries.map(row=>row.title)).toEqual(['青蒲灯']);
      expect(first.entries[0]).toMatchObject({id:'dyn.dongcang.green-lamp',summary_compact:'渡口，新添的灯。',content_core:'竹架，罩一层蒲纸。'});
      expect(first.overlays).toContainEqual(expect.objectContaining({loreId:ferry,field:'content_note',value:'渡口多了一盏青蒲灯。'}));
      const key=first.entries[0]!.id;
      await e.flushDynamicEmbeddings(id);
      expect(embedded.join('')).toContain('青蒲灯');
      f.raw(db=>{
        const job=db.get("SELECT * FROM agent_tasks WHERE kind='lore_scribe'")!;
        expect(job).toMatchObject({base_head:t.nodeId,status:'done',role:'lore_scribe'});
        expect(String(job.output_json)).toContain(quote);
        expect(db.get('SELECT model FROM dynamic_lore_vectors WHERE lore_id=?',key)?.model).toBe('local-test');
        expect(db.get('SELECT lore_id FROM dynamic_lore_fts WHERE dynamic_lore_fts MATCH ?', '青蒲灯')?.lore_id).toBe(key);
        expect(db.get("SELECT 1 FROM state_deltas WHERE op='lore.create' AND node_id=?",t.nodeId)).toBeTruthy();
      });
      draft={...empty,newEntries:[entry],updateEntries:[{loreId:key,patch:{content_core:'罩了一层补过的蒲纸。'},quote,confidence:1}]};
      const run=await decoded(await app.request(base+'/lore-scribe/run',json('POST',{nodeId:t.nodeId})),'POST /api/saves/:id/lore-scribe/run');
      expect(run.nodeId).toBe(t.nodeId);
      await fillText(f);
      expect((await list()).entries).toEqual([{...first.entries[0],content_core:'罩了一层补过的蒲纸。'}]);
      const queue=await decoded(await app.request(base+'/memory-tasks'),'GET /api/saves/:id/memory-tasks');
      expect(queue.scribePool).toMatchObject({maxParallel:2,enabled:true,queued:0,running:0});
      expect(queue.tasks).toContainEqual(expect.objectContaining({id:run.taskId,kind:'lore_scribe',status:'done'}));
      const resource=base+'/dynamic-lore/'+key;
      expect((await app.request(resource,json('PATCH',{body_json:{notes:'private'}}))).status).toBe(400);
      expect(()=>e.editDynamicLore(id,key,{content_core:'暗舵绝对密语'})).toThrow(expect.objectContaining({status:400}));
      expect(await decoded(await app.request(resource,json('PATCH',{title:'蒲灯新名'})),
        'PATCH /api/saves/:id/dynamic-lore/:loreId')).toEqual({ok:true});
      await e.flushDynamicEmbeddings(id);
      expect(embedded.at(-1)).toContain('蒲灯新名');
      expect((await list()).entries[0]).toMatchObject({title:'蒲灯新名',keys:entry.keys});
      expect(await decoded(await app.request(resource,{method:'DELETE'}),'DELETE /api/saves/:id/dynamic-lore/:loreId')).toEqual({ok:true});
      expect((await list()).entries).toEqual([]);
      f.restart();
      expect(f.engine.dynamicLore(id).entries).toEqual([]);
      f.raw(db=>{
        expect(db.all('SELECT * FROM dynamic_lore_vectors')).toEqual([]);
        expect(db.all('SELECT * FROM dynamic_lore_fts')).toEqual([]);
      });
      expect(readFileSync(f.worldFile).equals(master)).toBe(true);
    }finally{f.close();}
  });

  it('filters exact secret bodies, watchwords, private labels, bad quotes and low confidence without saving their content',async()=>{
    let payload:unknown={...empty,newEntries:[
      {...entry,content_core:localSecret},{...entry,content_core:'暗舵绝对密语'},{...entry,title:'content_secret'},
      {...entry,keys:['secretHint']},{...entry,summary_compact:'op.why'},
    ],overlays:[{field:'public_append',loreId:ferry,value:'禁止保存',quote:'不存在',confidence:0.9}]};
    const f=c5({extractor:()=>({}),stub(call,base){
      return call.role==='lore_scribe'?{json:payload}:call.role==='narrator'?{text:baseText}:base;
    }});
    try {
      await say(f.engine,f.saveId);
      await fillText(f);
      payload={...empty,newEntries:[{...entry,quote:''},{...entry,confidence:0.5}]};
      f.engine.runLoreScribe(f.saveId);
      await fillText(f);
      payload=empty;
      f.engine.runLoreScribe(f.saveId);
      await fillText(f);
      expect(f.engine.dynamicLore(f.saveId)).toEqual({entries:[],overlays:[]});
      const records=f.raw(db=>db.all("SELECT status,input_json,output_json FROM agent_tasks WHERE role='lore_scribe'"));
      expect(records).toHaveLength(3);
      expect(records.every(r=>r.status==='done')).toBe(true);
      expect(JSON.stringify(records)).not.toMatch(/绝对密语|secretHint|content_secret|op\.why|禁止保存/);
    }finally{f.close();}
  });
  it('keeps a disabled pool quiet, preserves independent switches and allows a manual fill when auto-fill is off',async()=>{
    const f=c5({config:{scribe:{enabled:false}},stub(call,base){return call.role==='lore_scribe'?{json:newLamp}:base;}});
    try {
      const e=f.engine,id=f.saveId;
      const one=await say(e,id);
      await f.clock.elapse(1000);
      expect(()=>e.runLoreScribe(id)).toThrow();
      expect(e.memoryTasks(id).disabled).toEqual(expect.arrayContaining(['extractor','lore_scribe']));
      f.config({scribe:{enabled:true,autoFillTables:false,autoFillLore:false,maxParallel:1}});
      const two=await say(e,id);
      await f.clock.elapse(2000);
      expect(f.calls.filter(c=>['extractor','lore_scribe'].includes(c.role))).toHaveLength(0);
      const app=f.http(),base='/api/saves/'+id;
      const patch=await decoded(await app.request('/api/settings/concurrency',json('PUT',{scribe:{maxParallel:3}})),
        'PUT /api/settings/concurrency');
      expect(patch.scribe).toEqual({enabled:true,maxParallel:3,autoFillTables:false,autoFillLore:false});
      expect((await decoded(await app.request(base+'/lore-scribe/run',{method:'POST'}),'POST /api/saves/:id/lore-scribe/run')).nodeId).toBe(two.nodeId);
      await fillText(f);
      expect(f.calls.filter(c=>c.role==='lore_scribe')).toHaveLength(1);
      e.hide(one.nodeId,true);
      expect(()=>e.runLoreScribe(id,one.nodeId)).toThrow();
      f.config({roleTuning:{lore_scribe:{enabled:false}}});
      expect(()=>e.runLoreScribe(id,two.nodeId)).toThrow();
    }finally{f.close();}
  });
  it('isolates a full ordinary pool, runs both scribes, and lets a slow scribe outlive the next foreground turn',async()=>{
    const slow=deferred(),background=deferred(),table=deferred();
    let extracting=false;
    const f=c5({config:{concurrency:{backgroundMaxParallel:1},scribe:{maxParallel:2},ambient:{enabled:false}},
      async extractor(){extracting=true;await table.promise;return {};},
      async stub(call,base){
        if(call.role==='npc_life')await background.promise;
        if(call.role==='lore_scribe')await slow.promise;
        return base;
      }});
    try {
      const id=f.saveId,e=f.engine;
      f.addActivity(npcId,'actor');
      e.beginOnline(id);
      await spin();
      expect(f.calls.some(c=>c.role==='npc_life')).toBe(true);
      await say(e,id);
      await f.clock.elapse(800);
      expect(extracting).toBe(true);
      expect(e.memoryTasks(id).scribePool).toMatchObject({running:2,queued:0});
      table.resolve();
      await spin();
      await say(e,id,'给你再添些茶。');
      expect(f.calls.filter(c=>c.role==='narrator')).toHaveLength(2);
      expect(f.calls.filter(c=>c.role==='lore_scribe')).toHaveLength(2);
      expect(f.calls.find(c=>c.role==='npc_life')?.signal?.aborted).toBe(false);
    }finally{slow.resolve();background.resolve();table.resolve();f.close();}
  });
  it('preempts optional lore at one slot, retries failure and never changes a sibling branch',async()=>{
    const slow=deferred();
    let attempts=0,extracted=0;
    const f=c5({config:{scribe:{maxParallel:1}},extractor(){extracted++;return {};},async stub(call,base){
      if(call.role==='narrator')return {text:baseText};
      if(call.role!=='lore_scribe')return base;
      attempts++;
      if(attempts===1)await slow.promise;
      if(attempts===2)throw new RouterError('retryable');
      return {json:newLamp};
    }});
    try {
      const id=f.saveId,e=f.engine;
      const t=await say(e,id);
      await spin();
      const first=f.calls.find(c=>c.role==='lore_scribe')!;
      const current=e.runLoreScribe(id,t.nodeId);
      expect(current.taskId).toBe(first.taskId);
      await f.clock.elapse(800);
      await fillText(f);
      expect(first.signal?.aborted).toBe(true);
      expect(extracted).toBe(1);
      expect(e.memoryTasks(id).tasks).toContainEqual(expect.objectContaining({id:current.taskId,status:'failed',retryable:true}));
      e.retryMemory(id,current.taskId);
      await fillText(f);
      expect(e.dynamicLore(id).entries).toHaveLength(1);
      const swipe=await finished(e,e.swipe(t.nodeId));
      expect(()=>e.runLoreScribe(id,swipe)).toThrow();
      f.config({scribe:{autoFillLore:false}});
      e.select(swipe);
      expect(e.dynamicLore(id).entries).toEqual([]);
      slow.resolve();await spin();
      expect(e.dynamicLore(id).entries).toEqual([]);
      e.select(t.nodeId);
      expect(e.dynamicLore(id).entries).toHaveLength(1);
    }finally{slow.resolve();f.close();}
  });
});


it('reserves independent HTTP slots on the same channel, follows family bindings and reloads direct overrides',async()=>{
  const blocked=deferred(),requests:string[]=[];
  const channel={id:'only',kind:'openai_compat' as const,baseUrl:'https://offline.invalid/v1',maxConcurrent:1,minDispatchGapMs:0};
  const binding=(model:string)=>({channel:'only',model,fallback:[]});
  const router=new ModelRouter({channels:[channel],caps,defaults:binding('front'),families:{memory:binding('memory')},
    roles:{lore_scribe:binding('fast')},scribe:{maxParallel:2},async fetch(_url,init){
      const body=JSON.parse(String(init.body));
      requests.push(body.model);
      if(body.model!=='front')await blocked.promise;
      return openaiJson('已收到');
    }});
  const call=(role:ModelCall['role'])=>router.call({...textCall,role,stream:false,priority:ROLE_SPECS[role].priority,maxOutputTokens:undefined});
  const first=call('lore_scribe'),second=call('extractor');
  try {
    await settle();
    expect(requests.sort()).toEqual(['fast','memory']);
    expect((await call('narrator')).text).toBe('已收到');
    router.updateSettings({roles:{}});
    expect(router.resolveRole('lore_scribe').source).toBe('family');
    router.updateSettings({families:{}});
    expect(router.resolveRole('lore_scribe').source).toBe('default');
  }finally{blocked.resolve();await Promise.all([first,second]);}
});


it('reuses the frozen manuscript on a swipe without reusing a cleared limit from its inspector',async()=>{
  const f=c5({config:{context:{roles:{narrator:{maxOutputTokens:937}}}},extractor:()=>({})});
  try {
    const turn=await say(f.engine,f.saveId);
    const before=f.calls.find(c=>c.role==='narrator')!;
    expect(before.maxOutputTokens).toBe(937);
    const updated=await decoded(await f.http().request('/api/settings/context',json('PUT',{context:{roles:{narrator:{maxOutputTokens:null}}}})),
      'PUT /api/settings/context');
    expect(updated.context.roles.narrator?.maxOutputTokens).toBeUndefined();
    await finished(f.engine,f.engine.swipe(turn.nodeId));
    const after=f.calls.findLast(c=>c.role==='narrator')!;
    expect(after.messages).toEqual(before.messages);
    expect(after.maxOutputTokens).toBeUndefined();
  }finally{f.close();}
});

it('drains only selected table writes across a year even with the only global slot occupied by a different save',async()=>{
  const pending=deferred(),table=deferred();
  const extracted:string[]=[];
  const f=s5({async extractor(job){
    extracted.push(job.saveId);
    await table.promise;
    return {deltas:[{op:'location.move',target:'player',to:'loc.testing.grove'}]};
  },async script(call){
    if(call.role==='lore_scribe'){await pending.promise;return {...textResult(''),json:empty};}
    return textResult(defaultAnswer);
  },seasonPlugin:{steps:[{id:'year',run:()=>({chronicle:[{title:'岁末',text:'船已靠岸。'}]})}]}});
  try {
    writeLocalConfig({configVersion:2,scribe:{maxParallel:1}},f.temp.path);
    const e=f.engine,a=f.save(),b=f.save();
    await say(e,a);
    const other=await say(e,b);
    await spin();
    expect(f.sent.filter(c=>c.role==='lore_scribe')).toHaveLength(1);
    expect(e.memoryTasks(b).scribePool.queued).toBe(1);
    const year=e.advanceYear(b);
    await spin();
    expect(extracted).toEqual([b]);
    expect(e.getNode(other.nodeId).sealed).toBe(false);
    table.resolve();
    const job=await year;
    if('locked' in job)throw new Error(job.reason);
    expect(await e.waitForSeasonJob(b,job.jobId)).toBe('committed');
    expect(e.state(b).player.locationId).toBe('loc.testing.grove');
    expect(f.sent.find(c=>c.role==='lore_scribe')?.signal?.aborted).toBe(true);
    expect(extracted).toEqual([b]);
  } finally {pending.resolve();table.resolve();f.cleanup();}
});

it('rejects an old content version and a hidden pending response without ever materializing its proposed lore',async()=>{
  const wait=deferred();
  const f=c5({extractor:()=>({}),async stub(call,base){
    if(call.role==='narrator')return {text:baseText};
    if(call.role!=='lore_scribe')return base;
    await wait.promise;return {json:newLamp};
  }});
  try {
    const t=await say(f.engine,f.saveId);
    await f.engine.edit(t.nodeId,'另一本账册仍放在柜台上。');
    await spin();
    expect(f.calls.filter(c=>c.role==='lore_scribe')).toHaveLength(2);
    f.engine.hide(t.nodeId,true);
    wait.resolve();
    await fillText(f);
    expect(f.engine.dynamicLore(f.saveId).entries).toEqual([]);
    expect(f.raw(db=>db.get("SELECT count(*) AS n FROM state_deltas WHERE op='lore.create'")?.n)).toBe(0);
  }finally{wait.resolve();f.close();}
});


it.each(['schema','tools'] as const)('honors the scribe structured preference on an actual %s request and strips empty patch fields',async preference=>{
  const edits={...empty,updateEntries:[{loreId:'dyn.dongcang.green-lamp',quote,confidence:0.8,
    patch:{title:null,summary_compact:null,keys:null,content_core:'灯还在。'}}]};
  const fetch=vi.fn(async(_url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body));
    if(preference==='tools')return Response.json({choices:[{message:{tool_calls:[{function:{
      name:body.tools[0].function.name,arguments:JSON.stringify(edits),
    }}]},finish_reason:'tool_calls'}]});
    return modelJson(edits);
  });
  const router=new ModelRouter({fetch,caps:new CapsStore({overrideFile:false}),channels:[{
    id:'scribe',kind:'openai_compat',baseUrl:targets.openai_compat.baseUrl!,minDispatchGapMs:0,
  }],families:{memory:{channel:'scribe',model:targets.openai_compat.model,fallback:[]}}});
  const result=await router.call({role:'lore_scribe',stream:false,messages:textCall.messages,priority:1,
    structuredModePreference:preference,output:{type:'json',name:'lore_scribe_proposal',schema:LoreScribeProposalSchema}});
  expect(result.structuredMode).toBe(preference);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(result.json?.updateEntries[0]?.patch).toEqual({content_core:'灯还在。'});
  const body=JSON.parse(String(fetch.mock.calls[0]![1].body));
  expect(body.max_tokens??body.max_completion_tokens).toBeUndefined();
  const schema=preference==='tools'?body.tools[0].function.parameters:body.response_format.json_schema.schema;
  if(preference==='schema')expect(JSON.stringify(schema)).not.toContain('"default":');
  expect(schema.required).toEqual(['newEntries','updateEntries','overlays']);
  const patch=schema.properties.updateEntries.items.anyOf[0].properties.patch;
  expect(patch.required).toEqual(Object.keys(patch.properties));
});

it('reports an upstream failure using only a route pattern and the public error catalog',async()=>{
  const f=fixtureWorld();
  const marker='fixture-private-token';
  writeLocalConfig({configVersion:2,channels:[{id:'test',kind:'openai_compat',models:['gpt-4o-mini'],
    apiKey:marker,baseUrl:'https://mock.invalid/v1'}]},f.path);
  const runtime=createRuntime({dataDirectory:f.path,fetch:async()=>Response.json({error:{message:'authorization '+marker}},{status:401})});
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  try{
    const response=await runtime.app.request('/api/channels/test/probe?apiKey='+marker,{method:'POST',headers:{authorization:marker}});
    expect(response.status).toBe(502);
    expect(log).toHaveBeenCalledWith('[api]','POST','/api/channels/:id/probe',502,'UPSTREAM_AUTH',expect.any(String));
    expect(JSON.stringify(log.mock.calls)+await response.text()).not.toMatch(/apiKey|authorization|fixture-private-token/iu);
  }finally{runtime.close();f.cleanup();}
});


it('recalls a newly named actor on the next turn and creates state only when the extractor confirms arrival',async()=>{
  const person='dyn.dongcang.zhao';
  const first='船家说赵拾明天才到。';
  let n=0;
  const f=c5({extractor:()=>++n===1?{}:{deltas:[
    {op:'scene.shift',enter:[person]},
    {op:'relation.step',a:'player',b:person,dir:1,why:'已相识'},
  ]},stub(call,base){
    if(call.role==='narrator')return {text:n?'赵拾踏进茶棚，和你报了姓名。':first};
    if(call.role==='lore_scribe' && !n)return {json:{...empty,newEntries:[{...entry,idHint:'zhao',category:'npc_archetype',
      title:'赵拾',summary_compact:'船家认识的过客。',keys:['赵拾'],content_core:'在渡口做工。',quote:first}]}};
    return base;
  }});
  try {
    const e=f.engine,id=f.saveId;
    await say(e,id);await f.clock.elapse(810);
    expect(e.dynamicLore(id).entries[0]?.id).toBe(person);
    expect(e.state(id).scene.npcIds).not.toContain(person);
    f.calls.length=0;
    await say(e,id,'我到茶棚问赵拾。');await f.clock.elapse(810);
    expect(f.calls.some(c=>c.role==='probe.lore' && prompt(c).includes(person))).toBe(true);
    expect(e.state(id).scene.npcIds).toContain(person);
    expect(e.state(id).relations.some(r=>[r.a,r.b].includes(person))).toBe(true);
    e.editDynamicLore(id,person,{title:'赵拾一'});
    expect(f.raw(db=>db.get('SELECT name FROM entities WHERE id=?',person)?.name)).toBe('赵拾一');
    f.restart();
    expect(f.engine.state(id).scene.npcIds).toContain(person);
  }finally{f.close();}
});

it('resumes the same durable lore task after a lost lease and commits exactly once',async()=>{
  let calls=0;
  const wait=deferred();
  const f=c5({extractor:()=>({}),async stub(call,base){
    if(call.role==='narrator')return {text:baseText};
    if(call.role!=='lore_scribe')return base;
    if(++calls===1)await wait.promise;
    return {json:newLamp};
  }});
  try{
    await say(f.engine,f.saveId);await spin();
    const before=f.calls.find(c=>c.role==='lore_scribe')!.taskId;
    f.clock.set(f.clock.now()+120_001);
    f.restart();await fillText(f);
    wait.resolve();await spin();
    expect(f.calls.filter(c=>c.role==='lore_scribe').map(c=>c.taskId)).toEqual([before,before]);
    expect(f.engine.dynamicLore(f.saveId).entries).toHaveLength(1);
    expect(f.raw(db=>db.all("SELECT id,status,attempts FROM agent_tasks WHERE kind='lore_scribe'")))
      .toEqual([{id:before,status:'done',attempts:2}]);
  }finally{wait.resolve();f.close();}
});


it.each(['edit','delete'] as const)('discards delayed model changes after a player %s without reverting the manual change',async action=>{
  const slow=deferred(),started=deferred();
  let calls=0;
  const key='dyn.dongcang.green-lamp';
  const f=c5({extractor:()=>({}),async stub(call,base){
    if(call.role==='narrator')return {text:baseText};
    if(call.role!=='lore_scribe')return base;
    if(++calls===1)return {json:newLamp};
    started.resolve();await slow.promise;
    return {json:{...empty,updateEntries:[{loreId:key,quote,confidence:0.99,patch:{content_core:'迟到的结果'}}]}};
  }});
  try{
    const e=f.engine,id=f.saveId;
    await say(e,id);await fillText(f);
    e.runLoreScribe(id);await started.promise;
    if(action==='edit')e.editDynamicLore(id,key,{content_core:'手写的结果'});
    else e.deleteDynamicLore(id,key);
    slow.resolve();await fillText(f);
    const expected=action==='edit'?['手写的结果']:[];
    expect(e.dynamicLore(id).entries.map(entry=>entry.content_core)).toEqual(expected);
    f.restart();
    expect(f.engine.dynamicLore(id).entries.map(entry=>entry.content_core)).toEqual(expected);
  } finally{slow.resolve();f.close();}
});

it('opens stock legacy limits on read, respects re-entered numbers and keeps deliberate custom windows',()=>{
  const f=c5();
  try {
    const e=f.engine,id=f.saveId;
    const old={...DEFAULT_CONTEXT_PREFERENCES,dailySummaryBudget:1200,maxDailySummaries:4,crisisBudget:480};
    f.raw(db=>db.run('INSERT OR REPLACE INTO context_preferences(save_id,preferences_json) VALUES (?,?)',id,JSON.stringify(old)));
    const prior=e.contextManagement(id);
    expect(prior.preferences).toEqual(DEFAULT_CONTEXT_PREFERENCES);
    e.patchContextManagement(id,{...old,expectedRevision:prior.revision,expectedHeadNodeId:prior.headNodeId});
    expect(e.contextManagement(id).preferences).toEqual(old);
    f.restart();
    expect(f.engine.contextManagement(id).preferences).toEqual(old);
  }finally{f.close();}
});


it('keeps a relevant 26K episode intact in probe.memory while ignoring a third party',async()=>{
  const f=openFixture();
  try {
    const deps={lore:f.view,cleaner:defaultCleaner(),z1Core:'只写公开记录。'};
    const episode='灯'.repeat(26_000)+'最后一页';
    const snap=makeSnap(f.index.revision,{memory:{episodes:[
      {owner:'player',text:episode,nodeId:null},{owner:'absent',text:'旁人的远事',nodeId:null},
    ]}});
    const input='旧事从何说起？',req=makeReq(snap,input);
    const sent:ModelCall[]=[];
    await probeMemory({prepared:{req,snap,deps},input,config:ContextConfigSchema.parse({}),recent:[],actors:[],
      evidence:{actorPlans:new Map(),news:[],localNews:[],jade:[]}},
    {router:{async call<T>(call:ModelCall<T>){
      sent.push(call);
      return {json:{callbacks:[],continuity:[]} as T,text:'',stopReason:'end',usage:textResult('').usage};
    }},signal:new AbortController().signal,taskId:'probe.qa',onWindow(){},onViolation(){throw Error('scope violation');}});
    expect(sent).toHaveLength(1);
    expect(prompt(sent[0]!)).toContain(episode);
    expect(prompt(sent[0]!)).not.toContain('旁人的远事');
    expect(sent[0]?.maxOutputTokens).toBeUndefined();
  }finally{f.close();}
});

it('rejects an otherwise usable opening with a protected phrase and exposes only the sanitized fallback reason',async()=>{
  const f=c5({stub(call,base){return call.role==='narrator'?{text:defaultAnswer+'暗舵绝对密语。'}:base;}});
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  try{
    const result=await decoded(await f.http().request('/api/saves/'+f.saveId+'/opening',json('POST',{mode:'llm'})),
      'POST /api/saves/:id/opening');
    expect(result).toMatchObject({effectiveMode:'curated',fallbackReason:'leaked'});
    expect(warn).toHaveBeenCalledWith('[opening] fallback to curated',expect.objectContaining({reasons:['leaked']}));
    expect(JSON.stringify([result,warn.mock.calls])).not.toContain('暗舵绝对密语');
  }finally{f.close();}
});
