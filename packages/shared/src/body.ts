import { z } from 'zod';
import { NonemptyStringSchema as text, NonnegativeIntSchema as nonnegative, PositiveIntSchema as positive, SeasonSchema, SolarTermSchema } from './common.ts';
import { RealmStageSchema } from './realm.ts';
import type { CategoryCode } from './taxonomy.ts';

const texts = z.array(text);
export const TreasureGradeSchema = z.enum(['faqi', 'lingqi', 'fabao', 'natal', 'xianqi']);
export type TreasureGrade = z.infer<typeof TreasureGradeSchema>;

const PriceAnchorSchema = z.strictObject({ item: text, min: nonnegative, max: nonnegative })
  .refine(({ min, max }) => min <= max, { path: ['max'], message: 'max is below min' });

export const CATEGORY_BODY_SCHEMAS = {
  law_cosmology: z.strictObject({ principle: text, scope: texts, limits: texts }),
  realm_tribulation: z.strictObject({ stage: RealmStageSchema, signs: texts, lifespanYears: nonnegative, trial: text }),
  obsession_heart: z.strictObject({ motif: text, trigger: text, states: texts, release: text }),
  calendar_custom: z.strictObject({ season: SeasonSchema, solarTerm: SolarTermSchema, custom: text, etiquette: text }),
  sect_force: z.strictObject({ mandate: text, practice: text, customs: texts, boundary: text }),
  location_city: z.strictObject({ landscape: text, landmarks: texts, livelihoods: texts, hospitality: text }),
  secret_realm: z.strictObject({ entryRealm: RealmStageSchema, window: text, dangers: texts, resources: texts }),
  celestial_court: z.strictObject({ office: text, jurisdiction: texts, duties: texts, limits: texts }),
  underworld_reincarnation: z.strictObject({ office: text, procedure: texts, legacy: text, limits: texts }),
  npc_core: z.strictObject({
    appearance: text, obsession: text, habit: text, tenderness: text, boundary: text,
    voice: texts.min(3).max(5), arc: text, sectTag: z.enum(['hehuan', 'gu']).optional(),
  }),
  npc_archetype: z.strictObject({ occupation: text, surface: text, motive: text, contradiction: text, voice: text }),
  spirit_beast: z.strictObject({ habitat: text, habits: texts, intelligence: text, yields: texts, bond: text }),
  art_technique: z.strictObject({
    path: z.enum(['zheng', 'mo', 'neutral']), entryRealm: RealmStageSchema,
    practice: text, effects: texts, risks: texts,
  }),
  treasure_artifact: z.strictObject({ grade: TreasureGradeSchema, materials: texts, care: text, effect: text }),
  herb_flora: z.strictObject({ habitat: text, season: text, nature: text, uses: texts }),
  material_ore: z.strictObject({ origin: text, properties: texts, processing: text, applications: texts }),
  pill_medicine: z.strictObject({
    entryRealm: RealmStageSchema, ingredients: texts, preparation: text, sensation: text, limits: texts,
  }),
  formation_array: z.strictObject({ materials: texts, anchor: text, exit: text, effect: text, failure: text }),
  talisman_puppet_gu: z.strictObject({
    art: z.enum(['talisman', 'puppet', 'gu', 'music_incense']), materials: texts,
    method: text, purpose: text, boundary: text,
  }),
  natal_talent: z.strictObject({ gift: text, benefits: texts, tradeoff: text, tell: text }),
  currency_trade: z.strictObject({
    unit: text, rates: z.strictObject({ middle: positive, upper: positive }), anchors: z.array(PriceAnchorSchema),
  }),
  event_adventure: z.strictObject({ trigger: text, beats: texts, choices: texts, consequence: text }),
  event_tianmo: z.strictObject({ omens: texts, phases: texts, response: texts, aftermath: text }),
  rumor_lore: z.strictObject({
    teller: text, rumor: text, certainty: z.enum(['unverified', 'contested', 'corroborated']), hook: text,
  }),
} satisfies Record<CategoryCode, z.ZodType>;

export type CategoryBody<C extends CategoryCode> = z.infer<(typeof CATEGORY_BODY_SCHEMAS)[C]>;
