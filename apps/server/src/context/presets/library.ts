import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { PACKS, PackIdSchema, PromptPackSchema, type PackId, type PromptPack } from '@wuyu/shared';
import { WORKSPACE_ROOT } from '../../infra/paths/index.ts';

// Bind each internal ID to the original bytes. Never browse the filesystem using request input.
export const PACK_FILES = {
  eclipse:['Eclipse_v4.2.0.json','60ca81b20a460316fc8753c5946ea295a3cf29213f0ea250199304c1e00c44b8'],
  ny:['Ny-Gemini-1.4.6_SogonSigon.json','458c73081cd3698442b3eb900d96987136740483222ee4ef56be4ecdebc58ff0'],
  v085:['v0.85_-_.json','f0f8c262973b3efd78bf36f53cc61a8f01c4180d16d3000db27a9c578dbf3020'],
  wave:['我即浪潮-1214-Clarté.json','c640e9ac326b24333e0d087e94dd0af9337fa9ffd94717b04bae87f68fb2b725'],
} as const;
export const packPath = (id:PackId)=>join(WORKSPACE_ROOT,'local-presets',PACK_FILES[id][0]);
const source=z.object({
  prompts:z.array(z.object({identifier:z.string(), name:z.string().nullish(), role:z.string().nullish(),
    content:z.string().nullish(),marker:z.boolean().optional(), injection_position:z.number().optional(),
    injection_depth:z.number().optional(),injection_order:z.number().optional(),injection_trigger:z.array(z.string()).optional(),
    system_prompt:z.boolean().optional(),forbid_overrides:z.boolean().optional()})),
  prompt_order:z.array(z.object({character_id:z.number(), order:z.array(z.object({identifier:z.string(),enabled:z.boolean()}))})),
  temperature:z.number(),top_p:z.number(),top_k:z.number(),openai_max_context:z.number(),openai_max_tokens:z.number(),
  stream_openai:z.boolean(),reasoning_effort:z.string(),squash_system_messages:z.boolean(),
  new_chat_prompt:z.string(),continue_nudge_prompt:z.string(),wi_format:z.string(),scenario_format:z.string(),personality_format:z.string(),
  extensions:z.record(z.string(),z.unknown()),
});
const cache = new Map<PackId,PromptPack>();
export function decodePack(id:PackId, bytes:Buffer):PromptPack {
  const [filename,expected]=PACK_FILES[id];
  const digest=createHash('sha256').update(bytes).digest('hex');
  if(digest!==expected)throw new Error('预设原件校验失败');
  const raw=source.parse(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/u,'')));
  const slots=new Map(raw.prompts.map((p,i)=>[p.identifier,i]));
  if(slots.size!==PACKS[id].count||raw.prompts.length!==slots.size)throw new Error('预设模块不完整');
  const scripts=z.object({scripts:z.array(z.unknown())}).safeParse(raw.extensions.tavern_helper);
  const regex=raw.extensions.regex_scripts;
  return PromptPackSchema.parse({
    id,filename,digest,params:{temperature:raw.temperature,topP:raw.top_p,topK:raw.top_k,
      context:raw.openai_max_context,maxOutput:raw.openai_max_tokens,stream:raw.stream_openai,
      thinking:raw.reasoning_effort,squash:raw.squash_system_messages},
    modules:raw.prompts.map((p,slot)=>({slot,identifier:p.identifier,name:p.name||p.identifier,role:p.role??'system',
      text:p.content??'',marker:p.marker??false,depth:p.injection_position===1?p.injection_depth??0:-1,
      priority:p.injection_order??100,trigger:p.injection_trigger??[],systemPrompt:p.system_prompt??false,forbidOverrides:p.forbid_overrides??false})),
    profiles:raw.prompt_order.map(p=>({id:p.character_id,order:p.order.map(e=>slots.get(e.identifier)),
      enabled:p.order.filter(e=>e.enabled).map(e=>slots.get(e.identifier))})),
    extensions:Object.keys(raw.extensions),regex:Array.isArray(regex)?regex.length:0,scripts:scripts.success?scripts.data.scripts.length:0,
    formats:{newChat:raw.new_chat_prompt,continue:raw.continue_nudge_prompt,world:raw.wi_format,
      scenario:raw.scenario_format,personality:raw.personality_format},
  });
}
export function readPack(id:PackId):PromptPack|undefined {
  const found=cache.get(id);
  if(found)return found;
  try {
    const pack=decodePack(id,readFileSync(packPath(id)));
    cache.set(id,pack);
    return pack;
  } catch { return undefined; }
}
export function availablePacks(){
  return PackIdSchema.options.map(id=>({id,available:!!readPack(id)}));
}
