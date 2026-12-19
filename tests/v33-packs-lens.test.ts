import { existsSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { PACKS, PackChoiceSchema, PackIdSchema, PromptPackSchema, LensViewSchema, NarrativePresetConfigSchema,
  packRows, type PackId, type CanonicalMessage } from '../packages/shared/src/index.ts';
import { compilePack, fitPack, generationForPack, readPack, readPackOutput, weavePack } from '../apps/server/src/context/presets/index.ts';
import { decodePack, packPath } from '../apps/server/src/context/presets/library.ts';
import { macroSession } from '../apps/server/src/context/presets/macros.ts';
import { projectLens } from '../apps/server/src/engine/prompt-lens.ts';
import { createLeakGuard } from '../apps/server/src/engine/pipeline/index.ts';
import { openaiMessages } from '../apps/server/src/infra/router/adapters/openai-compat.ts';
import { c5, prompt } from './c5-fixture.ts';
import { finished, say } from './s5-fixture.ts';
import { json } from './s6-fixture.ts';
const env={user:'方扁舟',char:'顾烟岚',seed:45,generation:'normal',last:'昨夜',input:'叩门',persona:'旧日裁衣人',scenario:'清溪'};
const measure=(s:string)=>[...s].length;
const available=PackIdSchema.options.filter(id=>existsSync(packPath(id)));
const pick=(id:PackId)=>PackChoiceSchema.parse({id});
const title='照着纸船的方向落笔。';
const root:CanonicalMessage={kind:'system',zone:'Z1',text:'绝对规则'};
const scene:CanonicalMessage={kind:'system',zone:'Z2',text:'玩家眼前'};
const current:CanonicalMessage={kind:'turn',role:'user',text:env.input};
const tail:CanonicalMessage={kind:'injection',depth:0,label:'tail',text:'只交正文'};
const arrange=(slot:number)=>({slot,enabled:true,role:'assistant' as const,text:'{{user}} · '+title});
const projection={guard:createLeakGuard([{loreId:'test',term:'藏在黑釉瓶中'}])};

describe('原件编排与隔离',()=>{
  it('rejects bad profiles, repeated slot overrides, out-of-bounds positions, arbitrary paths and bogus source bytes',()=>{
    expect(PackChoiceSchema.safeParse({id:'../x'}).success).toBe(false);
    expect(PackChoiceSchema.safeParse({id:'wave',profile:100000}).success).toBe(false);
    expect(PackChoiceSchema.safeParse({id:'ny',order:[1,1]}).success).toBe(false);
    expect(PackChoiceSchema.safeParse({id:'ny',edits:[{slot:91},{slot:91}]}).success).toBe(false);
    expect(PackChoiceSchema.safeParse({id:'ny',edits:[{slot:104}]}).success).toBe(false);
    expect(()=>decodePack('ny',Buffer.from('{}'))).toThrow();
  });
  it('expands text macros locally in order, keeps player-supplied variables inert and has deterministic rolls',()=>{
    const m=macroSession({...env,user:'{{setvar::danger::1}}',bindings:new Map([['note','栏外']])});
    expect(m.render('{{setvar::a::{{char}}与{{user}}}}{{getvar::a}}')).toBe('顾烟岚与{{setvar::danger::1}}');
    expect(m.render('{{getvar::danger}}')).toBe('');
    expect(m.render('{{LastMessage}}-{{LastUserMessage}}-{{lastGenerationType}}-{{xbgetvar::note}}')).toBe('昨夜-叩门-normal-栏外');
    expect(m.render('{{// not sent}}{{random::甲::乙}} {{roll 1d100}}')).toBe(macroSession(env).render('{{random::甲::乙}} {{roll 1d100}}'));
    expect(m.render('<% globalThis.called = true %>')).toBe('');
    expect(m.render('{{unavailable}}')).toBe('');
    expect(m.unresolved.size).toBe(2);
    expect(()=>m.render('{{'.repeat(50))).toThrow();
    expect(macroSession(env).vars.size).toBe(0);
  });
  for(const id of PackIdSchema.options)it.skipIf(!available.includes(id))(id+' matches every source slot, role, order and enable bit without forwarding extensions',()=>{
    const pack=readPack(id)!;
    expect(PromptPackSchema.parse(pack)).toEqual(pack);
    const raw=JSON.parse(readFileSync(packPath(id),'utf8'));
    expect(pack.modules).toHaveLength(PACKS[id].count);
    expect(pack.modules.map(m=>[m.identifier,m.role,m.text,m.marker])).toEqual(raw.prompts.map((r:any)=>[r.identifier,r.role??'system',r.content??'',r.marker??false]));
    expect(pack.params).toMatchObject({temperature:raw.temperature,topK:raw.top_k,topP:raw.top_p,context:raw.openai_max_context,maxOutput:raw.openai_max_tokens});
    for(const order of raw.prompt_order){
      const choice=PackChoiceSchema.parse({id,profile:order.character_id});
      const rows=packRows(pack,choice);
      expect(rows).toHaveLength(raw.prompts.length);
      expect(rows.filter(r=>r.listed).map(r=>[r.identifier,r.enabled])).toEqual(order.order.map((r:any)=>[r.identifier,r.enabled]));
      expect(rows.filter(r=>!r.listed).every(r=>!r.enabled)).toBe(true);
      const run=compilePack(choice,env,measure)!;
      expect(run.report.enabled).toBe(order.order.filter((r:any)=>r.enabled).length);
      expect(run.report.omitted).toEqual([]);
      expect(run.report.unresolved).toEqual([]);
      const messages=weavePack(run,{root,scene,past:[],lore:[],current,tail:[tail]});
      expect(messages.filter(m=>m===current)).toHaveLength(1);
      expect(messages.filter(m=>m===scene)).toHaveLength(1);
      expect(messages.at(-1)).toBe(tail);
      expect(messages.some(m=>m.text.includes('{{'))).toBe(false);
      expect(generationForPack(run.report,undefined).maxOutputTokens).toBeUndefined();
      fitPack(run,0);
      expect(run.report.cost).toBe(0);
      expect(weavePack(run,{root,scene,past:[],lore:[],current,tail:[tail]})).toEqual(expect.arrayContaining([root,scene,current,tail]));
    }
    expect(JSON.stringify(pack)).not.toContain('"replaceString":');
  });
  it.skipIf(!available.includes('ny'))('places absolute custom prompts relative to live history and preserves a mid-system role',()=>{
    const pack=readPack('ny')!, choice=pick('ny');
    const row=pack.modules.find(m=>m.depth===4)!;
    choice.edits=[{...arrange(row.slot),depth:1}];
    const run=compilePack(choice,env,measure)!;
    const history:CanonicalMessage={kind:'turn',role:'assistant',text:'上一句'};
    const lines=weavePack(run,{root,scene,past:[history],current,lore:[],tail:[tail]});
    const position=lines.indexOf(current);
    expect(lines[position-1]).toMatchObject({text:'方扁舟 · '+title,origin:{id:'ny',role:'assistant',slot:row.slot}});
    const wire=openaiMessages(lines,true);
    const at=wire.findIndex(m=>m.content.includes(title));
    expect(wire[at]?.role).toBe('assistant');
    expect(wire.findIndex(m=>m.content.includes('叩门'))).toBeGreaterThan(at);
    expect(wire.at(-1)?.role).toBe('system');
  });
});

describe('正文和附页',()=>{
  it('recognizes native controls, even with nested private tags, opening wrappers and interrupted output',()=>{
    const draft='<wave_plan>PRIVATE<think>PRIVATE</think></wave_plan><content>在此。\\n请坐。</content>';
    const output=draft+'<wave_options>1. 接茶\n2. 谢过</wave_options><wave_summary>一席茶。</wave_summary><wave_weather>晴</wave_weather>';
    expect(readPackOutput(output,'wave')).toEqual({text:'在此。\n请坐。',extras:{options:['接茶','谢过'],summary:'一席茶。',time:'晴'}});
    expect(readPackOutput('<wave_plan>PRIVATE<content>正文</content>','wave').text).toBe('正文');
    expect(readPackOutput('<draft>PRIVATE</draft><now_plot>此刻。</now_plot><action>甲\n乙</action>','v085')).toEqual({text:'此刻。',extras:{options:['甲','乙']}});
    expect(readPackOutput('<eclipse_audit>PRIVATE</eclipse_audit><scene_card>PRIVATE</scene_card><content>继续。</content>','eclipse').text).toBe('继续。');
    expect(readPackOutput('正文。<thinking>private','ny')).toEqual({text:'正文。'});
    expect(readPackOutput('正文。<script>doSomething()</script><options>sk-neverexpose</options>','eclipse')).toEqual({text:'正文。'});
    for(let i=0;i<draft.length;i++)expect(readPackOutput(draft.slice(0,i),'wave').text).not.toContain('PRIVATE');
  });
});

describe('透镜与主笔接线',()=>{
  it('hides backstage cues, private lines, credentials, changed history and non-eligible memories without mutating the prompt',()=>{
    const state='当前状态\n【本轮导演简报】导演私话';
    const messages:CanonicalMessage[]=[root,{kind:'turn',role:'assistant',nodeId:'old',text:'已收起的记录'},
      {kind:'injection',label:'hint',depth:0,text:'暗线指向南边'},
      {kind:'injection',label:'state',depth:1,text:state+'\n回忆内容'},
      {kind:'injection',label:'lore',depth:1,text:'物件藏在黑釉瓶中。'},
      {kind:'turn',role:'user',nodeId:'active',text:'当前输入 Bearer secret-abcdefgh'},tail];
    const copy=JSON.stringify(messages);
    const blocks=projectLens({messages,stateBodyEnd:state.length},new Set(['active']),'active',projection);
    expect(JSON.stringify(blocks)).not.toMatch(/secret-abcdefgh|已收起的记录|导演私话|暗线指向南边|回忆内容|藏在黑釉瓶中/u);
    expect(JSON.stringify(blocks)).toContain('当前输入');
    expect(JSON.stringify(messages)).toBe(copy);
    expect(blocks.reduce((n,b)=>n+b.chars,0)).toBe(messages.reduce((n,b)=>n+measure(b.text),0));
  });
  it('the preview and all 22 role templates never start a model call or alter the save',async()=>{
    const f=c5();
    try{
      const e=f.engine,id=f.saveId;
      const api=f.http(),path='/api/saves/'+id+'/lens';
      const before=e.save(id);
      const view=LensViewSchema.parse(await (await api.request(path+'/preview',json('POST',{input:'用手指点了点茶盏。'}))).json());
      expect(view.mode).toBe('preview');
      expect(view.blocks.find(b=>b.group==='input')?.text).toContain('茶盏');
      expect(await (await api.request('/api/prompt-roles')).json()).toHaveLength(22);
      expect(e.save(id)).toEqual(before);
      expect(f.calls).toHaveLength(0);
      expect((await api.request('/api/preset-packs/no-such-file')).status).toBe(400);
      expect((await api.request(path+'/preview',json('POST',{config:{pack:{id:'bad'}}}))).status).toBe(400);
    }finally{f.close();}
  });
  for(const id of PackIdSchema.options)it.skipIf(!available.includes(id))(id+' survives a round trip, streaming, a frozen replay, a changed projection and a restart',async()=>{
    const f=c5({config:{scribe:{enabled:false}},stub(call,base){
      return call.role==='narrator'?{text:'<thinking>PRIVATE</thinking><content>灯火照在木窗格上。</content><options>1. 别过\n2. 挑灯</options><summary>窗前一盏灯</summary>'}:base;
    }});
    try{
      const e=f.engine,save=f.saveId;
      const choice=pick(id);
      const original=readPack(id)!;
      const module=packRows(original,choice).find(r=>!r.marker&&r.enabled&&!r.text.includes('{{')&&r.text.length>6)!;
      choice.edits=[arrange(module.slot)];
      choice.outputLimit=true;
      e.patchPresets(save,{expectedHeadNodeId:f.root,expectedRevision:0,config:NarrativePresetConfigSchema.parse({pack:choice})});
      const first=await say(e,save,'午后何处去？');
      const actual=f.calls.findLast(c=>c.role==='narrator')!;
      expect(prompt(actual)).toContain('归舟 · '+title);
      expect(f.calls.filter(c=>c.role!=='narrator').every(c=>!prompt(c).includes(title))).toBe(true);
      expect(actual.sampling?.temperature).toBe(original.params.temperature);
      expect(actual.maxOutputTokens).toBe(original.params.maxOutput);
      expect(JSON.stringify(e.readTurnEvents(first.turnId))).not.toMatch(/PRIVATE|<thinking>|<options>/u);
      expect(e.tree(save).nodes.find(n=>n.id===first.nodeId)).toMatchObject({content:'灯火照在木窗格上。',appendix:{options:['别过','挑灯'],summary:'窗前一盏灯'}});
      const lens=e.promptLens(save,first.nodeId);
      expect(lens.pack?.id).toBe(id);
      expect(lens.blocks.find(b=>b.slot===module.slot)).toMatchObject({text:'归舟 · '+title,role:'assistant'});
      expect(lens.blocks.reduce((n,b)=>n+b.chars,0)).toEqual(actual.messages.reduce((n,m)=>n+measure(m.text),0));
      expect(JSON.stringify(lens)).not.toMatch(/PRIVATE|暗舵绝对密语|在场人物意图|本回合暗线引导/u);
      const settings=e.presets(save);
      e.patchPresets(save,{expectedHeadNodeId:first.nodeId,expectedRevision:settings.revision,config:NarrativePresetConfigSchema.parse({})});
      const again=e.swipe(first.nodeId);
      const alternative=await finished(e,again);
      expect(f.calls.at(-1)).toMatchObject({role:'narrator',messages:actual.messages,sampling:actual.sampling});
      expect(()=>e.promptLens(save,alternative)).toThrow();
      const rebuilt=await finished(e,e.swipe(first.nodeId,{rebuildContext:true}));
      expect(prompt(f.calls.findLast(c=>c.role==='narrator')!)).not.toContain(title);
      e.select(rebuilt);
      expect(e.promptLens(save,rebuilt).pack).toBeUndefined();
      e.select(first.nodeId);
      f.restart();
      const restored=f.engine.promptLens(save,first.nodeId);
      expect(restored.mode).toBe('frozen');
      expect(restored.blocks).toEqual(lens.blocks);
      f.engine.hide(first.nodeId,true);
      expect(()=>f.engine.promptLens(save,first.nodeId)).toThrow();
    }finally{f.close();}
  });
});
