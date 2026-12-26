import { useState } from 'react';
import { NotebookPen, Wind } from 'lucide-react';
import type { YearStatus } from '@wuyu/shared';
import { Panel } from '../ui/index.ts';
import { memoryTabs, CastMemory, DynamicLore, TaskQueue, Catalog, Cases, Draw, Journal, ReadNotice, Studio, WorkTabs, useGuard, type Archive } from '../almanac/index.ts';

const crisisTabs = {active:'活跃',history:'往事',catalog:'危机图鉴',config:'设置与抽签'} as const;
type MemoryTab = keyof typeof memoryTabs;
type CrisisTab = keyof typeof crisisTabs;
type Target = {template?:string;instance?:string};

export function Almanac({initial,archive,status,close,instance,presets,settings,openArc}:{
  initial:'days'|'studio'|'crises'|'lore'; archive:Archive;status:YearStatus|undefined;close:()=>void;
  instance:string;presets:()=>void;settings:()=>void;openArc?:((arcId?:string)=>void)|undefined;
}) {
  const guard=useGuard(archive.markDirty);
  const [memory,setMemory]=useState<MemoryTab>(initial==='lore'?'lore':initial==='studio'?'studio':'days');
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
  const cases={guard,archive,go,target,openArc};
  const data=archive.journal.data;
  return <Panel title={danger?'危机态势':'日录与记忆'} icon={danger?<Wind/>:<NotebookPen/>} kind={'edge-panel folio'+(danger?' red-ink':'')}
    width={1090} close={()=>{if(!archive.action && guard.leave()){archive.clearComparison();close();}}}>
    {danger ? <WorkTabs {...tabs} labels={crisisTabs} value={crisis} select={go}/> :
      <WorkTabs {...tabs} labels={memoryTabs} value={memory} select={setMemory}/>}
    <div className="folio-content" key={archive.key+'-'+revision}>
      {danger ? crisis==='catalog'?<Catalog {...cases}/> : !archive.crises.data?<ReadNotice source={archive.crises}/>
        : crisis==='config'?<Draw guard={guard} archive={archive} open={id=>go('active',{instance:id})}/>
        : <Cases {...cases} key={crisis} history={crisis==='history'}/>
        : !data?<ReadNotice source={archive.journal}/> :
          memory==='days'?<Journal archive={archive} guard={guard} status={status} openArc={openArc}/>:
          memory==='cast'?<CastMemory archive={archive} guard={guard}/>:
          memory==='lore'?<DynamicLore archive={archive} guard={guard} focusPlayer={initial==='lore'} tasks={()=>{if(guard.leave())setMemory('tasks');}}/>:
          memory==='tasks'?<TaskQueue archive={archive} settings={settings}/>:
            <Studio key={data.management.revision} archive={archive} guard={guard} presets={presets}/>}
    </div>
  </Panel>;
}
