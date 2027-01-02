import { z } from 'zod';
import type { TreasureGrade } from './body.ts';
import { NonemptyStringSchema } from './common.ts';
import { CanonIdSchema, LoreIdSchema } from './lore.ts';
import type { CanonId } from './lore.ts';
import { ScopeIdSchema, ScopeMemberSchema } from './scope.ts';
import { CategoryCodeSchema, RegionSchema, SEED_CATEGORY_CODES } from './taxonomy.ts';
import type { CanonFamily, Division, Region } from './taxonomy.ts';

export const BatchCodeSchema = z.string().regex(/^B(0[1-9]|1[0-9]|2[0-4])$/u);
export const WaveSchema = z.enum(['W1', 'W2-A', 'W2-B', 'W3-A', 'W3-B', 'W4', 'W5-A', 'W5-B', 'W6']);
export const MilestoneSchema = z.enum(['M1', 'M2', 'M3', 'M4']);
export const CanonSlotIdSchema = z.string().regex(/^SLOT:WY-V\d{2}-[A-Z]{3}-\d{3}-[A-Z]+$/u);
export const SHARD_FILE_PATTERN = /^S(\d{2})_m([1-4])_([a-z0-9_]{1,40})\.bundle\.json$/u;
export const ShardFileSchema = z.string().regex(SHARD_FILE_PATTERN);
const hashSchema = z.string().regex(/^[0-9a-f]{64}$/u);

export const LintRuleIdSchema = z.enum([
  'leak_term', 'guard_term', 'banned_hard', 'banned_soft', 'cleaning_artifact', 'admin_division', 'numeric_grade',
  'xuanhuang_grade', 'legacy_prototype', 'forbidden_theme', 'modern_slang', 'ascii_abbrev', 'disambiguation',
]);

const completedMilestones = z.array(MilestoneSchema)
  .refine((milestones) => milestones.every((milestone, i) => milestone === MilestoneSchema.options[i]),
    { message: 'expected a milestone prefix starting at M1' });

export const PackMetaSchema = z.strictObject({
  schema_version: z.literal(1),
  batch_code: BatchCodeSchema,
  category: z.enum(SEED_CATEGORY_CODES),
  wave: WaveSchema,
  milestones_completed: completedMilestones,
  shards: z.array(z.strictObject({
    file: ShardFileSchema, shard_no: z.int().min(1).max(99), milestone: MilestoneSchema,
    entries: z.int().min(1), sha256: hashSchema,
  })),
  bundle_sha256: hashSchema.nullable(),
  scope_members: z.array(ScopeMemberSchema).default([]),
  slot_bindings: z.array(z.strictObject({
    entry_id: LoreIdSchema, fills_slot: CanonSlotIdSchema, canon_ref: CanonIdSchema,
  })).default([]),
  leak_terms_guard: z.array(z.strictObject({
    entry_id: LoreIdSchema, terms: z.array(NonemptyStringSchema).min(1).max(24),
  })).default([]),
  canon_counterparts: z.array(z.strictObject({
    entry_id: LoreIdSchema, canon_ref: CanonIdSchema,
  })).default([]),
  sealed_secrets: z.array(LoreIdSchema).default([]),
  lint_allow: z.array(z.strictObject({
    rule: LintRuleIdSchema, term: NonemptyStringSchema, entry_id: LoreIdSchema.optional(), reason: NonemptyStringSchema,
  })).default([]),
});

const indexHeader = { schema_version: z.literal(1), canon_index_sha256: hashSchema, packs_digest: hashSchema } as const;
export const UpstreamIdsSchema = z.strictObject({ ...indexHeader,
  entries: z.array(z.strictObject({
    id: LoreIdSchema, title: NonemptyStringSchema, category: CategoryCodeSchema, source: z.enum(['canon', 'pack']),
    batch_code: BatchCodeSchema.nullable(), milestone: MilestoneSchema.nullable(),
    region: RegionSchema, alignment: z.enum(['zheng', 'zhongli', 'mo', 'tianting', 'difu', 'none']).nullable(),
    location_id: LoreIdSchema.nullable(), faction_id: LoreIdSchema.nullable(),
    scope_id: ScopeIdSchema.nullable(),
  })),
  batches: z.array(z.strictObject({ batch_code: BatchCodeSchema, milestones_completed: completedMilestones, entries: z.int() })),
});
export const TitleRegistrySchema = z.strictObject({ ...indexHeader,
  ids: z.array(LoreIdSchema),
  titles: z.array(z.strictObject({ norm: z.string(), title: z.string(), id: LoreIdSchema })),
  primary_keys: z.array(z.strictObject({ norm: z.string(), key: z.string(), id: LoreIdSchema })),
  person_names: z.array(z.strictObject({ norm: z.string(), name: z.string(), id: LoreIdSchema })),
  reserved: z.array(z.strictObject({ norm: z.string(), name: z.string(), reason: z.literal('legacy_seed') })),
});
export const SlotProgressSchema = z.strictObject({ ...indexHeader,
  total: z.literal(262), bound: z.int().min(0).max(262),
  slots: z.array(z.strictObject({
    slot_id: CanonSlotIdSchema, canon_ref: CanonIdSchema, owner_batch: BatchCodeSchema,
    direction: z.string(), direction_masked: z.boolean(),
    status: z.enum(['open', 'bound']), entry_id: LoreIdSchema.nullable(),
  })),
});

export type BatchCode = z.infer<typeof BatchCodeSchema>;
export type Wave = z.infer<typeof WaveSchema>;
export type Milestone = z.infer<typeof MilestoneSchema>;
export type CanonSlotId = z.infer<typeof CanonSlotIdSchema>;
export type LintRuleId = z.infer<typeof LintRuleIdSchema>;
export type PackMeta = z.infer<typeof PackMetaSchema>;
export type PackMetaInput = z.input<typeof PackMetaSchema>;
export type UpstreamIds = z.infer<typeof UpstreamIdsSchema>;
export type TitleRegistry = z.infer<typeof TitleRegistrySchema>;
export type SlotProgress = z.infer<typeof SlotProgressSchema>;
export type SeedCategoryCode = typeof SEED_CATEGORY_CODES[number];
export type QuotaBucket = Region | 'waihai';
export interface RegionQuota {
  readonly buckets: readonly QuotaBucket[];
  readonly count: number;
}

export interface BatchSpec {
  code: BatchCode;
  category: SeedCategoryCode;
  division: Division;
  wave: Wave;
  dependsOn: readonly BatchCode[];
  idPrefix: string;
  idRegionSegment: 'region' | 'zhongtian_only';
  fixed?: { region?: Region; alignment?: 'tianting' | 'difu' | 'none' };
  milestones: Record<Milestone, { entries: number; shards: number }>;
  shardSize: { min: number; max: number };
  alignmentQuota?: {
    field: 'alignment' | 'body.path';
    buckets: readonly [string, string, string];
    ratio: readonly [4, 1, 2];
    targetM4: readonly [number, number, number];
    milestones?: Partial<Record<Milestone, readonly [number, number, number]>>;
  };
  regionQuotaM4?: readonly RegionQuota[];
  regionQuotaMilestones?: Partial<Record<Milestone, readonly RegionQuota[]>>;
  regionQuotaEnforced: boolean;
  flavorProb: boolean;
  forbidTreasureGrades?: readonly TreasureGrade[];
}

const upstreamThrough = {
  W1: 0, 'W2-A': 6, 'W2-B': 7, 'W3-A': 10, 'W3-B': 13, W4: 14, 'W5-A': 19, 'W5-B': 20, W6: 21,
} as const satisfies Record<Wave, number>;
// V2.1 §3.4: W6 is a chain B22 -> B23 -> B24, so B23 may ripple into B22 and B24 may seed or rumor B22/B23.
const sameWaveUpstreamThrough: Partial<Record<BatchCode, number>> = { B23: 22, B24: 23 };
type Stage = readonly [entries: number, shards: number];
function batch(code: BatchCode, category: SeedCategoryCode, division: Division, wave: Wave, idPrefix: string,
  stages: readonly [Stage, Stage, Stage, Stage],
  overrides: Partial<Omit<BatchSpec, 'code' | 'category' | 'division' | 'wave' | 'idPrefix' | 'milestones' | 'dependsOn'>> = {},
): BatchSpec {
  const assign = ([entries, shards]: Stage) => ({ entries, shards });
  const upstream = sameWaveUpstreamThrough[code] ?? upstreamThrough[wave];
  return {
    code, category, division, wave, idPrefix,
    dependsOn: Array.from({ length: upstream }, (_, i) => 'B' + String(i + 1).padStart(2, '0')),
    idRegionSegment: 'region',
    milestones: { M1: assign(stages[0]), M2: assign(stages[1]), M3: assign(stages[2]), M4: assign(stages[3]) },
    shardSize: { min: 20, max: 50 },
    regionQuotaEnforced: false,
    flavorProb: false,
    ...overrides,
  };
}
function alignment(
  targetM4: readonly [number, number, number],
  field: 'alignment' | 'body.path' = 'alignment',
  milestones?: Partial<Record<Milestone, readonly [number, number, number]>>,
): NonNullable<BatchSpec['alignmentQuota']> {
  const base: NonNullable<BatchSpec['alignmentQuota']> = {
    field,
    buckets: ['zheng', field === 'body.path' ? 'neutral' : 'zhongli', 'mo'],
    ratio: [4, 1, 2],
    targetM4,
  };
  return milestones ? { ...base, milestones } : base;
}

// A combined denominator in Neon is one quota, not a quota for each constituent bucket.
const rq = (count: number, ...buckets: QuotaBucket[]): RegionQuota => ({ buckets, count });

// Opus §3.5 / Neon §4.2 and §5–6. Stage pairs are increments [entries, shards].
export const LORE_PACK_BATCHES: readonly BatchSpec[] = [
  batch('B01', 'law_cosmology', 'law', 'W1', 'law', [[24, 1], [36, 1], [40, 1], [40, 1]], {
    regionQuotaM4: [rq(100, 'global'), rq(8, 'dongcang'), rq(8, 'xihuang'), rq(8, 'nanman'), rq(8, 'beihai'), rq(8, 'zhongtian')],
  }),
  batch('B02', 'realm_tribulation', 'law', 'W1', 'realm', [[30, 1], [50, 1], [60, 2], [70, 2]], {
    regionQuotaM4: [rq(154, 'global'), rq(56, 'zhongtian')],
  }),
  batch('B03', 'obsession_heart', 'law', 'W1', 'heart', [[35, 1], [65, 2], [80, 2], [184, 5]], {
    regionQuotaM4: [rq(189, 'global'), rq(44, 'dongcang'), rq(44, 'xihuang'), rq(44, 'nanman'), rq(43, 'beihai')],
  }),
  batch('B04', 'calendar_custom', 'law', 'W1', 'custom', [[48, 2], [96, 2], [126, 3], [150, 3]], {
    regionQuotaM4: [rq(84, 'global'), rq(84, 'dongcang'), rq(84, 'xihuang'), rq(84, 'nanman'), rq(84, 'beihai')],
  }),
  batch('B05', 'currency_trade', 'arts_items', 'W1', 'economy', [[25, 1], [45, 1], [50, 1], [50, 1]], {
    regionQuotaM4: [rq(54, 'global'), rq(24, 'dongcang'), rq(24, 'xihuang'), rq(24, 'nanman'), rq(24, 'beihai'),
      rq(10, 'zhongtian'), rq(10, 'waihai')],
  }),
  batch('B06', 'natal_talent', 'arts_items', 'W1', 'talent', [[42, 2], [68, 2], [80, 2], [90, 2]], {
    regionQuotaM4: [rq(160, 'global'), rq(26, 'dongcang'), rq(26, 'xihuang'), rq(26, 'nanman'), rq(26, 'beihai'),
      rq(16, 'waihai', 'zhongtian')],
  }),
  batch('B07', 'location_city', 'realm_force', 'W2-A', 'loc', [[140, 5], [320, 8], [480, 11], [660, 14]], {
    shardSize: { min: 22, max: 48 },
    regionQuotaM4: [rq(340, 'dongcang'), rq(340, 'xihuang'), rq(340, 'nanman'), rq(300, 'beihai'),
      rq(140, 'zhongtian'), rq(140, 'global', 'waihai')],
  }),
  batch('B08', 'secret_realm', 'realm_force', 'W2-B', 'secret', [[54, 2], [106, 3], [160, 4], [220, 5]], {
    regionQuotaM4: [rq(110, 'dongcang'), rq(110, 'xihuang'), rq(110, 'nanman'), rq(90, 'beihai'),
      rq(50, 'zhongtian'), rq(70, 'waihai')],
  }),
  batch('B09', 'celestial_court', 'realm_force', 'W2-B', 'court', [[30, 1], [60, 2], [80, 2], [110, 3]], {
    idRegionSegment: 'zhongtian_only', fixed: { region: 'zhongtian', alignment: 'tianting' },
    regionQuotaM4: [rq(280, 'zhongtian')],
  }),
  batch('B10', 'underworld_reincarnation', 'realm_force', 'W2-B', 'underworld', [[30, 1], [60, 2], [80, 2], [110, 3]], {
    idRegionSegment: 'zhongtian_only', fixed: { region: 'zhongtian', alignment: 'difu' },
    regionQuotaM4: [rq(280, 'zhongtian')],
  }),
  // Neon §5 gives a combined global + waihai target of 110; V3.0 adds +24 pure-evil demonic sects (1 shard);
  // V4.0 M16 reclassifies 3 demonic M3 sects (m3v_ji_suozhou_sect, m0_p2_07_sect, m0_p2_09_sect) from zheng to mo.
  batch('B11', 'sect_force', 'realm_force', 'W3-A', 'sect', [[112, 4], [224, 6], [336, 8], [472, 11]], {
    alignmentQuota: alignment([509, 128, 283], 'alignment', { M3: [337, 85, 173] }), regionQuotaEnforced: true,
    regionQuotaM4: [rq(265, 'dongcang'), rq(260, 'xihuang'), rq(265, 'nanman'), rq(240, 'beihai'), rq(114, 'global', 'waihai')],
  }),
  batch('B12', 'herb_flora', 'arts_items', 'W3-A', 'herb', [[90, 3], [210, 5], [310, 7], [430, 9]], {
    regionQuotaM4: [rq(230, 'dongcang'), rq(190, 'xihuang'), rq(320, 'nanman'), rq(180, 'beihai'), rq(120, 'waihai', 'zhongtian')],
  }),
  batch('B13', 'spirit_beast', 'beings', 'W3-A', 'beast', [[85, 3], [196, 5], [294, 7], [405, 9]], {
    regionQuotaM4: [rq(180, 'dongcang'), rq(170, 'xihuang'), rq(260, 'nanman'), rq(180, 'beihai'),
      rq(50, 'zhongtian'), rq(140, 'waihai')],
  }),
  batch('B14', 'material_ore', 'arts_items', 'W3-B', 'ore', [[80, 2], [190, 5], [300, 7], [390, 9]], {
    regionQuotaM4: [rq(180, 'dongcang'), rq(240, 'xihuang'), rq(160, 'nanman'), rq(220, 'beihai'),
      rq(160, 'waihai', 'zhongtian', 'global')],
  }),
  // Neon §6 gives path and grade quotas, but no region quotas.
  batch('B15', 'art_technique', 'arts_items', 'W4', 'art', [[168, 6], [336, 8], [504, 11], [672, 14]], {
    alignmentQuota: alignment([960, 240, 480], 'body.path'),
  }),
  // Neon §6 gives a combined zhongtian + global target of 160, with no per-bucket split;
  // V4.0 M16 aligns 3 companion M3 treasures with their reclassified sects/owners (2 zheng->mo, 1 zheng->none).
  batch('B16', 'treasure_artifact', 'arts_items', 'W4', 'treasure', [[126, 4], [252, 6], [378, 9], [504, 11]], {
    alignmentQuota: alignment([557, 140, 282], 'alignment', { M3: [373, 94, 190] }), regionQuotaEnforced: true,
    regionQuotaM4: [rq(240, 'dongcang'), rq(240, 'xihuang'), rq(240, 'nanman'), rq(240, 'beihai'),
      rq(140, 'waihai'), rq(160, 'zhongtian', 'global')],
    forbidTreasureGrades: ['zhenjie'],
  }),
  batch('B17', 'pill_medicine', 'arts_items', 'W4', 'pill', [[95, 3], [205, 5], [312, 7], [408, 9]], {
    regionQuotaM4: [rq(220, 'dongcang'), rq(190, 'xihuang'), rq(300, 'nanman'), rq(180, 'beihai'),
      rq(130, 'global', 'waihai', 'zhongtian')],
  }),
  batch('B18', 'formation_array', 'arts_items', 'W4', 'formation', [[75, 2], [165, 4], [255, 6], [345, 8]], {
    regionQuotaM4: [rq(230, 'dongcang'), rq(160, 'xihuang'), rq(160, 'nanman'), rq(140, 'beihai'),
      rq(150, 'global', 'waihai', 'zhongtian')],
  }),
  // Informational: talisman, puppet, gu and music_incense each target 250.
  batch('B19', 'talisman_puppet_gu', 'arts_items', 'W4', 'craft', [[92, 3], [200, 5], [300, 7], [408, 9]]),
  batch('B20', 'npc_core', 'beings', 'W5-A', 'npc', [[84, 4], [126, 5], [140, 5], [314, 11]], {
    shardSize: { min: 19, max: 30 },
    alignmentQuota: alignment([308, 77, 178]), regionQuotaEnforced: true,
    regionQuotaM4: [rq(145, 'dongcang'), rq(145, 'xihuang'), rq(137, 'nanman'), rq(128, 'beihai'),
      rq(74, 'zhongtian'), rq(35, 'waihai', 'global')],
    regionQuotaMilestones: {
      M1: [rq(19, 'dongcang'), rq(19, 'xihuang'), rq(19, 'nanman'), rq(17, 'beihai'),
        rq(5, 'zhongtian'), rq(5, 'waihai', 'global')],
      M2: [rq(51, 'dongcang'), rq(49, 'xihuang'), rq(49, 'nanman'), rq(41, 'beihai'),
        rq(11, 'zhongtian'), rq(9, 'waihai', 'global')],
    },
  }),
  batch('B21', 'npc_archetype', 'beings', 'W5-B', 'archetype', [[245, 7], [490, 12], [735, 16], [1020, 22]], {
    shardSize: { min: 35, max: 47 },
    alignmentQuota: alignment([1000, 250, 540]), regionQuotaEnforced: true,
    regionQuotaM4: [rq(548, 'dongcang'), rq(548, 'xihuang'), rq(548, 'nanman'), rq(488, 'beihai'),
      rq(174, 'zhongtian'), rq(184, 'waihai', 'global')],
  }),
  batch('B22', 'event_adventure', 'events', 'W6', 'event', [[180, 6], [360, 9], [600, 14], [750, 17]], {
    shardSize: { min: 30, max: 45 },
    regionQuotaM4: [rq(380, 'dongcang'), rq(380, 'xihuang'), rq(380, 'nanman'), rq(340, 'beihai'),
      rq(410, 'global', 'zhongtian', 'waihai')],
  }),
  batch('B23', 'event_tianmo', 'events', 'W6', 'macro', [[45, 2], [85, 2], [120, 3], [150, 4]], {
    regionQuotaM4: [rq(180, 'global'), rq(35, 'dongcang'), rq(35, 'xihuang'), rq(35, 'nanman'), rq(35, 'beihai'), rq(80, 'zhongtian')],
  }),
  batch('B24', 'rumor_lore', 'events', 'W6', 'rumor', [[165, 5], [255, 6], [480, 11], [700, 16]], {
    flavorProb: true,
    regionQuotaM4: [rq(340, 'dongcang'), rq(340, 'xihuang'), rq(340, 'nanman'), rq(300, 'beihai'),
      rq(280, 'global', 'zhongtian', 'waihai')],
  }),
];

// Neon §4.3. A range such as GEO-002..025 is inclusive.
export const SLOT_OWNERSHIP: Readonly<Record<BatchCode, readonly string[]>> = {
  B01: ['COS-001', 'COS-008', 'COS-009', 'COS-010', 'COS-012', 'REL-001', 'PAT-007', 'GEO-001', 'CAL-007', 'LEX-010'],
  B02: ['CUL-004..018', 'LEX-008'],
  B03: ['COS-003..007'],
  B04: ['COS-002', 'CAL-001', 'CAL-004', 'LEX-009'],
  B05: ['CAL-008', 'CAL-009'],
  B06: ['CUL-001..003'],
  B07: ['GEO-002..025', 'GEO-027', 'CAL-006', 'LEX-006'],
  B08: ['RLM-001..010', 'LEX-005'],
  B09: ['REL-002..008', 'FAC-027'],
  B10: ['REL-009..013'],
  B11: ['CAL-005', 'FAC-001..021', 'FAC-023..026', 'LEX-007'],
  B12: ['ERA-017'],
  B13: ['CAL-015..017'],
  B14: ['GEO-026'],
  B15: ['PAT-001', 'PAT-002', 'PAT-004', 'PAT-010', 'PAT-011', 'ERA-021'],
  B16: ['PAT-012', 'PAT-013', 'ERA-019', 'ART-001..010', 'LEX-004'],
  B17: ['PAT-005', 'ERA-015'],
  B18: ['PAT-003', 'ERA-016'],
  B19: ['PAT-006', 'ERA-018', 'ERA-020'],
  B20: ['FIG-002..017', 'FIG-019..028'],
  B21: ['PAT-009', 'FIG-001', 'FIG-018'],
  B22: ['PAT-008', 'CAL-011..014', 'FAC-022', 'FIG-029'],
  B23: ['COS-011', 'ERA-012', 'ERA-013', 'ART-011', 'CAL-002', 'CAL-003', 'CAL-010'],
  B24: ['ERA-001..011', 'ERA-014', 'IMM-001..010', 'PRV-001..044', 'LEX-001..003'],
};

const canonVolumes: Readonly<Record<CanonFamily, number>> = {
  COS: 1, REL: 2, CUL: 3, PAT: 4, ERA: 5, IMM: 6, ART: 6, RLM: 6, GEO: 7,
  CAL: 8, FAC: 9, FIG: 10, PRV: 11, LEX: 12,
};
export function expandSlotOwnership(): ReadonlyMap<CanonId, BatchCode> {
  const result = new Map<CanonId, BatchCode>();
  for (const [code, ranges] of Object.entries(SLOT_OWNERSHIP)) {
    for (const range of ranges) {
      const parts = /^([A-Z]{3})-(\d{3})(?:\.\.(\d{3}))?$/u.exec(range);
      const vol = parts && canonVolumes[parts[1] as CanonFamily];
      if (!parts || vol === undefined || vol === null) throw new Error('Unknown slot ownership range: ' + range);
      const from = Number(parts[2]), to = Number(parts[3] ?? parts[2]);
      if (to < from) throw new Error('Reversed slot ownership range: ' + range);
      for (let n = from; n <= to; n++) {
        const id = 'WY-V' + String(vol).padStart(2, '0') + '-' + parts[1] + '-' + String(n).padStart(3, '0');
        if (result.has(id)) throw new Error('Multiple slot owners for ' + id);
        result.set(id, code);
      }
    }
  }
  return result;
}

export const compareUtf16 = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
export const normTitle = (title: string): string => title.normalize('NFKC').replace(/[\p{Z}\p{Cf}\p{P}]/gu, '').toLowerCase();

const choices = new WeakMap<z.ZodDiscriminatedUnion, ReadonlyMap<unknown, unknown>>();
function ordered(value: unknown, schema: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (schema instanceof z.ZodDefault || schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return ordered(value, schema.unwrap());
  }
  // Follow the shape, not the output value of a preprocess (legacy grade, realm, etc.).
  if (schema instanceof z.ZodPipe) return ordered(value, schema.out);
  if (Array.isArray(value)) {
    return value.map((item) => ordered(item, schema instanceof z.ZodArray ? schema.element : undefined));
  }
  const obj = value as Record<string, unknown>;
  if (schema instanceof z.ZodDiscriminatedUnion) {
    const field = schema.def.discriminator;
    let branches = choices.get(schema);
    if (!branches) {
      const map = new Map<unknown, unknown>();
      for (const option of schema.options) {
        const tag = option instanceof z.ZodObject ? option.shape[field] : undefined;
        if (tag instanceof z.ZodLiteral) for (const literal of tag.values) map.set(literal, option);
      }
      choices.set(schema, map);
      branches = map;
    }
    return ordered(obj, branches.get(obj[field]));
  }
  const shape = schema instanceof z.ZodObject ? schema.shape : {};
  const keys = [...Object.keys(shape).filter((key) => Object.hasOwn(obj, key)),
    ...Object.keys(obj).filter((key) => !Object.hasOwn(shape, key)).sort(compareUtf16)];
  return Object.fromEntries(keys.map((key) => [key, ordered(obj[key], shape[key])]));
}

/** Deterministic JSON for validated input. Never applies defaults or transforms to author-supplied values. */
export function canonicalize(value: unknown, schema?: z.ZodType): string {
  return JSON.stringify(ordered(value, schema), null, 2) + '\n';
}
