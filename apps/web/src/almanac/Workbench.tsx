import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpenText, ChevronLeft, RefreshCw, X } from 'lucide-react';
import { Busy, Failure } from '../ui/index.ts';
import type { Archive } from './useArchive.ts';
import './workbench.css';

export const memoryTabs = {days:'日录总结',studio:'记忆工坊',cast:'人物与关系',arcs:'山海脉络',tasks:'后台任务',lore:'动态词条'} as const;
export type EditGuard = {changed:boolean; dirty:(v:boolean,discard?:()=>void)=>void; leave:()=>boolean};

export function useGuard(markDirty:(v:boolean)=>void): EditGuard {
  const discard=useRef<(()=>void)|undefined>(undefined);
  const dirty=useCallback((value:boolean,clear?:()=>void)=>{
    discard.current=clear;
    setChanged(value);
    markDirty(value);
  },[markDirty]);
  useLayoutEffect(()=>()=>markDirty(false),[markDirty]);
  const [changed,setChanged]=useState(false);
  useEffect(()=>{
    if(!changed) return;
    function prevent(event:BeforeUnloadEvent) {event.preventDefault();event.returnValue=true;}
    window.addEventListener('beforeunload',prevent);
    return ()=>window.removeEventListener('beforeunload',prevent);
  },[changed]);
  return {
    changed,dirty,
    leave(){
      if(changed && !window.confirm('这页还有未保存的改动，确定放弃吗？')) return false;
      if(changed)discard.current?.();
      dirty(false);
      return true;
    },
  };
}

export function WorkTabs<T extends string>({labels,value,select,guard,archive,refresh}:{
  labels:Record<T,string>;value:T;select:(page:T)=>void;guard:EditGuard;archive:Archive;refresh:()=>void;
}) {
  return <>
    <nav className="folio-tabs" aria-label="切换卷页">
      {(Object.keys(labels) as T[]).map(key=><button key={key} aria-pressed={key===value} disabled={!!archive.action} onClick={()=>{
        if(key===value || archive.action || !guard.leave())return;
        archive.notify(undefined);archive.clearComparison();
        select(key);
      }}>{labels[key]}</button>)}
      <button className="folio-reload" title="重新读取" aria-label="重新读取" disabled={!!archive.action}
        onClick={()=>{if(guard.changed && archive.journal.data){void archive.compare();return;}
          if(guard.leave()){archive.notify(undefined);refresh();}}}><RefreshCw size={17}/></button>
    </nav>
    <ArchiveNotices archive={archive} guard={guard} refresh={refresh}/>
  </>;
}

export function ArchiveNotices({archive,guard,refresh}:{archive:Archive;guard:EditGuard;refresh:()=>void}) {
  return <>
    {archive.newer && archive.journal.data && <div className="folio-flash" role="status">
      <span>{guard.changed?'已有服务端更新，草稿已保留。':'日录或偏好有更新。'}</span>
      <button type="button" disabled={!!archive.action} onClick={()=>guard.changed ? void archive.compare() : refresh()}>
        {guard.changed?'刷新对照':'读取新版'}</button>
    </div>}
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
