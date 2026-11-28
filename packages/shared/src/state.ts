import { z } from 'zod';
import { NonemptyStringSchema as text, NonnegativeIntSchema as index, PositiveIntSchema as positive, SeasonSchema, SolarTermSchema, TimestampSchema } from './common.ts';
import { CategoryCodeSchema, MortalRegionSchema, RegionSchema } from './taxonomy.ts';
import { RealmPhaseSchema, RealmStageSchema, normalizeLegacyRealm, normalizeRealmFields } from './realm.ts';
import { TreasureGradeSchema, normalizeNatalGrade } from './body.ts';

export const EntityIdSchema = text;
export type EntityId = z.infer<typeof EntityIdSchema>;
export const RelationStageSchema = z.enum([
  'stranger', 'acquainted', 'friendly', 'confidant', 'jiaoxin',
  'xindong', 'qingxin', 'daolv', 'estranged', 'rival',
]);
export type RelationStage = z.infer<typeof RelationStageSchema>;
export const MoodStateSchema = z.enum(['澄明', '微澜', '偏执', '化魔', '圆融']);
export type MoodState = z.infer<typeof MoodStateSchema>;
export const CultivationPathSchema = z.enum(['zheng', 'mo', 'undecided', 'yuanrong']);
export type CultivationPath = z.infer<typeof CultivationPathSchema>;
export const FlagValueSchema = z.union([z.string(), z.number(), z.boolean()]);
export type FlagValue = z.infer<typeof FlagValueSchema>;

export const ItemRefSchema = z.preprocess(normalizeNatalGrade, z.strictObject({
  id: text, count: positive.default(1), grade: TreasureGradeSchema.optional(), natal: z.boolean().optional(),
}));
export type ItemRef = z.infer<typeof ItemRefSchema>;
export const EntityStateSchema = z.preprocess((input) => normalizeRealmFields(input, 'realm', 'realmPhase', true), z.strictObject({
  realm: RealmStageSchema, realmPhase: RealmPhaseSchema.optional(), obsession: text, mood: MoodStateSchema, lifespanYears: index,
  items: z.array(ItemRefSchema), locationId: text.nullable(),
  path: CultivationPathSchema.optional(), moodNote: text.optional(),
}));
export type EntityState = z.infer<typeof EntityStateSchema>;

export const BondKindSchema = z.enum(['first_meet', 'rescue', 'vow', 'confession', 'daolv_rite', 'parting', 'reunion_promise']);
export type BondKind = z.infer<typeof BondKindSchema>;
export const BondDraftSchema = z.strictObject({
  a: EntityIdSchema, b: EntityIdSchema, kind: BondKindSchema,
  summary: text.refine((value) => [...value].length <= 150),
});
export type BondDraft = z.infer<typeof BondDraftSchema>;
export const DynamicLoreDraftSchema = z.strictObject({
  category: CategoryCodeSchema, title: text, region: RegionSchema,
  summary_compact: text.refine((value) => [...value].length <= 120),
  content_core: text, keys: z.array(text).default([]),
});
export type DynamicLoreDraft = z.infer<typeof DynamicLoreDraftSchema>;
export const OverlayFieldSchema = z.enum(['status', 'alive', 'realm', 'location_id', 'faction_id', 'content_note']);
export type OverlayField = z.infer<typeof OverlayFieldSchema>;
export const LifeEndCauseSchema = z.enum(['lifespan', 'sacrifice', 'battle']);
export type LifeEndCause = z.infer<typeof LifeEndCauseSchema>;
export const SourceSchema = z.enum(['extractor', 'judge', 'season_sim', 'system', 'sandbox']);
export type Source = z.infer<typeof SourceSchema>;

const DeltaVariants = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('time.advance'), shichen: positive }),
  z.strictObject({ op: z.literal('location.move'), target: EntityIdSchema, to: text }),
  z.strictObject({ op: z.literal('mood.shift'), target: EntityIdSchema, to: MoodStateSchema, why: text }),
  z.strictObject({ op: z.literal('relation.step'), a: EntityIdSchema, b: EntityIdSchema, dir: z.literal([1, -1]), why: text }),
  z.strictObject({ op: z.literal('item.add'), target: EntityIdSchema, item: ItemRefSchema, provenance: text }),
  z.strictObject({ op: z.literal('item.remove'), target: EntityIdSchema, itemId: text, why: text }),
  z.strictObject({ op: z.literal('realm.set'), target: EntityIdSchema, to: RealmStageSchema, phase: RealmPhaseSchema.optional() }),
  z.strictObject({ op: z.literal('flag.set'), key: text, value: FlagValueSchema }),
  z.strictObject({ op: z.literal('bond.add'), bond: BondDraftSchema }),
  z.strictObject({ op: z.literal('entity.spawn'), draft: DynamicLoreDraftSchema }),
  z.strictObject({ op: z.literal('overlay.set'), loreId: text, field: OverlayFieldSchema, value: z.string() }),
  z.strictObject({ op: z.literal('life.end'), cause: LifeEndCauseSchema }),
]);
export const DeltaOpSchema = z.preprocess((input) => {
  if (!input || typeof input !== 'object' || !('op' in input)) return input;
  if (input.op === 'realm.set') return normalizeRealmFields(input, 'to', 'phase', true);
  if (input.op === 'overlay.set' && 'field' in input && input.field === 'realm' && 'value' in input) {
    return { ...input, value: normalizeLegacyRealm(input.value) };
  }
  return input;
}, DeltaVariants);
export type DeltaOp = z.infer<typeof DeltaOpSchema>;

export const DELTA_POLICY = {
  'time.advance':   ['extractor','judge','system'],
  'location.move':  ['extractor','judge'],
  'mood.shift':     ['judge','season_sim'],
  'relation.step':  ['extractor','judge','season_sim'],
  'item.add':       ['judge','season_sim'],
  'item.remove':    ['extractor','judge'],
  'realm.set':      ['judge','season_sim'],
  'flag.set':       ['judge','season_sim','system'],
  'bond.add':       ['judge'],
  'entity.spawn':   ['judge','season_sim'],
  'overlay.set':    ['season_sim','system','sandbox'],
  'life.end':       ['judge','season_sim'],
} as const satisfies Readonly<Record<DeltaOp['op'], readonly Source[]>>;

export const CharacterDraftSchema = z.strictObject({
  name: text, originRegion: MortalRegionSchema, obsession: text,
  pastLifeRefs: z.array(text).default([]), talents: z.array(text).default([]),
});
export type CharacterDraft = z.infer<typeof CharacterDraftSchema>;

export const WorldClockSchema = z.strictObject({
  eraName: text, year: positive, season: SeasonSchema, seasonIndex: index,
  dayInSeason: z.int().min(1).max(90), shichen: z.int().min(0).max(11),
  solarTerm: SolarTermSchema, lastAdvanceLocalDay: z.iso.date().nullable(),
  updatedAt: TimestampSchema,
});
export type WorldClock = z.infer<typeof WorldClockSchema>;
export const SceneStateSchema = z.strictObject({
  id: text.optional(), region: RegionSchema, locationId: text.nullable(), npcIds: z.array(EntityIdSchema),
});
export type SceneState = z.infer<typeof SceneStateSchema>;
// The hidden affinity number is never a public response field.
export const RelationshipStateSchema = z.strictObject({
  a: EntityIdSchema, b: EntityIdSchema, stage: RelationStageSchema, notes: z.string().optional(),
});
export type RelationshipState = z.infer<typeof RelationshipStateSchema>;
export const StateSnapshotSchema = z.strictObject({
  clock: WorldClockSchema, player: EntityStateSchema, scene: SceneStateSchema,
  relations: z.array(RelationshipStateSchema),
});
export type StateSnapshot = z.infer<typeof StateSnapshotSchema>;
