import {afterEach,it,vi,expect} from 'vitest';
import { DEFAULT_CRISIS_CONFIG, type PublicCrisisTemplate } from '@wuyu/shared';
import { archiveApi, readCatalog } from './gateway.ts';

const stamp={expectedRevision:3,expectedHeadNodeId:'h'};
const signal=new AbortController().signal;
const template:PublicCrisisTemplate={
  id:'test',title:'风',category:'风',regions:['global'],minRealm:'lianqi',maxRealm:'zhenxian',weight:1,
  cooldownYears:1,villainNpcIds:[],factionIds:[],omen:'风起',eruption:'风急',escalation:'大风',
  resolutionHooks:['平静','归去'],poolType:'periodic',
};
afterEach(()=>vi.unstubAllGlobals());

it('accepts only a strictly public catalog, never echoes unrecognized response fields',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json([template]))
    .mockResolvedValueOnce(Response.json([{...template,unexpected:'internal-only'}]));
  vi.stubGlobal('fetch',fetch);
  expect(await readCatalog(signal)).toEqual([template]);
  await expect(readCatalog(signal)).rejects.toThrow('读到的资料与当前版本不符，请检查本地服务后重新读取。');
  expect(fetch.mock.calls[0]).toMatchObject(['/api/crises/catalog',{method:'GET',mode:'same-origin'}]);
});

it('scopes mutations to the active save, encodes identifiers and validates write inputs',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({ok:true}))
    .mockResolvedValueOnce(Response.json({reason:'quiet',crisis:null}))
    .mockResolvedValueOnce(Response.json(DEFAULT_CRISIS_CONFIG));
  vi.stubGlobal('fetch',fetch);
  const api=archiveApi('a/b');
  await api.remove('c/d',stamp,signal);
  await api.draw({poolType:'irregular',randomCheck:true},signal);
  await api.configure({maxActivePeriodic:0,periodicEnabled:false},signal);
  expect(fetch.mock.calls.map(([url,init])=>[init.method,url,init.body && JSON.parse(init.body)])).toEqual([
    ['DELETE','/api/saves/a%2Fb/daily-summaries/c%2Fd',stamp],
    ['POST','/api/saves/a%2Fb/crises/draw',{poolType:'irregular',randomCheck:true}],
    ['PATCH','/api/saves/a%2Fb/crises/config',{maxActivePeriodic:0,periodicEnabled:false}],
  ]);
  expect(()=>api.draw({poolType:'periodic',randomCheck:true},signal)).toThrow();
  expect(()=>api.generate({...stamp,realDayKey:'2026-02-31'},signal)).toThrow();
  expect(()=>api.configure({maxActivePeriodic:13},signal)).toThrow();
  expect(()=>api.edit('s',{...stamp,summaryText:' '},signal)).toThrow();
  expect(()=>api.preferences({...stamp,dailySummaryBudget:-1},signal)).toThrow();
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('never replays a lost draw or model refinement request',async()=>{
  const fetch=vi.fn().mockRejectedValue(new TypeError('offline'));
  vi.stubGlobal('fetch',fetch);
  const api=archiveApi('A');
  await expect(api.draw({poolType:'periodic'},signal)).rejects.toMatchObject({code:'NETWORK'});
  await expect(api.generate({...stamp,mode:'llm'},signal)).rejects.toMatchObject({code:'NETWORK'});
  expect(fetch.mock.calls.map(([url])=>url)).toEqual(['/api/saves/A/crises/draw','/api/saves/A/daily-summaries/generate']);
});
