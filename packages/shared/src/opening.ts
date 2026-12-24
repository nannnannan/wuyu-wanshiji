import { z } from 'zod';
import { NonemptyStringSchema as text } from './common.ts';
import { MortalRegionSchema } from './taxonomy.ts';
import type { MortalRegion } from './taxonomy.ts';

export const ROLE_POSITIONS = [
  'sect_disciple',
  'wandering_folk',
  'legacy_heir',
  'reincarnated',
  'custom',
] as const;
export const RolePositionSchema = z.enum(ROLE_POSITIONS);
export type RolePosition = z.infer<typeof RolePositionSchema>;

export const CustomRoleLabelSchema = text.refine((value) => [...value].length <= 40, '自定义定位不超过 40 字');

export const PATH_TENDENCIES = ['zheng', 'zhongli', 'mo'] as const;
export const PathTendencySchema = z.enum(PATH_TENDENCIES);
export type PathTendency = z.infer<typeof PathTendencySchema>;

export const OPENING_MODES = ['curated', 'llm'] as const;
export const OpeningModeSchema = z.enum(OPENING_MODES);
export type OpeningMode = z.infer<typeof OpeningModeSchema>;

export const RolePositionPresetSchema = z.strictObject({
  id: RolePositionSchema,
  nameZh: text,
  tagline: text,
  description: text,
  startingHook: text,
  allowsCustomLabel: z.boolean(),
});
export type RolePositionPreset = z.infer<typeof RolePositionPresetSchema>;

export const PathTendencyOptionSchema = z.strictObject({
  id: PathTendencySchema,
  nameZh: text,
  motto: text,
  description: text,
});
export type PathTendencyOption = z.infer<typeof PathTendencyOptionSchema>;

export const FeaturedOpeningNpcSchema = z.strictObject({
  id: text,
  title: text,
  kind: z.enum(['npc_core', 'npc_archetype']),
});
export type FeaturedOpeningNpc = z.infer<typeof FeaturedOpeningNpcSchema>;

export const StarterLocationOptionSchema = z.strictObject({
  id: text,
  title: text,
  region: MortalRegionSchema,
  summary: text,
  atmosphere: text,
  featuredNpcs: z.array(FeaturedOpeningNpcSchema),
  recommendedFor: z.array(RolePositionSchema),
  verifiedInWorld: z.boolean(),
});
export type StarterLocationOption = z.infer<typeof StarterLocationOptionSchema>;

export const OpeningRegionOptionSchema = z.strictObject({
  id: MortalRegionSchema,
  nameZh: text,
  epithet: text,
  summary: text,
  defaultLocationId: text,
  locations: z.array(StarterLocationOptionSchema).min(1),
});
export type OpeningRegionOption = z.infer<typeof OpeningRegionOptionSchema>;

export const SampleObsessionSchema = z.strictObject({
  text,
  region: MortalRegionSchema.optional(),
  rolePosition: RolePositionSchema.optional(),
  pathTendency: PathTendencySchema.optional(),
});
export type SampleObsession = z.infer<typeof SampleObsessionSchema>;

export const RandomRollPoolSchema = z.strictObject({
  surnames: z.array(text).min(8),
  givenNames: z.array(text).min(12),
  customRoleLabels: z.array(text).min(6),
  obsessions: z.array(SampleObsessionSchema).min(12),
});
export type RandomRollPool = z.infer<typeof RandomRollPoolSchema>;

export const OpeningHeroineOptionSchema = z.strictObject({
  id: text,
  title: text,
  region: MortalRegionSchema,
  alignment: PathTendencySchema,
  locationId: text,
  locationTitle: text,
  epithet: text.refine((value) => {
    const len = [...value].length;
    return len >= 4 && len <= 14;
  }, 'epithet 不超过 14 字且不少于 4 字'),
  publicHook: text,
  firstLine: text,
  featured: z.boolean(),
});
export type OpeningHeroineOption = z.infer<typeof OpeningHeroineOptionSchema>;

export const OpeningOptionsResponseSchema = z.strictObject({
  rolePositions: z.array(RolePositionPresetSchema).length(5),
  regions: z.array(OpeningRegionOptionSchema).length(4),
  pathTendencies: z.array(PathTendencyOptionSchema).length(3),
  sampleObsessions: z.array(SampleObsessionSchema).min(12),
  randomPool: RandomRollPoolSchema,
  heroines: z.array(OpeningHeroineOptionSchema),
});
export type OpeningOptionsResponse = z.infer<typeof OpeningOptionsResponseSchema>;

export const SaveOpeningRequestSchema = z.strictObject({
  mode: OpeningModeSchema.default('curated'),
});
export type SaveOpeningRequest = z.infer<typeof SaveOpeningRequestSchema>;

export const SaveOpeningResponseSchema = z.strictObject({
  saveId: text,
  nodeId: text,
  content: text,
  mode: OpeningModeSchema,
  effectiveMode: OpeningModeSchema,
  fallbackReason: text.optional(),
  rolePosition: RolePositionSchema,
  roleLabel: text,
  pathTendency: PathTendencySchema,
  pathLabel: text,
  region: MortalRegionSchema,
  locationId: text.nullable(),
  locationTitle: text,
  heroineId: text.nullable().optional(),
  heroineTitle: text.nullable().optional(),
  suggestedReplies: z.array(text).optional(),
});
export type SaveOpeningResponse = z.infer<typeof SaveOpeningResponseSchema>;

export const ROLE_POSITION_PRESETS: readonly RolePositionPreset[] = [
  {
    id: 'sect_disciple',
    nameZh: '宗门初入弟子',
    tagline: '新领木牌，晨钟初试红尘差事',
    description: '刚入外山或附郭书院学宫不久的年轻弟子，衣袖尚带新浆布香，有师门规矩护身，也有初下山办事的青涩与热忱。',
    startingHook: '腰悬新领的外门记名木牌，奉庶务小差或休沐早课踏入城坊，正宜向当地师兄姐、掌柜或脚夫问路搭话。',
    allowsCustomLabel: false,
  },
  {
    id: 'wandering_folk',
    nameZh: '坊市江湖散修',
    tagline: '一囊散晶，凭手艺与眼力走四方',
    description: '不挂大宗门户名帖的自在散修，靠辨药、修器、押船或跑驿挣茶饭资粮，熟稔街巷烟火与行路规矩。',
    startingHook: '行囊里装着赶路干粮与几枚散晶，刚在城坊茶棚或歇脚摊卸下风尘，先听市井消息再定去留。',
    allowsCustomLabel: false,
  },
  {
    id: 'legacy_heir',
    nameZh: '残脉守器传人',
    tagline: '油布裹旧物，独守一脉微光与旧约',
    description: '出身式微老斋、守碑小脉或百工旧户，怀揣长辈留下的半卷残谱或一件旧器，不求张扬，只求把这一脉手艺与诺言续下去。',
    startingHook: '贴身收着油布包好的旧门信物，循着长辈留下的旧址与故交线索来到此地，宜从老铺、碑廊或茶寮寻访起。',
    allowsCustomLabel: false,
  },
  {
    id: 'reincarnated',
    nameZh: '轮回转世客',
    tagline: '新岁少年身，偶拾隔世残响与旧诺',
    description: '自轮回渡水重入人间的年轻修行者，今生方入炼气初期，前尘多已随忘川雾散，唯在熟悉风物前偶有片刻似曾相识的温热直觉。',
    startingHook: '立在初春街巷石阶前，耳畔风声与茶烟勾起一丝未散尽的旧岁余韵，今生因果皆待亲手重新落笔。',
    allowsCustomLabel: false,
  },
  {
    id: 'custom',
    nameZh: '完全自定义',
    tagline: '自题名号行当，在五域烟火里落子',
    description: '自行拟定入世身份与日常营生，无论是游方画师、抄书寒士、酿酒学徒还是护商刀客，皆以炼气初期之身自在开篇。',
    startingHook: '带着自选的营生家伙与随身行囊踏入坊市，周围行客各忙生计，正可按自己的步调开口问讯。',
    allowsCustomLabel: true,
  },
] as const;

export const PATH_TENDENCY_OPTIONS: readonly PathTendencyOption[] = [
  {
    id: 'zheng',
    nameZh: '正道·守戒明心',
    motto: '立矩护人，难时仍守己约',
    description: '以门规戒律与本心驾驭执念，讲求诺言与担当；遇亲友犯禁或大局相迫时，须亲手承担取舍之重。',
  },
  {
    id: 'zhongli',
    nameZh: '中立·随心逐道',
    motto: '不拘门户，利害与心意自决',
    description: '不附正魔名号，凭技艺、眼力与交易行走五域；既可独善求真，也可在风波起时自行择边。',
  },
  {
    id: 'mo',
    nameZh: '魔道·纵执掠道',
    motto: '弱肉强食，以他人代价成己道果',
    description: '纵容恶执、贪欲与杀心，夺脉抢机、不择手段；入魔道便须直面正道清剿与同门倾轧的真实血价。',
  },
] as const;

export interface CuratedStarterLocationSeed {
  readonly id: string;
  readonly title: string;
  readonly region: MortalRegion;
  readonly summary: string;
  readonly atmosphere: string;
  readonly recommendedFor: readonly RolePosition[];
  readonly fallbackNpcs: readonly FeaturedOpeningNpc[];
}

export const OPENING_REGIONS_META: Readonly<Record<MortalRegion, {
  readonly nameZh: string;
  readonly epithet: string;
  readonly summary: string;
}>> = {
  dongcang: {
    nameZh: '东苍',
    epithet: '诗剑烟水 · 暗峰潜影',
    summary: '清溪竹影与千镜湖港交织的文剑之域，白虹铸剑与书院墨香之下，亦藏幽月暗峰的阴寒耳目与世家暗斗。',
  },
  xihuang: {
    nameZh: '西荒',
    epithet: '大漠砾原 · 血税争水',
    summary: '绿洲驼市、神火炉坊与星漠夜市夹在广漠之间，赤原矿场血税沉重，漠外劫道频仍，一口净水与一盆暖火皆来之不易。',
  },
  nanman: {
    nameZh: '南蛮',
    epithet: '翠江百药 · 毒瘴黑帆',
    summary: '丹穴药都、吊脚歌城与蛊寨水巷依山临水，深林毒瘴凶险，南港外海常有红莲黑帆劫掠商舟，灯火安稳只在守得住的城寨之内。',
  },
  beihai: {
    nameZh: '北海',
    epithet: '霜华暖廊 · 断崖寒阶',
    summary: '蓝冰温泉廊与寒梅古渡护着北境商旅，城外雪原严寒致命，幽烛断崖上孤星魔宗威压森冷，独行一步踏错便再难回城。',
  },
};

export const CURATED_STARTER_LOCATIONS: Readonly<Record<MortalRegion, readonly CuratedStarterLocationSeed[]>> = {
  dongcang: [
    {
      id: 'loc.dongcang.baihong_city',
      title: '白虹城',
      region: 'dongcang',
      summary: '青冥剑域铸剑名城，北望青霄三十六峰，东街百炼坊铁声不绝，西巷茶寮云驿清宁，入城须验剑玉并守十里落剑规矩。',
      atmosphere: '清溪穿东街石渠而过，淬火水雾混着西巷雨前灵茶清气，城门巡剑弟子查验腰牌极严，入城方得片刻安歇。',
      recommendedFor: ['sect_disciple', 'legacy_heir', 'wandering_folk'],
      fallbackNpcs: [
        { id: 'npc.dongcang.gu_yanran', title: '顾烟岚', kind: 'npc_core' },
        { id: 'npc.dongcang.lin_jichuan', title: '林霁川', kind: 'npc_core' },
        { id: 'archetype.dongcang.m3_b21_02_03', title: '周福生', kind: 'npc_archetype' },
      ],
    },
    {
      id: 'loc.dongcang.qingxi_book_city',
      title: '青溪书城',
      region: 'dongcang',
      summary: '东苍扶风青原腹地的文脉名城，清溪贯巷、松墨常润，西接太虚书院与百年墨坊，旧书摊迎布衣寒士。',
      atmosphere: '临水长廊晒着新抄竹纸，松烟墨香顺着青石桥面漫开，旧书肆檐下摆着温茶与待校的残卷拓片。',
      recommendedFor: ['sect_disciple', 'reincarnated', 'custom'],
      fallbackNpcs: [
        { id: 'npc.dongcang.jiang_yingxue', title: '江映雪', kind: 'npc_core' },
        { id: 'npc.dongcang.pei_jingxing', title: '裴景行', kind: 'npc_core' },
        { id: 'archetype.dongcang.res_015', title: '许浣纱', kind: 'npc_archetype' },
      ],
    },
    {
      id: 'loc.dongcang.canglan_immortal_city',
      title: '沧澜仙城',
      region: 'dongcang',
      summary: '东苍千镜水国湖心大岛水陆名城，双层港泊云舟画舫，十二水坊贯通百湖，聚镜水灵茶与剑玉墨市。',
      atmosphere: '双层仙港上层泊着敛翼云舟，下层画舫水波轻拍青石埠头，十二临水坊市早茶初沸，琴音与船桨声清朗相和。',
      recommendedFor: ['wandering_folk', 'custom', 'reincarnated'],
      fallbackNpcs: [
        { id: 'npc.dongcang.hua_xichao', title: '花惜朝', kind: 'npc_core' },
        { id: 'npc.dongcang.mo_ziyuan', title: '墨子渊', kind: 'npc_core' },
      ],
    },
    {
      id: 'loc.dongcang.baihong_tenli_dismount_stalls',
      title: '白虹十里接引坪歇脚摊',
      region: 'dongcang',
      summary: '白虹城外十里落剑坪畔的凉棚歇脚群摊，御剑客至此敛芒入鞘，三文饮酸梅桑茶，两散晶可拼骡车入城。',
      atmosphere: '青石落剑坪旁竹棚连绵，粗陶茶缸盛着酸梅桑茶，脚夫正替过路客捆扎书篓与粗布裹剑袋，热闹又松快。',
      recommendedFor: ['wandering_folk', 'custom'],
      fallbackNpcs: [
        { id: 'archetype.dongcang.m2_res_094', title: '班承禾', kind: 'npc_archetype' },
        { id: 'archetype.dongcang.m3_b21_16_01', title: '周顺安', kind: 'npc_archetype' },
      ],
    },
  ],
  xihuang: [
    {
      id: 'loc.xihuang.yaoguang_tianchi_cheng',
      title: '瑶光天池城',
      region: 'xihuang',
      summary: '瑶光绿洲道中枢名城，依碧蓝天池灵眼与三十六池暗渠筑城，汇袖中摸价驼市、淬体古酒坊与四海云驿总站。',
      atmosphere: '红石穹顶与胡杨长堤映在碧蓝天池水面，湖岸驼市茶锅翻滚着咸奶茶香，护商刀客与老商客笼袖议价，水契与路引查得极紧。',
      recommendedFor: ['sect_disciple', 'wandering_folk', 'custom'],
      fallbackNpcs: [
        { id: 'npc.xihuang.song_zhaoyue', title: '宋昭月', kind: 'npc_core' },
        { id: 'archetype.xihuang.res_061', title: '岑芦花', kind: 'npc_archetype' },
        { id: 'archetype.xihuang.m3_b21_22_03', title: '马守仁', kind: 'npc_archetype' },
      ],
    },
    {
      id: 'loc.xihuang.wangxing_zhen_yeshi',
      title: '望星镇与星漠夜市',
      region: 'xihuang',
      summary: '坠星西极漠东缘青石平顶重镇与琉璃灯夜市，交易天外陨铁、黑市残器与星纹沙漏，夜里风沙骤紧、真假货色混杂。',
      atmosphere: '青石平顶街巷悬起成串防风琉璃灯，胡杨炭盆映着往来兜帽行客，摊前算珠脆响，出了灯影外便是随时吞人的荒漠夜色。',
      recommendedFor: ['wandering_folk', 'reincarnated', 'custom'],
      fallbackNpcs: [
        { id: 'npc.xihuang.tang_xinyue', title: '唐新月', kind: 'npc_core' },
        { id: 'archetype.xihuang.m3_b21_25_07', title: '陶蜜儿', kind: 'npc_archetype' },
        { id: 'archetype.xihuang.res_079', title: '皮静姝', kind: 'npc_archetype' },
      ],
    },
    {
      id: 'loc.xihuang.qiandeng_shiku_shoudengxiang',
      title: '千灯石窟守灯旧巷',
      region: 'xihuang',
      summary: '千灯丹霞岭万重石龛下的青石旧巷，流传守灯石匠旧事，过路匠客须替低龛添油换一宿遮风石榻。',
      atmosphere: '丹霞红岩绝壁下层叠石龛灯火温黄，枣荫小栈门前飘着焙枣干与热奶茶香，早起添油的木梯轻靠在青石阶旁。',
      recommendedFor: ['legacy_heir', 'reincarnated'],
      fallbackNpcs: [
        { id: 'npc.xihuang.luo_ningxue', title: '罗凝雪', kind: 'npc_core' },
        { id: 'archetype.xihuang.m3_b21_32_04', title: '柳七娘', kind: 'npc_archetype' },
      ],
    },
    {
      id: 'loc.xihuang.shenhuo_cheng_bailianfang',
      title: '神火城百炼大炉坊',
      region: 'xihuang',
      summary: '神火城核心炼器炉区，坊内凭炉筹排期、严禁私斗扰火，设十二地火炉、留名铁砧与北海冰髓淬池。',
      atmosphere: '红岩半廊内十二座地火炉热浪扑面，冰髓淬池腾起白雾，重锤与护坊阵铃此起彼伏，违坊规动武者当场扣器逐出。',
      recommendedFor: ['legacy_heir', 'sect_disciple'],
      fallbackNpcs: [
        { id: 'npc.xihuang.lu_danxia', title: '鲁丹霞', kind: 'npc_core' },
        { id: 'archetype.xihuang.m3_b21_31_03', title: '温翠微', kind: 'npc_archetype' },
      ],
    },
  ],
  nanman: [
    {
      id: 'loc.nanman.qingluan_baiyao_city',
      title: '青鸾百药城',
      region: 'nanman',
      summary: '丹穴药谷谷口药都，青石长街百步一药庐，行论龄定价之规，城中护阵禁斗，偏巷义诊棚全凭药师自贴灵草支撑。',
      atmosphere: '清渠绕着晒满百草的竹匾流过青石长街，悬壶总阁前药香清润，采药人背篓里尚带深林湿泥与毒瘴防雾囊。',
      recommendedFor: ['sect_disciple', 'wandering_folk', 'legacy_heir'],
      fallbackNpcs: [
        { id: 'archetype.nanman.m3_b21_40_03', title: '蒙阿石', kind: 'npc_archetype' },
        { id: 'archetype.nanman.res_115', title: '屈冬雪', kind: 'npc_archetype' },
        { id: 'archetype.nanman.res_145', title: '夏鸣蝉', kind: 'npc_archetype' },
      ],
    },
    {
      id: 'loc.nanman.jiuge_song_city',
      title: '九歌歌城',
      region: 'nanman',
      summary: '九歌灵渊碧潭畔依崖层叠的吊脚云城，彩云百族十部会盟首府，梯田音律水道自鸣五音，寨门入夜落锁设防。',
      atmosphere: '依崖架筑的吊脚木楼间悬着银铃与蜡染云锦，崖壁音律水道流泉叮咚成调，花街早摊飘着甜米酒与青香米饭热气。',
      recommendedFor: ['wandering_folk', 'custom', 'reincarnated'],
      fallbackNpcs: [
        { id: 'npc.nanman.yun_shuyao', title: '云书瑶', kind: 'npc_core' },
        { id: 'archetype.nanman.m3_b21_50_04', title: '卜晒云', kind: 'npc_archetype' },
      ],
    },
    {
      id: 'loc.nanman.zhixing_gu_village',
      title: '织星灵蛊寨星蝶织丝坊',
      region: 'nanman',
      summary: '句芒林北麓织星蛊寨核心吊脚木楼织坊，借星蝶微光慢织织梦灵丝，外客入寨须验毒符并守净手息声之规。',
      atmosphere: '巨榕翠竹掩映的吊脚长廊悬着温玉素灯，几点淡青星蝶绕着漂丝山泉轻旋，寨门外隐约可见警示毒瘴的红漆木牌。',
      recommendedFor: ['sect_disciple', 'legacy_heir'],
      fallbackNpcs: [
        { id: 'npc.nanman.miao_lingxi', title: '苗灵汐', kind: 'npc_core' },
        { id: 'archetype.nanman.res_121', title: '阮惊蛰', kind: 'npc_archetype' },
      ],
    },
    {
      id: 'loc.nanman.cuijiang_terraced_waterlanes',
      title: '灵渊翠江梯田水巷',
      region: 'nanman',
      summary: '灵渊翠江中游千层梯田水巷与干栏木楼聚落，竹桥悬铃通户，守采药留根之俗，也常备防瘴药烟抵御山林异动。',
      atmosphere: '千层水田映着晨云天光，平底竹筏穿过悬铃竹桥，古榕茶棚下摆着刚蒸熟的草木染饭与新焙露芽青茶。',
      recommendedFor: ['reincarnated', 'wandering_folk', 'custom'],
      fallbackNpcs: [
        { id: 'npc.nanman.lu_huohao', title: '卢火篙', kind: 'npc_core' },
        { id: 'archetype.nanman.m3_b21_46_03', title: '蓝水生', kind: 'npc_archetype' },
      ],
    },
  ],
  beihai: [
    {
      id: 'loc.beihai.shuanghua_hotspring_street',
      title: '霜华不夜城地热温泉长廊',
      region: 'beihai',
      summary: '霜华不夜城中轴地热温泉主街，蓝冰拱廊嵌暖玉灯抵御极寒，商旅与猎户在此购炭备药、打探雪原险情。',
      atmosphere: '百丈蓝冰拱廊内暖玉灯柔光融融，暗渠地热温泉漫起白雾，裘市暖棚与梅崖茶寮飘着热汤香气，门外便是刮骨寒风。',
      recommendedFor: ['wandering_folk', 'custom', 'sect_disciple'],
      fallbackNpcs: [
        { id: 'npc.beihai.qi_nuanlu', title: '齐暖炉', kind: 'npc_core' },
        { id: 'archetype.beihai.res_167', title: '丁乐善', kind: 'npc_archetype' },
      ],
    },
    {
      id: 'loc.beihai.hanmei_ancient_plum_grove',
      title: '寒梅渡古梅林与剑诗渡津',
      region: 'beihai',
      summary: '玄冰裂谷口三百株傲雪古梅林与石阶渡津，渡口热雪茶棚是入裂谷前最后一处落脚点，往来皆须结伴防风。',
      atmosphere: '蓝冰峡水畔三百株老梅映雪盛放，渡口热雪茶棚炉汤微沸，青石渡阶旁停着刚刷好防冻桐油的小渡船。',
      recommendedFor: ['sect_disciple', 'reincarnated'],
      fallbackNpcs: [
        { id: 'npc.beihai.ye_xueyin', title: '叶雪吟', kind: 'npc_core' },
        { id: 'archetype.beihai.m3_b21_56_09', title: '顾长楫', kind: 'npc_archetype' },
      ],
    },
    {
      id: 'loc.beihai.guxing_cliff_warm_inn',
      title: '孤星崖壁暖火避风客栈',
      region: 'beihai',
      summary: '幽烛断崖星石阶旁依崖凿出的三间玄武岩收费客栈，向孤星魔宗缴炭税苟存，避雪须付重价灵石，多嘴打探者难见明晨。',
      atmosphere: '黑玄武岩厚石屋外风雪呼啸，铁铃冷响，屋内松炭盆只供买过炭筹的客商，柜台后挂着孤星魔宗的寒铁缴税牌。',
      recommendedFor: ['wandering_folk', 'legacy_heir', 'sect_disciple'],
      fallbackNpcs: [
        { id: 'npc.beihai.xiao_mingzhu', title: '萧明烛', kind: 'npc_core' },
        { id: 'archetype.beihai.m3_b21_57_09', title: '何清霜', kind: 'npc_archetype' },
      ],
    },
    {
      id: 'loc.beihai.zhaoxin_everwarm_pavilion',
      title: '照心冰窟外不熄暖亭',
      region: 'beihai',
      summary: '玄冰裂谷深处风口外的石砌暖亭，由过往探险修士自费添炭维持，入窟夺宝与寻仇者在此短暂避风，各自按剑戒备。',
      atmosphere: '三面青灰石弧墙勉强挡住裂谷朔风，亭心泥炉火光摇曳，石壁刻着前人留下的冰裂警语与失踪者姓名。',
      recommendedFor: ['legacy_heir', 'reincarnated'],
      fallbackNpcs: [
        { id: 'npc.beihai.gu_hanyi', title: '顾寒衣', kind: 'npc_core' },
        { id: 'archetype.beihai.res_174', title: '包伙计', kind: 'npc_archetype' },
      ],
    },
  ],
};

export const SAMPLE_OBSESSIONS: readonly SampleObsession[] = [
  { text: '把欠师门的一封平安信亲手写完寄出', region: 'dongcang', rolePosition: 'sect_disciple', pathTendency: 'zheng' },
  { text: '在千镜水国寻回旧年散落的那半册山水剑谱', region: 'dongcang', rolePosition: 'legacy_heir', pathTendency: 'zhongli' },
  { text: '亲手查清灭门旧案，让当年抽脉分赃的元凶血债血偿', region: 'dongcang', rolePosition: 'wandering_folk', pathTendency: 'mo' },
  { text: '替大漠断水古渠重引一脉活泉，护住下游三镇性命', region: 'xihuang', rolePosition: 'sect_disciple', pathTendency: 'zheng' },
  { text: '夺回被大宗吞并的祖传矿脉，把拦路者尽数踩在脚下', region: 'xihuang', rolePosition: 'legacy_heir', pathTendency: 'mo' },
  { text: '在星漠琉璃灯下认出前尘曾共饮三碗酒的故人', region: 'xihuang', rolePosition: 'reincarnated', pathTendency: 'zhongli' },
  { text: '补全师父未写完的百草留根图谱，守住这门救人手艺', region: 'nanman', rolePosition: 'sect_disciple', pathTendency: 'zheng' },
  { text: '走遍南蛮毒瘴与秘境，亲眼验证上古奇蛊究竟能练到何等境地', region: 'nanman', rolePosition: 'wandering_folk', pathTendency: 'zhongli' },
  { text: '不惜以毒蛊与血祭开路，也要在弱肉强食的五域抢下长生席位', region: 'nanman', rolePosition: 'legacy_heir', pathTendency: 'mo' },
  { text: '在北海风雪里守好这条商道，至少让同行的人平安回城', region: 'beihai', rolePosition: 'wandering_folk', pathTendency: 'zheng' },
  { text: '登上五域绝巅，让从前居高临下定我生死的人跪在阶下听命', region: 'beihai', rolePosition: 'sect_disciple', pathTendency: 'mo' },
  { text: '循着寒梅雪酿的旧香，把隔世未赴的春分之约走完', region: 'beihai', rolePosition: 'reincarnated', pathTendency: 'zhongli' },
  { text: '靠自己的一双手艺攒够船资，走到五域尽头看看外海那边有什么', rolePosition: 'custom', pathTendency: 'zhongli' },
  { text: '为了破境与长生，哪怕夺人根基、借旁人寿数来换也在所不惜', pathTendency: 'mo' },
] as const;

export const OPENING_RANDOM_POOL: RandomRollPool = {
  surnames: ['沈', '顾', '林', '裴', '苏', '陆', '宋', '温', '许', '谢', '陈', '江', '宁', '叶', '白', '楚'],
  givenNames: [
    '归舟', '知微', '听澜', '怀瑾', '清禾', '见山', '枕雪', '栖云',
    '明烛', '远帆', '寻梅', '问渠', '长庚', '昭野', '拾秋', '观潮',
  ],
  customRoleLabels: [
    '青溪抄书寒士', '游方绘卷画客', '云驿护信行者', '采风修琴学徒',
    '星漠辨砂匠人', '翠江摆渡茶客', '寒海拓碑书生', '草堂焙药少年',
  ],
  obsessions: [...SAMPLE_OBSESSIONS],
};

const ROLE_NAME_MAP: Readonly<Record<RolePosition, string>> = {
  sect_disciple: '宗门初入弟子',
  wandering_folk: '坊市江湖散修',
  legacy_heir: '残脉守器传人',
  reincarnated: '轮回转世客',
  custom: '自在行客',
};

const PATH_NAME_MAP: Readonly<Record<PathTendency, string>> = {
  zheng: '正道·守戒明心',
  zhongli: '中立·随心逐道',
  mo: '魔道·纵执掠道',
};

export function resolveRoleLabel(rolePosition?: RolePosition, customRoleLabel?: string): string {
  const role = rolePosition ?? 'wandering_folk';
  if (role === 'custom') {
    const trimmed = customRoleLabel?.trim();
    return trimmed ? trimmed : ROLE_NAME_MAP.custom;
  }
  return ROLE_NAME_MAP[role];
}

export function resolvePathLabel(pathTendency?: PathTendency): string {
  return PATH_NAME_MAP[pathTendency ?? 'zhongli'];
}

export function formatPlayerPositioning(player: {
  readonly rolePosition?: RolePosition | undefined;
  readonly customRoleLabel?: string | undefined;
  readonly pathTendency?: PathTendency | undefined;
}): string {
  if (!player.rolePosition && !player.pathTendency) return '';
  const roleText = resolveRoleLabel(player.rolePosition, player.customRoleLabel);
  const pathText = player.pathTendency ? '（' + resolvePathLabel(player.pathTendency) + '）' : '';
  return '／入世定位「' + roleText + pathText + '」';
}
