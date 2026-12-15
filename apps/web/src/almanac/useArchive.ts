import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SaveDetail } from '@wuyu/shared';
import { ApiFailure } from '../net/index.ts';
import { failureText } from '../ui/index.ts';
import { archiveApi, readCatalog, type ArchiveApi } from './gateway.ts';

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
  const journal=useRead(panels.journal?key:'',api.journal);
  const catalog=useRead(panels.catalog?saveId:'',readCatalog);
  const [message,setMessage]=useState<Notice>();
  const [action,setAction]=useState('');
  const pending=useRef<AbortController|null>(null);
  useLayoutEffect(()=>{
    setMessage(undefined);
    setAction('');
    return ()=>{pending.current?.abort();pending.current=null;};
  },[key]);

  const reload=useCallback(()=>{
    journal.reload();
    crises.reload();
  },[journal.reload,crises.reload]);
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
        throw new Error('存档已在别处切换分支或年份，本次没有写入。请先复制手稿，再重新读取。');
      }
      submitted=true;
      const text=await command(api,signal);
      if(signal.aborted) return false;
      setMessage({text});
      reload();
      return true;
    } catch(error) {
      if(signal.aborted) return false;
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
    reload();
  }
  return {key,api,journal,crises,catalog,action,blocked:blocked || !!action,refreshBranch,
    message,notify:setMessage,run,reload};
}

export type Archive = ReturnType<typeof useArchive>;
