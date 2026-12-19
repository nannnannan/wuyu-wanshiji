import { describe, expect, it, vi } from 'vitest';
import {
  ChannelProbeResponseSchema, ChannelSettingsRequestSchema, HealthResponseSchema, ProviderKindSchema, RoleRoutingResponseSchema,
} from '../packages/shared/src/index.ts';
import { roleRoutingCatalog } from '../apps/server/src/api/http/settings.ts';
import { applyRoleRoutingPatch, LocalConfigV2 } from '../apps/server/src/infra/config.ts';
import { CapsStore, createModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { AttemptRecord, ModelCall, ModelFetch, ModelSpec, StreamEvent } from '../apps/server/src/infra/router/index.ts';
import { openaiResponses as adapter } from '../apps/server/src/infra/router/adapters/openai-responses.ts';
import { responseComplete } from '../apps/server/src/infra/router/types.ts';
import { collect, openaiJson, sseData, sseEvent, sseResponse, targets } from './router-fixtures.ts';

// No provider table, persisted overrides, credentials or saved data are required by this suite.
vi.mock('node:fs', async (original) => ({
  ...await original<typeof import('node:fs')>(),
  readFileSync(path: string) {
    if (path !== 'virtual:responses-rules') throw new Error('Unexpected file read');
    return '{"schemaVersion":1,"rules":[]}';
  },
}));
const capsStore = () => new CapsStore({ rulesFile: 'virtual:responses-rules', overrideFile: false });
const spec = { kind: 'openai_responses', channel: 'rx', model: 'fixture', apiKey: 'FAKE_CHANNEL_SECRET' } satisfies ModelSpec;
const channel = { id: spec.channel, kind: spec.kind, models: [spec.model], minDispatchGapMs: 0, apiKey: spec.apiKey };
const defaults = { channel: channel.id, model: spec.model, fallback: [] };
const textCall: ModelCall = {
  role: 'narrator', output: { type: 'text' }, stream: false, priority: 0,
  messages: [{ kind: 'turn', role: 'user', text: '渡口' }],
};
const jsonCall = {
  ...textCall, output: { type: 'json', name: 'verdict', schema: HealthResponseSchema.pick({ ok: true }) },
} satisfies ModelCall;
const bodyOf = (init: RequestInit) => JSON.parse(String(init.body));
const wireUsage = { input_tokens: 1234, input_tokens_details: { cached_tokens: 1024 },
  output_tokens: 50, output_tokens_details: { reasoning_tokens: 36 } };
const usage = { inputTokens: 1234, cacheReadTokens: 1024, outputTokens: 50, cacheWriteTokens: 0 };
const outputText = (text: string) => ({ type: 'output_text', text });
const message = (text: string) => ({ type: 'message', role: 'assistant', status: 'completed', content: [outputText(text)] });
const fn = (args: string, name = 'verdict') => ({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name, arguments: args });
const complete = (...output: unknown[]) => ({ status: 'completed', error: null, incomplete_details: null, output, usage: wireUsage });
const ok = (text = '好') => Response.json(complete(message(text)));
const delta = (text: string, index = 0) => sseEvent('response.output_text.delta', { delta: text, output_index: index, content_index: 0 });
const done = (...output: unknown[]) => sseEvent('response.completed', { response: complete(...output) });
const unsupported = (param: string) => Response.json({ error: { code: 'unsupported_parameter', param } }, { status: 400 });
const routerWith = (fetch: ModelFetch, caps = capsStore()) => createModelRouter({
  channels: [channel], defaults, fetch, caps, sleep: async () => {},
});

describe('OpenAI Responses request and channel contract', () => {
  it.each([
    [undefined, 'https://api.openai.com/v1/responses'],
    ['https://bridge.invalid/gateway/v1///', 'https://bridge.invalid/gateway/v1/responses'],
    ['http://localhost:9000/v1/responses/', 'http://localhost:9000/v1/responses'],
    ['https://bridge.invalid/proxy/responses', 'https://bridge.invalid/proxy/responses'],
    ['https://bridge.invalid/custom', 'https://bridge.invalid/custom/responses'],
  ])('normalizes %s without duplicating a route or sharing Chat fields', (baseUrl, expected) => {
    const signal = new AbortController().signal;
    const request = adapter.build({ ...textCall, signal }, { ...spec, ...(baseUrl ? { baseUrl } : {}) }, capsStore().resolve(spec));
    expect(request.url).toBe(expected);
    expect(request.init.method).toBe('POST');
    expect(request.init.redirect).toBe('error');
    expect(request.init.signal).toBe(signal);
    expect(new Headers(request.init.headers).get('authorization')).toBe('Bearer ' + spec.apiKey);
    expect(bodyOf(request.init)).toEqual({
      model: spec.model, stream: false, store: false, input: [{ role: 'user', content: '渡口' }],
    });
  });

  it.each(['file:///private', 'https://bad:secret@bridge.invalid/v1', 'https://bridge.invalid?key=test',
    'https://bridge.invalid/v1#key', 'https://bridge.invalid/v1/chat/completions', 'https://bridge.invalid/embeddings',
  ])('does not dispatch to an unsafe or conflicting URL %s', (baseUrl) => {
    expect(() => adapter.build(textCall, { ...spec, baseUrl }, capsStore().resolve(spec))).toThrow(/parameters/u);
  });

  it('maps history, injections, sampling, reasoning and only explicit output limits', () => {
    const call: ModelCall = { ...textCall, stream: true, maxOutputTokens: 600, thinking: 'high',
      sampling: { temperature: 0, topP: 0.8, topK: 20 }, messages: [
        { kind: 'system', zone: 'Z1', text: '甲', cacheBreakpoint: true },
        { kind: 'system', zone: 'Z2', text: '乙' },
        { kind: 'turn', role: 'assistant', text: '丙' },
        { kind: 'injection', label: 'state', depth: 1, text: '丁' },
        ...textCall.messages,
      ] };
    const caps = capsStore().resolve(spec);
    expect(bodyOf(adapter.build(call, spec, caps).init)).toEqual({
      input: [{ role: 'system', content: '甲\n\n乙' }, { role: 'assistant', content: '丙' },
        { role: 'system', content: '丁' }, { role: 'user', content: '渡口' }],
      model: spec.model, stream: true, store: false, temperature: 0, top_p: 0.8, reasoning: { effort: 'high' }, max_output_tokens: 600,
    });
    const fallback = bodyOf(adapter.build({ ...call, thinking: 'off' }, spec, { ...caps, midSystem: false, exclusiveTempTopP: true }).init);
    expect(fallback.input.at(-1)).toEqual({ role: 'user', content: '【天道】丁【/天道】\n\n渡口' });
    expect(fallback).not.toHaveProperty('top_p');
    expect(fallback).not.toHaveProperty('reasoning');
  });

  it('preserves all three existing providers and resolves roles without handing off credentials', async () => {
    expect(ProviderKindSchema.options).toEqual(expect.arrayContaining(['openai_compat', 'anthropic', 'gemini', spec.kind]));
    const config = applyRoleRoutingPatch(LocalConfigV2.parse({ configVersion: 2, channels: ChannelSettingsRequestSchema.parse([channel]) }),
      { defaults, roles: { narrator: { binding: { channel: 'rx', model: 'bound', fallback: [] },
        tuning: { temperature: 0.2, thinking: 'low' }, context: { maxOutputTokens: 50 } } } });
    const catalog = RoleRoutingResponseSchema.parse(roleRoutingCatalog(config));
    expect(catalog.roles.find(r => r.role === 'narrator')?.effective).toMatchObject({ kind: spec.kind, source: 'role', model: 'bound' });
    expect(JSON.stringify(catalog)).not.toContain(spec.apiKey);
    const fetch = vi.fn<ModelFetch>(async () => ok());
    const router = createModelRouter({ ...config, fetch, caps: capsStore() });
    const result = await router.call({ ...textCall, maxOutputTokens: 200 });
    expect(result.target).toEqual({ channel: 'rx', model: 'bound', kind: spec.kind });
    expect(bodyOf(fetch.mock.calls[0]![1])).toMatchObject({ model: 'bound', temperature: 0.2, reasoning: { effort: 'low' }, max_output_tokens: 50 });
    expect(JSON.stringify(result)).not.toContain(spec.apiKey);
  });

  it('keeps embedding and reranking on capable channels in both settings and the router', async () => {
    const models = ['test-embedding', 'test-reranker'];
    const only = { configVersion: 2, defaults, channels: [{ ...channel, models }] };
    for (const service of ['embedding', 'reranker']) {
      expect(LocalConfigV2.safeParse({ ...only, services: { [service]: { binding: { channel: 'rx', model: models[0] } } } }).success).toBe(false);
    }
    const catalog = roleRoutingCatalog(LocalConfigV2.parse(only));
    expect(catalog.services.embedding.effective).toBeNull();
    expect(catalog.services.reranker.effective).toBeNull();
    const config = LocalConfigV2.parse({ ...only, channels: [...only.channels,
      { id: 'embed', kind: 'gemini', apiKey: 'FAKE', models: [models[0]] },
      { id: 'rank', kind: 'openai_compat', baseUrl: 'https://fixture.invalid/v1', models }] });
    const { services } = roleRoutingCatalog(config);
    expect(services.embedding.effective?.channel).toBe('embed');
    expect(services.reranker.effective?.channel).toBe('rank');
    const fetch = vi.fn<ModelFetch>();
    const router = createModelRouter({ ...config, fetch, caps: capsStore() });
    expect(router.embeddingTarget()?.channel).toBe('embed');
    expect(router.rerankTarget()?.channel).toBe('rank');
    expect(router.embeddingTarget(models[0], 'rx')).toBeUndefined();
    expect(router.rerankTarget(models[1], 'rx')).toBeUndefined();
    await expect(router.embed('x', spec)).rejects.toMatchObject({ kind: 'param' });
    await expect(router.rerank('x', ['y'], spec)).rejects.toMatchObject({ kind: 'param' });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Responses output and stream lifecycle', () => {
  it('accepts only public assistant text, never copies reasoning or tool arguments to text results, and counts usage once', async () => {
    const data = complete(
      { type: 'reasoning', summary: [outputText('PRIVATE')], content: [outputText('PRIVATE')] },
      { type: 'message', role: 'assistant', content: [outputText('甲'), { type: 'reasoning_text', text: 'PRIVATE' }, outputText('乙')] },
      fn('{"detail":"PRIVATE"}'), { ...message('PRIVATE'), role: 'user' }, message('丙'),
    );
    for (const stream of [false, true]) {
      const events: StreamEvent[] = [];
      const fetch = async () => stream ? sseResponse(sseEvent('response.completed', { response: data })) : Response.json(data);
      const result = await routerWith(fetch).call({ ...textCall, stream }, { onEvent: e => events.push(e) });
      expect(result).toMatchObject({ text: '甲乙丙', stopReason: 'end', usage });
      expect(events).toEqual([{ type: 'text', delta: '甲乙丙' }, { type: 'usage', usage }, { type: 'stop', reason: 'end' }]);
      expect(JSON.stringify([events, result])).not.toContain('PRIVATE');
      expect(result).not.toHaveProperty('toolCalls');
    }
    expect(adapter.final({ output_text: '兼容' }).text).toBe('兼容');
  });

  it('joins arbitrary byte cuts, suppresses reasoning, and does not repeat done parts or complete snapshots', async () => {
    const hidden = 'PRIVATE';
    const source = '\uFEFF:ping\r\n\r\n' + sseEvent('response.created', { response: { status: 'in_progress', error: null } })
      + sseEvent('response.reasoning_summary_text.delta', { delta: hidden })
      + sseEvent('response.reasoning_text.delta', { delta: hidden })
      + sseEvent('response.output_item.added', { output_index: 1, item: { id: 'm', type: 'message', content: [] } })
      + delta('𠮷', 1) + sseData({ type: 'response.output_text.delta', item_id: 'm', delta: '灯' })
      + sseEvent('response.output_text.done', { output_index: 1, text: '𠮷灯' })
      + sseEvent('response.content_part.done', { output_index: 1, part: outputText('𠮷灯') })
      + sseEvent('response.content_part.done', { output_index: 1, content_index: 1, part: outputText('🌿') })
      + sseEvent('response.output_item.done', { output_index: 1, item: { ...message(''), content: [outputText('𠮷灯'), outputText('🌿')] } })
      + done({ type: 'reasoning', summary: [outputText(hidden)] }, message('𠮷灯🌿。')) + delta('PRIVATE');
    for (const sizes of [[1], [7, 2, 35], [50000]]) {
      const events = await collect(adapter.stream(sseResponse(source, sizes)));
      expect(events.filter(e => e.type !== 'reasoning')).toEqual([
        ...['𠮷', '灯', '🌿', '。'].map(delta => ({ type: 'text', delta })),
        { type: 'usage', usage }, { type: 'stop', reason: 'end' },
      ]);
      expect(JSON.stringify(events)).not.toContain(hidden);
    }
  });

  it.each([true, false])('finishes without waiting for a socket close or [DONE] (named event = %s)', async named => {
    const cancel = vi.fn();
    const response = complete(message('完成'));
    const source = named ? 'event: response.completed\n' + sseData({ response }) : sseData({ type: 'response.completed', response });
    const body = new ReadableStream({ start(ctrl) { ctrl.enqueue(Buffer.from(source)); }, cancel });
    const result = await collect(adapter.stream(new Response(body), AbortSignal.timeout(800)));
    expect(result.at(-1)).toEqual({ type: 'stop', reason: 'end' });
    expect(cancel).toHaveBeenCalledWith(responseComplete);
  });

  it.each(['', 'data: [DONE]\n\n', 'data: {bad}\n\n', sseEvent('response.output_text.done', { text: '半截' }),
    sseEvent('response.output_item.done', { item: message('半截') }) + 'data: [DONE]\n\n',
  ])('rejects interrupted streams even after a part was finished (%#)', async tail => {
    await expect(collect(adapter.stream(sseResponse(delta('半截') + tail)))).rejects.toMatchObject({ kind: 'parse' });
  });

  it.each([
    ['incomplete', 'max_output_tokens', 'length', '半截'], ['incomplete', 'content_filter', 'safety', ''],
    ['cancelled', '', 'aborted', ''], ['canceled', '', 'aborted', ''],
  ])('maps %s / %s for both transports', async (status, reason, stopReason, text) => {
    const response = { ...complete(message('半截')), status, incomplete_details: reason ? { reason } : null };
    expect(adapter.final(response)).toEqual({ stopReason, text, usage });
    const events = await collect(adapter.stream(sseResponse(sseEvent('response.' + status, { response }))));
    expect(events).toEqual([...(text ? [{ type: 'text', delta: text }] : []), { type: 'usage', usage }, { type: 'stop', reason: stopReason }]);
  });

  it('never publishes a refusal as narrative, even with mixed content or a missing refusal in the last snapshot', async () => {
    const part = { type: 'refusal', refusal: 'PRIVATE' };
    const response = complete({ ...message(''), content: [outputText('PRIVATE'), part] }, fn('PRIVATE'));
    expect(adapter.final(response)).toEqual({ text: '', stopReason: 'refusal', usage });
    for (const refused of [sseEvent('response.refusal.delta', { delta: 'PRIVATE' }), sseEvent('response.refusal.done', part),
      sseEvent('response.content_part.added', { part }), sseEvent('response.output_item.done', { item: response.output[0] })]) {
      const events = await collect(adapter.stream(sseResponse(refused + delta('PRIVATE') + done(fn('PRIVATE')))));
      expect(events).toEqual([{ type: 'usage', usage }, { type: 'stop', reason: 'refusal' }]);
    }
  });

  it.each(['queued', 'in_progress', 'unrecognized', 'failed'])('rejects non-final or malformed JSON status %s', status => {
    expect(() => adapter.final({ ...complete(message('半截')), status })).toThrow(/invalid or incomplete/u);
    expect(() => adapter.final({ choices: [{ message: { content: 'wrong protocol' } }] })).toThrow(/invalid or incomplete/u);
  });
});

describe('Responses validation, channel probe and degraded requests',()=>{
  it.each(['schema','tools','prompt'] as const)('sends and validates %s using the provider protocol',async mode=>{
    const requests:Record<string,any>[]=[];
    const router=routerWith(async(url,init)=>{
      expect(url).toBe('https://api.openai.com/v1/responses');
      const body=bodyOf(init);requests.push(body);
      return mode==='tools'?Response.json(complete(fn('{"ok":true}'))):ok('{"ok":true}');
    });
    const result=await router.call({...jsonCall,structuredModePreference:mode});
    expect(result.json).toEqual({ok:true});
    expect(result.structuredMode).toBe(mode);
    expect(requests).toHaveLength(1);
    const [wire]=requests;
    expect(wire).not.toHaveProperty('response_format');
    expect(wire).toHaveProperty('store',false);
    if(mode==='schema')expect(wire).toMatchObject({text:{format:{name:'verdict',strict:true,type:'json_schema',schema:{additionalProperties:false}}}});
    if(mode==='tools')expect(wire).toMatchObject({tool_choice:{name:'verdict',type:'function'},tools:[{name:'verdict',type:'function'}],parallel_tool_calls:false});
    if(mode==='prompt')expect(JSON.stringify(wire!.input)).toContain('只返回一个可解析');
  });
  it('validates partial function-call arguments and keeps them out of the player stream',async()=>{
    const wire=sseEvent('response.output_item.added',{item:fn(''),output_index:1})
      +sseEvent('response.function_call_arguments.delta',{item_id:'fc_1',delta:'{"ok":'})
      +sseEvent('response.function_call_arguments.delta',{item_id:'fc_1',delta:'true}'})
      +sseEvent('response.function_call_arguments.done',{item_id:'fc_1',arguments:'{"ok":true}'})+done();
    const router=routerWith(async()=>sseResponse(wire));
    const events:StreamEvent[]=[];
    const result=await router.call({...jsonCall,structuredModePreference:'tools',stream:true},{onEvent:e=>events.push(e)});
    expect(result.json).toEqual({ok:true});
    expect(result).not.toHaveProperty('toolCalls');
    expect(events.some(e=>e.type==='text')).toBe(false);
  });
  it('learns only the two rejected fields and reuses the negotiated settings',async()=>{
    const seen:Record<string,any>[]=[];
    const router=routerWith(async(_url,init)=>{
      const wire=bodyOf(init);seen.push(wire);
      return wire.temperature!==undefined?unsupported('temperature'):wire.top_p!==undefined?unsupported('top_p'):ok('重试成功');
    });
    const call={...textCall,thinking:'high' as const,sampling:{temperature:1,topP:1},retryMaxAttempts:2};
    expect((await router.call(call)).text).toBe('重试成功');
    expect(seen).toHaveLength(3);
    expect(seen[1]).not.toHaveProperty('temperature');
    expect(seen[2]).toMatchObject({reasoning:{effort:'high'}});
    expect(seen[2]).not.toHaveProperty('top_p');
    await router.call(call);
    expect(seen).toHaveLength(4);
    expect(seen[3]).toEqual(seen[2]);
  });
  it('negotiates nested Responses-only fields and falls through to another transport on a rejected schema',async()=>{
    for(const [param,field] of [['reasoning.effort','reasoning'],['max_output_tokens','max_output_tokens']] as const){
      const calls:Record<string,any>[]=[];
      const router=routerWith(async(_url,init)=>{
        const req=bodyOf(init);calls.push(req);
        return Object.hasOwn(req,field)?unsupported(param):ok();
      });
      expect((await router.call({...textCall,thinking:'high',maxOutputTokens:512})).text).toBe('好');
      expect(calls).toHaveLength(2);
      expect(calls[1]).not.toHaveProperty(field);
    }
    const modes:string[]=[];
    const router=routerWith(async(_url,init)=>{
      const req=bodyOf(init);
      if(req.text){modes.push('schema');return unsupported('text.format');}
      if(req.parallel_tool_calls===false){modes.push('parallel');return unsupported('parallel_tool_calls');}
      modes.push('tools');
      return Response.json(complete(fn('{"ok":true}')));
    });
    expect(await router.call(jsonCall)).toMatchObject({json:{ok:true},structuredMode:'tools'});
    expect(modes).toEqual(['schema','parallel','tools']);
  });
  it('probes native schema, tools, streaming and usage, never forwarding a credential in its receipt',async()=>{
    const urls:string[]=[];
    const router=routerWith(async(url,init)=>{
      urls.push(url);const body=bodyOf(init);
      if(body.stream)return sseResponse(delta('通道就绪')+done(message('通道就绪')));
      if(body.tools)return Response.json(complete(fn('{"ok":true}','probe_result')));
      return ok('{"ok":true}');
    });
    const result=ChannelProbeResponseSchema.parse(await router.probeChannel('rx',{cache:true}));
    expect(result.caps).toMatchObject({maxOutputField:'max_output_tokens',jsonMode:'schema'});
    expect(result.cacheProbe.readTokens).toBe(1024);
    expect(urls).toHaveLength(5);
    expect(new Set(urls)).toEqual(new Set(['https://api.openai.com/v1/responses']));
    expect(JSON.stringify(result)).not.toContain(spec.apiKey);
  });
  it('rejects contradictory stream types without exposing hidden content',async()=>{
    const bad=sseEvent('response.reasoning_text.delta',{type:'response.output_text.delta',delta:'PRIVATE'});
    await expect(collect(adapter.stream(sseResponse(bad+done())))).rejects.toMatchObject({kind:'parse'});
    expect(adapter.classify(400,{error:{code:'context_length_exceeded'}})).toMatchObject({details:{hint:'context_window_exceeded'}});
  });
  it('does not switch to a backup model after visible deltas and honors mid-stream cancellation',async()=>{
    const fetch=vi.fn<ModelFetch>(async()=>sseResponse(delta('已写')+sseEvent('response.failed',{response:{status:'failed',error:{code:'server_error'}}})));
    const router=routerWith(fetch);
    const events:StreamEvent[]=[];
    await expect(router.call({...textCall,stream:true},{chain:[spec,targets.openai_compat],onEvent:e=>events.push(e)})).rejects.toMatchObject({kind:'retryable'});
    expect(events).toEqual([{type:'text',delta:'已写'}]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const ctrl=new AbortController();
    const stopped=await router.call({...textCall,stream:true,signal:ctrl.signal},{onEvent:e=>{if(e.type==='text')ctrl.abort();}});
    expect(stopped.stopReason).toBe('aborted');
  });
});
