import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, BookmarkPlus, BookUser, Check, FileUp, Feather, Trash2 } from 'lucide-react';
import { PackAvailabilitySchema, PackIdSchema, PACKS, PLAYER_PERSONA_FIELDS, publicPlayerDetail, resolvePathLabel, resolveRoleLabel,
  type PackId, type PlayerPersonaKey } from '@wuyu/shared';
import { Panel, remember } from '../ui/index.ts';
import { request } from '../net/index.ts';
import type { Draft } from './choices.ts';
import { hints, omitted, optionsFor, parseTemplate, personaField, serializeTemplate, toggleWord, type Template } from './personas.ts';

type Props={draft:Draft;update:(value:Partial<Draft>)=>void};
export function PersonaFields({draft,update,fields}:Props&{fields:readonly PlayerPersonaKey[]}){
  return <div className="persona-fields">{fields.map(key=>{
    const {label,max}=personaField(key);
    const value=draft.persona?.[key]??'';
    const choices=optionsFor[key];
    const size=[...value].length;
    const change=(v:string)=>update({persona:{...draft.persona,[key]:[...v].slice(0,max).join('')}});
    const field={id:'persona-'+key,'aria-label':label,placeholder:hints[key],value,className:'field',autoComplete:'off'};
    return <div className={'persona-item field-'+key} key={key}>
      <label htmlFor={field.id}>{label}{(size>0||max>=400)&&<small>{size} / {max}</small>}</label>
      {max<=160?<input {...field} onChange={e=>change(e.target.value)}/>:
        <textarea {...field} rows={max>500?4:2} onChange={e=>change(e.target.value)}/>}
      {choices&&<div className="persona-suggestions">
        {choices.map(option=>{
          const word=key==='spiritRoot'?option+'灵根':option;
          const chosen=value.split('、').includes(word);
          return <button type="button" key={option} aria-pressed={chosen} disabled={!chosen&&size+word.length+1>max}
            onClick={()=>change(key==='gender'?(chosen?'':word):toggleWord(value,word))}>{option}</button>;
        })}
      </div>}
      {value.trim()&&!publicPlayerDetail(value)&&<p className="field-note persona-warning">内容会存档，但含控制符、指令或标签，不会带入主笔。请改用普通文字。</p>}
    </div>;
  })}</div>;
}

export function PackSelector({value,choose}:{value:PackId|'';choose:(id:PackId|'')=>void}){
  const [available,setAvailable]=useState<PackId[]>();
  const [error,setError]=useState(false);
  useEffect(()=>{
    const ctrl=new AbortController();
    void request('/api/preset-packs',{signal:ctrl.signal}).then(data=>{
      if(!ctrl.signal.aborted)setAvailable(PackAvailabilitySchema.parse(data).filter(row=>row.available).map(r=>r.id));
    }).catch(()=>{if(!ctrl.signal.aborted)setError(true);});
    return ()=>ctrl.abort();
  },[]);
  return <div className="opening-packs">
    <label><span><Feather size={17}/>行文预设</span>
      <select className="field" aria-label="开局行文预设" value={value} onChange={e=>choose(e.target.value as PackId|'')}>
        <option value="">五域均衡</option>
        {PackIdSchema.options.map(id=><option key={id} value={id} disabled={!available?.includes(id)}>{PACKS[id].title}
          {id==='v085'?'':' · '+PACKS[id].edition}{available&&!available.includes(id)?'（缺原件）':''}</option>)}
      </select>
    </label>
    <p className="field-note">{error?'酒馆预设暂时不可用，仍可用五域原生开局。':value?
      '选用原件默认编排，启用的文字会交给主笔。脚本不执行。本地开场从下一次落笔起生效。':'开局后也能在“行文预设”里切换和改写。'}</p>
  </div>;
}

export function ReviewPersona({draft:d,place}:{draft:Draft;place:string}){
  const blocked=omitted(d);
  const info=[
    ...PLAYER_PERSONA_FIELDS.map(f=>[f.label,d.persona?.[f.key]] as const),
    ['天赋',d.gifts],['前世因缘',d.past],['心中执念',d.obsession],
    ['反派立场',d.stance?{latent:'潜伏',hostile:'敌对',withdrawn:'退隐'}[d.stance]:''],
  ].filter(([,value])=>value?.trim());
  return <div className="persona-review">
    <p className="field-note">落印后，人设写进本档常驻世界书。主笔每回合都会读到，司书另记本支经历。</p>
    <div className="persona-heading"><span>{[...d.name.trim()][0]||'名'}</span><div><h3>{d.name.trim()||'未署名'}</h3>
      <p>{resolveRoleLabel(d.role,d.custom)} · {resolvePathLabel(d.path)}</p><p>{place}</p></div></div>
    {!!blocked.length&&<p className="field-note persona-warning">{blocked.join('、')} 含特殊标记。请检查，主笔只接收普通文字。</p>}
    <dl>{info.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </div>;
}
const shelfKey='player-templates.v1';
function loadTemplates():Template[]{
  const data:unknown=JSON.parse(localStorage.getItem('wuyu.'+shelfKey)??'[]');
  if(!Array.isArray(data))throw new Error('Invalid template shelf');
  return data.map(parseTemplate);
}
export function TemplateShelf({draft,close,load}:{draft:Draft;close:()=>void;load:(template:Template)=>void}){
  const file=useRef<HTMLInputElement>(null);
  const [label,rename]=useState(draft.name.trim());
  const [items,setItems]=useState<Template[]>([]);
  const [tip,setTip]=useState('');
  const [fault,setFault]=useState('');
  const [pending,setPending]=useState<Template>();
  useEffect(()=>{
    try {setItems(loadTemplates());} catch {setFault('本机人设册读不到，仍可单独导出当前人设。');}
  },[]);
  function persist(t:Template,remove=false){
    try{
      const latest=loadTemplates();
      const old=latest.find(row=>row.label===t.label);
      if(old&&!window.confirm(remove?'从本机人设册移除「'+t.label+'」？已经建立的存档会保留。':'要用当前人设替换本机「'+t.label+'」吗？'))return;
      const next=latest.filter(row=>row.label!==t.label);
      if(!remove)next.unshift(t);
      if(!remember(shelfKey,next))throw new Error('storage');
      setItems(next);setFault('');setTip(remove?'已从人设册移除。':'已存到本机人设册。');
    }catch{setFault('人设册无法写入，请检查浏览器存储。可以先导出人设文件。');}
  }
  function useDraft(download=false){
    try{
      const template=serializeTemplate(draft,label);
      setFault('');
      if(!download){persist(template);return;}
      const url=URL.createObjectURL(new Blob([JSON.stringify(template,null,2)],{type:'application/json'}));
      const link=document.createElement('a');link.href=url;link.download='五域人设-'+template.label+'.json';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),2000);
    }catch(error){setFault(error instanceof Error?error.message:'请核对当前人设。');}
  }
  function useTemplate(t:Template){
    if(!window.confirm('把「'+t.label+'」套到当前入世帖？姓名和身世会替换，初见对象与落脚处保留。'))return;
    load(t);close();
  }
  return <Panel title="我的人设" icon={<BookUser/>} width={680} close={close}>
    <div className="template-shelf">
      <p>把这份人设留在当前浏览器，下次开局可以直接套用。换设备时可用人设文件。</p>
      <label>人设名<input className="field" maxLength={50} value={label} onChange={e=>rename(e.target.value)} placeholder="给这份人设起名"/></label>
      <div>
        <button className="primary" type="button" onClick={()=>useDraft()}><BookmarkPlus size={17}/>存为模板</button>
        <button className="secondary" type="button" onClick={()=>useDraft(true)}><ArrowDownToLine size={16}/>导出当前</button>
        <button className="secondary" type="button" onClick={()=>file.current?.click()}><FileUp size={16}/>导入人设</button>
        <input ref={file} hidden type="file" aria-label="导入人设文件" accept=".json,application/json" onChange={async e=>{
          const selected=e.target.files?.[0];e.currentTarget.value='';
          if(!selected)return;
          setFault('');setPending(undefined);setTip('');
          try{
            if(selected.size>100_000)throw new Error('size');
            setPending(parseTemplate(JSON.parse(await selected.text())));
          }catch{setFault('请选用本游戏导出的人设 JSON，大小不超过 100 KB。');}
        }}/>
      </div>
      {fault?<p role="alert" className="persona-warning">{fault}</p>:tip&&<p role="status">{tip}</p>}
      {pending&&<div className="template-pending"><span>已读取「{pending.label}」 · {pending.character.name}</span>
        <button type="button" className="secondary" onClick={()=>useTemplate(pending)}><Check size={16}/>套用文件</button></div>}
      <h3>本机人设册</h3>
      {!items.length&&!fault&&<p>人设册里还没有模板。</p>}
      {items.map(t=><article key={t.label}>
        <div><h4>{t.label}</h4>
          <p>{t.character.name} · {resolveRoleLabel(t.character.rolePosition,t.character.customRoleLabel)}</p>
          <p>{t.character.obsession}</p></div>
        <button type="button" className="secondary" onClick={()=>useTemplate(t)}>套用</button>
        <button type="button" className="quiet" aria-label={'移除模板 '+t.label} onClick={()=>persist(t,true)}><Trash2 size={16}/></button>
      </article>)}
    </div>
  </Panel>;
}
