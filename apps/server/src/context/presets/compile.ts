import { packRows, type CanonicalMessage, type PackChoice, type PackOrigin, type PackRun, type PromptPack } from '@wuyu/shared';
import { macroSession, type MacroEnvironment } from './macros.ts';
import { readPack } from './library.ts';

export interface PackEnvironment extends MacroEnvironment {
  persona:string;
  personality?:string;
  examples?:string;
  scenario?:string;
}
type Line={message:CanonicalMessage;depth:number;priority:number;slot:number;cost:number};
type Step=Line|{marker:string;slot:number};
interface Compiled {
  pack:PromptPack;
  steps:Step[];
  report:PackRun;
}
function message(text:string,origin:PackOrigin):CanonicalMessage {
  return {kind:'injection',depth:1,label:'preset',origin,text};
}
export function compilePack(choice:PackChoice|null|undefined,env:PackEnvironment,estimate:(s:string)=>number):Compiled|undefined {
  if(!choice)return;
  const pack=readPack(choice.id);
  if(!pack)return;
  const {id,profile,sampling,outputLimit}=choice;
  const steps:Step[]=[];
  const report:PackRun={id,profile,sampling,outputLimit,enabled:0,variables:[],omitted:[],unresolved:[],cost:0,
    context:pack.params.context,...(outputLimit?{maxOutput:pack.params.maxOutput}:{})};
  const macros=macroSession({...env,bindings:new Map(choice.bindings?.map(b=>[b.key,b.value]))});
  const add=(slot:number,text:string,type:PackOrigin['type'],role:PackOrigin['role']='system',depth=-1,priority=100)=>{
    if(!text.trim())return;
    const cost=estimate(text);
    steps.push({slot,depth,priority,cost,message:message(text,{id,slot,role,type,squash:pack.params.squash})});
    report.cost+=cost;
  };
  for(const row of packRows(pack,choice)){
    if(!row.enabled||row.trigger.length&&!row.trigger.includes(env.generation))continue;
    report.enabled++;
    const {slot,identifier}=row;
    if(row.marker){
      // Preserve marker order even when the corresponding role has no data this turn.
      if(identifier==='personaDescription') add(slot,env.persona,'persona');
      if(identifier==='charPersonality'&&env.personality) add(slot,pack.formats.personality
        .replaceAll('{{char}}',()=>env.char).replaceAll('{{personality}}',()=>env.personality!)||env.personality,'personality');
      if(identifier==='dialogueExamples'&&env.examples) add(slot,env.examples,'examples');
      if(identifier==='scenario'&&env.scenario) add(slot,pack.formats.scenario
        .replaceAll('{{scenario}}',()=>env.scenario!)||env.scenario,'scene');
      if(identifier==='chatHistory')add(slot,pack.formats.newChat,'newChat');
      steps.push({marker:identifier,slot});
      continue;
    }
    try {
      const text=macros.render(row.text);
      if(text.trim())add(slot,text,'module',row.role,row.depth,row.priority);
      else if(row.text.includes('<%'))report.omitted.push(slot);
      else report.variables.push(slot);
    } catch {
      report.omitted.push(slot);
      macros.unresolved.add('宏展开超过安全容量');
    }
  }
  report.unresolved=[...macros.unresolved].slice(0,50);
  return {pack,steps,report};
}

// The save and the player's words take precedence in small windows. Never cut a
// module in half, leave a dangling role message, or claim a skipped module was sent.
export function fitPack(compiled:Compiled|undefined,room:number) {
  if(!compiled)return;
  const {report,steps}=compiled;
  const candidates=steps.filter((s):s is Line=>'message' in s).sort((a,b)=>b.cost-a.cost);
  const drop=new Set<Line>();
  for(const line of candidates){
    if(report.cost<=room)break;
    drop.add(line);
    report.cost-=line.cost;
    report.omitted.push(line.slot);
  }
  compiled.steps=steps.filter(s=>!('message' in s&&drop.has(s)));
}
export interface PackLayout {
  root:CanonicalMessage;
  scene:CanonicalMessage;
  past:CanonicalMessage[];
  state?:CanonicalMessage;
  lore:CanonicalMessage[];
  current:CanonicalMessage;
  tail:CanonicalMessage[];
  world?:CanonicalMessage;
}
export function weavePack({steps}:Compiled,layout:PackLayout):CanonicalMessage[]{
  const {root,scene,state,past,lore,current,tail,world}=layout;
  const result:CanonicalMessage[]=[root];
  const chat=[...past,current];
  const absolute=steps.filter((s):s is Line=>'message' in s&&s.depth>=0);
  const history:CanonicalMessage[]=[];
  for(let i=0;i<=chat.length;i++){
    const inserted=absolute.filter(s=>Math.max(0,chat.length-s.depth)===i)
      .sort((a,b)=>b.depth-a.depth||a.priority-b.priority);
    history.push(...inserted.map(line=>line.message));
    if(i<chat.length)history.push(chat[i]!);
  }
  const slots=new Map<string,CanonicalMessage[]>([
    ['worldInfoBefore',world?[world]:[]],['charDescription',[scene]],['worldInfoAfter',lore],['chatHistory',history],
  ]);
  for(const step of steps){
    if('marker' in step){
      result.push(...slots.get(step.marker)??[]);
      slots.delete(step.marker);
    } else if(step.depth<0) result.push(step.message);
  }
  // The game still needs its own facts and the live input if a template hides a marker.
  for(const fallback of slots.values())result.push(...fallback);
  if(state)result.push(state);
  result.push(...tail);
  return result;
}
export function generationForPack(report:PackRun|undefined, limit:number|undefined) {
  const params=report?.sampling&&readPack(report.id)?.params;
  const configured=report?.maxOutput;
  return {
    maxOutputTokens: configured===undefined ? limit : Math.min(configured,limit??configured),
    ...(params ? {sampling:{temperature:params.temperature,topP:params.topP,...(params.topK>0?{topK:params.topK}:{})},
      ...(params.thinking!=='auto'?{thinking:params.thinking}:{})} : {}),
  };
}
