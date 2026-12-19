import { useState } from 'react';
import { LibraryBig } from 'lucide-react';
import { BookMarked, ChevronRight, Check, Drama, Eye, Feather, Gauge, SlidersHorizontal, Users, RefreshCw, Shield, Settings2 } from 'lucide-react';
import { DEFAULT_NARRATIVE_PRESET, NarrativePresetConfigSchema, PRESET_LABELS, PresetPatchSchema } from '@wuyu/shared';
import type { ContextManagement, NarrativePresetConfig as Config, NpcPatch } from '@wuyu/shared';
import { ArchiveNotices, ReadNotice, Split, useArchiveDraft, useGuard, type Archive, type EditGuard } from '../almanac/index.ts';
import { Panel } from '../ui/index.ts';
import { presetDifferences } from './compare.ts';
import { PageContent, pages, type Page } from './pages.tsx';
import './presets.css';

type Props={archive:Archive; close:()=>void; studio:()=>void; settings:()=>void; focus?:string};
const icons={overview:SlidersHorizontal,pack:LibraryBig,view:Eye,voice:Drama,pace:Gauge,fidelity:Shield,
  style:Feather,summary:BookMarked,generation:Settings2,cast:Users};
type Notes=Record<string,string>;
type Draft={base:Config;config:Config;changes:Notes};

function usable(d:Draft) {
  return NarrativePresetConfigSchema.safeParse(d.base).success && !!d.config &&
    NarrativePresetConfigSchema.safeParse({...d.config,customStyle:'',customTone:'',customRule:''}).success &&
    [d.config.customStyle,d.config.customTone,d.config.customRule].every(s=>typeof s==='string') &&
    !!d.changes && !Array.isArray(d.changes) && Object.values(d.changes).every(s=>typeof s==='string');
}

const notesFor=(patches:NpcPatch[]=[])=>Object.fromEntries(patches.map(p=>[p.npcId,p.note]));
function touched<T extends object>(before:T,after:T) {
  return Object.fromEntries(Object.keys(after).flatMap(k=>before[k as keyof T]===after[k as keyof T] ? [] : [[k,after[k as keyof T]]]));
}
// Rebase only a player's actual changes, including individual toggles, after explicit comparison.
export function rebasePreset(base:Config,draft:Config,latest:Config):Config {
  return {...latest,...touched(base,draft),
    pack:JSON.stringify(base.pack??null)===JSON.stringify(draft.pack??null)?latest.pack:draft.pack,
    packShelf:JSON.stringify(base.packShelf??[])===JSON.stringify(draft.packShelf??[])?latest.packShelf:draft.packShelf,
    summary:{...latest.summary,...touched(base.summary,draft.summary)},
    modules:{...latest.modules,...touched(base.modules,draft.modules)},
    generation:{...latest.generation,...touched(base.generation,draft.generation)}};
}

function PresetEditor({archive,guard,management,studio,settings,focus='',page,choose,detail,back}: Omit<Props,'close'> & {
  guard:EditGuard;management:ContextManagement;page:Page;detail:boolean;back:()=>void;choose:(p:Page)=>void;
}) {
  const saved=management.preset ?? DEFAULT_NARRATIVE_PRESET;
  const local=useArchiveDraft<Draft>(archive,guard,'narrative',management.revision,{base:saved,config:saved,changes:{}},usable);
  const {draft,dirty,setDraft}=local;
  const {config,changes}=draft;
  const remote=archive.comparison?.management ?? archive.latest ??
    (local.restored!==undefined && local.restored!==management.revision?management:undefined);
  const mismatch=remote && (remote.revision!==local.version || remote.headNodeId!==archive.head);
  const baseline=local.version===remote?.revision?remote:management;
  const persisted=notesFor(baseline?.patches);
  const patches=Object.entries(changes).map(([npcId,note])=>({npcId,note}));
  const command=PresetPatchSchema.safeParse({expectedRevision:local.version,expectedHeadNodeId:archive.head,
    ...(JSON.stringify(draft.base)!==JSON.stringify(config)?{config}:{}),...(patches.length?{patches}:{})});
  const invalid=dirty&&!command.success;
  const locked=archive.blocked || archive.journal.loading;
  function update(npcId:string,note:string) {
    const next={...changes,[npcId]:note};
    if(note===(persisted[npcId] ?? ''))delete next[npcId];
    setDraft({...draft,changes:next});
  }
  function change(patch:Partial<Config>) {
    setDraft({...draft,config:{...config,...patch}});
    archive.notify(undefined);
  }
  function save() {
    if(!command.success||mismatch||locked)return;
    const request=command.data;
    void archive.run('正在保存行文预设',async(api,signal)=>{
      const result=await api.savePresets(request,signal);
      if(!signal.aborted)local.done();
      return '第 '+result.revision+' 版已保存。新回合或重建重 roll 时生效。';
    });
  }
  function leave(next:()=>void) {
    if(!archive.action && guard.leave()){archive.clearComparison();next();}
  }
  const current=remote?.preset;
  return <>
    <div className="pen-toolbar">
      <span className={dirty?'pen-unsaved':''} role="status">{dirty?'尚未保存':'存档预设 · 第 '+local.version+' 版'}</span>
      <button type="button" className="quiet" aria-label="刷新对照" disabled={locked}
        onClick={()=>dirty?void archive.compare():void archive.refreshBranch()}><RefreshCw size={16}/></button>
      <button className="primary" type="button" disabled={locked||!dirty||invalid||!!mismatch} onClick={save}><Check size={16}/>保存预设</button>
    </div>
    {local.storageError && dirty && <p role="alert" className="folio-flash">浏览器不能暂存草稿，请在关闭前保存。</p>}
    {invalid && <p role="alert" className="folio-flash">请核对预设编排和改写字数，单套模块改写合计最多 50 万字符。</p>}
    {mismatch && current && <section className="pen-conflict" aria-label="服务端预设对照">
      <p>服务端第 {remote.revision} 版 · {PRESET_LABELS.pov[current.pov]} · {PRESET_LABELS.style[current.style]} · {PRESET_LABELS.pace[current.pace]}</p>
      <details><summary>展开核对差异</summary>
        {presetDifferences(current,config).map(line=><p key={line}>{line}</p>)}
        {patches.map(({npcId,note})=><p key={npcId}>校准条 {npcId} · 服务端「{notesFor(remote.patches)[npcId] || '空'}」 · 草稿「{note || '空'}」</p>)}
      </details>
      <button className="secondary" type="button" disabled={locked||remote.headNodeId!==archive.head} onClick={()=>{
        if(local.accept(remote.revision))setDraft({...draft,base:current,config:rebasePreset(draft.base,config,current)});
      }}>以此版为底继续编辑</button>
    </section>}
    <div className="folio-content">
      <Split label="行文目录" detail={detail} back={back} rail={
        <div className="folio-list">{(Object.keys(pages) as Page[]).map(key=>{
          const Icon=icons[key];
          return <button key={key} type="button" aria-pressed={page===key} onClick={()=>choose(key)}>
            <strong><Icon size={17} aria-hidden="true"/>{pages[key]}</strong><ChevronRight size={16}/>
          </button>;
        })}</div>
      }>
        <div className="folio-form" key={page}>
          <header className="folio-heading"><h3>{pages[page]}</h3></header>
          <fieldset className="folio-fields" disabled={locked}>
            <PageContent page={page} archive={archive} focus={focus} notes={{...persisted,...changes}} update={update} packs={()=>choose('pack')}
              config={config} change={change} settings={()=>leave(settings)} studio={()=>leave(studio)}/>
          </fieldset>
        </div>
      </Split>
    </div>
  </>;
}

export function Presets(props:Props) {
  const {archive,close,focus}=props;
  const guard=useGuard(archive.markDirty);
  const [page,select]=useState<Page>(focus?'cast':'overview');
  const [detail,show]=useState(!!focus);
  const data=archive.journal.data;
  return <Panel width={1090} title="行文预设" icon={<SlidersHorizontal/>} kind="edge-panel folio pen-panel"
    close={()=>{if(!archive.action && guard.leave()){archive.clearComparison();close();}}}>
    <ArchiveNotices archive={archive} guard={guard} refresh={()=>void archive.refreshBranch()}/>
    {!data?<ReadNotice source={archive.journal}/>:<PresetEditor {...props} guard={guard} management={data.management}
      key={archive.key+':'+data.management.revision} page={page} detail={detail} back={()=>show(false)}
      choose={next=>{select(next);show(true);}}/>}
  </Panel>;
}
