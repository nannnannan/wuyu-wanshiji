import { PLAYER_BOOK_ID, formatPublicPlayerPersona, playerFacts, PlayerInkSchema, publicPlayerDetail, verifyPlayerHighlights,
  type CharacterDraft, type PlayerInk } from '@wuyu/shared';
import { readPlayerPage } from '../../memory/index.ts';
import type { StateDb } from './index.ts';

const short=(value:string)=>[...value].slice(0,120).join('');
export function ensurePlayerBook(db:StateDb,draft:CharacterDraft,root:string) {
  const background=formatPublicPlayerPersona(draft);
  if(!background&&!draft.customRoleLabel&&!(draft.rolePosition&&draft.pathTendency))return;
  const facts=playerFacts(draft);
  const name=publicPlayerDetail(draft.name)||'旅人';
  const title='玩家人设 · '+name;
  const core=facts.filter(f=>['姓名','入世身份','入世道途','入世时执念'].includes(f.label)).map(f=>f.label+'「'+f.value+'」').join('，');
  const content=[core,background].filter(Boolean).join('\n');
  const page={version:1,revision:0,facts,supplement:'',highlights:[],events:[]};
  db.run(`INSERT OR IGNORE INTO dynamic_lore
    (id,category,title,region,summary_compact,content_core,keys_json,promoted,created_node,created_season_index,importance,activation,body_json)
    VALUES (?,'canon_fig',?,?,?,?, '[]',0,?,0,'S','bound',?)`,PLAYER_BOOK_ID,title,draft.originRegion,short(core||title),content,root,JSON.stringify(page));
}

// The page contains the immutable character. The scribe may select verbatim highlights and
// one public sentence from a completed reply. It cannot edit the player, grants or equipment.
export function writePlayerPage(db:StateDb,request:{supplement:string}|{ink:PlayerInk;source?:{
  nodeId:string;revision:number;answer:string;name:string;
}}){
  const record=readPlayerPage(db);
  if(!record)return false;
  const {page}=record;
  const before=JSON.stringify(page);
  let summary=record.summary;
  if('supplement' in request){
    page.supplement=publicPlayerDetail(request.supplement);
  }else{
    const ink=PlayerInkSchema.parse(request.ink);
    const verified=verifyPlayerHighlights(page.facts,ink.highlights);
    // A background extraction never replaces a hand-triggered selection.
    if(verified.length&&(!request.source||!page.highlights.length)){
      page.highlights=verified;
      const lines=verified.map(h=>h.field+'「'+h.quote+'」');
      summary='';
      for(const line of lines){
        const next=summary?summary+'，'+line:line;
        if([...next].length<=120)summary=next;
      }
      summary||=verified[0]!.quote;
    }
    const source=request.source;
    const quote=ink.event;
    if(source&&quote&&quote.length>=4&&publicPlayerDetail(quote)
      &&source.answer.split(/(?<=[。！？!?])|\n+/u).some(s=>s.trim()===quote)
      &&(quote.includes(source.name)||quote.includes('你')||quote.includes('主角'))
      &&!/(?:听说|如果|倘若|打算|传闻|梦里|准备|也许|或许|[?？])/u.test(quote)){
      page.events=page.events.filter(e=>e.nodeId!==source.nodeId);
      page.events.push({nodeId:source.nodeId,revision:source.revision,quote});
    }
  }
  if(before===JSON.stringify(page))return false;
  page.revision++;
  db.run('UPDATE dynamic_lore SET summary_compact=?, body_json=? WHERE id=?',summary,JSON.stringify(page),PLAYER_BOOK_ID);
  return true;
}
