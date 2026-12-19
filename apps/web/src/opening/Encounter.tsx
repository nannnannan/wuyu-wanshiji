import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, BookOpenText, ChevronLeft, ChevronRight, Dices, Eye, Feather, Search, Sparkles, X } from 'lucide-react';
import type { OpeningOptionsResponse, OpeningHeroineOption as Woman } from '@wuyu/shared';
import { portrait, sceneArt } from '../art/index.ts';
import { Action, Blossom, LandscapeMark, Medallion, Panel, regionName } from '../ui/index.ts';
import { selectMatches, rotate } from './choices.ts';
import './encounter.css';
import './register.css';

interface Props {
  options: OpeningOptionsResponse;
  focus: Woman | null;
  choose: (woman: Woman) => void;
  start: (alone: boolean) => void;
  home: () => void;
  listing: boolean;
  setListing: (v:boolean)=>void;
}

function Register({ options, focus, choose, close }: Pick<Props,'options'|'focus'|'choose'> & {close: () => void}) {
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const results = selectMatches(options.heroines, filter, query);
  const size = 12;
  const pages = Math.ceil(results.length / size);
  function go(p: number) {
    setPage(p);
    document.querySelector('.register-list')?.scrollTo({top:0});
  }
  const filters = [{id:'',nameZh:'全部'}, {id:'featured',nameZh:'精选'}, ...options.regions];
  return <Panel title="初见名册" width={1050} close={close} kind="edge-panel register-panel">
    <div className="register-tools">
      <div className="register-filters" role="group" aria-label="按地域筛选">
        {filters.map(r => <button type="button" key={r.id} aria-pressed={filter === r.id} onClick={() => { setFilter(r.id); go(0); }}>
          {r.nameZh}
        </button>)}
      </div>
      <label className="register-find">
        <Search size={18}/>
        <input type="search" aria-label="搜索姓名、地点或称号" value={query} placeholder="姓名、地点或称号"
          onChange={e => {setQuery(e.target.value); go(0);}} />
      </label>
    </div>
    <div className="register-list" tabIndex={-1}>
      {results.slice(page*size, (page+1)*size).map(h => <button className="entry" key={h.id}
        onClick={() => { choose(h); close(); }} aria-pressed={focus?.id === h.id}>
        <Medallion name={h.title} id={h.id} src={sceneArt(h.locationId, h.region)} lazy/>
        <span className="entry-text">
          <strong>{h.title}{h.featured && <Sparkles aria-label="精选" size={15}/>}</strong>
          <span>{h.epithet}</span>
          <small>{regionName(h.region)} · {h.locationTitle}</small>
        </span>
      </button>)}
      {!results.length && <div className="empty-search">
        <p>没找到相符的人。试试换个字，或看看别的地域。</p>
        <button className="secondary" onClick={() => {setFilter(''); setQuery(''); go(0);}}>查看全部</button>
      </div>}
    </div>
    <div className="register-pager">
      <span aria-live="polite">共 {results.length} 人</span>
      {results.length > 0 && <>
        <button className="quiet" aria-label="上一页" disabled={!page} onClick={() => go(page-1)}><ChevronLeft/></button>
        <span>{page+1} / {pages}</span>
        <button className="quiet" aria-label="下一页" disabled={page+1 >= pages} onClick={() => go(page+1)}><ChevronRight/></button>
        <button className="quiet" onClick={() => {
          const other = results.filter(h => h.id !== focus?.id);
          choose(other[Math.floor(Math.random()*other.length)] ?? results[0]!);
          close();
        }}><Dices size={18}/>随缘</button>
      </>}
    </div>
  </Panel>;
}

export function Encounter({options, focus, choose, start, home, listing, setListing}: Props) {
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  const [region, setRegion] = useState('');
  const [painting,setPainting]=useState(false);
  const gesture=useRef<{x:number;y:number}|null>(null);
  const featured = options.heroines.filter(h => h.featured);
  const source=featured.length?featured:options.heroines;
  const selections=region?source.filter(h=>h.region===region)
    : featured.length && focus && !focus.featured?[focus,...featured]:source;
  const at = selections.findIndex(h => h.id === focus?.id);
  const [first, setFirst] = useState(() => Math.floor(Math.max(at,0)/6)*6);
  const reel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = reel.current;
    const selected = list?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!list || !selected || list.scrollWidth <= list.clientWidth) return;
    const card = selected.getBoundingClientRect();
    const {left,right} = list.getBoundingClientRect();
    if (card.left < left || card.right > right) list.scrollLeft += card.left - left + (card.width - list.clientWidth) / 2;
  }, [first,focus?.id]);
  const strip = rotate(selections, first, 6);
  const art = focus && portrait(focus.id);
  const missing = !art || failed.includes(art.src);
  const backdrop = sceneArt(focus?.locationId ?? null, focus?.region ?? 'dongcang');
  const src = missing ? failed.includes(backdrop)?'/art/atlas.webp':backdrop : art.src;

  function pick(woman: Woman) {
    choose(woman);
    setReading(false);
    if (woman.featured || !featured.length) {
      const i = (region && !listing?selections:source).findIndex(h => h.id === woman.id);
      if (listing || !strip.includes(woman) || !focus?.featured) setFirst(Math.floor(i / 6) * 6);
    } else setFirst(0);
    if(listing)setRegion('');
  }
  function byRegion(id:string){
    const list=id?source.filter(h=>h.region===id):source;
    if(!list.length)return;
    const person=list.find(h=>h.id===focus?.id)??list[0]!;
    setRegion(id);
    setFirst(Math.floor(list.indexOf(person)/6)*6);
    setReading(false);
    choose(person);
  }
  function walk(dx:number) {
    if (selections.length) pick(selections[(at + dx + selections.length) % selections.length]!);
  }
  useEffect(() => {
    if (listing) return;
    const move = (event: KeyboardEvent) => {
      if ((!painting && document.querySelector('[role="dialog"]')) || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.key === 'ArrowLeft') walk(-1);
      if (event.key === 'ArrowRight') walk(1);
    };
    window.addEventListener('keydown', move);
    return () => window.removeEventListener('keydown', move);
  });
  const imageClass = missing ? ' scenery' : art.custom ? ' cutout' : '';
  return <main className="encounter" data-region={focus?.region} onTouchStart={e=>{
    const t=e.touches[0];
    gesture.current=t && e.touches.length===1 && !(e.target as Element).closest('button,input,select,.cast-strip,[role=dialog]')
      ? {x:t.clientX,y:t.clientY}:null;
  }} onTouchEnd={e=>{
    const start=gesture.current,t=e.changedTouches[0];
    gesture.current=null;
    if(t && start && Math.abs(t.clientX-start.x)>60 && Math.abs(t.clientY-start.y)<38)walk(t.clientX<start.x?1:-1);
  }} onTouchCancel={()=>{gesture.current=null;}}>
    <div className="encounter-path">
      <button className="go-title" onClick={home}><ArrowLeft size={16}/>返回卷首</button>
      {featured.length>0 && <div className="realm-picker" role="group" aria-label="各域初见">
        <button aria-pressed={!region} onClick={()=>byRegion('')}>精选</button>
        {options.regions.filter(r=>featured.some(h=>h.region===r.id)).map(r=>
          <button key={r.id} aria-pressed={r.id===region} onClick={()=>byRegion(r.id)}>{r.nameZh}</button>)}
      </div>}
    </div>
    <div aria-hidden="true" className={'encounter-art' + imageClass} style={{'--eye': (art?.x ?? 68) + '%'} as CSSProperties}>
      {!failed.includes(src) && <img key={src} className="illustration" src={src} alt="" fetchPriority="high"
        onError={() => setFailed(old=>[...old,src])} />}
    </div>
    <div className="gold-dust" aria-hidden="true">
      {Array.from({length:18},(_,i) => <i key={i} style={{
        left: 35 + ((i * 23) % 65) + '%', top: 4 + (i*11)%78 + '%',
        animationDelay: -i * 1.13 + 's', animationDuration: 5 + (i*7)%9 + 's',
      }}/>)}
    </div>
    <div className="encounter-main">
      {focus ? <section key={focus.id} className="encounter-intro" aria-label="初见之人" aria-live="polite">
        <div className="meets-at"><LandscapeMark/><span>{regionName(focus.region)} · {focus.locationTitle}</span></div>
        <div className="meeting-name">
          <h1 className={focus.title.length > 4 ? 'long-name' : undefined}>{focus.title}</h1>
          <span className="small-seal">初见</span>
        </div>
        <p className="epithet">{focus.epithet}</p>
        <div className="ink-stroke"><Blossom/></div>
        <div className="encounter-copy">
          <p className={reading ? 'description' : 'spoken'}>{reading ? focus.publicHook : '「' + focus.firstLine + '」'}</p>
          <button className="learn-more" aria-expanded={reading} onClick={() => setReading(v => !v)}>
            {reading ? <X size={15}/> : <Feather size={16}/>}
            {reading ? '回到初见' : '人物小传'}
          </button>
          {!failed.includes(src) && <button className="learn-more see-art" onClick={()=>setPainting(true)}><Eye size={16}/>赏画</button>}
        </div>
        <div className="meet-actions">
          <Action onClick={() => start(false)}>与她相逢</Action>
          <button className="alone" onClick={() => start(true)}>独自入世<ChevronRight size={16}/></button>
        </div>
      </section> : <section className="encounter-intro">
        <h1 className="brush-title">入世</h1>
        <p className="my-5">此地暂无初见之人，可以独自启程。</p>
        <Action onClick={() => start(true)}>独自入世</Action>
      </section>}
    </div>
    {focus && <nav className="cast" aria-label="选择初见之人">
      <div className="cast-inner">
        <button aria-label="上一位" className="cast-arrow" onClick={() => walk(-1)}><ChevronLeft/></button>
        <div className="cast-strip" ref={reel}>
          {strip.map(h => <button type="button" key={h.id} className="cast-member" aria-pressed={h.id === focus.id}
            aria-label={h.title} onClick={() => pick(h)}>
            <span className="cast-ring"><Medallion name={h.title} id={h.id} src={sceneArt(h.locationId,h.region)}/></span>
            <span className="cast-name">{h.title}</span>
          </button>)}
        </div>
        <button aria-label="下一位" className="cast-arrow" onClick={() => walk(1)}><ChevronRight/></button>
        <div className="cast-divider"/>
        <button type="button" className="register-button" aria-label={'初见名册，共' + options.heroines.length + '人'}
          onClick={() => setListing(true)}><BookOpenText/><span>初见名册</span></button>
      </div>
    </nav>}
    {painting && <Panel title={focus?.title ?? '山海'} width={1800} kind="picture-panel" close={()=>setPainting(false)}>
      <img src={src} alt={focus?.title ?? '山海'}/>
      <button aria-label="上一幅" onClick={()=>walk(-1)}><ChevronLeft/></button>
      <button aria-label="下一幅" onClick={()=>walk(1)}><ChevronRight/></button>
      <span>{at+1} / {selections.length}</span>
    </Panel>}
    {listing && <Register options={options} focus={focus} choose={pick} close={() => setListing(false)}/>}
  </main>;
}
