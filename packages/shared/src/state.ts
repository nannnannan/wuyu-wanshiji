import { z } from 'zod';
import { NonemptyStringSchema as text, NonnegativeIntSchema as index, PositiveIntSchema as positive, SeasonSchema, SolarTermSchema, TimestampSchema, YearFlowSchema } from './common.ts';
import { CategoryCodeSchema, MortalRegionSchema, RegionSchema } from './taxonomy.ts';
import { RealmPhaseSchema, RealmStageSchema, normalizeLegacyRealm, normalizeRealmFields } from './realm.ts';
import { TreasureGradeSchema, normalizeNatalGrade } from './body.ts';
import { CustomRoleLabelSchema, PathTendencySchema, RolePositionSchema } from './opening.ts';
import { PlayerPersonaSchema } from './player-persona.ts';
import type { PlayerPersona } from './player-persona.ts';

export const EntityIdSchema = text;
export type EntityId = z.infer<typeof EntityIdSchema>;
export const RelationStageSchema = z.enum([
  'stranger', 'acquainted', 'friendly', 'confidant', 'jiaoxin',
  'xindong', 'qingxin', 'daolv', 'estranged', 'rival', 'nemesis',
]);
export type RelationStage = z.infer<typeof RelationStageSchema>;
export const MoodStateSchema = z.enum(['澄明', '微澜', '偏执', '化魔', '圆融']);
export type MoodState = z.infer<typeof MoodStateSchema>;
export const ObsessionPolaritySchema = z.enum(['positive', 'neutral', 'negative']);
export type ObsessionPolarity = z.infer<typeof ObsessionPolaritySchema>;
export const ObsessionHistoryEntrySchema = z.strictObject({
  from: text, to: text, polarity: ObsessionPolaritySchema.optional(),
});
export type ObsessionHistoryEntry = z.infer<typeof ObsessionHistoryEntrySchema>;
export const VillainStanceSchema = z.enum(['latent', 'hostile', 'withdrawn']);
export type VillainStance = z.infer<typeof VillainStanceSchema>;
// An unrecorded disposition remains unknown. Neither allegiance nor desire implies hostility.
const disposition = {
  obsessionPolarity: ObsessionPolaritySchema.optional(), villainStance: VillainStanceSchema.optional(),
};
export const CultivationPathSchema = z.enum(['zheng', 'mo', 'undecided', 'yuanrong']);
export type CultivationPath = z.infer<typeof CultivationPathSchema>;
export const FlagValueSchema = z.union([z.string(), z.number(), z.boolean()]);
export type FlagValue = z.infer<typeof FlagValueSchema>;

export const ItemRefSchema = z.preprocess(normalizeNatalGrade, z.strictObject({
  id: text, count: positive.default(1), grade: TreasureGradeSchema.optional(), natal: z.boolean().optional(),
}));
export type ItemRef = z.infer<typeof ItemRefSchema>;
export const ArtMasterySchema = z.strictObject({ id: text, mastery: z.int().min(1).max(100) });
export type ArtMastery = z.infer<typeof ArtMasterySchema>;
function omitEmptyPersona<T extends { persona?: PlayerPersona | undefined }>(value: T): T {
  if (!value.persona || !Object.keys(value.persona).length) delete value.persona;
  return value;
}
export const EntityStateSchema = z.preprocess((input) => normalizeRealmFields(input, 'realm', 'realmPhase', true), z.strictObject({
  ...disposition,
  realm: RealmStageSchema, realmPhase: RealmPhaseSchema.optional(), obsession: text,
  obsessionHistory: z.array(ObsessionHistoryEntrySchema).max(10).optional(), mood: MoodStateSchema, lifespanYears: index,
  items: z.array(ItemRefSchema), locationId: text.nullable(), arts: z.array(ArtMasterySchema).optional(),
  region: RegionSchema.optional(), // Lore region for NPCs. Their current position is locationId.
  path: CultivationPathSchema.optional(), moodNote: text.optional(),
  rolePosition: RolePositionSchema.optional(), customRoleLabel: CustomRoleLabelSchema.optional(),
  pathTendency: PathTendencySchema.optional(),
  persona: PlayerPersonaSchema.optional(), talents: z.array(text).optional(), pastLifeRefs: z.array(text).optional(),
  alive: z.boolean().optional(),
}).overwrite(omitEmptyPersona));
export type EntityState = z.infer<typeof EntityStateSchema>;

export const BondKindSchema = z.enum([
  'first_meet', 'rescue', 'vow', 'confession', 'daolv_rite', 'parting', 'reunion_promise',
  'betrayal', 'blood_feud', 'cost',
]);
export type BondKind = z.infer<typeof BondKindSchema>;
export const BondDraftSchema = z.strictObject({
  a: EntityIdSchema, b: EntityIdSchema, kind: BondKindSchema,
  summary: text.refine((value) => [...value].length <= 150),
});
export type BondDraft = z.infer<typeof BondDraftSchema>;
export const BindRuleSchema = z.strictObject({
  locations: z.array(text).optional(), npcs: z.array(text).optional(),
  seasons: z.array(SeasonSchema).optional(), solarTerms: z.array(SolarTermSchema).optional(),
  events: z.array(text).optional(), factions: z.array(text).optional(),
});
export type BindRule = z.infer<typeof BindRuleSchema>;
export const DynamicLoreMetadataSchema = z.strictObject({
  location_id: text.nullable(), faction_id: text.nullable(),
  importance: z.enum(['S', 'A', 'B']), activation: z.enum(['bound', 'keyword']),
  bind_json: BindRuleSchema, body_json: z.record(text, z.json()),
}).partial();
const dynamicPublicFields = DynamicLoreMetadataSchema.extend({
  title: text, summary_compact: text.refine((value) => [...value].length <= 120),
  content_core: text, keys: z.array(text),
});
export const DynamicLoreDraftSchema = z.strictObject({
  ...dynamicPublicFields.shape, category: CategoryCodeSchema, region: RegionSchema,
  keys: dynamicPublicFields.shape.keys.default([]),
});
export type DynamicLoreDraft = z.infer<typeof DynamicLoreDraftSchema>;
export const OverlayFieldSchema = z.enum([
  'status', 'alive', 'realm', 'location_id', 'faction_id', 'content_note', 'title_alias', 'public_append', 'persona_shift',
]);
export type OverlayField = z.infer<typeof OverlayFieldSchema>;
export const CommitmentOutcomeSchema = z.enum(['fulfilled', 'broken', 'expired']);
const CommitmentDraftSchema = z.strictObject({
  id: text.max(160), counterparty: EntityIdSchema, kind: z.enum(['promise', 'debt', 'rendezvous', 'quest']),
  summary: text.refine((value) => [...value].length <= 240), dueSeason: index.nullable().optional(),
  locationId: text.nullable().optional(),
});
export const CommitmentSchema = CommitmentDraftSchema.extend({
  status: z.enum(['open', ...CommitmentOutcomeSchema.options]), openedSeason: index,
  dueSeason: index.nullable(), locationId: text.nullable(), sourceNode: text, updatedSeq: positive,
});
export type Commitment = z.infer<typeof CommitmentSchema>;
export const LifeEndCauseSchema = z.enum(['lifespan', 'sacrifice', 'battle']);
export type LifeEndCause = z.infer<typeof LifeEndCauseSchema>;
export const SourceSchema = z.enum(['extractor', 'judge', 'season_sim', 'system', 'sandbox', 'npc_life', 'steward']);
export type Source = z.infer<typeof SourceSchema>;

const DeltaVariants = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('time.advance'), shichen: positive }),
  z.strictObject({ op: z.literal('location.move'), target: EntityIdSchema, to: text }),
  z.strictObject({ op: z.literal('scene.shift'), locationId: text.optional(), subLocation: text.max(60).nullable().optional(),
    enter: z.array(EntityIdSchema).max(8).optional(), leave: z.array(EntityIdSchema).max(12).optional(),
    companions: z.array(EntityIdSchema).max(6).optional() }),
  z.strictObject({ op: z.literal('mood.shift'), target: EntityIdSchema, to: MoodStateSchema, why: text }),
  z.strictObject({ op: z.literal('obsession.shift'), target: EntityIdSchema, to: text,
    polarity: ObsessionPolaritySchema.optional(), villainStance: VillainStanceSchema.optional(), why: text }),
  z.strictObject({ op: z.literal('relation.step'), a: EntityIdSchema, b: EntityIdSchema, dir: z.literal([1, -1]),
    rupture: z.boolean().optional(), why: text }),
  z.strictObject({ op: z.literal('item.add'), target: EntityIdSchema, item: ItemRefSchema, provenance: text }),
  z.strictObject({ op: z.literal('item.remove'), target: EntityIdSchema, itemId: text, why: text }),
  z.strictObject({ op: z.literal('realm.set'), target: EntityIdSchema, to: RealmStageSchema, phase: RealmPhaseSchema.optional() }),
  z.strictObject({ op: z.literal('flag.set'), key: text, value: FlagValueSchema }),
  z.strictObject({ op: z.literal('bond.add'), bond: BondDraftSchema }),
  CommitmentDraftSchema.extend({ op: z.literal('pact.open') }),
  z.strictObject({ op: z.literal('pact.settle'), id: CommitmentDraftSchema.shape.id, status: CommitmentOutcomeSchema }),
  z.strictObject({ op: z.literal('art.learn'), target: EntityIdSchema, artId: text, mastery: ArtMasterySchema.shape.mastery.optional() }),
  z.strictObject({ op: z.literal('entity.spawn'), draft: DynamicLoreDraftSchema }),
  z.strictObject({ op: z.literal('lore.create'), loreId: text, draft: DynamicLoreDraftSchema }),
  z.strictObject({ op: z.literal('lore.delete'), loreId: text }),
  z.strictObject({ op: z.literal('lore.evolve'), loreId: text, patch: dynamicPublicFields.partial() }),
  z.strictObject({ op: z.literal('overlay.set'), loreId: text, field: OverlayFieldSchema, value: z.string() }),
  z.strictObject({ op: z.literal('life.end'), cause: LifeEndCauseSchema, target: EntityIdSchema.optional() }),
]);
export const DeltaOpSchema = z.preprocess((input) => {
  if (!input || typeof input !== 'object' || !('op' in input)) return input;
  if (input.op === 'realm.set') return normalizeRealmFields(input, 'to', 'phase', true);
  if (input.op === 'overlay.set' && 'field' in input && input.field === 'realm' && 'value' in input) {
    return { ...input, value: normalizeLegacyRealm(input.value) };
  }
  return input;
}, DeltaVariants.superRefine((op, ctx) => {
  if (op.op === 'overlay.set' && op.field === 'public_append' && [...op.value].length > 600) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: 'public_append is limited to 600 characters' });
  }
}));
export type DeltaOp = z.infer<typeof DeltaOpSchema>;

export const DELTA_POLICY = {
  'time.advance':   ['extractor','judge','system'],
  'location.move':  ['extractor','judge','season_sim'],
  'scene.shift':    ['extractor','judge'],
  'mood.shift':     ['judge','season_sim','npc_life'],
  'obsession.shift': ['extractor','judge','season_sim','npc_life','system'],
  'relation.step':  ['extractor','judge','season_sim','npc_life'],
  'item.add':       ['extractor','judge','season_sim'],
  'item.remove':    ['extractor','judge','season_sim'],
  'realm.set':      ['extractor','judge','season_sim'],
  'flag.set':       ['judge','season_sim','system','npc_life','steward'],
  'bond.add':       ['judge','season_sim'],
  'pact.open':      ['extractor','judge','season_sim'],
  'pact.settle':    ['extractor','judge','season_sim'],
  'art.learn':      ['extractor','judge','season_sim'],
  'entity.spawn':   ['judge','season_sim'],
  'lore.create':    ['system'],
  'lore.delete':    ['system'],
  'lore.evolve':    ['judge','season_sim','system'],
  'overlay.set':    ['season_sim','system','sandbox','steward','extractor'],
  'life.end':       ['judge','season_sim'],
} as const satisfies Readonly<Record<DeltaOp['op'], readonly Source[]>>;

const ownsFlag = (key: string, prefix: string) => key.startsWith(prefix) && key.length > prefix.length;
const actorWrites = (self: string, op: DeltaOp) => {
  if (!self) return false;
  if (op.op === 'relation.step') return op.a !== op.b && (op.a === self || op.b === self);
  if (op.op === 'flag.set') return ownsFlag(op.key, 'life.' + self + '.');
  return 'target' in op && op.target === self;
};

/** Scope can narrow, never widen, the independently checked DELTA_POLICY. */
export const SCOPE_POLICY = {
  actor: actorWrites,
  npc_life: actorWrites,
  steward: (location: string, op: DeltaOp) => !!location && (op.op === 'overlay.set'
    ? op.loreId === location && op.field === 'content_note'
    : op.op === 'flag.set' && ownsFlag(op.key, 'scope.' + location + '.')),
  location: (location: string, op: DeltaOp) => !!location && (op.op === 'overlay.set'
    ? op.loreId === location && op.field === 'content_note'
    : op.op === 'flag.set' && ownsFlag(op.key, 'scope.' + location + '.')),
  faction: (faction: string, op: DeltaOp, within: { members: ReadonlySet<string>; lands: ReadonlySet<string> }) => !!faction
    && (op.op === 'overlay.set' ? (op.loreId === faction && op.field === 'content_note')
        || (op.field === 'faction_id' && op.value === faction && within.lands.has(op.loreId))
      : op.op === 'flag.set' && [...within.members].some((id) => ownsFlag(op.key, 'faction.' + faction + '.office.' + id + '.'))),
} as const;

export function mergeKind(op: DeltaOp, stackableItem = false): 'commutative' | 'replace' | 'append' | 'flag' {
  if (op.op === 'flag.set') return 'flag';
  if (op.op === 'bond.add' || op.op === 'entity.spawn' || op.op === 'lore.create') return 'append';
  if (op.op === 'relation.step' || op.op === 'mood.shift' || (op.op === 'item.add' && op.item.natal !== true && stackableItem)) return 'commutative';
  return 'replace';
}

export const ArcVisibilitySchema = z.enum(['blind', 'transparent']);
export type ArcVisibility = z.infer<typeof ArcVisibilitySchema>;
export const ArcStatusSchema = z.enum(['latent', 'noticed', 'active', 'dormant', 'resolved']);
export const PublicFortuneArcSchema = z.strictObject({
  id: text, clues: z.array(text), status: ArcStatusSchema.optional(), stage: index.optional(),
});

export const CharacterDraftSchema = z.strictObject({
  ...disposition,
  name: text, originRegion: MortalRegionSchema, obsession: text,
  pastLifeRefs: z.array(text).default([]), talents: z.array(text).default([]),
  persona: PlayerPersonaSchema.optional(),
  rolePosition: RolePositionSchema.optional(),
  customRoleLabel: CustomRoleLabelSchema.optional(),
  pathTendency: PathTendencySchema.optional(),
  startingLocationId: text.optional(),
  openingHeroineId: text.optional(),
}).overwrite(omitEmptyPersona);
export type CharacterDraft = z.infer<typeof CharacterDraftSchema>;

export const WorldClockSchema = z.strictObject({
  // Optional on pre-V7 branch snapshots and saved browser receipts.
  ...YearFlowSchema.partial().shape,
  eraName: text, year: positive, season: SeasonSchema, seasonIndex: index,
  dayInSeason: z.int().min(1).max(90), shichen: z.int().min(0).max(11),
  solarTerm: SolarTermSchema, lastAdvanceLocalDay: z.iso.date().nullable(),
  updatedAt: TimestampSchema,
});
export type WorldClock = z.infer<typeof WorldClockSchema>;
export const SceneStateSchema = z.strictObject({
  id: text.optional(), region: RegionSchema, locationId: text.nullable(), npcIds: z.array(EntityIdSchema),
  subLocation: text.max(60).nullable().optional(), companions: z.array(EntityIdSchema).optional(),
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
  fortuneArcs: z.array(PublicFortuneArcSchema).optional(),
});
export type StateSnapshot = z.infer<typeof StateSnapshotSchema>;
