import { useState } from 'react';
import { Check, ChevronRight, Search } from 'lucide-react';
import type { CastMember, RelationStage } from '@wuyu/shared';
import { Empty, ReadNotice, Split, type EditGuard } from './Workbench.tsx';
import { useArchiveDraft, useRead, type Archive } from './useArchive.ts';

export const relationship:Record<RelationStage,string>={
  stranger:'陌路',acquainted:'初识',friendly:'相熟',confidant:'知己',jiaoxin:'交心',
  xindong:'心动',qingxin:'倾心',daolv:'道侣',estranged:'疏远',rival:'对手',nemesis:'死敌',
};
const stage=(m:CastMember)=>m.stage?relationship[m.stage]:'尚未记载';
const title=(m:CastMember)=>m.name+' · '+stage(m);
type Props={archive:Archive;guard:EditGuard};

export function RelationMap({members,active}:{members:CastMember[];active:CastMember}) {
  const known=[active,...members.filter(m=>m!==active)].filter(m=>m.stage && m.stage!=='stranger');
  const group=known.slice(0,6);
  if(!group.length)return <p className="folio-note">所选人物中还没有已确立的交情。</p>;
  const points=group.map((m,i)=>{
    const angle=-Math.PI/2 + i*Math.PI*2/group.length;
    const x=300+Math.cos(angle)*198,y=143+Math.sin(angle)*107;
    return {m,x,y};
  });
  const names=known.map(title).join('，');
  return <section className="cast-stars">
    <h4>关系星图</h4>
    <svg viewBox="0 0 600 286" role="img" aria-label={'我与'+group.map(title).join('，')}>
      <ellipse cx="300" cy="143" rx="198" ry="107" className="cast-orbit"/>
      {points.map(({m,x,y})=><line key={m.npcId} x1={300} y1={143} x2={x} y2={y} className={m===active?'selected':''}/>)}
      <circle cx="300" cy="143" r="32" className="cast-self"/>
      <text x="300" y="151" className="cast-me">我</text>
      {points.map(({m,x,y})=><g key={m.npcId} transform={'translate('+x+' '+y+')'}>
        <title>{title(m)}</title>
        <rect x="-71" y="-29" width="142" height="58" rx="5" className={m===active?'selected':''}/>
        <text y="-3">{[...m.name].length>6?[...m.name].slice(0,5).join('')+'…':m.name}</text>
        <text y="19" className="cast-stage">{stage(m)}</text>
      </g>)}
    </svg>
    <ul className="cast-edges" aria-label={names}>{known.map(m=><li key={m.npcId}>我与{m.name}<b>{stage(m)}</b></li>)}</ul>
    {known.length>6 && <p className="folio-note star-limit">图中先列六人，查找姓名可缩小范围。</p>}
  </section>;
}

function InlinePatch({member,archive,guard}:Props & {member:CastMember}) {
  const management=archive.journal.data!.management;
  const id=member.npcId;
  const current=management.patches?.find(p=>p.npcId===id)?.note ?? '';
  const local=useArchiveDraft(archive,guard,'patch:'+id,management.revision,{note:current});
  const {draft:{note},setDraft,dirty}=local;
  const latest=archive.comparison?.management ?? archive.latest ??
    (local.restored!==undefined && local.restored!==management.revision?management:undefined);
  const compare=latest && latest.revision!==local.version;
  const count=[...note].length;
  function submit() {
    if(!dirty||compare||count>150)return;
    void archive.run('正在保存校准条',async(api,signal)=>{
      await api.savePatch(id,{note,expectedRevision:local.version,expectedHeadNodeId:archive.head},signal);
      if(!signal.aborted)local.done();
      return note.trim()?'校准条已保存。':'校准条已清除。';
    });
  }
  return <fieldset className="folio-fields patch-inline" disabled={archive.blocked || archive.journal.loading}>
    <label>人设校准条<span className="folio-count">{count} / 150</span>
      <textarea className="field" rows={3} aria-label="人设校准条" value={note} aria-invalid={count>150}
        onChange={e=>setDraft({note:e.currentTarget.value})}/></label>
    <p className="folio-note">只在{member.name}在场时带入主笔，不会改动过往关系。</p>
    {count>150 && <p className="warning" role="alert">请再删去 {count-150} 字。</p>}
    {local.storageError && dirty && <p role="alert" className="warning">此页不能暂存，请在离开前保存。</p>}
    {compare && <section className="source-lines">
      <h4>服务端第 {latest.revision} 版</h4><p>{latest.patches?.find(p=>p.npcId===id)?.note || '校准条为空。'}</p>
      <button type="button" className="secondary" onClick={()=>local.accept(latest.revision)}>以此版为底继续编辑</button>
    </section>}
    <div className="folio-buttons">
      {dirty && <span className="folio-note">尚未保存</span>}
      <button type="button" className="quiet" disabled={!note} onClick={()=>setDraft({note:''})}>清除</button>
      <button type="button" className="primary" disabled={!dirty||count>150||compare} onClick={submit}><Check size={16}/>保存校准</button>
    </div>
  </fieldset>;
}

export function CastDetail({member,members,...props}:Props & {member:CastMember;members:CastMember[]}) {
  const groups=[['近期情节',member.episodes],['已确认事实',member.facts],['未兑现承诺',member.promises]] as const;
  return <div className="folio-form cast-detail">
    <header className="folio-heading"><small>{member.present?'此刻在场':'已结识'} · 距上次照面 {member.gap}</small>
      <h3>{member.name}</h3><p>当前关系阶段 · {stage(member)}</p></header>
    {groups.map(([name,items])=><section key={name}><h4>{name}</h4>
      {items.length?<ul>{items.map((s,i)=><li key={i}>{s}</li>)}</ul>:<p className="folio-note">暂无记录</p>}
    </section>)}
    <InlinePatch {...props} member={member} key={member.npcId+':'+props.archive.journal.data!.management.revision}/>
    <RelationMap active={member} members={members}/>
  </div>;
}

export function CastMemory({archive,guard}:Props) {
  const cast=useRead(archive.key,archive.api.cast);
  const [selection,select]=useState('');
  const [query,search]=useState('');
  const [detail,show]=useState(false);
  if(!cast.data)return <ReadNotice source={cast}/>;
  if(cast.data.headNodeId!==archive.head)return <Empty>分支已更新，请重新读取。</Empty>;
  const members=cast.data.members.filter(p=>p.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const member=members.find(m=>m.npcId===selection) ?? members[0];
  function change(run:()=>void) {
    if(archive.action||!guard.leave())return;
    archive.clearComparison();archive.notify(undefined);run();
  }
  return <Split label="人物目录" detail={detail} back={()=>change(()=>show(false))} rail={<>
    <div className="folio-search"><Search size={17}/><input type="search" value={query} placeholder="查找人物" aria-label="筛选人物"
      onChange={event=>{const value=event.currentTarget.value;change(()=>search(value));}}/></div>
    <div className="folio-list">
      {!members.length && <Empty>{query?'未找到符合条件的人物。':'此分支还没有人物记录。'}</Empty>}
      {members.map(m=><button key={m.npcId} aria-pressed={member===m} onClick={()=>change(()=>{select(m.npcId);show(true);})}>
        <strong>{m.name} {m.present && <small>在场</small>}</strong><small>{m.gap} · {m.memoryCount} 条记忆</small><ChevronRight size={16}/>
      </button>)}
    </div>
  </>}>
    {member?<CastDetail archive={archive} guard={guard} member={member} members={members} key={member.npcId}/>:<Empty>没有符合条件的记录。</Empty>}
  </Split>;
}
