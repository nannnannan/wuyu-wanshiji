import { expect,it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NarrativePresetConfigSchema, PackChoiceSchema, updatePackEdit, type PackRow } from '@wuyu/shared';
import { filteredRows, reposition, switchPack } from './PackPage.tsx';
import { rebasePreset } from './Presets.tsx';
import { LensBody, summarizeBlocks, textForBlocks } from '../lens/index.ts';
import type { LensView } from '@wuyu/shared';

it('retains per-preset edits and ignores stale editor copies during a rebase',()=>{
  const base=NarrativePresetConfigSchema.parse({});
  const ny=updatePackEdit(PackChoiceSchema.parse({id:'ny'}),0,{text:'船灯',enabled:true});
  const config={...base,pack:ny};
  const other={...config,...switchPack(config,'eclipse')};
  expect(other.pack?.id).toBe('eclipse');
  expect(switchPack(other,'ny').pack).toEqual(ny);
  const off={...config,...switchPack(config,null)};
  expect(off.pack).toBeNull();
  expect(switchPack(off,'ny').pack).toEqual(ny);
  const updated=rebasePreset(config,{...structuredClone(config),pov:'first'},other);
  expect(updated.pack).toEqual(other.pack);
  expect(updated.pov).toBe('first');
});
it('reorders against unfiltered source positions and searches unlisted prompts too',()=>{
  const rows=['A','B','C'].map((name,slot)=>({slot,name,text:'内容'+name,identifier:String(slot),listed:slot!==1,
    enabled:slot===0,role:'system',marker:false,depth:-1,priority:100,trigger:[],changed:false,systemPrompt:true,forbidOverrides:false} satisfies PackRow));
  expect(filteredRows(rows,'内容B','unlisted')).toMatchObject([{index:1,row:{name:'B'}}]);
  expect(filteredRows(rows,'','active')).toHaveLength(1);
  const choice=PackChoiceSchema.parse({id:'wave'});
  expect(reposition(rows,choice,1,2).order).toEqual([0,2,1]);
  expect(reposition(rows,choice,10,1)).toBe(choice);
});
it('renders a searchable module breakdown without unmasking text or injecting HTML',()=>{
  const view:LensView={mode:'recorded',kind:'normal',headNodeId:'abc',notice:[],blocks:[
    {group:'player',title:'玩家世界书',role:'system',chars:4,text:'<b>字'},
    {group:'protected',title:'暗线',role:'system',chars:12,masked:'不可见'},
  ]};
  const html=renderToStaticMarkup(<LensBody view={view}/>);
  expect(html).toContain('&lt;b&gt;字');
  expect(html).toContain('玩家世界书');
  expect(summarizeBlocks(view.blocks).total).toBe(16);
  expect(textForBlocks(view.blocks)).toContain('不可见');
  expect(textForBlocks(view.blocks)).not.toContain('undefined');
});
