import { z } from 'zod';
import { AgentRoleSchema } from './agents.ts';
import { PackRunSchema } from './prompt-packs.ts';
import { NarrativePresetConfigSchema } from './presets.ts';
import { ActiveStorySpineSchema } from './story-arcs.ts';
import { GranularitySchema, SlotIdSchema } from './taxonomy.ts';

export const LENS_GROUPS = {
  rules:'总纲', pack:'预设', player:'玩家世界书', scene:'场景与人物', history:'对话历史', state:'状态与记忆',
  lore:'词条', input:'本轮输入', ending:'收尾', protected:'遮蔽',
} as const;
export const LensGroupSchema=z.enum(['rules','pack','player','scene','history','state','lore','input','ending','protected']);
export type LensGroup=z.infer<typeof LensGroupSchema>;
const count=z.int().nonnegative();
export const LensBlockSchema=z.strictObject({
  group:LensGroupSchema,title:z.string().max(300), role:z.enum(['system','user','assistant']),
  chars:count, text:z.string().optional(), masked:z.string().optional(),cache:z.boolean().optional(),slot:count.optional(),
});
export type LensBlock=z.infer<typeof LensBlockSchema>;
export const LensUsageSchema=z.strictObject({inputTokens:count,outputTokens:count,cacheReadTokens:count,cacheWriteTokens:count});
export const LensArcSourceSchema=z.strictObject({
  id:z.string().min(1),
  title:z.string().min(1).max(200),
  placed:z.boolean(),
  slot:SlotIdSchema.optional(),
  granularity:GranularitySchema.optional(),
  reason:z.string().max(120).optional(),
});
export type LensArcSource=z.infer<typeof LensArcSourceSchema>;
export const LensStoryTraceSchema=z.strictObject({
  spines:z.array(ActiveStorySpineSchema),
  arcSources:z.array(LensArcSourceSchema),
});
export type LensStoryTrace=z.infer<typeof LensStoryTraceSchema>;
export const LensViewSchema=z.strictObject({
  mode:z.enum(['preview','recorded','frozen','local','unavailable']),
  kind:z.enum(['opening','normal','swipe','continue','after_edit','preview']),
  nodeId:z.string().optional(), headNodeId:z.string(), pack:PackRunSchema.optional(), blocks:z.array(LensBlockSchema),
  usage:LensUsageSchema.optional(),capacity:count.optional(), used:count.optional(), unit:z.enum(['chars','tokens']).optional(),
  excluded:count.optional(),truncated:count.optional(), notice:z.array(z.string().max(200)),
  storyTrace:LensStoryTraceSchema.optional(),
});
export type LensView=z.infer<typeof LensViewSchema>;
export const LensQuerySchema=z.strictObject({nodeId:z.string().min(1).max(120).optional()});
export const LensPreviewSchema=z.strictObject({input:z.string().max(100000).default(''),config:NarrativePresetConfigSchema.optional()});
export type LensPreview=z.infer<typeof LensPreviewSchema>;
export const RoleTextSchema=z.array(z.strictObject({role:AgentRoleSchema,text:z.string()}));
