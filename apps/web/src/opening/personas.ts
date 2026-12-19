import { CharacterDraftSchema, PLAYER_PERSONA_FIELDS, publicPlayerDetail, type CharacterDraft, type OpeningHeroineOption,
  type OpeningOptionsResponse, type PlayerPersonaKey } from '@wuyu/shared';
import { describe, type Draft } from './choices.ts';

export const sections=[
  {id:'identity',title:'身份',fields:['alias','gender','age']},
  {id:'manners',title:'形貌性情',fields:['appearance','personality','voice','habits','values']},
  {id:'past',title:'身世',fields:['origin','affiliation','background','ties']},
  {id:'practice',title:'修行',fields:['spiritRoot','practice','artifact']},
  {id:'review',title:'核对',fields:['aim','extra']},
] as const satisfies readonly {id:string;title:string;fields:readonly PlayerPersonaKey[]}[];
export type Chapter=typeof sections[number]['id'];
export const personaField=(key:PlayerPersonaKey)=>PLAYER_PERSONA_FIELDS.find(f=>f.key===key)!;
export const hints:Record<PlayerPersonaKey,string>={
  alias:'小名、表字或道号',gender:'自行填写',age:'实龄、旁人眼中的年岁',
  appearance:'旁人隔着人群，凭什么一眼认出你？',personality:'初识时给人什么印象？熟了以后有什么不同？',
  voice:'写一句你常说的话，或记下称呼旁人的习惯。',habits:'闲时爱做什么，紧张时有什么小动作？',
  values:'为求仙愿意付出什么，哪件事绝不肯做？',origin:'哪一带长大，家里靠什么谋生？',
  affiliation:'所属门派、师承，或当下的营生',background:'哪件旧事把你带到了今天？',
  ties:'记下一个名字和你们之间没完的事。',spiritRoot:'可点选，也可自拟灵根或体质。',
  practice:'擅长什么，跟谁学的？',artifact:'来历、用处或一处磨损的细节',aim:'进了这座城，你最先想做什么？',
  extra:'还有哪些事，写你时容易被误会？',
};
export const optionsFor:Partial<Record<PlayerPersonaKey,readonly string[]>>={
  gender:['男','女','不透露'],personality:['谨慎','直率','惜言','多疑','念旧','随性','争强','好奇'],
  spiritRoot:['金','木','水','火','土','风','雷','冰'],practice:['剑法','炼丹','符箓','阵法','医术','御兽','炼器','音律'],
};
export function toggleWord(value:string,word:string){
  const parts=value.split('、').filter(Boolean);
  return (parts.includes(word)?parts.filter(w=>w!==word):[...parts,word]).join('、');
}
export function inputError(d:Draft):{page:Chapter;message:string}|undefined{
  if(!d.name.trim()||d.name.length>32)return {page:'identity',message:'请写下姓名，最多 32 个字符。'};
  if(d.role==='custom'&&(!d.custom.trim()||d.custom.length>40))return {page:'identity',message:'请写下你的身份，最多 40 个字符。'};
  if(!d.obsession.trim()||d.obsession.length>300)return {page:'identity',message:'请写下一件放不下的事，最多 300 个字符。'};
  if(d.past.length>400)return {page:'past',message:'前世因缘最多 400 个字符。'};
  if(d.gifts.length>240)return {page:'practice',message:'天赋最多 240 个字符。'};
  for(const section of sections)for(const key of section.fields){
    const value=d.persona?.[key]??'';
    const field=personaField(key);
    if([...value.trim()].length>field.max||value.includes('\0'))return {page:section.id,message:'请检查'+field.label+'，最多 '+field.max+' 字。'};
  }
}
export function omitted(d:Draft){
  const values=[...PLAYER_PERSONA_FIELDS.map(({key,label})=>({label,value:d.persona?.[key]})),
    {label:'天赋',value:d.gifts},{label:'前世因缘',value:d.past}];
  return values.filter(x=>x.value?.trim()&&!publicPlayerDetail(x.value)).map(x=>x.label);
}

export interface Template {version:1; label:string; character:CharacterDraft}
export function serializeTemplate(draft:Draft,label:string):Template{
  const error=inputError(draft);
  if(error)throw new Error(error.message);
  if(!label.trim()||label.trim().length>50)throw new Error('请给这份人设起个名字，最多 50 个字符。');
  const character=describe(draft,null);
  // A template never pins a companion, spawn location, game state, channel or credentials.
  delete character.openingHeroineId;
  delete character.startingLocationId;
  return {version:1,label:label.trim(),character};
}
export function parseTemplate(value:unknown):Template{
  const item=value as Partial<Template>|null;
  if(!item||item.version!==1||typeof item.label!=='string'||!item.label.trim()||item.label.length>50)throw new Error('人设格式不正确。');
  const result=CharacterDraftSchema.safeParse(item.character);
  if(!result.success)throw new Error('人设内容不完整或有字段超长。');
  const c=result.data;
  if(c.startingLocationId||c.openingHeroineId||!c.pathTendency||!c.rolePosition||c.pastLifeRefs.length>1
    ||c.talents.some(t=>/[,，、\n]/u.test(t))||inputError(draftFor(c)))throw new Error('不支持这份人设的开局设定。');
  return {label:item.label.trim(),version:1,character:c};
}
function draftFor(c:CharacterDraft):Draft{
  return {name:c.name,role:c.rolePosition??'wandering_folk',custom:c.customRoleLabel??'',path:c.pathTendency??'zhongli',
    region:c.originRegion,location:'',persona:c.persona??{},gifts:c.talents.join('、'),past:c.pastLifeRefs.join('\n'),
    obsession:c.obsession,polarity:c.obsessionPolarity??'neutral',stance:c.villainStance??''};
}
export function applyTemplate(t:Template,current:Draft,woman:OpeningHeroineOption|null):Draft{
  return {...draftFor(t.character),region:woman?.region??current.region,location:woman?.locationId??current.location};
}

const draftKey='wuyu.pending-persona.v1';
export function keepDraft(d:Draft|null){
  try{
    if(d)sessionStorage.setItem(draftKey,JSON.stringify(d));else sessionStorage.removeItem(draftKey);
    return true;
  }catch{return false;}
}
export function pendingDraft(options:OpeningOptionsResponse,woman:OpeningHeroineOption|null):Draft|undefined{
  try{
    const d=JSON.parse(sessionStorage.getItem(draftKey)??'null') as Draft|null;
    if(!d||![d.name,d.custom,d.gifts,d.past,d.obsession].every(x=>typeof x==='string'))return;
    const region=options.regions.find(r=>r.id===(woman?.region??d.region));
    if(!region||!options.rolePositions.some(r=>r.id===d.role)||!options.pathTendencies.some(p=>p.id===d.path))return;
    const location=woman?.locationId??region.locations.find(l=>l.id===d.location)?.id??region.defaultLocationId;
    const clean=describe({...d,name:d.name||'空',obsession:d.obsession||'空',custom:d.custom||'空'},woman);
    return {...draftFor(clean),region:region.id,location,name:d.name,obsession:d.obsession,custom:d.custom,gifts:d.gifts,past:d.past,persona:d.persona??{}};
  }catch{return;}
}
