import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { OpeningOptionsResponseSchema } from '@wuyu/shared';
import { ArrowLeft, BookOpen, ChevronRight, Map as MapIcon, RefreshCw, Settings2 } from 'lucide-react';
import type { OpeningOptionsResponse, RoleRoutingResponse, SaveOpeningResponse, SaveSummary, StateResponse } from '@wuyu/shared';
import { Creation, Encounter } from '../opening/index.ts';
import { Brand, Busy, Failure, failureText, localTime, Panel, SoundPanel, Tools, useSound } from '../ui/index.ts';
import type { Tool } from '../ui/index.ts';
import { ApiFailure, request } from '../net/index.ts';
import type { SettingsGuard } from '../settings/index.ts';

const Atlas = lazy(async () => ({ default: (await import('../atlas/index.ts')).Atlas }));
const Stage = lazy(async () => ({ default: (await import('../stage/index.ts')).Stage }));
const Settings = lazy(async () => ({ default: (await import('../settings/index.ts')).Settings }));

// A tab left open across a rebuild can briefly reference a file from the previous build.
export class AppBoundary extends Component<{children:ReactNode}, {failed:boolean}> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    if (!this.state.failed) return this.props.children;
    return <main className="first-load"><div className="cold-start">
      <p role="alert">界面没有正常打开。重新载入后，请先查看存档里的最新一段。</p>
      <button className="primary" onClick={()=>window.location.reload()}>重新载入</button>
    </div></main>;
  }
}

function Saves({ open, close, current }: {open: (id:string) => void; close: () => void; current: string}) {
  const [saves, setSaves] = useState<SaveSummary[]>();
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    setError('');
    void request<SaveSummary[]>('/api/saves', {signal:ac.signal})
      .then(list => setSaves([...list].sort((a,b) => b.createdAt.localeCompare(a.createdAt))))
      .catch(e => { if (!ac.signal.aborted) setError(failureText(e)); });
    return () => ac.abort();
  }, [revision]);
  return <Panel title="存档" icon={<BookOpen/>} close={close}
    suffix={<button className="quiet" title="刷新存档" aria-label="刷新存档" onClick={() => refresh(x=>x+1)}><RefreshCw size={17}/></button>}>
    {error ? <Failure message={error} retry={() => refresh(x=>x+1)}/> : !saves ? <Busy>正在读取存档</Busy> :
      saves.length ? <ul className="save-menu">{saves.map(s => <li key={s.saveId}>
        <button onClick={() => s.saveId === current ? close() : open(s.saveId)}>
          <span className="save-mark">{s.mode === 'formal' ? '正式' : '沙盒'}</span>
          <div><strong>{s.name}</strong><small>建于 {localTime(s.createdAt)}</small></div>
          {s.saveId === current ? <span>当前</span> : <ChevronRight size={18}/>}
        </button>
      </li>)}</ul> : <div className="empty-saves"><p>还没有存档。选好初见之人，也可以独自入世。</p>
        <button className="secondary" onClick={close}><ArrowLeft size={17}/>返回</button></div>}
  </Panel>;
}

function fromHash() {
  return new URLSearchParams(window.location.hash.slice(1)).get('save') ?? '';
}

export function App() {
  const [options, setOptions] = useState<OpeningOptionsResponse>();
  const [error, setError] = useState('');
  const [attempt, reload] = useState(0);
  const [connecting, setConnecting] = useState(false);
  const [modelReady, setModelReady] = useState<boolean | null>(null);
  const [panel, show] = useState<Tool | null>(null);
  const [heroine, setHeroine] = useState('');
  const [saveId, setSaveId] = useState(fromHash);
  const [alone, setAlone] = useState<boolean | null>(null);
  const [creating, setCreating] = useState(false);
  const [opening, setOpening] = useState<SaveOpeningResponse>();
  const [world, setWorld] = useState<StateResponse | null>(null);
  const guard = useRef<SettingsGuard>('clean');
  const focus = options?.heroines.find(h=>h.id === heroine) ?? options?.heroines.find(h=>h.featured) ?? options?.heroines[0] ?? null;
  const sound = useSound(world?.scene.region ?? focus?.region ?? 'dongcang',world?.clock.season ?? 0);

  const requestNumber = useRef(0);
  const checkModel = useCallback(() => {
    const call = ++requestNumber.current;
    void request<RoleRoutingResponse>('/api/settings/role-routing').then(response => {
      if (call !== requestNumber.current) return;
      setModelReady(Boolean(response.roles.find(r => r.role === 'narrator')?.effective));
    }).catch(() => { if (call === requestNumber.current) setModelReady(null); });
  }, []);
  useEffect(() => {
    window.addEventListener('focus',checkModel);
    return ()=>window.removeEventListener('focus',checkModel);
  }, [checkModel]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    let tries = 0;
    setError('');
    setConnecting(false);
    // Vite can start before the local server has finished indexing a large world.
    // Only retry this read. Never automatically repeat an opening or a turn.
    async function connect() {
      try {
        const data = await request<unknown>('/api/opening/options', { signal });
        if (signal.aborted) return;
        const result = OpeningOptionsResponseSchema.safeParse(data);
        if (!result.success) {
          setError('开场资料与当前版本不符，请检查本地服务。');
          return;
        }
        setOptions(result.data);
        setConnecting(false);
        checkModel();
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof ApiFailure && ['NO_RESPONSE','NETWORK','UNAVAILABLE'].includes(e.code) && ++tries <= 12) {
          setConnecting(true);
          timer = window.setTimeout(() => void connect(), Math.min(4000,1000*tries));
        } else setError(failureText(e));
      }
    }
    void connect();
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [attempt,checkModel]);

  useEffect(() => {
    function navigate() {
      setSaveId(fromHash());
      setCreating(false);
      setAlone(null);
      setWorld(null);
      setOpening(undefined);
      window.scrollTo(0,0);
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);

  function enter(id:string, first?:SaveOpeningResponse) {
    const url = window.location.pathname + window.location.search + (id ? '#save=' + encodeURIComponent(id) : '');
    window.history.pushState(null,'',url);
    setSaveId(id);
    setOpening(first);
    if (first) sound.accent();
    setWorld(null);
    setAlone(null);
    show(null);
    window.scrollTo(0,0);
  }
  function close() {
    if (panel === 'settings') {
      if (guard.current === 'saving') return;
      if (guard.current === 'dirty' && !window.confirm('还有未保存的设置，确定放弃吗？')) return;
      guard.current = 'clean';
      checkModel();
    }
    show(null);
  }
  function waiting() {
    return error ? <Failure message={error + ' 可在项目目录运行 pnpm dev。'} retry={() => reload(x => x + 1)}/> : connecting ?
      <div className="cold-start"><Busy>正在连接本地服务</Busy>
        <p>初次打开世界库需要一点时间。服务就绪后会自动进入。</p>
        <button className="secondary" onClick={()=>reload(x=>x+1)}>立即重试</button>
      </div> : <Busy>展开画卷</Busy>;
  }
  return <>
    {saveId && options ?
      <Suspense fallback={<main className="first-load"><Busy>重展旧卷</Busy></main>}>
        <Stage key={saveId} saveId={saveId} options={options} opening={opening} modelReady={modelReady}
          publish={setWorld} home={()=>enter('')} show={show} sound={sound}/>
      </Suspense> :
    <div className="entrance">
      <header className="game-header"><Brand home={alone !== null && !creating ? () => setAlone(null) : undefined}/>
        {!creating && <Tools show={show} playing={sound.playing}/>}
      </header>
      {!options ? <main className="first-load">{waiting()}</main> :
        alone !== null ? <Creation options={options} woman={alone ? null : focus} ready={modelReady} enter={enter}
          back={() => setAlone(null)} settings={() => show('settings')} busy={creating} onBusy={setCreating}/> :
        <Encounter options={options} focus={focus} choose={h=>setHeroine(h.id)} start={solo=>{ setAlone(solo); window.scrollTo(0,0); }}/>}
    </div>}
    {panel === 'saves' && <Saves close={close} current={saveId} open={enter}/>}
    {panel === 'sound' && <SoundPanel sound={sound} close={close}/>}
    {panel === 'atlas' && <Panel title="五域舆图" icon={<MapIcon/>} kind="edge-panel" close={close} width={1180}>
      {options ? <Suspense fallback={<Busy>展开舆图</Busy>}><Atlas options={options} scene={world?.scene} realm={world?.player.realm}/></Suspense> : waiting()}
    </Panel>}
    {panel === 'settings' && <Panel title="模型设置" icon={<Settings2/>} kind="edge-panel" close={close} width={1100}>
      <Suspense fallback={<Busy>打开设置</Busy>}>
        <Settings onClose={close} onSaved={checkModel} onGuardChange={state => {guard.current = state;}}/>
      </Suspense>
    </Panel>}
  </>;
}
