import { useEffect, useState, type ReactNode, type CSSProperties } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowRight, BookOpen, Map as MapIcon, Maximize, Minimize, Music2, Settings2, VolumeOff, X } from 'lucide-react';
import { portrait } from '../art/index.ts';

export type Tool = 'settings' | 'atlas' | 'saves' | 'sound';

export function Blossom({ className = '' }: {className?: string}) {
  return <svg viewBox="0 0 48 48" className={className} width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4">
    {[0, 72, 144, 216, 288].map(a => <g key={a} transform={'rotate(' + a + ' 24 24)'}>
      <path d="M24 20 C17 16 14 7 20 5 Q23 4 24 1 Q25 4 28 5 C34 7 31 16 24 20Z"/>
      <path d="M24 18L24 11" /><circle cx="24" cy="10" r="1" fill="currentColor"/>
    </g>)}
    <circle cx="24" cy="24" r="4" fill="currentColor"/>
  </svg>;
}

export function LandscapeMark() {
  return <svg width="40" height="25" viewBox="0 0 55 32" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="36" cy="8" r="5" strokeWidth="1.25" />
    <path d="M2 25c7-1 11-9 15-12l3 2 6-10 6 9 2-1 4 6m-27 6c5-1 8-4 12-8l3 3 3-2 4 4m-6 4c6-1 10-3 15-10 4 3 5 8 11 9M9 29h37M23 26l3-3" />
  </svg>;
}

export function Brand({ home }: {home?: (() => void) | undefined}) {
  const mark = <><span>五域万世纪</span><img alt="" src="/seal.svg" width="21" height="21"/></>;
  return home
    ? <button className="brand" onClick={home} title="返回" aria-label="五域万世纪，返回">{mark}</button>
    : <div className="brand">{mark}</div>;
}

export function Medallion({ id, name, src, lazy = false }: {
  id: string; name: string; src?: string | undefined; lazy?: boolean;
}) {
  const art = portrait(id);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const url = [art?.small,art?.src,src].find((item):item is string=>!!item && !unavailable.includes(item));
  const painting=art && (url===art.src || url===art.small);
  const style = art ? { '--face-x': art.x + '%', '--face-y': art.y + '%' } as CSSProperties : undefined;
  return <span aria-hidden="true" className="medallion" style={style}>
    {url
      ? <img key={url} alt="" onError={() => setUnavailable(old=>[...old,url])} loading={lazy ? 'lazy' : 'eager'} decoding="async"
          className={painting ? (art.custom ? 'custom-face' : 'painted-face') : 'view-face'} src={url} />
      : <span className="surname">{name.slice(0, 1)}</span>}
    {!painting && url && <span className="surname on-picture">{name.slice(0, 1)}</span>}
  </span>;
}

export function IconButton({ label, children, onClick, active = false, disabled = false, className = '' }: {
  label: string; children: ReactNode; onClick: () => void; active?: boolean; disabled?: boolean; className?: string;
}) {
  return <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick}
    className={'icon-button ' + className + (active ? ' is-active' : '')}>
    {children}
  </button>;
}

export function Tools({ show, playing, compact = false, cover = false }: {
  show: (id: Tool) => void; playing: boolean; compact?: boolean; cover?: boolean;
}) {
  const [full, setFull] = useState(false);
  const [hint, setHint] = useState('');
  useEffect(() => {
    const sync = () => setFull(Boolean(document.fullscreenElement));
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  useEffect(() => {
    if (!hint) return;
    const t = window.setTimeout(() => setHint(''), 3600);
    return () => window.clearTimeout(t);
  }, [hint]);
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { setHint('当前窗口不支持全屏。'); }
  }
  return <nav className="top-tools" aria-label="游戏菜单">
    {!compact && <button className="tool-text" onClick={() => show('atlas')}><MapIcon/><span>五域舆图</span></button>}
    {!cover && <button className="tool-text" onClick={() => show('saves')}><BookOpen/><span>存档</span></button>}
    <IconButton label={playing ? '乐音设置，正在播放' : '乐音设置'} active={playing} onClick={() => show('sound')}>
      {playing ? <Music2/> : <VolumeOff/>}
    </IconButton>
    <IconButton label="模型设置" onClick={() => show('settings')}><Settings2/></IconButton>
    {document.fullscreenEnabled && <IconButton className="full-button" label={full ? '退出全屏' : '全屏'} onClick={() => void fullscreen()}>
      {full ? <Minimize/> : <Maximize/>}
    </IconButton>}
    {hint && <span className="tool-hint" role="status">{hint}</span>}
  </nav>;
}

// A map link can replace one dialog with another in the same render. Remember the
// original button even when the intermediate link disappears with the first portal.
const origins=new WeakMap<Element,HTMLElement>();
function opener() {
  const active=document.activeElement;
  const parent=active?.closest('[role="dialog"]');
  const origin=parent && origins.get(parent);
  return origin || (active instanceof HTMLElement && active!==document.body ? active : null);
}

export function Panel({ title, children, close, kind = '', width = 680, icon, suffix }: {
  title: string; children: ReactNode; close: () => void; kind?: string; width?: number; icon?: ReactNode; suffix?: ReactNode;
}) {
  const [returnFocus] = useState(opener);
  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="panel-dim" />
      <Dialog.Content className={'panel ' + kind} style={{ '--panel-width': width + 'px' } as CSSProperties}
        ref={element=>{if(element && returnFocus)origins.set(element,returnFocus);}}
        aria-describedby={undefined}
        onCloseAutoFocus={event => {
          if(document.querySelector('.panel[role="dialog"][data-state="open"]')) {
            event.preventDefault();
            return;
          }
          if (returnFocus?.isConnected && !returnFocus.matches(':disabled')) {
            event.preventDefault();
            returnFocus.focus({preventScroll:true});
          } else {
            const fallback=document.querySelector<HTMLElement>('.register-button,.page-place,.title-page .lacquer,.form-head button');
            if(fallback){event.preventDefault();fallback.focus({preventScroll:true});}
          }
        }}>
        <header className="panel-top">
          {icon ?? <Blossom/>}
          <Dialog.Title>{title}</Dialog.Title>
          {suffix}
          <Dialog.Close asChild><button aria-label="关闭" type="button" className="icon-button close-panel"><X/></button></Dialog.Close>
        </header>
        <div className="panel-body">{children}</div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function Action({ children, onClick, submit = false, disabled = false }: {
  children: ReactNode; onClick?: (() => void) | undefined; submit?: boolean; disabled?: boolean;
}) {
  return <button type={submit ? 'submit' : 'button'} className="lacquer" onClick={onClick} disabled={disabled}>
    <svg className="lacquer-ornament" width="24" height="24" viewBox="0 0 30 30" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
      <path d="M15 25Q3 24 2 12q9 1 13 13Q19 13 28 12q-1 12-13 13ZM15 23Q5 13 15 3q10 10 0 20Z"/>
      <path d="M15 25V11M6 13 5 7l6 4m13 2 1-6-6 4"/>
    </svg>
    <span>{children}</span><ArrowRight size={19}/>
  </button>;
}

export function Busy({ children }: { children: ReactNode }) {
  return <div role="status" className="busy"><Blossom/>{children}</div>;
}

export function Failure({ message, retry }: {message: string; retry?: (() => void) | undefined}) {
  return <div className="failure" role="alert"><span>{message}</span>
    {retry && <button type="button" className="secondary" onClick={retry}>重试</button>}</div>;
}
