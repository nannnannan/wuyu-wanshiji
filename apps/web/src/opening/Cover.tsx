import { useEffect, useState } from 'react';
import { ArrowRight, BookOpenText, ChevronRight, Eye, Feather, History, LibraryBig, MountainSnow, ScrollText } from 'lucide-react';
import type { OpeningHeroineOption, OpeningOptionsResponse, SaveSummary } from '@wuyu/shared';
import { ApiFailure, request } from '../net/index.ts';
import { Action, Busy, Failure, IconButton, Medallion, Panel, Tools, recall, type Tool } from '../ui/index.ts';
import { inscription } from './inscription.ts';
import './cover.css';

export function Stele({close}: {close: () => void}) {
  return <Panel title="卷首总铭" close={close} kind="stele" icon={<ScrollText/>} width={810}>
    <article className="stele-text">
      <h3>昆仑问道原天碑铭文</h3>
      {inscription.map((line, i) => <p key={i}>{line}</p>)}
      <img src="/seal.svg" alt="" width="30" height="30"/>
    </article>
  </Panel>;
}

// The same cloud lines appear at the beginning of a new year.
export function Cloud({flip = false}: {flip?: boolean}) {
  return <svg width="75" height="18" className={flip ? 'cloud-turn' : ''} aria-hidden="true" viewBox="0 0 90 20" fill="none" stroke="currentColor" strokeWidth="1.1">
    <path d="M1 13h45c8 0 9-5 5-5-4 0-3 3-1 3m-26 6h35c9 0 8-8 3-8-2 0-4 1-4 3m12 1h18M37 5h11c2-6 12-5 13 1 6-2 10 2 10 5M4 17h14"/>
  </svg>;
}

function Wind() {
  return <div className="wind" aria-hidden="true">
    {Array.from({length:9},(_,i) => <i key={i} style={{top:(i*17%67)+'%', right:(i*13%43)+'%',
      animationDuration:(11+i%5*2.2)+'s',animationDelay:-(i*4.37)+'s'}}>
      <svg viewBox="0 0 28 24" width={i%3===1?13:20} height="19" fill="currentColor">
        <path d="M13 20l-5 4 4-5-7 1 3-3-8-5 10 1-3-3-1-7 7 7 1-4 5-6-1 9 8-3-6 9 8 3-10 1-2-3-1 7z"/>
      </svg>
    </i>)}
  </div>;
}

function Recent({enter, show}: {enter:(id:string)=>void; show:(id:Tool)=>void}) {
  const [saved, setSaved] = useState<SaveSummary>();
  const last = recall('last-save','',(v): v is string=>typeof v === 'string');
  useEffect(() => {
    if (!last) return;
    const ac = new AbortController();
    void request<SaveSummary[]>('/api/saves',{signal:ac.signal})
      .then(rows=>{ if (!ac.signal.aborted) setSaved(rows.find(s=>s.saveId===last)); })
      .catch((error:unknown)=>{ if (!ac.signal.aborted && error instanceof ApiFailure) setSaved(undefined); });
    return ()=>ac.abort();
  },[last]);
  return saved ? <button className="cover-recent" onClick={()=>enter(saved.saveId)}>
    <History size={17}/><span>续写前缘</span><b>{saved.name}</b><ChevronRight size={16}/>
  </button> : <button className="cover-recent" onClick={()=>show('saves')}><LibraryBig size={17}/>读取存档<ChevronRight size={16}/></button>;
}

type Props = {
  options: OpeningOptionsResponse | undefined;
  show: (id:Tool)=>void;
  playing: boolean;
  enter: (id:string)=>void;
  solo: () => void;
  meet: (person?:OpeningHeroineOption, register?:boolean) => void;
  error: string;
  connecting: boolean;
  retry: () => void;
};

export function Cover({ options, show, playing, enter, solo, meet, error, connecting, retry }: Props) {
  const [stele,setStele] = useState(false);
  const [painting,setPainting] = useState(false);
  const [missing,setMissing] = useState(false);
  const cast = options?.heroines.filter(h=>h.featured).slice(0,5) ?? [];
  useEffect(()=>{
    if(!painting) return;
    function exit(e:KeyboardEvent){ if(e.key==='Escape') setPainting(false); }
    window.addEventListener('keydown',exit);
    return ()=>window.removeEventListener('keydown',exit);
  },[painting]);
  return <div className={'cover'+(painting?' bare':'')+(missing?' blank':'')}>
    <div className="cover-scene" aria-hidden="true">
      {!missing && <img src="/art/kunlun.webp" alt="" fetchPriority="high" onError={()=>setMissing(true)}/>}
    </div>
    <Wind/>
    <header className="game-header" inert={painting}>
      <button className="foreword" onClick={()=>setStele(true)}><ScrollText size={20}/><span>卷首总铭</span></button>
      <Tools playing={playing} show={show} cover={!recall('last-save','',(v):v is string=>typeof v==='string')}/>
    </header>
    <main className="title-page" inert={painting}>
      <div className="cover-heading">
        <h1 aria-label="五域万世纪">{Array.from('五域万世纪').map((char,i)=><span key={i} aria-hidden="true">{char}</span>)}<img src="/seal.svg" width="39" height="39" alt=""/></h1>
        <button className="cover-verse" onClick={()=>setStele(true)} title="阅读天碑铭文">
          <Cloud/>{inscription[4]}<Cloud flip/>
        </button>
      </div>
      {options ? <div className="cover-choices">
        <div>
          <Action onClick={()=>options.heroines.length ? meet() : solo()}>初入五域</Action>
          {options.heroines.length>0 && <button className="travel-alone" onClick={solo}><MountainSnow/>独自入世</button>}
        </div>
        <Recent enter={enter} show={show}/>
      </div> : <div className="connect-cover">
        {error ? <Failure message={error+' 可在项目目录运行 pnpm dev。'} retry={retry}/> :
          <><Busy>{connecting?'等候本地服务启动':'展开画卷'}</Busy>
          {connecting && <button className="quiet" onClick={retry}>立即重试</button>}</>}
      </div>}
    </main>
    <footer className="cover-foot" inert={painting}>
      {options && options.heroines.length>0 && <nav className="cover-cast" aria-label="风华初见">
        <div className="cover-faces">{cast.map(h=><button key={h.id} onClick={()=>meet(h)} title={h.title} aria-label={'初见'+h.title}>
          <Medallion name={h.title} id={h.id}/>
        </button>)}</div>
        <button className="all-cast" onClick={()=>meet(undefined,true)}>{cast.length===0 && <BookOpenText size={18}/>}初见名册<ArrowRight size={17}/></button>
      </nav>}
    </footer>
    {!missing && <IconButton className="cover-eye" label={painting?'返回卷首':'赏画'} onClick={()=>setPainting(v=>!v)}>
      {painting ? <Feather/>:<Eye/>}
    </IconButton>}
    {stele && <Stele close={()=>setStele(false)}/>}
  </div>;
}
