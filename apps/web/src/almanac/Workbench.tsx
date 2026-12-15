import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpenText, ChevronLeft, RefreshCw, X } from 'lucide-react';
import { Busy, Failure } from '../ui/index.ts';
import type { Archive } from './useArchive.ts';
import './workbench.css';

export type EditGuard = {dirty:(v:boolean)=>void; leave:()=>boolean};

export function useGuard(): EditGuard {
  const [changed,setChanged]=useState(false);
  useEffect(()=>{
    if(!changed) return;
    function prevent(event:BeforeUnloadEvent) {event.preventDefault();event.returnValue=true;}
    window.addEventListener('beforeunload',prevent);
    return ()=>window.removeEventListener('beforeunload',prevent);
  },[changed]);
  return {
    dirty:setChanged,
    leave(){
      if(changed && !window.confirm('这页还有未保存的改动，确定放弃吗？')) return false;
      setChanged(false);
      return true;
    },
  };
}

export function WorkTabs<T extends string>({labels,value,select,guard,archive,refresh}:{
  labels:Record<T,string>;value:T;select:(page:T)=>void;guard:EditGuard;archive:Archive;refresh:()=>void;
}) {
  return <>
    <nav className="folio-tabs" aria-label="切换卷页">
      {(Object.keys(labels) as T[]).map(key=><button key={key} aria-pressed={key===value} onClick={()=>{
        if(key===value || !guard.leave())return;
        archive.notify(undefined);
        select(key);
      }}>{labels[key]}</button>)}
      <button className="folio-reload" title="重新读取" aria-label="重新读取" disabled={!!archive.action}
        onClick={()=>{if(guard.leave()){archive.notify(undefined);refresh();}}}><RefreshCw size={17}/></button>
    </nav>
    {archive.action ? <div className="folio-flash" role="status"><RefreshCw className="animate-spin" size={16}/>{archive.action}</div>
      : archive.message ? <div className="folio-flash" role={archive.message.error?'alert':'status'}>
        {archive.message.text}
        <button aria-label="关闭提示" type="button" onClick={()=>archive.notify(undefined)}><X size={16}/></button>
      </div> : archive.blocked && <div className="folio-flash" role="status">等存档同步完毕，即可在这里修改。</div>}
  </>;
}

export function ReadNotice({source}: {source:{loading:boolean;error?:string|undefined;reload:()=>void}}) {
  return source.error?<Failure message={source.error} retry={source.reload}/>:<Busy>查阅卷宗</Busy>;
}

export function Empty({children}: {children:ReactNode}) {
  return <div className="folio-empty"><BookOpenText size={34} aria-hidden="true"/>{children}</div>;
}

export function Split({rail,children,detail,back,label}:{
  rail:ReactNode;children:ReactNode;detail:boolean;back:()=>void;label:string;
}) {
  const page=useRef<HTMLDivElement>(null);
  const index=useRef<HTMLElement>(null);
  const opened=useRef(false);
  useLayoutEffect(()=>{
    if(!window.matchMedia('(max-width:800px)').matches)return;
    if(detail)page.current?.querySelector('button')?.focus({preventScroll:true});
    else if(opened.current){
      const selected=index.current?.querySelector<HTMLElement>('.folio-list button[aria-pressed=true]');
      (selected ?? index.current?.querySelector<HTMLElement>('.folio-new,.folio-picks button'))?.focus();
    }
    opened.current=detail;
  },[detail]);
  return <div className="folio-split" data-detail={detail}>
    <aside ref={index} className="folio-index" aria-label={label}>{rail}</aside>
    <div className="folio-page" ref={page} key={detail?'detail':'index'}>
      <button className="folio-back" onClick={back}><ChevronLeft size={16}/>返回{label}</button>
      {children}
    </div>
  </div>;
}
