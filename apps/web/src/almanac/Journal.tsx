import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Archive as Box, Check, ChevronRight, Compass, Feather, FilePlus2, Pin, Search, Sparkles, Trash2, VolumeX } from 'lucide-react';
import type { DailySummary, DailySummaryGenerate, StoryArcCatalog, YearStatus } from '@wuyu/shared';
import { DailySummaryGenerateSchema, DEFAULT_NARRATIVE_PRESET, PRESET_LABELS } from '@wuyu/shared';
import { failureText, seasonNames } from '../ui/index.ts';
import { readAlmanacStoryArcs, summarizeAlmanacStorySpines } from './gateway.ts';
import { useArchiveDraft, useRead, type Archive } from './useArchive.ts';
import { dayChanges, dayForm, exclusion, filterDays, methods, summaryKinds, type SummaryFilter } from './memory.ts';
import { MarkedText, Versions } from './Versions.tsx';
import { Empty, Split, type EditGuard } from './Workbench.tsx';

type Props = {
  archive: Archive;
  guard: EditGuard;
  status: YearStatus | undefined;
  openArc?: ((arcId?: string) => void) | undefined;
  initialArcCatalog?: StoryArcCatalog | undefined;
};
const draftKey = 'generate';

function Generate({archive,guard,status,choose}:Props & {choose:(id:string)=>void}) {
  const {rows,management} = archive.journal.data!;
  const [mode,setMode]=useState(management.preferences.summaryMode);
  const [granularity,setGranularity]=useState((management.preset ?? DEFAULT_NARRATIVE_PRESET).summary.granularity);
  const [day,setDay]=useState('');
  const [year,setYear]=useState('');
  const [overwrite,setOverwrite]=useState(false);
  const lookup=useCallback((signal:AbortSignal)=>archive.api.target(day,signal),[archive.api,day]);
  const target=useRead(day&&!year?archive.key+'/'+day:'',lookup);
  const gameYear=year?Number(year):day?target.data?.gameYear:status?.year;
  const realDayKey=day||status?.realDayKey;
  const current=rows.find(s=>s.realDayKey===realDayKey && s.gameYear===gameYear);
  const manual=current?.editedByUser ?? false;
  const custom=!!(day||year);
  function generate(e:FormEvent) {
    e.preventDefault();
    if(!gameYear || !realDayKey || target.loading)return;
    const input:DailySummaryGenerate & {expectedHeadNodeId:string;expectedRevision:number}={
      mode,granularity,realDayKey,gameYear,expectedHeadNodeId:archive.head,expectedRevision:current?.revision ?? 0,
      ...(current?{expectedSummaryId:current.id}:{}),
    };
    if(manual && overwrite && current) {
      if(!window.confirm('确认用新日录覆盖《'+current.title+'》的手稿？旧稿会存入最近三版。'))return;
      // Bind a destructive overwrite to the exact day and year the player confirmed, even across 04:00.
      Object.assign(input,{realDayKey:current.realDayKey,gameYear:current.gameYear,overwriteEdited:true});
    }
    if(!DailySummaryGenerateSchema.safeParse(input).success) {
      archive.notify({error:true,text:'请核对现实日期和游戏年份。'});
      return;
    }
    void archive.run(mode==='llm'?'记忆压实正在精炼日录':'正在整理日录',async(api,signal)=>{
      const saved=await api.generate(input,signal);
      if(!signal.aborted){guard.dirty(false);choose(saved.id);}
      return saved.editedByUser?'已保留亲笔修订。':mode==='llm' && saved.generationMode!=='llm'
        ? saved.refinementReason ?? '本次没有精炼，已保留离线稿。' : '已整理《'+saved.title+'》。';
    });
  }
  return <form className="folio-form" onSubmit={generate}>
    <header className="folio-heading"><small>当前分支 · {status ? '第 '+status.year+' 年 · '+status.realDayKey : '按存档日期'}</small>
      <h3>整理日录</h3><p>一日一卷。同一天跨过两年，各记一卷。隐藏文字和旁支经历不收录。</p>
    </header>
    <fieldset disabled={archive.blocked || archive.journal.loading} className="folio-fields">
      <fieldset>
        <legend>整理方式</legend>
        <div className="folio-picks">
          {(['deterministic','llm'] as const).map(k=><button type="button" key={k} aria-pressed={mode===k} onClick={()=>setMode(k)}>
            {k==='llm'?<Sparkles size={17}/>:<Feather size={17}/>}{methods[k]}</button>)}
        </div>
        <p className="folio-note">{mode==='llm'?'先保存离线稿，再调用记忆整理模型，可能产生费用。精炼失败时保留离线稿。':'只整理已有的公开记事，不调用模型。'}</p>
      </fieldset>
      <fieldset>
        <legend>本次粒度</legend>
        <div className="folio-picks">
          {(['compact','detailed'] as const).map(k=><button type="button" key={k} aria-pressed={granularity===k}
            onClick={()=>setGranularity(k)}>{PRESET_LABELS.granularity[k]}</button>)}
        </div>
        <p className="folio-note">只对本次整理生效。重要账目以原文为准。</p>
      </fieldset>
      <div className="folio-grid">
        <label>现实日期<input className="field" aria-label="日录日期" type="date" value={day}
          onChange={e=>{setDay(e.target.value);setOverwrite(false);}}/></label>
        <label>游戏年份<input className="field" aria-label="日录年份" type="number" value={year} min={1} step={1}
          placeholder={status?'当前 · 第 '+status.year+' 年':'当前年份'} onChange={e=>{setYear(e.target.value);setOverwrite(false);}}/></label>
      </div>
      <p className="folio-note">两项留空，整理存档的今天。只选日期时，取当天最后一段所在的年份。{status && '切日按 '+status.tz+' 每天 '+String(status.dayBoundaryHour).padStart(2,'0')+':00。'}</p>
      {day&&!year && <p className="folio-note">{target.loading?'正在核对年份…':target.error ??
        (target.data?'已匹配第 '+target.data.gameYear+' 年。':'')}</p>}
      {manual && <label className="folio-check warning"><input type="checkbox" checked={overwrite} onChange={e=>setOverwrite(e.target.checked)}/>
        已有亲笔修订，允许重新生成并覆盖手稿</label>}
      <div className="folio-buttons">
        {current && <button type="button" className="quiet" onClick={()=>choose(current.id)}>查看原卷</button>}
        <button type="submit" className="primary" disabled={!gameYear || !realDayKey || target.loading || (manual && !overwrite)}><Feather size={17}/>{custom?'整理所选日期':'整理今日'}</button>
      </div>
    </fieldset>
  </form>;
}

function Editor({archive,guard,day,afterDelete}:Pick<Props,'archive'|'guard'> & {day:DailySummary;afterDelete:()=>void}) {
  const original=dayForm(day);
  const local=useArchiveDraft(archive,guard,day.id,day.revision,{...original,priorityText:String(day.priority)});
  const {draft:form,setDraft:setForm,dirty:hasChanges}=local;
  const priority=form.priorityText;
  const match=archive.comparison?.rows.find(s=>s.id===day.id);
  const remote=match ?? (archive.latest?.summary?.id===day.id?archive.latest.summary:undefined)
    ?? (local.restored!==undefined && local.restored!==day.revision ? day : undefined);
  const stamp={expectedRevision:local.version,expectedHeadNodeId:archive.head};
  const tooLong=[...form.title].length>120;
  const context=archive.journal.data!.management;
  const state=exclusion(day,context.preferences,context.preview.dailySummaries);
  function save(e:FormEvent) {
    e.preventDefault();
    try {
      const patch=dayChanges(day,{...form,priority:Number(priority)});
      void archive.run('正在保存日录', async(api,signal)=>{
        await api.edit(day.id,{...patch,...stamp},signal);
        if(!signal.aborted)local.done();
        return '日录已保存。';
      });
    } catch(error) {archive.notify({text:failureText(error),error:true});}
  }
  function remove() {
    if(!window.confirm('删除《'+day.title+'》？继承这篇日录的分支也会失去此卷。对话和修为仍会保留。'))return;
    void archive.run('正在删除日录',async(api,signal)=>{
      await api.remove(day.id,stamp,signal);
      if(!signal.aborted){local.done();afterDelete();}
      return '日录已删除。';
    });
  }
  function pendingAction(action:'merge'|'ignore') {
    if(action==='ignore' && !window.confirm('保留原手稿并忽略这批新增经历？原始对话仍会保留。'))return;
    void archive.run('正在处理新增经历',async(api,signal)=>{
      await api.edit(day.id,{...stamp,pendingAction:action},signal);
      return action==='merge'?'已追加到手稿末尾。':'已忽略这批经历。';
    });
  }
  const traces = [
    ['经历',day.keyEvents],['人间缘分',day.relationChanges],['心境与执念',day.obsessionShifts],['危机',day.crisisNotes],
  ] as const;
  return <form className="folio-form" onSubmit={save}>
    <header className="folio-heading">
      <small>第 {day.gameYear} 年{day.seasonKnown===false?'（季节未记）':seasonNames[day.season]} · {day.realDayKey} · {day.sourceTurnCount} 回</small>
      <div className="folio-state"><span>{methods[day.generationMode]}</span><span>{state}</span>
        <span>第 {local.version} 版</span>{day.pinned && <span>置顶</span>}{hasChanges && <b>尚未保存</b>}</div>
    </header>
    {local.storageError && hasChanges && <p role="alert" className="warning">浏览器无法暂存，请在关闭前复制或保存。</p>}
    {day.staleReason && <p role="status" className="warning">{day.staleReason} 本卷暂停带入对话。</p>}
    {day.refinementReason && <p className="folio-note">{day.refinementReason}</p>}
    {remote && <section className="source-lines" aria-label="服务端版本">
      <h4>服务端第 {remote.revision} 版 · {remote.title}</h4><MarkedText text={remote.summaryText}/>
      <p>优先级 {remote.priority} · {remote.pinned?'已置顶':'未置顶'} · {remote.archived?'已归档':remote.includedInContext?'可取用':'已静音'}</p>
      {remote.revision!==local.version && <button className="secondary" type="button" onClick={()=>local.accept(remote.revision)}>以此版为底继续编辑</button>}
    </section>}
    {archive.comparison && !match && <p className="warning">服务端已无此卷。你仍可复制下方草稿。</p>}
    {day.pendingAuto && <section className="source-lines">
      <h4>{day.pendingAuto.sourceTurnCount?'有 '+day.pendingAuto.sourceTurnCount+' 回经历待合并':'有新增记事待合并'}</h4>
      <MarkedText text={day.pendingAuto.text}/>
      <div className="folio-buttons">
        <button type="button" className="quiet" disabled={archive.blocked||hasChanges} onClick={()=>pendingAction('ignore')}>忽略</button>
        <button type="button" className="secondary" disabled={archive.blocked||hasChanges}
          onClick={()=>pendingAction('merge')}>追加到手稿</button>
      </div>
    </section>}
    <fieldset className="folio-fields" disabled={archive.blocked || archive.journal.loading}>
      <input className="field day-title" value={form.title} required aria-label="日录标题"
        onChange={e=>setForm({...form,title:e.target.value})}/>
      <label>日录正文 <small className="folio-count">{[...form.summaryText].length} 字</small>
        <textarea className="field day-body" aria-label="日录正文" rows={13} value={form.summaryText} required
          onChange={e=>setForm({...form,summaryText:e.target.value})}/></label>
      <MarkedText text={form.summaryText} onlyCuts/>
      {tooLong && <p role="alert" className="warning">标题最多 120 字。</p>}
      <div className="folio-markers">
        <label className="folio-check"><input type="checkbox" checked={form.pinned} onChange={e=>setForm({...form,pinned:e.target.checked})}/><Pin size={15}/>置顶</label>
        <label className="folio-check"><input type="checkbox" checked={!form.includedInContext} onChange={e=>setForm({...form,includedInContext:!e.target.checked})}/><VolumeX size={15}/>静音</label>
        <label className="folio-check"><input type="checkbox" checked={form.archived} onChange={e=>setForm({...form,archived:e.target.checked})}/><Box size={15}/>归档</label>
        <label className="folio-priority">优先级<input className="field" type="number" value={priority} min={0} max={100} required
          onChange={e=>setForm({...form,priorityText:e.target.value})}/></label>
      </div>
      <p className="folio-note">静音或归档的日录不会带入新回合。修改此卷也会影响继承它的分支。</p>
      <div className="folio-buttons">
        <button type="button" className="quiet remove-day" onClick={remove}><Trash2 size={16}/>删除</button>
        {hasChanges && <button type="button" className="quiet" onClick={()=>{setForm({...original,priorityText:String(day.priority)});}}>还原</button>}
        <button type="submit" className="primary" disabled={!hasChanges || tooLong || (!!remote && remote.revision!==local.version) || (!!archive.comparison&&!match)}><Check size={17}/>保存日录</button>
      </div>
    </fieldset>
    <Versions archive={archive} day={day} dirty={hasChanges}/>
    {traces.some(([,items])=>items.length>0) && <details className="source-lines">
      <summary>整理依据 · {day.sourceNodeIds.length} 段记录</summary>
      {traces.map(([title,items])=>items.length>0 && <section key={title}><h4>{title}</h4>
        {items.map((line,i)=><MarkedText key={i} text={line}/>)}</section>)}
    </details>}
  </form>;
}

export function Journal({archive,guard,status,openArc,initialArcCatalog}:Props) {
  const {rows,management}=archive.journal.data!;
  const [filter,setFilter]=useState<SummaryFilter>('all');
  const [query,setQuery]=useState('');
  const selectionKey='wuyu.journal.selection.'+JSON.stringify([archive.saveId,archive.head]);
  const [selected,setSelected]=useState(()=>{try{return sessionStorage.getItem(selectionKey)??'';}catch{return '';}});
  useEffect(()=>{try{sessionStorage.setItem(selectionKey,selected);}catch{/* Tab storage is optional. */}},[selectionKey,selected]);
  const [limit,setLimit]=useState(50);
  const [detail,show]=useState(!rows.length);
  const [arcCatalog,setArcCatalog]=useState<StoryArcCatalog|undefined>(initialArcCatalog);
  useEffect(() => {
    if (initialArcCatalog) { setArcCatalog(initialArcCatalog); return; }
    if (!archive.saveId) { setArcCatalog(undefined); return; }
    const ctrl = new AbortController();
    void readAlmanacStoryArcs(archive.saveId, ctrl.signal)
      .then((catalog) => { if (!ctrl.signal.aborted) setArcCatalog(catalog); })
      .catch(() => { /* Offline or unavailable archive gracefully shows empty story-arc panel. */ });
    return () => ctrl.abort();
  }, [archive.head, archive.saveId, initialArcCatalog]);
  const activeSpines = useMemo(() => summarizeAlmanacStorySpines(arcCatalog), [arcCatalog]);
  const matches=useMemo(()=>filterDays(rows,filter,query),[rows,filter,query]);
  const day=selected===draftKey?undefined:matches.find(s=>s.id===selected) ?? matches[0];
  function choose(id:string) {
    if(!guard.leave())return;
    archive.notify(undefined);
    archive.clearComparison();
    setSelected(id);
    show(true);
  }
  function created(id:string) {
    setFilter('all');
    setQuery('');
    setSelected(id);
    show(true);
  }
  return <Split label="日录目录" detail={detail} back={()=>{if(guard.leave()){show(false);setSelected('');}}} rail={<>
    <button className="primary folio-new" onClick={()=>choose(draftKey)}><FilePlus2 size={17}/>整理日录</button>
    <div className="folio-search"><Search size={16}/><input type="search" aria-label="查找日录" value={query}
      placeholder="查标题、日期或正文" onChange={e=>{if(guard.leave()){setQuery(e.target.value);setLimit(50);setSelected('');}}}/></div>
    <label className="folio-filter">
      <select value={filter} aria-label="日录状态" onChange={e=>{if(guard.leave()){setFilter(e.target.value as SummaryFilter);setLimit(50);setSelected('');}}}>
        {Object.entries(summaryKinds).map(([k,label])=><option key={k} value={k}>{label}</option>)}
      </select><span>{matches.length} 卷</span>
    </label>
    <div className="folio-list">
      {matches.length===0 ? <Empty>{rows.length?'没有符合条件的日录。':'此分支还没有日录。'}</Empty>
        : matches.slice(0,limit).map(s=><button key={s.id} aria-pressed={day?.id===s.id} onClick={()=>{if(day?.id!==s.id)choose(s.id);else show(true);}}>
          <small>第 {s.gameYear} 年 · {s.realDayKey}</small>
          <strong>{s.pinned && <Pin size={14}/>}{s.title}</strong>
          <small>{s.pendingAuto?'待合并 · ':''}{s.sourceTurnCount} 回 · {exclusion(s,management.preferences,management.preview.dailySummaries)}</small><ChevronRight size={16}/>
        </button>)}
      {matches.length>limit && <button className="quiet" onClick={()=>setLimit(n=>n+50)}>载入更早的日录</button>}
    </div>
  </>}>
    <details className="journal-arcs" open={activeSpines.length > 0 || undefined}>
      <summary>
        <span><Compass size={16}/>活档因果主线进程</span>
        <em>{activeSpines.length ? `${activeSpines.length} 条入局` : '暂无入局'}</em>
      </summary>
      {activeSpines.length === 0 ? (
        <div className="journal-arcs-empty">
          <p className="folio-note">当前分支暂无已入局的活跃主线。游历五域、打听传闻或卷入危机后，此处将同步录下推演幕次。</p>
          {openArc && (
            <button type="button" className="quiet" onClick={() => openArc()}>
              前往五域图鉴 · 因果主线<ChevronRight size={14}/>
            </button>
          )}
        </div>
      ) : (
        <ul className="journal-arcs-list">
          {activeSpines.map((item) => (
            <li key={item.arcId} className="journal-arc-item">
              <div className="journal-arc-head">
                <strong>{item.title}</strong>
                <span className="journal-arc-stage">第 {item.currentStage}/{item.totalActs} 幕 · {item.phaseLabel}</span>
              </div>
              <p className="journal-arc-act">{item.currentActTitle}：{item.currentActSummary}</p>
              <p className="journal-arc-tension">势局代价：{item.stakes}</p>
              <div className="journal-arc-foot">
                <span className="journal-arc-nodes">已历因果节点 {item.matchedCount} 处{item.crisisCount ? ` · 含 ${item.crisisCount} 场关联危机` : ''}</span>
                {item.matchedLabels.map((label) => <span key={label} className="journal-arc-tag">{label}</span>)}
                {openArc && (
                  <button type="button" className="quiet journal-arc-jump" onClick={() => openArc(item.arcId)}>
                    查看星图与四幕详情<ChevronRight size={14}/>
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </details>
    {day ? <Editor key={JSON.stringify([day.id,day.revision,filter,query])} archive={archive} guard={guard} day={day} afterDelete={()=>{setSelected('');show(false);}}/>
      : <Generate archive={archive} guard={guard} status={status} choose={created}/>}
  </Split>;
}
