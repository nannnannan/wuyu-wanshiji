import { useMemo, useState } from 'react';
import { Check, ChevronRight, Search, Trash2 } from 'lucide-react';
import { DynamicLorePatchSchema, PLAYER_BOOK_ID, TAXONOMY, yearAtSeason } from '@wuyu/shared';
import type { DynamicLoreList, PublicDynamicLore } from '@wuyu/shared';
import { useRead, type Archive } from './useArchive.ts';
import { Empty, ReadNotice, Split, type EditGuard } from './Workbench.tsx';
import { PlayerPage } from './PlayerPage.tsx';

const categories = new Map(TAXONOMY.map(item => [item.code,item.nameZh]));
const labels = { realm:'境界', location_id:'驻地', faction_id:'所属势力', alive:'存亡', status:'状态',
  title_alias:'称号', content_note:'近况', public_append:'公开续记' };
type Change = DynamicLoreList['overlays'][number];
const changeId = (row:Change) => row.loreId + ':' + row.field;
function shown(row:Change) {
  if(row.field==='alive') return ['1','true'].includes(row.value)?'在世':'已故';
  if(row.field==='status' && row.value==='destroyed')return '已覆灭';
  return row.value;
}

export function filterLore(data:DynamicLoreList, search:string) {
  const word=search.trim().toLowerCase();
  const hit=(fields:string[])=>!word || fields.some(value=>value.toLowerCase().includes(word));
  return {
    ...(data.player&&hit([data.player.title,data.player.content,data.player.summary,data.player.supplement,
      ...data.player.recent.map(n=>n.quote),'玩家世界书 常驻人设'])?{player:data.player}:{}),
    entries:data.entries.filter(e=>hit([e.id,e.title,e.summary_compact,e.content_core,...e.keys,categories.get(e.category)??''])),
    overlays:data.overlays.filter(e=>hit([e.title,e.loreId,labels[e.field],shown(e)])),
  };
}

function fields(entry:PublicDynamicLore) {
  return {title:entry.title,summary_compact:entry.summary_compact,content_core:entry.content_core,keys:entry.keys.join('、')};
}
export function LoreEditor({entry,guard,archive,refresh}:{
  entry:PublicDynamicLore;guard:EditGuard;archive:Archive;refresh:(deleted:boolean)=>void;
}) {
  const original=fields(entry);
  const [draft,setDraft]=useState(original);
  function edit(change:Partial<typeof original>) {
    const next={...draft,...change};
    setDraft(next);
    guard.dirty(JSON.stringify(next)!==JSON.stringify(original),()=>setDraft(original));
  }
  const patch=DynamicLorePatchSchema.safeParse({
    title:draft.title.trim(),summary_compact:draft.summary_compact.trim(),content_core:draft.content_core.trim(),
    keys:[...new Set(draft.keys.split(/[、，,\n]/u).map(key=>key.trim()).filter(Boolean))],
  });
  function apply(remove:boolean) {
    if(remove && !window.confirm('删除本存档中的“'+entry.title+'”？已写下的剧情会保留。'))return;
    if(!remove && !patch.success)return;
    void archive.run(remove?'正在删除词条':'正在保存词条',async(api,signal)=>{
      const current=(await api.dynamicLore(signal)).entries.find(row=>row.id===entry.id);
      if(JSON.stringify(current)!==JSON.stringify(entry))throw new Error('这条记录刚有变化，请重新读取后核对。');
      if(remove)await api.deleteLore(entry.id,signal);
      else if(patch.success)await api.editLore(entry.id,patch.data,signal);
      if(!signal.aborted){guard.dirty(false);refresh(remove);}
      return remove?'本卷已删除这条记录。':'已保存，下次检索会使用修订后的词条。';
    });
  }
  return <form className="folio-form lore-editor" onSubmit={event=>{event.preventDefault();apply(false);}}>
    <header className="folio-heading"><small>{categories.get(entry.category)} · 本卷词条</small><h3>{entry.title}</h3></header>
    <fieldset className="folio-fields" disabled={archive.blocked}>
      <label>标题<input className="field" required value={draft.title} onChange={e=>edit({title:e.target.value})}/></label>
      <label>名片摘要 <small className="folio-count">{[...draft.summary_compact].length} / 120</small>
        <textarea className="field" rows={3} required value={draft.summary_compact} onChange={e=>edit({summary_compact:e.target.value})}/></label>
      <label>公开正文<textarea className="field" rows={8} required value={draft.content_core}
        onChange={e=>edit({content_core:e.target.value})}/></label>
      <label>触发词<input className="field" value={draft.keys} placeholder="用顿号分开，每个词至少两个字"
        onChange={e=>edit({keys:e.target.value})}/></label>
      {!patch.success && <p className="warning" role="alert">请填写标题、摘要和正文。名片摘要最多 120 字。</p>}
      <div className="folio-buttons">
        <button type="button" className="quiet warning" onClick={()=>apply(true)}><Trash2 size={16}/>删除词条</button>
        <button type="button" className="secondary" disabled={!guard.changed} onClick={()=>edit(original)}>还原</button>
        <button type="submit" className="primary" disabled={!guard.changed||!patch.success}><Check size={16}/>保存词条</button>
      </div>
    </fieldset>
  </form>;
}

export function DynamicLore({archive,guard,tasks,focusPlayer=false}:{archive:Archive;guard:EditGuard;tasks:()=>void;focusPlayer?:boolean}) {
  const records=useRead(archive.key,archive.api.dynamicLore);
  const [query,search]=useState('');
  const [overlay,toggle]=useState(false);
  const [selection,select]=useState(focusPlayer?PLAYER_BOOK_ID:'');
  const filtered=useMemo(()=>records.data && filterLore(records.data,query),[records.data,query]);
  if(!filtered)return <ReadNotice source={records}/>;
  const items=overlay?filtered.overlays.map(row=>({id:changeId(row),title:row.title,hint:'第 '+yearAtSeason(row.sinceSeasonIndex)+' 年 · '+labels[row.field]}))
    :[...(filtered.player?[{id:filtered.player.id,title:filtered.player.title,hint:'玩家世界书 · 常驻'}]:[]),
      ...filtered.entries.map(row=>({id:row.id,title:row.title,hint:categories.get(row.category)}))];
  const active=items.find(row=>row.id===selection)?.id??items[0]?.id;
  const entry=!overlay && filtered.entries.find(row=>row.id===active);
  const change=overlay && filtered.overlays.find(row=>changeId(row)===active);
  const empty=!!query.trim()?'没有符合条件的记录。':overlay?'母库词条暂无公开变化。':'本卷还没有动态词条。司书会在选定的回复中找出新人物和新事物。';
  const rail=<>
    <div className="folio-picks">
      {([false,true] as const).map(mode=><button key={String(mode)} type="button" aria-pressed={mode===overlay}
        onClick={()=>{if(mode!==overlay && guard.leave()){toggle(mode);select('');}}}>
        {mode?'母库变化':'本卷词条'} · {mode?filtered.overlays.length:filtered.entries.length+Number(!!filtered.player)}
      </button>)}
    </div>
    <label className="folio-search"><Search size={16} aria-hidden/>
      <input type="search" aria-label="搜索动态词条" value={query} placeholder="搜标题、正文或触发词"
        onChange={e=>{if(guard.leave()){search(e.target.value);select('');}}}/>
    </label>
    <div className="folio-list">
      {!items.length && <Empty>{empty}</Empty>}
      {items.map(item=><button key={item.id} type="button" aria-pressed={active===item.id}
        onClick={()=>{if(item.id===active || guard.leave())select(item.id);}}>
        <small>{item.hint}</small><strong>{item.title}</strong><ChevronRight size={15} aria-hidden/>
      </button>)}
    </div>
    <button type="button" className="secondary" onClick={tasks}>查看任务与补填</button>
  </>;
  return <Split label="词条目录" rail={rail} detail={!!selection} back={()=>{if(guard.leave())select('');}}>
    {!overlay&&filtered.player&&active===filtered.player.id?
      <PlayerPage key={filtered.player.revision} page={filtered.player} archive={archive} guard={guard} refresh={records.reload}/>:
    entry?<LoreEditor key={entry.id} entry={entry} archive={archive} guard={guard}
      refresh={removed=>{if(removed)select('');search('');records.reload();}}/>:
      change?<article className="folio-form lore-editor">
        <header className="folio-heading"><small>第 {yearAtSeason(change.sinceSeasonIndex)} 年起 · {labels[change.field]}</small>
          <h3>{change.title}</h3></header>
        <p>{shown(change)}</p><p className="folio-note">此处只展示本卷的公开变化。母库原文仍保留。</p>
      </article>:<Empty>{empty}</Empty>}
  </Split>;
}
