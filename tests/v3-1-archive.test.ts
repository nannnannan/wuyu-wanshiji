import { expect, it, vi } from 'vitest';
import { DEFAULT_NARRATIVE_PRESET as defaults, NarrativePresetConfigSchema, OFFSTAGE_LABEL } from '../packages/shared/src/index.ts';
import { createRuntime } from '../apps/server/src/api/index.ts';
import { readMemory } from '../apps/server/src/domain/memory/index.ts';
import { npcId, privateText, stamp } from './helpers.ts';
import { decoded, json, rejected } from './s6-fixture.ts';
import { actorSecret, c5, prompt } from './c5-fixture.ts';
import { finished, s5, say, defaultAnswer, textResult } from './s5-fixture.ts';

const config=(value:unknown)=>NarrativePresetConfigSchema.parse(value);
const witness={headline:'在旧渡相约',summary:'兰舟在渡口留了一封短信，询问归舟能否赶在午后回来。'.repeat(4),
  keyQuote:'茶盏',witnesses:[npcId,'npc.unseen'],unsettled:'尚未答复',userActionDigest:'留信'};
it.each([false,true])('normalizes witnessed beats without smuggling unsupported witnesses, long=%s',async long=>{
  const f=s5({script:call=>call.role==='extractor'?{...textResult(''),json:{memory:{sceneBeat:witness}}}:textResult(defaultAnswer)});
  try{
    const id=f.save();
    await say(f.engine,id,'留信'+'𠮷'.repeat(long?119:118));
    await f.clock.elapse(900);
    const row=f.raw(id,db=>db.get("SELECT output_json FROM agent_tasks WHERE role='extractor'")!);
    const result=JSON.parse(String(row.output_json));
    expect(result.sceneBeat).toEqual({headline:witness.headline,summary:witness.summary,keyQuote:'茶盏',witnesses:[npcId],
      unsettled:'尚未答复',...(long?{userActionDigest:'留信'}:{})});
    expect(result.memory.summaries[0].text).toContain('亲见者：'+npcId);
    expect(result.memory.summaries[0].text).not.toContain('npc.unseen');
    const promptText=prompt(f.sent.find(c=>c.role==='extractor')!);
    expect(promptText.includes('userActionDigest')).toBe(long);
    const day=await f.engine.generateDailySummary(id);
    expect(day.summaryText).toContain('亲见者有兰舟');
    expect(day.summaryText).toContain('尚未答复');
    expect(day.summaryText.includes('来意摘要：留信')).toBe(long);
  }finally{f.cleanup();}
});

it('normalizes a legacy string, isolates malformed beats and obeys the independent digest and beat switches',async()=>{
  let beat:unknown='𠮷'.repeat(26);
  const f=s5({script:call=>call.role==='extractor'?{...textResult(''),json:{memory:{sceneBeat:beat,
    episodes:[{owner:npcId,text:'桥头等信。',importance:5}]}}}:textResult(defaultAnswer)});
  try{
    const e=f.engine,id=f.save();
    async function extract(){
      await say(e,id,'留信'+'日'.repeat(150));
      await f.clock.elapse(900);
      return f.raw(id,db=>JSON.parse(String(db.get("SELECT output_json FROM agent_tasks WHERE role='extractor' ORDER BY rowid DESC")!.output_json)));
    }
    const old=await extract();
    expect(old.sceneBeat).toMatchObject({headline:'𠮷'.repeat(25),summary:beat,witnesses:[npcId]});
    expect(old.memory.summaries[0].text).toBe(beat);
    beat={...witness,summary:'太短'};
    const bad=await extract();
    expect(bad.sceneBeat).toBeUndefined();
    expect(bad.memory.episodes[0].text).toBe('桥头等信。');
    e.patchPresets(id,{expectedRevision:0,expectedHeadNodeId:e.save(id).activeHead!,
      config:config({summary:{structuredSceneBeat:false,longInputDigest:false}})});
    beat=witness;
    const off=await extract();
    expect(off.sceneBeat).toBeUndefined();
    expect(off.userActionDigest).toBeUndefined();
    expect(off.memory.summaries).toBeUndefined();
  }finally{f.cleanup();}
});

it('uses only branch-confirmed delivered letters and separates marked cuts from subsequent scene knowledge',async()=>{
  const outside='西岸货栈已经落锁。';
  const f=c5({extractor:()=>({}),stub(call,base){
    if(call.role==='steward.scene')return {json:{sensory:'雨声',weather:'',crowd:outside,rumors:[outside],offstage:[outside,'暗舵绝对密语']}};
    if(call.role==='memory_compactor')return {json:{summaryText:'兰舟在渡口等归舟。'}};
    return base;
  }});
  try{
    const {engine:e,saveId:id}=f;
    const first=await say(e,id);
    await f.clock.elapse(900);
    e.queueJade(id,{sender:npcId,threadId:'one',content:'船家约在西桥。'});
    e.queueJade(id,{sender:npcId,threadId:'one',content:'未送达的旧信。',deliverAfterOnlineMin:90});
    e.beginOnline(id);
    e.endOnline(id);
    const initial=await e.generateDailySummary(id);
    expect(initial.summaryText).toContain('船家约在西桥');
    expect(JSON.stringify(initial)).not.toMatch(/未送达的旧信|西岸货栈|暗舵绝对密语/u);
    for(const title of ['1. 覆盖与缺口','2. 脉络与因果','3. 人物与知情边界','4. 未结线索与约定','5. 定格现场与延续约定'])expect(initial.summaryText).toContain(title);
    expect([...initial.summaryText].length).toBeLessThanOrEqual(400);
    const head=first.nodeId;
    e.patchPresets(id,{expectedHeadNodeId:head,expectedRevision:0,config:config({summary:{offstageSliceEnabled:true}})});
    const stampFor=(revision:number)=>({expectedHeadNodeId:head,expectedRevision:revision,expectedSummaryId:initial.id});
    const refined=await e.generateDailySummary(id,{...stampFor(initial.revision),mode:'llm',granularity:'detailed'});
    expect(refined.generationMode).toBe('llm');
    expect(refined.summaryText).toContain(OFFSTAGE_LABEL+outside);
    expect(JSON.stringify(refined)).not.toContain('暗舵绝对密语');
    const call=f.calls.findLast(c=>c.role==='memory_compactor')!;
    expect(prompt(call)).toContain('详记相关经过和原话');
    expect(prompt(call)).toContain('船家约在西桥');
    expect(prompt(call)).not.toContain(outside);
    expect(e.dailyVersions(id,initial.id)[0]?.generationMode).toBe('deterministic');
    const compact=await e.generateDailySummary(id,{...stampFor(refined.revision),mode:'llm'});
    expect(prompt(f.calls.findLast(c=>c.role==='memory_compactor')!)).toContain('简记关键转折');
    e.patchPresets(id,{expectedHeadNodeId:head,expectedRevision:1,config:config({summary:{includeConfirmedJade:false}})});
    const quiet=await e.generateDailySummary(id,stampFor(compact.revision));
    expect(quiet.summaryText).not.toContain('西桥');
    expect(prompt(f.calls.find(c=>c.role==='narrator')!)).not.toContain(outside);
    e.patchPresets(id,{expectedHeadNodeId:head,expectedRevision:2,config:defaults});
    e.switchBranch(id,f.root);
    expect(e.listJade(id).some(letter=>letter.status==='delivered')).toBe(true);
    const alternate=await e.assembleCompanion(id,{npcId,threadId:'one'});
    expect(JSON.stringify(alternate.messages)).not.toContain('船家约在西桥');
    const sibling=await e.generateDailySummary(id);
    expect(sibling.summaryText).not.toContain('西桥');
    expect(()=>e.dailyVersions(id,initial.id)).toThrow();
  }finally{f.close();}
});

it('returns safe version conflicts for preferences, NPC notes and rollback and retains exactly three manuscripts',async()=>{
  const f=s5({extractor:()=>({})});
  const id=f.save('sandbox'),turn=await say(f.engine,id);
  await f.clock.elapse(900);
  f.engine.close();
  const fetch=vi.fn(async()=>{throw new Error('unexpected network');});
  const rt=createRuntime({dataDirectory:f.temp.path,clock:f.clock,fetch,dev:false,timeZone:'Asia/Shanghai'});
  const base='/api/saves/'+id,head=turn.nodeId;
  const send=(path:string,method='GET',body?:unknown)=>rt.app.request(base+path,body===undefined?{method}:json(method,body));
  const guard=(expectedRevision:number)=>({expectedRevision,expectedHeadNodeId:head});
  try{
    const initial=await decoded(await send('/presets'),'GET /api/saves/:id/presets');
    expect(initial).toEqual({headNodeId:head,revision:0,config:defaults,patches:[]});
    const patch={...guard(0),config:config({pov:'second'})};
    const jobs=await Promise.all([send('/presets','PATCH',patch),send('/presets','PATCH',patch)]);
    expect(jobs.map(r=>r.status).sort()).toEqual([200,409]);
    const stale=await rejected(jobs.find(r=>!r.ok)!,409,'CONFLICT');
    expect(stale.latest).toMatchObject({revision:1,preset:patch.config});
    const npc='/npc-patches/'+npcId;
    await rejected(await send(npc,'PUT',{...guard(1),note:'𠮷'.repeat(151)}),400,'INVALID_REQUEST');
    await rejected(await send('/npc-patches/unknown','PUT',{...guard(1),note:'越界'}),400,'INVALID_REQUEST');
    const note='仍唤旧称。';
    const update={...guard(1),note};
    const correct=await decoded(await send(npc,'PUT',update),'PUT /api/saves/:id/npc-patches/:npcId');
    expect(correct.patches[0]).toMatchObject({npcId,note});
    const conflict=await rejected(await send(npc,'PUT',update),409,'CONFLICT');
    expect(conflict.latest?.patches).toEqual(correct.patches);
    const managed=await decoded(await send('/context-management','PATCH',{...guard(2),maxDailySummaries:0,
      schedule:{preserveRecentFloors:6,autoCompactInterval:9,entryCooldownRounds:0,structuredSceneBeat:false,memoryPerCharMin:1,memoryPerCharMax:2}}),
    'PATCH /api/saves/:id/context-management');
    expect(managed).toMatchObject({revision:3,preset:{pov:'second',summary:{preserveRecentFloors:6,entryCooldownRounds:0}},preferences:{maxDailySummaries:0}});
    const cleared=await decoded(await send(npc,'PUT',{...guard(3),note:''}),'PUT /api/saves/:id/npc-patches/:npcId');
    expect(cleared.patches).toHaveLength(0);
    const day=await rt.engine.generateDailySummary(id);
    const url='/daily-summaries/'+day.id;
    let latest=day;
    for(let i=1;i<=5;i++)latest=rt.engine.patchDailySummary(id,day.id,{...guard(latest.revision),summaryText:'第'+i+'稿'});
    const versions=await decoded(await send(url+'/versions'),'GET /api/saves/:id/daily-summaries/:summaryId/versions');
    expect(versions.map(v=>v.summaryText)).toEqual(['第4稿','第3稿','第2稿']);
    expect(versions.every(v=>v.generationMode==='manual')).toBe(true);
    const rewind={...guard(latest.revision),versionId:versions[1]!.versionId};
    const restored=await decoded(await send(url+'/restore','POST',rewind),'POST /api/saves/:id/daily-summaries/:summaryId/restore');
    expect(restored).toMatchObject({summaryText:'第3稿',revision:latest.revision+1,editedByUser:true});
    expect(rt.engine.dailyVersions(id,day.id).map(v=>v.summaryText)).toEqual(['第5稿','第4稿','第3稿']);
    await rejected(await send(url+'/restore','POST',rewind),409,'CONFLICT');
    rt.engine.hide(turn.nodeId,true);
    expect(rt.engine.dailyVersions(id,day.id)).toEqual([]);
    await rejected(await send(url+'/restore','POST',{...rewind,...guard(restored.revision+1)}),409,'CONFLICT');
    expect(fetch).not.toHaveBeenCalled();
  }finally{rt.close();f.cleanup();}
});

it('lists sanitized task results, requeues a failed extractor once and returns only known memories and public relationship stages',async()=>{
  let failed=true;
  const f=c5({extractor:()=>{
    if(failed)throw new Error('exception-body-bearing-token');
    return {deltas:[{op:'relation.step',a:'player',b:npcId,dir:1,why:'private-step'},
      {op:'pact.open',id:'one',kind:'promise',summary:'相约旧渡',counterparty:npcId}],
      memory:{episodes:[{owner:npcId,text:'湖畔烹茶',importance:6}],facts:[{subject:npcId,predicate:'曾在',object:'旧渡'}]}};
  }});
  try{
    const {engine:e,saveId:id}=f;
    const first=await say(e,id);
    await f.clock.elapse(950);
    const app=f.http(),url='/api/saves/'+id;
    const queue=async()=>decoded(await app.request(url+'/memory-tasks'),'GET /api/saves/:id/memory-tasks');
    const tasks=await queue();
    expect(tasks.tasks[0]).toMatchObject({kind:'extractor',status:'failed',retryable:true,attempts:1});
    expect(JSON.stringify(tasks)).not.toMatch(/exception-body-bearing-token|private-step|input_json|output_json|notes|why/u);
    failed=false;
    const task=tasks.tasks[0]!;
    await decoded(await app.request(url+'/memory-tasks/'+task.id+'/retry',{method:'POST'}),'POST /api/saves/:id/memory-tasks/:taskId/retry');
    expect(()=>e.retryMemory(id,task.id)).toThrow();
    await f.clock.elapse(1000);
    expect((await queue()).tasks[0]).toMatchObject({kind:'extractor',status:'done'});
    f.raw(db=>{
      const insert=db.prepare('INSERT INTO memory_episodes(owner,node_id,season_index,text,importance,created_at) VALUES (?,?,0,?,5,?)');
      for(const text of [actorSecret(npcId),'暗舵绝对密语。','content_secret','secretHint','op.why','notes','moodNote','authorization:private'])insert.run(npcId,first.nodeId,text,stamp);
    });
    const cast=await decoded(await app.request(url+'/cast-memory'),'GET /api/saves/:id/cast-memory');
    expect(cast.members[0]).toMatchObject({npcId,episodes:['湖畔烹茶'],facts:['曾在 · 旧渡'],promises:['相约旧渡'],stage:'acquainted',memoryCount:3});
    expect(JSON.stringify(cast)).not.toMatch(/暗舵绝对密语|content_secret|secretHint|private-step|notes|why|moodNote|authorization/u);
    expect(JSON.stringify(cast)).not.toContain(privateText);
    e.hide(first.nodeId,true);
    expect(e.castMemory(id).members[0]?.episodes).toEqual([]);
    f.config({roleTuning:{memory_compactor:{enabled:false}}});
    expect((await queue()).disabled).toEqual(['memory_compactor']);
  }finally{f.close();}
});

it('takes the configured number of per-character episodes without inventing a missing quota',()=>{
  const f=c5();
  try{
    for(let i=0;i<9;i++)f.addEpisode(npcId);
    const episodes=f.raw(db=>readMemory(db,[{id:f.root}],0,{actorIds:[npcId],actorRecall:{min:2,max:3,groups:[[npcId]]}}).episodes);
    expect(episodes).toHaveLength(3);
  }finally{f.close();}
});

it('uses the saved interval and recent-turn reservation for the actual compaction request',async()=>{
  const f=c5({extractor:()=>({})});
  try{
    const {engine:e,saveId:id}=f;
    e.patchPresets(id,{expectedHeadNodeId:f.root,expectedRevision:0,
      config:config({summary:{preserveRecentFloors:5,autoCompactInterval:7,granularity:'detailed'}})});
    const calls=()=>f.calls.filter(c=>c.role==='memory_compactor');
    for(let n=1;n<=7;n++){
      await say(e,id,'第'+n+'次约在码头。');
      await f.clock.elapse(900);
      if(n<7)expect(calls()).toHaveLength(0);
    }
    expect(calls()).toHaveLength(1);
    const text=prompt(calls()[0]!);
    expect(text).toContain('第2次约在码头');
    expect(text).not.toMatch(/第[3-7]次约在码头/u);
    expect(text).toContain('详记相关经过和原话');
    expect(text).toContain('5. 定格现场与延续约定');
    expect(e.memoryTasks(id).tasks.some(t=>t.kind==='scene' && t.status==='done')).toBe(true);
  }finally{f.close();}
});

it('survives restart, scopes preset changes by save and respects an explicit frozen override on the swipe API',async()=>{
  const f=c5({extractor:()=>({})});
  try{
    const id=f.saveId;
    const other=f.engine.createSave({name:'夏至',mode:'sandbox',character:{originRegion:'dongcang',name:'凡客',
      obsession:'观日',talents:[],pastLifeRefs:[]}}).saveId;
    const first=await say(f.engine,id);
    await f.clock.elapse(900);
    const event=vi.fn();
    const release=f.engine.subscribeEvents(event);
    f.engine.patchPresets(id,{expectedRevision:0,expectedHeadNodeId:first.nodeId,patches:[{npcId,note:'不称师兄'}],
      config:config({pov:'second',generation:{swipeMode:'rebuild_latest'}})});
    await new Promise<void>(resolve=>setImmediate(resolve));
    expect(JSON.stringify(event.mock.calls)).toContain('summary_updated');
    expect(JSON.stringify(event.mock.calls)).not.toContain('不称师兄');
    release();
    f.restart();
    const e=f.engine;
    expect(e.presets(id).config.generation.swipeMode).toBe('rebuild_latest');
    expect(e.presets(other)).toMatchObject({revision:0,config:defaults,patches:[]});
    const app=f.http(),url='/api/nodes/'+first.nodeId+'/swipe';
    for (const override of [undefined,false,true]) {
      f.calls.length=0;
      const response=await decoded(await app.request(url,override===undefined?{method:'POST'}:json('POST',{rebuildContext:override})),
        'POST /api/nodes/:nodeId/swipe');
      await finished(e,response);
      const main=prompt(f.calls.findLast(c=>c.role==='narrator')!);
      expect(main.includes('第二人称')).toBe(override!==false);
      expect(main.includes('不称师兄')).toBe(override!==false);
      expect(f.calls.some(c=>c.role==='probe.memory')).toBe(override!==false);
    }
    await rejected(await app.request(url,json('POST',{rebuildContext:'yes'})),400,'INVALID_REQUEST');
  }finally{f.close();}
});

it('recognizes only newly delivered letters on a handwritten day, never a queued or unproved legacy message',async()=>{
  const f=s5({extractor:()=>({})});
  try{
    const id=f.save('sandbox'),e=f.engine;
    await say(e,id);await f.clock.elapse(900);
    e.beginOnline(id);
    e.queueJade(id,{threadId:'item',sender:npcId,content:'晨信。'});
    const initial=await e.generateDailySummary(id);
    e.patchDailySummary(id,initial.id,{expectedRevision:initial.revision,expectedHeadNodeId:initial.branchId,summaryText:'亲笔留灯。'});
    f.raw(id,db=>db.run(`INSERT INTO jade_messages(id,sender,thread_id,season_index,kind,content,status,created_at,delivered_at)
      VALUES ('legacy',?,'item',0,'npc_reply','无法核对来源的旧信','delivered',?,?)`,npcId,stamp,stamp));
    e.queueJade(id,{threadId:'item',sender:npcId,content:'暮信。'});
    e.endOnline(id);
    await f.clock.elapse(86400000);
    await say(e,id);
    const pending=e.listDailySummaries(id).find(d=>d.realDayKey===initial.realDayKey)!;
    expect(pending.summaryText).toBe('亲笔留灯。');
    expect(pending.pendingAuto?.text).toContain('暮信');
    expect(pending.pendingAuto?.text).not.toMatch(/晨信|旧信/u);
    await say(e,id);
    expect(e.listDailySummaries(id).find(d=>d.realDayKey===initial.realDayKey)?.pendingAuto?.text.match(/暮信/gu)).toHaveLength(1);
  }finally{f.cleanup();}
});

it('recovers silent co-presence from V8-style frozen briefs and clears a stale truncation hint after manual editing',async()=>{
  const f=c5({extractor:()=>({}),stub:(call,base)=>call.role==='narrator'?{...base,stopReason:'length'}:base});
  try{
    const first=await say(f.engine,f.saveId);
    await f.clock.elapse(900);
    f.raw(db=>db.run('UPDATE nodes SET present_npcs_json=NULL,speaker=NULL WHERE id=?',first.nodeId));
    f.restart();
    const e=f.engine;
    expect(e.getNode(first.nodeId).truncated).toBe(true);
    await e.edit(first.nodeId,'雨停了，茶还热着。');
    expect(e.getNode(first.nodeId).truncated).toBeUndefined();
    await say(e,f.saveId);
    const main=f.calls.findLast(c=>c.role==='narrator')!;
    expect(prompt(main)).toContain(npcId+' 距上次照面：方才');
    expect(JSON.stringify(e.getTree(f.saveId))).not.toMatch(/presentNpcIds|brief_gz/u);
  }finally{f.close();}
});
