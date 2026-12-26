import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ChevronDown, ChevronRight, ClipboardCopy, Compass, EyeOff, Feather, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { LENS_GROUPS, LensViewSchema, PACK_ROLES, PACKS, ROLE_SPECS, RoleTextSchema, type AgentRole,
  type Granularity, type LensBlock, type LensGroup, type LensStoryTrace, type LensView, type StoryArcPhase, type TreeNode } from '@wuyu/shared';
import { request } from '../net/index.ts';
import { Busy, Failure } from '../ui/index.ts';
import './lens.css';

const fmt=(n:number)=>n.toLocaleString('zh-CN');
const modes={preview:'当前预览',recorded:'本次装配',frozen:'存档原稿',local:'本地开场',unavailable:'无原稿'};
const kinds={preview:'未发送',opening:'开场',normal:'落笔',swipe:'换稿',continue:'续写',after_edit:'改写'};
const phaseNames:Record<StoryArcPhase,string>={rumor:'风起初兆',escalation:'局势激化',climax:'劫难高潮',aftermath:'余波清算'};
const matchNames:Record<string,string>={
  crisis:'关联危机',fortune:'机缘线索',npc:'在场人物',actor:'在场人物',lore:'近期词条',
  region:'地域势局',hook:'未结伏笔',pact:'未结契约',cross_arc:'跨线呼应',
};
const granularityNames:Record<Granularity,string>={0:'未入',1:'名片',2:'简卡',3:'正文'};
const colors:Record<LensGroup,string>={rules:'#315d56',pack:'#a77432',player:'#217f76',scene:'#50798d',lore:'#956044',history:'#67885f',
  state:'#8f6083',input:'#a14232',ending:'#4f5a8c',protected:'#7a746b'};
const LENS_SECRET_RE=/(?:content_secret|secretHint|secret_gate|affinity_hidden|已解锁里层[：:]?)/giu;
const cleanTrace=(text:string)=>text.replace(/\u2014+/gu,'，').replace(LENS_SECRET_RE,'').replace(/\s+/gu,' ').trim();
type Selection=LensGroup|'all';
export function summarizeBlocks(blocks:LensBlock[]){
  const groups=new Map<LensGroup,number>();
  let total=0;
  for(const b of blocks){total+=b.chars;groups.set(b.group,(groups.get(b.group)??0)+b.chars);}
  return {total,groups:[...groups].map(([key,chars])=>({key,chars,share:total?chars/total:0}))};
}
export function textForBlocks(blocks:LensBlock[]){
  return blocks.map(b=>'【'+b.title+' · '+PACK_ROLES[b.role]+'】\n'+(b.text??'')+(b.masked?'\n〔'+b.masked+'〕':'')).join('\n\n');
}
function Highlight({text,search}:{text:string;search:string}){
  const first=text.toLowerCase().indexOf(search.toLowerCase());
  if(!search||first<0)return <>{text}</>;
  return <>{text.slice(0,first)}<mark>{text.slice(first,first+search.length)}</mark>{text.slice(first+search.length)}</>;
}
function formatMatchTag(token:string):string{
  const prefix=token.split(':')[0]??token;
  return matchNames[prefix]??token;
}
function StoryTracePanel({trace,openArc}:{trace:LensStoryTrace;openArc?:((arcId:string)=>void)|undefined}){
  if(!trace.spines.length&&!trace.arcSources.length)return null;
  const placedCount=trace.arcSources.filter(s=>s.placed).length;
  return <details className="lens-story-trace" open>
    <summary>
      <Compass size={15}/>
      <strong>因果主线与激活追踪</strong>
      <span>主线 {trace.spines.length} 条 · 牵引词条 {placedCount}/{trace.arcSources.length} 入窗</span>
      <ChevronDown size={16}/>
    </summary>
    <div className="lens-trace-body">
      {trace.spines.length>0&&<ul className="lens-trace-spines">
        {trace.spines.map(spine=><li key={spine.arcId}>
          <div className="lens-trace-head">
            <strong>{cleanTrace(spine.title)}</strong>
            <span className="lens-trace-stage">第 {spine.currentStage} 幕 · {phaseNames[spine.currentPhase]}</span>
            {openArc&&<button type="button" className="quiet lens-trace-jump" onClick={()=>openArc(spine.arcId)}>
              查看全貌<ChevronRight size={14}/>
            </button>}
          </div>
          <p className="lens-trace-act">{cleanTrace(spine.currentActTitle)}</p>
          {spine.matchedBy.length>0&&<div className="lens-trace-tags">
            {[...new Set(spine.matchedBy.map(formatMatchTag))].map(label=><span key={label}>{label}</span>)}
          </div>}
        </li>)}
      </ul>}
      {trace.arcSources.length>0&&<div className="lens-trace-sources" aria-label="主线牵引词条入窗情况">
        {trace.arcSources.map(src=><span key={src.id} className={src.placed?'lens-trace-chip placed':'lens-trace-chip'}
          title={src.id}>
          <b>{cleanTrace(src.title)}</b>
          <i>{src.placed
            ?`已入窗 · ${src.slot ?? 'C'}槽${src.granularity!==undefined?' · '+granularityNames[src.granularity]:''}`
            :`未入窗 · ${src.reason ?? '未选中'}`}</i>
        </span>)}
      </div>}
    </div>
  </details>;
}
function Block({block:b,ordinal,search,initial,copy}:{block:LensBlock;ordinal:number;search:string;initial:boolean;copy:(value:string)=>void}){
  const [open,setOpen]=useState(initial);
  const shown=open||!!search;
  return <li className="lens-block" style={{'--tone':colors[b.group]} as CSSProperties}>
    <button className="lens-label" type="button" aria-expanded={shown} onClick={()=>setOpen(!open)} disabled={!!search}>
      <span>{String(ordinal).padStart(2,'0')}</span>
      <strong>{b.title}</strong>
      <span className="lens-author">{PACK_ROLES[b.role]}</span>
      <span>{fmt(b.chars)} 字</span>
      {b.text===undefined?<EyeOff size={15}/>:<ChevronDown size={17}/>}
    </button>
    {shown&&<div className="lens-content">
      {b.text!==undefined&&<pre tabIndex={0}><Highlight text={b.text} search={search}/></pre>}
      <div>{b.masked&&<p><ShieldCheck size={15}/>{b.masked}</p>}{b.cache&&<small>缓存分界</small>}
        {b.text&&<button type="button" className="quiet" onClick={()=>copy(b.text!)}><ClipboardCopy size={14}/>复制本段</button>}</div>
    </div>}
  </li>;
}
export function LensBody({view,openArc}:{view:LensView;openArc?:((arcId:string)=>void)|undefined}){
  const [group,setGroup]=useState<Selection>('all');
  const [filter,setFilter]=useState('');
  const [all,setAll]=useState<boolean|null>(null);
  const [notice,setNotice]=useState('');
  const [limit,more]=useState(60);
  const {total,groups}=useMemo(()=>summarizeBlocks(view.blocks),[view]);
  const q=filter.trim().toLowerCase();
  const shown=useMemo(()=>view.blocks.map((block,i)=>({block,ordinal:i+1})).filter(({block})=>
    (group==='all'||block.group===group)&&(!q||[block.text,block.title,LENS_GROUPS[block.group],PACK_ROLES[block.role]]
      .some(text=>text?.toLowerCase().includes(q)))),[view,group,q]);
  const copy=async(value:string)=>{
    try { await navigator.clipboard.writeText(value);setNotice('已复制可见内容'); }
    catch {setNotice('复制失败，可选中文字手动复制。');}
  };
  function select(key:Selection){setGroup(key);setAll(null);more(60);setNotice('');}
  const {usage,pack,storyTrace}=view;
  return <div className="lens-layout">
    <aside className="lens-outline">
      <div className="lens-figure">
        <span>{modes[view.mode]} · {kinds[view.kind]}</span>
        <h3>{fmt(total)} <small>字</small></h3>
        <div className="lens-graph" role="img" aria-label={groups.map(g=>LENS_GROUPS[g.key]+' '+fmt(g.chars)+' 字').join('，')}>
          {groups.map(g=><i key={g.key} style={{width:g.share*100+'%',background:colors[g.key]}}/>)}
        </div>
      </div>
      <select className="field lens-select" aria-label="选择提示词模块" value={group} onChange={e=>select(e.target.value as Selection)}>
        <option value="all">全部消息 · {view.blocks.length} 段</option>
        {groups.map(g=><option key={g.key} value={g.key}>{LENS_GROUPS[g.key]} · {fmt(g.chars)} 字 · {(g.share*100).toFixed(1)}%</option>)}
      </select>
      <nav aria-label="按提示词模块筛选">
        <button type="button" aria-pressed={group==='all'} onClick={()=>select('all')}><strong>全部消息</strong><span>{view.blocks.length} 段</span></button>
        {groups.map(g=><button type="button" key={g.key} aria-pressed={group===g.key} onClick={()=>select(g.key)}
          title={fmt(g.chars)+' 字 · '+(g.share*100).toFixed(1)+'%'}>
          <i style={{background:colors[g.key]}}/><strong>{LENS_GROUPS[g.key]}</strong><span>{fmt(g.chars)} 字</span>
        </button>)}
      </nav>
      <div className="lens-count">
        {view.capacity!==undefined&&view.used!==undefined&&<p>窗口估算 <b>{fmt(view.used)} / {fmt(view.capacity)}</b> {view.unit==='tokens'?'词元':'字'}</p>}
        {usage&&<p>通道回报 <b>输入 {fmt(usage.inputTokens)} · 输出 {fmt(usage.outputTokens)}</b> 词元
          {usage.cacheReadTokens>0&&'，其中缓存命中 '+fmt(usage.cacheReadTokens)}</p>}
        {(!!view.excluded||!!view.truncated)&&<p>未带入 {view.excluded??0} 项，截短 {view.truncated??0} 项</p>}
      </div>
    </aside>
    <section className="lens-reader" aria-label="提示词正文">
      <div className="lens-tools">
        <label><Search size={16}/><input className="field" placeholder="查本组提示词" type="search" aria-label="查本组提示词" value={filter}
          onChange={e=>{setFilter(e.target.value);more(60);}}/></label>
        <button className="quiet" type="button" disabled={!!q} onClick={()=>setAll(all===true?false:true)}>{all?'收起':'展开'}全部</button>
        <button className="quiet" type="button" disabled={!shown.length} onClick={()=>void copy(textForBlocks(shown.map(b=>b.block)))}>
          <ClipboardCopy size={15}/>复制所见</button>
      </div>
      {notice&&<p className="lens-feedback" role="status">{notice}</p>}
      <div className="lens-list" key={group}>
        {pack&&<div className="lens-pack">
          <b>{PACKS[pack.id].title}</b> 启用 {pack.enabled} 项，{pack.variables.length} 项赋值或留空，{pack.omitted.length} 项略过。
          {!!pack.unresolved.length&&<p>未展开 {pack.unresolved.join('、')}</p>}
        </div>}
        {storyTrace&&<StoryTracePanel trace={storyTrace} openArc={openArc}/>}
        {view.notice.map(n=><p className="lens-note" key={n}>{n}</p>)}
        <ol key={String(all)}>{shown.slice(0,limit).map(({block,ordinal},i)=><Block block={block} key={ordinal} ordinal={ordinal}
          search={q} initial={all??(i===0||block.group==='input')} copy={copy}/>)}</ol>
        {!shown.length&&<p className="lens-note">本组没有匹配的段落。</p>}
        {shown.length>limit&&<button className="secondary" type="button" onClick={()=>more(n=>n+60)}>再看 {Math.min(60,shown.length-limit)} 段</button>}
      </div>
    </section>
  </div>;
}
function RoleDrafts(){
  const [roles,setRoles]=useState<{role:AgentRole;text:string}[]>();
  const [selected,select]=useState<AgentRole>('narrator');
  const [failure,setFailure]=useState(false);
  useEffect(()=>{
    const ctrl=new AbortController();
    void request('/api/prompt-roles',{signal:ctrl.signal}).then(raw=>{if(!ctrl.signal.aborted)setRoles(RoleTextSchema.parse(raw));})
      .catch(()=>{if(!ctrl.signal.aborted)setFailure(true);});
    return ()=>ctrl.abort();
  },[]);
  if(failure)return <Failure message="无法读取分工底稿，请重新打开透镜。"/>;
  if(!roles)return <Busy>读取分工</Busy>;
  const value=roles.find(r=>r.role===selected)!;
  return <div className="lens-layout lens-roles">
    <aside className="lens-outline">
      <select className="field lens-select" aria-label="选择角色职责" value={selected} onChange={e=>select(e.target.value as AgentRole)}>
        {roles.map(r=><option key={r.role} value={r.role}>{ROLE_SPECS[r.role].nameZh} · {fmt([...r.text].length)} 字</option>)}
      </select>
      <nav aria-label="角色分工">
      {roles.map(r=><button key={r.role} type="button" aria-pressed={r.role===selected} onClick={()=>select(r.role)}>
        <strong>{ROLE_SPECS[r.role].nameZh}</strong><span>{fmt([...r.text].length)} 字</span></button>)}
    </nav></aside>
    <div className="lens-list" key={value.role}>
      <h3>{ROLE_SPECS[value.role].nameZh}</h3><p className="lens-note">通用职责原文，不含存档里的私密资料和模型推理。</p>
      <pre tabIndex={0}>{value.text}</pre>
    </div>
  </div>;
}

export function PromptLens({saveId,head,path,focus,input,presets,openArc}:{
  saveId:string;head:string;path:TreeNode[];focus:string;input:string;presets:()=>void;
  openArc?:((arcId:string)=>void)|undefined;
}){
  const nodes=path.filter(n=>!n.hidden&&!n.edited&&n.role==='narrator');
  const [selected,select]=useState(focus||nodes.at(-1)?.id||'');
  const [tab,setTab]=useState<'view'|'preview'|'roles'>(selected?'view':'preview');
  const [view,setView]=useState<LensView>();
  const [error,setError]=useState('');
  const [version,refresh]=useState(0);
  const base='/api/saves/'+encodeURIComponent(saveId)+'/lens';
  useEffect(()=>{
    if(tab==='roles')return;
    const ctrl=new AbortController();
    setError('');setView(undefined);
    const pending=tab==='preview'?request(base+'/preview',{method:'POST',body:{input},signal:ctrl.signal}):
      request(base+(selected?'?nodeId='+encodeURIComponent(selected):''),{signal:ctrl.signal});
    void pending.then(raw=>{
      if(ctrl.signal.aborted)return;
      const next=LensViewSchema.parse(raw);
      if(next.headNodeId!==head)throw new Error('head');
      setView(next);
    }).catch(e=>{if(!ctrl.signal.aborted)setError(e instanceof Error&&e.message==='head'?'分支有变化，请重新打开透镜。':'这一回没有可读的提示词，请切换回合或查看预览。');});
    return ()=>ctrl.abort();
  },[base,head,selected,tab,version,input]);
  return <div className="lens-shell">
    <header className="lens-tabs">
      {([['view','回合实录'],['preview','下回预览'],['roles','分工底稿']] as const).map(([key,title])=>
        <button key={key} type="button" aria-pressed={tab===key} onClick={()=>setTab(key)}>{title}</button>)}
      {tab==='view'&&!!nodes.length&&<select className="field" aria-label="选择回合" value={selected} onChange={e=>select(e.target.value)}>
        {nodes.map((n,i)=><option key={n.id} value={n.id}>{i+1} · {n.content.slice(0,25)}</option>).reverse()}
      </select>}
      {tab!=='roles'&&<button className="quiet" aria-label="刷新透镜" title="刷新透镜" onClick={()=>refresh(n=>n+1)}><RefreshCw size={16}/></button>}
      <button type="button" className="quiet lens-change" onClick={presets}><Feather size={16}/>行文预设</button>
    </header>
    {tab==='roles'?<RoleDrafts/>:error?<Failure message={error} retry={()=>refresh(n=>n+1)}/>:!view?<Busy>核对主笔消息</Busy>:
      !view.blocks.length?<div className="lens-empty"><EyeOff size={30}/><p>{view.notice.join(' ')}</p>
        <button className="secondary" onClick={()=>setTab('preview')}>预览下一回提示词</button></div>:
        <LensBody key={tab+selected+version} view={view} openArc={openArc}/>}
  </div>;
}
