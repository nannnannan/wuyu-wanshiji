import {
  CURATED_STARTER_LOCATIONS, MORTAL_REGIONS, OPENING_RANDOM_POOL, OPENING_REGIONS_META, OpeningHeroineOptionSchema,
  OpeningOptionsResponseSchema, PATH_TENDENCY_OPTIONS, ROLE_POSITION_PRESETS, SAMPLE_OBSESSIONS,
  publicPlayerDetail, resolvePathLabel, resolveRoleLabel,
} from '@wuyu/shared';
import type {
  CharacterDraft, CuratedStarterLocationSeed, FeaturedOpeningNpc, MortalRegion, OpeningHeroineOption,
  OpeningOptionsResponse, PathTendency, PlayerBackground, PublicLoreEntry, RolePosition, StarterLocationOption,
  StoryArcCatalog,
} from '@wuyu/shared';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import { getPublicLore, parsePersona, slicePersonaDynamic, slicePersonaStatic } from '../lore/read/index.ts';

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

const FALLBACK_INLINE = '求得自己的道果';

export function sanitizeInlineField(raw: string): string {
  let out = raw.replace(/——|--|—/gu, '，').replace(/\s+/gu, ' ').trim();
  for (const phrase of OPENING_BANNED_PHRASES) {
    if (phrase === '——' || phrase === '--') continue;
    if (out.includes(phrase)) out = out.replaceAll(phrase, '');
  }
  return out.replace(/^[，、；：]+|[，、；：]+$/gu, '').trim() || FALLBACK_INLINE;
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
  dongcang: '清溪水雾漫过青石街阶，茶寮新焙灵茶与松墨清气顺风散开，坊市巡卫往来如常。',
  xihuang: '红石街巷洒满清朗晨晖，胡杨炭火盆旁飘着热咸奶茶与烘麦饼的香气，驼铃声由远及近。',
  nanman: '山岚翠气绕着竹桥与干栏木檐，百草晒匾与山泉清渠相映，早市人声渐起。',
  beihai: '暖玉灯映着蓝冰街廊，地热白雾与松炭铁壶的热气挡住门外严寒，过客各自整顿行装。',
};

interface CuratedFeaturedHeroineMeta {
  readonly id: string;
  readonly title: string;
  readonly region: MortalRegion;
  readonly alignment: PathTendency;
  readonly fallbackLocationId: string;
  readonly fallbackLocationTitle: string;
  readonly epithet: string;
  readonly publicHook: string;
  readonly firstLine: string;
}

/**
 * 20 iconic mortal-region heroines (5 per mortal region, interleaved across all 4 regions so
 * the default "精选推荐" grid immediately showcases all 4 regions and all 3 alignments).
 * Strictly Stage-1 public surface only: 0 secrets, 0 Stage-2/3 intimacy, 0 hidden-identity spoilers.
 */
export const FEATURED_HEROINE_CATALOG: readonly CuratedFeaturedHeroineMeta[] = [
  // Round 1: 4 flagship starters across 4 regions
  {
    id: 'npc.dongcang.gu_yanran',
    title: '顾烟岚',
    region: 'dongcang',
    alignment: 'zheng',
    fallbackLocationId: 'loc.dongcang.baihong_city',
    fallbackLocationTitle: '白虹城',
    epithet: '南楼烹茶 · 慢剑庐主',
    publicHook: '观云剑庐女剑师，常穿青灰粗葛宽袖剑衫，腰悬翠微清鸣剑与白瓷闻香小杯，最爱在白虹城南楼临窗支炉烹雨前镜水茶。',
    firstLine: '莫急，水还没滚第二沸，急着落杯反而泡苦了雨前嫩芽。',
  },
  {
    id: 'npc.xihuang.song_zhaoyue',
    title: '宋昭月',
    region: 'xihuang',
    alignment: 'zheng',
    fallbackLocationId: 'loc.xihuang.yaoguang_tianchi_cheng',
    fallbackLocationTitle: '瑶光天池城',
    epithet: '天池明月 · 护水剑首',
    publicHook: '瑶光天池城昭阳剑阁年轻女剑首，胡杨木簪半扎长发，腰佩素鞘长剑与星铁罗盘，常年护持天池水脉与过往商队安稳。',
    firstLine: '剑影照进天池若有半缕躁气，便先去扫完三百阶浮沙再拔剑。',
  },
  {
    id: 'npc.nanman.yun_shuyao',
    title: '云书瑶',
    region: 'nanman',
    alignment: 'zheng',
    fallbackLocationId: 'loc.nanman.jiuge_song_city',
    fallbackLocationTitle: '九歌歌城',
    epithet: '焦尾采风 · 九歌琴传',
    publicHook: '九歌琴阁年轻采风传人，靛蓝蜡染短襦配水绿褶裙，背负焦尾青桐古琴行遍彩云花街，专注记下百族山歌与水巷清音。',
    firstLine: '你这句夸人的气口飘了半拍，走音了，换句实在的听听。',
  },
  {
    id: 'npc.beihai.ye_xueyin',
    title: '叶雪吟',
    region: 'beihai',
    alignment: 'zheng',
    fallbackLocationId: 'loc.beihai.hanmei_ancient_plum_grove',
    fallbackLocationTitle: '寒梅渡古梅林与剑诗渡津',
    epithet: '落梅刻诗 · 巡雪剑修',
    publicHook: '太微玄冰宫巡雪营剑修，披月白狐毛边高领雪裘，挎黄铜碎锋勘测匣常驻寒梅古渡，平日替过路行客核验暖玉路牌。',
    firstLine: '热雪茶在炉上，自己倒，喝完把碗扣回木架便是。',
  },
  // Round 2
  {
    id: 'npc.dongcang.shen_qingzhu',
    title: '沈青竹',
    region: 'dongcang',
    alignment: 'zheng',
    fallbackLocationId: 'loc.dongcang.qingxiao_cloud_cliff_foot',
    fallbackLocationTitle: '青霄云崖山麓阶',
    epithet: '试锋执事 · 修鞘师姐',
    publicHook: '青霄剑宗外峰执事大师姐，墨绿老竹簪束发，腰佩油柏木修鞘工具囊，常守山麓石阶替初来客校直剑鞘、备好山泉温茶。',
    firstLine: '来者是客，先喝碗台边山泉茶喘口气，观云台以下任由赏云，不必拘礼。',
  },
  {
    id: 'npc.xihuang.tang_xinyue',
    title: '唐新月',
    region: 'xihuang',
    alignment: 'mo',
    fallbackLocationId: 'loc.xihuang.wangxing_zhen_yeshi',
    fallbackLocationTitle: '望星镇与星漠夜市',
    epithet: '星漠算珠 · 孤灯少主',
    publicHook: '胡杨孤灯堡少堡主，发间斜插青铜星磁小钗，右腕缠九粒胡杨木算珠，在望星镇夜市盯紧每笔黑市陨铁与过客底细，算账极狠。',
    firstLine: '敲音听真，落秤不悔。这块陨铁星纹断了半寸，敢拿来糊弄我，连秤砣带手一起留下。',
  },
  {
    id: 'npc.nanman.miao_lingxi',
    title: '苗灵汐',
    region: 'nanman',
    alignment: 'zhongli',
    fallbackLocationId: 'loc.nanman.zhixing_gu_village',
    fallbackLocationTitle: '织星灵蛊寨星蝶织丝坊',
    epithet: '星蝶栖辫 · 织丝灵女',
    publicHook: '南蛮织星灵蛊宗年轻传人，乌黑麻花辫梢栖着泛淡青微光的星蝶，常驻星蝶织丝坊慢纺灵丝，外客须守寨规验符方能入内。',
    firstLine: '来来来，喝了这碗花露茶，算你过了寨口第一道规矩，山里的路我替你指。',
  },
  {
    id: 'npc.beihai.gu_hanyi',
    title: '顾寒衣',
    region: 'beihai',
    alignment: 'zheng',
    fallbackLocationId: 'loc.beihai.zhaoxin_everwarm_pavilion',
    fallbackLocationTitle: '照心冰窟外不熄暖亭',
    epithet: '白发守炉 · 玄冰宫主',
    publicHook: '太微玄冰宫当代宫主，润青玉冰簪挽满头霜白长发，常独坐裂谷风口的不熄暖亭巡护雪线，泥炉上总煨着一壶热梅茶。',
    firstLine: '玄冰剑道戒的是躁妄心魔，不是叫你们修成六亲不认的冷石头。',
  },
  // Round 3
  {
    id: 'npc.dongcang.jiang_yingxue',
    title: '江映雪',
    region: 'dongcang',
    alignment: 'zheng',
    fallbackLocationId: 'loc.dongcang.qingxi_book_city',
    fallbackLocationTitle: '青溪书城',
    epithet: '松墨校碑 · 修史学士',
    publicHook: '太虚书院山海修史局年轻女学士，乌木界尺钗斜绾长发，指尖常沾松烟墨渍，提六角船灯穿行青溪书城茶肆校勘残碑。',
    firstLine: '茶钱我已放掌柜柜台上了，这壶雨前茶算你借我坐这半张桌的谢礼。',
  },
  {
    id: 'npc.xihuang.m0_p2_44',
    title: '焦断香',
    region: 'xihuang',
    alignment: 'zheng',
    fallbackLocationId: 'loc.xihuang.m0_p2_44_site',
    fallbackLocationTitle: '漏雨土祠篝火坡',
    epithet: '荒祠篝火 · 守匣野神',
    publicHook: '驻留荒野漏雨土祠的无名清修阴神，穿洗净打补丁的旧神袍，肩背沉重青石镇碑匣，祠前常燃着一堆供过客避风的松木火。',
    firstLine: '荒道破祠连遮雨的瓦都不全，过客避完风雪便请自便，不必浪费香烛。',
  },
  {
    id: 'npc.nanman.m0_p3_18',
    title: '廖惊杵',
    region: 'nanman',
    alignment: 'zheng',
    fallbackLocationId: 'loc.nanman.m0_p3_18_site',
    fallbackLocationTitle: '杏林坳白药听泉幽谷',
    epithet: '玄铜药杵 · 杏林医尊',
    publicHook: '坐镇杏林坳白药幽谷的高挑女医修，一袭纯白银边杏林医袍纤尘不染，肩头却云淡风轻扛着三百斤玄铜大药杵护持药庐。',
    firstLine: '谁告诉你们医修就该任人宰割？三百斤玄铜砸下来，元婴以下概不负责。',
  },
  {
    id: 'npc.beihai.m0_p4_09',
    title: '完颜雪霁',
    region: 'beihai',
    alignment: 'zheng',
    fallbackLocationId: 'loc.beihai.m0_p4_09_site',
    fallbackLocationTitle: '玄冥冰城极光观晷台',
    epithet: '冰雕星晷 · 苍雪王女',
    publicHook: '苍雪王庭执掌金狼兵符的修长嫡女，着红狐滚边素白皮裘配银纹骑装，斜背七色极光冰雕星晷驻守观晷高台。',
    firstLine: '外域的虚礼收起来，苍雪古部只认战功、契约与能扛风雪的脊梁。',
  },
  // Round 4
  {
    id: 'npc.dongcang.wen_feiyan',
    title: '温绯烟',
    region: 'dongcang',
    alignment: 'zhongli',
    fallbackLocationId: 'loc.dongcang.canglan_immortal_city',
    fallbackLocationTitle: '沧澜仙城',
    epithet: '水榭抚琴 · 听茶阙主',
    publicHook: '云裳倾心阙当代阙主，穿暗绛云纱宽袖衫，乌发低挽旧乌木挑香匙，常驻沧澜仙城临湖水榭烹茶听风，深谙各派人情债与分寸。',
    firstLine: '千金灵玉放回袖中吧，我这炉炭火只换诚心话与真筹码，不标市价。',
  },
  {
    id: 'npc.xihuang.luo_ningxue',
    title: '罗凝雪',
    region: 'xihuang',
    alignment: 'zheng',
    fallbackLocationId: 'loc.xihuang.qiandeng_shiku_shoudengxiang',
    fallbackLocationTitle: '千灯石窟守灯旧巷',
    epithet: '古窟添油 · 千灯掌灯',
    publicHook: '千灯守崖清修院掌灯人，着赭红拼月白棉麻袍，腰悬黄铜双头沙漏与小嘴铜油壶，长年在丹霞古窟临摹壁画、看护风灯。',
    firstLine: '石窟内忌明火比斗，道友若要较艺，请下巷去南坡沙坪。',
  },
  {
    id: 'npc.nanman.bai_zhixian',
    title: '白芷仙',
    region: 'nanman',
    alignment: 'zhongli',
    fallbackLocationId: 'loc.nanman.baicao_free_clinic_square',
    fallbackLocationTitle: '免诊碑煎药坪',
    epithet: '青梅佐药 · 义诊医官',
    publicHook: '药王义诊堂主治女医官，穿束袖月白麻袍系多袋棉围裙，腰挂青釉小梅罐，自贴药资在义诊坪煎苦药，守规严厉而手脚利落。',
    firstLine: '兵刃先寄存门外木架上，敢在药棚里拔刀搅翻药罐，今儿这伤你就自己扛回去。',
  },
  // Round 4 cont.
  {
    id: 'npc.beihai.m0_p4_10',
    title: '慕容镇关',
    region: 'beihai',
    alignment: 'zheng',
    fallbackLocationId: 'loc.beihai.m0_p4_10_site',
    fallbackLocationTitle: '断归荒城茉莉暖亭',
    epithet: '玄甲镇北 · 断归藩王',
    publicHook: '镇守北境苦寒荒城的世袭女藩王，身披玄铁轻甲与墨蓝毛领披风，眉峰英挺，虎口生满厚枪茧，治军严谨而极护城中军民。',
    firstLine: '所有骂名、弹劾与血债，记在我慕容镇关一人名下便是，少拿城中军民与无干外客做文章。',
  },
  // Round 5
  {
    id: 'npc.dongcang.su_ciyue',
    title: '苏辞月',
    region: 'dongcang',
    alignment: 'mo',
    fallbackLocationId: 'loc.dongcang.jingshui_tea_roastery',
    fallbackLocationTitle: '镜水茶焙坊',
    epithet: '墨扇寒刃 · 幽月剑女',
    publicHook: '东苍幽月魔阁新锐剑女，半支断尾素银簪松挽乌发，穿鸦青窄袖长衫执墨竹折扇，倚在镜水茶焙坊外廊冷眼观人，周身寒意逼人。',
    firstLine: '扇风吹散了，方才那句没听真切。阁下若没真本事或好价码，就别挡着廊口的风。',
  },
  {
    id: 'npc.xihuang.lu_danxia',
    title: '鲁丹霞',
    region: 'xihuang',
    alignment: 'zhongli',
    fallbackLocationId: 'loc.xihuang.shenhuo_cheng_bailianfang',
    fallbackLocationTitle: '神火城百炼大炉坊',
    epithet: '百炼重锤 · 首席铸师',
    publicHook: '神火城百炼大炉坊首席女铸师，精铁细錾挽高髻，穿赤褐防火麻褂立于地火大炉前听锤辨器，坊内凭炉筹排期，违规动武者当场扣器逐出。',
    firstLine: '进门领铜筹、收好你的剑，谁敢在老娘炉子前动武惊火，我拿火钳连人带剑一起扔出去！',
  },
  {
    id: 'npc.nanman.yan_honglian',
    title: '颜红莲',
    region: 'nanman',
    alignment: 'mo',
    fallbackLocationId: 'loc.nanman.honglian_redcliff_tavern',
    fallbackLocationTitle: '红莲无羁谷赤崖酒肆',
    epithet: '黑帆船契 · 赤崖堂主',
    publicHook: '红莲无羁谷南港船契堂主，乌发斜编粗辫缠红麻绳，左踝扣赤铜薄铃、腰插九曲石韵笛，坐镇赤崖酒肆抽收海路买路钱，行事凶悍跋扈。',
    firstLine: '兵刃先挂门口鹿角架，进了赤崖酒肆先亮灵石再谈海路船契，没本事付账就别登我的船。',
  },
  {
    id: 'npc.beihai.xiao_mingzhu',
    title: '萧明烛',
    region: 'beihai',
    alignment: 'mo',
    fallbackLocationId: 'loc.beihai.guxing_cliff_warm_inn',
    fallbackLocationTitle: '孤星崖壁暖火避风客栈',
    epithet: '冷星铁令 · 孤星执事',
    publicHook: '孤星魔宗金丹女执事，暗红布带高扎马尾、别弯铁发簪，腰悬冷星铁令与记账寒铁牌，在幽烛断崖收费石屋清点炭税，对欠账外客毫不留情。',
    firstLine: '门楣规矩与炭税价目长眼就自己看清，付够灵石烤暖赶紧滚蛋，少在这儿多嘴打探。',
  },
] as const;

const FEATURED_BY_ID = new Map<string, { meta: CuratedFeaturedHeroineMeta; order: number }>(
  FEATURED_HEROINE_CATALOG.map((meta, order) => [meta.id, { meta, order }]),
);

const KNOWN_MALE_CORE_IDS = new Set([
  'npc.dongcang.hua_xichao',
  'npc.dongcang.lin_jichuan',
  'npc.dongcang.pei_jingxing',
  'npc.dongcang.mo_ziyuan',
  'npc.nanman.shen_baicao',
  'npc.nanman.lu_huohao',
  'npc.beihai.qi_nuanlu',
]);

/**
 * Pure-evil / predatory demonic killers must not enter the romantic "初见结缘女主" opening roster
 * with cozy hospitality framing; they belong in crises, encounters, and hostile faction play.
 */
const HOSTILE_VILLAIN_SUMMARY_RE = /伪造黑账|冤狱毁掉|逼迫.*互杀|嗜血|嗜杀|活祭|炼魂|抽魂|剥皮|血祭|灭口|屠[队舱城门村族]|割喉|抹喉|锁喉|绞杀|截杀|追杀|诱杀|伏杀|反杀|潜杀|坑杀|决杀|设杀|手刃|杀[戮人手客局账伐]|死士|死契|弑师|弑长|毒杀|试毒|试药|活口|断骨沉江|逼签|强征血税|血契|血税|血债|血局|勒索|敲诈|摸尸|踩尸|算计生杀|生杀|吞魂|噬灵|剁碎/u;
function isHostileOpeningVillain(id: string, alignment: PathTendency, summary: string): boolean {
  if (FEATURED_BY_ID.has(id)) return false;
  return alignment === 'mo' && (/\.v3_/u.test(id) || HOSTILE_VILLAIN_SUMMARY_RE.test(summary));
}

/**
 * Strict Stage-1 public anti-spoiler / anti-early-intimacy filter.
 * Rejects any clause referencing future romance stages, second-person intimacy, or hidden backface identities.
 */
export const STAGE_SPOILER_HOOK_RE = /你|彼此|心上人|意中人|情敌|吃醋|飞醋|醋意|合葬|新婚|求娶|求偶|道侣|定情|倾心(?![阙阁])|心悦|怀里|被角|内袖|枕边|同睡|双修|偷亲|夫君|娘子|贤婿|护夫|假道侣|共乘|十指相扣|动情|动心|爱上|暗恋|偏宠|春宵|圆房|实为|实则|实乃|殊不知|无人知晓|全然不知|背地|私下|暗中|掉马|伪装|假装|背着|入夜|更深夜|三更换|蒙面|地下赌坊|暗卫|细作|密探|杀手|刺杀|夺舍|反噬|秘案|秘密|秘图|第二阶段|第三阶段|唯独|唯有|只对|只肯|只将|独留|偷偷|偷记|偷描|偷写|偷穿|偷塞|偷留|偷喝|颈窝|耳尖后颈|锁骨|蹭饭|蹭你|死敌|前世|上世|失忆/u;

const STAGE_SPOILER_DIALOGUE_RE = /心上人|意中人|情敌|吃醋|飞醋|合葬|新婚|求娶|求偶|道侣|定情|怀里|被角|同睡|双修|偷亲|夫君|娘子|贤婿|假道侣|春宵|圆房|第二阶段|第三阶段/u;

function normalizeAlignment(raw: unknown): PathTendency {
  if (raw === 'zheng' || raw === 'mo' || raw === 'zhongli') return raw;
  return 'zhongli';
}

function cleanPublicClauses(raw: unknown, firstSegmentOnly = false): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const base = raw.replace(/（[^）]*）|\([^)]*\)|【[^】]*】/gu, '');
  const segments = base.split(/[；;\n]+/u).filter(Boolean);
  const chosen = firstSegmentOnly ? segments.slice(0, 1) : segments;
  return chosen
    .flatMap((seg) => seg.split(/[。！？]+/u))
    .flatMap((sent) => sent.split(/[，]+/u))
    .map((part) => sanitizeInlineField(part))
    .filter((part) => [...part].length >= 5 && part !== FALLBACK_INLINE && !STAGE_SPOILER_HOOK_RE.test(part));
}

function deriveStageOneEpithet(summary: string, alignment: PathTendency, locationTitle: string): string {
  const clauses = cleanPublicClauses(summary, true);
  const roleSuffix = '(?:剑师|剑首|师姐|学士|阙主|剑女|掌灯人|女铸师|传人|医官|医尊|堂主|宫主|执事|掌柜|讼师|状师|司星|女匠|巧匠|镖头|镖师|校尉|战帅|圣女|舵手|琴师|乐师|画师|农官|农师|测师|水工|堰师|阵师|阵工|丹师|库官|女史|女官|渔姑|渔政|灯女|裁缝|皮匠|木师|木匠|大夫|兽医|驯师|牙人|东家|当家|掌勺|女厨|主事|少堡主|少门主|少庄主|少寨主|少堂主|副统领|女修|散修|剑客|刀客|游侠)';
  const afterDeRe = new RegExp('的([\\u4e00-\\u9fa5]{2,10}' + roleSuffix + ')', 'u');
  const directRe = new RegExp('([\\u4e00-\\u9fa5]{2,10}' + roleSuffix + ')', 'u');
  for (const clause of clauses) {
    const match = afterDeRe.exec(clause) ?? directRe.exec(clause);
    if (!match?.[1]) continue;
    const tag = sanitizeInlineField(match[1].replace(/^(?:常驻|坐镇|年轻|当代|出身|兼司|兼任|外派|特聘)/u, ''));
    const len = [...tag].length;
    if (len >= 4 && len <= 14 && !STAGE_SPOILER_HOOK_RE.test(tag)) return tag;
  }
  const cleanLoc = [...locationTitle.replace(/(?:与|及).*$/u, '')].slice(0, 6).join('');
  const alignWord = alignment === 'mo' ? '魔道驻客' : alignment === 'zheng' ? '正道驻客' : '自在驻客';
  const fallback = `${cleanLoc || '五域'} · ${alignWord}`;
  return [...fallback].length <= 14 ? fallback : [...fallback].slice(0, 14).join('');
}

function deriveStageOnePublicHook(summary: string, appearance: unknown, locationTitle: string): string {
  const sumClauses = cleanPublicClauses(summary, true);
  const appClauses = cleanPublicClauses(appearance, true);
  const picked: string[] = [];
  for (const clause of [...sumClauses.slice(0, 2), ...appClauses.slice(0, 2)]) {
    if (picked.length >= 3) break;
    if (picked.some((existing) => existing.includes(clause) || clause.includes(existing))) continue;
    picked.push(clause);
  }
  let combined = picked.join('，');
  if ([...combined].length > 92 && picked.length > 2) {
    combined = picked.slice(0, 2).join('，');
  }
  if ([...combined].length < 16) {
    combined = `${locationTitle}常驻修士` + (combined ? `，${combined}` : '，平日在此安顿日常庶务，待初见行客守礼有度');
  }
  const clean = sanitizeInlineField(combined).replace(/[，、；：。！？]+$/u, '');
  return clean + '。';
}

function stripDialogueBrackets(raw: string): string {
  return raw
    .trim()
    .replace(/^[-*]\s*/u, '')
    .replace(/^[「『“"']+|[」』”"']+$/gu, '')
    .replace(/（[^）]*）|\([^)]*\)|\[[^\]]*\]|【[^】]*】/gu, '')
    .replace(/[()（）\[\]【】「」『』“”]/gu, '')
    .trim();
}

function deriveStageOneFirstLine(contentCore: string, alignment: PathTendency, voiceFallback?: unknown): string {
  const persona = parsePersona('npc_core', contentCore);
  const cueRe = alignment === 'mo'
    ? /规矩|价|灵石|少废话|滚|让开|拿|算|秤|账|令|船|税|冷|剑|刀|莫挡|何事|来意/u
    : /茶|请|坐|客|道友|阁下|规矩|歇|慢|莫急|来|喝|火|暖|风|雪|路|渡|摊|坊|门/u;
  if (persona.kind === 'core') {
    const candidates = persona.facets[0]?.dialogue
      .map((span) => stripDialogueBrackets(contentCore.slice(span.start, span.end)))
      .map((line) => sanitizeInlineField(line))
      .filter((line) =>
        [...line].length >= 4
        && line !== FALLBACK_INLINE
        && !/^[….。，、？！嗯啊哦唔]+$/u.test(line)
        && !STAGE_SPOILER_DIALOGUE_RE.test(line)) ?? [];
    const scored = candidates
      .map((line, idx) => {
        let score = 0;
        if (cueRe.test(line)) score += 3;
        const len = [...line].length;
        if (len >= 10 && len <= 48) score += 2;
        return { line, score, idx };
      })
      .sort((a, b) => b.score - a.score || a.idx - b.idx);
    if (scored.length > 0) return scored[0]!.line;
  }
  if (Array.isArray(voiceFallback)) {
    for (const item of voiceFallback) {
      if (typeof item !== 'string') continue;
      const clean = sanitizeInlineField(stripDialogueBrackets(item));
      if ([...clean].length >= 3 && clean !== FALLBACK_INLINE && !STAGE_SPOILER_DIALOGUE_RE.test(clean)) {
        return clean;
      }
    }
  }
  return alignment === 'mo'
    ? '站住，来人先报来意与价码，没正事别挡路。'
    : '初来此地风尘未歇，不如先在檐下喝口热茶再走。';
}

function legacyDefaultLocation(world: ReadonlyDb, region: MortalRegion): string | null {
  const start = world.get(
    `SELECT id FROM lore_entries WHERE category = 'location_city' AND region = ? AND status = 'canon'
     ORDER BY CASE importance WHEN 'S' THEN 0 WHEN 'A' THEN 1 ELSE 2 END, id LIMIT 1`,
    region,
  )?.id;
  return typeof start === 'string' ? start : null;
}

export interface ResolvedHeroinePlacement {
  readonly heroine: OpeningHeroineOption;
  /** Resolved canon location_city ID in world_master.db (null only on empty-region minimal test DBs). */
  readonly worldLocationId: string | null;
}

function resolveHeroineHomeLocation(
  world: ReadonlyDb,
  heroineId: string,
  region: MortalRegion,
  rawLocationId: string | null,
): { locationId: string; locationTitle: string; worldLocationId: string | null } {
  if (rawLocationId) {
    const direct = world.get(
      `SELECT id, title FROM lore_entries
       WHERE id = ? AND category = 'location_city' AND region = ? AND status = 'canon' LIMIT 1`,
      rawLocationId, region,
    );
    if (direct && typeof direct.id === 'string') {
      return {
        locationId: direct.id,
        locationTitle: sanitizeInlineField(String(direct.title ?? direct.id)),
        worldLocationId: direct.id,
      };
    }
  }

  const viaRelation = world.get(
    `SELECT e.id, e.title
     FROM lore_relations lr
     JOIN lore_entries e ON e.id = lr.dst
     WHERE lr.src = ? AND lr.rel = 'located_in'
       AND e.category = 'location_city' AND e.region = ? AND e.status = 'canon'
     ORDER BY lr.weight DESC, e.id LIMIT 1`,
    heroineId, region,
  );
  if (viaRelation && typeof viaRelation.id === 'string') {
    return {
      locationId: viaRelation.id,
      locationTitle: sanitizeInlineField(String(viaRelation.title ?? viaRelation.id)),
      worldLocationId: viaRelation.id,
    };
  }

  const regionDefaultId = legacyDefaultLocation(world, region);
  if (regionDefaultId) {
    const row = world.get('SELECT id, title FROM lore_entries WHERE id = ? LIMIT 1', regionDefaultId);
    return {
      locationId: regionDefaultId,
      locationTitle: sanitizeInlineField(String(row?.title ?? CURATED_STARTER_LOCATIONS[region][0]!.title)),
      worldLocationId: regionDefaultId,
    };
  }

  const seed = CURATED_STARTER_LOCATIONS[region][0]!;
  return {
    locationId: seed.id,
    locationTitle: seed.title,
    worldLocationId: null,
  };
}

function projectDbHeroineRow(
  world: ReadonlyDb,
  row: {
    id: string;
    title: string;
    region: MortalRegion;
    alignment: unknown;
    location_id: string | null;
    summary_compact: string;
    content_core: string;
    appearance: unknown;
    voice?: unknown;
  },
): ResolvedHeroinePlacement {
  const featuredEntry = FEATURED_BY_ID.get(row.id);
  const resolvedLoc = resolveHeroineHomeLocation(world, row.id, row.region, row.location_id);
  const alignment = normalizeAlignment(row.alignment);
  const title = sanitizeInlineField(row.title);
  const epithet = featuredEntry
    ? sanitizeInlineField(featuredEntry.meta.epithet)
    : deriveStageOneEpithet(row.summary_compact, alignment, resolvedLoc.locationTitle);
  const publicHook = featuredEntry
    ? sanitizeInlineField(featuredEntry.meta.publicHook)
    : deriveStageOnePublicHook(row.summary_compact, row.appearance, resolvedLoc.locationTitle);
  const firstLine = featuredEntry
    ? sanitizeInlineField(stripDialogueBrackets(featuredEntry.meta.firstLine))
    : deriveStageOneFirstLine(row.content_core, alignment, row.voice);

  const heroine = OpeningHeroineOptionSchema.parse({
    id: row.id,
    title,
    region: row.region,
    alignment,
    locationId: resolvedLoc.locationId,
    locationTitle: resolvedLoc.locationTitle,
    epithet,
    publicHook: publicHook.endsWith('。') ? publicHook : publicHook + '。',
    firstLine,
    featured: Boolean(featuredEntry),
  });
  return { heroine, worldLocationId: resolvedLoc.worldLocationId };
}

/**
 * Resolves and validates a chosen openingHeroineId against world_master.db.
 * Strictly reads public columns only; returns undefined if nonexistent, non-canon, non-mortal, realm-gated, pure-evil villain, or male/spirit.
 */
export function resolveOpeningHeroine(world: ReadonlyDb, heroineId: string): ResolvedHeroinePlacement | undefined {
  const entry = getPublicLore(world, heroineId);
  if (!entry || entry.status !== 'canon' || entry.category !== 'npc_core') return undefined;
  if (!(MORTAL_REGIONS as readonly string[]).includes(entry.region)) return undefined;
  if (entry.realm_visibility !== 0) return undefined;
  const gender = entry.body_json.gender;
  if (gender === 'male' || gender === 'spirit' || (gender === undefined && KNOWN_MALE_CORE_IDS.has(entry.id))) {
    return undefined;
  }
  const alignment = normalizeAlignment(entry.alignment);
  if (isHostileOpeningVillain(entry.id, alignment, entry.summary_compact)) return undefined;
  return projectDbHeroineRow(world, {
    id: entry.id,
    title: entry.title,
    region: entry.region as MortalRegion,
    alignment: entry.alignment,
    location_id: entry.location_id,
    summary_compact: entry.summary_compact,
    content_core: entry.content_core,
    appearance: entry.body_json.appearance,
    voice: entry.body_json.voice,
  });
}

/**
 * Builds a Stage-1-only public prompt briefing for the LLM narrator when openingMode === 'llm'.
 * Never reads lore_secrets, Stage 2/3, Facet 2/3, tenderness, arc, or uniquenessTag.
 */
export function buildHeroineStageOnePromptSlice(world: ReadonlyDb, heroine: OpeningHeroineOption): string {
  const demonicTone = heroine.alignment === 'mo'
    ? '阵营分寸：此人为魔道人物，初见须保持冷硬、审视、重利害或威压感，严禁写成温顺客套的茶馆老板娘，也绝不编造苦衷。'
    : '';
  const entry = getPublicLore(world, heroine.id);
  if (!entry || entry.category !== 'npc_core') {
    return [
      `【初见结缘女主（严格限制在第一阶段·初识陌生分寸）】${heroine.title}（${heroine.epithet}）：${heroine.publicHook}`,
      demonicTone,
      `初见口风参考：「${heroine.firstLine}」`,
    ].filter(Boolean).join('\n');
  }
  const persona = parsePersona('npc_core', entry.content_core);
  const staticSlice = slicePersonaStatic(persona, 2, 'stranger', {
    appearance: entry.body_json.appearance,
    obsession: entry.body_json.obsession,
    habit: entry.body_json.habit,
    boundary: entry.body_json.boundary,
  });
  const dynamicSlice = slicePersonaDynamic(persona, 1, 'stranger', {});
  return [
    `【初见结缘女主（必须在场并开口说第一句话，严格限制在第一阶段·初识陌生分寸，严禁提前亲昵或泄露隐秘）】`,
    `姓名：${heroine.title}（${heroine.epithet}）`,
    `常驻初见印象：${heroine.publicHook}`,
    demonicTone,
    sanitizeInlineField(staticSlice.text),
    dynamicSlice.text ? sanitizeInlineField(dynamicSlice.text) : `口风参考：「${heroine.firstLine}」`,
  ].filter(Boolean).join('\n');
}

function buildHeroineCatalog(world: ReadonlyDb): OpeningHeroineOption[] {
  const femaleRows = world.all(
    `SELECT id, title, region, alignment, location_id, summary_compact, content_core,
            json_extract(body_json, '$.appearance') AS appearance
     FROM lore_entries
     WHERE category = 'npc_core'
       AND status = 'canon'
       AND region IN ('dongcang', 'xihuang', 'nanman', 'beihai')
       AND realm_visibility = 0
       AND json_extract(body_json, '$.gender') = 'female'
     ORDER BY region, id`,
  );

  // On minimal test fixture DBs where V2.1 optional body_json.gender was omitted, include untagged non-male mortal npc_core rows.
  const rows = femaleRows.length > 0
    ? femaleRows
    : world.all(
        `SELECT id, title, region, alignment, location_id, summary_compact, content_core,
                json_extract(body_json, '$.appearance') AS appearance
         FROM lore_entries
         WHERE category = 'npc_core'
           AND status = 'canon'
           AND region IN ('dongcang', 'xihuang', 'nanman', 'beihai')
           AND realm_visibility = 0
           AND json_extract(body_json, '$.gender') IS NULL
         ORDER BY region, id`,
      ).filter((row) => typeof row.id === 'string' && !KNOWN_MALE_CORE_IDS.has(row.id));

  const projected: OpeningHeroineOption[] = [];
  const seenIds = new Set<string>();

  for (const row of rows) {
    if (typeof row.id !== 'string' || typeof row.title !== 'string' || typeof row.region !== 'string') continue;
    if (!(MORTAL_REGIONS as readonly string[]).includes(row.region)) continue;
    const summaryCompact = String(row.summary_compact ?? '');
    if (isHostileOpeningVillain(row.id, normalizeAlignment(row.alignment), summaryCompact)) continue;
    const entry = getPublicLore(world, row.id);
    const voice = entry && entry.category === 'npc_core' ? entry.body_json.voice : undefined;
    const { heroine } = projectDbHeroineRow(world, {
      id: row.id,
      title: row.title,
      region: row.region as MortalRegion,
      alignment: row.alignment,
      location_id: typeof row.location_id === 'string' ? row.location_id : null,
      summary_compact: summaryCompact,
      content_core: String(row.content_core ?? ''),
      appearance: row.appearance,
      voice,
    });
    seenIds.add(heroine.id);
    projected.push(heroine);
  }

  // Only when running against a minimal test DB with missing regional female npc_core coverage, fill clean curated fallbacks.
  if (femaleRows.length === 0) {
    for (const meta of FEATURED_HEROINE_CATALOG.slice(0, 4)) {
      if (seenIds.has(meta.id) || projected.some((item) => item.region === meta.region)) continue;
      const resolvedLoc = resolveHeroineHomeLocation(world, meta.id, meta.region, meta.fallbackLocationId);
      projected.push(OpeningHeroineOptionSchema.parse({
        id: meta.id,
        title: meta.title,
        region: meta.region,
        alignment: meta.alignment,
        locationId: resolvedLoc.worldLocationId ?? meta.fallbackLocationId,
        locationTitle: resolvedLoc.worldLocationId ? resolvedLoc.locationTitle : meta.fallbackLocationTitle,
        epithet: meta.epithet,
        publicHook: meta.publicHook,
        firstLine: meta.firstLine,
        featured: true,
      }));
    }
  }

  const regionOrder: Readonly<Record<MortalRegion, number>> = { dongcang: 0, xihuang: 1, nanman: 2, beihai: 3 };
  return projected.sort((a, b) => {
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    if (a.featured && b.featured) {
      const orderA = FEATURED_BY_ID.get(a.id)?.order ?? 999;
      const orderB = FEATURED_BY_ID.get(b.id)?.order ?? 999;
      if (orderA !== orderB) return orderA - orderB;
    }
    return regionOrder[a.region] - regionOrder[b.region] || a.id.localeCompare(b.id);
  });
}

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

  const heroines = buildHeroineCatalog(world);

  return OpeningOptionsResponseSchema.parse({
    rolePositions: [...ROLE_POSITION_PRESETS],
    regions,
    pathTendencies: [...PATH_TENDENCY_OPTIONS],
    sampleObsessions: [...SAMPLE_OBSESSIONS],
    randomPool: OPENING_RANDOM_POOL,
    heroines,
  });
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
  explicitLocationId: string | null,
): { title: string; paragraph: string } {
  const title = sanitizeInlineField(entry?.title ?? seed.title);
  const matchedCurated = entry
    ? CURATED_STARTER_LOCATIONS[region].find((item) => item.id === entry.id)
    : (explicitLocationId ? CURATED_STARTER_LOCATIONS[region].find((item) => item.id === explicitLocationId) : seed);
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

// Only use a short, self-contained detail in local prose. Never turn a free-form backstory
// or a quoted example of the player's voice into an action or a dialogue segment.
function openingDetail(raw?: string): string {
  const value = publicPlayerDetail(raw).split(/[。！？；]/u, 1)[0]?.trim();
  if (!value || value.length > 80 || [...value].length > 40 || /[「」“”]|^(?:我|你|玩家|主角)/u.test(value)
    || OPENING_BANNED_PHRASES.some(phrase => value.includes(phrase))) return '';
  return sanitizeInlineField(value);
}

function firstDetail(values?: readonly string[]): string {
  for (const value of values ?? []) {
    const detail = openingDetail(value);
    if (detail) return detail;
  }
  return '';
}

function roleAndPathParagraph(input: PlayerBackground & {
  name: string;
  region: MortalRegion;
  locationTitle: string;
  obsession: string;
  rolePosition: RolePosition;
  roleLabel: string;
  pathTendency: PathTendency;
}): string {
  const { name, region, locationTitle, obsession, persona, rolePosition, roleLabel, pathTendency } = input;
  const cleanName = sanitizeInlineField(publicPlayerDetail(name) || '旅人');
  const cleanObsession = sanitizeInlineField(publicPlayerDetail(obsession));
  const past = firstDetail(input.pastLifeRefs);
  const talent = firstDetail(input.talents);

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
      const echo = past ? `识海深处偶有「${past}」的一缕残响掠过` : '前尘往事多已随忘川雾散，唯在踏上石阶时生出一丝温热的熟稔感';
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
      pathBeat = `你心向正道，信守戒律与诺言，把「${cleanObsession}」端端正正记在心头，也明白规矩与情理相冲时总须亲手担下取舍。`;
      break;
    case 'zhongli':
      pathBeat = `你暂不附任何正魔门户，不迷信空洞名号，只将「${cleanObsession}」记在心间，顺着利害、手艺与眼力自行择路。`;
      break;
    case 'mo':
      pathBeat = `你踏入魔道，深信修仙本是争命夺机，为成「${cleanObsession}」敢向旁人索取代价，也时刻提防明枪暗箭与同道反噬。`;
      break;
  }

  const alias = openingDetail(persona?.alias);
  const appearance = openingDetail(persona?.appearance);
  const artifact = openingDetail(persona?.artifact);
  const aim = openingDetail(persona?.aim);
  const origin = openingDetail(persona?.origin);
  const root = openingDetail(persona?.spiritRoot);
  const detail = alias && alias !== cleanName ? `除了本名，你还惯用「${alias}」这个称呼。`
    : appearance ? `晨光里，${appearance}。`
    : artifact ? `一路随身带着的，还有${artifact}。`
    : aim ? `眼下最要紧的事，是${aim}。`
    : origin ? `说起你的来处，还得从「${origin}」说起。`
    : root ? `单看衣着，倒看不出你有「${root}」的资质。` : '';
  const gift = talent ? `你有「${talent}」的天分。` : '';
  const echo = past && rolePosition !== 'reincarnated' ? `前尘只余一线回声，依稀是「${past}」。` : '';
  const remaining = past && rolePosition === 'reincarnated' ? 1 : 2;
  return roleBeat + [detail, gift, echo].filter(Boolean).slice(0, remaining).join('') + pathBeat;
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
    : '不远处，早起的街坊与过路行客正各自打理晨间庶务，街巷人声渐次热闹起来。';
}

const REGION_INVITATION_CLOSING: Readonly<Record<MortalRegion, string>> = {
  dongcang: '檐下空着一方干净木案，新茶热气袅袅，你随时可以上前搭话问讯，或先在街巷间缓步看看。',
  xihuang: '炭盆与茶席旁尚留着空位，风铃轻响，你尽可先讨一碗热茶歇脚，再向身旁人开口打听。',
  nanman: '竹檐下清茶已备，水声与风铃清脆入耳，你想先向近处行客问路，或是独自走走都正相宜。',
  beihai: '炉畔热汤微沸，暖意挡住门外风雪，你大可先烘暖指尖，再决定要与谁搭第一句话。',
};

function heroinePresenceAndGreetingParagraphs(input: {
  heroine: OpeningHeroineOption;
  region: MortalRegion;
  rolePosition: RolePosition;
}): [string, string] {
  const { heroine, region, rolePosition } = input;
  const demonic = heroine.alignment === 'mo';
  const regionDetail: Readonly<Record<MortalRegion, string>> = {
    dongcang: '晨光落在青石檐角与案头器物间，周遭茶烟清缓，自有一番不染躁气的日常风度。',
    xihuang: '微暖晨晖映着檐下风物与炉畔烟火，行止干脆利落，透出边城特有的爽朗气度。',
    nanman: '山岚与清渠水声在廊外轻缓流转，草木清气萦绕周身，神色从容而自有章法。',
    beihai: '廊下暖意隔开了外头的峭冽寒风，炉火微光映在衣袂间，静定之中自见分寸。',
  };
  const presenceTail = demonic
    ? '周遭过客见她神色冷峻，皆自觉避开半步，无人敢随意凑近。'
    : regionDetail[region];
  const presenceParagraph = `循着近处的动静望去，${heroine.title}就在前方不远处。${heroine.publicHook}${presenceTail}`;

  let noticeBeat: string;
  switch (rolePosition) {
    case 'sect_disciple':
      noticeBeat = demonic
        ? `瞥见你袖口新浆的门人衣角，${heroine.title}停下手头动作，冷眼向你这边看来`
        : `许是留意到你袖口新浆的门人衣角与初来办差的生疏步履，${heroine.title}略一停手，抬眸向你这边看来`;
      break;
    case 'wandering_folk':
      noticeBeat = demonic
        ? `察觉到你在近处驻足打量，${heroine.title}抬眼扫过你的行囊与修为，开口道`
        : `察觉到你卸下行路风尘在廊边驻足打量，${heroine.title}停下手头活计，抬眼朝你望来`;
      break;
    case 'legacy_heir':
      noticeBeat = demonic
        ? `目光掠过你护在怀里的旧物，${heroine.title}神色未动，先一步开口道`
        : `留意到你妥帖护着怀中旧物、循着线索寻访至此的陌生面孔，${heroine.title}目光微驻，朝你开口道`;
      break;
    case 'reincarnated':
      noticeBeat = demonic
        ? `见你在石阶前静立片刻，${heroine.title}眉梢微挑，径直向你开口道`
        : `你在石阶前驻足片刻的静默引得${heroine.title}抬眸一瞥，她神色平和，向你开口道`;
      break;
    case 'custom':
      noticeBeat = demonic
        ? `见你一身风尘初抵此间，${heroine.title}略一抬眼，语气清冷地开口道`
        : `见你带着随身行囊与一身风尘初抵此间驻足，${heroine.title}略一抬眼，随口向你搭话道`;
      break;
  }
  const verb = noticeBeat.endsWith('道') ? '：' : demonic ? '，冷声道：' : '，随口搭话道：';
  const closingTail = demonic
    ? '话音落下，她目光在你腰间与袖口略一停驻，话里带着几分审视与毫不掩饰的冷硬分寸，正等着看你如何应声。'
    : '话音落下，四周风声与市井人声依旧如常，她并未急着追问你的底细，正留出从容余地等你接下这初见的第一句话。';
  const greetingParagraph = `${noticeBeat}${verb}「${heroine.firstLine}」${closingTail}`;
  return [presenceParagraph, greetingParagraph];
}

export function buildSuggestedReplies(input: {
  rolePosition: RolePosition;
  roleLabel: string;
  locationTitle: string;
  obsession: string;
  heroine?: OpeningHeroineOption | undefined;
}): [string, string, string] {
  const cleanLoc = sanitizeInlineField(input.locationTitle);
  const cleanRole = sanitizeInlineField(input.roleLabel);
  const rawObsession = sanitizeInlineField(input.obsession);
  const shortObsession = [...rawObsession].length > 26
    ? [...rawObsession].slice(0, 26).join('')
    : rawObsession;

  if (input.heroine) {
    const heroineName = sanitizeInlineField(input.heroine.title);
    const demonic = input.heroine.alignment === 'mo';
    let firstReply: string;
    switch (input.rolePosition) {
      case 'sect_disciple':
        firstReply = demonic
          ? `${heroineName}道友，我奉差事路过${cleanLoc}，只问清此间规矩与价码，办完事便走。`
          : `${heroineName}道友有礼，我是奉师门小差初来${cleanLoc}的弟子，不知此间有哪些规矩要先留意？`;
        break;
      case 'wandering_folk':
        firstReply = demonic
          ? `一介行路散修，初到${cleanLoc}落脚，规矩我认，想向${heroineName}道友打听桩实价买卖。`
          : `${heroineName}道友有礼，我是一介行路散修，刚到${cleanLoc}歇脚，不知近处哪里的茶饭风物最值得看看？`;
        break;
      case 'legacy_heir':
        firstReply = demonic
          ? `我为查一桩旧门线索而来${cleanLoc}，${heroineName}道友若是消息灵通，开个价便是。`
          : `${heroineName}道友有礼，我循着长辈留下的旧线索寻到${cleanLoc}，初来乍到，想向道友打听些本地旧闻。`;
        break;
      case 'reincarnated':
        firstReply = demonic
          ? `初至${cleanLoc}，不过借此地歇脚打探近况，${heroineName}道友不必多心，灵石照付。`
          : `${heroineName}道友有礼，初至${cleanLoc}便觉风物亲切，借檐下歇口气，不知今日坊间可有什么新鲜事？`;
        break;
      case 'custom':
        firstReply = demonic
          ? `我做${cleanRole}营生，刚落脚${cleanLoc}，按本地规矩办事，不坏${heroineName}道友的场子。`
          : `${heroineName}道友有礼，我平日做些${cleanRole}的营生，刚落脚${cleanLoc}，特来请教本地规矩。`;
        break;
    }
    const secondReply = demonic
      ? `规矩与价码我都听清了，${heroineName}不必多虑，我只谈正事，绝不多管闲事。`
      : `多谢${heroineName}提醒，我先把随身行囊安顿妥当；看道友正在忙手头庶务，可有我能搭把手的地方？`;
    const thirdReply = demonic
      ? `我此行冲着「${shortObsession}」而来，若${heroineName}手里有${cleanLoc}的门路，筹码好商量。`
      : `实不相瞒，我此行心里一直记挂着「${shortObsession}」，不知在${cleanLoc}可有机会寻到些门路？`;
    return [
      sanitizeInlineField(firstReply),
      sanitizeInlineField(secondReply),
      sanitizeInlineField(thirdReply),
    ];
  }

  return [
    sanitizeInlineField(`先在${cleanLoc}近处落座讨一碗热茶，听听周遭街坊都在聊些什么风物近况。`),
    sanitizeInlineField(`向近处忙碌的本地常驻行客拱手问好，打听初来${cleanLoc}需要遵守哪些规矩。`),
    sanitizeInlineField(`心里记着「${shortObsession}」，顺着${cleanLoc}街巷缓步走走，留意有无相关线索。`),
  ];
}

export interface CuratedOpeningInput extends PlayerBackground {
  readonly name: string;
  readonly originRegion: MortalRegion;
  readonly obsession: string;
  readonly rolePosition?: RolePosition | undefined;
  readonly customRoleLabel?: string | undefined;
  readonly pathTendency?: PathTendency | undefined;
  readonly locationId: string | null;
  readonly heroine?: OpeningHeroineOption | undefined;
}

export interface ComposedOpening {
  readonly text: string;
  readonly locationTitle: string;
  readonly rolePosition: RolePosition;
  readonly roleLabel: string;
  readonly pathTendency: PathTendency;
  readonly pathLabel: string;
  readonly heroineId: string | null;
  readonly heroineTitle: string | null;
  readonly suggestedReplies: readonly [string, string, string];
}

export function composeCuratedOpening(world: ReadonlyDb, input: CuratedOpeningInput): ComposedOpening {
  const rolePosition: RolePosition = input.rolePosition ?? 'wandering_folk';
  const pathTendency: PathTendency = input.pathTendency ?? 'zhongli';
  const roleLabel = resolveRoleLabel(rolePosition, publicPlayerDetail(input.customRoleLabel));
  const pathLabel = resolvePathLabel(pathTendency);
  const seed = findCuratedSeed(input.originRegion, input.locationId);
  const entry = input.locationId ? getPublicLore(world, input.locationId) : undefined;
  const { title: rawLocationTitle, paragraph: firstParagraph } = locationSceneSentence(
    input.originRegion,
    entry,
    seed,
    input.locationId,
  );
  const locationTitle = entry ? rawLocationTitle : (input.heroine?.locationTitle ?? rawLocationTitle);
  const secondParagraph = roleAndPathParagraph({
    name: input.name,
    region: input.originRegion,
    locationTitle,
    obsession: input.obsession,
    persona: input.persona, talents: input.talents, pastLifeRefs: input.pastLifeRefs,
    rolePosition,
    roleLabel,
    pathTendency,
  });

  const paragraphs = [firstParagraph, secondParagraph];
  if (input.heroine) {
    const [presenceParagraph, greetingParagraph] = heroinePresenceAndGreetingParagraphs({
      heroine: input.heroine,
      region: input.originRegion,
      rolePosition,
    });
    paragraphs.push(presenceParagraph, greetingParagraph);
  } else {
    paragraphs.push(publicStageOnePresence(world, input.locationId, seed) + REGION_INVITATION_CLOSING[input.originRegion]);
  }

  const suggestedReplies = buildSuggestedReplies({
    rolePosition,
    roleLabel,
    locationTitle,
    obsession: publicPlayerDetail(input.obsession),
    heroine: input.heroine,
  });

  return {
    text: paragraphs.join('\n\n'),
    locationTitle,
    rolePosition,
    roleLabel,
    pathTendency,
    pathLabel,
    heroineId: input.heroine?.id ?? null,
    heroineTitle: input.heroine?.title ?? null,
    suggestedReplies,
  };
}

const OPENING_ARC_SECRET_RE = /(?:content_secret|secretHint|secret_gate|affinity_hidden|已解锁里层[：:]?|<\|(?:system|assistant)[^>]*\|?>)/giu;
const OPENING_ARC_SPOILER_RE = /(?:第二阶段|第三阶段|实为|实则|实乃|暗中|私下|背地|细作|密探|掉马|伪装|假装)/gu;

function cleanOpeningArcSnippet(text: string): string {
  let out = sanitizeInlineField(text)
    .replace(/\u2014+/gu, '，')
    .replace(/\u2014|--/gu, '')
    .replace(OPENING_ARC_SECRET_RE, '')
    .replace(OPENING_ARC_SPOILER_RE, '坊间')
    .replace(/\s+/gu, ' ')
    .trim();
  for (const banned of OPENING_BANNED_PHRASES) {
    if (banned && out.includes(banned)) out = out.split(banned).join('');
  }
  return out.trim();
}

export function buildOpeningStoryArcPromptSlice(
  catalog: StoryArcCatalog,
  region: MortalRegion,
  options: { locationId?: string | null; maxArcs?: number } = {},
): string {
  if (!catalog.arcs.length) return '';
  const maxArcs = Math.max(1, Math.min(options.maxArcs ?? 2, 3));
  const loc = options.locationId ?? '';
  const ranked = catalog.arcs
    .filter((arc) => arc.regions.includes(region))
    .map((arc, idx) => {
      const act1 = arc.acts.find((a) => a.stage === 1) ?? arc.acts[0];
      const locHit = loc && act1?.entryIds.includes(loc) ? 1 : 0;
      const regionalScore = arc.scope === 'regional' ? 2 : 0;
      return { arc, act1, score: regionalScore + locHit, idx };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, maxArcs);

  const lines: string[] = [];
  for (const { arc, act1 } of ranked) {
    const title = cleanOpeningArcSnippet(arc.title);
    const tone = cleanOpeningArcSnippet(arc.tone);
    const rawHint = act1?.triggerHint || act1?.summary || arc.premise;
    const hint = cleanOpeningArcSnippet(rawHint);
    if (!title || !hint) continue;
    const clipped = [...hint].length > 72 ? [...hint].slice(0, 72).join('') + '。' : hint;
    lines.push(`- 《${title}》（${tone}）：${clipped}`);
  }
  if (!lines.length) return '';
  return [
    '【本域初起江湖风声（仅可作第1幕纯公开背景暗流点缀，严禁剧透后幕与人物隐秘）】',
    ...lines,
  ].join('\n');
}
