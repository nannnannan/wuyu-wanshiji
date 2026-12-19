import { useMemo } from 'react';
import { BookMarked, Check, ChevronDown, NotebookPen, Wind } from 'lucide-react';
import { DEFAULT_CONTEXT_PREFERENCES, ContextPreferencesSchema, DEFAULT_NARRATIVE_PRESET, MemoryScheduleSchema } from '@wuyu/shared';
import type { ContextPreferences, NarrativePresetConfig, ContextUsage } from '@wuyu/shared';
import { useArchiveDraft, type Archive } from './useArchive.ts';
import { exclusion, previewContext, sameUsage, type Preview } from './memory.ts';
import { type EditGuard, ReadNotice } from './Workbench.tsx';

function Usage({label,entries,slot,onFile,titles}:{
  label:string;entries:Preview;slot:keyof Preview;onFile:ContextUsage|undefined;titles:Map<string,string>;
}) {
  const local=entries[slot];
  const usage=onFile?.[slot] ?? local;
  const consistent=sameUsage(usage,local);
  return <section className={'budget-slot '+slot}>
    <header>{slot==='crises'?<Wind size={19}/>:<BookMarked size={19}/>}
      <h4>{label}</h4>
      <span>{usage.ids.length} 条 · <b>{usage.usedChars}</b> / {usage.budgetChars} 字</span>
    </header>
    <div className="budget-track" aria-hidden="true"><span style={{width:Math.min(100,100*usage.usedChars/(usage.budgetChars || 1))+'%'}}/></div>
    {!consistent && <p className="folio-note">资料有变化。先按服务端返回的用量列出，重新读取后可核对摘录。</p>}
    {usage.ids.length===0 && <p className="folio-note">{!usage.budgetChars?'此栏不占用字数。':usage.budgetChars<12?'不足 12 字，无法带入。':'暂无记录入选。'}</p>}
    {usage.ids.map((id,i)=>{
      const part=consistent?local.pieces[i]:undefined;
      return <details key={id} className="budget-piece">
        <summary><span>{part?.title ?? titles.get(id) ?? '记录 '+(i+1)}</span>
          {part && <small>{part.truncated?'截取 ':''}{part.chars} 字</small>}<ChevronDown size={15}/></summary>
        {part && <p>{part.text}</p>}
      </details>;
    })}
  </section>;
}

const amounts = [
  ['dailySummaryBudget','日录字数'],['maxDailySummaries','最多带入日录'],['crisisBudget','危机字数'],
] as const;

const scheduling=[
  ['preserveRecentFloors','保留最近原文轮数',1,undefined],['autoCompactInterval','场幕自动压缩间隔',4,20],
  ['entryCooldownRounds','动态词条冷却轮数',0,5],['memoryPerCharMin','单人记忆召回下限',1,8],['memoryPerCharMax','单人记忆召回上限',2,12],
] as const;
function scheduleOf(preset: NarrativePresetConfig=DEFAULT_NARRATIVE_PRESET) {
  const {preserveRecentFloors,autoCompactInterval,entryCooldownRounds,memoryPerCharMin,memoryPerCharMax,structuredSceneBeat}=preset.summary;
  return {preserveRecentFloors,autoCompactInterval,entryCooldownRounds,memoryPerCharMin,memoryPerCharMax,structuredSceneBeat};
}
export function Studio({archive,guard,presets}: {archive:Archive;guard:EditGuard;presets?:(()=>void)|undefined}) {
  const {rows,management}=archive.journal.data!;
  const {preferences:original}=management;
  const initial={...original,schedule:scheduleOf(management.preset)};
  const local=useArchiveDraft(archive,guard,'preferences',management.revision,initial);
  const {draft:{schedule,...draft},setDraft,dirty}=local;
  const latest=archive.comparison?.management ?? (archive.latest?.preferences?{
    revision:archive.latest.revision,preferences:archive.latest.preferences,preset:archive.latest.preset}:undefined)
    ?? (local.restored!==undefined && local.restored!==management.revision?management:undefined);
  const parsed=ContextPreferencesSchema.safeParse(draft);
  const valid=parsed.success && MemoryScheduleSchema.safeParse(schedule).success && schedule.memoryPerCharMin<=schedule.memoryPerCharMax;
  const active=archive.crises.data?.active;
  const preview=useMemo(()=>previewContext(valid?draft:original,rows,active ?? []),[valid,draft,original,rows,active]);
  const titles=useMemo(()=>new Map([...rows,...active ?? []].map(s=>[s.id,s.title])),[rows,active]);
  const saved=dirty?undefined:management.preview;
  const omitted=rows.filter(s=>!(saved ?? preview).dailySummaries.ids.includes(s.id));
  function change(patch:Partial<ContextPreferences>) {
    setDraft({...draft,schedule,...patch});
    archive.notify(undefined);
  }
  function save() {
    if(!valid || !dirty)return;
    void archive.run('正在保存取用偏好',async(api,signal)=>{
      const changed=Object.fromEntries((Object.keys(original) as (keyof ContextPreferences)[])
        .filter(key=>draft[key]!==original[key]).map(key=>[key,draft[key]]));
      const fields=Object.fromEntries((Object.keys(schedule) as (keyof typeof schedule)[])
        .filter(key=>schedule[key]!==initial.schedule[key]).map(key=>[key,schedule[key]]));
      const updates=Object.keys(fields).length?{schedule:{...scheduleOf(latest?.preset ?? management.preset),...fields}}:{};
      await api.preferences({...changed,...updates,expectedHeadNodeId:archive.head,expectedRevision:local.version},signal);
      if(!signal.aborted)local.done();
      return '已保存。下次新对话将按新偏好取用。';
    });
  }
  return <div className="studio">
    <form className="folio-form" onSubmit={e=>{e.preventDefault();save();}}>
      <header className="folio-heading"><small>对整个存档生效</small><h3>记忆工坊</h3></header>
      {local.storageError && dirty && <p role="alert" className="warning">浏览器无法暂存本页改动，请在关闭前保存。</p>}
      {latest && <section className="source-lines">
        <h4>服务端偏好 · 第 {latest.revision} 版</h4>
        <p>{latest.preferences.dailySummariesEnabled?'取用日录':'不取用日录'} · {latest.preferences.autoSummaries?'自动整理':'手动整理'}
          · {latest.preferences.summaryMode==='llm'?'模型精炼':'离线整理'}</p>
        <p>{amounts.map(([key,label])=>label+' '+latest.preferences[key]).join(' · ')}</p>
        {latest.preset && <p>{scheduling.map(([k,label])=>label+' '+latest.preset!.summary[k]).join(' · ')} ·
          后台小记{latest.preset.summary.structuredSceneBeat?'开':'关'}</p>}
        {latest.revision!==local.version && <button type="button" className="secondary" onClick={()=>local.accept(latest.revision)}>以此版为底继续编辑</button>}
      </section>}
      <fieldset className="folio-fields" disabled={archive.blocked || archive.journal.loading}>
        <label className="folio-check"><input type="checkbox" checked={draft.dailySummariesEnabled}
          onChange={e=>change({dailySummariesEnabled:e.target.checked})}/>让主笔参考日录</label>
        {amounts.map(([key,label])=><div className="budget-control" key={key}>
          <label>{label}
            <input type="number" aria-label={label} min={0} required className="field"
              value={Number.isFinite(draft[key])?draft[key]:''} onChange={e=>change({[key]:e.target.valueAsNumber})}/>
          </label>
          <button type="button" className="quiet" disabled={draft[key]===DEFAULT_CONTEXT_PREFERENCES[key]}
            onClick={()=>change({[key]:DEFAULT_CONTEXT_PREFERENCES[key]})}>放开至 {DEFAULT_CONTEXT_PREFERENCES[key].toLocaleString('en-US')}</button>
        </div>)}
        <label className="folio-check"><input type="checkbox" checked={draft.autoSummaries}
          onChange={e=>change({autoSummaries:e.target.checked})}/>跨日或跨年时自动整理</label>
        <label>默认整理方式
          <select className="field" aria-label="默认整理方式" value={draft.summaryMode} onChange={e=>change({summaryMode:e.target.value==='llm'?'llm':'deterministic'})}>
            <option value="deterministic">离线整理</option><option value="llm">模型精炼</option>
          </select>
        </label>
        {draft.summaryMode==='llm' && <p className="folio-note warning">模型精炼可能产生费用。模型不可用时保留离线稿。</p>}
        <fieldset className="folio-fields memory-schedule">
          <legend>分层记忆调度</legend>
          {scheduling.map(([key,title,min,max])=><div key={key} className="budget-control">
            <label>{title}<input type="number" className="field" aria-label={title} min={min} max={max} step={1} required
              value={Number.isFinite(schedule[key])?schedule[key]:''} onChange={e=>setDraft({...draft,schedule:{...schedule,[key]:e.target.valueAsNumber}})}/></label>
            {max!==undefined && <input type="range" aria-label={'调节'+title} min={min} max={max} step={1} value={Number.isFinite(schedule[key])?schedule[key]:min}
              onChange={e=>setDraft({...draft,schedule:{...schedule,[key]:e.target.valueAsNumber}})}/>}
          </div>)}
          <label className="folio-check"><input type="checkbox" checked={schedule.structuredSceneBeat}
            onChange={e=>setDraft({...draft,schedule:{...schedule,structuredSceneBeat:e.target.checked}})}/>每回合后台小记</label>
          <p className="folio-note">达到间隔后，只压缩保留轮数之前的场幕。旧事不足时不凑数。冷却设为 0 可关闭。</p>
          {schedule.memoryPerCharMin>schedule.memoryPerCharMax && <p className="warning" role="alert">召回下限不能高于上限。</p>}
          {presets && <button className="secondary" type="button" onClick={()=>{if(guard.leave()){archive.clearComparison();presets();}}}>前往行文预设</button>}
        </fieldset>
        <div className="folio-buttons">
          <button type="button" className="quiet" disabled={!dirty} onClick={()=>setDraft(initial)}>还原</button>
          <button type="submit" className="primary" disabled={!valid || !dirty || (!!latest && latest.revision!==local.version)}><Check size={16}/>保存偏好</button>
        </div>
      </fieldset>
    </form>
    <section className="budget-preview">
      <header className="folio-heading"><small>{dirty?'正在预览 · 尚未保存':'当前分支 · 按已保存偏好'}</small>
        <h3><NotebookPen size={22}/>下一轮主笔会读到什么</h3>
        <p>字数含标题和换行。普通换稿沿用原材料，重建重 roll 会重新取用。</p>
      </header>
      <table className="memory-usage">
        <thead><tr><th>取用量</th><th>预计下轮</th><th>当轮实际</th></tr></thead>
        <tbody>{(['dailySummaries','crises'] as const).map(slot=>{
          const actual=management.actual?.[slot], expected=(saved ?? preview)[slot];
          return <tr key={slot}><th>{slot==='crises'?'危机':'日录'}</th>
            <td>{valid?expected.usedChars+' 字':'待核对'}</td>
            <td>{actual?actual.usedChars+' 字':'暂无回执'}</td></tr>;
        })}</tbody>
      </table>
      {management.memoryFailures?.map(failure=><div className="source-lines" key={failure.id}>
        <p className="warning">{failure.summaryId && '《'+(titles.get(failure.summaryId)??'日录')+'》'}{failure.reason}</p>
        <p className="folio-note">重试会调用记忆压实，可能产生费用。</p>
        <button type="button" className="secondary" disabled={archive.blocked||dirty} onClick={()=>void archive.run('正在重新排队',async(api,signal)=>{
          await api.retryMemory(failure.id,signal);
          return '已重新排队。稍后可刷新查看结果。';
        })}>{failure.summaryId?'重试日录精炼':'重试场幕整理'}</button>
      </div>)}
      {!valid ? <p role="alert" className="warning">请核对取用字数、间隔与召回上下限。</p> : <>
        <Usage label="每日总结" entries={preview} slot="dailySummaries" onFile={saved} titles={titles}/>
        {active ? <Usage label="危机态势" entries={preview} slot="crises" onFile={saved} titles={titles}/>
          : <ReadNotice source={archive.crises}/>}
        <p className="folio-note">先取置顶日录，再按优先级从高到低，同级先取近期记录。每则活跃危机只取当前态势和最近一次应对。</p>
        {omitted.length>0 && <details className="omitted">
          <summary>未入选的日录 · {omitted.length} 卷</summary>
          {omitted.map(s=><p key={s.id}><span>{s.title}</span>
            <small>{exclusion(s,draft,(saved ?? preview).dailySummaries)}</small></p>)}
        </details>}
      </>}
    </section>
  </div>;
}
