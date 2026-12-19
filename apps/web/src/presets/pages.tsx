import { DATA_BOUNDARY, PRESET_LABELS as labels, RENDER_BOUNDARY } from '@wuyu/shared';
import type { NarrativePresetConfig as Config } from '@wuyu/shared';
import { Choices, Fidelity, Overview, Patches, Sampling, titleOf, Toggle, WritingField } from './controls.tsx';
import type { Archive } from '../almanac/index.ts';
import { PACKS } from '@wuyu/shared';
import { PackPage, switchPack } from './PackPage.tsx';

export const pages={
  overview:'总览与方案',pack:'酒馆预设',view:'人称与视角',voice:'代写与防抢话',pace:'节奏与熔断',fidelity:'叙事保真',
  style:'文风与主调',summary:'总结与天机',generation:'重试与重 roll',cast:'角色校准条',
};
export type Page = keyof typeof pages;
const summarySwitches = [
  ['structuredSceneBeat','每回合后台小记','有进展时，记下题眼、经过、原话、见证人和未决处。'],
  ['longInputDigest','长输入摘要','超过 120 字时，顺带提炼这次行动的来意。'],
  ['includeConfirmedJade','玉简传讯联动','日录只收本分支已经送达、能查到送达时间的传音。'],
  ['offstageSliceEnabled','场外天机切片','默认关闭。开启后，日录另列场外动态，标作【场外，主角尚不知情】。'],
] as const;

export type PageProps = { page:Page; config:Config;change:(patch:Partial<Config>)=>void;archive:Archive;
  packs?:()=>void;
  notes:Record<string,string>; update:(id:string,note:string)=>void;focus:string;studio:()=>void;settings:()=>void };

export function PageContent({page,config:c,change,archive,notes,update,focus,studio,settings,packs}:PageProps) {
  const summary=(fields:Partial<Config['summary']>)=>change({summary:{...c.summary,...fields}});
  const generation=(fields:Partial<Config['generation']>)=>change({generation:{...c.generation,...fields}});
  switch(page) {
    case 'overview':return <>
      <button type="button" className="pack-door" onClick={packs}><strong>酒馆预设 · {c.pack?PACKS[c.pack.id].title:'未启用'}</strong>
        <span>Eclipse、Ny-Gemini、v0.85、我即浪潮</span><b>查看编排 ›</b></button>
      <Overview config={c} change={plan=>change({...switchPack(c,null),...plan})}/></>;
    case 'pack':return <PackPage config={c} change={change} saveId={archive.saveId}/>;
    case 'view':return <>
      <Choices label="叙述人称" options={labels.pov} value={c.pov} choose={pov=>change({pov})}/>
      <p className="folio-note">{titleOf('pov').preview(c)}默认使用第三人称。</p>
      <Choices label="内心话" options={labels.mindMode} value={c.mindMode} choose={mindMode=>change({mindMode})}
        describe={mindMode=>titleOf('mindMode').preview({...c,mindMode})}/>
    </>;
    case 'voice':return <Choices label="主笔能替你写到哪一步" options={labels.ghostwrite}
      value={c.ghostwrite} choose={ghostwrite=>change({ghostwrite})}
      describe={ghostwrite=>titleOf('ghostwrite').preview({...c,ghostwrite})}/>;
    case 'pace':return <>
      <Choices label="推进节奏" options={labels.pace} value={c.pace} choose={pace=>change({pace})}/>
      <p className="folio-note">{titleOf('pace').preview(c)||'让眼前的事决定快慢。'}</p>
      <Choices label="篇幅引导" options={labels.lengthGuide} value={c.lengthGuide} choose={lengthGuide=>change({lengthGuide})}/>
      <p className="folio-note">{titleOf('lengthGuide').preview(c)}</p>
      <Toggle label="提前熔断" tag="默认开" hint={titleOf('actionPreconditionBreak').summaryZh}
        value={c.actionPreconditionBreak} change={actionPreconditionBreak=>change({actionPreconditionBreak})}/>
    </>;
    case 'fidelity':return <Fidelity config={c} change={change}/>;
    case 'style':return <>
      <p className="pen-notice">{RENDER_BOUNDARY}</p>
      <Choices label="文风" options={labels.style} value={c.style} choose={style=>change({style})}/>
      {c.style==='custom'?<WritingField label="自定义文风" limit={150} value={c.customStyle} change={customStyle=>change({customStyle})}/>
        :<p className="folio-note">{titleOf('style').preview(c)}</p>}
      <Choices label="世界主调" options={labels.worldTone} value={c.worldTone} choose={worldTone=>change({worldTone})}/>
      {c.worldTone==='custom'?<WritingField label="自定义主调" limit={100} value={c.customTone} change={customTone=>change({customTone})}/>
        :<p className="folio-note">{titleOf('worldTone').preview(c)}</p>}
      <WritingField label="行文补充" limit={300} value={c.customRule} change={customRule=>change({customRule})}/>
      <p className="folio-note">{DATA_BOUNDARY}</p>
    </>;
    case 'summary':return <>
      <Choices label="日录与场幕总结" options={labels.granularity} value={c.summary.granularity} choose={granularity=>summary({granularity})}/>
      <p className="folio-note">{c.summary.granularity==='compact'?'简记关键转折。':'详记经过和原话。'}原始记录仍会保留。</p>
      {summarySwitches.map(([id,label,hint])=><Toggle key={id} label={label} hint={hint} value={c.summary[id]}
        change={checked=>summary({[id]:checked})}/>)}
      <button className="secondary pen-default" type="button" onClick={studio}>前往日录与记忆工坊</button>
    </>;
    case 'generation':return <>
      <Choices label="换稿默认方式" options={labels.swipeMode} value={c.generation.swipeMode} choose={swipeMode=>generation({swipeMode})}
        describe={mode=>mode==='reuse_frozen'?'保留原稿当时读到的材料，只请主笔另写一稿。':'重新查阅资料与日录，沿用原裁定和骰果。会多调用前台角色。'}/>
      <label className="budget-control"><span>失败自动重试次数</span>
        <select className="field" aria-label="失败自动重试次数" value={c.generation.retryMaxAttempts}
          onChange={e=>generation({retryMaxAttempts:Number(e.currentTarget.value)})}>
          {[0,1,2,3].map(n=><option key={n} value={n}>{n} 次</option>)}
        </select>
      </label>
      <p className="folio-note">次数只管同一模型请求的失败重试。切换兼容格式、后台任务重新排队另计。</p>
      <Toggle label="截断续写提示" hint="因输出长度停笔时，在原文旁显示续写入口。"
        value={c.generation.truncationHint} change={truncationHint=>generation({truncationHint})}/>
      <Choices label="后台结构化传输" options={labels.structuredModePreference} value={c.generation.structuredModePreference}
        choose={structuredModePreference=>generation({structuredModePreference})}/>
      <p className="folio-note">自动模式按通道能力选择。原生格式不可用时，改用兼容格式。主笔始终逐段送回正文。</p>
      <Sampling settings={settings}/>
    </>;
    case 'cast':return <Patches archive={archive} focus={focus} notes={notes} update={update}/>;
  }
}
