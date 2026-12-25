import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, CornerDownRight, GitBranch, MapPin, Search, X } from 'lucide-react';
import { CodexDetailSchema, CodexListSchema, TAXONOMY, RegionSchema, type ActiveStorySpine, type CodexScope,
  type CodexCard, type CodexDetail, type CodexList, type StoryArc, type StoryArcCatalog } from '@wuyu/shared';
import { request } from '../net/index.ts';
import { Busy, Failure, regionName } from '../ui/index.ts';
import { portrait, sceneArt } from '../art/index.ts';
import { findLinkedStoryArcsForLore, readStoryArcCatalog, storyArcRegionName, storyArcStamp } from './story-arcs.ts';
import { StoryArcsView } from './StoryArcs.tsx';
import './codex.css';

const labels=new Map(TAXONOMY.map(t=>[t.code,t.nameZh]));
const number=(n:number)=>n.toLocaleString('zh-CN');
const region=(code:string)=>code==='global'?'五域通识':regionName(code);
type CodexTab = CodexScope | 'arcs';
type Query={scope:CodexScope; q:string; category:string; region:string; page:number};
const initial:Query={scope:'seen',q:'',category:'',region:'',page:1};
export function queryString({scope,q,region,category,page}:Query){
  const p=new URLSearchParams({scope,page:String(page),pageSize:'24'});
  if (q.trim()) p.set('q',q.trim());
  if(region)p.set('region',region);
  if(category)p.set('category',category);
  return p.toString();
}
const groupMark=(item:CodexCard)=>({
  npc_core:'人',npc_archetype:'人',location_city:'城',secret_realm:'境',sect_force:'宗',art_technique:'术',
  spirit_beast:'灵',treasure_artifact:'器',herb_flora:'草',pill_medicine:'丹',event_adventure:'缘',rumor_lore:'闻',
} as Record<string,string>)[item.category]??labels.get(item.category)?.slice(0,1)??'志';

export function Detail({entry,trail,visit,back,linkedArcs=[],activeSpines,onOpenArc}:{
  entry:CodexDetail;trail:string[];visit:(id:string)=>void;back:()=>void;
  linkedArcs?:readonly StoryArc[];activeSpines?:ReadonlyMap<string,ActiveStorySpine>;onOpenArc?:((arcId:string)=>void)|undefined;
}){
  const face=portrait(entry.id);
  const [broken,setBroken]=useState(false);
  const related=entry.related.filter(it=>it.id!==entry.id);
  const location=['location_city','canon_geo','canon_rlm','secret_realm'].includes(entry.category);
  const art=face?.src??sceneArt(location?entry.id:null,entry.region);
  return <article className="codex-sheet" aria-label="图鉴详情">
    <button type="button" className={'secondary codex-back'+(trail.length>1?' has-trail':'')} onClick={back}>
      <ArrowLeft size={16}/>{trail.length>1?'返回上条':'返回目录'}
    </button>
    <header className={'codex-painting'+(face?' has-face':'')}>
      {!broken&&<img src={art} style={{objectPosition:face?face.x+'% '+face.y+'%':'50% 46%'}} onError={()=>setBroken(true)} alt=""/>}
      <div><p><MapPin size={15}/>{region(entry.region)}<i/>{entry.source==='dynamic'?'本档新录':labels.get(entry.category)}</p>
        <h3>{entry.title}</h3></div>
    </header>
    <div className="codex-copy">
      <div className="codex-evidence"><span>{entry.seen?'已见':'未见'}</span>
        {entry.seenReasons.length?entry.seenReasons.join(' · '):entry.seen?'本局见闻':'查阅公开资料不会变更剧情。'}</div>
      {entry.summary!==entry.content&&entry.summary!==entry.title&&<p className="codex-lead">{entry.summary}</p>}
      {entry.content!==entry.title&&<div className="codex-body">{entry.content.split(/\n+/u).map((line,i)=>
        <p key={i}>{line}</p>)}</div>}
      {entry.content===entry.title&&<p>目前只知道这个名字。</p>}
      {!!linkedArcs.length&&onOpenArc&&<section className="codex-arc-links" aria-label="关联因果主线">
        <h4><GitBranch size={15}/>关联因果主线</h4>
        <div className="codex-arc-stamps">
          {linkedArcs.map(arc=>{
            const live=activeSpines?.get(arc.id);
            return <button type="button" key={arc.id} className="codex-arc-stamp" onClick={()=>onOpenArc(arc.id)}>
              <span className="codex-stamp">{storyArcStamp(arc)}</span>
              <span>
                <strong>{arc.title}</strong>
                <small>{arc.regions.map(storyArcRegionName).join(' · ')}{live?` · 当前第 ${live.currentStage} 幕`:''}</small>
              </span>
              <ChevronRight size={14}/>
            </button>;
          })}
        </div>
      </section>}
      {!!related.length&&<section className="codex-links"><h4>循迹查阅</h4>
        {related.map(item=><button type="button" key={item.id} onClick={()=>visit(item.id)}>
          <CornerDownRight size={15}/><span>{item.title}</span><ChevronRight size={14}/>
        </button>)}
      </section>}
    </div>
  </article>;
}

export function Codex({saveId,head,initialTab='seen',initialArcCatalog,initialArcId}:{
  saveId:string; head:string; initialTab?:CodexTab|undefined; initialArcCatalog?:StoryArcCatalog|undefined; initialArcId?:string|undefined;
}){
  const [tab,setTab]=useState<CodexTab>(initialTab);
  const [arcFocus,setArcFocus]=useState<string|undefined>(initialArcId);
  const [arcCatalog,setArcCatalog]=useState<StoryArcCatalog|undefined>(initialArcCatalog);
  const [query,setQuery]=useState<Query>({...initial,scope:initialTab==='all'?'all':'seen'});
  const [search,setSearch]=useState('');
  const [list,setList]=useState<CodexList>();
  const [trail,setTrail]=useState<string[]>([]);
  const [detail,setDetail]=useState<CodexDetail>();
  const [error,setError]=useState('');
  const [detailError,setDetailError]=useState('');
  const [attempt,setAttempt]=useState(0);
  const [reading,setReading]=useState(false);
  const [loading,setLoading]=useState(initialTab!=='arcs');
  const pane=useRef<HTMLDivElement>(null);
  const selection=useRef<HTMLButtonElement>(null);
  const pendingOpen=useRef<string>('');
  const base='/api/saves/'+encodeURIComponent(saveId)+'/codex';
  const key=queryString(query);
  const chosen=trail.at(-1);
  const pages=list?Math.max(1,Math.ceil(list.total/list.pageSize)):1;
  useEffect(()=>{ setArcFocus(initialArcId); },[initialArcId]);
  useEffect(()=>{
    if(initialArcCatalog){ setArcCatalog(initialArcCatalog); return; }
    if(tab==='arcs') return;
    const ctrl=new AbortController();
    void readStoryArcCatalog(ctrl.signal,saveId).then(loaded=>{
      if(!ctrl.signal.aborted)setArcCatalog(loaded);
    }).catch(()=>{ /* Optional arc linkage omits gracefully when offline. */ });
    return ()=>ctrl.abort();
  },[head,initialArcCatalog,saveId,tab]);
  const activeSpinesById=useMemo(
    ()=>new Map((arcCatalog?.activeSpines??[]).map(s=>[s.arcId,s])),
    [arcCatalog?.activeSpines],
  );
  function filter(next:Partial<Query>){
    setQuery(q=>({...q,page:1,...next}));
    setReading(false);
  }
  function clear(){
    setSearch('');
    filter({...initial,scope:query.scope});
  }
  function back(){
    if(trail.length>1)setTrail(t=>t.slice(0,-1));
    else {setReading(false);requestAnimationFrame(()=>selection.current?.focus());}
  }
  function switchTab(next:CodexTab){
    setTab(next);
    if(next!=='arcs' && next!==query.scope){
      filter({scope:next,region:'',category:''});
    }
  }
  function openFromArc(loreId:string){
    pendingOpen.current=loreId;
    setTab('all');
    setSearch('');
    setQuery({...initial,scope:'all'});
    setTrail([loreId]);
    setReading(true);
  }
  function openArcFromLore(arcId:string){
    setArcFocus(arcId);
    setTab('arcs');
  }
  useEffect(()=>{
    if(tab==='arcs')return;
    if(search.trim()===query.q)return;
    const timer=setTimeout(()=>filter({q:search.trim()}),220);
    return ()=>clearTimeout(timer);
  },[query.q,search,tab]);
  useEffect(()=>{
    if(tab==='arcs')return;
    const {signal,abort}=newController();
    const keepTarget=pendingOpen.current;
    pendingOpen.current='';
    setLoading(true);setError('');setDetailError('');
    if(!keepTarget){setTrail([]);setReading(false);}
    void request<unknown>(base+'?'+key,{signal}).then(data=>{
      if(signal.aborted)return;
      const next=CodexListSchema.parse(data);
      if(next.headNodeId!==head)throw new Error('head');
      if(!next.items.length&&next.page>1){setQuery(q=>({...q,page:1}));return;}
      setList(next);
      if(keepTarget){setTrail([keepTarget]);setReading(true);}
      else{
        const first=next.items[0];
        if(first)setTrail([first.id]);
      }
    }).catch(e=>{
      if(signal.aborted)return;
      setList(undefined);setError(e instanceof Error&&e.message==='head'?'故事已经翻页，请关闭图鉴后重开。':'图鉴目录暂时读不到。');
    }).finally(()=>{if(!signal.aborted)setLoading(false);});
    return abort;
  },[base,key,attempt,head,tab]);
  useEffect(()=>{
    if(tab==='arcs')return;
    setDetail(undefined);setDetailError('');
    if(!chosen)return;
    const {signal,abort}=newController();
    void request<unknown>(base+'/'+encodeURIComponent(chosen)+'?scope='+query.scope,{signal}).then(data=>{
      if(signal.aborted)return;
      const value=CodexDetailSchema.parse(data);
      if(value.headNodeId!==head||value.id!==chosen)throw new Error('selection');
      setDetail(value);pane.current?.scrollTo(0,0);
    }).catch(()=>{if(!signal.aborted)setDetailError('当前分支暂时读不到这条记录。');});
    return abort;
  },[base,chosen,head,query.scope,tab]);
  const switchBar=(
    <div className="codex-switch" role="tablist" aria-label="图鉴视角">
      {(['seen','all'] as const).map(scope=><button key={scope} type="button" role="tab" aria-selected={tab===scope} aria-pressed={tab===scope}
        onClick={()=>switchTab(scope)}>
        {scope==='seen'?'本局见闻':'公开全书'} <span>{list?number(scope==='seen'?list.seenCount:list.publicCount):'…'}</span>
      </button>)}
      <button type="button" role="tab" aria-selected={tab==='arcs'} aria-pressed={tab==='arcs'}
        onClick={()=>switchTab('arcs')}>
        因果主线 <span>{arcCatalog?number(arcCatalog.arcs.length):'势'}</span>
      </button>
    </div>
  );
  if(tab==='arcs'){
    return <StoryArcsView saveId={saveId} headerSwitch={switchBar} initialCatalog={arcCatalog} initialArcId={arcFocus} onOpenLore={openFromArc}/>;
  }
  const categoryCounts=new Map(list?.categories.map(row=>[String(row.category),row.count]));
  const regionCounts=new Map(list?.regions.map(row=>[String(row.region),row.count]));
  const visible=detail&&detail.id===chosen&&detail.headNodeId===head?detail:undefined;
  return <div className="world-book" data-reading={reading}>
    <section className="codex-index" aria-label="图鉴目录">
      <div className="codex-tools">
        {switchBar}
        <div className="codex-search"><Search size={17}/><input className="field" aria-label="搜索图鉴" placeholder="查名称或简介"
          value={search} maxLength={120} onChange={e=>setSearch(e.target.value)}/>
          {search&&<button type="button" className="quiet" aria-label="清空搜索" onClick={()=>{setSearch('');filter({q:''});}}><X size={16}/></button>}
        </div>
        <div className="codex-filters">
          <select className="field" aria-label="图鉴分类" value={query.category} onChange={e=>filter({category:e.target.value})}>
            <option value="">全部门类</option>
            {TAXONOMY.filter(t=>t.code===query.category||categoryCounts.has(t.code)).map(t=>
              <option key={t.code} value={t.code}>{t.nameZh} ({categoryCounts.get(t.code)??0})</option>)}
          </select>
          <select className="field" aria-label="图鉴地域" value={query.region} onChange={e=>filter({region:e.target.value})}>
            <option value="">全部地域</option>
            {RegionSchema.options.filter(code=>code===query.region||regionCounts.has(code)).map(code=>
              <option key={code} value={code}>{region(code)} ({regionCounts.get(code)??0})</option>)}
          </select>
        </div>
      </div>
      <div className="codex-results" aria-busy={loading} key={key}>
        {error?<Failure message={error} retry={()=>setAttempt(n=>n+1)}/>:loading?<Busy>翻开图鉴</Busy>:!list?.items.length?
          <div className="codex-blank"><BookOpen/><p>{query.scope==='seen'&&!query.q?'此处还没有本局见闻。':'没有找到相符的条目。'}</p>
            {query.scope==='seen'&&<button className="secondary" onClick={()=>switchTab('all')}>查公开全书</button>}
            {(query.q||query.region||query.category)&&<button className="quiet" onClick={clear}>清除筛选</button>}</div>:
          list.items.map(row=><button type="button" key={row.id} aria-pressed={chosen===row.id}
            ref={row.id===trail[0]?selection:undefined} onClick={()=>{setReading(true);setTrail([row.id]);}}>
            <span className="codex-stamp">{groupMark(row)}</span>
            <span><strong>{row.title}</strong><small>{region(row.region)} · {labels.get(row.category)}</small></span>
            {query.scope==='all'&&row.seen&&<i>已见</i>}
          </button>)}
      </div>
      {list&&<footer>
        <span aria-live="polite">{number(list.total)} 条</span>
        <button type="button" className="quiet" aria-label="图鉴上一页" disabled={loading||query.page<=1} onClick={()=>filter({page:query.page-1})}><ChevronLeft size={18}/></button>
        <form key={list.page} onSubmit={e=>{
          e.preventDefault();
          const n=Number(new FormData(e.currentTarget).get('page'));
          if(Number.isInteger(n)&&n>0&&n<=pages&&n!==query.page)filter({page:n});
        }}><input type="number" name="page" min={1} max={pages} aria-label="图鉴页码" defaultValue={list.page}/> / {pages}</form>
        <button type="button" className="quiet" aria-label="图鉴下一页" disabled={loading||query.page>=pages} onClick={()=>filter({page:query.page+1})}><ChevronRight size={18}/></button>
      </footer>}
    </section>
    <div className="codex-right" ref={pane}>
      {detailError?<div className="codex-blank"><p role="alert">{detailError}</p><button className="secondary" onClick={()=>{back();setAttempt(n=>n+1);}}>返回目录并重读</button></div>:
        visible?<Detail key={visible.id} entry={visible} trail={trail} back={back}
          linkedArcs={findLinkedStoryArcsForLore(arcCatalog?.arcs??[],visible.id)}
          activeSpines={activeSpinesById} onOpenArc={openArcFromLore}
          visit={id=>setTrail(t=>[...t.slice(-39),id])}/>:chosen||loading?<Busy>展卷</Busy>:
          <div className="codex-blank"><BookOpen size={38}/><p>查阅过的条目不会改变人物的知情范围。</p></div>}
    </div>
  </div>;
}

function newController(){
  const controller=new AbortController();
  return {signal:controller.signal,abort:()=>controller.abort()};
}
