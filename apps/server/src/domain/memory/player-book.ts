import { z } from 'zod';
import { PLAYER_BOOK_ID, PlayerEventSchema, PlayerFactSchema, PlayerQuoteSchema, type PlayerBook } from '@wuyu/shared';
import type { DbReader } from '../../infra/db/read/index.ts';

export const PlayerPageSchema=z.strictObject({
  version:z.literal(1), revision:z.int().nonnegative(), facts:z.array(PlayerFactSchema),
  supplement:z.string().max(1000),highlights:z.array(PlayerQuoteSchema).max(6),events:z.array(PlayerEventSchema),
});
export function readPlayerPage(db:DbReader){
  const row=db.get('SELECT title,summary_compact,content_core,body_json FROM dynamic_lore WHERE id=?',PLAYER_BOOK_ID);
  if(!row)return;
  const page=PlayerPageSchema.safeParse(JSON.parse(String(row.body_json)));
  if(!page.success)return;
  return {title:String(row.title),summary:String(row.summary_compact),content:String(row.content_core),page:page.data};
}
type PlayerPath=readonly {id:string;parentId:string|null;hidden:boolean;contentRevision?:number;taint:string|null}[];
export function playerWorldbook(db:DbReader,path:PlayerPath,enabled:boolean,automatic:boolean):PlayerBook|undefined {
  const record=readPlayerPage(db);
  const headNodeId=path.at(-1)?.id;
  if(!record||!headNodeId)return;
  const {page:{events,...page},content,title,summary}=record;
  const recent:PlayerBook['recent']=[];
  if(events.length){
    // Resolve the evidence on the currently selected path. A late job, edit, hidden
    // parent or sibling reply can never carry an anecdote into a different branch.
    const byNode=new Map(events.map(e=>[e.nodeId,e]));
    for(let i=path.length-1;i>0&&recent.length<12;i--){
      const row=path[i]!,note=byNode.get(row.id);
      if(!note||row.hidden||row.taint||path[i-1]!.hidden||row.parentId!==path[i-1]!.id)continue;
      const revision=row.contentRevision??1;
      // Visibility toggles increment the revision too. Re-check the exact original
      // sentence on restore. Edited replies must always be re-read by the scribe.
      if(note.revision===revision||db.get(`SELECT 1 FROM nodes WHERE id=? AND edited=0 AND hidden=0
          AND content_revision=? AND instr(content_canon,?)>0`,row.id,revision,note.quote)){
        recent.push({...note,revision});
      }
    }
    recent.reverse();
  }
  return {id:PLAYER_BOOK_ID,title,pinned:true,headNodeId,content,summary,enabled,automatic,revision:page.revision,
    facts:page.facts,supplement:page.supplement,highlights:page.highlights,recent};
}
