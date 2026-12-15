import { useState } from 'react';
import { AlignJustify, BookOpen, Check, MoonStar, Sun, TextCursorInput } from 'lucide-react';
import { Panel, recall, remember } from '../ui/index.ts';

type Preferences = {
  theme:'day'|'night'|'auto';
  font:'serif'|'kai'|'sans';
  size:number;
  leading:number;
  quiet:boolean;
};
const defaults:Preferences={theme:'day',font:'serif',size:18,leading:2,quiet:false};
function valid(v:unknown):v is Preferences {
  const p=v as Preferences|null;
  return !!p && ['day','night','auto'].includes(p.theme) && ['serif','kai','sans'].includes(p.font)
    && Number.isInteger(p.size) && p.size>=16 && p.size<=26 && Number.isFinite(p.leading)
    && p.leading>=1.5 && p.leading<=2.5 && typeof p.quiet==='boolean';
}
export function useReadingOptions(){
  const [prefs,set]=useState(()=>recall('reading',{...defaults,
    theme:recall('night',false,(v):v is boolean=>typeof v==='boolean')?'night':'day'},valid));
  const [lost,setLost]=useState(false);
  function update(patch:Partial<Preferences>){
    const next={...prefs,...patch};
    set(next);
    setLost(!remember('reading',next));
  }
  return {prefs,update,lost};
}
export function ReadingOptions({settings,close}: {settings:ReturnType<typeof useReadingOptions>;close:()=>void}) {
  const {prefs:p,update,lost}=settings;
  return <Panel title="阅读偏好" icon={<BookOpen/>} close={close} width={535}>
    <div className="read-options">
      <fieldset><legend>纸色</legend><div className="choice-set">
        {([['day','宣纸',Sun],['night','玄墨',MoonStar],['auto','随时辰',AlignJustify]] as const).map(([id,title,Icon])=>
          <button key={id} onClick={()=>update({theme:id})} aria-pressed={p.theme===id}><Icon size={16}/>{title}</button>)}
      </div></fieldset>
      <fieldset><legend>正文字体</legend><div className="choice-set">
        {([['serif','宋体'],['kai','楷体'],['sans','黑体']] as const).map(([id,title])=>
          <button key={id} style={{fontFamily:'var(--'+id+')'}} onClick={()=>update({font:id})} aria-pressed={p.font===id}>{title}</button>)}
      </div></fieldset>
      <label>字号 <input type="range" min="16" max="26" value={p.size} onChange={e=>update({size:e.target.valueAsNumber})}/><output>{p.size}</output></label>
      <label>行距 <input type="range" min="1.5" max="2.5" step="0.1" value={p.leading} onChange={e=>update({leading:e.target.valueAsNumber})}/><output>{p.leading.toFixed(1)}</output></label>
      <blockquote style={{fontFamily:'var(--'+p.font+')',fontSize:p.size,lineHeight:p.leading}}>
        天之公，在于不私一人。<br/>道之情，在于不遗一人。
      </blockquote>
      <div className="reading-links">
        <button className="secondary" aria-pressed={p.quiet} onClick={()=>update({quiet:!p.quiet})}><TextCursorInput size={17}/>{p.quiet?'显示画面':'专注读写'}</button>
        <button className="quiet" onClick={()=>update(defaults)}>恢复默认</button>
        <button className="primary" onClick={close}><Check size={16}/>完成</button>
      </div>
      {lost && <p role="alert">浏览器无法保存阅读偏好，本次调整仅在此页生效。</p>}
    </div>
  </Panel>;
}
