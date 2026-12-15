import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Bookmark, Check, Eye, EyeOff, FilePenLine, GitBranch, History } from 'lucide-react';
import type { TreeNode, TreeSlice } from '@wuyu/shared';
import type { Turns } from '../turns/index.ts';
import { Busy, Failure, Panel, failureText, seasonName } from '../ui/index.ts';
import { request } from '../net/index.ts';
import { bookmarks, branchGraph, recordMark } from './reading.ts';

export type Manuscript =
  | {kind:'edit'|'bookmark'|'hide'; node:TreeNode}
  | {kind:'branches'};

interface Props {
  task:Manuscript;
  turns:Turns;
  close:()=>void;
  locked:boolean;
}

export function Manuscripts({task,turns,close,locked}:Props) {
  const [value,setValue] = useState(task.kind === 'edit' ? task.node.content : '');
  const [done,setDone] = useState('');
  const stop = locked || turns.busy;
  if (task.kind === 'branches') return <Branches turns={turns} close={close} locked={locked}/>;
  const {kind,node} = task;
  const marking = kind === 'bookmark';
  const hiding = kind === 'hide';
  const label = marking ? '添加书签' : hiding ? '隐藏此段' : node.role === 'user' ? '改写并重新生成' : '修改正文';
  async function submit() {
    if (stop) return;
    if (marking) {
      if (!await turns.checkpoint(node.id,value)) return;
      if (!recordMark(turns.detail!.saveId,node.id,value.trim())) {
        setDone('书签已交给本地服务。浏览器未能记住书签的位置，可从分支列表查找此段。');
        return;
      }
    } else if (hiding) {
      if (!await turns.hide(node.id,true)) return;
    } else if (!await turns.edit(node.id,value)) return;
    close();
  }

  function leave() {
    if(kind==='edit' && value!==node.content && !turns.busy && !window.confirm('放弃尚未保存的改写？'))return;
    close();
  }
  return <Panel title={label} close={leave} width={620}
    icon={marking ? <Bookmark/> : hiding ? <EyeOff/> : <FilePenLine/>}>
    {done ? <p role="status">{done}</p> :
      <form className="alter-note" onSubmit={event=>{ event.preventDefault(); void submit(); }}>
        {hiding || marking ? <blockquote>{node.content.slice(0,128)}{node.content.length>128 && '…'}</blockquote> : null}
        {marking ? <input aria-label="书签名" placeholder="给这一段起个名字" className="field" maxLength={100}
          required value={value} onChange={e=>setValue(e.target.value)}/> : hiding ?
          <p>本段会从正文中收起。可以在分支与书签里恢复。</p> :
          <><textarea className="field" aria-label="修改内容" required value={value} onChange={e=>setValue(e.target.value)}
            maxLength={32000} rows={node.role==='user' ? 5 : 10}/>
            <p>{node.role==='user' ? '会从此处另开分支并调用模型。原对话保留在分支中。' :
              '保存会直接修改这一段正文。已有的修为和物品记录不随文字改写。'}</p></>}
        {turns.error && <Failure message={turns.error}/>}
        <div className="flex justify-end gap-3">
          <button type="button" className="quiet" onClick={leave}>{turns.busy?'收起':'取消'}</button>
          <button type="submit" className="primary" disabled={stop || (!hiding && (!value.trim() || (!marking && value===node.content)))}>
            <Check size={16}/>{label}
          </button>
        </div>
      </form>}
  </Panel>;
}

function snippet(n:TreeNode) {
  return n.hidden ? '这段文字已隐藏' : n.content.trim() || seasonName(n.seasonIndex)+' · 起点';
}

function Branches({turns,close,locked}:Omit<Props,'task'>) {
  const [page,setPage] = useState(0);
  const [selected,setSelected] = useState('');
  const [remote,setRemote] = useState<TreeNode>();
  const [error,setError] = useState('');
  const tree = turns.tree!;
  const all = tree.nodes;
  const book = bookmarks(turns.detail!.saveId);
  const {forks,other}=useMemo(()=>branchGraph(all,turns.path),[all,turns.path]);
  const rows = [turns.path.filter(n=>n.role !== 'system_note').slice().reverse(),other,[],all.filter(n=>n.hidden)][page]!;
  const stop = locked || turns.busy;
  const loaded = all.find(n=>n.id===selected);
  const node = loaded ?? (remote?.id===selected ? remote : undefined);
  const saveId = turns.detail!.saveId;
  useEffect(()=>{
    if (!selected || loaded) return;
    const controller=new AbortController();
    const path='/api/saves/' + encodeURIComponent(saveId) + '/tree?from=' + encodeURIComponent(selected) + '&depth=0';
    void request<TreeSlice>(path,{signal:controller.signal}).then(tree=>{
      if (controller.signal.aborted) return;
      const found=tree.nodes.find(row=>row.id===selected);
      if (found) setRemote(found);
      else setError('没有找到书签对应的文字。');
    }).catch(e=>{ if (!controller.signal.aborted) setError(failureText(e)); });
    return ()=>controller.abort();
  },[loaded,selected,saveId]);
  const sealed = (node?.sealed || (node && node.seasonIndex !== turns.state?.clock.seasonIndex)) && turns.detail?.mode === 'formal';
  const head = tree.activeHead;
  function choose(id:string) {
    setSelected(id);
    setError('');
    setRemote(undefined);
    if (!turns.canRetry) turns.clearError();
  }
  async function go() {
    if (stop || !node || sealed || selected===head) return;
    const current = turns.path.at(-1);
    const isEdition = loaded && !node.sealed && node.role==='narrator' && node.parentId && current &&
      all.some(parent=>parent.id===node.parentId && parent.role==='user') &&
      (node.parentId === current.id || node.parentId === current.parentId);
    const target = node.role==='user' ? node.parentId : selected;
    if (target && await (isEdition ? turns.select(target) : turns.switchBranch(target))) close();
  }

  return <Panel title="分支与书签" icon={<GitBranch/>} close={close} width={740}>
    <div className="branch-tabs" role="group" aria-label="查阅范围">
      {['当前对话','其他分支','书签','已隐藏'].map((title,i)=>
        <button className="quiet" key={title} aria-pressed={page===i} onClick={()=>{choose('');setPage(i);}}>{title}</button>)}
    </div>
    {turns.error && <Failure message={turns.error}/>}
    {selected ? <div className="branch-confirm">
      <button className="quiet" onClick={()=>choose('')}>返回列表</button>
      {error ? <Failure message={error}/> : !node ? <Busy>正在查找书签</Busy> : <>
        <blockquote>{node.hidden ? '这段文字已隐藏。' : node.content || '本段起点'}</blockquote>
        {sealed ? <p>正式存档的旧卷已封存，可以重读。</p> : selected===head ?
          <p>这里就是当前进度。</p> : <>
            <p>{node.role==='user' ? '回到这句发言之前，可以另写一句。' : '从这里接着写。'}原进度仍可在其他分支中找到。</p>
            <button className="primary" disabled={stop || (node.role==='user' && !node.parentId)} onClick={()=>void go()}>
              <History size={17}/>{node.role==='user' ? '回到这句之前' : '从此处继续'}
            </button>
          </>}
      </>}
    </div> : <>
      <div className="branch-list">
        {page===1 && forks.map(({id,root,paths})=><section className="fork" key={id}>
          <h4><GitBranch size={16}/><span>{root?snippet(root):'分岔处'}</span></h4>
          {paths.map(({start,selected:here,tip,span},i)=><div className="fork-limb" key={start.id} data-current={here}>
            <button onClick={()=>choose(start.id)}>
              <small>{here?'当前分支 · ':''}{start.role==='user'?'发言':start.role==='narrator'?'稿件':'分支'} {i+1}
                {span>1?' · 共 '+span+' 段':''}</small>
              <span>{snippet(start)}</span>
            </button>
            {span>1 && <button onClick={()=>choose(tip.id)} className="fork-tip"><small>查看末段</small><span>{snippet(tip)}</span></button>}
            {tree.truncated && <button className="quiet" disabled={stop} onClick={()=>void turns.expandBranch(tip.id)}>向后查找</button>}
          </div>)}
        </section>)}
        {page===2 ? book.length ? book.map(b=>
          <button className="bookmark-row" key={b.name} onClick={()=>choose(b.nodeId)}>
            <Bookmark size={17}/>{b.name}<ArrowUpRight size={15}/>
          </button>) : <p className="muted">此浏览器还没有记下书签。点正文旁的书签图标即可添加。</p>
          : rows.length ? rows.map(n=><div key={n.id} className="branch-row">
            <button onClick={()=>choose(n.id)}>
              <small>{seasonName(n.seasonIndex)} · {n.role==='user'?'我':n.role==='narrator'?'正文':'起点'}{n.id===head ? ' · 当前' : n.sealed ? ' · 已封存' : ''}</small>
              <span>{page===3?n.content:snippet(n)}</span>
            </button>
            {page===1 && tree.truncated && <button className="quiet" disabled={stop} onClick={()=>void turns.expandBranch(n.id)}>向后查找</button>}
            {n.hidden && <button className="quiet" disabled={stop} onClick={()=>void turns.hide(n.id,false)}><Eye size={17}/>恢复显示</button>}
          </div>) : page===1 && forks.length ? null : <p className="muted">{page===1 ? '尚未读到其他分支。换稿或改写自己的发言后，可在这里回看。' : '这里还没有记录。'}</p>}
      </div>
      {page===0 && turns.path[0]?.parentId && <button className="secondary" disabled={stop} onClick={()=>void turns.loadEarlier()}>载入更早的对话</button>}
      {page===1 && tree.truncated && <p className="muted">只列出已载入的分支。选择“向后查找”可读取该处的后续。</p>}
    </>}
  </Panel>;
}
