import { gunzipSync } from 'node:zlib';
import {
  AssembledContextSchema, formatPlayerPositioning, formatPublicPlayerPersona, LensUsageSchema, LensViewSchema,
  NarratorBriefSchema, playerBookPrompt, realmVisibility, RENDER_BOUNDARY,
  type ActiveStorySpine, type AssembledContext, type CanonicalMessage, type LensArcSource, type LensBlock,
  type LensPreview, type LensStoryTrace, type LensView, type PackOrigin,
} from '@wuyu/shared';
import { chars, clampBudget } from '../context/budget/index.ts';
import { calendarStamp } from '../context/layout/index.ts';
import { compilePack, fitPack, generationForPack, presetPrefix, presetTail, readPack, weavePack } from '../context/presets/index.ts';
import { ROLE_PROMPTS } from '../context/profiles/index.ts';
import type { LoreView } from '../domain/lore/read/index.ts';
import { narrativePreset, playerWorldbook } from '../domain/memory/index.ts';
import { readMaterializedState } from '../domain/state/read/index.ts';
import { activeHead } from '../domain/tree/index.ts';
import { readDatabaseVersion, type ReadonlyDb } from '../infra/db/read/index.ts';
import type { ModelBudget, Usage } from '../infra/router/index.ts';
import { EngineError } from './contracts/index.ts';
import { sanitizeBriefSpines, type LeakGuard } from './pipeline/index.ts';
type LoreSafety={guard:LeakGuard};

type Frame=Pick<AssembledContext,'messages'|'pack'|'stateBodyEnd'> & {
  budget?:AssembledContext['inspector']['budget'];usage?:Usage; hiddenHint?:number;
  candidates?:readonly AssembledContext['inspector']['candidates'][number][];
  storySpines?:readonly ActiveStorySpine[];
};
const labels:Record<PackOrigin['type'],string>={
  module:'预设指令',newChat:'新对话标记',continue:'续写提示',persona:'玩家人设',scene:'本轮情境',
  world:'世界资料',examples:'对白示例',personality:'人物性情',
};
const absent=()=>new EngineError('lens_not_found','这一回不在当前分支。',404);
const invalid=()=>new EngineError('save_uninitialized','请先读取存档。',422);
const credentials=/(?:\bsk-[\w-]{8,}|\bBearer\s+[\w./+=-]+|(?:api[_-]?key|authorization|access[_-]?token)\s*["']?\s*[:=]\s*["']?[^\s"'，。]+)/giu;
const privateLabel=/已解锁里层[：:]|【人设全文补充|【本轮导演简报】|【本回合暗线引导|content_secret|affinity_hidden|secret_gate|persona_shift|moodNote|在场人物意图[：:]|未明线索[：:]/u;
const hidden=(title:string,count:number,why:string):LensBlock=>({title,chars:count,role:'system',group:'protected',masked:why});

export function projectLens(frame:Frame,visible:Set<string>,current:string|undefined,safety:LoreSafety):LensBlock[]{
  const blocks:LensBlock[]=[];
  function add(block:LensBlock) {
    if(block.text===undefined){blocks.push(block);return;}
    const text=block.text;
    const player=text.indexOf('【玩家世界书 · 常驻】');
    if(player>=0&&(block.group==='state'||(!current&&block.group==='input'&&text.startsWith('时令：天衍元年')))){
      const lead=text.slice(0,player);
      if(lead)add({...block,text:lead,chars:chars(lead)});
      const rest=text.slice(player);
      const end=rest.search(/\n(?:只取一两处|执念「)/u);
      const entry=end<0?rest:rest.slice(0,end);
      add({...block,title:'玩家世界书 · 常驻',group:'player',text:entry,chars:chars(entry)});
      if(end>=0)add({...block,text:rest.slice(end),chars:chars(rest.slice(end))});
      return;
    }
    if(privateLabel.test(text)){
      blocks.push(hidden(block.title,block.chars,'含有非公开资料，已遮蔽。'));return;
    }
    const safe=text.replace(credentials,'【凭据已遮蔽】');
    blocks.push({...block,text:safe,...(safe!==text?{masked:'已隐去疑似凭据。'}:{})});
  }
  const user=frame.messages.findLast(m=>m.kind==='turn'&&m.role==='user');
  const blockedHistory=frame.messages.some(m=>m.kind==='turn'&&m.nodeId&&!visible.has(m.nodeId));
  for(const item of frame.messages){
    const text=item.text;
    const base={role:'system' as const,text,chars:chars(text),...('cacheBreakpoint' in item&&item.cacheBreakpoint?{cache:true}:{})};
    if(item.kind==='system'){
      const zone=item.zone;
      const group=zone==='Z1'?'rules':zone==='Z2'?'scene':'lore';
      const title=zone==='Z1'?'五域总纲与主笔职责':zone==='Z2'?'场景与在场人物':'常驻世界资料';
      const anchors=zone==='Z1'?[{at:0,title:'五域总纲',group:'rules' as const},
        {at:Math.max(text.indexOf('【职责】'),text.indexOf(ROLE_PROMPTS.narrator)),title:'主笔职责',group:'rules' as const},
        {at:text.indexOf(RENDER_BOUNDARY),title:'行文约定',group:'pack' as const},
        {at:text.indexOf('【入世'),title:'开场职责',group:'rules' as const},
      ].filter(line=>line.at>=0).sort((a,b)=>a.at-b.at):[];
      if(anchors.length>1){
        for(let i=0;i<anchors.length;i++){
          const line=anchors[i]!;
          const piece=text.slice(line.at,anchors[i+1]?.at);
          if(piece)add({role:base.role,text:piece,chars:chars(piece),group:line.group,title:line.title,
            ...(i===anchors.length-1&&base.cache?{cache:true}:{})});
        }
      }else add({...base,group,title});
    }else if(item.kind==='turn'){
      if(item.nodeId&&!visible.has(item.nodeId)){
        blocks.push(hidden('历史段落',base.chars,'该段已隐藏、改写或离开当前分支。'));continue;
      }
      const live=item===user||!!current&&item.nodeId===current;
      add({...base,group:live?'input':'history',role:item.role,title:live?'玩家输入':item.role==='user'?'玩家旧话':'主笔前文'});
    }else if(item.label==='state'){
      // Only return the state before the director, and the public memory after its exact boundary.
      // Expose only the strictly public story-spine tail if present, keeping npc_intent and clues masked.
      const start=text.indexOf('【本轮导演简报】');
      if(start<0){
        if(current)blocks.push(hidden('旧版状态',base.chars,'旧版未标出公开部分。'));
        else add({...base,title:'当前状态',group:'state'});
        continue;
      }
      const end=Math.max(start,Math.min(text.length,frame.stateBodyEnd??text.length));
      const before=text.slice(0,start), after=text.slice(end);
      if(before)add({...base,title:'当前状态',group:'state',text:before,chars:chars(before)});
      const directorSlice=text.slice(start,end);
      const spineOffset=directorSlice.indexOf('【当前因果主线与势局脉络】');
      const spineSlice=spineOffset>=0?directorSlice.slice(spineOffset):'';
      if(spineSlice&&!privateLabel.test(spineSlice)&&!safety.guard.hits(spineSlice).length){
        const maskedDirector=directorSlice.slice(0,spineOffset);
        if(maskedDirector)blocks.push(hidden('本轮导演简报',chars(maskedDirector),'含人物意图和未明线索。'));
        add({...base,group:'lore',title:'当前因果主线与势局脉络',text:spineSlice,chars:chars(spineSlice)});
      }else{
        blocks.push(hidden('本轮导演简报',chars(directorSlice),'含人物意图和未明线索。'));
      }
      if(after&&!blockedHistory)add({...base,title:'校准、日录与回忆',group:'state',text:after,chars:chars(after)});
      else if(after)blocks.push(hidden('记忆片段',chars(after),'历史部分已变化。'));
    }else if(item.label==='hint'){
      blocks.push(hidden('暗线引导',base.chars,'只显示占用。'));
    }else if(item.label==='lore'){
      add({...base,group:'lore',title:'当回词条'});
    }else if(item.label==='tail'){
      if(frame.hiddenHint)blocks.push(hidden('暗线引导',frame.hiddenHint,'只显示占用。'));
      add({...base,group:'ending',title:'尾置指令'});
    }else if(item.origin){
      const {slot,id,role,type}=item.origin;
      const name=type==='module'&&slot!==undefined?readPack(id)?.modules[slot]?.name:undefined;
      add({...base,role,title:name??labels[type],group:type==='persona'||type==='scene'?'scene':'pack',
        ...(slot!==undefined?{slot}:{})});
    }
  }
  // Avoid a full vocabulary scan per history bubble when no term appears anywhere.
  if(safety.guard.hits(blocks.map(b=>b.text??'').join('\n')).length) {
    for(const b of blocks)if(b.text&&safety.guard.hits(b.text).length){
      const filtered=safety.guard.strip(b.text);
      b.masked='密辛相关句子已遮蔽。';
      if(!filtered.trim()||safety.guard.hits(filtered).length){delete b.text;b.group='protected';}
      else b.text=filtered;
    }
  }
  return blocks;
}

type Row={id:string;role:string;ok:boolean;parentId:string|null;hidden:boolean;taint:string|null;contentRevision:number};
function pathTo(db:ReadonlyDb,head:string):Row[]{
  const rows=db.all(`WITH RECURSIVE p(id) AS (SELECT ? UNION SELECT n.parent_id FROM nodes n JOIN p ON p.id=n.id WHERE n.parent_id IS NOT NULL)
    SELECT n.id,n.role,n.hidden,n.parent_id,n.taint,n.edited,n.content_revision FROM p JOIN nodes n ON n.id=p.id`,head);
  const map=new Map(rows.map(r=>[String(r.id),r]));
  const path:Row[]=[];
  let id=head;
  while(id){
    const row=map.get(id);
    if(!row)throw invalid();
    map.delete(id);
    path.push({id,role:String(row.role),ok:!row.hidden&&!row.edited&&row.taint!=='spoiler_risk'&&row.taint!=='sandbox_retired',
      parentId:row.parent_id?String(row.parent_id):null,hidden:!!row.hidden,taint:row.taint?String(row.taint):null,
      contentRevision:Number(row.content_revision??1)});
    id=row.parent_id?String(row.parent_id):'';
  }
  return path;
}
function stored(db:ReadonlyDb,turnId:string,userNode:string,expected:string):Frame|undefined{
  const rebuilt=db.get('SELECT context_gz, brief_gz FROM rebuilt_turn_contexts WHERE turn_id=?',turnId);
  const bytes=rebuilt?.context_gz??db.get('SELECT assembled_gz FROM turn_contexts WHERE user_node=?',userNode)?.assembled_gz;
  if(!(bytes instanceof Uint8Array))return;
  const value=AssembledContextSchema.parse(JSON.parse(gunzipSync(bytes,{maxOutputLength:32*1024*1024}).toString('utf8')));
  if(value.contextHash!==expected)return;
  const budget=value.inspector.budget;
  const gap=budget.A[0]+budget.B[0]+budget.C[0]+budget.D[0]-value.messages.reduce((n,m)=>n+chars(m.text),0);
  const briefBytes=rebuilt?.brief_gz??db.get('SELECT brief_gz FROM turn_briefs WHERE user_node=?',userNode)?.brief_gz;
  let storySpines:ActiveStorySpine[]|undefined;
  if(briefBytes instanceof Uint8Array){
    const parsed=NarratorBriefSchema.safeParse(JSON.parse(gunzipSync(briefBytes,{maxOutputLength:8*1024*1024}).toString('utf8')));
    if(parsed.success&&parsed.data.storySpines?.length)storySpines=parsed.data.storySpines;
  }
  return {messages:value.messages,budget,pack:value.pack,stateBodyEnd:value.stateBodyEnd,
    candidates:value.inspector.candidates,...(storySpines?{storySpines}:{}),...(gap>0?{hiddenHint:gap}:{})};
}
const summary=(frame:Frame)=>{
  const {budget,pack}=frame;
  return {...(budget?{capacity:budget.capacity??budget.total,used:budget.used,unit:budget.unit??'chars' as const,
    excluded:budget.excluded,truncated:budget.truncated}:{}),...(pack?{pack}:{}),...(frame.usage?{usage:frame.usage}:{})};
};

const dropReasons:Record<string,string>={
  budget_full:'窗口预算已满',below_threshold:'相关性未达入窗阈值',gate_blocked:'门禁未放行',
  duplicate:'同源词条已占位',not_selected:'本轮未选中入窗',
};
function translateReason(reason:string|undefined):string|undefined{
  if(!reason)return undefined;
  return dropReasons[reason]??reason;
}
function publicArcTitle(id:string,view:LoreView,safety:LoreSafety,maxVisibility?:number):string|undefined{
  const entry=view.get(id);
  if(!entry||entry.status!=='canon')return undefined;
  if(maxVisibility!==undefined&&entry.realm_visibility>maxVisibility)return undefined;
  if(entry.profiles!=='*'&&!entry.profiles.split(',').includes('narrator'))return undefined;
  if(safety.guard.hits(entry.title).length)return undefined;
  return entry.title;
}
function buildStoryTrace(
  spines:readonly ActiveStorySpine[]|undefined,
  candidates:Frame['candidates'],
  view:LoreView,
  safety:LoreSafety,
):LensStoryTrace|undefined{
  const safeSpines=spines?.length?sanitizeBriefSpines(spines,safety.guard.strip):[];
  const arcSources:LensArcSource[]=[];
  const seen=new Set<string>();
  for(const candidate of candidates??[]){
    if(seen.has(candidate.id)||!candidate.hits?.some(h=>h.channel==='bound'&&h.detail==='active_arc'))continue;
    const title=publicArcTitle(candidate.id,view,safety);
    if(!title)continue;
    seen.add(candidate.id);
    arcSources.push({
      id:candidate.id,title,placed:!!candidate.placed,
      ...(candidate.placed?{slot:candidate.placed.slot,granularity:candidate.placed.granularity}
        :{reason:translateReason(candidate.reason)??'本轮未选中入窗'}),
    });
  }
  return safeSpines.length||arcSources.length?{spines:safeSpines,arcSources}:undefined;
}

export function createLens(
  open:(id:string)=>ReadonlyDb,
  master:()=>LoreView,
  safety:()=>LoreSafety,
  z1Core:string,
  budget:()=>ModelBudget,
  previewTrace?:(id:string,input:string)=>{spines:readonly ActiveStorySpine[];arcSourceIds:readonly string[]},
){
  // The disk source is the game's own frozen request. Retain a bounded session view for
  // continuations/openings which have no separate frozen context. Never cache a hint body.
  const recent=new Map<string,{frame:Frame;size:number}>();
  let total=0;
  function remember(saveId:string,key:string,frame:Frame){
    const cacheKey=saveId+'|'+key;
    const item=recent.get(cacheKey);
    if(item){total-=item.size;recent.delete(cacheKey);}
    const messages=frame.messages.filter(m=>m.kind!=='injection'||m.label!=='hint');
    const hint=frame.messages.find(m=>m.kind==='injection'&&m.label==='hint');
    const size=messages.reduce((n,m)=>n+m.text.length,0);
    total+=size;
    recent.set(cacheKey,{size,frame:{...frame,messages,...(hint?{hiddenHint:chars(hint.text)}:{})}});
    while(recent.size>32||total>8_000_000){
      const first=recent.keys().next().value!;
      total-=recent.get(first)!.size;
      recent.delete(first);
    }
  }
  function read(id:string){
    const db=open(id);
    try {
      const head=activeHead(db);
      if(!head||readDatabaseVersion(db,'save')<9||db.get("SELECT value FROM save_meta WHERE key='save_id'")?.value!==id)throw invalid();
      return {db,head};
    }catch(e){db.close();throw e;}
  }
  function promptLens(id:string,requested?:string):LensView{
    const {db,head}=read(id);
    try {
      const path=pathTo(db,head);
      const node=path.find(n=>requested?n.id===requested:n.ok&&(n.role==='user'||n.role==='narrator'));
      if(!node?.ok||node.role==='system_note')throw absent();
      const row=db.get('SELECT id,user_node,gen_type,context_hash,usage_json FROM turn_runs WHERE '
        +(node.role==='narrator'?'output_node':'user_node')+'=? ORDER BY rowid DESC LIMIT 1',node.id);
      const userId=row?String(row.user_node):undefined;
      const visible=new Set(path.filter(n=>n.ok).map(n=>n.id));
      if(userId&&!visible.has(userId))throw absent();
      const live=recent.get(id+'|'+String(row?.id??node.id));
      const frame=live?.frame??(row&&userId?stored(db,String(row.id),userId,String(row.context_hash)):undefined);
      const kind=(row?.gen_type??'opening') as LensView['kind'];
      const base={headNodeId:head,nodeId:node.id,kind};
      if(!frame)return {...base,mode:'unavailable',blocks:[],notice:[kind==='opening'?'没有保存这一幕的模型请求。本地开场无需模型。':'该回合未保留可核对的提示词。']};
      if(!frame.messages.length)return {...base,mode:'local',blocks:[],notice:['本地开场直接使用游戏素材，没有向模型发送提示词。']};
      const usage=LensUsageSchema.safeParse(row?.usage_json?JSON.parse(String(row.usage_json)):frame.usage);
      const currentSafety=safety();
      const blocks=projectLens(frame,visible,userId,currentSafety);
      const storyTrace=buildStoryTrace(frame.storySpines,frame.candidates,master(),currentSafety);
      return LensViewSchema.parse({...base,mode:live?'recorded':'frozen',blocks,...summary(frame),...(usage.success?{usage:usage.data}:{}),
        ...(storyTrace?{storyTrace}:{}),
        notice:['主笔交给通道的消息。各协议可能合并连续消息或调整角色。',...(frame.pack?.omitted.length?['部分模块因窗口不足或依赖脚本未送入。']:[])]});
    } finally{db.close();}
  }
  function previewLens(id:string,preview:LensPreview):LensView{
    const {db,head}=read(id);
    try{
      const view=master();
      const config=preview.config??narrativePreset(db,id);
      const state=readMaterializedState(db,key=>view.get(key)?.region);
      const {player,scene}=state;
      const user=String(db.get("SELECT name FROM entities WHERE id='player'")?.name??'旅人');
      const cast=scene.npcIds.map(key=>view.get(key)?.title).filter((name):name is string=>!!name);
      const place=scene.locationId&&view.get(scene.locationId)?.title;
      const stamp=calendarStamp({state} as Parameters<typeof calendarStamp>[0]);
      const scenario=[stamp,place,...cast].filter(Boolean).join(' · ');
      const playerPage=playerWorldbook(db,pathTo(db,head).reverse(),false,false);
      const persona=[user+formatPlayerPositioning(player),playerPage?playerBookPrompt(playerPage):formatPublicPlayerPersona(player)].filter(Boolean).join('\n');
      const input=preview.input;
      const {settings,estimateInputTokens:tokenCost}=budget();
      const estimate=tokenCost??chars;
      const pack=compilePack(config.pack,{user,char:cast[0]??'五域',input,last:input,generation:'normal',seed:1,
        persona:playerPage?user+' · 详细人设见常驻玩家世界书。':persona,scenario},estimate);
      const capacity=clampBudget({...settings,windowTokens:Math.min(settings.windowTokens,pack?.report.context??Infinity),
        maxOutputTokens:generationForPack(pack?.report,settings.maxOutputTokens).maxOutputTokens}).effectiveWindow;
      const root:CanonicalMessage={kind:'system',zone:'Z1',cacheBreakpoint:true,
        text:[z1Core,'【职责】'+ROLE_PROMPTS.narrator,presetPrefix({preset:config})].join('\n')};
      const placeCard:CanonicalMessage={kind:'system',zone:'Z2',cacheBreakpoint:true,text:scenario};
      const status:CanonicalMessage={kind:'injection',depth:1,label:'state',text:persona+'\n执念「'+player.obsession+'」'};
      const current:CanonicalMessage={kind:'turn',role:'user',text:input};
      const tail:CanonicalMessage={kind:'injection',depth:0,label:'tail',text:'【尾置指令】\n'+presetTail({preset:config})};
      const base=[root,placeCard,status,current,tail];
      const size=(xs:CanonicalMessage[])=>estimate(xs.map(m=>m.text).join(''));
      if(pack)fitPack(pack,Math.max(0,capacity-size(base)));
      const messages=pack?weavePack(pack,{root,scene:placeCard,current,state:status,past:[],lore:[],tail:[tail]}):base;
      const currentSafety=safety();
      const blocks=projectLens({messages},new Set(),undefined,currentSafety);
      let storyTrace:LensStoryTrace|undefined;
      if(previewTrace){
        const resolved=previewTrace(id,input);
        const safeSpines=sanitizeBriefSpines(resolved.spines,currentSafety.guard.strip);
        const playerVisCap=realmVisibility(player.realm)+1;
        const arcSources:LensArcSource[]=[];
        const seen=new Set<string>();
        for(const refId of resolved.arcSourceIds){
          if(seen.has(refId))continue;
          const title=publicArcTitle(refId,view,currentSafety,playerVisCap);
          if(!title)continue;
          seen.add(refId);
          arcSources.push({id:refId,title,placed:false,reason:'预览阶段将在落笔时按预算入窗'});
        }
        if(safeSpines.length||arcSources.length)storyTrace={spines:safeSpines,arcSources};
      }
      return LensViewSchema.parse({mode:'preview',kind:'preview',headNodeId:head,blocks,capacity,used:size(messages),
        unit:tokenCost?'tokens':'chars',pack:pack?.report,...(storyTrace?{storyTrace}:{}),
        notice:['预览只用当前场景、人设和草稿。历史、当回检索与导演简报在落笔时加入。随机宏用固定样例。',
          ...(config.pack&&!pack?['预设原件缺失，当前沿用五域方案。']:[])]});
    }finally{db.close();}
  }
  return {promptLens,previewLens,remember,clear(){recent.clear();total=0;}};
}
