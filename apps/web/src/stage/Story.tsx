import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDown, Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, CornerDownLeft, EyeOff, Feather, FilePenLine, GitBranch,
  History, LoaderCircle, MessageCircle, PenLine, RefreshCw, RotateCcw, SlidersHorizontal, Square, X,
} from 'lucide-react';
import type { NarrativePresetConfig, SaveOpeningResponse, TreeNode } from '@wuyu/shared';
import type { Turns } from '../turns/index.ts';
import { needsOpening } from '../net/index.ts';
import { Blossom, Panel, remember, seasonName } from '../ui/index.ts';
import { Manuscripts, type Manuscript } from './Manuscripts.tsx';
import { editions, openingHint, visibleNotes } from './reading.ts';

interface Props {
  generation?:NarrativePresetConfig['generation']|undefined;
  turns: Turns; opening: SaveOpeningResponse | undefined; locked: boolean; modelReady: boolean | null;
  settings:()=>void; inspecting:(id:string)=>void;
  reply: string; setReply:(text:string)=>void;
  clue:string | null; clearClue:()=>void;
}
const pageSize = 48;
const openingReasons: Record<string, string> = {
  'stopReason=refusal': '模型拒绝了请求。', 'stopReason=safety': '通道拦截了这次生成。',
  'stopReason=length': '模型提前截断了正文。', 'stopReason=aborted': '请求中断。',
  hard_hit: '正文含禁用内容。', leaked: '正文涉及未公开内容。', empty: '模型未返回正文。',
  too_short: '正文不足 40 字。', request_error: '请求失败，请检查主笔通道和模型。',
};

function Prose({text}: {text:string}) {
  return <div className="verse">{text.split(/\n[\t ]*\n/u).map((part,i) =>
    <p key={i}>{part.split(/(「[^」\n]*」|“[^”\n]*”)/u).map((line,k)=>k%2 ? <span className="spoken-line" key={k}>{line}</span> : line)}</p>
  )}</div>;
}

function SmallAction({label,children,run,disabled=false}: {
  label:string; children:ReactNode; run:()=>void; disabled?:boolean;
}) {
  return <button type="button" disabled={disabled} title={label} aria-label={label} onClick={run}>{children}</button>;
}

export function Story({turns,generation,opening,locked,modelReady,settings,inspecting,reply,setReply,clue,clearClue}:Props) {
  const {
    detail, path, canAbort, draft, streaming, pendingInput, error, busy, editing, candidate, aborted,
  } = turns;
  const [task,setTask] = useState<Manuscript | null>(null);
  const [suggest,setSuggest] = useState(false);
  const [away,setAway] = useState(false);
  const [lastSent, setLastSent] = useState('');
  const [notice,setNotice] = useState('');
  const [limit,setLimit] = useState(pageSize);
  const visible = useMemo(()=>visibleNotes(path),[path]);
  const recover=useMemo(()=>turns.tree?.nodes.length===1 && needsOpening(turns.tree),[turns.tree]);
  const hasEarlier = visible.length > limit || !!path[0]?.parentId;
  const list = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const pinned = useRef(true);
  const previous = useRef('');
  const head = path.at(-1);
  const hint = useMemo(() => openingHint(detail!.saveId,opening),[detail,opening]);
  const suggested = head?.id === hint.nodeId && !head.hidden ? hint.replies : head?.appendix?.options??[];
  const optionName = head?.appendix?.options?.length?'可选行动':'破冰回复';
  const canRevise = head?.role==='narrator' && !head.sealed && path.at(-2)?.role==='user';
  const siblings=useMemo(()=>editions(turns.tree?.nodes??[],head),[turns.tree,head]);
  const at=siblings.findIndex(n=>n.id===head?.id);
  const report=candidate?.id ?? (head?.role==='narrator' && path.at(-2)?.role==='user' ? head.id : undefined);
  const stopped = busy || locked;
  const mustRetry = turns.canRetry && head?.role === 'user';
  const firstTurn = path.length===2 && head?.role==='narrator' && !path[0]?.parentId;
  function track() {
    const el = list.current;
    if (!el) return;
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 65;
    setAway(!pinned.current);
  }
  const latest = useCallback(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
    pinned.current = true;
    setAway(false);
  },[]);
  useLayoutEffect(() => {
    if (!list.current || !head) return;
    const fresh = !previous.current || previous.current !== head.id;
    if (fresh && firstTurn && !streaming) {
      list.current.scrollTop = 0;
      track();
    } else if (fresh || pinned.current) latest();
    previous.current = head.id;
  },[head?.id,draft,pendingInput,streaming,candidate,firstTurn]);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const observer = new ResizeObserver(()=>{ if (pinned.current && !firstTurn) latest(); else track(); });
    observer.observe(el);
    return () => observer.disconnect();
  }, [firstTurn]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(()=>setNotice(''),4000);
    return () => window.clearTimeout(timer);
  },[notice]);
  async function earlier() {
    const el = list.current!;
    const old = el.scrollHeight;
    const pos = el.scrollTop;
    if (visible.length <= limit && !await turns.loadEarlier()) return;
    setLimit(n=>n+pageSize);
    requestAnimationFrame(()=>{ el.scrollTop = el.scrollHeight-old+pos; track(); });
  }
  async function send() {
    if (!reply.trim() || stopped || mustRetry) return;
    if (modelReady===false) { settings(); return; }
    const text = reply.trim();
    latest();
    if (await turns.send(text,clue ? [clue] : undefined)) {
      setLastSent(text);
      // The player may have started a new draft while the initial POST was awaiting its receipt.
      if (editor.current?.value === reply) setReply('');
      else clearClue();
    }
  }
  const { canRetry, clearError, swipe, continueTurn,select } = turns;
  const operate = useCallback((t:Manuscript) => {
    if (!canRetry) clearError();
    setTask(t);
  },[canRetry,clearError]);
  function choose(text:string) {
    if (reply.trim() && reply !== text && !window.confirm('用这句话替换尚未发送的草稿？')) return;
    setSuggest(false);
    clearClue();
    setReply(text);
    requestAnimationFrame(()=>editor.current?.focus());
  }
  // The streamed paragraph and the input change frequently. Settled pages stay untouched.
  const settled = useMemo(()=>visible.slice(-limit).map((n:TreeNode)=>{
    if (n.role==='system_note') return <div className="season-break" key={n.id}>
      <Blossom/>{seasonName(n.seasonIndex)}{n.content && ' · ' + n.content}
    </div>;
    return <article key={n.id} className={'node node-' + n.role}>
      {n.role==='user' && <span className="self-label">我</span>}
      <Prose text={n.content}/>
      {n===head&&n.appendix&&(n.appendix.summary||n.appendix.time)&&<details className="story-appendix">
        <summary>随文附页</summary>
        {n.appendix.time&&<p>{n.appendix.time}</p>}
        {n.appendix.summary&&<p>{n.appendix.summary}</p>}
      </details>}
      {n===head && canRevise && n.truncated && generation?.truncationHint!==false && <p className="length-notice" role="status">
        本段因长度上限停笔，可点续写补全。
        <button type="button" className="secondary" disabled={stopped} onClick={()=>{
          if(modelReady===false)return settings();latest();void continueTurn(n.id);
        }}><PenLine size={15}/>续写补全</button>
      </p>}
      {n.edited && <small className="edited-mark">已修改</small>}
      <div className="node-tools">
      {n===head && at>=0 && siblings.length>1 && <div className="sibling-nav" role="group" aria-label="切换本回合稿件">
        <SmallAction label="上一稿" disabled={stopped || at===0} run={()=>void select(siblings[at-1]!.id)}><ChevronLeft/></SmallAction>
        <span>{at+1} / {siblings.length}</span>
        <SmallAction label="下一稿" disabled={stopped || at+1>=siblings.length} run={()=>void select(siblings[at+1]!.id)}><ChevronRight/></SmallAction>
      </div>}
      {n!==head && n.role==='narrator' && n.id!==hint.nodeId && path.find(p=>p.id===n.parentId)?.role!=='system_note' && <SmallAction label="查看这回详情" run={()=>inspecting(n.id)}><CircleHelp/></SmallAction>}
      <SmallAction label="添加书签" disabled={stopped} run={()=>operate({kind:'bookmark',node:n})}><Bookmark/></SmallAction>
      {!n.sealed && <SmallAction label={n.role==='user' ? '改写发言' : '修改正文'} disabled={stopped} run={()=>operate({kind:'edit',node:n})}><FilePenLine/></SmallAction>}
      <SmallAction label="隐藏此段" disabled={stopped} run={()=>operate({kind:'hide',node:n})}><EyeOff/></SmallAction>
      {n===head && canRevise && <>
        {(generation?.swipeMode==='rebuild_latest'?[true,false]:[false,true]).map((rebuild,index)=>{
          const label=rebuild?'重建重 roll':generation?.swipeMode==='rebuild_latest'?'沿用换稿':'换稿';
          return <SmallAction key={label} label={label} disabled={stopped}
            run={()=>{if(modelReady===false)return settings();latest();void swipe(n.id,rebuild ? true : generation ? false : undefined);}}>
            {rebuild?<SlidersHorizontal/>:<RefreshCw/>}<span>{label}</span>{!index && <i className="default-swipe" aria-label="默认方式"/>}
          </SmallAction>;
        })}
        <SmallAction label="续写" disabled={stopped} run={()=>{if(modelReady===false)return settings();latest();void continueTurn(n.id);}}><PenLine/><span>续写</span></SmallAction>
      </>}
      </div>
    </article>;
  }),[visible,limit,stopped,head,canRevise,generation,operate,latest,swipe,continueTurn,at,siblings,hint.nodeId,path,select,modelReady,settings,inspecting]);
  const apply = async () => { if (candidate && await turns.select(candidate.id)) { latest(); setNotice('已采用这份稿件。'); } };
  return <>
    <div className="leaves">
      <div className="leaf-scroll" tabIndex={0} aria-label="故事正文" ref={list} onScroll={track}>
        {hasEarlier && <button className="quiet old-turns" disabled={stopped} onClick={()=>void earlier()}><History size={16}/>载入更早的对话</button>}
        {opening?.mode === 'llm' && opening.effectiveMode !== opening.mode && <p className="turn-hint">主笔未能写好开场，已改用本地开场。{opening.fallbackReason && openingReasons[opening.fallbackReason]}</p>}
        {recover &&
          <div className="recover-opening"><p>这份存档还没有开场白。</p>
            <button className="secondary" disabled={stopped} onClick={()=>void turns.recoverOpening(first=>{
              remember('opening.' + detail!.saveId, {nodeId:first.nodeId,replies:first.suggestedReplies ?? [],heroine:first.heroineId ?? ''});
            })}>补写本地开场</button>
          </div>}
        {settled}
        {!recover && !path.some(n=>n.role!=='system_note' && !n.hidden) && !streaming &&
          <div className="recover-opening">
            <p>{path.some(n=>n.role!=='system_note' && n.hidden)?'正文已收起，可在分支与书签中恢复。':
              '这条分支还没有正文。可以从这里落笔，也可以回到其他分支。'}</p>
            <button className="secondary" onClick={()=>operate({kind:'branches'})}><GitBranch size={16}/>查找原稿</button>
          </div>}
        {pendingInput && <article className="node node-user"><span className="self-label">我</span><Prose text={pendingInput}/></article>}
        {(streaming || editing) && <article className="streaming">
          {draft && <Prose text={draft}/>}
          <div className="ink-loading" role="status"><LoaderCircle size={16}/>
            {turns.reconnecting ? '正在接续断开的文字' : editing ? '改写已送出，正在等候新稿' : draft ? '落笔中' : '等候主笔落笔'}
          </div>
        </article>}
        {candidate && <aside className="candidate">
          <h3>{aborted ? '未完的备选稿' : '备选稿'}</h3>
          <Prose text={candidate.content}/>
          {candidate.truncated && generation?.truncationHint!==false && <p className="length-notice">本段因长度上限停笔，采用后可续写补全。</p>}
          <div className="flex justify-end gap-2 flex-wrap">
            <button className="quiet" disabled={stopped} onClick={()=>turns.dismissCandidate()}>保留原稿</button>
            <button className="primary" disabled={stopped} onClick={()=>void apply()}><Check size={16}/>采用此稿</button>
          </div>
        </aside>}
        {aborted && !candidate && <p className="turn-hint">已停笔。</p>}
      </div>
    </div>
    <div className="composer">
      {(error || turns.canRetry) && !task && <div className="send-failure" role="alert">
        <span>{error || '上一回合尚未完成，可以重试。'}</span>
        {!turns.canRetry && <button disabled={stopped} onClick={()=>{turns.clearError();void turns.refresh();}}><RefreshCw/>刷新存档</button>}
        {turns.canRetry && <button disabled={stopped} onClick={()=>void turns.retry()}><RotateCcw/>重试</button>}
        {lastSent && !turns.canRetry && !reply && head?.role==='user' && <button disabled={stopped} onClick={()=>choose(lastSent)}>取回文字</button>}
        <button onClick={settings}>模型设置</button>
        {!turns.canRetry && <button aria-label="关闭提示" onClick={turns.clearError}><X/></button>}
      </div>}
      {notice && <span className="turn-hint" role="status">{notice}</span>}
      <div className="composer-tools">
        {clue && <button className="suggest-trigger" title="取消关联机缘" onClick={clearClue}>回应机缘<X/></button>}
        {suggested.length>0 && <button className="suggest-trigger" onClick={()=>setSuggest(true)}><MessageCircle/>{optionName}<ChevronDown/></button>}
        <button onClick={()=>operate({kind:'branches'})}><GitBranch/>分支与书签</button>
        {report && !busy && <button onClick={()=>inspecting(report)}><CircleHelp/>{candidate?'备选稿详情':'回合详情'}</button>}
        {away && <button className="jump-end" aria-label="回到最新" title="回到最新" onClick={latest}><ArrowDown/><span>回到最新</span></button>}
        {modelReady!==true && <button className="config-link" onClick={settings}><SlidersHorizontal/>{modelReady===false?'配置主笔':'核对主笔'}</button>}
      </div>
      <div className="inkwell">
        <textarea ref={editor} rows={2} aria-label="想说的话或要做的事" value={reply}
          onChange={e=>setReply(e.currentTarget.value)} placeholder="写下想说的话，或要做的事…"
          onKeyDown={e=>{
            if (e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !e.repeat &&
                (!window.matchMedia('(pointer: coarse)').matches || e.ctrlKey || e.metaKey)) {
              e.preventDefault(); void send();
            }
          }}/>
        {streaming ? <button className="primary" disabled={!canAbort} onClick={()=>void turns.abort()}><Square size={15}/>停笔</button> :
          <button className="primary" aria-label="发送" disabled={stopped || !reply.trim() || mustRetry} onClick={()=>void send()}>
            <Feather size={18}/><span>落笔</span><CornerDownLeft className="return-icon" size={14}/>
          </button>}
      </div>
    </div>
    {suggest && <Panel title={optionName} width={600} icon={<MessageCircle/>} close={()=>setSuggest(false)}>
      <p className="muted mb-3">先选一句，改好再发。</p>
      <div className="reply-choices">{suggested.map((text,i)=>
        <button key={i} onClick={()=>choose(text)}><span>{i+1}</span>{text}</button>)}</div>
    </Panel>}
    {task && <Manuscripts task={task} locked={locked} turns={turns} close={()=>setTask(null)}/>}
  </>;
}
