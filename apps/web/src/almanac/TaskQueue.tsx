import { useEffect } from 'react';
import { CircleCheck, Clock, RefreshCw, RotateCcw, TriangleAlert } from 'lucide-react';
import { ROLE_SPECS, type MemoryQueue } from '@wuyu/shared';
import { localTime } from '../ui/index.ts';
import { useRead, type Archive } from './useArchive.ts';
import { Empty, ReadNotice } from './Workbench.tsx';

const names={daily:'日录精炼',scene:'场幕压缩',extractor:'增量抽取 · 填表',lore_scribe:'司书·填词条'};
const status={pending:'待处理',running:'运行中',done:'已完成',failed:'失败'};
const symbols={pending:Clock,running:RefreshCw,done:CircleCheck,failed:TriangleAlert};
export function TaskList({queue,blocked,retry,settings,fill}:{
  queue:MemoryQueue;blocked:boolean;retry:(id:string)=>void;settings:()=>void;
  fill?:()=>void;
}) {
  const pool=queue.scribePool;
  return <>
    <section className="scribe-pool">
      <div>
        <h4>司书专属并发池（填表 / 填词条）</h4>
        <p aria-live="polite">{pool.enabled?'已开启':'已关闭'} · 运行中 {pool.running} / {pool.maxParallel} · 排队 {pool.queued}</p>
        <small>自动填表{pool.autoFillTables?'开':'关'} · 自动填词条{pool.autoFillLore?'开':'关'} · 不占普通后台名额</small>
      </div>
      <button type="button" className="primary" onClick={fill}
        disabled={!fill || blocked || !pool.enabled || queue.disabled.includes('lore_scribe')}>为当前回合补填词条</button>
    </section>
    {queue.disabled.length>0 && <div className="pen-notice task-disabled">
      <p>{queue.disabled.map(role=>ROLE_SPECS[role].nameZh).join('、')}已停用。启用后可继续处理相关任务。</p>
      <button type="button" className="secondary" onClick={settings}>前往模型设置</button>
    </div>}
    {!queue.tasks.length?<Empty>这个分支还没有后台记忆任务。</Empty>:
      <ol className="queue-items">{queue.tasks.map(t=>{
        const Icon=symbols[t.status];
        const paused=queue.disabled.includes(t.kind==='extractor'||t.kind==='lore_scribe'?t.kind:'memory_compactor');
        return <li key={t.id} data-state={t.status}>
          <div className="task-state"><Icon size={17}/>{status[t.status]}</div>
          <div><strong>{names[t.kind]}</strong><p>{t.target}</p>
            {t.reason && <p className="warning">{t.reason}</p>}
            {t.status==='failed' && !t.retryable && <p className="folio-note">此时不能重排，请核对当前选稿或更新后的记录。</p>}
          </div>
          <div className="task-at"><p>已尝试 {t.attempts} 次</p><time dateTime={t.updatedAt}>{localTime(t.updatedAt)}</time></div>
          {t.status==='failed' && t.retryable && <button className="secondary" type="button"
            disabled={paused||blocked} onClick={()=>retry(t.id)}><RotateCcw size={15}/>重新排队</button>}
        </li>;
      })}</ol>}
  </>;
}

export function TaskQueue({archive,settings}:{archive:Archive;settings:()=>void}) {
  const queue=useRead(archive.key,archive.api.tasks);
  const blocked=archive.blocked||queue.loading;
  useEffect(()=>{
    if(!queue.data || queue.loading || !queue.data.tasks.some(t=>t.status==='pending'||t.status==='running'))return;
    const timer=window.setTimeout(queue.reload,2000);
    return ()=>window.clearTimeout(timer);
  },[queue.data,queue.loading,queue.reload]);
  function fill() {
    void archive.run('正在安排司书补填',async(api,signal)=>{
      await api.runScribe(signal);
      if(!signal.aborted)queue.reload();
      return '已安排补填，完成后可在“动态词条”查看。';
    });
  }
  function retry(id:string) {
    void archive.run('正在重新排队',async(api,signal)=>{
      await api.retryMemory(id,signal);
      if(!signal.aborted)queue.reload();
      return '已重新排队，稍后可刷新查看结果。';
    });
  }
  return <div className="folio-form queue-page">
    <header className="folio-heading">
      <button className="secondary" type="button" disabled={blocked} onClick={queue.reload}><RefreshCw size={16}/>刷新队列</button>
      <h3>后台任务</h3>
      <p>只列当前分支最近的记忆任务。补填和重新排队可能调用模型并产生费用。</p>
    </header>
    {!queue.data?<ReadNotice source={queue}/>:queue.data.headNodeId!==archive.head?<Empty>分支已有变化，请重新读取。</Empty>:
      <TaskList queue={queue.data} retry={retry} settings={settings} blocked={blocked} fill={fill}/>}
  </div>;
}
