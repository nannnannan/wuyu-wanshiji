import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { LibraryBig, Ellipsis, ScanText } from 'lucide-react';
import { BookOpenText, BookMarked, CalendarDays, ChevronRight, Eye, GitBranch, Image as ImageIcon, Mail, Map as MapIcon,
  House, MoonStar, SlidersHorizontal, MountainSnow, NotebookPen, RefreshCw, ScrollText, Sprout, Sun, Type, UserRound, Wind } from 'lucide-react';
import { realmLabel } from '@wuyu/shared';
import type { OpeningOptionsResponse, SaveOpeningResponse, StateResponse, StoryArcCatalog } from '@wuyu/shared';
import { portrait, sceneArt } from '../art/index.ts';
import { Brand, Busy, Failure, IconButton, Panel, Tools, dateName, placeName, regionName, remember, timeName,
  type Sound, type Tool } from '../ui/index.ts';
import { useTurns } from '../turns/index.ts';
import { useWorldEvents } from '../events/index.ts';
import { stages, summarizeAlmanacStorySpines, tension, useArchive, useRead } from '../almanac/index.ts';
import { Presets } from '../presets/index.ts';
import { Story } from './Story.tsx';
import { Character, Chronicle, Inbox, Inspector } from './Scrolls.tsx';
import { Season, Sundial } from './Season.tsx';
import { Almanac } from './Almanac.tsx';
import { ReadingOptions, useReadingOptions } from './ReadingOptions.tsx';
import { openingHint } from './reading.ts';
import { calendarStatus, isDusk } from './calendar.ts';
import './stage.css';
import './story.css';
import './scrolls.css';
import './narrow.css';
import './shelves.css';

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

const Atlas = lazy(async () => ({ default: (await import('../atlas/index.ts')).Atlas }));
const Codex = lazy(async () => ({ default: (await import('../codex/index.ts')).Codex }));
const PromptLens = lazy(async () => ({ default: (await import('../lens/index.ts')).PromptLens }));
type Overlay = 'profile'|'inbox'|'chronicle'|'season'|'inspect'|'days'|'studio'|'crises'|'type'|'atlas'|'presets'|'codex'|'lens'|'more'|'lore';
const compactShelves = new Set(['chronicle','studio','crises','lens','presets']);
const shelves = [
  ['profile','道果心境','道果',Sprout], ['atlas','五域舆图','舆图',MapIcon], ['inbox','传音玉简','玉简',Mail],
  ['codex','五域图鉴','图鉴',LibraryBig], ['chronicle','天机录','天机',ScrollText], ['days','日录与记忆','日录',NotebookPen],
  ['studio','记忆工坊','记忆',BookMarked], ['presets','行文预设','行文',SlidersHorizontal], ['lens','提示词透镜','透镜',ScanText],
  ['crises','危机态势','危机',Wind], ['more','更多卷册','更多',Ellipsis], ['season','渡过本年','岁序',CalendarDays],
] as const;

function sessionLine(type:string,id:string) {
  try { return sessionStorage.getItem('wuyu.'+type+'.'+id) ?? ''; } catch { return ''; }
}

export function Stage({saveId,options,opening,show,home,publish,sound,modelReady}:Props) {
  const turns = useTurns(saveId);
  const { state, detail } = turns;
  const events = useWorldEvents(saveId,state,turns.refresh);
  const [overlay,setOverlay] = useState<Overlay | null>(null);
  const reading = useReadingOptions();
  const {prefs,update}=reading;
  const night = prefs.theme==='night' || (prefs.theme==='auto' && !!state && isDusk(state.clock));
  const [aside,setAside] = useState(false);
  const [view,setView] = useState(false);
  const [reply,setText] = useState(()=>sessionLine('input',saveId));
  const [clue,setClue] = useState<string | null>(()=>sessionLine('clue',saveId)||null);
  const activeClue = state?.fortuneArcs?.some(a=>a.id===clue && a.status!=='resolved') ? clue : null;
  const [missing,setMissing] = useState<string[]>([]);
  const hint = useMemo(()=>openingHint(saveId,opening),[saveId,opening]);
  const top = useRef<string | null>(null);
  const oldSeason = useRef(events.phase);
  const viewingArchive=overlay==='days'||overlay==='studio'||overlay==='crises'||overlay==='lore';
  const checkingYear=overlay==='season'||overlay==='days'||overlay==='studio';
  const pending=events.busy || events.phase==='uncertain';
  const archive=useArchive(saveId,detail,{
    journal:overlay==='lore'||overlay==='presets'||overlay==='days'||overlay==='studio'||overlay==='season'||overlay==='inspect'||overlay==='chronicle',
    catalog:overlay==='crises',
  },turns.busy||pending,turns.refresh);
  const preset=useRead(saveId,archive.api.presets);
  const profileCast=useRead(overlay==='profile'?archive.key:'',archive.api.cast);
  const [patchFocus,setPatchFocus]=useState('');
  const [codexTab,setCodexTab]=useState<'seen'|'all'|'arcs'>('seen');
  const [arcFocus,setArcFocus]=useState('');
  useEffect(()=>{
    const refresh=(event:Event)=>{
      if((event as CustomEvent<{saveId:string}>).detail.saveId===saveId)preset.reload();
    };
    window.addEventListener('wuyu:summary_updated',refresh);
    return ()=>window.removeEventListener('wuyu:summary_updated',refresh);
  },[saveId,preset.reload]);
  const currentYear=useRead(detail?.clock ? archive.key : '',archive.api.status);
  const status=currentYear.data ?? detail?.yearStatus;
  const [inspect,setInspect]=useState('');
  const [incident,setIncident]=useState('');
  const artToggle=useRef<HTMLButtonElement>(null);
  const artReturn=useRef<HTMLButtonElement>(null);
  const [draftLost,setDraftLost]=useState(false);
  const active=archive.crises.data?.active;
  const threat=tension(active ?? [],state?.scene.region ?? 'global');
  const dusk=!!state && isDusk(state.clock);

  useEffect(()=>{
    sound.ambience({dusk,danger:threat==='escalating' || threat==='erupted'});
    return ()=>sound.ambience({dusk:false,danger:false});
  },[threat,dusk,sound.ambience]);

  useEffect(()=>{ publish(state); },[state,publish]);
  useLayoutEffect(()=>{
    if(night)document.documentElement.dataset.reading='night';
    return ()=>{delete document.documentElement.dataset.reading;};
  },[night]);
  useEffect(()=>{
    if(!state)return;
    const refresh=()=>{if(!document.hidden)currentYear.reload();};
    const until=status?.nextUnlockAt ? Date.parse(status.nextUnlockAt)-Date.now() : 0;
    if(checkingYear)refresh();
    const timer=checkingYear?window.setInterval(refresh,60_000):undefined;
    const boundary=until>0 ? window.setTimeout(refresh,Math.min(until+350,86_400_000)) : undefined;
    document.addEventListener('visibilitychange',refresh);
    return ()=>{clearInterval(timer);clearTimeout(boundary);document.removeEventListener('visibilitychange',refresh);};
  },[checkingYear,currentYear.reload,status?.nextUnlockAt,!!state]);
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
      setDraftLost(false);
    } catch {setDraftLost(!!reply);}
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
    if(!view) return;
    artReturn.current?.focus();
    function back(e:KeyboardEvent){ if (e.key==='Escape') setView(false); }
    window.addEventListener('keydown',back);
    return ()=>{window.removeEventListener('keydown',back);artToggle.current?.focus({preventScroll:true});};
  },[view]);

  const setting = useCallback(() => {setOverlay(null);show('settings');},[show]);
  const inspectTurn=useCallback((id:string)=>{setInspect(id);setOverlay('inspect');},[]);
  if (!state || !detail || !turns.tree) return <main className="first-load">
    {turns.error ? <div>
      <Failure message={turns.error} retry={()=>void turns.refresh()}/>
      <div className="flex justify-center gap-3"><button className="secondary" onClick={home}>返回卷首</button>
        <button className="primary" onClick={()=>show('saves')}>选择存档</button></div></div> : <Busy>重展旧卷</Busy>}
  </main>;

  const { scene, player, clock } = state;
  const woman = options.heroines.find(h =>
    scene.npcIds.includes(h.id) && (hint.nodeId ? h.id === hint.heroine : detail.name.endsWith('·初见'+h.title)));
  const painted = woman && portrait(woman.id);
  const hasArt = painted && !missing.includes(painted.src);
  const showGirl = !!hasArt && !aside;
  const scenic=sceneArt(scene.locationId,scene.region);
  const art = showGirl ? painted.src : missing.includes(scenic)?'/art/atlas.webp':scenic;
  const region = regionName(scene.region);
  const place = placeName(options,scene);
  const name = detail.name.split('·初见')[0] || detail.name;
  const close = () => {
    if (overlay==='season' && !events.busy && events.phase!=='uncertain') events.clearResult();
    if((viewingArchive || overlay==='presets') && !archive.action)archive.notify(undefined);
    if(overlay==='presets')preset.reload();
    setOverlay(null);
  };
  function navigate(destination:Overlay,caseId='',navOptions?:{codexTab?:'seen'|'all'|'arcs'}) {
    if(overlay==='season' && !events.busy && events.phase!=='uncertain')events.clearResult();
    if(destination==='presets')setPatchFocus(caseId);
    if(destination==='lens')setInspect(caseId);
    if(destination==='codex'){
      setCodexTab(navOptions?.codexTab ?? 'seen');
      setArcFocus(navOptions?.codexTab==='arcs' ? caseId : '');
    }
    if(overlay==='presets')preset.reload();
    if(destination==='crises'){setIncident(caseId);archive.crises.reload();}
    setOverlay(destination);
  }
  const next = events.busy ? '推演中' : events.phase==='completed'
    ? events.transition?.kind==='dial'?'拨时已成':'新岁已至'
    : events.phase==='failed'?'推演未成':events.phase==='uncertain'?'核对存档':'渡过本年';
  const calendar=calendarStatus(detail.mode,status);
  const style={'--text-size':prefs.size+'px','--leading':prefs.leading,'--book-font':'var(--'+prefs.font+')',
    '--face':(showGirl ? painted.x : 56)+'%','--eyes':(showGirl ? painted.y : 46)+'%'} as CSSProperties;
  const focusMode=prefs.quiet && !view;
  return <main className={'stage'+(night?' night':'')+(view?' art-view':'')+(showGirl?' person-view':'')+(focusMode?' quiet-page':'')}
    style={style} data-region={scene.region} data-hour={dusk?'night':'day'} data-threat={threat}
    data-obsession={player.obsessionPolarity} data-fallen={player.mood==='化魔'||undefined}>
    <div className="stage-bg" aria-hidden="true">
      {!missing.includes(art) && <img key={art} alt="" src={art} onError={()=>setMissing(prev=>[...prev,art])} className={showGirl && painted.custom ? 'custom' : ''}/>}
    </div>
    {view && <button ref={artReturn} className="secondary leave-art" onClick={()=>setView(false)}><BookOpenText size={19}/>返回正文</button>}
    <div className="stage-frame" inert={view}>
      <nav className="book-rack" aria-label="行囊与见闻">
        <button className="rail-seal" aria-label="返回卷首" onClick={home}><img alt="" src="/seal.svg" width="38" height="38"/></button>
        {shelves.map(([key,title,short,Icon])=>{
          const count=key==='inbox'?events.unread:key==='crises'||key==='more'?active?.length:0;
          return <button key={key} data-fold={compactShelves.has(key)||undefined} data-shelf={key} aria-label={title} title={title} onClick={()=>navigate(key)}>
            <Icon/><span>{short}</span>
            {!!count && <em>{count}</em>}{key==='crises' && archive.crises.error && <em>!</em>}
          </button>;
        })}
        <div className="rail-foot" aria-hidden="true"><MountainSnow/></div>
      </nav>
      <section className="reading-desk" aria-label="叙事主舞台">
        <header className="page-heading">
          <Brand home={home}/>
          <button className="page-place" onClick={()=>navigate('atlas')} title={place}>
            <MountainSnow/><span>{region!==place && region + ' · '}{place}</span><ChevronRight size={15}/>
          </button>
          <div className="page-tools">
            <IconButton label="刷新存档状态" disabled={turns.busy || events.busy || !!archive.action} onClick={()=>{void turns.refresh();archive.reload();}}><RefreshCw/></IconButton>
            <IconButton label={night?'切换为日间阅读':'切换为夜间阅读'} onClick={()=>update({theme:night?'day':'night'})}>{night?<Sun/>:<MoonStar/>}</IconButton>
            <IconButton label="阅读偏好" onClick={()=>setOverlay('type')}><Type/></IconButton>
          </div>
        </header>
        <div className="day-strip">
          <button onClick={()=>navigate('season')} aria-label="查看岁序">
            <CalendarDays size={16}/>{dateName(clock)}<i/>{timeName(clock)}
          </button>
          <button onClick={()=>navigate('profile')} className="self"><span>{name}</span>{realmLabel(player.realm,player.realmPhase)} · {player.mood}</button>
        </div>
        {!viewingArchive && overlay!=='presets' && (archive.message || archive.action) && <div className="stage-note" role={archive.message?.error?'alert':'status'}>
          {archive.action || archive.message?.text}
          {!archive.action && <button onClick={()=>archive.notify(undefined)}>知道了</button>}
        </div>}
        {!overlay && events.phase!=='idle' && <div className="stage-note" role={events.error?'alert':'status'}>
          <span>{events.error ?? (events.phase==='completed' && events.transition?.kind==='dial'?'已拨动沙盒历法':next)}</span>
          <button onClick={()=>navigate('season')}>{events.busy?'查看进度':'查看结果'}</button>
        </div>}
        {(draftLost || events.connection==='reconnecting' || events.connection==='closed') && <div className="stage-note" role="status">
          {draftLost?'草稿暂时只留在此页。':events.connection==='reconnecting'?'传音连接中断，正在重连。':'传音未连接，可刷新页面重试。'}
        </div>}
        <Story turns={turns} generation={preset.data?.config.generation} opening={opening} locked={pending || !!archive.action} modelReady={modelReady}
          settings={setting} inspecting={inspectTurn} reply={reply} clue={activeClue} clearClue={()=>setClue(null)}
          setReply={value=>{setText(value); if (!value) setClue(null);}}/>
      </section>
      <aside className="scene-pane" aria-label="此间风物">
        <div className="scene-tools">
          <IconButton className="pocket-home" label="返回卷首" onClick={home}><House/></IconButton>
          <Tools compact playing={sound.playing} show={show}/>
          {!!hasArt && <IconButton label={aside?'查看人物立绘':'切换至风景'} onClick={()=>setAside(!aside)}>
            {aside?<UserRound/>:<ImageIcon/>}
          </IconButton>}
          <button ref={artToggle} className="icon-button" aria-label="收起界面赏画" title="收起界面赏画" onClick={()=>setView(true)}><Eye/></button>
        </div>
        <div className="scene-signature">
          <button onClick={()=>navigate(showGirl?'profile':'atlas')}>
            <strong>{showGirl ? woman!.title : place}</strong>
            <small>{showGirl ? woman!.epithet : region}</small>
          </button>
          {!!active?.length && <button className="current-danger" onClick={()=>navigate('crises')}>
            <Wind size={17}/>五域 {active.length} 件{threat!=='quiet' && ' · 当地'+stages[threat]}<ChevronRight size={15}/>
          </button>}
          <StageArcTrigger archive={archive} onOpenArc={arcId=>navigate('codex',arcId,{codexTab:'arcs'})}/>
        </div>
        <button className="season-control" onClick={()=>navigate('season')} aria-label={next}>
          <Sundial clock={clock} small/>
          <span><b>{next}</b><small>{calendar.caption}</small></span>
          <ChevronRight size={17}/>
        </button>
      </aside>
    </div>
    {overlay==='profile' && <Character options={options} close={close} state={state} name={name} saveId={saveId} refresh={turns.refresh}
      members={profileCast.data?.headNodeId===archive.head?profileCast.data.members:[]} calibrate={id=>navigate('presets',id)}
      playerBook={()=>navigate('lore')}/>}
    {overlay==='inbox' && <Inbox options={options} close={close} events={events}/>}
    {overlay==='chronicle' && <Chronicle archive={archive} navigate={navigate} turns={turns} close={close} openArc={arcId=>navigate('codex',arcId??'',{codexTab:'arcs'})} follow={(text,id)=>{
      setText(old=>[old,text].filter(Boolean).join('\n'));setClue(id);close();
    }}/>}
    {overlay==='inspect' && inspect && <Inspector id={inspect} archive={archive} close={close} lens={()=>navigate('lens',inspect)}/>}
    {overlay==='more'&&<Panel title="更多卷册" icon={<BookOpenText/>} close={close} width={480}>
      <div className="shelf-directory">{shelves.filter(([id])=>compactShelves.has(id)).map(([key,title,,Icon])=>
        <button key={key} type="button" onClick={()=>navigate(key)}><Icon size={20}/>{title}
        {key==='crises'&&!!active?.length&&<span>{active.length} 件</span>}<ChevronRight size={17}/></button>)}
        <button type="button" onClick={setting}><SlidersHorizontal size={20}/>模型设置与报错日志<ChevronRight size={17}/></button></div>
    </Panel>}
    {overlay==='codex'&&<Panel title="五域图鉴" width={1190} icon={<LibraryBig/>} close={close} kind="edge-panel codex-panel">
      <Suspense fallback={<Busy>展卷</Busy>}><Codex key={codexTab+':'+arcFocus} saveId={saveId} head={archive.head}
        initialTab={codexTab} initialArcId={arcFocus||undefined}/></Suspense>
    </Panel>}
    {overlay==='lens'&&<Panel title="提示词透镜" width={1150} icon={<ScanText/>} close={close} kind="edge-panel lens-panel">
      <Suspense fallback={<Busy>核对主笔消息</Busy>}><PromptLens saveId={saveId} path={turns.path} head={archive.head}
        focus={inspect} input={reply} presets={()=>navigate('presets')} openArc={arcId=>navigate('codex',arcId,{codexTab:'arcs'})}/></Suspense>
    </Panel>}
    {overlay==='season' && <Season events={events} state={state} sandbox={detail.mode==='sandbox'} archive={archive}
      status={status} checkStatus={currentYear} navigate={navigate} close={close} locked={turns.busy || turns.canRetry || !!archive.action}
      modelReady={modelReady} settings={setting}/>}
    {overlay==='presets' && <Presets archive={archive} close={close} focus={patchFocus}
      studio={()=>navigate('studio')} settings={setting}/>}
    {viewingArchive && <Almanac key={overlay} settings={setting} presets={()=>navigate('presets')} initial={overlay} archive={archive} status={status} close={close} instance={incident} openArc={arcId=>navigate('codex',arcId??'',{codexTab:'arcs'})}/>}
    {overlay==='atlas' && <Panel title="五域舆图" icon={<MapIcon/>} kind="edge-panel" close={close} width={1180}>
      <Suspense fallback={<Busy>展开舆图</Busy>}><Atlas options={options} scene={scene} realm={player.realm} saveId={saveId}
        activeCrises={active} inspectCrisis={id=>navigate('crises',id)}
        inspectArc={arcId=>navigate('codex',arcId,{codexTab:'arcs'})}/></Suspense>
    </Panel>}
    {overlay==='type' && <ReadingOptions settings={reading} close={close}/>}
  </main>;
}

export function StageArcTrigger({
  archive,
  onOpenArc,
  initialStoryArcs,
}: {
  archive: ReturnType<typeof useArchive>;
  onOpenArc: (arcId: string) => void;
  initialStoryArcs?: StoryArcCatalog | undefined;
}) {
  const arcsRead = useRead(
    initialStoryArcs || !archive.api?.storyArcs ? '' : archive.key,
    (signal) => archive.api.storyArcs(signal),
  );
  const spines = summarizeAlmanacStorySpines(initialStoryArcs ?? arcsRead.data);
  if (!spines.length) return null;
  const hot = [...spines].sort((a, b) => b.currentStage - a.currentStage)[0]!;
  return (
    <button type="button" className="current-arc" onClick={() => onOpenArc(hot.arcId)}>
      <GitBranch size={16} />
      <span>因果主线 {spines.length} 线 · 《{hot.title}》第 {hot.currentStage}/{hot.totalActs} 幕</span>
      <ChevronRight size={15} />
    </button>
  );
}
