import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { BookOpenText, Calendar, ChevronRight, Eye, Image as ImageIcon, Mail, Map as MapIcon, MoonStar,
  MountainSnow, RefreshCw, ScrollText, Sprout, Sun, UserRound } from 'lucide-react';
import { realmLabel } from '@wuyu/shared';
import type { OpeningOptionsResponse, SaveOpeningResponse, StateResponse } from '@wuyu/shared';
import { portrait, sceneArt } from '../art/index.ts';
import { Brand, Busy, Failure, IconButton, Tools, dateName, placeName, recall, regionName,
  remember, timeName, type Sound, type Tool } from '../ui/index.ts';
import { useTurns } from '../turns/index.ts';
import { useWorldEvents } from '../events/index.ts';
import { Story } from './Story.tsx';
import { Character, Chronicle, Inbox, Inspector } from './Scrolls.tsx';
import { Season } from './Season.tsx';
import { openingHint } from './reading.ts';
import './stage.css';
import './story.css';
import './scrolls.css';
import './narrow.css';

interface Props {
  saveId:string;
  options:OpeningOptionsResponse;
  opening:SaveOpeningResponse | undefined;
  show:(tool:Tool)=>void;
  home:()=>void;
  publish:(state:StateResponse|null)=>void;
  sound: Sound;
  modelReady: boolean | null;
}

type Overlay = 'profile'|'inbox'|'chronicle'|'season'|'inspect';
const lights = (v:unknown):v is boolean => typeof v==='boolean';

function readDraft(id:string) {
  try { return sessionStorage.getItem('wuyu.input.' + id) ?? ''; } catch { return ''; }
}

export function Stage({saveId,options,opening,show,home,publish,sound,modelReady}:Props) {
  const turns = useTurns(saveId);
  const { state, detail } = turns;
  const events = useWorldEvents(saveId,state,turns.refresh);
  const [overlay,setOverlay] = useState<Overlay | null>(null);
  const [night,setNight] = useState(()=>recall('night',false,lights));
  const [aside,setAside] = useState(false);
  const [view,setView] = useState(false);
  const [reply,setText] = useState(()=>readDraft(saveId));
  const [clue,setClue] = useState<string | null>(()=>{
    try { return sessionStorage.getItem('wuyu.clue.' + saveId); } catch { return null; }
  });
  const activeClue = state?.fortuneArcs?.some(a=>a.id===clue && a.status!=='resolved') ? clue : null;
  const [missing,setMissing] = useState('');
  const hint = useMemo(()=>openingHint(saveId,opening),[saveId,opening]);
  const top = useRef<string | null>(null);
  const oldSeason = useRef(events.phase);
  useEffect(()=>{ publish(state); },[state,publish]);
  useEffect(()=>{
    if (!state) return;
    if (clue && !activeClue) setClue(null);
    try {
      if (activeClue) sessionStorage.setItem('wuyu.clue.' + saveId,activeClue);
      else sessionStorage.removeItem('wuyu.clue.' + saveId);
    } catch { /* Private windows keep the link only in memory. */ }
  },[saveId,state,activeClue,clue]);
  useEffect(()=>{
    try {
      if (reply) sessionStorage.setItem('wuyu.input.' + saveId, reply);
      else sessionStorage.removeItem('wuyu.input.' + saveId);
    } catch { /* Drafts still live in this tab. */ }
  },[reply,saveId]);
  useEffect(()=>{
    const letter = events.letters[0];
    if (top.current!==null && letter && !letter.read && top.current!==letter.id) sound.accent();
    top.current=letter?.id ?? '';
  },[events.letters,sound]);
  useEffect(()=>{
    if (events.phase === 'completed' && oldSeason.current!=='completed') sound.accent();
    oldSeason.current=events.phase;
  },[events.phase,sound]);
  useEffect(()=>{
    if (!view) return;
    function back(e:KeyboardEvent){ if (e.key==='Escape') setView(false); }
    window.addEventListener('keydown',back);
    return ()=>window.removeEventListener('keydown',back);
  },[view]);
  if (!state || !detail || !turns.tree) return <main className="first-load">
    {turns.error ? <div>
      <Failure message={turns.error} retry={()=>void turns.refresh()}/>
      <div className="flex justify-center gap-3"><button className="secondary" onClick={home}>返回初见</button>
        <button className="primary" onClick={()=>show('saves')}>选择存档</button></div></div> : <Busy>重展旧卷</Busy>}
  </main>;

  const { scene, player, clock } = state;
  // A solo start can list the entire city's residents. Do not choose a lead from that list.
  const woman = options.heroines.find(h =>
    scene.npcIds.includes(h.id) && (hint.nodeId ? h.id === hint.heroine : detail.name.endsWith('·初见'+h.title)));
  const painted = woman && portrait(woman.id);
  const hasArt = painted && painted.src!==missing;
  const showGirl = !!hasArt && !aside;
  const art = showGirl ? painted.src : sceneArt(scene.locationId,scene.region);
  const region = regionName(scene.region);
  const place = placeName(options,scene);
  const name = detail.name.split('·初见')[0] || detail.name;
  const setting = () => {setOverlay(null);show('settings');};
  const close = () => {
    if (overlay==='season' && !events.busy && events.phase!=='uncertain') events.clearResult();
    setOverlay(null);
  };
  const next = events.busy ? '推演中' : ({completed:'新季已至',locked: events.lock?.reason==='clock_rollback' ? '时钟有变' : '今日已渡季',failed:'推演未成',uncertain:'核对存档'} as Record<string,string>)[events.phase] ?? '渡过本季';
  return <main className={'stage' + (night ? ' night' : '') + (view ? ' art-view' : '') + (showGirl ? ' person-view' : '')}>
    <div className="stage-bg" aria-hidden="true" style={{'--face':(showGirl ? painted.x : 56)+'%'} as CSSProperties}>
      <img key={art} alt="" src={art} onError={()=>setMissing(art)} className={showGirl && painted.custom ? 'custom' : ''}/>
    </div>
    {view ? <button className="secondary leave-art" onClick={()=>setView(false)} autoFocus><BookOpenText size={19}/>返回正文</button> :
    <>
      <header className="game-header">
        <Brand home={home}/>
        <Tools compact playing={sound.playing} show={show}/>
      </header>
      <div className="stage-layout">
        <section className="reading-desk" aria-label="叙事主舞台">
          <div className="page-heading">
            <button className="page-place" onClick={()=>show('atlas')}>
              <MountainSnow/><span>{region!==place && region + ' · '}{place}</span><ChevronRight size={16}/>
            </button>
            <div className="page-date"><span>{dateName(clock)}</span><span>{timeName(clock)}</span></div>
            <IconButton label="刷新存档状态" disabled={turns.busy || events.busy} onClick={()=>void turns.refresh()}><RefreshCw/></IconButton>
            <IconButton label={night?'切换为日间阅读':'切换为夜间阅读'} onClick={()=>{remember('night',!night);setNight(!night);}}>
              {night ? <Sun/>:<MoonStar/>}
            </IconButton>
          </div>
          <Story turns={turns} opening={opening} locked={events.busy || events.phase==='uncertain'} modelReady={modelReady}
            settings={setting} inspecting={()=>setOverlay('inspect')} reply={reply} clue={activeClue} clearClue={()=>setClue(null)}
            setReply={value=>{setText(value); if (!value) setClue(null);}}/>
        </section>
        <aside className="side-scroll" aria-label="行囊与见闻">
          <div className="scenery-tools">
            {!!hasArt && <IconButton label={aside?'查看人物立绘':'切换至风景'} onClick={()=>setAside(!aside)}>
              {aside?<UserRound/>:<ImageIcon/>}
            </IconButton>}
            <IconButton label="收起界面赏画" onClick={()=>setView(true)}><Eye/></IconButton>
          </div>
          <div className="book-rack">
            <button aria-label="道果心境" className="self" onClick={()=>setOverlay('profile')}>
              <Sprout/><span>道果心境</span>
              <small>{realmLabel(player.realm,player.realmPhase)} · {player.mood}</small>
            </button>
            <button onClick={()=>show('atlas')}><MapIcon/><span>五域舆图</span></button>
            <button onClick={()=>setOverlay('inbox')}><Mail/><span>传音玉简</span>
              {events.unread>0 && <em aria-label={events.unread+'封未读'}>{events.unread}</em>}
            </button>
            <button onClick={()=>setOverlay('chronicle')}><ScrollText/><span>天机录</span></button>
          </div>
          <div className="season-control">
            <div><strong>{name}</strong> · {detail.mode==='formal' ? '正式档':'沙盒档'}</div>
            <button onClick={()=>setOverlay('season')}><Calendar/><span>{next}</span><ChevronRight size={17}/></button>
          </div>
        </aside>
      </div>
      {overlay==='profile' && <Character options={options} close={close} state={state} name={name}/>}
      {overlay==='inbox' && <Inbox options={options} close={close} events={events}/>}
      {overlay==='chronicle' && <Chronicle turns={turns} close={close} follow={(text,id)=>{
        setText(old=>[old,text].filter(Boolean).join('\n')); setClue(id);close();
      }}/>}
      {overlay==='inspect' && turns.turnId && <Inspector id={turns.turnId} verdict={turns.verdict} close={close}/>}
      {overlay==='season' && <Season events={events} state={state} sandbox={detail.mode==='sandbox'}
        close={close} locked={turns.busy || turns.canRetry} ledger={()=>{events.clearResult();setOverlay('chronicle');}}
        modelReady={modelReady} settings={setting}/>}
    </>}
  </main>;
}
