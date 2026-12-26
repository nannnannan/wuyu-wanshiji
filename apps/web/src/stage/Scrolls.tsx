import { useEffect, useState } from 'react';
import { PLAYER_PERSONA_FIELDS } from '@wuyu/shared';
import { NotebookPen, Waves, BookMarked, BookOpenText, ChevronRight, Eye, GitBranch, Mail, MailOpen, ScrollText, Sprout, Trash2 } from 'lucide-react';
import { PublicReceiptSchema, ROLE_SPECS, REALM_LADDER, realmLabel, resolvePathLabel, resolveRoleLabel } from '@wuyu/shared';
import type { CastMember, ObsessionPolarity, PublicReceipt, OpeningOptionsResponse, StateResponse, StoryArcCatalog } from '@wuyu/shared';
import { Busy, Failure, Medallion, Panel, dateName, failureText, localTime, placeName, regionName, seasonName, timeName } from '../ui/index.ts';
import type { Turns } from '../turns/index.ts';
import type { WorldEvents } from '../events/index.ts';
import { request } from '../net/index.ts';
import { MarkedText, ReadNotice, relationship as bonds, stages, summarizeAlmanacStorySpines, useRead, type Archive } from '../almanac/index.ts';
import { years, speaker, verdictLabel } from './reading.ts';
import { polarityTitle, stanceTitle } from './calendar.ts';

type Sheet = { options: OpeningOptionsResponse; close:()=>void };

export function Character({options,state,name,close,calibrate,members=[],saveId,refresh,playerBook}:Sheet & {
  playerBook?:()=>void;
  state:StateResponse;name:string;members?:CastMember[];calibrate?:(id:string)=>void;saveId?:string;refresh?:()=>Promise<unknown>|void;
}) {
  const {player,clock,scene,relations} = state;
  const [titles,setTitles] = useState<Record<string,string>>({});
  const [editing,setEditing] = useState(false);
  const [draft,setDraft] = useState(player.obsession);
  const [tone,setTone] = useState<ObsessionPolarity | ''>(player.obsessionPolarity ?? '');
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState<unknown>(null);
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
  const realm=REALM_LADDER.find(r=>r.id===player.realm);
  const present = options.heroines.filter(h=>scene.npcIds.includes(h.id));
  const known=(id:string)=>members.find(m=>m.npcId===id || m.entityId===id);
  const npcName=(id:string)=>known(id)?.name ?? speaker(options,id);
  const myRelations = relations.filter(r=> r.a==='player' || r.b==='player');
  return <Panel title="道果心境" icon={<Sprout/>} close={close} width={700}>
    <div className="profile-scroll">
      <div className="character-signature">
        <span className="surname-tile">{name.slice(0,1)}</span>
        <div><h3>{name}</h3><p>{resolveRoleLabel(player.rolePosition,player.customRoleLabel)} · {realmLabel(player.realm,player.realmPhase)}</p></div>
        <span className="small-seal">{player.mood}</span>
      </div>
      {playerBook&&<button type="button" className="secondary player-book-open" onClick={playerBook}><BookMarked size={17}/>玩家世界书</button>}
      <section className="heart-ink" data-tone={player.obsessionPolarity}>
        <div className="heart-ink-head">
          <h4>心中执念 · {player.obsessionPolarity ? polarityTitle[player.obsessionPolarity] : '极性未记'}</h4>
          {saveId && !editing && <button type="button" className="quiet" onClick={()=>{
            setDraft(player.obsession);setTone(player.obsessionPolarity ?? '');setError(null);setEditing(true);
          }}>改写执念</button>}
        </div>
        {editing ? <form className="heart-ink-form" onSubmit={async(event)=>{
          event.preventDefault();
          const trimmed = draft.trim();
          if (!trimmed) { setError(new Error('请先写下当下的执念。')); return; }
          if (!saveId || saving) return;
          setSaving(true);setError(null);
          try {
            await request('/api/saves/' + encodeURIComponent(saveId) + '/obsession', {
              method: 'PATCH', body: { obsession: trimmed, ...(tone ? { polarity: tone } : {}) },
            });
            setEditing(false);
            await refresh?.();
          } catch (caught) { setError(caught); } finally { setSaving(false); }
        }}>
          <input type="text" value={draft} onChange={e=>setDraft(e.target.value)} aria-label="当下执念" disabled={saving}/>
          <div className="heart-ink-actions">
            <select value={tone} onChange={e=>setTone(e.target.value as ObsessionPolarity | '')} aria-label="执念极性" disabled={saving}>
              <option value="">{draft.trim() === player.obsession && player.obsessionPolarity ? '维持当前极性' : '不设极性'}</option>
              <option value="positive">{polarityTitle.positive}</option>
              <option value="neutral">{polarityTitle.neutral}</option>
              <option value="negative">{polarityTitle.negative}</option>
            </select>
            <button type="submit" className="primary" disabled={saving}>{saving ? '记下中' : '记下'}</button>
            <button type="button" className="quiet" disabled={saving} onClick={()=>{setEditing(false);setError(null);}}>取消</button>
          </div>
          {!!error && <Failure message={failureText(error)}/>}
        </form> : <p className="motto">「{player.obsession}」</p>}
        {!!player.obsessionHistory?.length && <details className="heart-ink-history">
          <summary>流转轨迹（{player.obsessionHistory.length}）</summary>
          <ol>{[...player.obsessionHistory].reverse().map((item,i)=><li key={i}>
            「{item.from}」→「{item.to}」{item.polarity ? ' · ' + polarityTitle[item.polarity] : ''}
          </li>)}</ol>
        </details>}
        {realm?.wenxin && <p>问心劫 · {realm.wenxin}</p>}
      </section>
      {(!!Object.keys(player.persona??{}).length||!!player.talents?.length||!!player.pastLifeRefs?.length)&&
        <details className="player-background">
          <summary>入世人设 · {player.persona?.alias||name}</summary>
          <dl className="key-lines">
            {PLAYER_PERSONA_FIELDS.map(({key,label})=>player.persona?.[key]&&<div key={key} className="contents">
              <dt>{label}</dt><dd>{player.persona[key]}</dd></div>)}
            {!!player.talents?.length&&<><dt>天赋</dt><dd>{player.talents.join('、')}</dd></>}
            {!!player.pastLifeRefs?.length&&<><dt>前世因缘</dt><dd>{player.pastLifeRefs.join('、')}</dd></>}
          </dl>
        </details>}
      <dl className="key-lines">
        <dt>入世道途</dt><dd>{player.pathTendency ? resolvePathLabel(player.pathTendency) : '尚未记录'}</dd>
        <dt>当下道途</dt><dd>{({mo:'魔道',zheng:'正道',yuanrong:'无拘',undecided:'未定'} as const)[player.path ?? 'undecided']}</dd>
        <dt>反派立场</dt><dd>{player.villainStance?stanceTitle[player.villainStance]:'尚未记录'}</dd>
        <dt>寿元</dt><dd>{typeof realm?.lifespan==='string'?realm.lifespan:player.lifespanYears+' 年'}</dd>
        <dt>历法</dt><dd>{dateName(clock)} · {timeName(clock)} · 本季第 {clock.dayInSeason} 日</dd>
        <dt>此地</dt><dd>{loc === region ? region : region+' · '+loc}</dd>
        <dt>随身物品</dt><dd>{player.items.length ? player.items.map(i =>
          <p key={i.id}>{i.natal && '本命 · '}{titles[i.id] ?? i.id} × {i.count}</p>) : '暂无记录'}</dd>
        <dt>所学</dt><dd>{player.arts?.length ? player.arts.map(i=><p key={i.id}>{titles[i.id] ?? i.id} · 熟练度 {i.mastery}</p>) : '暂无记录'}</dd>
      </dl>
      {present.map(h=><section key={h.id}>
        <h4>此刻在场</h4>
        <div className="flex items-center gap-4"><Medallion name={h.title} id={h.id}/>
          <div><strong>{h.title} · {h.epithet}</strong><p>{h.publicHook}</p></div></div>
      </section>)}
      {calibrate && scene.npcIds.length>0 && <section><h4>在场人物校准</h4>
        <div className="flex flex-wrap gap-2">{scene.npcIds.map(id=><button key={id} className="secondary"
          onClick={()=>calibrate(id)}><NotebookPen size={15}/>{npcName(id)} · 人设校准条</button>)}</div>
      </section>}
      <section><h4>人间缘分</h4>
        {myRelations.length ? myRelations.map(r=><p key={r.a+' '+r.b}>
          {npcName(r.a==='player'?r.b:r.a)} · {bonds[r.stage]}
          {calibrate && <button type="button" className="quiet" onClick={()=>calibrate(r.a==='player'?r.b:r.a)}>校准</button>}
        </p>) : <p className="muted">还没有记下交情。</p>}
      </section>
    </div>
  </Panel>;
}

export function Chronicle({turns,close,follow,archive,navigate,openArc,initialStoryArcs,initialPage=0}: {
  turns:Turns;close:()=>void;follow:(text:string,id:string)=>void;archive:Archive;
  navigate:(page:'days'|'studio'|'crises')=>void;
  openArc?:((arcId?:string)=>void)|undefined;
  initialStoryArcs?:StoryArcCatalog|undefined;
  initialPage?:0|1|2|undefined;
}) {
  const [page,setPage]=useState<0|1|2>(initialPage);
  const arcsRead=useRead(
    initialStoryArcs || !archive.api?.storyArcs ? '' : archive.key,
    (signal)=>archive.api.storyArcs(signal),
  );
  const storySpines=summarizeAlmanacStorySpines(initialStoryArcs ?? arcsRead.data);
  const arcs=turns.state?.fortuneArcs ?? [];
  const volumes=years(turns.path);
  const crisis=archive.crises.data;
  const cases=crisis?[...crisis.active,...crisis.history]:[];
  return <Panel title="天机录" icon={<ScrollText/>} close={close} width={860}>
    <div className="branch-tabs">
      <button className="quiet" aria-pressed={page===0} onClick={()=>setPage(0)}><BookOpenText size={17}/>年度编年</button>
      <button className="quiet" aria-pressed={page===1} onClick={()=>setPage(1)}><BookMarked size={17}/>机缘线索</button>
      <button className="quiet" aria-pressed={page===2} onClick={()=>setPage(2)}>
        <GitBranch size={17}/>因果主线{storySpines.length>0 && <small> ({storySpines.length})</small>}
      </button>
      <button className="quiet" onClick={()=>navigate('days')}><NotebookPen size={17}/>每日总结</button>
      <button className="quiet" onClick={()=>navigate('crises')}><Waves size={17}/>危机态势</button>
    </div>
    {page===0 ? <div className="chronicle">
      <p className="muted">按当前分支已载入的对话、日录和危机整理。隐藏段落不列入正文。</p>
      {archive.journal.error && <ReadNotice source={archive.journal}/>}
      {archive.crises.error && <ReadNotice source={archive.crises}/>}
      {volumes.map(({entries,year,sealed},i)=>{
        const first=volumes.findIndex(v=>v.year===year)===i;
        const notes=first?archive.journal.data?.rows.filter(s=>s.gameYear===year) ?? []:[];
        const updates=first?cases.flatMap(c=>c.events.filter(e=>e.gameYear===year)
          .map(e=>({title:c.title,event:e}))).sort((a,b)=>a.event.createdAt.localeCompare(b.event.createdAt)):[];
        return <details key={year+'-'+i} open={i===0} className="year-chapter">
          <summary>第 {year} 年 · {entries.length} 段 {sealed && ' · 已封存'}</summary>
          {notes.map(d=><blockquote key={d.id}><b>{d.title}</b><MarkedText text={d.summaryText}/></blockquote>)}
          {updates.map(({title,event},j)=><blockquote className="crisis-entry" key={j}>
            <b>{stages[event.stage]} · {title}</b><p>{event.text}</p>{event.response && <p>应对　{event.response}</p>}
          </blockquote>)}
          {entries.map(n=><p key={n.id}>{n.role==='user' && <b>我　</b>}{n.content}</p>)}
          {!entries.length && !updates.length && !notes.length && <p className="muted">这一年还没有留下文字。</p>}
        </details>;
      })}
      {turns.error && <Failure message={turns.error}/>}
      {turns.path[0]?.parentId && <button className="secondary" disabled={turns.busy} onClick={()=>void turns.loadEarlier()}>载入更早的对话</button>}
    </div> : page===1 ? <div className="chronicle">
      {!arcs.length && <p className="muted">还没有察觉机缘线索。</p>}
      {arcs.map(a=><div className="clue" key={a.id}>
        {a.clues.map((c,i)=><p key={i}>{c}</p>)}
        {a.status && <p>{({latent:'未显',noticed:'已察觉',active:'正追寻',dormant:'暂歇',resolved:'了结'})[a.status]}</p>}
        {!!a.clues[0] && a.status!=='resolved' && <button className="secondary" onClick={()=>follow(a.clues[0]!,a.id)}>带入对话</button>}
      </div>)}
    </div> : <div className="chronicle chronicle-arcs">
      {arcsRead.error && <ReadNotice source={arcsRead}/>}
      {!initialStoryArcs && arcsRead.loading && !storySpines.length ? <Busy>推演主线</Busy> :
        !storySpines.length ? <div className="chronicle-arcs-empty">
          <p className="muted">当前分支尚未踏入任何因果主线。在五域探查传闻、追索机缘或应对危机后，此处将记下对应幕次。</p>
          {openArc && <button type="button" className="secondary" onClick={()=>openArc()}>浏览五域图鉴 · 因果主线<ChevronRight size={15}/></button>}
        </div> :
          <ul className="chronicle-arc-list">
            {storySpines.map((item)=><li key={item.arcId} className="chronicle-arc-card">
              <div className="chronicle-arc-top">
                <strong>{item.title}</strong>
                <span>第 {item.currentStage}/{item.totalActs} 幕 · {item.phaseLabel}</span>
              </div>
              <p>{item.currentActTitle}：{item.currentActSummary}</p>
              <small className="chronicle-arc-stakes">代价警示：{item.stakes}</small>
              <div className="chronicle-arc-foot">
                <small>因果节点 {item.matchedCount} 处{item.crisisCount ? ` · 含 ${item.crisisCount} 场危机` : ''}</small>
                {openArc && <button type="button" className="quiet" onClick={()=>openArc(item.arcId)}>查看全貌<ChevronRight size={14}/></button>}
              </div>
            </li>)}
          </ul>}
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

export function Inspector({id,archive,close,lens}:{id:string;archive:Archive;close:()=>void;lens?:()=>void}) {
  const [attempt,retry]=useState(0);
  const titles=new Map([...archive.journal.data?.rows??[],...archive.crises.data?.active??[],
    ...archive.crises.data?.history??[]].map(s=>[s.id,s.title]));
  const [result,setResult] = useState<PublicReceipt>();
  const [error,setError] = useState('');
  useEffect(()=>{
    const controller = new AbortController();
    setResult(undefined);setError('');
    void request<unknown>('/api/nodes/'+encodeURIComponent(id)+'/receipt',{signal:controller.signal})
      .then(data=>{
        if(controller.signal.aborted)return;
        const snapshot=PublicReceiptSchema.safeParse(data);
        if(!snapshot.success || snapshot.data.nodeId!==id)throw new Error('回合资料与当前记录不符。');
        setResult(snapshot.data);
      }).catch(e=>{if (!controller.signal.aborted) setError(failureText(e));});
    return ()=>controller.abort();
  },[id,attempt]);
  return <Panel title="回合详情" icon={<Eye/>} close={close} suffix={lens&&<button className="quiet" type="button" onClick={lens}>提示词透镜</button>}>
    {error ? <Failure message={error+' 开场白和已超出留存范围的回合可能没有回执。'} retry={()=>retry(n=>n+1)}/> : !result ? <Busy>查阅中</Busy> : <>
      <dl className="key-lines">
        <dt>因果记录</dt><dd>{verdictLabel(result.verdict ?? null) || '日常'}</dd>
        <dt>已取用的词条</dt><dd>{result.entriesUsed} 条</dd>
        <dt>历史对话</dt><dd>{result.history.rawTurns} 个回合</dd>
        <dt>场幕摘要</dt><dd>{result.history.summariesUsed.length} 条</dd>
        <dt>检索预算</dt><dd>已用 {result.budget.used.toLocaleString()} / 容量 {result.budget.capacity.toLocaleString()} {result.budget.unit==='tokens'?'估算词元':'字'}
          {result.budget.legacy ? <p>旧回执仅能估算当时用量。</p> : <p>截短 {result.budget.truncated} 项 · 未带入 {result.budget.excluded} 项</p>}
          {result.budget.reasons.map(reason=><p key={reason}>{reason}</p>)}</dd>
        {result.contextUsage && Object.entries(result.contextUsage).map(([slot, usage]) => <div key={slot} className="contents">
          <dt>{slot === 'dailySummaries' ? '每日总结' : '危机态势'}</dt>
          <dd>{usage.ids.length} 条 · {usage.usedChars} / {usage.budgetChars} 字
            {usage.ids.map(ref=><p className="usage-ref" key={ref}>{titles.get(ref) ?? '已取用记录'}<small>{ref}</small></p>)}</dd>
        </div>)}
        {result.front && <><dt>并行任务</dt><dd>{result.front.lanes.filter(l=>l.outcome==='ok').length} / {result.front.lanes.length} 路完成
          {result.front.waitMs && <p>{result.front.waitMs.safety
            ? '前置等待上限 '+result.front.waitMs.safety/1000+' 秒，场景与探针 '+result.front.waitMs.cast/1000+' 秒'
            : '已关闭前置等待上限'}</p>}
          {result.front.lanes.filter(l=>l.outcome!=='ok').map((l,i)=><p key={i}>{ROLE_SPECS[l.role].nameZh} · {l.outcome==='timeout'?'等待超时':l.outcome==='error'?'调用失败':'提前收束'}，已降级</p>)}</dd></>}
        {result.acceptedWrites>0 && <><dt>状态变更</dt><dd>{result.acceptedWrites} 项已采纳</dd></>}
      </dl>
      <p className="muted mt-4">这里是该回合实际送出的编号和用量。标题取自当前分支，后续改名不改变历史用量。</p>
    </>}
  </Panel>;
}
