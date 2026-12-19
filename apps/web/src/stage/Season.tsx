import { useEffect, useState } from 'react';
import { CalendarDays, Check, ChevronRight, Hourglass, LoaderCircle, Mail, NotebookPen, Wind } from 'lucide-react';
import { isBlankDay } from '@wuyu/shared';
import type { StateResponse, WorldClock, YearStatus } from '@wuyu/shared';
import { Action, Failure, Panel, dateName, hours, seasonName, seasonNames, terms, timeName } from '../ui/index.ts';
import type { WorldEvents } from '../events/index.ts';
import { stages, ReadNotice, type Archive } from '../almanac/index.ts';
import { calendarStatus, dialDistance, segmentOfYear } from './calendar.ts';
import './season.css';

type Jump = (page:'chronicle'|'days'|'crises'|'inbox')=>void;
export function Sundial({clock,small=false}: {clock:WorldClock;small?:boolean}) {
  return <svg viewBox="0 0 200 200" className={'sundial'+(small?' small':'')} fill="none" aria-hidden="true">
    <g stroke="currentColor">
      <circle cx="100" cy="100" r="97" strokeWidth={small?2:.85}/>
      <circle cx="100" cy="100" r="91" opacity=".68"/>
      {terms.map((term,i)=><path key={term} d={i%6?'M100 9v8':'M100 4v19'} transform={'rotate('+i*15+' 100 100)'} strokeWidth={i%6?1.5:3}/>)}
      <circle cx="100" cy="100" r="76" opacity=".5"/>
      <circle cx="100" cy="100" r="56" strokeWidth={small?2.6:1}/>
    </g>
    <g transform={'rotate('+segmentOfYear(clock)*360+' 100 100)'}>
      <path d="M100 7l7 11-7 17-7-17Z" fill="currentColor"/>
      <circle cx="100" cy="19" r="2" fill="var(--deep)"/>
    </g>
    {!small && [...hours].map((hour,i)=>{
      const r=i*Math.PI/6;
      return <text key={i} x={100+66*Math.sin(r)} y={104-66*Math.cos(r)} fontSize="12" fill="currentColor"
        textAnchor="middle" opacity={i===clock.shichen?1:.72}>{hour}</text>;
    })}
    {!small && <circle cx={100+66*Math.sin(clock.shichen*Math.PI/6)} cy={100-66*Math.cos(clock.shichen*Math.PI/6)}
      r="10" stroke="currentColor"/>}
    <text x="100" y={small?129:119} fontSize={small?85:55} textAnchor="middle" fill="currentColor"
      fontFamily="var(--brush)">{seasonNames[clock.season]}</text>
  </svg>;
}

function Passage({from,to,events,archive,navigate}:{from:WorldClock;to:WorldClock;events:WorldEvents;archive:Archive;navigate:Jump}) {
  const days=archive.journal.data?.rows.filter(row=>row.gameYear===from.year && !row.stale && !isBlankDay(row))
    .sort((a,b)=>b.realDayKey.localeCompare(a.realDayKey));
  const cases=archive.crises.data;
  const changed=cases && [...cases.active,...cases.history].filter(c=>c.events.some(e=>e.gameYear===to.year));
  return <div className="annual-news">
    <h4>旧年日录</h4>
    {days ? days.length ? <p>{days[0]!.summaryText}</p> : <p>这条分支尚无旧年日录。</p> : <ReadNotice source={archive.journal}/>}
    <button onClick={()=>navigate('days')}><NotebookPen size={17}/>翻阅日录<ChevronRight size={16}/></button>
    <h4>五域风波</h4>
    {changed ? changed.length ? changed.map(c=><p key={c.id}><b>{stages[c.stage]}</b>　{c.title}</p>)
      :<p>新岁尚无危机演进。</p> : <ReadNotice source={archive.crises}/>}
    <button onClick={()=>navigate('crises')}><Wind size={17}/>查阅态势<ChevronRight size={16}/></button>
    <button onClick={()=>navigate('inbox')}><Mail size={17}/>本机传音 · {events.unread} 封未读<ChevronRight size={16}/></button>
  </div>;
}

function Dial({clock,events,disabled}:{clock:WorldClock;events:WorldEvents;disabled:boolean}) {
  const [amount,setAmount]=useState('1');
  const [unit,setUnit]=useState<'seasons'|'years'>('years');
  const [confirm,setConfirm]=useState(false);
  const distance=dialDistance(amount,unit,clock.seasonIndex);
  useEffect(()=>setConfirm(false),[clock.updatedAt]);
  return <details className="sandbox" onToggle={()=>setConfirm(false)}>
    <summary>沙盒拨时</summary>
    <p>填正数向前，负数回拨。向前会封存当前对话，回拨沿本分支恢复记录。拨时不调用年度推演，也不抽危机。</p>
    <div className="dial-input">
      <input className="field" aria-label="拨动数值" type="number" step="1" value={amount}
        onChange={e=>{setAmount(e.target.value);setConfirm(false);}}/>
      <select className="field" aria-label="拨时单位" value={unit} onChange={e=>{
        setUnit(e.target.value==='years'?'years':'seasons');setConfirm(false);
      }}><option value="years">年</option><option value="seasons">季</option></select>
      <button type="button" className="secondary" disabled={!distance || disabled} onClick={()=>{
        if(!distance)return;
        if(!confirm){setConfirm(true);return;}
        setConfirm(false);
        void (unit==='years'?events.dialYears(Number(amount)):events.dial(distance.seasons));
      }}>{confirm?'确认拨时':'拨时'}</button>
    </div>
    <p role="status">{distance?'将前往'+seasonName(distance.target)+'。':'请填非零整数，不能早于开局。'}</p>
  </details>;
}

export function Season({events,state,sandbox,close,locked,navigate,modelReady,settings,archive,status,checkStatus}:{
  events:WorldEvents;state:StateResponse;sandbox:boolean;locked:boolean;
  close:()=>void;navigate:Jump;modelReady:boolean|null;settings:()=>void;archive:Archive;
  status:YearStatus|undefined;checkStatus:{loading:boolean;error?:string;reload:()=>void};
}) {
  const {clock}=state;
  const {lock,phase,progress,transition,error,busy}=events;
  const labels={submitting:'正在核对存档、整理最后一回',checking:'正在核对存档',running:'五域推演中',idle:'',locked:'',completed:'',failed:'',uncertain:''};
  const total=progress?.total ?? 0;
  const checked=phase==='completed' && transition;
  const inDoubt=phase==='uncertain';
  const calendrical=calendarStatus(sandbox?'sandbox':'formal',status);
  const held=lock || calendrical.available===false;
  const from=checked ? checked.from : clock;
  const isDial=checked && checked.kind==='dial';
  const warnings=progress?.warnings ?? (checked && status?.year===checked.to.year ? status.lastAdvanceWarnings : undefined);
  const destination=checked?seasonName(checked.to.seasonIndex):'第 '+(clock.year+1)+' 年';
  useEffect(()=>{if(lock)checkStatus.reload();},[lock,checkStatus.reload]);
  useEffect(()=>{
    if(lock && status && !status.locked && !checkStatus.loading && !checkStatus.error &&
        Date.parse(lock.nextUnlockAt)<=Date.now())events.clearResult();
  },[lock,status,checkStatus.loading,checkStatus.error,events.clearResult]);
  return <Panel title={checked?'岁序更迭':'渡过本年'} kind="edge-panel year-panel" icon={<CalendarDays/>} close={close} width={890}>
    <div className="year-opening">
      <aside className={'year-paint'+(busy?' revolving':'')}>
        <Sundial clock={checked?checked.to:clock}/>
        <h3>{dateName(checked?checked.to:clock)}</h3>
        <p>{timeName(checked?checked.to:clock)} · 第 {checked?checked.to.dayInSeason:clock.dayInSeason} 日</p>
        <div className="terms-grid" aria-label="二十四节气">
          {terms.map((t,i)=><span key={i} aria-current={(checked?checked.to:clock).solarTerm===i?'date':undefined}>{t}</span>)}
        </div>
      </aside>
      <section className="year-page" key={phase==='completed'?'receipt':'clock'}>
        <small>{sandbox?'沙盒档':'正式档'}{status && ' · '+status.realDayKey}</small>
        <h3>{isDial?seasonName(from.seasonIndex):'第 '+from.year+' 年'} <ChevronRight/> {destination}</h3>
        {checked ? <>
          <h4 role="status"><Check/>{isDial?'已拨动沙盒历法':'新岁已至'}</h4>
          {error && <Failure message={error}/>}
          {!isDial && !!warnings?.length && <div role="status" className="warning">
            <b>已跨年，部分推演未完成</b>
            {warnings.map(message=><p key={message}>{message}</p>)}
          </div>}
          {!isDial && <Passage from={checked.from} to={checked.to} events={events} archive={archive} navigate={navigate}/>}
          <div className="season-actions">
            <button className="secondary" onClick={()=>navigate('chronicle')}>查阅天机录</button>
            <button className="primary" onClick={close}>回到此刻</button>
          </div>
        </> : busy ? <div role="status">
          <h4><LoaderCircle className="animate-spin"/>{labels[phase]}</h4>
          {progress && total>0 && <div className="season-progress">
            <progress aria-label="推演进度" value={progress.completed} max={total}/>{progress.completed} / {total}
          </div>}
          <p>可以收起这页。推演结束后会自动核对存档。</p>
        </div> : inDoubt ? <>
          <h4><Hourglass/>尚未核实</h4>
          {error && <Failure message={error}/>}
          <div className="season-actions">
            <button className="secondary" onClick={()=>{
              if (confirm('停止本页跟踪不会取消已提交的推演。确定停止等待？')) {events.clearResult();close();}
            }}>停止等待</button>
            <button className="primary" onClick={()=>void events.check()}>核对存档</button>
          </div>
        </> : <>
          {checkStatus.error && <Failure message={checkStatus.error} retry={checkStatus.reload}/>}
          {error && <Failure message={error}/>}
          {held ? <>
            <h4>{(lock?.reason ?? status?.reason)==='clock_rollback'?'本机时钟有变动':'今天已渡过一年'}</h4>
            <p>下次跨年{calendrical.when?'在 '+calendrical.when+'（'+status?.tz+'）开放':'时间请重新核对'}。日常对话、修炼和修改正文照常。</p>
            <div className="season-actions">
              <button className="secondary" onClick={checkStatus.reload} disabled={checkStatus.loading}>核对时间</button>
              <button className="primary" onClick={close}>留在本年</button>
            </div>
          </> : <>
            <p>渡过本年会封存本年对话，推演各地的新动向和危机。调用模型可能产生费用。</p>
            <p>{sandbox?'沙盒可连续跨年，也可以只拨时。':'现实一天可渡过一年。按存档时区每天 04:00 刷新，平日修行不受影响。'}</p>
            {locked && <p className="warning">请先等当前操作结束，再渡过本年。</p>}
            {modelReady===false && <p className="warning">主笔还未配置。年度推演需要相关角色的模型。
              <button className="quiet" onClick={settings}>模型设置</button></p>}
            <Action disabled={locked || checkStatus.loading} onClick={()=>void events.advance()}>{phase==='failed'?'重试推演':'确认跨年'}</Action>
          </>}
          {sandbox && <Dial clock={clock} events={events} disabled={locked}/>}
        </>}
      </section>
    </div>
  </Panel>;
}
