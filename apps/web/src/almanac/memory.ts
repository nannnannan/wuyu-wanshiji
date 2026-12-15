import type { ContextPreferences, ContextUsage, DailySummary, DailySummaryPatch, DailySummaryQuery, SaveCrisis } from '@wuyu/shared';
import { DailySummaryPatchSchema } from '@wuyu/shared';

export const summaryKinds = {
  all:'全部', active:'可取用', pinned:'置顶', muted:'静音', archived:'归档',
} as const;
export type SummaryFilter = NonNullable<DailySummaryQuery['status']>;
export const methods = { deterministic:'离线整理', llm:'模型精炼', manual:'亲笔修订' } as const;
export const activeDay = (s:DailySummary) => s.includedInContext && !s.archived;

// Both sets of preferences are flat, save-wide objects. Only write fields the player touched.
export function checkedChanges<T extends object>(prior:T,next:T,current:T):Partial<T> {
  const patch:Partial<T>={};
  for(const key of Object.keys(prior) as (keyof T)[]){
    if(prior[key]===next[key])continue;
    if(prior[key]!==current[key])throw new Error('这项设置已在别处更改。请重新读取后再修改。');
    patch[key]=next[key];
  }
  if(!Object.keys(patch).length)throw new Error('没有需要保存的改动。');
  return patch;
}

export function filterDays(rows:DailySummary[], status:SummaryFilter, search:string) {
  const q = search.normalize('NFKC').trim().toLocaleLowerCase();
  return rows.filter(s=>(status==='all' || (status==='active' ? activeDay(s)
    : status==='muted' ? !s.includedInContext : s[status]))
    && (!q || [s.title,s.summaryText,s.realDayKey,'第'+s.gameYear+'年'].some(v=>v.normalize('NFKC').toLocaleLowerCase().includes(q))));
}

export type DayForm = Pick<DailySummary, 'title'|'summaryText'|'priority'|'pinned'|'archived'|'includedInContext'>;

export function dayForm(s:DailySummary): DayForm {
  const {title,summaryText,priority,pinned,archived,includedInContext} = s;
  return {title,summaryText,priority,pinned,archived,includedInContext};
}

// Sending an unchanged title or body would incorrectly mark an automatic draft as handwritten.
export function dayChanges(s:DailySummary, form:DayForm): DailySummaryPatch {
  const normalized = {...form,title:form.title.trim(),summaryText:form.summaryText.trim()};
  const changed = (Object.keys(dayForm(s)) as (keyof DayForm)[]).filter(k=>normalized[k]!==s[k]);
  const patch = Object.fromEntries(changed.map(k=>[k,normalized[k]]));
  const parsed = DailySummaryPatchSchema.safeParse(patch);
  if(!parsed.success) throw new Error(changed.length?'请检查日录标题、正文和优先级。':'没有需要保存的改动。');
  return parsed.data;
}

type Slot = keyof ContextUsage;
export type Excerpt = { id:string; title:string; text:string; chars:number; truncated:boolean };
export type Preview = Record<Slot,ContextUsage[Slot] & { pieces:Excerpt[] }>;

// Match the public management preview, including each label, collapsed spaces and trailing LF.
// The service is still authoritative after save. The Inspector reports the actual model window.
function fit(limit:number, rows:{id:string;title:string;line:string}[]) {
  const pieces:Excerpt[] = [];
  let usedChars = 0;
  for(const {id,title,line} of rows) {
    const room = limit - usedChars;
    if(room<12) break;
    const chars = [...line.replace(/\s+/gu,' ').trim()];
    const truncated = chars.length > room-1;
    const text = (truncated ? chars.slice(0,room-2).join('')+'…' : chars.join(''))+'\n';
    const size = [...text].length;
    usedChars += size;
    pieces.push({id,title,text,chars:size,truncated});
  }
  return {pieces,ids:pieces.map(p=>p.id),usedChars,budgetChars:limit};
}

export function previewContext(prefs:ContextPreferences, days:DailySummary[], active:SaveCrisis[]): Preview {
  const sorted = days.filter(activeDay).sort((a,b)=>Number(b.pinned)-Number(a.pinned) || b.priority-a.priority
    || b.realDayKey.localeCompare(a.realDayKey) || b.gameYear-a.gameYear || b.updatedAt.localeCompare(a.updatedAt));
  return {
    dailySummaries:fit(prefs.dailySummariesEnabled ? prefs.dailySummaryBudget : 0,
      sorted.slice(0,prefs.maxDailySummaries).map(s=>({id:s.id,title:s.title,line:'【日录·'+s.title+'】'+s.summaryText}))),
    crises:fit(prefs.crisisBudget,active.map(c=>{
      const response = c.events.findLast(e=>e.response!==null)?.response;
      return {id:c.id,title:c.title,line:'【危机·'+c.title+'】'+c.publicText+(response?' 应对：'+response:'')};
    })),
  };
}

export function sameUsage(a:ContextUsage[Slot], b:ContextUsage[Slot]) {
  return a.usedChars===b.usedChars && a.budgetChars===b.budgetChars &&
    a.ids.length===b.ids.length && a.ids.every((id,i)=>id===b.ids[i]);
}

export function exclusion(s:DailySummary, prefs:ContextPreferences, chosen:ContextUsage['dailySummaries']) {
  if(s.archived) return '已归档';
  if(!s.includedInContext) return '已静音';
  if(!prefs.dailySummariesEnabled) return '取用已关';
  if(chosen.ids.includes(s.id)) return '预计带入';
  return chosen.ids.length>=prefs.maxDailySummaries ? '超出条数' : '字数不足';
}
