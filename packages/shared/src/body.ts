import { z } from 'zod';
import { NonemptyStringSchema as text, NonnegativeIntSchema as nonnegative, PositiveIntSchema as positive, SeasonSchema, SolarTermSchema } from './common.ts';
import { ART_GRADES, RealmPhaseSchema, RealmStageSchema, TREASURE_GRADES, normalizeLegacyTreasureGrade, normalizeRealmFields } from './realm.ts';
import type { CategoryCode } from './taxonomy.ts';

const texts = z.array(text);
export const TreasureGradeSchema = z.preprocess(normalizeLegacyTreasureGrade, z.enum(TREASURE_GRADES));
export type TreasureGrade = z.infer<typeof TreasureGradeSchema>;
export const ArtGradeSchema = z.enum(ART_GRADES);
export type ArtGrade = z.infer<typeof ArtGradeSchema>;

export function normalizeNatalGrade(input: unknown): unknown {
  return input && typeof input === 'object' && 'grade' in input && input.grade === 'natal'
    ? { ...input, natal: true } : input;
}

const entryRealmFields = { entryRealm: RealmStageSchema, entryPhase: RealmPhaseSchema.optional() };
const normalizeEntryRealm = (input: unknown) => normalizeRealmFields(input, 'entryRealm', 'entryPhase');
const artGrade = ArtGradeSchema.optional(); // Pre-C1 art, medicine, array and craft entries had no grade.

const PriceAnchorSchema = z.strictObject({ item: text, min: nonnegative, max: nonnegative })
  .refine(({ min, max }) => min <= max, { path: ['max'], message: 'max is below min' });

// Provenance only. Inner prose, expansion directions and private references are not public body fields.
export const CanonBodySchema = z.strictObject({
  volume: z.int().min(1).max(99), belonging: text, categoryLabel: text, layerMode: text,
});
export type CanonBody = z.infer<typeof CanonBodySchema>;

// V2.1 optional NPC metadata; absent on legacy rows.
export const NPC_GENDERS = ['male', 'female', 'spirit'] as const;
export const NpcGenderSchema = z.enum(NPC_GENDERS);
export type NpcGender = z.infer<typeof NpcGenderSchema>;
export const NPC_TIER_ROLES = ['living_legend', 'sect_pillar', 'mid_backbone', 'rising_star', 'wandering_hero'] as const;
export const NpcTierRoleSchema = z.enum(NPC_TIER_ROLES);
export type NpcTierRole = z.infer<typeof NpcTierRoleSchema>;

export const CATEGORY_BODY_SCHEMAS = {
  law_cosmology: z.strictObject({ principle: text, scope: texts, limits: texts }),
  realm_tribulation: z.preprocess((input) => normalizeRealmFields(input, 'stage', 'phase'), z.strictObject({
    stage: RealmStageSchema, phase: RealmPhaseSchema.optional(), signs: texts, lifespanYears: nonnegative.nullable(), trial: text,
  })),
  obsession_heart: z.strictObject({ motif: text, trigger: text, states: texts, release: text }),
  calendar_custom: z.strictObject({ season: SeasonSchema, solarTerm: SolarTermSchema, custom: text, etiquette: text }),
  sect_force: z.strictObject({ mandate: text, practice: text, customs: texts, boundary: text }),
  location_city: z.strictObject({ landscape: text, landmarks: texts, livelihoods: texts, hospitality: text }),
  secret_realm: z.preprocess(normalizeEntryRealm, z.strictObject({ ...entryRealmFields, window: text, dangers: texts, resources: texts })),
  celestial_court: z.strictObject({ office: text, jurisdiction: texts, duties: texts, limits: texts }),
  underworld_reincarnation: z.strictObject({ office: text, procedure: texts, legacy: text, limits: texts }),
  npc_core: z.strictObject({
    appearance: text, obsession: text, habit: text, tenderness: text, boundary: text,
    voice: texts.min(3).max(5), arc: text, sectTag: z.enum(['hehuan', 'gu']).optional(),
    gender: NpcGenderSchema.optional(), tierRole: NpcTierRoleSchema.optional(), uniquenessTag: text.optional(),
  }),
  npc_archetype: z.strictObject({
    occupation: text, surface: text, motive: text, contradiction: text, voice: text, gender: NpcGenderSchema.optional(),
  }),
  spirit_beast: z.strictObject({ habitat: text, habits: texts, intelligence: text, yields: texts, bond: text }),
  art_technique: z.preprocess(normalizeEntryRealm, z.strictObject({
    path: z.enum(['zheng', 'mo', 'neutral']), ...entryRealmFields, grade: artGrade,
    practice: text, effects: texts, risks: texts,
  })),
  treasure_artifact: z.preprocess(normalizeNatalGrade, z.strictObject({
    grade: TreasureGradeSchema, natal: z.boolean().optional(), materials: texts, care: text, effect: text,
  })),
  herb_flora: z.strictObject({ habitat: text, season: text, nature: text, uses: texts }),
  material_ore: z.strictObject({ origin: text, properties: texts, processing: text, applications: texts }),
  pill_medicine: z.preprocess(normalizeEntryRealm, z.strictObject({
    ...entryRealmFields, grade: artGrade, ingredients: texts, preparation: text, sensation: text, limits: texts,
  })),
  formation_array: z.strictObject({ grade: artGrade, materials: texts, anchor: text, exit: text, effect: text, failure: text }),
  talisman_puppet_gu: z.strictObject({
    art: z.enum(['talisman', 'puppet', 'gu', 'music_incense']), grade: artGrade, materials: texts,
    method: text, purpose: text, boundary: text,
  }),
  natal_talent: z.strictObject({ gift: text, benefits: texts, tradeoff: text, tell: text }),
  currency_trade: z.strictObject({
    unit: text, rates: z.strictObject({ middle: positive, upper: positive }), anchors: z.array(PriceAnchorSchema),
  }),
  event_adventure: z.strictObject({
    trigger: text, beats: texts, choices: texts, consequence: text, drift: text.optional(), portals: texts.optional(),
  }),
  event_tianmo: z.strictObject({ omens: texts, phases: texts, response: texts, aftermath: text }),
  rumor_lore: z.strictObject({
    teller: text, rumor: text, certainty: z.enum(['unverified', 'contested', 'corroborated']), hook: text,
  }),
  canon_cos: CanonBodySchema, canon_rel: CanonBodySchema, canon_cul: CanonBodySchema,
  canon_pat: CanonBodySchema, canon_era: CanonBodySchema, canon_imm: CanonBodySchema,
  canon_art: CanonBodySchema, canon_rlm: CanonBodySchema, canon_geo: CanonBodySchema,
  canon_cal: CanonBodySchema, canon_fac: CanonBodySchema, canon_fig: CanonBodySchema,
  canon_prv: CanonBodySchema, canon_lex: CanonBodySchema,
} satisfies Record<CategoryCode, z.ZodType>;

export type CategoryBody<C extends CategoryCode> = z.infer<(typeof CATEGORY_BODY_SCHEMAS)[C]>;
