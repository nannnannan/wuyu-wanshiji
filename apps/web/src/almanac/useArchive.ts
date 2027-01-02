import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ApiError, SaveDetail } from '@wuyu/shared';
import { draftSlot } from './memory.ts';
import type { EditGuard } from './Workbench.tsx';
import { ApiFailure } from '../net/index.ts';
import { failureText } from '../ui/index.ts';
import { archiveApi, readCatalog, type ArchiveApi, type JournalData } from './gateway.ts';

type ReadState<T> = {scope:string; data?:T; error?:string; loading:boolean};

// Never paint another branch's records while requests for the new head are in flight.
export function useRead<T>(scope:string, fetcher:(signal:AbortSignal)=>Promise<T>) {
  const [requestNo,inc]=useState(0);
  const [snapshot,set]=useState<ReadState<T>>({scope:'',loading:false});
  const reload=useCallback(()=>inc(n=>n+1),[]);
  useEffect(()=>{
    if(!scope) { set({scope,loading:false}); return; }
    const ctl = new AbortController();
    set(old=>old.scope===scope && old.data ? {scope,data:old.data,loading:true} : {scope,loading:true});
    void fetcher(ctl.signal).then(data=>{
      if(!ctl.signal.aborted) set({scope,data,loading:false});
    }).catch(error=>{
      if(!ctl.signal.aborted) set({scope,error:failureText(error),loading:false});
    });
    return ()=>ctl.abort();
  },[scope,fetcher,requestNo]);
  const current:ReadState<T> = scope===snapshot.scope ? snapshot : {scope,loading:!!scope};
  return {...current,reload};
}

export type Notice = {text:string; error?:boolean};
type Command = (api:ArchiveApi, signal:AbortSignal)=>Promise<string>;

export function useArchive(saveId:string, detail:SaveDetail|null, panels:{journal:boolean;catalog:boolean},
  blocked:boolean, resync:()=>Promise<boolean>) {
  const api=useMemo(()=>archiveApi(saveId),[saveId]);
  const key=detail?.activeHead ? JSON.stringify([saveId,detail.activeHead,detail.clock?.seasonIndex]) : '';
  const crises=useRead(key,api.crises);
  const storyArcs=useRead(panels.journal?key:'',api.storyArcs);
  const head=detail?.activeHead ?? '';
  const loadJournal=useCallback(async(signal:AbortSignal)=>{
    const data=await api.journal(signal);
    if(data.management.headNodeId!==head)throw new Error('其他页面已经切换分支，请刷新存档状态。');
    return data;
  },[api,head]);
  const journal=useRead(panels.journal?key:'',loadJournal);
  const catalog=useRead(panels.catalog?saveId:'',readCatalog);
  const [message,setMessage]=useState<Notice>();
  const [action,setAction]=useState('');
  const dirty=useRef(false);
  const comparing=useRef<AbortController|null>(null);
  const [comparison,setComparison]=useState<JournalData>();
  const [newer,setNewer]=useState(false);
  const [latest,setLatest]=useState<ApiError['latest']>();
  const markDirty=useCallback((value:boolean)=>{dirty.current=value;},[]);
  const clearComparison=useCallback(()=>{
    comparing.current?.abort();
    setNewer(false);setLatest(undefined);setComparison(undefined);
  },[]);
  const pending=useRef<AbortController|null>(null);
  useLayoutEffect(()=>{
    setMessage(undefined);
    setAction('');
    clearComparison();
    return ()=>{pending.current?.abort();pending.current=null;comparing.current?.abort();dirty.current=false;};
  },[key,clearComparison]);
  useEffect(()=>{
    if(!panels.journal)return;
    const changed=(event:Event)=>{
      const detail=(event as CustomEvent<{saveId:string;headNodeId:string}>).detail;
      if(detail.saveId!==saveId)return;
      if(dirty.current || head!==detail.headNodeId) {
        setNewer(true);setComparison(undefined);
      } else if(!pending.current)journal.reload();
    };
    window.addEventListener('wuyu:summary_updated',changed);
    return ()=>window.removeEventListener('wuyu:summary_updated',changed);
  },[panels.journal,saveId,head,journal.reload]);

  async function compare() {
    comparing.current?.abort();
    const ctrl=comparing.current=new AbortController();
    try {
      const data=await api.journal(ctrl.signal);
      if(ctrl.signal.aborted)return;
      if(data.management.headNodeId!==head) {
        setMessage({error:true,text:'其他页面已切换分支。草稿仍保存在原分支，本次没有写入。'});
        return;
      }
      setComparison(data);setNewer(true);setLatest(undefined);
    } catch(error) {
      if(!ctrl.signal.aborted)setMessage({error:true,text:failureText(error)});
    }
  }

  const reload=useCallback(()=>{
    journal.reload();
    crises.reload();
    storyArcs.reload();
  },[journal.reload,crises.reload,storyArcs.reload]);
  async function run(title:string, command:Command) {
    if(pending.current || blocked || !detail) return false;
    const ctrl=pending.current=new AbortController();
    const {signal}=ctrl;
    setMessage(undefined);
    setAction(title);
    let submitted=false;
    try {
      // A second tab may have changed branches without our event stream noticing.
      const latest=await api.detail(signal);
      signal.throwIfAborted();
      if(latest.saveId!==saveId || latest.activeHead!==detail.activeHead ||
          latest.clock?.seasonIndex!==detail.clock?.seasonIndex) {
        setNewer(true);
        throw new Error('存档已在别处切换分支或年份，本次没有写入。请在原分支核对手稿。');
      }
      submitted=true;
      const text=await command(api,signal);
      if(signal.aborted) return false;
      clearComparison();
      setMessage({text});
      reload();
      return true;
    } catch(error) {
      if(signal.aborted) return false;
      if(error instanceof ApiFailure && error.status===409 && error.latest){
        setLatest(error.latest);
        setNewer(true);
        setMessage({error:true,text:'另一页已有更新，本次没有写入。本页草稿仍在，请刷新对照。'});
        return false;
      }
      const uncertain=submitted && error instanceof ApiFailure && (!error.status || error.status>=500 || error.code==='NO_RESPONSE');
      setMessage({text:failureText(error)+(uncertain?' 写入结果尚未确认，请先重新读取。':''),error:true});
      return false;
    } finally {
      if(pending.current===ctrl){pending.current=null;setAction('');}
    }
  }
  async function refreshBranch() {
    const synced=await resync();
    if(!synced){
      setMessage({text:'未能核对当前分支。请等存档同步后再试。',error:true});
      return;
    }
    clearComparison();
    reload();
  }
  return {key,saveId,head,api,journal,newer,latest,comparison,markDirty,compare,clearComparison,crises,storyArcs,catalog,action,blocked:blocked || !!action,refreshBranch,
    message,notify:setMessage,run,reload};
}

export type Archive = ReturnType<typeof useArchive>;

export function useArchiveDraft<T extends object>(archive:Archive,guard:EditGuard,id:string,revision:number,initial:T,
  validate?:(draft:T)=>boolean) {
  const {saveId,head}=archive;
  const [saved]=useState(()=>{
    const previous=draftSlot(saveId,head,id,revision,initial).read();
    return previous && (!validate || validate(previous.value)) ? previous : undefined;
  });
  const [draft,setDraft]=useState(saved?.value ?? initial);
  const [version,setVersion]=useState(saved?.version ?? revision);
  const [storageError,warn]=useState(false);
  const store=useMemo(()=>draftSlot(saveId,head,id,version,initial),[saveId,head,id,version,revision]);
  const dirty=Object.keys(initial).some(k=>{
    const key=k as keyof T;
    return draft[key]!==initial[key] && (typeof initial[key]!=='object' || JSON.stringify(draft[key])!==JSON.stringify(initial[key]));
  });
  useLayoutEffect(()=>{
    if(dirty)warn(!store.save(draft));
    else store.clear();
    guard.dirty(dirty,store.clear);
    return ()=>guard.dirty(false);
  },[store,dirty,draft,guard.dirty]);
  function done() {
    store.clear();
    guard.dirty(false);
  }
  function accept(version:number) {
    if(!window.confirm('已对照新版？下次保存将把你改动的字段写入这一版。'))return false;
    store.clear();
    setVersion(version);
    return true;
  }
  return {draft,setDraft,dirty,version,storageError,done,accept,restored:saved?.version};
}
