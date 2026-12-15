import { useEffect, useMemo, useState } from 'react';
import { BookMarked, Check, ChevronDown, NotebookPen, Wind } from 'lucide-react';
import { ContextPreferencesSchema } from '@wuyu/shared';
import type { ContextPreferences, ContextUsage } from '@wuyu/shared';
import type { Archive } from './useArchive.ts';
import { checkedChanges, exclusion, previewContext, sameUsage, type Preview } from './memory.ts';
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
  ['dailySummaryBudget','日录字数',12000],['maxDailySummaries','最多带入日录',40],['crisisBudget','危机字数',3000],
] as const;

export function Studio({archive,guard}: {archive:Archive;guard:EditGuard}) {
  const {rows,management}=archive.journal.data!;
  const {preferences:original}=management;
  const [draft,setDraft]=useState<ContextPreferences>(original);
  const dirty=Object.keys(original).some(k=>draft[k as keyof ContextPreferences]!==original[k as keyof ContextPreferences]);
  useEffect(()=>{guard.dirty(dirty);},[dirty,guard.dirty]);
  const parsed=ContextPreferencesSchema.safeParse(draft);
  const valid=parsed.success;
  const active=archive.crises.data?.active;
  const preview=useMemo(()=>previewContext(valid?draft:original,rows,active ?? []),[valid,draft,original,rows,active]);
  const titles=useMemo(()=>new Map([...rows,...active ?? []].map(s=>[s.id,s.title])),[rows,active]);
  const saved=dirty?undefined:management.preview;
  const omitted=rows.filter(s=>!(saved ?? preview).dailySummaries.ids.includes(s.id));
  function change(patch:Partial<ContextPreferences>) {
    setDraft({...draft,...patch});
    archive.notify(undefined);
  }
  function save() {
    if(!valid || !dirty)return;
    void archive.run('正在保存取用偏好',async(api,signal)=>{
      const current=await api.context(signal);
      const changed=checkedChanges(original,draft,current.preferences);
      const fresh=await api.preferences(changed,signal);
      if(!signal.aborted) {setDraft(fresh.preferences);guard.dirty(false);}
      return '已保存。下次新对话将按新偏好取用。';
    });
  }
  return <div className="studio">
    <form className="folio-form" onSubmit={e=>{e.preventDefault();save();}}>
      <header className="folio-heading"><small>对整个存档生效</small><h3>上下文工坊</h3></header>
      <fieldset className="folio-fields" disabled={archive.blocked || archive.journal.loading}>
        <label className="folio-check"><input type="checkbox" checked={draft.dailySummariesEnabled}
          onChange={e=>change({dailySummariesEnabled:e.target.checked})}/>让主笔参考日录</label>
        {amounts.map(([key,label,max])=><div className="budget-control" key={key}>
          <label>{label}
            <input type="number" aria-label={label} min={0} max={max} required className="field"
              value={Number.isFinite(draft[key])?draft[key]:''} onChange={e=>change({[key]:e.target.valueAsNumber})}/>
          </label>
          <input type="range" aria-label={'调节'+label} min={0} max={max} step={1} value={Number.isFinite(draft[key])?draft[key]:0}
            onChange={e=>change({[key]:e.target.valueAsNumber})}/>
        </div>)}
        <label className="folio-check"><input type="checkbox" checked={draft.autoSummaries}
          onChange={e=>change({autoSummaries:e.target.checked})}/>跨日或跨年时自动整理</label>
        <label>默认整理方式
          <select className="field" aria-label="默认整理方式" value={draft.summaryMode} onChange={e=>change({summaryMode:e.target.value==='llm'?'llm':'deterministic'})}>
            <option value="deterministic">离线整理</option><option value="llm">模型精炼</option>
          </select>
        </label>
        {draft.summaryMode==='llm' && <p className="folio-note warning">模型精炼可能产生费用。模型不可用时保留离线稿。</p>}
        <div className="folio-buttons">
          <button type="button" className="quiet" disabled={!dirty} onClick={()=>change(original)}>还原</button>
          <button type="submit" className="primary" disabled={!valid || !dirty}><Check size={16}/>保存偏好</button>
        </div>
      </fieldset>
    </form>
    <section className="budget-preview">
      <header className="folio-heading"><small>{dirty?'正在预览 · 尚未保存':'当前分支 · 按已保存偏好'}</small>
        <h3><NotebookPen size={22}/>下一轮主笔会读到什么</h3>
        <p>字数含标题和换行。新发言优先，实际取用量见回合详情。换稿沿用原回合的记忆。</p>
      </header>
      {!valid ? <p role="alert" className="warning">请补全数字。日录为 0 至 12000 字，最多 40 条，危机为 0 至 3000 字。</p> : <>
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
