import { z } from 'zod';
import { NonemptyStringSchema as text, PositiveIntSchema, TimestampSchema } from './common.ts';
import { REALM_MAJORS, realmRank } from './realm.ts';
import { RegionSchema } from './taxonomy.ts';

export const isCrisisTag = (value: unknown) => value === 'crisis:periodic' || value === 'crisis:irregular';
export const CrisisPoolSchema = z.enum(['periodic', 'irregular']);
export type CrisisPool = z.infer<typeof CrisisPoolSchema>;
export const CrisisStageSchema = z.enum(['latent', 'erupted', 'escalating', 'resolved', 'subsided']);
export type CrisisStage = z.infer<typeof CrisisStageSchema>;
const probability = z.number().min(0).max(1);
const realm = z.enum(REALM_MAJORS);
const line = text.max(600);
const identifiers = z.array(text.max(128)).max(32);
const fields = {
  id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/u),
  title: text.max(80), category: text.max(48),
  regions: z.array(RegionSchema).min(1).max(6), minRealm: realm, maxRealm: realm,
  weight: z.number().positive().max(10000), cooldownYears: z.int().min(0).max(1000),
  triggers: z.strictObject({
    region: RegionSchema.optional(), path: z.enum(['zheng', 'mo', 'undecided', 'yuanrong']).optional(),
    polarity: z.enum(['positive', 'neutral', 'negative']).optional(), minRealm: realm.optional(),
    multiplier: z.number().positive().max(10),
  }).optional(),
  villainNpcIds: identifiers, factionIds: identifiers,
  omen: line, eruption: line, escalation: line, resolutionHooks: z.array(line).min(2).max(8),
};

const periodic = z.strictObject({ ...fields, poolType: z.literal('periodic') });
const irregular = z.strictObject({ ...fields, poolType: z.literal('irregular'), baseProbability: probability });
const validRange = (item: z.infer<typeof periodic> | z.infer<typeof irregular>) =>
  realmRank(item.minRealm) <= realmRank(item.maxRealm);
const privateFields = { secretHint: line.optional() };
export const CrisisTemplateSchema = z.discriminatedUnion('poolType', [
  periodic.extend(privateFields), irregular.extend(privateFields),
]).refine(validRange, 'Inverted realm range');
export const PublicCrisisTemplateSchema = z.discriminatedUnion('poolType', [periodic, irregular])
  .refine(validRange, 'Inverted realm range');
export type CrisisTemplate = z.infer<typeof CrisisTemplateSchema>;
export type PublicCrisisTemplate = z.infer<typeof PublicCrisisTemplateSchema>;
export const CrisisCatalogQuerySchema = z.strictObject({
  poolType: CrisisPoolSchema.optional(), region: RegionSchema.optional(), realm: realm.optional(),
});
export type CrisisCatalogQuery = z.infer<typeof CrisisCatalogQuerySchema>;
export const CrisisConfigSchema = z.strictObject({
  periodicEnabled: z.boolean(), irregularEnabled: z.boolean(), irregularProbability: probability,
  maxActivePeriodic: z.int().min(0).max(12), maxActiveIrregular: z.int().min(0).max(12),
});
export type CrisisConfig = z.infer<typeof CrisisConfigSchema>;
export const DEFAULT_CRISIS_CONFIG: CrisisConfig = {
  periodicEnabled: true, irregularEnabled: true, irregularProbability: 0.1,
  maxActivePeriodic: 2, maxActiveIrregular: 2,
};
export const CrisisConfigPatchSchema = CrisisConfigSchema.partial().refine((patch) => Object.keys(patch).length > 0);
export type CrisisConfigPatch = z.infer<typeof CrisisConfigPatchSchema>;
export const CrisisDrawSchema = z.strictObject({
  poolType: CrisisPoolSchema, randomCheck: z.boolean().optional(), seed: text.max(128).optional(),
}).refine((v) => !v.randomCheck || v.poolType === 'irregular');
export type CrisisDraw = z.infer<typeof CrisisDrawSchema>;
export const CrisisPatchSchema = z.strictObject({
  stage: CrisisStageSchema.optional(), response: text.max(600).optional(),
}).refine(({ stage, response }) => !!(stage || response));
export type CrisisPatch = z.infer<typeof CrisisPatchSchema>;
export const CrisisEventSchema = z.strictObject({
  stage: CrisisStageSchema, gameYear: PositiveIntSchema, realDayKey: z.iso.date(), text,
  response: text.nullable(), createdAt: TimestampSchema,
});
export const SaveCrisisSchema = z.strictObject({
  id: text, templateId: text, title: text, category: text, poolType: CrisisPoolSchema,
  regions: z.array(RegionSchema), stage: CrisisStageSchema, startYear: PositiveIntSchema,
  publicText: text, events: z.array(CrisisEventSchema),
});
export type SaveCrisis = z.infer<typeof SaveCrisisSchema>;
export const CrisisStateSchema = z.strictObject({
  config: CrisisConfigSchema, active: z.array(SaveCrisisSchema), history: z.array(SaveCrisisSchema),
  cooldowns: z.array(z.strictObject({ templateId: text, untilYear: PositiveIntSchema })),
});
export type CrisisState = z.infer<typeof CrisisStateSchema>;
export const CrisisDrawResultSchema = z.strictObject({
  crisis: SaveCrisisSchema.nullable(), reason: z.enum(['drawn', 'disabled', 'at_capacity', 'no_candidate', 'quiet']),
});
export type CrisisDrawResult = z.infer<typeof CrisisDrawResultSchema>;
