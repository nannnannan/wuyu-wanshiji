import { z } from 'zod';
import { NonemptyStringSchema as text, NonnegativeIntSchema as count, PositiveIntSchema as positive, ProfileIdSchema, TimestampSchema } from './common.ts';
import { CATEGORY_BODY_SCHEMAS } from './body.ts';
import { RealmVisibilitySchema } from './realm.ts';
import { BindRuleSchema, RelationStageSchema } from './state.ts';
import { CANON_CATEGORY_CODES, RegionSchema } from './taxonomy.ts';
import type { CategoryCode } from './taxonomy.ts';

export const MatchRuleSchema = z.strictObject({
  scanDepth: z.int().min(0).max(12).optional(),
  speaker: z.enum(['any', 'player', 'npc']).optional(),
  secondary: z.strictObject({
    logic: z.enum(['AND_ANY', 'AND_ALL', 'NOT_ANY', 'NOT_ALL']), keys: z.array(text),
  }).optional(),
});
export type MatchRule = z.infer<typeof MatchRuleSchema>;
export { BindRuleSchema } from './state.ts';
export type { BindRule } from './state.ts';
export const SecretGateSchema = z.strictObject({
  relationMin: RelationStageSchema.optional(), flags: z.array(text).optional(),
  profiles: z.array(ProfileIdSchema).optional(),
});
export type SecretGate = z.infer<typeof SecretGateSchema>;
export const TimedRuleSchema = z.strictObject({
  stickyTurns: count.optional(), cooldownTurns: count.optional(),
  delayTurns: count.optional(), cooldownSeasons: count.optional(),
});
export type TimedRule = z.infer<typeof TimedRuleSchema>;

export const LoreIdSchema = z.string().regex(/^[a-z0-9][a-z0-9_.-]*$/u);
export type LoreId = z.infer<typeof LoreIdSchema>;
export const LoreKeySchema = z.strictObject({
  key: text.refine((key) => [...key].length >= 2 && !key.includes('\0')),
  kind: z.enum(['primary', 'alias', 'regex']), weight: z.number().default(1),
});
export type LoreKey = z.infer<typeof LoreKeySchema>;

const flag = z.union([z.literal([0, 1]), z.boolean()]).transform((value) => value ? 1 as const : 0 as const);
const dbFlag = z.literal([0, 1]);
const profiles = z.string().refine((value) => {
  if (value === '*') return true;
  const ids = value.split(',');
  return ids.every((id) => ProfileIdSchema.safeParse(id).success) && ids.length === new Set(ids).size;
});
const summary = text.refine((value) => {
  const chars = [...value].length;
  return chars >= 10 && chars <= 120 && !value.includes('\0');
});

const commonFields = {
  id: LoreIdSchema,
  title: text,
  region: RegionSchema,
  location_id: LoreIdSchema.nullable(),
  faction_id: LoreIdSchema.nullable(),
  alignment: z.enum(['zheng', 'zhongli', 'mo', 'tianting', 'difu', 'none']),
  importance: z.enum(['S', 'A', 'B']),
  activation: z.enum(['constant', 'bound', 'keyword', 'vector_only', 'manual']),
  priority: z.int().min(0).max(100),
  realm_visibility: RealmVisibilitySchema,
  summary_compact: summary,
  content_core: text,
  bind_json: BindRuleSchema,
  match_json: MatchRuleSchema,
  recursion: z.enum(['normal', 'non_recursable', 'no_further', 'delay_l1', 'delay_l2']),
  group_key: text.nullable(),
  group_priority: z.int(),
  group_override: dbFlag,
  group_weight: positive,
  timed_json: TimedRuleSchema,
  flavor_prob: z.int().min(1).max(100).nullable(),
  profiles,
  status: z.enum(['canon', 'deprecated']),
  version: positive,
  schema_version: positive,
  batch_id: text.nullable(),
  updated_at: TimestampSchema,
  keys: z.array(LoreKeySchema),
} as const;

function withCategoryBody<S extends z.ZodRawShape>(fields: S) {
  const entry = <C extends CategoryCode>(category: C) => z.strictObject({
    ...fields, category: z.literal(category), body_json: CATEGORY_BODY_SCHEMAS[category],
  });
  return z.discriminatedUnion('category', [
    entry('law_cosmology'), entry('realm_tribulation'), entry('obsession_heart'), entry('calendar_custom'),
    entry('sect_force'), entry('location_city'), entry('secret_realm'), entry('celestial_court'),
    entry('underworld_reincarnation'), entry('npc_core'), entry('npc_archetype'), entry('spirit_beast'),
    entry('art_technique'), entry('treasure_artifact'), entry('herb_flora'), entry('material_ore'),
    entry('pill_medicine'), entry('formation_array'), entry('talisman_puppet_gu'), entry('natal_talent'),
    entry('currency_trade'), entry('event_adventure'), entry('event_tianmo'), entry('rumor_lore'),
    ...CANON_CATEGORY_CODES.map(entry),
  ]);
}

type EditorialFields = {
  category: CategoryCode; flavor_prob: number | null; importance: 'S' | 'A' | 'B'; keys: LoreKey[];
};
function validateEditorial(row: EditorialFields, ctx: z.RefinementCtx) {
  if (row.flavor_prob !== null && row.category !== 'rumor_lore') {
    ctx.addIssue({ code: 'custom', path: ['flavor_prob'], message: 'only rumor_lore may set flavor probability' });
  }
  if (row.importance !== 'B' && !row.keys.some(({ kind }) => kind === 'primary')) {
    ctx.addIssue({ code: 'custom', path: ['keys'], message: 'S/A entries need a primary key' });
  }
  if (new Set(row.keys.map(({ key, kind }) => JSON.stringify([key, kind]))).size !== row.keys.length) {
    ctx.addIssue({ code: 'custom', path: ['keys'], message: 'duplicate lore key' });
  }
}

const secrets = { content_secret: text.nullable(), secret_gate: SecretGateSchema.nullable() } as const;
function validateSecret(row: { content_secret: string | null; secret_gate: SecretGate | null }, ctx: z.RefinementCtx) {
  const gate = row.secret_gate;
  if (row.content_secret !== null && !(
    gate?.relationMin || gate?.flags?.length || gate?.profiles?.length
  )) {
    ctx.addIssue({ code: 'custom', path: ['secret_gate'], message: 'secret content needs a gated condition' });
  }
}

export const CanonIdSchema = z.string().regex(/^WY-V[0-9]{2}-[A-Z]{3}-[0-9]{3,}$/u);
export type CanonId = z.infer<typeof CanonIdSchema>;
export const CanonRefSectionSchema = z.enum(['index', 'public', 'secret', 'meta']);
export type CanonRefSection = z.infer<typeof CanonRefSectionSchema>;
const worldFields = {
  source: z.enum(['seed', 'canon']),
  canon_id: CanonIdSchema.nullable(),
  normative: dbFlag,
  content_hash: z.string().regex(/^[0-9a-f]{64}$/u),
  public_tokens: count,
} as const;
export const PublicLoreEntrySchema = withCategoryBody({ ...commonFields, ...worldFields }).superRefine(validateEditorial);
export type PublicLoreEntry = z.infer<typeof PublicLoreEntrySchema>;
export const LoreEntrySchema = withCategoryBody({ ...commonFields, ...secrets })
  .superRefine((row, ctx) => { validateEditorial(row, ctx); validateSecret(row, ctx); });
export type LoreEntry = z.infer<typeof LoreEntrySchema>;
export const SeedEntrySchema = withCategoryBody({
  ...commonFields,
  location_id: commonFields.location_id.default(null),
  faction_id: commonFields.faction_id.default(null),
  alignment: commonFields.alignment.default('none'),
  importance: commonFields.importance.default('B'),
  activation: commonFields.activation.default('keyword'),
  priority: commonFields.priority.default(50),
  realm_visibility: commonFields.realm_visibility.default(0),
  content_secret: secrets.content_secret.default(null),
  secret_gate: secrets.secret_gate.default(null),
  bind_json: commonFields.bind_json.default({}),
  match_json: commonFields.match_json.default({}),
  recursion: commonFields.recursion.default('normal'),
  group_key: commonFields.group_key.default(null),
  group_priority: commonFields.group_priority.default(0),
  group_override: flag.default(0),
  group_weight: commonFields.group_weight.default(100),
  timed_json: commonFields.timed_json.default({}),
  flavor_prob: commonFields.flavor_prob.default(null),
  profiles: commonFields.profiles.default('*'),
  status: commonFields.status.default('canon'),
  version: commonFields.version.default(1),
  schema_version: commonFields.schema_version.default(1),
  batch_id: commonFields.batch_id.default(null),
  updated_at: commonFields.updated_at.optional(),
}).superRefine((row, ctx) => { validateEditorial(row, ctx); validateSecret(row, ctx); });
export type SeedEntry = z.infer<typeof SeedEntrySchema>;

// V2.1 closed predicate vocabulary. LoreRelationSchema.rel stays free text so legacy fixtures still load;
// the G7 validator enforces this list on authored lore packs.
export const STANDARD_RELATION_PREDICATES = [
  'located_in', 'member_of', 'produces', 'seasonal_echo', 'seeds_event', 'involves_actor',
  'branches_to', 'hinges_on', 'master_of', 'disciple_of', 'sworn', 'rival', 'daolv',
  'obsession_anchor', 'rumor_of', 'verifies', 'veils_canon', 'belongs_to', 'faction_of',
  'omen_of', 'ripples_to', 'expands',
] as const;
export type StandardRelationPredicate = (typeof STANDARD_RELATION_PREDICATES)[number];
export function isStandardRelationPredicate(rel: string): rel is StandardRelationPredicate {
  return (STANDARD_RELATION_PREDICATES as readonly string[]).includes(rel);
}

export const LoreRelationSchema = z.strictObject({
  src: LoreIdSchema, dst: LoreIdSchema, rel: text,
  weight: z.number().default(1), note: text.nullable().default(null),
});
export type LoreRelation = z.infer<typeof LoreRelationSchema>;
export const CanonFactSchema = z.strictObject({
  subject: text, predicate: text, object: text, entry_id: LoreIdSchema,
  functional: z.boolean().default(true), locked: z.boolean().default(false),
});
export type CanonFact = z.infer<typeof CanonFactSchema>;
export const SeedBundleSchema = z.strictObject({
  entries: z.array(SeedEntrySchema), lore_relations: z.array(LoreRelationSchema),
  canon_facts: z.array(CanonFactSchema),
}).superRefine(({ entries, lore_relations, canon_facts }, ctx) => {
  const rejectDuplicates = (field: string, keys: string[]) => {
    if (keys.length !== new Set(keys).size) {
      ctx.addIssue({ code: 'custom', path: [field], message: 'duplicate bundle row' });
    }
  };
  rejectDuplicates('entries', entries.map(({ id }) => id));
  rejectDuplicates('lore_relations', lore_relations.map(({ src, dst, rel }) => JSON.stringify([src, dst, rel])));
  rejectDuplicates('canon_facts', canon_facts.map(({ subject, predicate, object, entry_id }) => JSON.stringify([subject, predicate, object, entry_id])));
});
export type SeedBundle = z.infer<typeof SeedBundleSchema>;
export type SeedBundleInput = z.input<typeof SeedBundleSchema>;
