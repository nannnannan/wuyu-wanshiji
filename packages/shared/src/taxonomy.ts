import { z } from 'zod';
import { CATEGORY_BODY_SCHEMAS } from './body.ts';

export { CATEGORY_BODY_SCHEMAS };
export type { CategoryBody } from './body.ts';

export const SEED_CATEGORY_CODES = [
  'law_cosmology','realm_tribulation','obsession_heart','calendar_custom',
  'sect_force','location_city','secret_realm','celestial_court','underworld_reincarnation',
  'npc_core','npc_archetype','spirit_beast',
  'art_technique','treasure_artifact','herb_flora','material_ore','pill_medicine',
  'formation_array','talisman_puppet_gu','natal_talent','currency_trade',
  'event_adventure','event_tianmo','rumor_lore',
] as const;
export const CANON_FAMILIES = ['COS', 'REL', 'CUL', 'PAT', 'ERA', 'IMM', 'ART', 'RLM', 'GEO', 'CAL', 'FAC', 'FIG', 'PRV', 'LEX'] as const;
export const CanonFamilySchema = z.enum(CANON_FAMILIES);
export type CanonFamily = z.infer<typeof CanonFamilySchema>;
export type CanonCategory = `canon_${Lowercase<CanonFamily>}`;
export const CANON_CATEGORY_CODES = CANON_FAMILIES.map((family) => ('canon_' + family.toLowerCase()) as CanonCategory);
export const CATEGORY_CODES = [...SEED_CATEGORY_CODES, ...CANON_CATEGORY_CODES] as const;
export const CategoryCodeSchema = z.enum(CATEGORY_CODES);
export type CategoryCode = z.infer<typeof CategoryCodeSchema>;
export const LoreCategorySchema = CategoryCodeSchema;
export type LoreCategory = CategoryCode;
export const PLACE_CATEGORIES = ['location_city', 'secret_realm', 'canon_geo', 'canon_rlm'] as const satisfies readonly CategoryCode[];
const placeCategories: ReadonlySet<CategoryCode> = new Set(PLACE_CATEGORIES);
export const isPlaceCategory = (category: CategoryCode): boolean => placeCategories.has(category);

export function categoryBodyJsonSchema(code: CategoryCode) {
  return z.toJSONSchema(CATEGORY_BODY_SCHEMAS[code]);
}

export const DIVISIONS = {
  law: '天道与法则纲',
  realm_force: '山河与势力纲',
  beings: '众生与万物纲',
  arts_items: '道途百艺与灵物纲',
  events: '岁月风云与奇遇纲',
  canon: '世界观正典纲',
} as const;
export const DivisionSchema = z.enum(['law', 'realm_force', 'beings', 'arts_items', 'events', 'canon']);
export type Division = z.infer<typeof DivisionSchema>;

export const MORTAL_REGIONS = ['dongcang', 'xihuang', 'nanman', 'beihai'] as const;
export const MortalRegionSchema = z.enum(MORTAL_REGIONS);
export type MortalRegion = z.infer<typeof MortalRegionSchema>;
export const RegionSchema = z.enum(['global', ...MORTAL_REGIONS, 'zhongtian']);
export type Region = z.infer<typeof RegionSchema>;
export const SlotIdSchema = z.enum(['A', 'B', 'C', 'D']);
export type SlotId = z.infer<typeof SlotIdSchema>;
export const LoreSlotSchema = z.enum(['A', 'B', 'C']);
export const GranularitySchema = z.literal([3, 2, 1, 0]);
export type Granularity = z.infer<typeof GranularitySchema>;

export const TAXONOMY_VERSION = 2;
const categoryDetails = {
  law_cosmology: ['law', '天道法则与五域总纲', 'A'],
  realm_tribulation: ['law', '境界阶梯与雷劫问心', 'A'],
  obsession_heart: ['law', '执念母题与道心谱系', 'B'],
  calendar_custom: ['law', '修仙历法、节气与风俗', 'C'],
  sect_force: ['realm_force', '宗门与修行势力', 'C'],
  location_city: ['realm_force', '地点、仙城与坊市', 'B'],
  secret_realm: ['realm_force', '秘境、洞天与古遗迹', 'B'],
  celestial_court: ['realm_force', '中天天庭诸司与仙规', 'C'],
  underworld_reincarnation: ['realm_force', '中天地府与前世命格', 'C'],
  npc_core: ['beings', '精雕核心人物（道侣/挚友）', 'B'],
  npc_archetype: ['beings', '各域常驻名宿与百态散修', 'B'],
  spirit_beast: ['beings', '妖兽、灵宠与异种生灵', 'C'],
  art_technique: ['arts_items', '功法、心法与神通剑诀', 'C'],
  treasure_artifact: ['arts_items', '法宝、道器与随身雅物', 'C'],
  herb_flora: ['arts_items', '药材、灵植与奇花异果', 'C'],
  material_ore: ['arts_items', '材料、灵矿与妖丹遗蜕', 'C'],
  pill_medicine: ['arts_items', '丹药、灵膳与医方汤剂', 'C'],
  formation_array: ['arts_items', '阵法、禁制与洞府大阵', 'C'],
  talisman_puppet_gu: ['arts_items', '符箓、傀儡、蛊术与奇门', 'C'],
  natal_talent: ['arts_items', '先天灵根、道体与命格特性', 'C'],
  currency_trade: ['arts_items', '灵石物价与宗门庶务基准', 'A'],
  event_adventure: ['events', '日常奇遇与四时烟火事件', 'C'],
  event_tianmo: ['events', '域外天魔与五域大势事件链', 'C'],
  rumor_lore: ['events', '古史秘辛、诗词与茶肆传闻', 'C'],
  canon_cos: ['canon', '本源哲学', 'C'],
  canon_rel: ['canon', '三界秩序', 'C'],
  canon_cul: ['canon', '修行境界', 'C'],
  canon_pat: ['canon', '道途百流', 'C'],
  canon_era: ['canon', '纪元真史', 'C'],
  canon_imm: ['canon', '万古真仙', 'C'],
  canon_art: ['canon', '镇界古器', 'C'],
  canon_rlm: ['canon', '绝世秘境', 'C'],
  canon_geo: ['canon', '山海舆图', 'C'],
  canon_cal: ['canon', '灵历风物', 'C'],
  canon_fac: ['canon', '宗门势力', 'C'],
  canon_fig: ['canon', '风华群像', 'C'],
  canon_prv: ['canon', '古谚奇闻', 'C'],
  canon_lex: ['canon', '校勘总典', 'C'],
} as const satisfies Record<CategoryCode, readonly [Division, string, z.infer<typeof LoreSlotSchema>]>;

export const TAXONOMY = CATEGORY_CODES.map((code, index) => {
  const [division, nameZh, defaultSlot] = categoryDetails[code];
  return { code, ord: index + 1, division, nameZh, defaultSlot };
});
