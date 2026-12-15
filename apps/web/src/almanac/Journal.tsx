import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Archive as Box, Check, ChevronRight, Feather, FilePlus2, Pin, Search, Sparkles, Trash2, VolumeX } from 'lucide-react';
import type { DailySummary, DailySummaryGenerate, YearStatus } from '@wuyu/shared';
import { DailySummaryGenerateSchema } from '@wuyu/shared';
import { failureText, seasonNames } from '../ui/index.ts';
import type { Archive } from './useArchive.ts';
import { dayChanges, dayForm, exclusion, filterDays, methods, summaryKinds, type DayForm, type SummaryFilter } from './memory.ts';
import { Empty, Split, type EditGuard } from './Workbench.tsx';

type Props = {archive:Archive;guard:EditGuard;status:YearStatus|undefined};
const draftKey = 'generate';

function Generate({archive,guard,status,choose}:Props & {choose:(id:string)=>void}) {
  const {rows,management} = archive.journal.data!;
  const [mode,setMode]=useState(management.preferences.summaryMode);
  const [day,setDay]=useState('');
  const [year,setYear]=useState('');
  const [overwrite,setOverwrite]=useState(false);
  const current=rows.find(s=>s.realDayKey===(day||status?.realDayKey) && s.gameYear===(year ? Number(year) : status?.year));
  const manual=current?.editedByUser ?? false;
  const custom=!!(day||year);
  function generate(e:FormEvent) {
    e.preventDefault();
    const input:DailySummaryGenerate={mode,...(day?{realDayKey:day}:{}),...(year?{gameYear:Number(year)}:{})};
    if(manual && overwrite && current) {
      if(!window.confirm('确认用新日录覆盖《'+current.title+'》的手稿？此操作无法撤销。'))return;
      // Bind a destructive overwrite to the exact day and year the player confirmed, even across 04:00.
      Object.assign(input,{realDayKey:current.realDayKey,gameYear:current.gameYear,overwriteEdited:true});
    }
    if(!DailySummaryGenerateSchema.safeParse(input).success) {
      archive.notify({error:true,text:'请核对现实日期和游戏年份。'});
      return;
    }
    void archive.run(mode==='llm'?'主笔正在精炼日录':'正在整理日录',async(api,signal)=>{
      if(current && input.overwriteEdited)await api.checkDay(current,signal);
      const saved=await api.generate(input,signal);
      if(!signal.aborted){guard.dirty(false);choose(saved.id);}
      return saved.editedByUser?'已保留亲笔修订。':mode==='llm' && saved.generationMode!=='llm'
        ? '模型未返回可用结果，已保留离线稿。' : '已整理《'+saved.title+'》。';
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
      <div className="folio-grid">
        <label>现实日期<input className="field" aria-label="日录日期" type="date" value={day}
          onChange={e=>{setDay(e.target.value);setOverwrite(false);}}/></label>
        <label>游戏年份<input className="field" aria-label="日录年份" type="number" value={year} min={1} step={1}
          placeholder={status?'当前 · 第 '+status.year+' 年':'当前年份'} onChange={e=>{setYear(e.target.value);setOverwrite(false);}}/></label>
      </div>
      <p className="folio-note">两项留空，整理存档的今天。只选日期时，取当天最后一段所在的年份。{status && '切日按 '+status.tz+' 每天 '+String(status.dayBoundaryHour).padStart(2,'0')+':00。'}</p>
      {manual && <label className="folio-check warning"><input type="checkbox" checked={overwrite} onChange={e=>setOverwrite(e.target.checked)}/>
        已有亲笔修订，允许重新生成并覆盖手稿</label>}
      <div className="folio-buttons">
        {current && <button type="button" className="quiet" onClick={()=>choose(current.id)}>查看原卷</button>}
        <button type="submit" className="primary" disabled={manual && !overwrite}><Feather size={17}/>{custom?'整理所选日期':'整理今日'}</button>
      </div>
    </fieldset>
  </form>;
}

function Editor({archive,guard,day,afterDelete}:Pick<Props,'archive'|'guard'> & {day:DailySummary;afterDelete:()=>void}) {
  const [form,setForm]=useState(()=>dayForm(day));
  const [priority,setPriority]=useState(String(day.priority));
  const original=dayForm(day);
  const hasChanges=(Object.keys(original) as (keyof DayForm)[]).some(k=>form[k]!==day[k]) || priority!==String(day.priority);
  useEffect(()=>{guard.dirty(hasChanges);},[hasChanges,guard.dirty]);
  const context=archive.journal.data!.management;
  const state=exclusion(day,context.preferences,context.preview.dailySummaries);
  function save(e:FormEvent) {
    e.preventDefault();
    try {
      const patch=dayChanges(day,{...form,priority:Number(priority)});
      void archive.run('正在保存日录', async(api,signal)=>{
        await api.checkDay(day,signal);
        await api.edit(day.id,patch,signal);
        if(!signal.aborted) guard.dirty(false);
        return '日录已保存。';
      });
    } catch(error) {archive.notify({text:failureText(error),error:true});}
  }
  function remove() {
    if(!window.confirm('删除《'+day.title+'》？继承这篇日录的分支也会失去此卷。对话和修为仍会保留。'))return;
    void archive.run('正在删除日录',async(api,signal)=>{
      await api.checkDay(day,signal);
      await api.remove(day.id,signal);
      if(!signal.aborted){guard.dirty(false);afterDelete();}
      return '日录已删除。';
    });
  }
  const traces = [
    ['经历',day.keyEvents],['人间缘分',day.relationChanges],['心境与执念',day.obsessionShifts],['危机',day.crisisNotes],
  ] as const;
  return <form className="folio-form" onSubmit={save}>
    <header className="folio-heading">
      <small>第 {day.gameYear} 年{seasonNames[day.season]} · {day.realDayKey} · {day.sourceTurnCount} 回</small>
      <div className="folio-state"><span>{methods[day.generationMode]}</span><span>{state}</span>
        {day.pinned && <span>置顶</span>}{hasChanges && <b>尚未保存</b>}</div>
    </header>
    <fieldset className="folio-fields" disabled={archive.blocked || archive.journal.loading}>
      <input className="field day-title" value={form.title} maxLength={120} required aria-label="日录标题"
        onChange={e=>setForm({...form,title:e.target.value})}/>
      <label>日录正文 <small className="folio-count">{form.summaryText.length} / 6000</small>
        <textarea className="field day-body" aria-label="日录正文" rows={7} value={form.summaryText} required maxLength={6000}
          onChange={e=>setForm({...form,summaryText:e.target.value})}/></label>
      <div className="folio-markers">
        <label className="folio-check"><input type="checkbox" checked={form.pinned} onChange={e=>setForm({...form,pinned:e.target.checked})}/><Pin size={15}/>置顶</label>
        <label className="folio-check"><input type="checkbox" checked={!form.includedInContext} onChange={e=>setForm({...form,includedInContext:!e.target.checked})}/><VolumeX size={15}/>静音</label>
        <label className="folio-check"><input type="checkbox" checked={form.archived} onChange={e=>setForm({...form,archived:e.target.checked})}/><Box size={15}/>归档</label>
        <label className="folio-priority">优先级<input className="field" type="number" value={priority} min={0} max={100} required
          onChange={e=>setPriority(e.target.value)}/></label>
      </div>
      <p className="folio-note">静音或归档的日录不会带入新回合。修改此卷也会影响继承它的分支。</p>
      <div className="folio-buttons">
        <button type="button" className="quiet remove-day" onClick={remove}><Trash2 size={16}/>删除</button>
        {hasChanges && <button type="button" className="quiet" onClick={()=>{setForm(original);setPriority(String(day.priority));}}>还原</button>}
        <button type="submit" className="primary" disabled={!hasChanges}><Check size={17}/>保存日录</button>
      </div>
    </fieldset>
    {traces.some(([,items])=>items.length>0) && <details className="source-lines">
      <summary>整理依据 · {day.sourceNodeIds.length} 段记录</summary>
      {traces.map(([title,items])=>items.length>0 && <section key={title}><h4>{title}</h4>
        {items.map((line,i)=><p key={i}>{line}</p>)}</section>)}
    </details>}
  </form>;
}

export function Journal({archive,guard,status}:Props) {
  const {rows,management}=archive.journal.data!;
  const [filter,setFilter]=useState<SummaryFilter>('all');
  const [query,setQuery]=useState('');
  const [selected,setSelected]=useState('');
  const [limit,setLimit]=useState(50);
  const [detail,show]=useState(!rows.length);
  const matches=useMemo(()=>filterDays(rows,filter,query),[rows,filter,query]);
  const day=selected===draftKey?undefined:matches.find(s=>s.id===selected) ?? matches[0];
  function choose(id:string) {
    if(!guard.leave())return;
    archive.notify(undefined);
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
          <small>{s.sourceTurnCount} 回 · {exclusion(s,management.preferences,management.preview.dailySummaries)}</small><ChevronRight size={16}/>
        </button>)}
      {matches.length>limit && <button className="quiet" onClick={()=>setLimit(n=>n+50)}>载入更早的日录</button>}
    </div>
  </>}>
    {day ? <Editor key={JSON.stringify([day.id,day.revision,filter,query])} archive={archive} guard={guard} day={day} afterDelete={()=>{setSelected('');show(false);}}/>
      : <Generate archive={archive} guard={guard} status={status} choose={created}/>}
  </Split>;
}
