import type { ContextPreferences, ContextUsage, DailySummary, DailySummaryQuery, SaveCrisis } from '@wuyu/shared';
import { activeSummary, DayChangesSchema, isBlankDay, previewEntries } from '@wuyu/shared';

export const summaryKinds = {
  all:'全部', active:'可取用', pinned:'置顶', muted:'静音', archived:'归档',
} as const;
export type SummaryFilter = NonNullable<DailySummaryQuery['status']>;
export const methods = { deterministic:'离线整理', llm:'模型精炼', manual:'亲笔修订' } as const;
export const activeDay = activeSummary;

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

// Exact keys protect parallel branch/revision editors. A pointer lets a remount find an older unsaved draft for comparison.
export function draftSlot<T extends object>(saveId: string, head: string, id: string, revision: number, initial: T) {
  const key = (version: number) => 'wuyu.manuscript.' + JSON.stringify([saveId, head, id, version]);
  const pointer = 'wuyu.manuscript.latest.' + JSON.stringify([saveId, head, id]);
  const current = () => Number(sessionStorage.getItem(pointer) ?? revision);
  return {
    read() {
      try {
        const version = current();
        const value: unknown = JSON.parse(sessionStorage.getItem(key(version)) ?? 'null');
        if (id==='preferences' && value && typeof value==='object' && !('schedule' in value) && 'schedule' in initial) {
          Object.assign(value,{schedule:initial.schedule});
        }
        if (!value || typeof value !== 'object' || !Number.isSafeInteger(version)
          || !Object.keys(initial).every(k => typeof (value as T)[k as keyof T] === typeof initial[k as keyof T])) return;
        return { value: value as T, version };
      } catch { return; }
    },
    save(value: T) {
      try {
        sessionStorage.setItem(key(revision), JSON.stringify(value));
        sessionStorage.setItem(pointer, String(revision));
        return true;
      } catch { return false; }
    },
    clear() {
      try {
        sessionStorage.removeItem(key(revision));
        if (current() === revision) sessionStorage.removeItem(pointer);
      } catch { /* Storage unavailable. The open editor still owns its in-memory form. */ }
    },
  };
}

export type DayForm = Pick<DailySummary, 'title'|'summaryText'|'priority'|'pinned'|'archived'|'includedInContext'>;

export function dayForm(s:DailySummary): DayForm {
  const {title,summaryText,priority,pinned,archived,includedInContext} = s;
  return {title,summaryText,priority,pinned,archived,includedInContext};
}

// Sending an unchanged title or body would incorrectly mark an automatic draft as handwritten.
export function dayChanges(s:DailySummary, form:DayForm) {
  const normalized = {...form,title:form.title.trim(),summaryText:form.summaryText.trim()};
  const changed = (Object.keys(dayForm(s)) as (keyof DayForm)[]).filter(k=>normalized[k]!==s[k]);
  const patch = Object.fromEntries(changed.map(k=>[k,normalized[k]]));
  const parsed = DayChangesSchema.safeParse(patch);
  if(!parsed.success || !changed.length) throw new Error(changed.length?'请检查日录标题、正文和优先级。':'没有需要保存的改动。');
  return parsed.data;
}

type Slot = keyof ContextUsage;
export type Preview = ReturnType<typeof previewEntries>;

export function previewContext(prefs:ContextPreferences, days:DailySummary[], active:SaveCrisis[]): Preview {
  return previewEntries(prefs, days, active.map(c=>({ ...c, response:c.events.findLast(e=>e.response!==null)?.response ?? null })));
}

export function sameUsage(a:ContextUsage[Slot], b:ContextUsage[Slot]) {
  return a.usedChars===b.usedChars && a.budgetChars===b.budgetChars &&
    a.ids.length===b.ids.length && a.ids.every((id,i)=>id===b.ids[i] && a.versions?.[i]===b.versions?.[i]);
}

export function exclusion(s:DailySummary, prefs:ContextPreferences, chosen:ContextUsage['dailySummaries']) {
  if(s.stale) return '需重整';
  if(isBlankDay(s)) return '空白卷';
  if(s.archived) return '已归档';
  if(!s.includedInContext) return '已静音';
  if(!prefs.dailySummariesEnabled) return '取用已关';
  if(chosen.ids.includes(s.id)) return '预计带入';
  return chosen.ids.length>=prefs.maxDailySummaries ? '超出条数' : '字数不足';
}
