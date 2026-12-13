import { useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { ArrowLeft, BookOpen, ChevronDown, Dices, Feather, Leaf, MapPin, RefreshCw, Sparkles } from 'lucide-react';
import type {
  OpeningHeroineOption, OpeningMode, OpeningOptionsResponse, SaveCreateRequest, SaveCreateResponse, SaveMode, SaveOpeningResponse,
} from '@wuyu/shared';
import { portrait, sceneArt } from '../art/index.ts';
import { Action, Failure, failureText, regionName, remember } from '../ui/index.ts';
import { request } from '../net/index.ts';
import { allot, describe, fresh, needsOpening, rollName, sample, type Draft } from './choices.ts';
import './creation.css';

interface Props {
  woman: OpeningHeroineOption | null;
  options: OpeningOptionsResponse;
  ready: boolean | null;
  enter: (id: string, first?: SaveOpeningResponse) => void;
  back: () => void;
  settings: () => void;
  onBusy: (v:boolean) => void;
  busy: boolean;
}

export function Creation({woman,options,ready,enter,back,settings,busy,onBusy}: Props) {
  const [draft, setDraft] = useState<Draft>(() => fresh(options,woman));
  const [mode,setMode] = useState<SaveMode>('formal');
  const [style,setStyle] = useState<OpeningMode>('curated');
  const [error,setError] = useState('');
  const [saved,setSaved] = useState('');
  const inFlight = useRef<AbortController | null>(null);
  useLayoutEffect(()=>()=>inFlight.current?.abort(),[]);
  const region = options.regions.find(r => r.id === draft.region)!;
  const where = region.locations.find(l => l.id === draft.location);
  const role = options.rolePositions.find(r => r.id === draft.role)!;
  const path = options.pathTendencies.find(p => p.id === draft.path)!;
  const painting = woman && portrait(woman.id);
  const bg = painting?.src ?? sceneArt(draft.location,draft.region);

  function update(patch: Partial<Draft>) {
    setDraft(d => ({...d,...patch}));
    setError('');
  }
  function roll() {
    const role = sample(options.rolePositions).id;
    const path = sample(options.pathTendencies).id;
    update({role, path, name:rollName(options), custom:sample(options.randomPool.customRoleLabels),
      obsession:allot(options,draft.region,role,path)});
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    if (!draft.name.trim()) return setError('请写下姓名。');
    if (draft.role === 'custom' && !draft.custom.trim()) return setError('请写下你的身份。');
    if (!draft.obsession.trim()) return setError('请写下一件放不下的事。');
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
        };
        const created = await request<SaveCreateResponse>('/api/saves',{method:'POST',body,signal});
        signal.throwIfAborted();
        id = created.saveId;
        setSaved(id);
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
      inFlight.current = null;
      if (!signal.aborted) onBusy(false);
    }
  }
  return <main className="creation">
    <div className="creation-visual" style={{'--focal':(painting?.x ?? 50) + '%'} as CSSProperties}>
      <img alt="" src={bg} key={bg}/>
      <div className="creation-caption">
        <div><MapPin size={17}/>{regionName(draft.region)} · {woman?.locationTitle ?? where?.title}</div>
        <h1>{woman ? '初见' + woman.title : '独自入世'}</h1>
        <p>{woman?.publicHook ?? where?.summary}</p>
      </div>
    </div>
    <form className="scroll-form" onSubmit={e=>void submit(e)}>
      <div className="form-head">
        <button className="quiet" type="button" onClick={back} disabled={busy}><ArrowLeft size={18}/>返回</button>
        <h2>入世帖</h2>
        <button type="button" disabled={busy || !!saved} onClick={roll} className="quiet"><Dices size={19}/>天机一签</button>
      </div>
      <div className="form-scroll">
        <fieldset disabled={busy || !!saved} className="creation-fields">
          <div className="name-line">
            <label htmlFor="traveller">姓名</label>
            <div className="name-input">
              <input className="field" id="traveller" required maxLength={32} autoComplete="off" value={draft.name}
                onChange={e=>update({name:e.target.value})}/>
              <button type="button" className="quiet" aria-label="随机姓名" title="随机姓名" onClick={() => update({name:rollName(options)})}>
                <RefreshCw size={16}/>
              </button>
            </div>
          </div>
          {!woman && <div className="solo-location">
            <label>出身地域
              <select className="field" value={draft.region} onChange={e => {
                const r = options.regions.find(r => r.id === e.target.value)!;
                update({ region: r.id, location:r.defaultLocationId });
              }}>{options.regions.map(r=><option key={r.id} value={r.id}>{r.nameZh}</option>)}</select>
            </label>
            <label>落脚处
              <select className="field" value={draft.location} onChange={e=>update({location:e.target.value})}>
                {region.locations.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
            </label>
          </div>}
          <fieldset>
            <legend>来处</legend>
            <div className="choice-set origin-options">
              {options.rolePositions.map(r=><button type="button" key={r.id} title={r.description}
                aria-pressed={draft.role === r.id} onClick={() => update({role:r.id})}>{r.nameZh}</button>)}
            </div>
            {role.allowsCustomLabel ? <input className="field mt-2" aria-label="自定义身份" value={draft.custom} maxLength={40}
              required onChange={e=>update({custom:e.target.value})} placeholder={options.randomPool.customRoleLabels[0]}/>
              : <p className="field-note">{role.tagline}</p>}
          </fieldset>
          <fieldset>
            <legend>道途</legend>
            <div className="choice-set path-options">
              {options.pathTendencies.map(p=><button type="button" key={p.id} title={p.description}
                aria-pressed={draft.path === p.id} onClick={() => update({path:p.id})}>{p.nameZh}</button>)}
            </div>
            <p className="field-note">{path.motto}</p>
          </fieldset>
          <div>
            <div className="flex items-center justify-between gap-2 mb-1"><label htmlFor="obsession">心中执念</label>
              <button type="button" className="quiet" onClick={() => {
                const preferred = options.sampleObsessions.filter(p => p.text !== draft.obsession && (!p.region || p.region === draft.region));
                update({ obsession: sample(preferred.length ? preferred : options.sampleObsessions).text });
              }}><Leaf size={16}/>换一念</button>
            </div>
            <textarea className="field" id="obsession" rows={2} maxLength={300} required placeholder="有什么事，让你舍不得放下？"
              value={draft.obsession} onChange={e=>update({obsession:e.target.value})}/>
          </div>
          <details className="creation-more">
            <summary><Feather size={17}/>灵根与天赋、前世因缘<ChevronDown size={16}/></summary>
            <label>灵根与天赋
              <input className="field" maxLength={240} placeholder="多项可用顿号分开" value={draft.gifts} onChange={e=>update({gifts:e.target.value})}/>
            </label>
            <label>前世因缘
              <textarea className="field" maxLength={400} rows={2} placeholder="可留空" value={draft.past} onChange={e=>update({past:e.target.value})}/>
            </label>
          </details>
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
              <small>{mode === 'formal' ? '每日一季，凌晨四时解锁' : '可在渡季页拨动时间'}</small>}
          </div>
          <Action submit disabled={busy || (!saved && style==='llm' && ready===false)}>{busy ? saved ? '落笔中…' : '建档中…' : saved ? '重试开场' : '落印入世'}</Action>
        </div>
      </footer>
    </form>
  </main>;
}
