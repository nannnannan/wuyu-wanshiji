import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCopy, Download, RefreshCw, Trash2 } from 'lucide-react';
import { DIAGNOSTIC_GUIDE, DiagnosticLogSchema, ROLE_SPECS, type DiagnosticEvent, type DiagnosticLog } from '@wuyu/shared';
import { browserIssues, clearBrowserIssues, request } from '../net/index.ts';
import './diagnostics.css';

const sources = {api:'本机接口',model:'模型',story:'剧情',browser:'页面'};
const stamp = new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const who = (item:DiagnosticEvent) => [sources[item.source],item.action,item.role&&ROLE_SPECS[item.role].nameZh].filter(Boolean).join(' · ');
const http=(item:DiagnosticEvent)=>[item.upstreamStatus&&'上游 HTTP '+item.upstreamStatus,
  item.status&&(item.source==='api'?'本机 HTTP ':'上游 HTTP ')+item.status].filter(Boolean).join(' · ');
export function describeLog(item:DiagnosticEvent){
  const [label,advice]=DIAGNOSTIC_GUIDE[item.code];
  return [item.lastAt,who(item),item.level==='warning'?'提醒':'错误',label,item.code,http(item),
    item.durationMs!==undefined ? item.durationMs+' ms' : '',item.count+' 次',advice].filter(Boolean).join(' / ');
}
function download(items:DiagnosticEvent[]){
  const url=URL.createObjectURL(new Blob([items.map(describeLog).join('\n')],{type:'text/plain;charset=utf-8'}));
  const link=document.createElement('a');
  link.download='五域万世纪-报错日志-'+new Date().toISOString().slice(0,10)+'.txt';
  link.href=url;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}

export function Diagnostics(){
  const [log,setLog]=useState<DiagnosticLog|null>(null);
  const [local,setLocal]=useState(browserIssues);
  const [source,setSource]=useState('');
  const [onlyErrors,setOnlyErrors]=useState(false);
  const [status,setStatus]=useState('');
  const [copied,setCopied]=useState('');
  const [busy,setBusy]=useState(false);
  const running=useRef<AbortController|null>(null);
  const read=useCallback(async (clear=false)=>{
    running.current?.abort();
    const ctrl=running.current=new AbortController();
    setBusy(true); setStatus('');setCopied('');
    try {
      if(clear){
        await request('/api/diagnostics',{method:'DELETE',signal:ctrl.signal});
        ctrl.signal.throwIfAborted();
        clearBrowserIssues(); setLog(null);
      }
      const next=DiagnosticLogSchema.parse(await request('/api/diagnostics',{signal:ctrl.signal}));
      if(!ctrl.signal.aborted)setLog(next);
    } catch {
      if(!ctrl.signal.aborted)setStatus(clear ? '清空结果未确认，请刷新核对。' : '本机日志暂时读不到。页面记录仍可查看。');
    } finally {
      if(!ctrl.signal.aborted){setLocal(browserIssues());setBusy(false);}
    }
  },[]);
  useEffect(()=>{void read();return ()=>running.current?.abort();},[read]);
  const entries=[...local,...log?.entries??[]].sort((a,b)=>b.lastAt.localeCompare(a.lastAt));
  const filtered=entries.filter(item=>(!source||item.source===source)&&(!onlyErrors||item.level==='error'));
  return <section className="ms-scroll diagnostic-log" aria-busy={busy}>
    <header className="ms-head">
      <div><h3>报错日志</h3><p>{log?.persistent===false?'日志文件不可用，当前仅在内存保留。':
        '本机各存档共用，保留最近 '+(log?.capacity??250)+' 组。页面错误仅限本标签页。'}</p>
        <p>不记录密钥、提示词或对话。30 秒内连续同类报错合并显示。</p></div>
      <button type="button" className="secondary" disabled={busy} onClick={()=>void read()}><RefreshCw size={16}/>刷新</button>
    </header>
    <div className="log-toolbar">
      <select aria-label="日志来源" className="field" value={source} onChange={e=>setSource(e.target.value)}>
        <option value="">全部来源</option>{Object.entries(sources).map(([id,label])=><option value={id} key={id}>{label}</option>)}
      </select>
      <label className="ms-check"><input type="checkbox" checked={onlyErrors} onChange={e=>setOnlyErrors(e.target.checked)}/> 只看错误</label>
      <button className="quiet" type="button" disabled={!filtered.length} onClick={()=>download(filtered)}><Download size={16}/>导出所见</button>
      <button className="quiet ms-danger" type="button" disabled={busy||!entries.length} onClick={()=>{
        if(window.confirm('清空本机全部报错和本页记录？存档与对话会保留。'))void read(true);
      }}><Trash2 size={16}/>清空全部</button>
    </div>
    {status && <p className="ms-warning" role="alert">{status}</p>}
    {!filtered.length&&<div className="log-empty" role="status"><CheckCircle2 size={27}/>{busy?'正在读取…':entries.length?'没有符合筛选条件的记录':log?'暂无报错记录':'本页暂无记录'}</div>}
    <ol>{filtered.map((item,index)=>{
      const [label,advice]=DIAGNOSTIC_GUIDE[item.code];
      const key=item.lastAt+index;
      return <li key={key} data-level={item.level}>
        <div className="log-meta"><time dateTime={item.lastAt} title={item.at}>{stamp.format(new Date(item.lastAt))}</time>
          <span>{who(item)}</span><strong>{item.level==='error'?'错误':'提醒'}{item.count>1&&' × '+item.count}</strong></div>
        <div><h4><AlertTriangle size={16}/>{label}</h4><p>{advice}</p>
          <small>{[item.code,http(item),item.durationMs!==undefined&&item.durationMs+' 毫秒'].filter(Boolean).join(' · ')}</small></div>
        <button className="quiet" type="button" aria-label={'复制此条日志 '+label} onClick={async ()=>{
          try { await navigator.clipboard.writeText(describeLog(item)); setCopied(key); }
          catch { setStatus('无法访问剪贴板，可用“导出所见”保存。'); }
        }}><ClipboardCopy size={15}/>{copied===key?'已复制':'复制'}</button>
      </li>;
    })}</ol>
  </section>;
}
