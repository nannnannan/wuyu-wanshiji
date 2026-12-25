import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { ArrowLeft, BookOpen, BookUser, Check, ChevronRight, Compass, Dices, Leaf, MapPin, RefreshCw, Sparkles } from 'lucide-react';
import { PACKS, PackChoiceSchema, type PackId } from '@wuyu/shared';
import type {
  OpeningHeroineOption, OpeningMode, OpeningOptionsResponse, SaveCreateRequest, SaveCreateResponse, SaveMode, SaveOpeningResponse,
  StoryArc, StoryArcCatalog,
} from '@wuyu/shared';
import { portrait, sceneArt } from '../art/index.ts';
import { Action, Failure, failureText, regionName, remember } from '../ui/index.ts';
import { request } from '../net/index.ts';
import { allot, describe, fresh, inclinations, needsOpening, readRegionStoryPreview, rollName, sample, sanitizeOpeningArcText, selectOpeningArcPreview, type Draft } from './choices.ts';
import { applyTemplate, inputError, keepDraft, pendingDraft, sections, type Chapter } from './personas.ts';
import { PackSelector, PersonaFields, ReviewPersona, TemplateShelf } from './PersonaEditor.tsx';
import './creation.css';
import './persona.css';

interface Props {
  woman: OpeningHeroineOption | null;
  options: OpeningOptionsResponse;
  ready: boolean | null;
  enter: (id: string, first?: SaveOpeningResponse) => void;
  back: () => void;
  settings: () => void;
  onBusy: (v:boolean) => void;
  busy: boolean;
  initialArcCatalog?: StoryArcCatalog | undefined;
}

const pathNotes = {
  zheng:'立下规矩，守诺护人。若亲友犯禁，你会怎么做？',
  zhongli:'不拘门户，随心来去。若有一日非选不可，你站在哪边？',
  mo:'夺人机缘，以他人的代价换自己的修为。你愿走到哪一步？',
};

export function Creation({woman,options,ready,enter,back,settings,busy,onBusy,initialArcCatalog}: Props) {
  const [resumed,markResumed]=useState(()=>pendingDraft(options,woman));
  const [draft, setDraft] = useState<Draft>(() => resumed??fresh(options,woman));
  const [section,setSection]=useState<Chapter>('identity');
  const [picker,showPicker]=useState(false);
  const [temporary,setTemporary]=useState(false);
  const [pack,setPack]=useState<PackId|''>('');
  const [modified,markModified]=useState(!!resumed);
  const page=sections.find(s=>s.id===section)!;
  const next=sections[sections.indexOf(page)+1];
  const scroll=useRef<HTMLDivElement>(null);
  const tabs=useRef<HTMLElement>(null);
  function go(id:Chapter){
    setSection(id);scroll.current?.scrollTo(0,0);
    if(window.innerWidth<=790&&tabs.current&&tabs.current.getBoundingClientRect().top<0)tabs.current.scrollIntoView({block:'start'});
  }
  const [mode,setMode] = useState<SaveMode>('formal');
  const [style,setStyle] = useState<OpeningMode>('curated');
  const [error,setError] = useState('');
  const [saved,setSaved] = useState('');
  const [written,setWritten] = useState(!!resumed);
  const [failedArt,setFailedArt] = useState('');
  const [arcCache, setArcCache] = useState<Partial<Record<string, StoryArc[]>>>({});
  const inFlight = useRef<AbortController | null>(null);
  useLayoutEffect(()=>()=>inFlight.current?.abort(),[]);
  const region = options.regions.find(r => r.id === draft.region)!;
  const where = region.locations.find(l => l.id === draft.location);
  const role = options.rolePositions.find(r => r.id === draft.role)!;
  const path = options.pathTendencies.find(p => p.id === draft.path)!;
  const painting = woman && portrait(woman.id);
  const bg = painting && painting.src!==failedArt ? painting.src : sceneArt(draft.location,draft.region);
  const regionArcs = useMemo(
    () => initialArcCatalog ? selectOpeningArcPreview(initialArcCatalog, draft.region, 3) : (arcCache[draft.region] ?? []),
    [initialArcCatalog, arcCache, draft.region],
  );

  useEffect(() => {
    if (initialArcCatalog || arcCache[draft.region]) return;
    const ctrl = new AbortController();
    void readRegionStoryPreview(draft.region, ctrl.signal, 3).then((rows) => {
      if (!ctrl.signal.aborted) setArcCache((prev) => ({ ...prev, [draft.region]: rows }));
    }).catch(() => {
      // Offline preview gracefully omits regional story currents without blocking creation.
    });
    return () => ctrl.abort();
  }, [arcCache, draft.region, initialArcCatalog]);

  function update(patch: Partial<Draft>) {
    const changed={...draft,...patch};
    setDraft(changed);markModified(true);markResumed(undefined);
    setTemporary(!keepDraft(changed));
    setError('');
  }
  function cancelWait() {
    const ctl=inFlight.current;
    if(!ctl || !window.confirm('停止等待？已发出的请求仍可能完成。'))return;
    ctl.abort();
    inFlight.current=null;
    onBusy(false);
    setError(saved?'存档已建好。重试时先核对开场是否已有正文。':'建档结果尚未确认。请先查阅存档，避免重复建档。');
  }
  function roll() {
    if (modified && !window.confirm('抽签会重选姓名、身份、道途和执念。自填的身世与修行经历保留，继续吗？')) return;
    const role = sample(options.rolePositions).id;
    const path = sample(options.pathTendencies).id;
    const polarity = sample(inclinations).id;
    setWritten(false);
    update({role, path, name:rollName(options), custom:sample(options.randomPool.customRoleLabels),
      polarity, obsession:allot(polarity,draft.obsession)});
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    const issue=inputError(draft);
    if(issue){go(issue.page);setError(issue.message);return;}
    if (!saved && style === 'llm' && ready === false) return setError('还没有可用的主笔模型。可改用本地开场。');
    setError('');
    const { signal } = inFlight.current = new AbortController();
    onBusy(true);
    let id = saved;
    try {
      if (!id) {
        const character = describe(draft,woman);
        const body:SaveCreateRequest = {
          name: character.name + (woman ? '·初见' + woman.title : ''), mode, character,
          ...(pack?{pack:PackChoiceSchema.parse({id:pack})}:{}),
        };
        const created = await request<SaveCreateResponse>('/api/saves',{method:'POST',body,signal});
        signal.throwIfAborted();
        id = created.saveId;
        setSaved(id);
        keepDraft(null);
      } else {
        const tree = await request<unknown>('/api/saves/' + encodeURIComponent(id) + '/tree', {signal});
        signal.throwIfAborted();
        if (!needsOpening(tree)) { enter(id); return; }
        if (style==='llm' && ready===false) { setError('还没有配置主笔，请换成本地开场。'); return; }
      }
      const first = await request<SaveOpeningResponse>('/api/saves/' + encodeURIComponent(id) + '/opening',
        {method:'POST',body:{mode:style},signal});
      signal.throwIfAborted();
      remember('opening.' + id, { nodeId:first.nodeId, replies:first.suggestedReplies ?? [], heroine:first.heroineId ?? '' });
      enter(id,first);
    } catch (ex) {
      if (signal.aborted) return;
      setError(failureText(ex) + (id ? ' 存档已建好，可以重试开场或直接读档。' : ' 如网络中断，请先查看存档，以免重复创建。'));
    } finally {
      if(inFlight.current?.signal===signal)inFlight.current = null;
      if (!signal.aborted) onBusy(false);
    }
  }
  return <main className="creation" data-polarity={draft.polarity}>
    <div className="creation-visual" style={{'--focal':(painting?.x ?? 50) + '%'} as CSSProperties}>
      <img alt="" src={bg===failedArt ? '/art/atlas.webp' : bg} key={bg} onError={()=>setFailedArt(bg)}/>
      <div className="creation-caption">
        <div><MapPin size={17}/>{regionName(draft.region)} · {woman?.locationTitle ?? where?.title}</div>
        <h1>{woman ? '初见' + woman.title : '独自入世'}</h1>
        <p>{woman?.publicHook ?? where?.atmosphere}</p>
      </div>
    </div>
    <form className="scroll-form" noValidate onSubmit={e=>void submit(e)} onKeyDown={e=>{
      if(e.key==='Enter'&&e.target instanceof HTMLInputElement&&!e.nativeEvent.isComposing)e.preventDefault();
    }}>
      <div className="form-head">
        <button className="quiet" type="button" onClick={busy?cancelWait:back}><ArrowLeft size={18}/>{busy?'停止等待':'返回'}</button>
        <h2>入世帖</h2>
        <button type="button" disabled={busy || !!saved} onClick={()=>showPicker(true)} className="quiet"><BookUser size={18}/>我的人设</button>
      </div>
      <nav aria-label="捏人步骤" ref={tabs} className="persona-tabs">
        {sections.map(s=><button type="button" key={s.id} onClick={()=>go(s.id)} aria-pressed={section===s.id}
          data-filled={s.fields.some(key=>draft.persona?.[key]?.trim())||undefined}>{s.title}</button>)}
      </nav>
      <div className="form-scroll" ref={scroll}>
        {temporary&&<p className="field-note persona-warning" role="alert">浏览器不能暂存草稿，返回前请先导出人设。</p>}
        {resumed&&<div className="persona-resumed"><p>已接续未落印的人设。</p><button type="button" className="quiet" onClick={()=>{
          if(window.confirm('舍弃未落印的草稿，另起一份人设？')){
            setDraft(fresh(options,woman));setTemporary(false);setWritten(false);markModified(false);markResumed(undefined);keepDraft(null);go('identity');
          }
        }}>另起一帖</button></div>}
        <fieldset disabled={busy || !!saved} className="creation-fields">
          {section==='identity'?<>
          <div className="name-line">
            <label htmlFor="traveller">姓名</label>
            <div className="name-input">
              <input className="field" id="traveller" required maxLength={32} autoComplete="off" value={draft.name}
                onChange={e=>update({name:e.target.value})}/>
              <button type="button" className="quiet" aria-label="随机姓名" title="随机姓名" onClick={() => update({name:rollName(options)})}>
                <RefreshCw size={16}/>
              </button>
            </div>
            <button type="button" onClick={roll} className="quiet roll-life"><Dices size={18}/>天机一签</button>
          </div>
          <PersonaFields draft={draft} update={update} fields={page.fields}/>
          <fieldset>
            <legend>入世身份</legend>
            <div className="choice-set origin-options">
              {options.rolePositions.map(r=><button type="button" key={r.id} title={r.description}
                aria-pressed={draft.role === r.id} onClick={() => update({role:r.id})}>{r.allowsCustomLabel?'自选身份':r.nameZh}</button>)}
            </div>
            {role.allowsCustomLabel ? <><input className="field mt-2" aria-label="自定义身份" value={draft.custom} maxLength={40}
              required onChange={e=>update({custom:e.target.value})} placeholder="写下自己的身份，或挑一个再改"/>
              <div className="persona-suggestions">{options.randomPool.customRoleLabels.map(s=><button type="button" key={s}
                aria-pressed={s===draft.custom} onClick={()=>update({custom:s})}>{s}</button>)}</div></>
              : <p className="field-note">{role.tagline}</p>}
          </fieldset>
          {!woman && <div className="solo-location">
            <label>出身地域
              <select className="field" aria-label="出身地域" value={draft.region} onChange={e => {
                const r = options.regions.find(r => r.id === e.target.value)!;
                update({ region: r.id, location:r.defaultLocationId });
              }}>{options.regions.map(r=><option key={r.id} value={r.id}>{r.nameZh}</option>)}</select>
            </label>
            <label>落脚处
              <select className="field" aria-label="落脚处" value={draft.location} onChange={e=>update({location:e.target.value})}>
                {region.locations.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
            </label>
          </div>}
          {regionArcs.length > 0 && <aside className="creation-arcs" aria-label={`${regionName(draft.region)}因果风向`}>
            <div className="creation-arcs-head">
              <strong><Compass size={15}/>{regionName(draft.region)} · 酝酿中的因果风向</strong>
              <small>公开江湖风声 · 开局可循线入局</small>
            </div>
            <ul className="creation-arcs-list">
              {regionArcs.map((arc) => {
                const hook = sanitizeOpeningArcText(arc.acts[0]?.triggerHint || arc.premise);
                const snippet = [...hook].length > 42 ? [...hook].slice(0, 42).join('') + '…' : hook;
                return (
                  <li key={arc.id} className="creation-arc-card">
                    <div className="creation-arc-top">
                      <span>{arc.tone}</span>
                      <em>{arc.relatedCrisisIds.length} 场危机</em>
                    </div>
                    <b>{arc.title}</b>
                    <small>{snippet}</small>
                  </li>
                );
              })}
            </ul>
          </aside>}
          <fieldset className="vow">
            <legend>问心 <span>你为何修仙？</span></legend>
            <div className="choice-set inclinations">
              {inclinations.map(p=><button type="button" key={p.id} data-tone={p.id}
                aria-pressed={draft.polarity===p.id} onClick={()=>update({polarity:p.id,
                  ...(!written && draft.polarity!==p.id ? {obsession:allot(p.id)} : {})})}>
                <strong>{p.title}{draft.polarity===p.id && <Check size={14}/>}</strong><small>{p.note}</small>
              </button>)}
            </div>
            <div className="vow-line">
              <label htmlFor="obsession">心中执念</label>
              <button type="button" className="quiet" onClick={()=>{
                if (written && !window.confirm('用新的一念替换手写内容？')) return;
                setWritten(false);
                update({obsession:allot(draft.polarity ?? 'neutral',draft.obsession)});
              }}><Leaf size={16}/>换一念</button>
            </div>
            <textarea className="field" id="obsession" rows={2} maxLength={300} required placeholder="写下你求仙的缘由"
              value={draft.obsession} onChange={e=>{setWritten(!!e.target.value);update({obsession:e.target.value});}}/>
            <p className="field-note">念起时无分正邪。你选的执念、所走的道途和对人的态度各自独立。</p>
          </fieldset>
          <fieldset>
            <legend>道途</legend>
            <div className="choice-set path-options">
              {options.pathTendencies.map(p=><button type="button" key={p.id} title={pathNotes[p.id]}
                aria-pressed={draft.path === p.id} onClick={() => update({path:p.id})}>{p.nameZh}</button>)}
            </div>
            <p className="field-note">{pathNotes[path.id]}</p>
          </fieldset>
          <PackSelector value={pack} choose={setPack}/>
          </>:<>
          {section==='review'&&<ReviewPersona draft={draft} place={regionName(draft.region)+' · '+(woman?.locationTitle??where?.title??'')}/>}
          {section==='practice'&&<p className="field-note">这些设定会随人物入世。修为与行囊仍按实际经历记载。</p>}
          <PersonaFields draft={draft} update={update} fields={page.fields}/>
          {section==='practice'&&<>
            <label>天赋与特长
              <input className="field" maxLength={240} placeholder="多项可用顿号分开" value={draft.gifts} onChange={e=>update({gifts:e.target.value})}/>
            </label>
            <label>反派立场
              <select className="field" aria-label="反派立场" value={draft.stance ?? ''} onChange={e=>update({stance:e.target.value as NonNullable<Draft['stance']>})}>
                <option value="">暂不设定</option><option value="latent">潜伏</option>
                <option value="hostile">敌对</option><option value="withdrawn">退隐</option>
              </select>
            </label>
          </>}
          {section==='past'&&<label>前世因缘
              <textarea className="field" maxLength={400} rows={2} placeholder="可留空" value={draft.past} onChange={e=>update({past:e.target.value})}/>
            </label>}
          {section==='review'&&<><PackSelector value={pack} choose={setPack}/>
            <button type="button" className="secondary persona-keep" onClick={()=>showPicker(true)}><BookUser size={17}/>存为人设模板</button></>}
          </>}
          <div className="persona-turn">
            <span>{section==='review'?'落印后可在“道果心境”回看。':'其余各页选填，随时可以落印。'}</span>
            <button type="button" className="secondary" onClick={()=>go(next?.id??'identity')}>{next?'继续填 · '+next.title:'回到身份'}<ChevronRight size={16}/></button>
          </div>
        </fieldset>
      </div>
      <footer className="creation-foot">
        {error && <Failure message={error}/>}
        {style === 'llm' && <div className="model-tip"><Sparkles size={17}/>
          {ready === false ? <>请先配置主笔，或选用本地开场。<button className="quiet" type="button" onClick={settings}>模型设置</button></> :
            '即兴开场会调用已配置的模型，可能产生费用。'}</div>}
        <div>
          <div className="form-modes">
            <select aria-label="存档模式" disabled={busy || !!saved} value={mode} onChange={e=>setMode(e.target.value as SaveMode)}>
              <option value="formal">正式档</option><option value="sandbox">沙盒档</option>
            </select>
            <select aria-label="开场方式" disabled={busy} value={style} onChange={e=>{ setError(''); setStyle(e.target.value as OpeningMode); }}>
              <option value="curated">本地开场</option><option value="llm">主笔即兴</option>
            </select>
            {saved && !busy ? <button className="quiet" type="button" onClick={() => enter(saved)}><BookOpen size={17}/>直接读档</button> :
              <small>{pack?PACKS[pack].title+' · ':''}{mode === 'formal' ? '每天可跨一年，04:00 刷新' : '跨年不限次数，可自由拨时'}</small>}
          </div>
          <Action submit disabled={busy || (!saved && style==='llm' && ready===false)}>{busy ? saved ? '落笔中…' : '建档中…' : saved ? '重试开场' : '落印入世'}</Action>
        </div>
      </footer>
    </form>
    {picker&&<TemplateShelf draft={draft} close={()=>showPicker(false)} load={t=>{
      update(applyTemplate(t,draft,woman));setWritten(true);go('review');
    }}/>}
  </main>;
}
