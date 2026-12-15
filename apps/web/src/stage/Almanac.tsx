import { useState } from 'react';
import { NotebookPen, Wind } from 'lucide-react';
import type { YearStatus } from '@wuyu/shared';
import { Panel } from '../ui/index.ts';
import { Catalog, Cases, Draw, Journal, ReadNotice, Studio, WorkTabs, useGuard, type Archive } from '../almanac/index.ts';

const memoryTabs = {days:'每日总结',studio:'上下文工坊'} as const;
const crisisTabs = {active:'活跃',history:'往事',catalog:'危机图鉴',config:'设置与抽签'} as const;
type MemoryTab = keyof typeof memoryTabs;
type CrisisTab = keyof typeof crisisTabs;
type Target = {template?:string;instance?:string};

export function Almanac({initial,archive,status,close,instance}:{
  initial:'days'|'studio'|'crises'; archive:Archive;status:YearStatus|undefined;close:()=>void;
  instance:string;
}) {
  const guard=useGuard();
  const [memory,setMemory]=useState<MemoryTab>(initial==='studio'?'studio':'days');
  const [crisis,setCrisis]=useState<CrisisTab>('active');
  const [target,setTarget]=useState<Target>(instance?{instance}:{});
  const [revision,reset]=useState(0);
  const danger=initial==='crises';
  function go(next:CrisisTab,focus:Target={}) {
    setTarget(focus);setCrisis(next);
  }
  function refresh() {
    reset(n=>n+1);void archive.refreshBranch();
    if(danger)archive.catalog.reload();
  }
  const tabs={guard,archive,refresh};
  const cases={guard,archive,go,target};
  const data=archive.journal.data;
  return <Panel title={danger?'危机态势':'日录与记忆'} icon={danger?<Wind/>:<NotebookPen/>} kind={'edge-panel folio'+(danger?' red-ink':'')}
    width={1090} close={()=>{if(guard.leave())close();}}>
    {danger ? <WorkTabs {...tabs} labels={crisisTabs} value={crisis} select={go}/> :
      <WorkTabs {...tabs} labels={memoryTabs} value={memory} select={setMemory}/>}
    <div className="folio-content" key={archive.key+'-'+revision}>
      {danger ? crisis==='catalog'?<Catalog {...cases}/> : !archive.crises.data?<ReadNotice source={archive.crises}/>
        : crisis==='config'?<Draw guard={guard} archive={archive} open={id=>go('active',{instance:id})}/>
        : <Cases {...cases} key={crisis} history={crisis==='history'}/>
        : !data?<ReadNotice source={archive.journal}/> :
          memory==='days'?<Journal archive={archive} guard={guard} status={status}/>:
            <Studio key={JSON.stringify(data.management.preferences)} archive={archive} guard={guard}/>}
    </div>
  </Panel>;
}
