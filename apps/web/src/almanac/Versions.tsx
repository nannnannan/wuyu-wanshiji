import { useCallback, useState } from 'react';
import { History, Undo2 } from 'lucide-react';
import { OFFSTAGE_LABEL, type DailySummary, type DailyVersion } from '@wuyu/shared';
import { localTime } from '../ui/index.ts';
import { methods } from './memory.ts';
import { useRead, type Archive } from './useArchive.ts';
import { ReadNotice } from './Workbench.tsx';

export function MarkedText({text,onlyCuts=false}:{text:string;onlyCuts?:boolean}) {
  return <>{text.split('\n').map((line,i)=>{
    const at=line.indexOf(OFFSTAGE_LABEL);
    if(at<0)return onlyCuts?null:<p key={i}>{line}</p>;
    return <div key={i}>
      {at>0 && !onlyCuts && <p>{line.slice(0,at)}</p>}
      <p className="out-of-scene">{line.slice(at)}</p>
    </div>;
  })}</>;
}

export function Versions({archive,day,dirty}:{archive:Archive;day:DailySummary;dirty:boolean}) {
  const [open,toggle]=useState(false);
  const fetcher=useCallback((signal:AbortSignal)=>archive.api.versions(day.id,signal),[archive.api,day.id]);
  const versions=useRead(open?JSON.stringify([archive.key,day.id,day.revision]):'',fetcher);
  function restore(version:DailyVersion) {
    if(dirty||day.stale||!window.confirm('将标题和正文回退到 '+localTime(version.updatedAt)+' 的版本？当前稿会存入历史，排序和待合并经历不变。'))return;
    void archive.run('正在回退日录',async(api,signal)=>{
      await api.restore(day.id,{versionId:version.versionId,expectedRevision:day.revision,expectedHeadNodeId:archive.head},signal);
      return '已恢复为手稿，当前账本不变。';
    });
  }
  return <details className="source-lines version-drawer" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary><History size={16}/>历史版本（最近 3 版）</summary>
    {open && (day.stale?<p className="folio-note">来源已变动，请先重新整理。</p>:
      !versions.data?<ReadNotice source={versions}/>:!versions.data.length?<p className="folio-note">还没有可回退的版本。</p>:<>
        {dirty && <p role="status" className="warning">请先保存或还原当前改动，再回退。</p>}
        {versions.data.map(v=><article key={v.versionId}>
          <small><time dateTime={v.updatedAt}>{localTime(v.updatedAt)}</time> · {methods[v.generationMode]}</small>
          <h4>{v.title}</h4>
          <div className="version-preview"><MarkedText text={v.summaryText}/></div>
          <button type="button" className="secondary" disabled={dirty||archive.blocked||archive.journal.loading}
            onClick={()=>restore(v)}><Undo2 size={15}/>回退到此版</button>
        </article>)}
      </>)}
  </details>;
}
