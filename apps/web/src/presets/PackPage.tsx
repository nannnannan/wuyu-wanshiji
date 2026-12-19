import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronRight, RotateCcw, ScanText, Search } from 'lucide-react';
import { LensViewSchema, PACK_MARKERS, PACK_ROLES, PACKS, PackAvailabilitySchema, PackChoiceSchema, PackIdSchema, packRows,
  PromptPackSchema, updatePackEdit, type LensView, type NarrativePresetConfig, type PackChoice, type PackEdit,
  type PackId, type PackRow, type PromptPack } from '@wuyu/shared';
import { request } from '../net/index.ts';
import { Busy, Failure, Panel } from '../ui/index.ts';
import './packs.css';

type Config=NarrativePresetConfig;
type Change=(next:Partial<Config>)=>void;
const LensBody=lazy(async()=>({default:(await import('../lens/index.ts')).LensBody}));
const n=(value:number)=>value.toLocaleString('zh-CN');
const filters={all:'全部',active:'已开',inactive:'已关',changed:'改过',marker:'资料位',unlisted:'未编排'};
type Filter=keyof typeof filters;
export function switchPack(config:Config,id:PackId|null):Partial<Config>{
  if(!id&&!config.pack)return {};
  const packShelf=(config.packShelf??[]).filter(p=>p.id!==config.pack?.id&&p.id!==id);
  if(config.pack&&config.pack.id!==id)packShelf.push(config.pack);
  return {pack:id?(config.pack?.id===id?config.pack:config.packShelf?.find(p=>p.id===id)??PackChoiceSchema.parse({id})):null,packShelf};
}
export function reposition(rows:PackRow[],choice:PackChoice,slot:number,to:number):PackChoice{
  const order=rows.map(m=>m.slot);
  const i=order.indexOf(slot);
  if(i<0||!Number.isInteger(to)||to<0||to>=rows.length||to===i)return choice;
  order.splice(i,1);order.splice(to,0,slot);
  return {...choice,order};
}
export function filteredRows(rows:PackRow[],term:string,filter:Filter){
  const q=term.trim().toLowerCase();
  return rows.map((row,i)=>({row,index:i})).filter(({row:r})=>
    (filter==='all'||filter==='active'&&r.enabled||filter==='inactive'&&!r.enabled||filter==='changed'&&r.changed
      ||filter==='unlisted'&&!r.listed||filter==='marker'&&r.marker)
    &&(!q||r.name.toLowerCase().includes(q)||r.text.toLowerCase().includes(q)||r.identifier.toLowerCase().includes(q)
      ||r.marker&&PACK_MARKERS[r.identifier]?.includes(q)));
}

function SourcePreview({config,saveId,close}:{config:Config;saveId:string;close:()=>void}){
  const [view,setView]=useState<LensView>();
  const [error,setError]=useState(false);
  useEffect(()=>{
    const ac=new AbortController();
    void request('/api/saves/'+encodeURIComponent(saveId)+'/lens/preview',{method:'POST',body:{config,input:''},signal:ac.signal})
      .then(data=>{if(!ac.signal.aborted)setView(LensViewSchema.parse(data));})
      .catch(()=>{if(!ac.signal.aborted)setError(true);});
    return ()=>ac.abort();
  },[saveId,config]);
  return <Panel title="预设草稿预览" width={1100} icon={<ScanText/>} close={close} kind="edge-panel lens-panel">
    <div className="lens-shell">{error?<Failure message="无法展开，请核对改写长度和本机预设原件。"/>:!view?<Busy>展开模块</Busy>:
      <Suspense fallback={<Busy>装入透镜</Busy>}><LensBody view={view}/></Suspense>}</div>
  </Panel>;
}

function EditRow({row,source,patch,move,index,count}:{row:PackRow;source:PromptPack;
  patch:(p:Partial<PackEdit>|null)=>void;move:(to:number)=>void;index:number;count:number}){
  const [target,setTarget]=useState(String(index+1));
  const [editing,edit]=useState(false);
  const original=source.modules[row.slot]!;
  useEffect(()=>{setTarget(String(index+1));},[index]);
  return <div className="pack-edit">
    <div className="pack-row-tools">
      <small>第</small><input className="field" type="number" aria-label="目标位置" value={target} min={1} max={count} onChange={e=>setTarget(e.target.value)}/>
      <button className="secondary" type="button" onClick={()=>move(Number(target)-1)} disabled={!Number.isInteger(+target)||+target<1||+target>count||+target===index+1}>移至此处</button>
      <button className="quiet" type="button" aria-label="上移一位" disabled={index===0} onClick={()=>move(index-1)}><ArrowUp size={17}/></button>
      <button className="quiet" type="button" aria-label="下移一位" disabled={index===count-1} onClick={()=>move(index+1)}><ArrowDown size={17}/></button>
      <button className="quiet" type="button" disabled={!row.changed} onClick={()=>{patch(null);edit(false);}}>还原本条</button>
    </div>
    {row.marker?<p>资料位 · {PACK_MARKERS[row.identifier]??row.identifier}。位置由编排决定。五域必需的事实和本轮输入仍会保留。</p>:<>
      <div className="pack-row-tools">
        <label>角色 <select className="field" value={row.role} onChange={e=>patch({role:e.target.value as PackRow['role']})}>
          {Object.entries(PACK_ROLES).map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>插入 <select className="field" value={row.depth<0?'relative':'absolute'}
          onChange={e=>patch({depth:e.target.value==='absolute'?0:-1})}>
          <option value="relative">按编排</option><option value="absolute">按对话深度</option>
        </select></label>
        {row.depth>=0&&<label>末尾往前 <input className="field" type="number" min={0} max={999} value={row.depth}
          onChange={e=>patch({depth:Math.max(0,Math.min(999,Math.floor(+e.target.value)))})}/> 条</label>}
      </div>
      {row.text.includes('<%')&&<p className="warning">此条需要执行模板脚本，仅保留原文。可改成普通文字再使用。</p>}
      {editing?<textarea className="field" rows={9} maxLength={170000} aria-label="改写模块" spellCheck={false}
        value={row.text} onChange={e=>patch({text:e.target.value})}/>:<pre tabIndex={0}>{row.text||'原件留空。'}</pre>}
      <div className="pack-row-tools">
        <button className="secondary" type="button" onClick={()=>edit(!editing)}>{editing?'收起编辑':'改写本条'}</button>
        {row.text!==original.text&&<details><summary>对照原文</summary><pre tabIndex={0}>{original.text}</pre></details>}
      </div>
    </>}
    <small>原件第 {row.slot+1} 条 · {row.identifier}</small>
  </div>;
}

function Editor({choice,change,source}:{choice:PackChoice;change:(value:PackChoice)=>void;source:PromptPack}){
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState<Filter>('all');
  const [opened,setOpened]=useState<number|null>(null);
  const rows=packRows(source,choice);
  const shown=filteredRows(rows,search,filter);
  const enabled=rows.filter(r=>r.enabled);
  const {params}=source;
  const vars=[...new Set(rows.flatMap(row=>[...row.text.matchAll(/\{\{xbgetvar::([^{}]+)\}\}/giu)].map(m=>m[1]!)))];
  function replace(next:PackChoice){
    if((choice.edits.length||choice.order||choice.bindings?.length)&&!window.confirm('这会还原本套预设的模块调整，继续吗？'))return;
    change(next);setOpened(null);setFilter('all');setSearch('');
  }
  const toggle=(row:PackRow)=>change(updatePackEdit(choice,row.slot,{enabled:!row.enabled}));
  return <section className="pack-editor">
    <div className="pack-summary">
      <div><strong>{PACKS[choice.id].title}</strong> <span>{enabled.length} / {rows.length} 项开启</span></div>
      {source.profiles.length>1&&<select className="field" aria-label="原件编排" value={choice.profile}
        onChange={e=>replace(PackChoiceSchema.parse({id:choice.id,profile:Number(e.target.value)}))}>
        {source.profiles.toReversed().map(p=><option key={p.id} value={p.id}>编排 {p.id} · {p.order.length} 项</option>)}
      </select>}
      <button className="quiet" type="button" onClick={()=>replace(PackChoiceSchema.parse({id:choice.id,profile:choice.profile}))}>
        <RotateCcw size={15}/>恢复原件</button>
    </div>
    <details className="pack-options">
      <summary>原件参数与适配范围</summary>
      <p>{source.filename} · 采样温度 {params.temperature} · Top P {params.topP} · Top K {params.topK||'未指定'} · 窗口 {n(params.context)} 词元</p>
      <label><input type="checkbox" checked={choice.sampling} onChange={e=>change({...choice,sampling:e.target.checked})}/>
        使用原件采样与推理档位，角色单独设置优先</label>
      <label><input type="checkbox" checked={choice.outputLimit} onChange={e=>change({...choice,outputLimit:e.target.checked})}/>
        沿用原件输出上限 {n(params.maxOutput)} 词元，仍受所选模型限制</label>
      <label><input type="checkbox" checked={choice.mixNative} onChange={e=>change({...choice,mixNative:e.target.checked})}/>
        叠加五域的人称、行文与节奏设置</label>
      <p>开场主笔与后续正文会读入启用的文字。五域保留事实、知情范围和对白格式。通道可能合并相邻消息。</p>
      <p>正文、行动选项、摘要和时间栏由五域识别。原件的 {source.regex} 条正则和 {source.scripts} 个顶层脚本仅保存在本机，不执行。可用草稿预览核对宏和资料位。</p>
      <small>原件扩展 · {source.extensions.join('、')||'无'}</small>
      {!!vars.length&&<details><summary>补填插件变量 · {vars.length} 项</summary>
        {vars.map(key=><label className="pack-variable" key={key}>{key}
          <textarea className="field" rows={2} placeholder="留空时不插入" maxLength={8000}
            value={choice.bindings?.find(v=>v.key===key)?.value??''} onChange={e=>{
              const bindings=(choice.bindings??[]).filter(v=>v.key!==key);
              if(e.target.value)bindings.push({key,value:e.target.value});
              change({...choice,bindings});
            }}/>
        </label>)}</details>}
    </details>
    <div className="pack-search">
      <label><Search size={17}/><input className="field" placeholder="按模块名或原文查找" type="search" value={search}
        aria-label="查找预设模块" onChange={e=>setSearch(e.target.value)}/></label>
      <select className="field" value={filter} aria-label="筛选预设模块" onChange={e=>setFilter(e.target.value as Filter)}>
        {Object.entries(filters).map(([value,title])=><option key={value} value={value}>{title}</option>)}
      </select>
    </div>
    <div className="pack-rows" aria-label="提示词模块">{shown.map(({row,index})=>{
      const open=opened===row.slot;
      return <div key={row.slot} data-muted={!row.enabled}>
        <div className="pack-row">
          <input type="checkbox" aria-label={'启用 '+row.name} checked={row.enabled} onChange={()=>toggle(row)}/>
          <button type="button" aria-expanded={open} onClick={()=>setOpened(open?null:row.slot)}>
            <span>{String(index+1).padStart(2,'0')}</span>
            <strong>{row.marker?PACK_MARKERS[row.identifier]??row.name:row.name}
              {row.changed&&<em>改</em>}{!row.listed&&<em>未编排</em>}</strong>
            <small>{row.marker?'资料位':PACK_ROLES[row.role]+(row.depth>=0?' · 深度 '+row.depth:' · '+n([...row.text].length)+' 字')}</small>
            <ChevronRight size={15}/>
          </button>
        </div>
        {open&&<EditRow row={row} source={source} index={index} count={rows.length}
          patch={patch=>change(updatePackEdit(choice,row.slot,patch))} move={to=>change(reposition(rows,choice,row.slot,to))}/>}
      </div>;
    })}{!shown.length&&<p className="folio-note">没有匹配的模块。</p>}</div>
  </section>;
}

export function PackPage({config,change,saveId}:{config:Config;change:Change;saveId:string}){
  const choice=config.pack;
  const id=choice?.id;
  const [source,setSource]=useState<PromptPack>();
  const [available,setAvailable]=useState<PackId[]>();
  const [error,setError]=useState(false);
  const [attempt,retry]=useState(0);
  const [preview,show]=useState(false);
  useEffect(()=>{
    const ac=new AbortController();const signal=ac.signal;
    setError(false);
    void request('/api/preset-packs',{signal}).then(value=>{
      if(!signal.aborted)setAvailable(PackAvailabilitySchema.parse(value).filter(row=>row.available).map(row=>row.id));
    }).catch(()=>{if(!signal.aborted)setError(true);});
    if(id)void request('/api/preset-packs/'+id,{signal}).then(value=>{
      if(!signal.aborted)setSource(PromptPackSchema.parse(value));
    }).catch(()=>{if(!signal.aborted)setError(true);});
    return ()=>ac.abort();
  },[id,attempt]);
  return <div className="packs">
    <div className="pack-covers">{PackIdSchema.options.map(key=>{
      const pack=PACKS[key];
      const missing=available&&!available.includes(key);
      return <button key={key} data-book={key} type="button" disabled={!!missing||!available} aria-pressed={key===id}
        onClick={()=>{if(key!==id)change(switchPack(config,key));}}>
        <span>{missing?'原件不可用':pack.count+' 项'}</span><strong>{pack.title}</strong>
        <small>{key==='v085'?'v0.85_-_.json':pack.edition}</small>{key===id&&<Check size={17}/>}
      </button>;
    })}</div>
    <div className="pack-actions">
      <button className="secondary" type="button" disabled={!id} onClick={()=>change(switchPack(config,null))}>切回五域原生</button>
      <button className="secondary" type="button" onClick={()=>show(true)}><ScanText size={16}/>预览草稿</button>
    </div>
    {error?<Failure message="预设未能加载。请核对本机原件是否齐全。" retry={()=>retry(n=>n+1)}/>:
      !choice?<p className="folio-note">选一套查看原文，保存后在本档生效。预设会把启用的文字交给主笔模型，请先核对内容。切换时各套改动会分别保留。</p>
        :source?.id===id&&source?<Editor source={source} choice={choice} key={id} change={pack=>change({pack})}/>:<Busy>核对原件</Busy>}
    {preview&&<SourcePreview close={()=>show(false)} config={config} saveId={saveId}/>}
  </div>;
}
