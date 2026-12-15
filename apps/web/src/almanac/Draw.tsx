import { useState, type FormEvent } from 'react';
import { Check, Dices, Wind } from 'lucide-react';
import type { CrisisDraw, CrisisPool, CrisisDrawResult } from '@wuyu/shared';
import { failureText } from '../ui/index.ts';
import { configFromForm, outcomes, poolNames, pools, poolState, stages } from './crisis.ts';
import { checkedChanges } from './memory.ts';
import type { Archive } from './useArchive.ts';
import type { EditGuard } from './Workbench.tsx';

export function Draw({archive,guard,open}: {archive:Archive;guard:EditGuard;open:(id:string)=>void}) {
  const {config,active}=archive.crises.data!;
  const [pool,choose]=useState<CrisisPool>('irregular');
  const [check,setCheck]=useState(true);
  const [seed,setSeed]=useState('');
  const [dirty,change]=useState(false);
  const [draw,setDraw]=useState<CrisisDrawResult>();
  const [revision,reset]=useState(0);
  const current=poolState(config,active,pool);
  const busy=archive.blocked || archive.crises.loading;
  function mark(pending:boolean) {
    guard.dirty(pending);
    change(pending);
  }
  function configure(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const next=configFromForm(new FormData(e.currentTarget));
      void archive.run('正在保存双池设置',async(api,signal)=>{
        const fresh=await api.crises(signal);
        await api.configure(checkedChanges(config,next,fresh.config),signal);
        if(!signal.aborted){mark(false);reset(n=>n+1);}
        return '已保存双池设置。已有危机仍会演进。';
      });
    } catch(error){archive.notify({text:failureText(error),error:true});}
  }
  function cast(e:FormEvent) {
    e.preventDefault();
    if(!current.available || dirty || busy) return;
    const request:CrisisDraw={poolType:pool,...(pool==='irregular'?{randomCheck:check}:{}),...(seed.trim()?{seed:seed.trim()}:{})};
    setDraw(undefined);
    void archive.run('正在抽签',async(api,signal)=>{
      const result=await api.draw(request,signal);
      if(!signal.aborted)setDraw(result);
      return outcomes[result.reason];
    });
  }
  return <div className="studio pools">
    <form className="folio-form" onSubmit={configure} onChange={()=>mark(true)} key={revision+JSON.stringify(config)}>
      <header className="folio-heading"><small>对整个存档生效</small><h3>双池设置</h3>
        <p>开关和上限只影响新增危机，已有风波仍会随跨年演进。</p>
      </header>
      <fieldset disabled={busy} className="folio-fields">
        {pools.map(p=>{
          const periodic=p==='periodic';
          const state=poolState(config,active,p);
          return <fieldset key={p} className="pool-setting">
            <label className="folio-check"><input type="checkbox" name={p+'Enabled'} defaultChecked={state.enabled}/>{poolNames[p]}危机</label>
            <p className="folio-note">{periodic?'跨年时抽取，从初兆开始。':'新回合与跨年各自抽签。突发危机从事发开始。'}</p>
            <div className="folio-grid">
              <label>同时活跃上限<input className="field" aria-label={poolNames[p]+'危机上限'}
                name={periodic?'maxActivePeriodic':'maxActiveIrregular'} type="number" required min={0} max={12} defaultValue={state.limit}/></label>
              {!periodic && <label>突发概率（%）<input className="field" type="number" name="probability" required step="any"
                min={0} max={100} defaultValue={Number((config.irregularProbability*100).toPrecision(14))}/></label>}
            </div>
          </fieldset>;
        })}
        <div className="folio-buttons">
          <button className="quiet" type="button" disabled={!dirty} onClick={()=>{reset(n=>n+1);mark(false);}}>还原</button>
          <button className="primary" disabled={!dirty} type="submit"><Check size={17}/>保存设置</button>
        </div>
      </fieldset>
    </form>
    <form className="budget-preview" onSubmit={cast}>
      <header className="folio-heading"><small>当前分支</small><h3><Dices size={22}/>抽签试手气</h3>
        <p>抽中后会立刻写入存档，不推进年份。可抽到的危机取决于所在地域、境界与过往经历。</p>
      </header>
      <fieldset className="folio-fields" disabled={busy || dirty}>
        <div className="folio-picks">
          {pools.map(p=><button type="button" key={p} onClick={()=>{choose(p);setDraw(undefined);archive.notify(undefined);}} aria-pressed={p===pool}>
            {poolNames[p]}池</button>)}
        </div>
        {pool==='irregular' && <label className="folio-check">
          <input type="checkbox" checked={check} onChange={e=>setCheck(e.target.checked)}/>
          按突发概率抽签，可能无事发生
        </label>}
        <label>签文（可留空）<input type="text" className="field" value={seed} maxLength={128}
          onChange={e=>setSeed(e.target.value)} placeholder="留空由本机随机取签"/></label>
        <p className="folio-note">{dirty?'请先保存或还原设置。':!current.enabled?'此池已关闭。':
          !current.available?'已达同时活跃的上限。':'当前活跃 '+current.count+' / '+current.limit+' 件。'}</p>
        <button className="primary" disabled={!current.available} type="submit"><Wind size={17}/>
          {pool==='periodic'?'抽取定期危机':check?'试探突发危机':'直接抽取突发危机'}</button>
      </fieldset>
      {draw?.crisis && <article className="draw-result">
        <small>{poolNames[draw.crisis.poolType]} · {stages[draw.crisis.stage]}</small>
        <h4>{draw.crisis.title}</h4><p>{draw.crisis.publicText}</p>
        <button type="button" className="secondary" onClick={()=>{if(guard.leave())open(draw.crisis!.id);}}>查看态势</button>
      </article>}
    </form>
  </div>;
}
