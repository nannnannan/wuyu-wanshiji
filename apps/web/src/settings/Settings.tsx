import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleAlert, Compass, LoaderCircle, Network, RefreshCw, SlidersHorizontal, Waypoints } from 'lucide-react';
import type { Catalog, Guard } from './logic.ts';
import { loadCatalog } from './network.ts';
import { Channels } from './Channels.tsx';
import { Assignment } from './Assignment.tsx';
import { Runtime } from './Runtime.tsx';
import { ScrollText } from 'lucide-react';
import { Diagnostics } from './Diagnostics.tsx';
import './settings.css';

const pages = [
  { id: 'channels', title: '模型通道', icon: Waypoints },
  { id: 'roles', title: '角色分派', icon: Network },
  { id: 'services', title: '检索服务', icon: Compass },
  { id: 'runtime', title: '运行参数', icon: SlidersHorizontal },
  { id: 'log', title: '报错日志', icon: ScrollText },
] as const;

type Page = typeof pages[number]['id'];
interface Props {
  onClose: () => void;
  onSaved: () => void;
  onGuardChange?: (status: Guard) => void;
}

export interface PaneProps {
  data: Catalog;
  dirty: boolean;
  change: (dirty: boolean) => void;
  run: (action: string, work: (signal:AbortSignal) => Promise<string>) => void;
  saved: (data: Catalog | null) => void;
  navigate: (page: Page) => void;
}

const messageOf = (error: unknown) => error instanceof Error ? error.message : '无法读取设置，请检查本机服务。';

export function Settings({ onSaved, onGuardChange }: Props) {
  const [data, setData] = useState<Catalog | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState<Page>('channels');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{ error: boolean; message: string } | null>(null);
  const inFlight = useRef<AbortController|null>(null);
  useLayoutEffect(()=>()=>{inFlight.current?.abort();},[]);

  useEffect(() => {
    const controller = new AbortController();
    loadCatalog(controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result);
    }, error => {
      if (!controller.signal.aborted) setNotice({ error: true, message: messageOf(error) });
    });
    return () => controller.abort();
  }, [refresh]);

  const guard: Guard = busy ? 'saving' : dirty ? 'dirty' : 'clean';
  useLayoutEffect(() => {
    onGuardChange?.(guard);
  }, [onGuardChange, guard]);
  useEffect(() => {
    if (guard === 'clean') return;
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [guard]);

  function change(pending: boolean) {
    setDirty(pending);
    setNotice(null);
  }

  function navigate(dest?: Page) {
    if (dest === page || inFlight.current) return;
    if (dirty && !window.confirm('这一页还有未保存的设置，确定放弃吗？')) return;
    change(false);
    if (dest) setPage(dest);
    else {
      setData(null);
      setRefresh(n => n + 1);
    }
  }

  async function run(action: string, work: (signal:AbortSignal) => Promise<string>) {
    if (inFlight.current) return;
    const controller=inFlight.current=new AbortController();
    setBusy(action);
    setNotice(null);
    try {
      const message=await work(controller.signal);
      controller.signal.throwIfAborted();
      setNotice({error:false,message});
    } catch (error) {
      setNotice({ error: true, message: controller.signal.aborted
        ? '已停止等待。已发出的请求可能仍会生效，请重新读取设置后核对。' : messageOf(error) });
    } finally {
      setBusy('');
      inFlight.current = null;
    }
  }

  function saved(result: Catalog | null) {
    setData(result);
    setDirty(false);
    onSaved();
  }

  if (!data) {
    if(page==='log') return <div className="model-settings"><button className="quiet" type="button" onClick={()=>setPage('channels')}>返回设置</button><Diagnostics/></div>;
    return <div className="model-settings ms-loading" role={notice?.error ? 'alert' : 'status'}>
      {notice ? <><CircleAlert /><span>{notice.message}</span>
        <button className="secondary" type="button" onClick={() => navigate()}>重新读取</button>
        <button className="quiet" type="button" onClick={()=>navigate('log')}>报错日志</button></>
        : <><LoaderCircle className="ms-spin" />正在读取本机设置…</>}
    </div>;
  }

  const props: PaneProps = { data, dirty, change, run, saved, navigate };
  return <div className="model-settings">
    <nav aria-label="模型设置分类" className="ms-tabs">
      {pages.map(({ id, title, icon: Icon }) => <button key={id} type="button" aria-label={title} aria-pressed={page === id}
        onClick={() => navigate(id)} disabled={!!busy}>
        <Icon size={18} aria-hidden /><span className="ms-full-label">{title}</span>
        <span className="ms-short-label">{({channels:'通道',roles:'分派',services:'检索',runtime:'参数',log:'日志'})[id]}</span>
      </button>)}
      <button className="ms-refresh" type="button" title="重新读取设置" aria-label="重新读取设置" disabled={!!busy}
        onClick={() => navigate()}><RefreshCw size={16} aria-hidden /></button>
    </nav>
    {(busy || notice) && <div className="ms-note" role={notice?.error ? 'alert' : 'status'}>
      {busy ? <LoaderCircle size={17} className="ms-spin" /> : notice?.error ? <CircleAlert size={17} /> : <CheckCircle2 size={17} />}
      <span>{busy || notice?.message}</span>
      {busy && <button type="button" className="quiet" onClick={()=>inFlight.current?.abort()}>停止等待</button>}
    </div>}
    <fieldset disabled={!!busy} className="ms-page" key={page} aria-label={pages.find(item => item.id === page)?.title}>
      {page === 'log' ? <Diagnostics /> : page === 'channels' ? <Channels {...props} /> : page === 'runtime' ? <Runtime {...props} />
        : <Assignment {...props} services={page === 'services'} />}
    </fieldset>
  </div>;
}
