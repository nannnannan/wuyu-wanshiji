import { z } from 'zod';

export const PACKS = {
  eclipse: { title:'Eclipse', edition:'v4.2.0', count:201, orders:[100001] },
  ny: { title:'Ny-Gemini', edition:'1.4.6 · SogonSigon', count:104, orders:[100001,100000] },
  v085: { title:'v0.85', edition:'- _', count:104, orders:[100001] },
  wave: { title:'我即浪潮', edition:'1214 · Clarté', count:163, orders:[100001] },
} as const;
export const PackIdSchema = z.enum(['eclipse','ny','v085','wave']);
export type PackId = z.infer<typeof PackIdSchema>;
const role = z.enum(['system','user','assistant']);
const slot = z.int().nonnegative().max(200);
const override = z.strictObject({
  slot, enabled:z.boolean().optional(), role:role.optional(), text:z.string().max(170000).refine(s=>!s.includes('\0')).optional(),
  depth:z.int().min(-1).max(999).optional(),
});
export type PackEdit = z.infer<typeof override>;
export const PackChoiceSchema = z.strictObject({
  id:PackIdSchema, profile:z.literal([100000,100001]).default(100001),
  edits:z.array(override).max(201).default([]), order:z.array(slot).max(201).optional(),
  sampling:z.boolean().default(true), outputLimit:z.boolean().default(false), mixNative:z.boolean().default(false),
  bindings:z.array(z.strictObject({key:z.string().min(1).max(100),value:z.string().max(8000)})).max(10).optional(),
}).refine(({id,profile,edits,order})=>{
  const pack=PACKS[id];
  return pack.orders.some(p=>p===profile) && edits.every(e=>e.slot<pack.count)
    && new Set(edits.map(e=>e.slot)).size===edits.length
    && edits.reduce((n,e)=>n+(e.text?.length??0),0)<=500000
    && (!order || (order.length===pack.count && order.every(i=>i<pack.count) && new Set(order).size===order.length));
},'请核对模块顺序、方案和改写总长度。');
export type PackChoice = z.infer<typeof PackChoiceSchema>;
export const PackRunSchema=z.strictObject({
  id:PackIdSchema,profile:z.literal([100000,100001]),sampling:z.boolean(),outputLimit:z.boolean(),
  enabled:z.int().nonnegative(),variables:z.array(slot),omitted:z.array(slot),unresolved:z.array(z.string().max(100)).max(50),
  cost:z.int().nonnegative(), context:z.int().positive(), maxOutput:z.int().positive().optional(),
});
export type PackRun=z.infer<typeof PackRunSchema>;
export const PackOriginSchema=z.strictObject({id:PackIdSchema,slot:slot.optional(),role,squash:z.boolean().optional(),
  type:z.enum(['module','newChat','continue','persona','scene','world','examples','personality'])});
export type PackOrigin=z.infer<typeof PackOriginSchema>;
export const StoryAppendixSchema=z.strictObject({
  options:z.array(z.string().min(1).max(400)).max(8).optional(),
  summary:z.string().min(1).max(2400).optional(),time:z.string().min(1).max(300).optional(),
});
export type StoryAppendix=z.infer<typeof StoryAppendixSchema>;
export const PackParamsSchema = z.strictObject({
  temperature:z.number(), topP:z.number(), topK:z.int(), context:z.int(), maxOutput:z.int(), stream:z.boolean(),
  thinking:z.enum(['auto','off','low','medium','high']), squash:z.boolean(),
});
export const PackModuleSchema = z.strictObject({
  slot, identifier:z.string().min(1).max(100), name:z.string().max(256), role, text:z.string().max(170000),
  marker:z.boolean(), depth:z.int().min(-1).max(999), priority:z.int(), trigger:z.array(z.string().max(40)),
  systemPrompt:z.boolean(), forbidOverrides:z.boolean(),
});
export type PackModule = z.infer<typeof PackModuleSchema>;
export const PromptPackSchema = z.strictObject({
  id:PackIdSchema, filename:z.string().max(120), digest:z.string().regex(/^[a-f0-9]{64}$/u),
  params:PackParamsSchema, modules:z.array(PackModuleSchema).max(201),
  profiles:z.array(z.strictObject({id:z.literal([100000,100001]), order:z.array(slot), enabled:z.array(slot)})).min(1).max(2),
  extensions:z.array(z.string().max(100)), regex:z.int().nonnegative(), scripts:z.int().nonnegative(),
  formats:z.strictObject({newChat:z.string(),continue:z.string(),world:z.string(),scenario:z.string(),personality:z.string()}),
});
export type PromptPack = z.infer<typeof PromptPackSchema>;
export const PackAvailabilitySchema=z.array(z.strictObject({id:PackIdSchema,available:z.boolean()}));
export const PACK_ROLES = {system:'系统',user:'用户',assistant:'助手'} as const;
export const PACK_MARKERS:Readonly<Record<string,string>>={
  personaDescription:'玩家人设',worldInfoBefore:'世界总纲',worldInfoAfter:'当回词条',charDescription:'人物与场景',
  charPersonality:'人物性情',scenario:'当前情境',dialogueExamples:'人物语料',chatHistory:'聊天记录',
};
export function packRows(pack:PromptPack, choice:PackChoice){
  const profile=pack.profiles.find(p=>p.id===choice.profile);
  if(pack.id!==choice.id||!profile)throw new Error('预设与编排不一致。');
  const active=new Set(profile.enabled), listed=new Set(profile.order);
  const overrides = new Map(choice.edits.map(e=>[e.slot,e]));
  const order=choice.order??[...profile.order,...pack.modules.filter(m=>!listed.has(m.slot)).map(m=>m.slot)];
  return order.map(slot=>{
    const original=pack.modules[slot]!;
    const tweak=overrides.get(slot);
    const edit=original.marker?undefined:tweak;
    return {...original,text:edit?.text??original.text,depth:edit?.depth??original.depth,role:edit?.role??original.role,listed:listed.has(slot),
      enabled:tweak?.enabled??active.has(slot), changed:!!tweak};
  });
}
export type PackRow=ReturnType<typeof packRows>[number];
export function updatePackEdit(choice:PackChoice, slot:number, patch:Partial<Omit<PackEdit,'slot'>>|null):PackChoice{
  const edits=choice.edits.filter(e=>e.slot!==slot);
  if(patch)edits.push({slot,...choice.edits.find(e=>e.slot===slot),...patch});
  return {...choice,edits};
}
