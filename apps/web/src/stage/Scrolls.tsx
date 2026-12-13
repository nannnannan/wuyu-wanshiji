import { useEffect, useState } from 'react';
import { BookMarked, BookOpenText, Eye, Mail, MailOpen, ScrollText, Sprout, Trash2 } from 'lucide-react';
import { realmLabel, resolvePathLabel, resolveRoleLabel } from '@wuyu/shared';
import type { InspectorSnapshot, OpeningOptionsResponse, RelationshipState, StateResponse, VerdictSummary } from '@wuyu/shared';
import { Busy, Failure, Medallion, Panel, dateName, failureText, localTime, placeName, regionName, seasonName, timeName } from '../ui/index.ts';
import type { Turns } from '../turns/index.ts';
import type { WorldEvents } from '../events/index.ts';
import { request } from '../net/index.ts';
import { chapters, speaker, verdictLabel } from './reading.ts';

type Sheet = { options: OpeningOptionsResponse; close:()=>void };
const bonds:Record<RelationshipState['stage'],string> = {
  stranger:'陌路',acquainted:'初识',friendly:'相熟',confidant:'知己',jiaoxin:'交心',
  xindong:'心动',qingxin:'倾心',daolv:'道侣',estranged:'疏远',rival:'对手',
};

export function Character({options,state,name,close}:Sheet & {state:StateResponse;name:string}) {
  const {player,clock,scene,relations} = state;
  const [titles,setTitles] = useState<Record<string,string>>({});
  useEffect(()=>{
    const controller = new AbortController();
    const {signal} = controller;
    const ids = new Set([...player.items.map(i=>i.id),...player.arts?.map(a=>a.id) ?? []]);
    void (async()=>{
      for (const id of ids) {
        if (signal.aborted) return;
        if (!/^[\w.-]+$/u.test(id)) continue;
        try {
          const result = await request<{title:string}>('/api/lore/' + encodeURIComponent(id), {signal});
          if (!signal.aborted) setTitles(old=>({...old,[id]:result.title}));
        } catch { /* Save-local possessions are not necessarily in master lore. */ }
      }
    })();
    return ()=>controller.abort();
  },[player]);
  const loc = placeName(options,scene);
  const region = regionName(scene.region);
  const present = options.heroines.filter(h=>scene.npcIds.includes(h.id));
  const myRelations = relations.filter(r=> r.a==='player' || r.b==='player');
  return <Panel title="道果心境" icon={<Sprout/>} close={close} width={700}>
    <div className="profile-scroll">
      <div className="character-signature">
        <span className="surname-tile">{name.slice(0,1)}</span>
        <div><h3>{name}</h3><p>{resolveRoleLabel(player.rolePosition,player.customRoleLabel)} · {realmLabel(player.realm,player.realmPhase)}</p></div>
        <span className="small-seal">{player.mood}</span>
      </div>
      <section>
        <h4>心中执念</h4>
        <p className="motto">{player.obsession}</p>
        {player.moodNote && <p>{player.moodNote}</p>}
      </section>
      <dl className="key-lines">
        <dt>道途</dt><dd>{player.pathTendency ? resolvePathLabel(player.pathTendency) :
          ({mo:'魔道',zheng:'正道',yuanrong:'圆融',undecided:'未定'} as const)[player.path ?? 'undecided']}</dd>
        <dt>历法</dt><dd>{dateName(clock)} · {timeName(clock)} · 本季第 {clock.dayInSeason} 日</dd>
        <dt>此地</dt><dd>{loc === region ? region : region+' · '+loc}</dd>
        <dt>随身物品</dt><dd>{player.items.length ? player.items.map(i =>
          <p key={i.id}>{i.natal && '本命 · '}{titles[i.id] ?? i.id} × {i.count}</p>) : '暂无记录'}</dd>
        <dt>所学</dt><dd>{player.arts?.length ? player.arts.map(i=><p key={i.id}>{titles[i.id] ?? i.id}</p>) : '暂无记录'}</dd>
      </dl>
      {present.map(h=><section key={h.id}>
        <h4>此刻在场</h4>
        <div className="flex items-center gap-4"><Medallion name={h.title} id={h.id}/>
          <div><strong>{h.title} · {h.epithet}</strong><p>{h.publicHook}</p></div></div>
      </section>)}
      <section><h4>人间缘分</h4>
        {myRelations.length ? myRelations.map(r=><p key={r.a+' '+r.b}>
          {speaker(options,r.a==='player'?r.b:r.a)} · {bonds[r.stage]} {r.notes}
        </p>) : <p className="muted">还没有记下交情。</p>}
      </section>
    </div>
  </Panel>;
}

export function Chronicle({turns,close,follow}: {turns:Turns;close:()=>void;follow:(text:string,id:string)=>void}) {
  const [page,setPage] = useState(0);
  const arcs = turns.state?.fortuneArcs ?? [];
  const seasons = chapters(turns.path);
  return <Panel title="天机录" icon={<ScrollText/>} close={close} width={760}>
    <div className="branch-tabs">
      <button className="quiet" aria-pressed={!page} onClick={()=>setPage(0)}><BookOpenText size={17}/>本档亲历</button>
      <button className="quiet" aria-pressed={page===1} onClick={()=>setPage(1)}><BookMarked size={17}/>机缘线索</button>
    </div>
    {page === 0 ? <div className="chronicle">
      <p className="muted">按当前分支整理，隐藏的段落不收录。</p>
      {seasons.map(({entries,index,sealed},i)=><details key={index+'-'+i} open={i===0}>
        <summary>{seasonName(index)} · {entries.length} 段 {sealed && ' · 已封存'}</summary>
        {entries.length ? entries.map(n=><p key={n.id}>{n.role==='user' && <b>我 </b>}{n.content}</p>) : <p className="muted">本季还没有留下文字。</p>}
      </details>)}
      {turns.path[0]?.parentId && <button className="secondary" disabled={turns.busy} onClick={()=>void turns.loadEarlier()}>载入更早的对话</button>}
    </div> : <div className="chronicle">
      {!arcs.length && <p className="muted">还没有察觉机缘线索。</p>}
      {arcs.map(a=><div className="clue" key={a.id}>
        {a.clues.map((c,i)=><p key={i}>{c}</p>)}
        {a.status && <p>{({latent:'未显',noticed:'已察觉',active:'正追寻',dormant:'暂歇',resolved:'了结'})[a.status]}</p>}
        {!!a.clues[0] && a.status!=='resolved' && <button className="secondary" onClick={()=>follow(a.clues[0]!,a.id)}>带入对话</button>}
      </div>)}
    </div>}
  </Panel>;
}

export function Inbox({options,events,close}:Sheet & {events:WorldEvents}) {
  const [current,setCurrent] = useState('');
  const letter = events.letters.find(l=>l.id===current);
  const status = {open:'正在收信',connecting:'正在连接',reconnecting:'正在重连',closed:'收信已中断'}[events.connection];
  return <Panel title="传音玉简" icon={<Mail/>} width={660} close={close}>
    <div className="inbox">
      <div className="inbox-head"><span>{status} · {events.unread} 封未读</span>
        <button className="quiet" onClick={()=>events.markRead()} disabled={!events.unread}>全部已读</button>
        <button className="quiet" disabled={!events.letters.length} onClick={()=>{
          if (confirm('清除这个浏览器里收到的全部传音副本？清除后无法从本页恢复。')) {events.clearLetters();setCurrent('');}
        }}><Trash2 size={16}/>清空副本</button>
      </div>
      <p className="muted">本机收信箱汇集各存档的实时来信，只保留此浏览器收到的副本。</p>
      {events.storageWarning && <Failure message={events.storageWarning}/>}
      {letter ? <section className="letter">
        <button className="quiet" onClick={()=>setCurrent('')}>返回信匣</button>
        <h3>{speaker(options,letter.sender)}</h3><time>{seasonName(letter.seasonIndex)} · 收于 {localTime(letter.receivedAt)}</time>
        <p>{letter.content}</p>
      </section> : !events.letters.length ? <div className="empty-inbox"><MailOpen size={44}/>尚无来信</div> :
        events.letters.map(l=><button key={l.id} className="letter-row" onClick={() => { events.markRead(l.id); setCurrent(l.id); }}>
          <Medallion id={l.sender} name={speaker(options,l.sender)}/>
          <div><strong>{speaker(options,l.sender)}{!l.read && <small>未读</small>}</strong>
            <span>{l.content}</span></div>
          <time>{seasonName(l.seasonIndex)}</time>
        </button>)}
    </div>
  </Panel>;
}

export function Inspector({id,verdict,close}:{id:string;verdict:VerdictSummary|null;close:()=>void}) {
  const [result,setResult] = useState<InspectorSnapshot>();
  const [error,setError] = useState('');
  useEffect(()=>{
    const controller = new AbortController();
    void request<InspectorSnapshot>('/api/inspector/'+encodeURIComponent(id),{signal:controller.signal})
      .then(setResult).catch(e=>{if (!controller.signal.aborted) setError(failureText(e));});
    return ()=>controller.abort();
  },[id]);
  return <Panel title="回合详情" icon={<Eye/>} close={close}>
    {error ? <p>{error} 仅本地调试服务保留最近回合的详情。</p> : !result ? <Busy>查阅中</Busy> : <>
      <dl className="key-lines">
        <dt>判决</dt><dd>{verdictLabel(result.verdict ?? verdict) || '无需裁定'}</dd>
        <dt>已取用的词条</dt><dd>{result.candidates.filter(c=>c.placed && c.placed.granularity > 0).length} 条</dd>
        <dt>历史对话</dt><dd>{result.history.rawTurns} 个回合</dd>
        <dt>检索预算</dt><dd>{result.budget.total.toLocaleString()} 字</dd>
        {result.front && <><dt>并行任务</dt><dd>{result.front.lanes.filter(l=>l.outcome==='ok').length} / {result.front.lanes.length} 路完成</dd></>}
        {!!result.stateWrites?.length && <><dt>状态变更</dt><dd>{result.stateWrites.filter(w=>w.status==='accepted').length} 项已采纳</dd></>}
      </dl>
      <p className="muted mt-4">这里只列出本回合的统计，不展开未揭晓的剧情。</p>
    </>}
  </Panel>;
}
