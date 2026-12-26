import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ChevronRight, Compass, GitBranch, MapPin, Search, Wind, X } from 'lucide-react';
import type { OpeningOptionsResponse, RealmStage, RealmVisibility, SaveCrisis, SceneState, StoryArcCatalog } from '@wuyu/shared';
import { affects, stages } from '../almanac/index.ts';
import { portrait, sceneArt } from '../art/index.ts';
import { placeName, regionName } from '../ui/index.ts';
import { AtlasMap } from './AtlasMap.tsx';
import { atlasCatalog, atlasVisibility, entryStoryArcs, readAtlasStoryArcs, readEntry, regionStoryArcs, searchEntries } from './catalog.ts';
import type { AtlasEntry, MapRegion } from './catalog.ts';
import './atlas.css';

interface AtlasProps {
  options: OpeningOptionsResponse;
  scene?: SceneState | undefined;
  realm?: RealmStage | undefined;
  saveId?: string | undefined;
  activeCrises?: SaveCrisis[] | undefined;
  inspectCrisis?: (id:string)=>void;
  inspectArc?: ((arcId: string) => void) | undefined;
  initialArcCatalog?: StoryArcCatalog | undefined;
  initialEntryId?: string | undefined;
}

interface SearchResult {
  entries: AtlasEntry[];
  pending: boolean;
  warning?: string;
}

function Detail({ entry, cap, here, onBack, arcCatalog, inspectArc }: {
  entry: AtlasEntry;
  cap: RealmVisibility;
  here: boolean;
  onBack: () => void;
  arcCatalog?: StoryArcCatalog | undefined;
  inspectArc?: ((arcId: string) => void) | undefined;
}) {
  const [extra, setExtra] = useState<AtlasEntry>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    back.current?.focus({ preventScroll: true });
    back.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  useEffect(() => {
    if (!entry.fetchPlace) return;
    const controller = new AbortController();
    const { signal } = controller;
    void readEntry(entry.id, cap, signal).then(place => {
      if (signal.aborted) return;
      if (place) setExtra(place);
      else setError('此处尚无可阅的风物记。');
    }).catch(() => { if (!signal.aborted) setError('暂时读不到此处的风物记。'); });
    return () => controller.abort();
  }, [entry, attempt, cap]);
  const place = extra ?? entry;
  const art = entry.quote ? portrait(entry.id) : null;
  const linkedArcs = useMemo(() => entryStoryArcs(arcCatalog, entry.id), [arcCatalog, entry.id]);
  return (
    <article className="wy-atlas-page wy-atlas-detail">
      <div className="wy-atlas-crumb">
        <button ref={back} type="button" onClick={onBack}><ArrowLeft size={16} />返回</button>
        <span>{regionName(place.region)} · {entry.location ?? place.kind}</span>
      </div>
      {entry.place && <div aria-hidden="true" className="wy-atlas-scene"
        style={{ backgroundImage: 'url("' + sceneArt(place.id, place.region) + '")' }} />}
      {art && <div aria-hidden="true" className="wy-atlas-scene wy-atlas-portrait"
        style={{ backgroundImage: 'url("' + art.src + '")', backgroundPosition: art.x + '% ' + art.y + '%' }} />}
      <h3>{place.title}{here && <span className="wy-atlas-here">身在此处</span>}</h3>
      {place.summary && <p>{place.summary}</p>}
      {entry.quote && <blockquote>「{entry.quote}」</blockquote>}
      {entry.atmosphere && <p>{entry.atmosphere}</p>}
      {entry.fetchPlace && !extra && !error && <p role="status">正翻阅风物记…</p>}
      {error && <div role="status" className="wy-atlas-warning">{error}
        <button type="button" onClick={() => { setError(''); setAttempt(n => n + 1); }}>再试</button></div>}
      {Boolean(place.landmarks?.length) && <p><b>胜迹</b>{place.landmarks?.join('、')}</p>}
      {place.hospitality && <p><b>风俗</b>{place.hospitality}</p>}
      {Boolean(entry.names?.length) && <p><b>可遇之人</b>{entry.names?.join('、')}</p>}
      {linkedArcs.length > 0 && (
        <section className="wy-atlas-entry-arcs" aria-label="关联因果主线">
          <h4><GitBranch size={15} />关联因果主线 · {linkedArcs.length}</h4>
          <div className="wy-atlas-entry-arc-list">
            {linkedArcs.map(({ arc, spine }) => {
              const badge = spine
                ? `当前入局 · 第 ${spine.currentStage}/${arc.acts.length} 幕`
                : `${arc.acts.length} 幕 · ${arc.relatedCrisisIds.length} 危机`;
              return inspectArc ? (
                <button key={arc.id} type="button" className="wy-atlas-arc-item" onClick={() => inspectArc(arc.id)}>
                  <div>
                    <div className="wy-atlas-arc-meta">
                      <b className={spine ? 'live' : undefined}>{badge}</b>
                      <em>{arc.tone}</em>
                    </div>
                    <span className="wy-atlas-arc-title">{arc.title}</span>
                  </div>
                  <ChevronRight size={15} />
                </button>
              ) : (
                <div key={arc.id} className="wy-atlas-arc-item static">
                  <div>
                    <div className="wy-atlas-arc-meta">
                      <b className={spine ? 'live' : undefined}>{badge}</b>
                      <em>{arc.tone}</em>
                    </div>
                    <span className="wy-atlas-arc-title">{arc.title}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </article>
  );
}

export function Atlas({ options, scene, realm = 'lianqi', saveId, activeCrises, inspectCrisis, inspectArc, initialArcCatalog, initialEntryId }: AtlasProps) {
  const cap = atlasVisibility(realm);
  const { places, people, regions } = useMemo(() => atlasCatalog(options), [options]);
  const here = scene?.region === 'global' ? undefined : scene?.region;
  const [active, setActive] = useState<MapRegion>(here ?? 'dongcang');
  const [painting, setPainting] = useState(false);
  const [entry, setEntry] = useState<AtlasEntry | undefined>(() =>
    initialEntryId ? [...places, ...people].find((item) => item.id === initialEntryId) : undefined);
  const [input, setInput] = useState('');
  const [hint, setHint] = useState('');
  const [search, setSearch] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<SearchResult>({ entries: [], pending: false });
  const [arcCatalog, setArcCatalog] = useState<StoryArcCatalog | undefined>(initialArcCatalog);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const region = regions.find(({ id }) => id === active) ?? regions[0]!;
  const incidents=activeCrises?.filter(c=>affects(c,region.id)) ?? [];
  const regionArcs = useMemo(() => regionStoryArcs(arcCatalog, region.id), [arcCatalog, region.id]);
  const currentPlace = places.find(({ id }) => id === scene?.locationId);
  const currentTitle = scene ? scene.subLocation || currentPlace?.title || placeName(options, scene) : undefined;

  useEffect(() => {
    if (initialArcCatalog) return;
    const controller = new AbortController();
    void readAtlasStoryArcs(controller.signal, saveId).then((loaded) => {
      if (!controller.signal.aborted) setArcCatalog(loaded);
    }).catch(() => {
      // Offline or unmounted atlas degrades gracefully to place entries only.
    });
    return () => controller.abort();
  }, [initialArcCatalog, saveId]);

  useEffect(() => {
    if (!search) return;
    const local = [...places, ...people].filter(item => item.title.includes(search));
    const controller = new AbortController();
    const { signal } = controller;
    setResult({ entries: local, pending: true });
    void searchEntries(search, cap, signal, new Set(local.map(item => item.id))).then(({ entries, partial }) => {
      if (signal.aborted) return;
      setResult({
        pending: false, entries: [...local, ...entries],
        ...(partial ? { warning: '部分条目暂时读不到。' } : {}),
      });
    }).catch(() => {
      if (!signal.aborted) setResult({
        entries: local, pending: false, warning: local.length ? '暂时只能查到入世名录。' : '暂时连不上本机词条库。',
      });
    });
    return () => controller.abort();
  }, [search, places, people, cap, attempt]);

  function reset(next: MapRegion) {
    setActive(next);
    setInput('');
    setHint('');
    setSearch('');
    setEntry(undefined);
    if (list.current) list.current.scrollTop = 0;
  }

  function choose(item: AtlasEntry) {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setHint('');
    setEntry(item);
  }

  function locate() {
    if (!scene) return;
    reset(here ?? active);
    if (currentPlace) choose(currentPlace);
    else if (scene.locationId) choose({
      id: scene.locationId, title: currentTitle ?? regionName(scene.region), region: scene.region,
      kind: '所在', summary: '', place: true, fetchPlace: true,
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const next = input.trim();
    if ([...next].length < 2) {
      setHint('请输入至少两个字。');
      field.current?.focus();
      return;
    }
    setEntry(undefined);
    setHint('');
    setResult({ entries: [], pending: true });
    setSearch(next);
    setAttempt(n => n + 1);
    if (list.current) list.current.scrollTop = 0;
  }

  function back() {
    setEntry(undefined);
    requestAnimationFrame(() => previousFocus.current?.focus({ preventScroll: true }));
  }

  const show = entry && entry.region !== 'global' ? entry.region : active;
  const rows = search ? result.entries : region.places;
  return (
    <div className="wy-atlas" data-painting={painting || undefined}>
      <AtlasMap selected={show} here={scene?.locationId ? scene.region : here} location={currentTitle} painting={painting}
        toggle={() => setPainting(value => !value)} onRegion={reset} onLocate={locate} />
      <section className="wy-atlas-book" hidden={painting} aria-label="风物记">
        <form className="wy-atlas-search" role="search" onSubmit={submit}>
          <input ref={field} aria-label="查五域风物" placeholder="查地名、人名、风物" value={input} maxLength={64}
            onChange={event => { setInput(event.target.value); setHint(''); }} />
          {(input || search) && <button type="button" aria-label="清空搜索" onClick={() => {
            reset(active);
            field.current?.focus();
          }}><X size={16} /></button>}
          <button type="submit" aria-label="搜索五域"><Search size={19} /></button>
        </form>
        {hint && <div role="alert" className="wy-atlas-warning">{hint}</div>}
        <div className="wy-atlas-page" hidden={!!entry} ref={list}>
          {search ? <>
            <div className="wy-atlas-crumb">
              <button type="button" onClick={() => reset(active)}><ArrowLeft size={16} />返回{region.nameZh}</button>
              <span role="status">{result.pending ? '查找中…' : '找到 ' + rows.length + ' 条'}</span>
            </div>
            {result.warning && <div role="alert" className="wy-atlas-warning">{result.warning}
              <button type="button" onClick={() => setAttempt(n => n + 1)}>再试</button></div>}
            {!result.pending && !result.warning && !rows.length &&
              <p>没查到「{search}」。试试完整地名，或换个三字以上的关键词。</p>}
          </> : <>
            <div className="wy-atlas-heading" aria-live="polite">
              <h3>{region.nameZh}</h3><span>{region.epithet}</span>
            </div>
            <p>{region.summary}</p>
            {incidents.length>0 && inspectCrisis && <div className="wy-atlas-crises">
              <h4><Wind size={18}/>此域风波 · {incidents.length}</h4>
              {incidents.map(c=><button key={c.id} type="button" onClick={()=>inspectCrisis(c.id)}>
                <b>{stages[c.stage]}</b><span>{c.title}</span><ChevronRight size={15}/>
              </button>)}
            </div>}
            {regionArcs.length > 0 && <div className="wy-atlas-arcs">
              <h4><Compass size={17}/>此域因果主线 · {regionArcs.length}</h4>
              {regionArcs.map(({ arc, spine }) => {
                const snippet = [...arc.premise].length > 42 ? [...arc.premise].slice(0, 42).join('') + '…' : arc.premise;
                const badge = spine
                  ? <b className="live">当前入局 · 第 {spine.currentStage} 幕</b>
                  : <b>{arc.tone} · {arc.relatedCrisisIds.length} 危机</b>;
                const inner = <>
                  <div className="wy-atlas-arc-meta">{badge}<em>{arc.acts.length} 幕</em></div>
                  <span className="wy-atlas-arc-title">{arc.title}</span>
                  <small>{snippet}</small>
                </>;
                return inspectArc ? (
                  <button key={arc.id} type="button" className="wy-atlas-arc-item" onClick={() => inspectArc(arc.id)}>
                    <div>{inner}</div>
                    <ChevronRight size={15} />
                  </button>
                ) : (
                  <div key={arc.id} className="wy-atlas-arc-item static">
                    <div>{inner}</div>
                  </div>
                );
              })}
            </div>}
          </>}
          <ul className="wy-atlas-places">{rows.map(item => (
            <li key={item.id}>
              <button type="button" onClick={() => choose(item)}>
                <span>{search && <small>{regionName(item.region)} · {item.kind}</small>}{item.title}</span>
                {item.id === scene?.locationId && <span className="wy-atlas-here"><MapPin size={14} />所在</span>}
                <ChevronRight size={16} />
              </button>
            </li>
          ))}</ul>
        </div>
        {entry && <Detail key={entry.id} entry={entry} cap={cap} here={entry.id === scene?.locationId} onBack={back} arcCatalog={arcCatalog} inspectArc={inspectArc} />}
      </section>
    </div>
  );
}
