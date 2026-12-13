import type { OpeningOptionsResponse, SaveOpeningResponse, TreeNode, VerdictSummary } from '@wuyu/shared';
import { recall, remember } from '../ui/index.ts';

type Hint = {nodeId:string; replies:string[]; heroine:string};
export function openingHint(id:string, opening?:SaveOpeningResponse) {
  if (opening?.saveId === id) {
    return {nodeId: opening.nodeId, replies: opening.suggestedReplies ?? [], heroine:opening.heroineId ?? ''};
  }
  return recall<Hint>('opening.' + id, {nodeId:'',replies:[],heroine:''}, (v):v is Hint => {
    const h = v as Partial<Hint> | null;
    return typeof h?.nodeId === 'string' && typeof h.heroine === 'string' && Array.isArray(h.replies)
      && h.replies.every(s => typeof s === 'string');
  });
}

export type Bookmark = { nodeId:string; name:string };
export function bookmarks(id:string) {
  return recall<Bookmark[]>('marks.' + id, [], (v):v is Bookmark[] =>
    Array.isArray(v) && v.every(m => typeof m?.nodeId === 'string' && typeof m.name === 'string'));
}
export function recordMark(id:string, nodeId:string, name:string) {
  return remember('marks.' + id, [{nodeId,name},...bookmarks(id)]);
}

export function speaker(options:OpeningOptionsResponse, id:string) {
  const name = options.heroines.find(h => h.id===id)?.title ??
    options.regions.flatMap(r=>r.locations).flatMap(l=>l.featuredNpcs).find(n=>n.id===id)?.title;
  return name ?? (/[\u3400-\u9fff]/u.test(id) ? id : '道友');
}

export function verdictLabel(result: VerdictSummary | null) {
  if (!result || result.verdict === 'not_needed') return '';
  const what = {
    daily:'日常',time_skip:'时日',realm_claim:'境界',item_claim:'物品',duel:'切磋',
    karma:'因果',god_mode:'越界之举',ooc:'出戏之言',
  }[result.intent];
  const how = {allow:'准许', soften:'酌情调整',reject:'未准'}[result.verdict];
  return '天道裁定 · ' + what + ' · ' + how;
}

export type Chapter = { index:number; sealed:boolean; entries:TreeNode[] };

// A season write ends with two system notes: a seal on the old season and the new starting point.
// The seal carries no player text and must not draw a second heading for the old season.
export function visibleNotes(path:TreeNode[]) {
  return path.filter((n,i) => !n.hidden && (n.role!=='system_note' || n.content.trim() ||
    (n.parentId && n.seasonIndex !== path[i-1]?.seasonIndex)));
}

export function chapters(path:TreeNode[]) {
  const list:Chapter[] = [];
  for (const row of path) {
    let chapter = list.at(-1);
    if (!chapter || chapter.index !== row.seasonIndex) {
      chapter = {index:row.seasonIndex, sealed:row.sealed,entries:[]};
      list.push(chapter);
    }
    if (!row.hidden && row.content.trim()) chapter.entries.push(row);
  }
  return list.reverse();
}

export function branchChoices(nodes:TreeNode[], current:TreeNode[]) {
  const children = new Map<string, number>();
  const visible = new Set(current.map(n=>n.id));
  for (const n of nodes) if (n.parentId) children.set(n.parentId, (children.get(n.parentId) ?? 0) + 1);
  return nodes.filter(n => !visible.has(n.id) && (!children.has(n.id) ||
    (!!n.parentId && (children.get(n.parentId) ?? 0)>1))).reverse();
}
