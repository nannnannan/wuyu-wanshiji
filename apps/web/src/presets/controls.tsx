import { Check, PencilLine, Search } from 'lucide-react';
import { PRESET_CATALOG, PRESET_LABELS, PRESET_PLANS, SAMPLING_GUIDE } from '@wuyu/shared';
import type { NarrativePresetConfig as Config, PresetModule } from '@wuyu/shared';
import { useState, type ReactNode } from 'react';
import { Empty, ReadNotice, useRead, type Archive } from '../almanac/index.ts';

type Change = (patch: Partial<Config>) => void;
export const titleOf = (id: string) => PRESET_CATALOG.find(e => e.id===id)!;
const modules = PRESET_CATALOG.filter(e => e.category==='fidelity');
const zones = {BP1:'静态缓存 BP1',Z4:'动态 Z4',Z5:'尾置 Z5',background:'后台'};

export function Choices<T extends string>({label,options,value,choose,describe}:{
  label:string; options:Record<T,string>; value:T; choose:(id:T)=>void; describe?:(id:T)=>string;
}) {
  return <fieldset className="pen-choices"><legend>{label}</legend>
    <div className={describe?'pen-choices-list':'pen-options'}>
      {(Object.keys(options) as T[]).map(key=><button type="button" aria-pressed={value===key} key={key} onClick={()=>choose(key)}>
        <span>{options[key]}{value===key && <Check aria-hidden="true" size={15}/>}</span>
        {describe && <small>{describe(key)}</small>}
      </button>)}
    </div>
  </fieldset>;
}

export function Toggle({label,hint,value,change,tag,children}:{
  label:string;hint:string;value:boolean;change:(v:boolean)=>void;tag?:string;children?:ReactNode;
}) {
  return <section className="pen-switch">
    <button type="button" aria-label={label} aria-pressed={value} onClick={()=>change(!value)}>
      <span><strong>{label}</strong>{tag && <small>{tag}</small>}<span>{hint}</span></span>
      <i aria-hidden="true">{value?'开':'关'}</i>
    </button>{children}
  </section>;
}

export function WritingField({label,limit,value,change,hint}:{
  label:string;limit:number;value:string;change:(s:string)=>void;hint?:string;
}) {
  const count=[...value].length;
  return <label className="pen-field">{label}
    <span className={'folio-count'+(count>limit?' warning':'')}>{count} / {limit}</span>
    <textarea className="field" rows={3} aria-label={label} value={value} placeholder={hint} aria-invalid={count>limit}
      onChange={event=>change(event.currentTarget.value)}/>
    {count>limit && <span role="alert" className="folio-note warning">请再删去 {count-limit} 字。</span>}
  </label>;
}

export function Fidelity({config,change}:{config:Config;change:Change}) {
  return <div className="pen-fidelity">{modules.map(entry=>{
    const key=entry.id as PresetModule;
    const on=config.modules[key];
    return <Toggle key={key} label={entry.titleZh} tag={zones[entry.cacheZone]} hint={entry.summaryZh} value={on}
      change={v=>change({modules:{...config.modules,[key]:v}})}>
      <details><summary>查看实际提示词</summary>
        <p>{!on && '现已关闭。开启后写入以下文字。'}{entry.preview({...config,modules:{...config.modules,[key]:true}})}</p>
      </details>
    </Toggle>;
  })}</div>;
}

export const plans = {
  wuyu_balanced:['五域均衡','默认','随人物与处境调节详略，保留五域本色。'],
  slow_romance:['慢热细品','慢','多留两轮原文，细写相处和街巷声息。'],
  sharp_qiudao:['凌厉求道','快','取短句，紧跟选择与代价，略去过场。'],
} as const;
export function Overview({config,change}:{config:Config;change:Change}) {
  const stats = [
    ['人称',PRESET_LABELS.pov[config.pov]],['提前熔断',config.actionPreconditionBreak?'开':'关'],
    ['总结',PRESET_LABELS.granularity[config.summary.granularity]],['天机切片',config.summary.offstageSliceEnabled?'开':'关'],
    ['叙事保真',Object.values(config.modules).filter(Boolean).length+' / '+modules.length],
  ];
  return <>
    <dl className="pen-stats">{stats.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    <div className="pen-plans">{(Object.keys(plans) as (keyof typeof plans)[]).map(key=>{
      const [title,seal,caption]=plans[key];
      const {pack,packShelf:_,...native}=config;
      const active=!pack&&JSON.stringify(native)===JSON.stringify(PRESET_PLANS[key]);
      return <button type="button" key={key} aria-pressed={active} onClick={()=>change(PRESET_PLANS[key])}>
        <i>{seal}</i><strong>{title}</strong><span>{caption}</span>{active && <Check size={18} aria-hidden="true"/>}
      </button>;
    })}</div>
    <p className="folio-note">选择方案会替换本页全部预设，人物校准条保留。保存后生效。</p>
    <section className="pen-cache"><h4>哪些改动会影响缓存</h4>
      <dl>
        <dt>常驻 BP1</dt><dd>人称、代写、文风和常驻规则跟在卷首。保持不变，模型可复用这段文字，减少重复计费。</dd>
        <dt>场景 BP2</dt><dd>地点与在场人设。换场或关系变化时更新。</dd>
        <dt>历史 BP3</dt><dd>按轮保留原文。中间不插校准条。</dd>
        <dt>动态 Z4</dt><dd>照面间隔、人物校准和日录放在历史后，修改时保留前面的缓存。</dd>
        <dt>尾置 Z5</dt><dd>节奏和首尾提醒紧跟本轮发言，随时调整。</dd>
      </dl>
    </section>
    <button className="quiet pen-default" type="button" onClick={()=>change(PRESET_PLANS.wuyu_balanced)}>恢复默认预设</button>
  </>;
}

export function Sampling({settings}:{settings:()=>void}) {
  return <section className="pen-sampling"><h4>采样参数参考</h4>
    <p className="folio-note">只供对照，保留你在模型设置中手填的值。</p>
    <table><thead><tr><th>角色</th><th>通道</th><th>建议</th></tr></thead>
      <tbody>{SAMPLING_GUIDE.map(r=><tr key={r.channel}><td>{r.role}</td><td>{r.channel}</td><td>{r.values}</td></tr>)}</tbody>
    </table>
    <button className="secondary" type="button" onClick={settings}>前往模型设置</button>
  </section>;
}

export function Patches({archive,focus,notes,update}:{
  archive:Archive; focus:string; notes:Record<string,string>;update:(id:string,note:string)=>void;
}) {
  const cast=useRead(archive.key,archive.api.cast);
  const [query,search]=useState('');
  const [selected,select]=useState(focus);
  if(!cast.data)return <ReadNotice source={cast}/>;
  if(cast.data.headNodeId!==archive.head)return <p role="alert">分支已变动，请刷新存档。</p>;
  const match=cast.data.members.filter(p=>[p.name,p.npcId].some(label=>label.toLowerCase().includes(query.trim().toLowerCase())));
  const npc=match.find(p=>p.npcId===selected || p.entityId===selected) ?? match[0];
  const note=npc && Object.hasOwn(notes,npc.npcId)?notes[npc.npcId] ?? '':'';
  return <>
    <p className="folio-note">只在该人物在场时带入动态区 Z4，历史缓存保持不变。校准说话习惯和反应分寸，不能更改经历或透露密辛。</p>
    <div className="folio-search"><Search size={17}/><input aria-label="查找人物" type="search" value={query}
      onChange={event=>search(event.currentTarget.value)} placeholder="输入姓名"/></div>
    {npc ? <>
      <div className="pen-people" role="group" aria-label="已结识的人物">
        {match.map(m=><button key={m.npcId} type="button" aria-pressed={m.npcId===npc.npcId} onClick={()=>select(m.npcId)}>
          {m.present && <small>在场</small>}{m.name}{!!notes[m.npcId] && <PencilLine size={14} aria-label="已有校准"/>}
        </button>)}
      </div>
      <WritingField label={npc.name+'的人设校准条'} limit={150} value={note} change={s=>update(npc.npcId,s)}
        hint="例如，回信仍用初见时的称呼，急了才喊全名。"/>
      <button className="quiet pen-default" type="button" disabled={!note} onClick={()=>update(npc.npcId,'')}>清除这条校准</button>
    </> : <Empty>{query?'没有找到这位人物。':'还没有结识的道友。'}</Empty>}
  </>;
}
