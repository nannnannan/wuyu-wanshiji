import { useState } from 'react';
import { CalendarDays, CheckCircle, Hourglass, LoaderCircle, LockKeyhole, Sun } from 'lucide-react';
import type { StateResponse } from '@wuyu/shared';
import { Action, Failure, Panel, dateName, localTime, seasonName, seasonNames } from '../ui/index.ts';
import type { WorldEvents } from '../events/index.ts';

export function Season({events,state,sandbox,close,locked,ledger,modelReady,settings}:{
  events:WorldEvents;state:StateResponse;sandbox:boolean;locked:boolean;
  close:()=>void;ledger:()=>void;modelReady:boolean|null;settings:()=>void;
}) {
  const {clock} = state;
  const {lock,phase,progress,transition,error,busy} = events;
  const [dial,setDial] = useState(1);
  const [confirming,setConfirming] = useState(false);
  const labels = {submitting:'正在送出请求',checking:'正在核对存档',running:'五域推演中',idle:'',locked:'',completed:'',failed:'',uncertain:''};
  const total = progress?.total ?? 0;
  const checked = phase==='completed' && transition;
  const inDoubt = phase==='uncertain';
  const from = checked ? checked.from : clock;
  const to = checked ? checked.to.seasonIndex : clock.seasonIndex + 1;
  return <Panel title={checked ? '四时更替' : '渡过本季'} icon={<CalendarDays/>} close={close} width={580}>
    <div className="season-page">
      <div className="season-wheels" aria-label={dateName(from) + '至' + seasonName(to)}>
        <span>{seasonNames[from.season]}</span><i/><Sun/><i/><span>{seasonNames[to%4]}</span>
      </div>
      {checked ? <>
        <h3><CheckCircle/>{dateName(checked.to)}</h3>
        <p>{checked.kind==='dial' ? '已拨动沙盒历法。' : '新一季已写入存档。'}</p>
        {error && <Failure message={error}/>}
        <div className="season-actions">
          <button className="secondary" onClick={ledger}>查阅天机录</button>
          <button className="primary" onClick={close}>回到此刻</button>
        </div>
      </> : busy ? <div role="status">
        <h3><LoaderCircle className="animate-spin"/>{labels[phase]}</h3>
        {progress && total>0 && <div className="season-progress">
          <progress aria-label="推演进度" value={progress.completed} max={total}/>{progress.completed} / {total}
        </div>}
        <p>可以收起这页。请等推演结束再落笔。</p>
      </div> : lock ? <>
        <h3><LockKeyhole/>{lock.reason==='daily_quota'?'今天已渡过一季':'本机时钟有变动'}</h3>
        <p>下次可渡季的时间为 {localTime(lock.nextUnlockAt)}。</p>
        <button className="primary" onClick={close}>留在本季</button>
      </> : inDoubt ? <>
        <h3><Hourglass/>尚未核实</h3>
        {error && <Failure message={error}/>}
        <div className="season-actions">
          <button className="secondary" onClick={()=>{
            if (confirm('只停止本页跟踪，不会取消已提交的推演。确定停止等待？')) {events.clearResult();close();}
          }}>停止等待</button>
          <button className="primary" onClick={()=>void events.check()}>核对存档</button>
        </div>
      </> : <>
        <h3>{dateName(clock)} · 第 {clock.dayInSeason} 日</h3>
        <p>渡季会封存本季的对话，调用模型推演各地的变动，可能产生费用。每天最多渡过一季，凌晨四时解锁。离开游戏时岁月暂停。</p>
        {locked && <p className="text-cinnabar">请先结束当前回合，再渡过本季。</p>}
        {error && <Failure message={error}/>}
        {modelReady===false ? <button className="primary" onClick={settings}>先配置主笔</button> :
          <Action disabled={locked} onClick={()=>void events.advance()}>{phase==='failed' ? '重试推演' : '确认渡季'}</Action>}
      </>}
      {sandbox && !busy && !checked && !inDoubt && <details className="sandbox" onToggle={()=>setConfirming(false)}>
        <summary>沙盒拨时</summary>
        <p>直接调整这个存档的季节，不调用季度推演。向前拨会封存当前对话，往回拨会恢复到已有的季初。</p>
        <div className="season-actions">
          <select className="field" aria-label="拨动季数" disabled={locked} value={dial}
            onChange={e=>{setDial(Number(e.target.value)); setConfirming(false);}}>
            <option value={-1} disabled={clock.seasonIndex<1}>上一季</option><option value={1}>下一季</option>
            <option value={4}>一年后</option>
          </select>
          <button className="secondary" disabled={locked} onClick={()=>{
            if (!confirming) return setConfirming(true);
            setConfirming(false);
            void events.dial(dial);
          }}>{confirming ? '确认拨时' : '拨时'}</button>
        </div>
      </details>}
    </div>
  </Panel>;
}
