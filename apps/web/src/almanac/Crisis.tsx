import { useEffect, useState, type FormEvent } from 'react';
import { Check, ChevronRight, Compass, Feather, GitBranch, Search, Wind } from 'lucide-react';
import { realmLabel, REALM_MAJORS, RegionSchema, type CrisisPool, type CrisisStage,
  type PublicCrisisTemplate, type RealmStage, type Region, type SaveCrisis, type StoryArcCatalog } from '@wuyu/shared';
import { failureText, regionName } from '../ui/index.ts';
import { crisisPatch, filterCatalog, findArcsForCrisis, nextStages, poolNames, pools, poolState, stages, timeline } from './crisis.ts';
import { readAlmanacStoryArcs } from './gateway.ts';
import { Links } from './Links.tsx';
import { Empty, ReadNotice, Split, type EditGuard } from './Workbench.tsx';
import type { Archive } from './useArchive.ts';

type Target = {template?:string; instance?:string};
type Props = {
  archive: Archive;
  guard: EditGuard;
  target: Target;
  go: (page:'active'|'history'|'catalog'|'config',target?:Target)=>void;
  openArc?: ((arcId?: string) => void) | undefined;
  initialArcCatalog?: StoryArcCatalog | undefined;
};
const locations = (c:SaveCrisis|PublicCrisisTemplate)=>c.regions.map(regionName).join('、');

function useCrisisArcCatalog(archive: Archive, initialArcCatalog?: StoryArcCatalog) {
  const [catalog, setCatalog] = useState<StoryArcCatalog | undefined>(initialArcCatalog);
  useEffect(() => {
    if (initialArcCatalog) { setCatalog(initialArcCatalog); return; }
    if (!archive.saveId) { setCatalog(undefined); return; }
    const ctrl = new AbortController();
    void readAlmanacStoryArcs(archive.saveId, ctrl.signal)
      .then((loaded) => { if (!ctrl.signal.aborted) setCatalog(loaded); })
      .catch(() => { /* Offline crisis view degrades gracefully without story-arc badges. */ });
    return () => ctrl.abort();
  }, [archive.head, archive.saveId, initialArcCatalog]);
  return catalog;
}

function CrisisArcBadges({
  templateId,
  arcCatalog,
  guard,
  openArc,
}: {
  templateId: string;
  arcCatalog: StoryArcCatalog | undefined;
  guard: EditGuard;
  openArc?: ((arcId?: string) => void) | undefined;
}) {
  const linked = findArcsForCrisis(arcCatalog, templateId);
  if (!linked.length) return null;
  return (
    <div className="crisis-arc-badges" aria-label="归属因果主线">
      {linked.map((item) => {
        const label = item.isActive ? `当前第 ${item.currentStage}/${item.totalActs} 幕` : `${item.totalActs} 幕主线`;
        return openArc ? (
          <button
            type="button"
            key={item.arcId}
            className="crisis-arc-link"
            onClick={() => { if (guard.leave()) openArc(item.arcId); }}
          >
            <GitBranch size={14} />
            <span>归属因果主线：《{item.title}》</span>
            <em>{label}</em>
            <ChevronRight size={14} />
          </button>
        ) : (
          <span key={item.arcId} className="crisis-arc-link static">
            <GitBranch size={14} />
            <span>归属因果主线：《{item.title}》</span>
            <em>{label}</em>
          </span>
        );
      })}
    </div>
  );
}

function PoolPick({value,choose}: {value:CrisisPool|'';choose:(next:CrisisPool|'')=>void}) {
  return <div role="group" aria-label="筛选危机池" className="folio-picks">
    {(['',...pools] as const).map(pool=><button key={pool} aria-pressed={value===pool} onClick={()=>choose(pool)}>
      {pool?poolNames[pool]:'全部'}</button>)}
  </div>;
}

function ResponseForm({item,archive,guard,go}:Props & {item:SaveCrisis}) {
  const [stage,setStage]=useState<CrisisStage|''>('');
  const [response,setResponse]=useState('');
  const closing=stage==='resolved' || stage==='subsided';
  function submit(e:FormEvent) {
    e.preventDefault();
    try {
      const patch=crisisPatch(item.stage,stage,response);
      if(closing && !window.confirm('将《'+item.title+'》记为“'+stages[stage]+'”？结案后不可继续推进。'))return;
      void archive.run('正在写入天机录',async(api,signal)=>{
        const fresh=(await api.crises(signal)).active.find(c=>c.id===item.id);
        if(!fresh || fresh.stage!==item.stage || fresh.events.length!==item.events.length){
          throw new Error('这场风波已有新进展。请先复制应对，再重新读取。');
        }
        const updated=await api.respond(item.id,patch,signal);
        if(!signal.aborted) {
          guard.dirty(false);setStage('');setResponse('');
          if(closing)go('history',{instance:updated.id});
        }
        return closing?'风波已结案，经过收录在往事中。':stage?'危机已推进到“'+stages[stage]+'”。':'已记下你的应对。';
      });
    } catch(error){archive.notify({text:failureText(error),error:true});}
  }
  return <form onSubmit={submit} className="response-form">
    <fieldset className="folio-fields" disabled={archive.blocked || archive.crises.loading}>
      <label>记下应对 <small className="folio-count">{response.length} / 600</small>
        <textarea className="field" rows={3} value={response} maxLength={600} aria-label="应对"
          placeholder="你做了什么？主笔能读到最近一次应对。"
          onChange={e=>{setResponse(e.target.value);guard.dirty(!!(e.target.value || stage));}}/>
      </label>
      <div className="folio-buttons">
        <select aria-label="危机进展" className="field" value={stage} onChange={e=>{
          setStage(e.target.value as CrisisStage|'');guard.dirty(!!(response||e.target.value));
        }}>
          <option value="">只记应对</option>
          {nextStages[item.stage].map(k=><option value={k} key={k}>
            {k==='resolved'||k==='subsided'?'结案 · ':'推进至'}{stages[k]}
          </option>)}
        </select>
        <button className="primary" type="submit" disabled={!stage && !response.trim()}><Check size={16}/>{closing?'结案':'记入天机录'}</button>
      </div>
    </fieldset>
  </form>;
}

function Case({item,arcCatalog,...props}:Props & {item:SaveCrisis;arcCatalog:StoryArcCatalog|undefined}) {
  const {archive,go,guard,openArc}=props;
  const template=archive.catalog.data?.find(t=>t.id===item.templateId);
  const active=nextStages[item.stage].length>0;
  return <article className="folio-form case-file" data-stage={item.stage}>
    <header className="folio-heading">
      <small>{poolNames[item.poolType]}危机 · {locations(item)} · {item.category}</small>
      <h3><span>{stages[item.stage]}</span>{item.title}</h3>
      <blockquote>{item.publicText}</blockquote>
      <CrisisArcBadges templateId={item.templateId} arcCatalog={arcCatalog} guard={guard} openArc={openArc}/>
      {template ? <Links template={template}/> : archive.catalog.error ? <ReadNotice source={archive.catalog}/> :
        <p>{archive.catalog.loading?'正在查阅图鉴…':'图鉴已无此条，沿用存档原卷。'}</p>}
    </header>
    {active && <ResponseForm {...props} item={item}/>}
    <section className="case-log">
      <h4><Wind size={18}/>风波始末</h4>
      <ol>{timeline(item).map((event,i)=><li key={i}>
        <h5><b>{stages[event.stage]}</b>第 {event.gameYear} 年 <time>{event.realDayKey}</time></h5>
        {event.showText && <p>{event.text}</p>}
        {event.response && <blockquote><Feather size={15}/>我的应对　{event.response}</blockquote>}
      </li>)}</ol>
    </section>
    {template && <button className="quiet" onClick={()=>{if(guard.leave())go('catalog',{template:item.templateId});}}>
      <Compass size={17}/>查阅图鉴<ChevronRight size={16}/></button>}
  </article>;
}

export function Cases({history,...props}:Props & {history:boolean}) {
  const {archive,guard,go,target,initialArcCatalog}=props;
  const {active,config,history:past}=archive.crises.data!;
  const arcCatalog=useCrisisArcCatalog(archive,initialArcCatalog);
  const [pool,setPool]=useState<CrisisPool|''>('');
  const [selected,select]=useState(target.instance??'');
  const [detail,show]=useState(!!target.instance);
  const list=(history?past:active).filter(c=>!pool || c.poolType===pool);
  const current=list.find(c=>c.id===selected)??list[0];
  const none=<div className="storm-empty"><Empty>
    <h3>{history?'往事':'风平浪静'}</h3>
    <p>{history?'尚无结案的风波。':'此刻没有活跃的'+(pool?poolNames[pool]:'')+'危机。'}</p>
    {!history && <button className="secondary" onClick={()=>go('config')}>抽签试手气</button>}
    <button className="quiet" onClick={()=>go('catalog')}>浏览危机图鉴<ChevronRight size={15}/></button>
  </Empty></div>;
  return <Split detail={detail} back={()=>{if(guard.leave()){select('');show(false);}}} label={history?'往事':'危机列表'} rail={<>
    <PoolPick value={pool} choose={p=>{if(pool!==p && guard.leave()){setPool(p);select('');}}}/>
    {!history && <div className="pool-scores">{pools.map(p=>{
      const s=poolState(config,active,p);
      return <span key={p}>{poolNames[p]} · {s.count} / {s.limit}{!s.enabled && ' 已关'}</span>;
    })}</div>}
    <div className="folio-list">
      {list.map(c=>{
        const arcHit=findArcsForCrisis(arcCatalog,c.templateId)[0];
        return <button key={c.id} aria-pressed={current?.id===c.id} onClick={()=>{
          if(c.id!==current?.id && !guard.leave()) return;
          select(c.id);show(true);archive.notify(undefined);
        }}>
          <small>{poolNames[c.poolType]} · {locations(c)}</small>
          <strong>{c.title}</strong>
          <small><b>{stages[c.stage]}</b> · 第 {c.startYear} 年起{arcHit?` · ${arcHit.title}`:''}</small><ChevronRight size={16}/>
        </button>;
      })}
      {!list.length && <div className="compact-empty">{none}</div>}
    </div>
    {!history && list.length>0 && <button className="secondary" onClick={()=>{if(guard.leave())go('config');}}>抽签试手气</button>}
  </>}>
    {current?<Case {...props} key={pool+current.id} item={current} arcCatalog={arcCatalog}/>:none}
  </Split>;
}

function Template({c,archive,go,guard,openArc,arcCatalog}:Props & {c:PublicCrisisTemplate;arcCatalog:StoryArcCatalog|undefined}) {
  const state=archive.crises.data;
  const active=state?.active.find(i=>i.templateId===c.id);
  const until=state?.cooldowns.find(t=>t.templateId===c.id)?.untilYear;
  return <article className="folio-form case-file">
    <header className="folio-heading">
      <small>{poolNames[c.poolType]}危机 · {locations(c)} · {c.category}</small>
      <h3>{c.title}</h3>
      <p>{realmLabel(c.minRealm)} 至 {realmLabel(c.maxRealm)}
        {until && ' · 第 '+until+' 年起可再遇'}</p>
      {active && <button className="quiet" onClick={()=>go('active',{instance:active.id})}>查看当前进展<ChevronRight size={16}/></button>}
      <CrisisArcBadges templateId={c.id} arcCatalog={arcCatalog} guard={guard} openArc={openArc}/>
      <Links template={c}/>
    </header>
    <section className="case-log">
      <h4>初兆</h4><p>{c.omen}</p>
      <details className="source-lines">
        <summary>展开后续与可能结局（含剧透）</summary>
        <h4>事发</h4><p>{c.eruption}</p>
        <h4>蔓延</h4><p>{c.escalation}</p>
        {c.resolutionHooks.map((hook,i)=><section key={i}>
          <h4>{i===0?'已解':i===1?'消退':'其他余波'}</h4><p>{hook}</p>
        </section>)}
      </details>
    </section>
  </article>;
}

export function Catalog(props:Props) {
  const {target,archive,initialArcCatalog}=props;
  const arcCatalog=useCrisisArcCatalog(archive,initialArcCatalog);
  const [pool,setPool]=useState<CrisisPool|''>('');
  const [query,setQuery]=useState('');
  const [area,setArea]=useState<Region|''>('');
  const [realm,setRealm]=useState<RealmStage|''>('');
  const [selected,select]=useState(target.template ?? '');
  const [detail,show]=useState(!!target.template);
  if(!archive.catalog.data)return <ReadNotice source={archive.catalog}/>;
  const rows=filterCatalog(archive.catalog.data,{poolType:pool || undefined,region:area || undefined,realm:realm || undefined},query);
  const current=rows.find(t=>t.id===selected)??rows[0];
  return <Split detail={detail} back={()=>show(false)} label="图鉴目录" rail={<>
    <PoolPick value={pool} choose={setPool}/>
    <div className="folio-search"><Search size={16}/><input aria-label="查找危机" type="search" placeholder="危机名、类别或初兆" value={query} onChange={e=>setQuery(e.target.value)}/></div>
    <div className="catalog-filters">
      <select aria-label="筛选地域" value={area} onChange={e=>setArea(e.target.value as Region|'')}>
        <option value="">全部地域</option>
        {RegionSchema.options.map(r=><option value={r} key={r}>{r==='global'?'仅全域':regionName(r)}</option>)}
      </select>
      <select aria-label="筛选境界" value={realm} onChange={e=>setRealm(e.target.value as RealmStage|'')}>
        <option value="">全部境界</option>
        {REALM_MAJORS.map(r=><option value={r} key={r}>{realmLabel(r)}</option>)}
      </select>
    </div>
    <small className="folio-note" role="status">共 {rows.length} 条 · {area && area!=='global'?'含全域危机':'公开图鉴'}</small>
    <div className="folio-list">
      {rows.map(c=>{
        const arcHit=findArcsForCrisis(arcCatalog,c.id)[0];
        return <button key={c.id} aria-pressed={current?.id===c.id} onClick={()=>{select(c.id);show(true);}}>
          <small>{poolNames[c.poolType]} · {locations(c)}{arcHit?` · ${arcHit.title}`:''}</small><strong>{c.title}</strong><ChevronRight size={16}/>
        </button>;
      })}
      {!rows.length && <Empty>暂无符合条件的记录。</Empty>}
    </div>
  </>}>
    {current?<Template {...props} key={current.id} c={current} arcCatalog={arcCatalog}/>:<Empty>请调整筛选条件。</Empty>}
  </Split>;
}
