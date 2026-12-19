import { expect, it, vi } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DiagnosticLogSchema, type DiagnosticInput } from '../packages/shared/src/index.ts';
import { createDiagnostics } from '../apps/server/src/infra/diagnostics/index.ts';
import { createRuntime } from '../apps/server/src/api/index.ts';
import { writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { fixtureWorld, fixtureChat, fixtureUrl, json, character } from './s6-fixture.ts';

it('coalesces bursts by role, bounds disk retention and rejects untrusted fields even after restart',()=>{
  const world=fixtureWorld();
  try {
    let now=0;
    const log=createDiagnostics(world.path,()=>now);
    const failure:DiagnosticInput={source:'model',level:'error',code:'MODEL_PARSE',role:'narrator'};
    log.record(failure); now+=10_000; log.record(failure);log.record({...failure,role:'intent_gate'});
    expect(log.read().entries.map(x=>x.count)).toEqual([1,2]);
    now+=30_001;
    log.record({...failure,role:'intent_gate'});
    expect(log.read().entries).toHaveLength(3);
    for(let i=0;i<260;i++){now+=31_000;log.record(failure);}
    log.record({...failure,raw:'secret-header'} as DiagnosticInput);
    log.close();
    const path=join(world.path,'cache','diagnostics.json');
    expect(readFileSync(path,'utf8')).not.toContain('secret-header');
    expect(createDiagnostics(world.path).read().entries).toHaveLength(250);
    writeFileSync(path,'[{"code":"secret-header"}]');
    const next=createDiagnostics(world.path);
    expect(next.read()).toMatchObject({entries:[],persistent:false});
    expect(next.clear()).toBe(true);
    expect(createDiagnostics(world.path).read()).toMatchObject({entries:[],persistent:true});
  }finally{world.cleanup();}
});

it('reports local probe, model and fallback without preserving credentials, URL, body, prompt or upstream errors',async()=>{
  const world=fixtureWorld(), marker='NEVER-RECORD-ME';
  const error=vi.spyOn(console,'error').mockImplementation(()=>{});
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  try{
    const target={channel:'test',model:fixtureChat,fallback:[]};
    writeLocalConfig({configVersion:2,channels:[{id:'test',kind:'openai_compat',baseUrl:fixtureUrl,models:[fixtureChat],apiKey:marker}],defaults:target},world.path);
    const runtime=createRuntime({dev:false,dataDirectory:world.path,fetch:async()=>Response.json({error:{message:marker}},{status:401})});
    try{
      const {app}=runtime;
      const reply=await app.request('/api/channels/test/probe',{method:'POST'});
      expect(reply.status).toBe(502);
      const saved=await app.request('/api/saves',json('POST',{name:marker,mode:'sandbox',character:{...character,obsession:marker}}));
      const {saveId}=await saved.json() as {saveId:string};
      const opening=await app.request('/api/saves/'+saveId+'/opening',json('POST',{mode:'llm'}));
      expect(opening.status).toBe(200);
      const path='/api/diagnostics';
      const result=DiagnosticLogSchema.parse(await (await app.request(path)).json());
      expect(result.entries).toEqual(expect.arrayContaining([
        expect.objectContaining({source:'api',action:'通道测试',code:'UPSTREAM_AUTH',status:502,upstreamStatus:401}),
        expect.objectContaining({source:'model',role:'narrator',code:'UPSTREAM_AUTH'}),
        expect.objectContaining({source:'story',code:'OPENING_FALLBACK'}),
      ]));
      const dump=JSON.stringify(result)+readFileSync(join(world.path,'cache','diagnostics.json'),'utf8');
      for(const secret of [marker,fixtureUrl,fixtureChat,saveId]) expect(dump).not.toContain(secret);
      expect((await app.request(path,{method:'DELETE',headers:{origin:'https://other.invalid'}})).status).toBe(403);
      expect((await app.request(path,{method:'DELETE'})).ok).toBe(true);
      expect(await (await app.request(path)).json()).toMatchObject({entries:[]});
    }finally{runtime.close();}
  } finally {error.mockRestore();warn.mockRestore();world.cleanup();}
});
