import { expect, it } from 'vitest';
import { setImmediate as tick } from 'node:timers/promises';
import { join } from 'node:path';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import type { DailyEvidence } from '../apps/server/src/domain/memory/index.ts';
import { type DailySummary } from '../packages/shared/src/index.ts';
import { c5 } from './c5-fixture.ts';
import { npcId } from './helpers.ts';
import { defaultAnswer, deferred, plainItem, s5, say, textResult } from './s5-fixture.ts';

const refine = (s: DailySummary) => ({
  expectedSummaryId:s.id, expectedHeadNodeId:s.branchId, expectedRevision:s.revision, mode:'llm' as const,
});
const good='兰舟在渡口给归舟留灯。';
const task = (f: ReturnType<typeof s5>, id: string) =>
  f.raw(id,db=>db.get("SELECT id,status,attempts,error,input_json,output_json FROM agent_tasks WHERE kind='daily' ORDER BY rowid DESC LIMIT 1")!);

it('P1-11 · the compactor receives evidence, refuses altered people, items, direction, commitments and leakage, and can retry', async()=>{
  let candidate='',evidence: DailyEvidence|undefined;
  const f=s5({extractor:()=>({deltas:[
    {op:'pact.open',id:'bridge',counterparty:npcId,kind:'promise',summary:'秋分赴石桥之约'},
    {op:'item.add',target:'player',item:{id:plainItem,count:1},provenance:'从兰舟处获赠'},
  ]}),script(call){
    if(call.role!=='memory_compactor')return textResult(defaultAnswer);
    evidence=JSON.parse(call.messages.at(-1)!.text) as DailyEvidence;
    return {...textResult(''),json:{summaryText:candidate}};
  }});
  try {
    const world=openWritableDb(join(f.temp.path,'world_master.db'));
    try {world.run('UPDATE lore_secrets SET leak_terms=? WHERE entry_id=?',JSON.stringify(['禁读词甲']),npcId);}
    finally {world.close();}
    const e=f.engine,id=f.save('sandbox');
    e.patchCrisisConfig(id,{irregularEnabled:false});
    const t=await say(e,id);
    await f.clock.elapse(800);
    const offline=await e.generateDailySummary(id);
    expect(offline.summaryText).toContain('本次获得1件');
    expect(offline.summaryText).toContain('秋分赴石桥之约');
    const pact='与兰舟的承诺（未结）秋分赴石桥之约';
    const item='青竹剑，本次获得1件。';
    const valid=good+pact+item;
    let latest=offline;
    for(const [bad,why] of [
      [valid.replaceAll('兰舟','林舟'),'人名'],[valid.replace('获得1件','获得9件'),'数量'],
      [valid.replace('获得','交出'),'数量'],[valid.replace(pact,''),'承诺'],[valid.replace('未结','已履行'),'承诺'],
      [valid+'禁读词甲','公开内容'],[valid+'又收下九件。','物品'],
    ] as const) {
      candidate=bad;
      latest=await e.generateDailySummary(id,refine(latest));
      expect(latest).toMatchObject({refinementStatus:'fallback',generationMode:'deterministic',summaryText:offline.summaryText});
      expect(latest.refinementReason).toContain(why);
      expect(task(f,id)).toMatchObject({status:'failed',error:latest.refinementReason});
    }
    expect(evidence).toMatchObject({items:[{name:'青竹剑',direction:'获得',count:1}],names:expect.arrayContaining(['兰舟','归舟']),
      promises:[pact],sources:expect.arrayContaining([t.nodeId,t.userNodeId])});
    expect(JSON.stringify(evidence)).not.toMatch(/provenance|why|content_secret|secretHint|禁读词甲/u);
    candidate=valid;
    const failed=task(f,id);
    const retries=e.contextManagement(id).memoryFailures!;
    expect(retries).toMatchObject([{id:failed.id,summaryId:latest.id}]);
    expect(e.retryMemory(id,retries[0]!.id)).toEqual({ok:true});
    expect(()=>e.retryMemory(id,retries[0]!.id)).toThrow();
    await tick(); await tick();
    expect(task(f,id)).toMatchObject({id:failed.id,attempts:2,status:'done'});
    expect(e.contextManagement(id).memoryFailures).toEqual([]);
    expect(e.listDailySummaries(id)[0]).toMatchObject({generationMode:'llm',summaryText:valid});
    const applied=await e.generateDailySummary(id,refine(e.listDailySummaries(id)[0]!));
    expect(applied).toMatchObject({generationMode:'llm',summaryText:valid,refinementStatus:'applied'});
    expect(task(f,id).status).toBe('done');
  } finally {f.cleanup();}
});

it('P1-04 · edited spoiler-risk prose uses current cleaned sentences and never reuses the obsolete extraction text',async()=>{
  const f=c5({stub(call,base){
    return call.role==='narrator'?{text:'渡口留下旧脚印。暗舵绝对密语。'}:base;
  }});
  try {
    const e=f.engine,id=f.saveId;
    const t=await say(e,id,'走到旧渡。');
    expect(e.getNode(t.nodeId).taint).toBe('spoiler_risk');
    await e.edit(t.nodeId,'窗外响起新钟声。暗舵绝对密语。');
    const day=await e.generateDailySummary(id);
    expect(day.summaryText).toContain('新钟声');
    expect(JSON.stringify(day)).not.toMatch(/旧脚印|暗舵绝对密语/u);
    const row=f.raw(db=>db.get('SELECT accepted_text FROM response_effects WHERE node_id=?',t.nodeId));
    expect(row?.accepted_text).toContain('旧脚印');
    expect(row?.accepted_text).not.toContain('新钟声');
  } finally {f.close();}
});

it('P2-04/05 · durable running jobs resume on restart; a pin changes only the presentation version',async()=>{
  const gate=deferred(),entered=deferred();
  let calls=0;
  const f=s5({extractor:()=>({}),async script(call){
    if(call.role!=='memory_compactor')return textResult(defaultAnswer);
    if(++calls===1){entered.resolve();await gate.promise;}
    return {...textResult(''),json:{summaryText:good}};
  }});
  try {
    const id=f.save(),e=f.engine;
    await say(e,id);
    const pending=e.generateDailySummary(id,{mode:'llm'});
    await entered.promise;
    const day=e.listDailySummaries(id)[0]!;
    const before=task(f,id);
    expect(before).toMatchObject({status:'running',attempts:1});
    expect(JSON.parse(String(before.input_json))).toMatchObject({summaryId:day.id,contentRevision:day.contentRevision,
      fingerprint:day.sourceFingerprint});
    const pinned=e.patchDailySummary(id,day.id,{expectedHeadNodeId:day.branchId,expectedRevision:day.revision,pinned:true,priority:0});
    expect(pinned.revision).toBe(day.revision+1);
    expect(pinned.contentRevision).toBe(day.contentRevision);
    const resumed=f.reopen();
    await tick();
    await tick();
    const refined=resumed.listDailySummaries(id)[0]!;
    expect(refined).toMatchObject({id:day.id,pinned:true,priority:0,generationMode:'llm',summaryText:good});
    expect(refined.contentRevision).toBe(day.contentRevision!+1);
    expect(task(f,id)).toMatchObject({id:before.id,attempts:2,status:'done'});
    gate.resolve();
    await pending;
    expect(resumed.listDailySummaries(id)[0]).toEqual(refined);
    f.reopen();
    await tick();
    expect(calls).toBe(2);
  } finally {gate.resolve();f.cleanup();}
});

it('P2-05 · deleting a running draft never brings it back and records the deleted result',async()=>{
  const gate=deferred(),entered=deferred();
  const f=s5({async script(call){
    if(call.role!=='memory_compactor')return textResult(defaultAnswer);
    entered.resolve();await gate.promise;
    return {...textResult(''),json:{summaryText:good}};
  }});
  try {
    const id=f.save(),e=f.engine;
    await say(e,id);
    const pending=e.generateDailySummary(id,{mode:'llm'});
    await entered.promise;
    const day=e.listDailySummaries(id)[0]!;
    e.deleteDailySummary(id,day.id,{expectedRevision:day.revision,expectedHeadNodeId:day.branchId});
    gate.resolve();
    await expect(pending).rejects.toMatchObject({status:409});
    expect(e.listDailySummaries(id)).toEqual([]);
    expect(JSON.parse(String(task(f,id).output_json))).toEqual({status:'deleted'});
  } finally {gate.resolve();f.cleanup();}
});

it('P1-07 · 150 exchanges retain the opening promise and late questions despite ten clock advances',async()=>{
  let turn=0;
  const f=s5({extractor:()=>({deltas:++turn>=141?[{op:'time.advance',shichen:12}]:[]})});
  try {
    const id=f.save('sandbox'),e=f.engine;
    e.patchCrisisConfig(id,{irregularEnabled:false});
    for(let i=1;i<=150;i++){
      const line=i===1?'我答应在北渡送还那封书信。':'我问第'+i+'席的茶。';
      f.prose.push('兰舟替第'+i+'席添了茶。');
      await say(e,id,line);
    }
    await f.clock.elapse(900);
    const day=await e.generateDailySummary(id);
    expect(day.sourceTurnCount).toBe(150);
    expect(day.summaryText).toContain('送还那封书信');
    expect(day.summaryText).toContain('第150席');
    expect(day.summaryText.match(/期间历时10日。/gu)).toHaveLength(1);
    expect(day.keyEvents.filter(s=>s.includes('期间历时'))).toHaveLength(1);
    expect(day.keyEvents.filter(s=>s.includes('席'))).toHaveLength(150);
  } finally {f.cleanup();}
},60_000);

it('P1-03 · a late same-floor extraction joins the pending materials once without repeating the morning dialogue',async()=>{
  const f=s5({extractor:()=>({deltas:[{op:'time.advance',shichen:3}]})});
  try {
    const id=f.save('sandbox'), e=f.engine;
    e.patchCrisisConfig(id,{irregularEnabled:false});
    await say(e,id,'清晨先记一笔。');
    const draft=await e.generateDailySummary(id);
    const initial=e.patchDailySummary(id,draft.id,{title:'清晨',expectedRevision:draft.revision,expectedHeadNodeId:draft.branchId});
    const job=await e.advanceYear(id);
    if('locked' in job)throw new Error(job.reason);
    expect(await e.waitForSeasonJob(id,job.jobId)).toBe('committed');
    const updated=e.listDailySummaries(id)[0]!;
    expect(updated.summaryText).toBe(initial.summaryText);
    expect(updated.pendingAuto?.text).toContain('3个时辰');
    expect(updated.pendingAuto?.text).not.toContain('清晨先记一笔');
  } finally {f.cleanup();}
});
