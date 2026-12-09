import {
  CURATED_STARTER_LOCATIONS, MORTAL_REGIONS, OPENING_RANDOM_POOL, OPENING_REGIONS_META, OpeningOptionsResponseSchema,
  PATH_TENDENCY_OPTIONS, ROLE_POSITION_PRESETS, SAMPLE_OBSESSIONS, resolvePathLabel, resolveRoleLabel,
} from '@wuyu/shared';
import type {
  CharacterDraft, CuratedStarterLocationSeed, FeaturedOpeningNpc, MortalRegion, OpeningOptionsResponse, PathTendency,
  PublicLoreEntry, RolePosition, StarterLocationOption,
} from '@wuyu/shared';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import { getPublicLore } from '../lore/read/index.ts';

export const OPENING_BANNED_PHRASES = [
  '——',
  '--',
  '女人，你成功引起了我的注意',
  '你已有取死之道',
  '全场倒吸一口凉气',
  '不值一哂的蝼蚁',
  '乖乖做本座的女人',
  '嘴角勾起一抹',
  '恐怖如斯',
  '美眸微眯',
  '俏脸煞白',
  '薄唇轻启',
  '身为穿越者',
  '似乎',
  '仿佛',
  '宛如',
  '如同',
  '几乎',
  '进行',
  '加以',
  '予以',
  '嘴角微微上扬',
  '眼中闪过',
  '心湖泛起涟漪',
  '投石入湖',
  '像小兽',
  '万念俱灰',
  '一股莫名',
  '感到一阵',
  '意识到自己',
  '不禁',
  '不由得',
  '本条目',
  '玩家可以在此',
  '设计意图',
  '生死相许',
  '早已倾心',
  '扑入怀中',
] as const;

export function sanitizeInlineField(raw: string): string {
  let out = raw.replace(/——|--|—/gu, '，').replace(/\s+/gu, ' ').trim();
  for (const phrase of OPENING_BANNED_PHRASES) {
    if (phrase === '——' || phrase === '--') continue;
    if (out.includes(phrase)) out = out.replaceAll(phrase, '');
  }
  return out.replace(/^[，、；：]+|[，、；：]+$/gu, '').trim() || '寻一处心安之地';
}

export function validateOpeningProse(text: string): { ok: boolean; reasons: string[] } {
  const trimmed = text.trim();
  const reasons: string[] = [];
  if ([...trimmed].length < 60) reasons.push('too_short');
  if (trimmed.includes('—')) reasons.push('em_dash');
  for (const phrase of OPENING_BANNED_PHRASES) {
    if (trimmed.includes(phrase)) reasons.push('banned:' + phrase);
  }
  return { ok: reasons.length === 0, reasons };
}

const REGION_FALLBACK_ATMOSPHERE: Readonly<Record<MortalRegion, string>> = {
  dongcang: '清溪水雾漫过青石街阶，茶寮新焙灵茶与松墨清气顺风散开，往来行客皆敛锋慢行。',
  xihuang: '红石街巷洒满清朗晨晖，胡杨炭火盆旁飘着热咸奶茶与烘麦饼的香气，驼铃声由远及近。',
  nanman: '山岚翠气绕着竹桥与干栏木檐，百草晒匾与山泉清渠相映，早市人声温和松快。',
  beihai: '暖玉灯映着蓝冰街廊，地热白雾与松炭铁壶的热气驱散寒意，炉畔留着待客温茶。',
};

function queryFeaturedNpcs(world: ReadonlyDb, locationId: string): FeaturedOpeningNpc[] {
  return world.all(
    `SELECT id, title, category FROM lore_entries
     WHERE location_id = ? AND status = 'canon' AND category IN ('npc_core', 'npc_archetype')
     ORDER BY CASE category WHEN 'npc_core' THEN 0 ELSE 1 END, id LIMIT 4`,
    locationId,
  ).flatMap((row): FeaturedOpeningNpc[] => {
    const kind = row.category === 'npc_core' || row.category === 'npc_archetype' ? row.category : undefined;
    return typeof row.id === 'string' && typeof row.title === 'string' && kind
      ? [{ id: row.id, title: sanitizeInlineField(row.title), kind }]
      : [];
  });
}

export function buildOpeningOptions(world: ReadonlyDb): OpeningOptionsResponse {
  const regions = MORTAL_REGIONS.map((region) => {
    const meta = OPENING_REGIONS_META[region];
    const seeds = CURATED_STARTER_LOCATIONS[region];
    const seen = new Set<string>();
    const resolved: StarterLocationOption[] = [];

    for (const seed of seeds) {
      const row = world.get(
        `SELECT id, title, summary_compact FROM lore_entries
         WHERE id = ? AND category = 'location_city' AND region = ? AND status = 'canon' LIMIT 1`,
        seed.id, region,
      );
      if (!row || typeof row.id !== 'string') continue;
      seen.add(row.id);
      const npcs = queryFeaturedNpcs(world, row.id);
      resolved.push({
        id: row.id,
        title: sanitizeInlineField(typeof row.title === 'string' ? row.title : seed.title),
        region,
        summary: sanitizeInlineField(typeof row.summary_compact === 'string' ? row.summary_compact : seed.summary),
        atmosphere: seed.atmosphere,
        featuredNpcs: npcs.length ? npcs : [...seed.fallbackNpcs],
        recommendedFor: [...seed.recommendedFor],
        verifiedInWorld: true,
      });
    }

    if (resolved.length < 4) {
      const extras = world.all(
        `SELECT id, title, summary_compact FROM lore_entries
         WHERE category = 'location_city' AND region = ? AND status = 'canon'
         ORDER BY CASE importance WHEN 'S' THEN 0 WHEN 'A' THEN 1 ELSE 2 END, id LIMIT 4`,
        region,
      );
      for (const row of extras) {
        if (resolved.length >= 4) break;
        if (typeof row.id !== 'string' || seen.has(row.id)) continue;
        seen.add(row.id);
        resolved.push({
          id: row.id,
          title: sanitizeInlineField(String(row.title ?? row.id)),
          region,
          summary: sanitizeInlineField(String(row.summary_compact ?? meta.summary)),
          atmosphere: REGION_FALLBACK_ATMOSPHERE[region],
          featuredNpcs: queryFeaturedNpcs(world, row.id),
          recommendedFor: ['wandering_folk', 'sect_disciple', 'custom'],
          verifiedInWorld: true,
        });
      }
    }

    const locations: StarterLocationOption[] = resolved.length
      ? resolved
      : seeds.map((seed) => ({
          id: seed.id,
          title: seed.title,
          region,
          summary: seed.summary,
          atmosphere: seed.atmosphere,
          featuredNpcs: [...seed.fallbackNpcs],
          recommendedFor: [...seed.recommendedFor],
          verifiedInWorld: false,
        }));

    return {
      id: region,
      nameZh: meta.nameZh,
      epithet: meta.epithet,
      summary: meta.summary,
      defaultLocationId: locations[0]!.id,
      locations,
    };
  });

  return OpeningOptionsResponseSchema.parse({
    rolePositions: [...ROLE_POSITION_PRESETS],
    regions,
    pathTendencies: [...PATH_TENDENCY_OPTIONS],
    sampleObsessions: [...SAMPLE_OBSESSIONS],
    randomPool: OPENING_RANDOM_POOL,
  });
}

function legacyDefaultLocation(world: ReadonlyDb, region: MortalRegion): string | null {
  const start = world.get(
    `SELECT id FROM lore_entries WHERE category = 'location_city' AND region = ? AND status = 'canon'
     ORDER BY CASE importance WHEN 'S' THEN 0 WHEN 'A' THEN 1 ELSE 2 END, id LIMIT 1`,
    region,
  )?.id;
  return typeof start === 'string' ? start : null;
}

export function resolveStartingLocationId(
  world: ReadonlyDb,
  character: CharacterDraft,
): { locationId: string | null; invalid?: true } {
  const { originRegion, startingLocationId, rolePosition } = character;
  if (startingLocationId !== undefined) {
    const row = world.get('SELECT id, region, category, status FROM lore_entries WHERE id = ? LIMIT 1', startingLocationId);
    if (row) {
      if (row.status !== 'canon' || row.category !== 'location_city' || row.region !== originRegion) {
        return { locationId: null, invalid: true };
      }
      return { locationId: String(row.id) };
    }
    const isKnownCuratedForRegion = CURATED_STARTER_LOCATIONS[originRegion].some((seed) => seed.id === startingLocationId);
    if (!isKnownCuratedForRegion) return { locationId: null, invalid: true };
    const regionHasAnyCurated = CURATED_STARTER_LOCATIONS[originRegion].some((seed) =>
      Boolean(world.get("SELECT 1 FROM lore_entries WHERE id = ? AND status = 'canon' LIMIT 1", seed.id)),
    );
    if (regionHasAnyCurated) return { locationId: null, invalid: true };
    return { locationId: legacyDefaultLocation(world, originRegion) };
  }

  if (rolePosition !== undefined) {
    const seeds = CURATED_STARTER_LOCATIONS[originRegion];
    const preferred = [
      ...seeds.filter((seed) => seed.recommendedFor.includes(rolePosition)),
      ...seeds,
    ];
    for (const seed of preferred) {
      const found = world.get(
        `SELECT id FROM lore_entries WHERE id = ? AND category = 'location_city' AND region = ? AND status = 'canon' LIMIT 1`,
        seed.id, originRegion,
      )?.id;
      if (typeof found === 'string') return { locationId: found };
    }
  }

  return { locationId: legacyDefaultLocation(world, originRegion) };
}

function findCuratedSeed(region: MortalRegion, locationId: string | null): CuratedStarterLocationSeed {
  const list = CURATED_STARTER_LOCATIONS[region];
  return (locationId ? list.find((item) => item.id === locationId) : undefined) ?? list[0]!;
}

const REGION_SEASON_OPENING: Readonly<Record<MortalRegion, string>> = {
  dongcang: '天衍元年立春，东苍晨雾尚带几分清润水气',
  xihuang: '天衍元年立春，西荒天际初透微暖晨晖，风里沙气干爽',
  nanman: '天衍元年立春，南蛮山岚轻绕溪桥，草木新芽带着露气',
  beihai: '天衍元年立春，北海细雪初歇，天幕澄净而地脉温气不散',
};

function locationSceneSentence(
  region: MortalRegion,
  entry: PublicLoreEntry | undefined,
  seed: CuratedStarterLocationSeed,
): { title: string; paragraph: string } {
  const title = sanitizeInlineField(entry?.title ?? seed.title);
  const matchedCurated = entry ? CURATED_STARTER_LOCATIONS[region].find((item) => item.id === entry.id) : seed;
  if (matchedCurated) {
    return {
      title,
      paragraph: `${REGION_SEASON_OPENING[region]}。你顺着石阶踏入${title}，${matchedCurated.atmosphere}`,
    };
  }
  const fields = entry && entry.category === 'location_city' ? entry.body_json : undefined;
  const landscape = fields && typeof fields.landscape === 'string' ? sanitizeInlineField(fields.landscape) : '';
  const hospitality = fields && typeof fields.hospitality === 'string' ? sanitizeInlineField(fields.hospitality) : '';
  const summary = entry?.summary_compact ? sanitizeInlineField(entry.summary_compact) : REGION_FALLBACK_ATMOSPHERE[region];
  const detail = [landscape || summary, hospitality].filter(Boolean).join('；');
  return {
    title,
    paragraph: `${REGION_SEASON_OPENING[region]}。你放缓脚步踏入${title}，${detail.endsWith('。') ? detail : detail + '。'}`,
  };
}

function roleAndPathParagraph(input: {
  name: string;
  region: MortalRegion;
  locationTitle: string;
  obsession: string;
  pastLifeRefs: readonly string[];
  rolePosition: RolePosition;
  roleLabel: string;
  pathTendency: PathTendency;
}): string {
  const { name, region, locationTitle, obsession, pastLifeRefs, rolePosition, roleLabel, pathTendency } = input;
  const cleanName = sanitizeInlineField(name);
  const cleanObsession = sanitizeInlineField(obsession);

  const regionSectFlavor: Readonly<Record<MortalRegion, string>> = {
    dongcang: '外山与书院往来最重礼数，袖口新浆的青布衣角还带着晨课松墨香',
    xihuang: '边城门人下山先学看风辨水，腰间水囊与记名木牌系得端正',
    nanman: '山门外派弟子入城先净手敛气，药囊里备着辨草木签与素帕',
    beihai: '北境门人出门常备暖石火折，外门木牌贴着防寒绒绳收在袖内',
  };

  let roleBeat: string;
  switch (rolePosition) {
    case 'sect_disciple':
      roleBeat = `${cleanName}初入修行门墙不久，如今是炼气初期的宗门初入弟子。${regionSectFlavor[region]}，今日奉一桩寻常庶务初至${locationTitle}，既守着师门交代的分寸，也对眼前的街巷风物满怀新奇。`;
      break;
    case 'wandering_folk':
      roleBeat = `${cleanName}不挂大宗名帖，以炼气初期的坊市江湖散修之身行路至此。肩头布囊里收着几枚散晶与耐放干粮，凭自己的一双手艺与眼力在${locationTitle}歇脚换茶，去留皆由本心。`;
      break;
    case 'legacy_heir':
      roleBeat = `${cleanName}身为炼气初期的残脉守器传人，怀里贴身收着油布细细裹好的旧门遗物。老辈留下的名声早已不显，你循着旧日线索踏入${locationTitle}，只盼在市井烟火里稳稳护住这一脉手艺与故约。`;
      break;
    case 'reincarnated': {
      const echo = pastLifeRefs.length ? `识海深处偶有「${sanitizeInlineField(pastLifeRefs[0]!)}」的一缕残响掠过` : '前尘往事多已随忘川雾散，唯在踏上石阶时生出一丝温热的熟稔感';
      roleBeat = `${cleanName}是重渡人间未久的轮回转世客，此世方入炼气初期。${echo}，如今立在${locationTitle}的晨风里，旧岁因果不急追索，今生步履皆待从头写起。`;
      break;
    }
    case 'custom':
      roleBeat = `${cleanName}以「${sanitizeInlineField(roleLabel)}」的营生与身份行走人间，修为尚在炼气初期。随身行囊收拾得利落妥帖，初抵${locationTitle}，不急着攀附高门，只按平日习惯先看清街市冷暖与风向。`;
      break;
  }

  let pathBeat: string;
  switch (pathTendency) {
    case 'zheng':
      pathBeat = `你心向正道，信奉守诺明心、炼执成愿，行事不欺弱小，把「${cleanObsession}」这桩心念端端正正放在胸口，愿凭日积月累的修行一步步兑现。`;
      break;
    case 'zhongli':
      pathBeat = `你素来中立自在，不拘门户高下，亦不喜无端争胜，只将「${cleanObsession}」记在心间，顺着四时山水与人间茶饭慢慢寻路。`;
      break;
    case 'mo':
      pathBeat = `你道心偏属魔道真性，深知五域正魔皆以执念为源，宁燃心火破障也不肯作违心虚言；入乡仍守此地落剑息争的宿约，只把「${cleanObsession}」攥得滚烫分明。`;
      break;
  }

  return roleBeat + pathBeat;
}

function publicStageOnePresence(world: ReadonlyDb, locationId: string | null, seed: CuratedStarterLocationSeed): string {
  if (locationId) {
    const rows = world.all(
      `SELECT id FROM lore_entries WHERE location_id = ? AND status = 'canon'
       AND category IN ('npc_core', 'npc_archetype')
       ORDER BY CASE category WHEN 'npc_archetype' THEN 0 ELSE 1 END, id LIMIT 2`,
      locationId,
    );
    const descriptions: string[] = [];
    for (const row of rows) {
      if (typeof row.id !== 'string') continue;
      const lore = getPublicLore(world, row.id);
      if (!lore) continue;
      const name = sanitizeInlineField(lore.title);
      if (lore.category === 'npc_archetype' && typeof lore.body_json.occupation === 'string') {
        descriptions.push(`${name}正在近处忙着${sanitizeInlineField(lore.body_json.occupation)}的日常活计`);
      } else {
        descriptions.push(`${name}亦在廊下各自安顿手头庶务，尚未与生客深谈`);
      }
    }
    if (descriptions.length) {
      return `不远处，${descriptions.join('，')}。`;
    }
  }
  const fallback = seed.fallbackNpcs[0];
  return fallback
    ? `不远处，常驻此地的${sanitizeInlineField(fallback.title)}正低头打理晨间庶务，往来行客各自安稳歇脚。`
    : '不远处，早起的街坊与过路行客正各自打理晨间庶务，茶香与人声都显得安稳从容。';
}

const REGION_INVITATION_CLOSING: Readonly<Record<MortalRegion, string>> = {
  dongcang: '檐下空着一方干净木案，新茶热气袅袅，你随时可以上前搭话问讯，或先在街巷间缓步看看。',
  xihuang: '炭盆与茶席旁尚留着空位，风铃轻响，你尽可先讨一碗热茶歇脚，再向身旁人开口打听。',
  nanman: '竹檐下清茶已备，水声与风铃清脆入耳，你想先向近处行客问路，或是独自走走都正相宜。',
  beihai: '炉畔热汤微沸，暖意融融，你大可先烘暖指尖，再决定要与谁搭第一句话。',
};

export interface CuratedOpeningInput {
  readonly name: string;
  readonly originRegion: MortalRegion;
  readonly obsession: string;
  readonly pastLifeRefs?: readonly string[] | undefined;
  readonly rolePosition?: RolePosition | undefined;
  readonly customRoleLabel?: string | undefined;
  readonly pathTendency?: PathTendency | undefined;
  readonly locationId: string | null;
}

export interface ComposedOpening {
  readonly text: string;
  readonly locationTitle: string;
  readonly rolePosition: RolePosition;
  readonly roleLabel: string;
  readonly pathTendency: PathTendency;
  readonly pathLabel: string;
}

export function composeCuratedOpening(world: ReadonlyDb, input: CuratedOpeningInput): ComposedOpening {
  const rolePosition: RolePosition = input.rolePosition ?? 'wandering_folk';
  const pathTendency: PathTendency = input.pathTendency ?? 'zhongli';
  const roleLabel = resolveRoleLabel(rolePosition, input.customRoleLabel);
  const pathLabel = resolvePathLabel(pathTendency);
  const seed = findCuratedSeed(input.originRegion, input.locationId);
  const entry = input.locationId ? getPublicLore(world, input.locationId) : undefined;
  const { title: locationTitle, paragraph: firstParagraph } = locationSceneSentence(input.originRegion, entry, seed);
  const secondParagraph = roleAndPathParagraph({
    name: input.name,
    region: input.originRegion,
    locationTitle,
    obsession: input.obsession,
    pastLifeRefs: input.pastLifeRefs ?? [],
    rolePosition,
    roleLabel,
    pathTendency,
  });
  const thirdParagraph = publicStageOnePresence(world, input.locationId, seed) + REGION_INVITATION_CLOSING[input.originRegion];
  const text = [firstParagraph, secondParagraph, thirdParagraph].join('\n\n');
  return {
    text,
    locationTitle,
    rolePosition,
    roleLabel,
    pathTendency,
    pathLabel,
  };
}
