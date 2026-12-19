import { useState } from 'react';
import { BookMarked, Check, Feather, Pin } from 'lucide-react';
import { PlayerBookPatchSchema, type PlayerBook } from '@wuyu/shared';
import type { Archive } from './useArchive.ts';
import type { EditGuard } from './Workbench.tsx';
import './player-page.css';

export function PlayerPage({page,archive,guard,refresh}:{page:PlayerBook;archive:Archive;guard:EditGuard;refresh:()=>void}){
  const [supplement,edit]=useState(page.supplement);
  const [confirm,ask]=useState(false);
  const base={expectedHeadNodeId:page.headNodeId,expectedRevision:page.revision};
  const patch=PlayerBookPatchSchema.safeParse({...base,supplement});
  const busy=archive.blocked||!!archive.action;
  function update(value:string){
    edit(value);ask(false);
    guard.dirty(value!==page.supplement,()=>edit(page.supplement));
  }
  function save(){
    if(!patch.success||busy)return;
    void archive.run('记入世界书',async(api,signal)=>{
      await api.playerBook(patch.data,signal);
      if(!signal.aborted){guard.dirty(false);refresh();}
      return '校准已写入。新回合会带上这段话。';
    });
  }
  function compile(){
    if(busy||!confirm||guard.changed||!page.enabled)return;
    ask(false);
    void archive.run('司书正在整理入世人设',async(api,signal)=>{
      const result=await api.compileBook(base,signal);
      if(!signal.aborted)refresh();
      return result.revision!==page.revision?'司书已写入提要。手写原设仍完整保留。':'司书核对过，提要没有变化。';
    });
  }
  return <article className="folio-form player-page">
    <header className="folio-heading">
      <small><Pin size={15}/>常驻 · 只在本档生效</small>
      <h3>{page.title}</h3>
      <p>主笔每回合都会读到原设，无需提到姓名。换稿沿用原先的提示词，重建换稿才会读取新校准。</p>
    </header>
    <section className="player-ink">
      <h4><Feather size={17}/>司书提要</h4>
      {page.highlights.length?<dl>{page.highlights.map(row=><div key={row.field}><dt>{row.field}</dt><dd>{row.quote}</dd></div>)}</dl>
        :<p>尚未摘录。完整人设已经写入世界书。</p>}
      <p className="folio-note">{page.automatic?'司书会随已选定的正文整理人设，保留能核对原文的内容。':
        page.enabled?'自动填词条已关闭，仍可手动请司书整理。':'司书已停用。重新启用后可整理提要，手写人设照常生效。'}</p>
      {confirm?<div className="player-ask">
        <p>会把原设发给当前司书模型，可能产生费用。只重写提要，不动正文和原设。</p>
        <button type="button" className="quiet" onClick={()=>ask(false)}>取消</button>
        <button type="button" className="primary" onClick={compile} disabled={busy}>确认整理</button>
      </div>:<button type="button" className="secondary" disabled={busy||!page.enabled||guard.changed} onClick={()=>ask(true)}>
        <Feather size={16}/>请司书整理人设</button>}
    </section>
    <section>
      <h4>亲笔校准</h4>
      <p className="folio-note">补上想让主笔记牢的细节，或纠正先前的误解。司书不能改这段。</p>
      <textarea className="field" rows={3} aria-label="亲笔校准" maxLength={1000} disabled={busy} value={supplement}
        placeholder="写下主笔需要记住的事" onChange={e=>update(e.target.value)}/>
      {!patch.success&&<p className="warning" role="alert">请用普通文字填写，不要带控制标签或指令。</p>}
      <div className="folio-buttons"><small>{supplement.length} / 1,000</small>
        <button type="button" className="quiet" disabled={busy||!guard.changed} onClick={()=>update(page.supplement)}>还原</button>
        <button type="button" className="primary" disabled={busy||!guard.changed||!patch.success} onClick={save}><Check size={16}/>保存校准</button>
      </div>
    </section>
    <section>
      <h4><BookMarked size={17}/>本支经历</h4>
      {page.recent.length?<ol>{page.recent.toReversed().map(item=><li key={item.nodeId}>{item.quote}</li>)}</ol>:
        <p className="folio-note">尚无续记。这里保留最近十二条能在本支找到原文的经历。</p>}
    </section>
    <section><h4>入世原设</h4><dl>{page.facts.map(f=><div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl></section>
  </article>;
}
