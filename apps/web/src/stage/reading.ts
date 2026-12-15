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
    karma:'因果',god_mode:'世界设定',ooc:'场外',
  }[result.intent];
  const how = {allow:'已记录', soften:'待续',reject:'未成'}[result.verdict];
  return '因果记录 · ' + what + ' · ' + how;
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

export function editions(nodes:TreeNode[], head:TreeNode|undefined) {
  if(!head || head.role!=='narrator' || !head.parentId || head.sealed) return [];
  return nodes.filter(n=>n.role==='narrator' && n.parentId===head.parentId && !n.hidden && !n.sealed)
    .sort((a,b)=>(a.swipeIndex??0)-(b.swipeIndex??0)||a.createdAt.localeCompare(b.createdAt));
}

// Collapse linear runs, never fork points. A very long path stays iterative and bounded.
export function branchGraph(nodes:TreeNode[], current:TreeNode[]) {
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const line=new Set(current.map(n=>n.id));
  const children=new Map<string,TreeNode[]>();
  for(const n of nodes)if(n.parentId){
    const siblings=children.get(n.parentId)??[];
    siblings.push(n);
    children.set(n.parentId,siblings);
  }
  const shown=new Set<string>();
  function trace(start:TreeNode) {
    const chain:TreeNode[]=[start];
    const seen=new Set([start.id]);
    for(let next=children.get(start.id);next?.length===1;next=children.get(chain.at(-1)!.id)){
      const child=next[0]!;
      if(seen.has(child.id))break;
      seen.add(child.id);
      chain.push(child);
    }
    const tip=chain.at(-1)!;
    shown.add(start.id);shown.add(tip.id);
    return {start,tip,span:chain.length,selected:line.has(start.id)};
  }
  const forks=[...children].flatMap(([id,rows])=>rows.length<2?[]:[{
    id,root:byId.get(id),paths:rows.map(trace),
  }]).reverse();
  const other=branchChoices(nodes,current).filter(n=>!shown.has(n.id));
  return {forks,other};
}

// Node IDs and turn IDs are different. The tree contains no historical turn ID.
export function readInspections(saveId:string) {
  try {
    const rows:unknown=JSON.parse(sessionStorage.getItem('wuyu.inspections.'+saveId) ?? '[]');
    if(Array.isArray(rows))return new Map<string,string>(rows.filter(pair=>Array.isArray(pair) && pair.length===2
      && pair.every(v=>typeof v==='string' && v.length>0)).slice(-80));
  } catch { /* No access to tab storage. */ }
  return new Map<string,string>();
}

export function years(path:TreeNode[]) {
  const grouped:{year:number;entries:TreeNode[];sealed:boolean}[]=[];
  for(const chapter of chapters(path)) {
    const year=Math.floor(chapter.index/4)+1;
    let block=grouped.at(-1);
    if(block?.year!==year){block={year,entries:[],sealed:true};grouped.push(block);}
    block.entries.unshift(...chapter.entries);
    block.sealed &&= chapter.sealed;
  }
  return grouped;
}
