import { useEffect, useState } from 'react';
import { LoreIdSchema, type LoreGetResponse, type PublicCrisisTemplate } from '@wuyu/shared';
import { request } from '../net/index.ts';

export function linkTitle(id:string, entry:LoreGetResponse, group:'person'|'faction') {
  const permitted=entry.profiles==='*'||entry.profiles?.split(',').includes('narrator');
  const valid=group==='person'?['npc_core','npc_archetype','canon_fig']:['sect_force','canon_fac'];
  return entry.id===id && entry.status==='canon' && permitted && valid.includes(entry.category) ? entry.title : undefined;
}

// Request only references on the selected public template. Discard all but the published name.
export function Links({template}: {template:PublicCrisisTemplate}) {
  const [titles,setTitles]=useState<Map<string,string>>();
  const [partial,setPartial]=useState(false);
  const [attempt,retry]=useState(0);
  const {villainNpcIds:people,factionIds:factions} = template;
  useEffect(()=>{
    const ctl=new AbortController();
    const {signal}=ctl;
    const ids=[...new Set([...people,...factions])];
    setTitles(undefined);
    setPartial(false);
    void (async()=>{
      const labels = new Map<string,string>();
      let missed=false;
      for(let offset=0;offset<ids.length && !signal.aborted;offset+=3) {
        await Promise.all(ids.slice(offset,offset+3).map(async id=>{
          if(!LoreIdSchema.safeParse(id).success){missed=true;return;}
          try {
            const entry=await request<LoreGetResponse>('/api/lore/'+encodeURIComponent(id),{signal});
            const title=linkTitle(id,entry,people.includes(id)?'person':'faction');
            if(title)labels.set(id,title);else missed=true;
          } catch {missed=true;}
        }));
      }
      if(!signal.aborted){setTitles(labels);setPartial(missed);}
    })();
    return ()=>ctl.abort();
  },[people,factions,attempt]);
  if(!people.length && !factions.length)return null;
  const list=(ids:string[])=>titles?ids.map(id=>titles.get(id) ?? '暂无公开名录').join('、'):'查阅中…';
  return <div className="crisis-links">
    {people.length>0 && <p><b>牵涉人物</b>{list(people)}</p>}
    {factions.length>0 && <p><b>关联势力</b>{list(factions)}</p>}
    {partial && <button className="quiet" onClick={()=>retry(n=>n+1)}>重查缺失的名称</button>}
  </div>;
}
