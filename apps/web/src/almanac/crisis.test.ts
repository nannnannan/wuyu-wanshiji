import { describe, expect, it } from 'vitest';
import { DEFAULT_CRISIS_CONFIG as config } from '@wuyu/shared';
import type { PublicCrisisTemplate, SaveCrisis } from '@wuyu/shared';
import { configFromForm, crisisPatch, filterCatalog, poolState, tension, timeline } from './crisis.ts';

const first:PublicCrisisTemplate={id:'a',title:'古渡封河',category:'水患',poolType:'periodic',weight:1,
  minRealm:'zhuji',maxRealm:'yuanying',regions:['dongcang'],cooldownYears:2,villainNpcIds:[],factionIds:[],
  omen:'天降大雨。',eruption:'水位上涨。',escalation:'河水漫过堤岸。',resolutionHooks:['修复河堤。','河水退去。']};
const second:PublicCrisisTemplate={...first,id:'b',title:'山崩',regions:['global'],poolType:'irregular',baseProbability:0.1};
const example:SaveCrisis={id:'case-a',templateId:'a',title:first.title,category:'水患',poolType:'periodic',startYear:1,
  regions:first.regions,publicText:first.omen,stage:'latent',events:[]};

describe('双轨危机',()=>{
  it('honours both inclusive realm edges, region-wide entries, search and exact pool selection',()=>{
    const items=[first,second];
    expect(filterCatalog(items,{realm:'lianqi'},'')).toEqual([]);
    expect(filterCatalog(items,{realm:'zhuji',region:'dongcang'},'')).toEqual(items);
    expect(filterCatalog(items,{realm:'yuanying',region:'nanman'},'')).toEqual([second]);
    expect(filterCatalog(items,{realm:'huashen'},'')).toEqual([]);
    expect(filterCatalog(items,{region:'global'},'')).toEqual([second]);
    expect(filterCatalog(items,{poolType:'periodic'},' 大雨 ')).toEqual([first]);
    expect(filterCatalog(items,{poolType:'irregular'},'古渡')).toEqual([]);
  });
  it('counts slots independently even if an existing pool is turned off or set to zero',()=>{
    const all=[example,{...example,id:'b'}];
    expect(poolState(config,all,'periodic')).toMatchObject({available:false,count:2});
    expect(poolState(config,all,'irregular')).toMatchObject({available:true,count:0});
    expect(poolState({...config,periodicEnabled:false},[example],'periodic')).toMatchObject({available:false,count:1});
    expect(poolState({...config,maxActivePeriodic:0},[],'periodic').available).toBe(false);
  });
  it('uses the strongest active stage affecting this region, never an unrelated event',()=>{
    expect(tension([example],'beihai')).toBe('quiet');
    expect(tension([example],'dongcang')).toBe('latent');
    expect(tension([example,{...example,regions:['global'],stage:'erupted'}],'nanman')).toBe('erupted');
    expect(tension([example,{...example,stage:'escalating'}],'dongcang')).toBe('escalating');
  });
  it('prevents jumps, terminal rewrites and blank notes while allowing immediate resolution',()=>{
    expect(crisisPatch('latent','',' 向渡工求证 ')).toEqual({response:'向渡工求证'});
    expect(crisisPatch('latent','resolved','')).toEqual({stage:'resolved'});
    expect(crisisPatch('erupted','escalating','留守')).toEqual({stage:'escalating',response:'留守'});
    expect(crisisPatch('escalating','subsided','')).toEqual({stage:'subsided'});
    expect(()=>crisisPatch('latent','escalating','')).toThrow();
    expect(()=>crisisPatch('erupted','latent','')).toThrow();
    expect(()=>crisisPatch('resolved','','回应')).toThrow();
    expect(()=>crisisPatch('latent','','  ')).toThrow();
    expect(()=>crisisPatch('latent','','1'.repeat(601))).toThrow();
  });
  it('retains successive player notes without repeating an unchanged scene',()=>{
    const event={realDayKey:'2026-12-10',gameYear:1,stage:example.stage,text:first.omen,response:null,createdAt:'2026-12-10T07:00:00Z'};
    const logs=timeline({...example,events:[event,{...event,response:'查访'},{...event,response:'归来'},
      {...event,text:first.eruption,stage:'erupted',response:'查访'}]});
    expect(logs.map(e=>e.showText)).toEqual([true,false,false,true]);
    expect(logs.map(e=>e.response)).toEqual([null,'查访','归来','查访']);
  });
  it('converts percentages exactly once and rejects missing or invalid limits',()=>{
    const data=new FormData();
    data.set('irregularEnabled','on');data.set('probability','12.5');data.set('maxActivePeriodic','0');
    expect(()=>configFromForm(data)).toThrow();
    data.set('maxActiveIrregular','12');
    expect(configFromForm(data)).toEqual({periodicEnabled:false,irregularEnabled:true,
      irregularProbability:0.125,maxActivePeriodic:0,maxActiveIrregular:12});
    for(const value of ['1.5','13','-1','']) {
      data.set('maxActiveIrregular',value);
      expect(()=>configFromForm(data)).toThrow();
    }
  });
});
