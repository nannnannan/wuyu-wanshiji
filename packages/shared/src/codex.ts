import { z } from 'zod';
import { NonemptyStringSchema as text, NonnegativeIntSchema as count } from './common.ts';
import { LoreIdSchema } from './lore.ts';
import { CategoryCodeSchema, RegionSchema } from './taxonomy.ts';

export const CodexScopeSchema = z.enum(['seen', 'all']);
export type CodexScope = z.infer<typeof CodexScopeSchema>;
export const CodexDetailQuerySchema = z.strictObject({ scope: CodexScopeSchema.default('seen') });
export type CodexDetailQuery = z.input<typeof CodexDetailQuerySchema>;
const pageNumber = z.union([z.int(), z.string().regex(/^[1-9][0-9]{0,8}$/u).transform(Number)]);
export const CodexQuerySchema = CodexDetailQuerySchema.extend({
  q: z.string().max(120).refine(value => !value.includes('\0')).transform(value => value.trim()).optional(),
  category: CategoryCodeSchema.optional(), region: RegionSchema.optional(),
  page: pageNumber.pipe(z.int().min(1).max(999_999_999)).default(1),
  pageSize: pageNumber.pipe(z.int().min(1).max(60)).default(24),
});
export type CodexQuery = z.input<typeof CodexQuerySchema>;

// Deliberately smaller than PublicLoreEntry. Even a list, count or link should
// tell the reader nothing about hidden branches, gates or simulation metadata.
export const CodexCardSchema = z.strictObject({
  id: LoreIdSchema, title: text, category: CategoryCodeSchema, region: RegionSchema,
  summary: text, seen: z.boolean(), source: z.enum(['master', 'dynamic']),
});
export type CodexCard = z.infer<typeof CodexCardSchema>;
export const CodexListSchema = z.strictObject({
  headNodeId: text, scope: CodexScopeSchema, page: z.int().positive(), pageSize: z.int().min(1).max(60),
  total: count, seenCount: count, publicCount: count,
  categories: z.array(z.strictObject({ category: CategoryCodeSchema, count })),
  regions: z.array(z.strictObject({ region: RegionSchema, count })),
  items: z.array(CodexCardSchema).max(60),
});
export type CodexList = z.infer<typeof CodexListSchema>;
export const CodexDetailSchema = CodexCardSchema.extend({
  headNodeId: text, content: text, seenReasons: z.array(text),
  related: z.array(CodexCardSchema).max(12),
});
export type CodexDetail = z.infer<typeof CodexDetailSchema>;
