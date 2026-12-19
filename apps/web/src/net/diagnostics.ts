import { addDiagnostic, DiagnosticEventSchema, type DiagnosticEvent } from '@wuyu/shared';

const key='wuyu.browser-errors.v1';
const limit=60;
let recent:DiagnosticEvent[]|undefined;
function entries(){
  if(recent) return recent;
  try { recent=DiagnosticEventSchema.array().max(limit).parse(JSON.parse(sessionStorage.getItem(key)??'[]')); }
  catch { recent=[]; }
  return recent;
}
export function browserIssue(code:'NETWORK'|'TIMEOUT'|'NO_RESPONSE'|'CLIENT_ERROR'|'STREAM'){
  const rows=entries();
  addDiagnostic(rows,{source:'browser',level:'error',code,action:code==='CLIENT_ERROR'?'页面':code==='STREAM'?'对话':'连接'},Date.now(),limit);
  try { sessionStorage.setItem(key,JSON.stringify(rows)); } catch { /* Available in memory only. */ }
}
export function clearBrowserIssues(){
  recent=[];
  try { sessionStorage.removeItem(key); } catch { /* Only the current page has access. */ }
}
export const browserIssues=()=>entries().slice();
