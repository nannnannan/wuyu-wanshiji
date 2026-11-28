#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const CANON_PLAN_FILE = '00_世界观文本总创作计划书.md';
const CANON_PLAN_SHA256 = 'a2f2cc2f8312d9ef5e5ff8760e720693799975e17b227403e4b521f6a9064e1a';
const INDEX_FILE = 'canon_index.json';
const SCHEMA_VERSION = '1.0.0';

const LEGACY_V0_FILES = [
  '01_世界起源神话与域外天魔.md',
  '02_境界详志与五域编年史.md',
];

const HARD_MIN_WORDS = 133000;
const HARD_MAX_WORDS = 160000;
const TARGET_MIN_WORDS = 135000;
const TARGET_MAX_WORDS = 158000;

const VOLUMES = [
  { volume: 1, volume_code: 'V01', file: '01_太初起源与万情大道总典.md', categories: ['COS'], target_min: 8000, target_max: 10000 },
  { volume: 2, volume_code: 'V02', file: '02_三界秩序与中天地府志.md', categories: ['REL'], target_min: 9000, target_max: 11000 },
  { volume: 3, volume_code: 'V03', file: '03_九境四仙修行详志.md', categories: ['CUL'], target_min: 12000, target_max: 15000 },
  { volume: 4, volume_code: 'V04', file: '04_五大总脉大道百流与法宝谱.md', categories: ['PAT'], target_min: 10000, target_max: 13000 },
  { volume: 5, volume_code: 'V05', file: '05_五域万世真史密纪.md', categories: ['ERA'], target_min: 18000, target_max: 24000 },
  { volume: 6, volume_code: 'V06', file: '06_万古九真仙列传与九器九境志.md', categories: ['IMM', 'ART', 'RLM'], target_min: 15000, target_max: 20000 },
  { volume: 7, volume_code: 'V07', file: '07_五域山海大舆图与四极外海志.md', categories: ['GEO'], target_min: 13000, target_max: 16000 },
  { volume: 8, volume_code: 'V08', file: '08_五域礼乐风物、天象商贸与万灵志.md', categories: ['CAL'], target_min: 11000, target_max: 14000 },
  { volume: 9, volume_code: 'V09', file: '09_五域宗门谱系、散修世家与天下格局录.md', categories: ['FAC'], target_min: 14000, target_max: 18000 },
  { volume: 10, volume_code: 'V10', file: '10_天衍盛纪当代五域风华群像志.md', categories: ['FIG'], target_min: 10000, target_max: 13000 },
  { volume: 11, volume_code: 'V11', file: '11_附册_五域古谚残碑与奇闻草蛇灰线手册.md', categories: ['PRV'], target_min: 8000, target_max: 10000 },
  { volume: 12, volume_code: 'V12', file: '12_附册_五域专有名词、纪元与战力一致性总典.md', categories: ['LEX'], target_min: 5000, target_max: 7000 },
];

const VOLUME_BY_CODE = new Map(VOLUMES.map((v) => [v.volume_code, v]));
const CANONICAL_FILES = new Set(VOLUMES.map((v) => v.file));
const ALLOWED_CATEGORIES = new Set(VOLUMES.flatMap((v) => v.categories));
const ALLOWED_LAYER_MODES = new Set([
  '双层对照',
  '表里一体',
  '正文实录',
  '正文实录（可附表层俗称）',
  '规范词条',
  '四栏对照',
]);
const ALLOWED_STATUSES = new Set(['正文已定稿', '待扩写']);

const LOCKED_SOLAR_TERMS = [
  '立春灵脉醒',
  '雨水润青芽',
  '惊蛰青雷动',
  '春分万灵苏',
  '清明寄青灯',
  '谷雨灵茶香',
  '立夏南风暖',
  '小满灵穗盈',
  '芒种药香浓',
  '夏至赤霄燃',
  '小暑流萤渡',
  '大暑沧涛涌',
  '立秋剑风清',
  '处暑云天阔',
  '白露凝瑶液',
  '秋分澄霄明',
  '寒露雁南渡',
  '霜降秋实敛',
  '立冬藏灵息',
  '小雪落银梢',
  '大雪极光垂',
  '冬至岁灯夜',
  '小寒幽梅绽',
  '大寒守春归',
];

const LEXICON_GROUPS = {
  congenitalGods: ['曦皇', '昆仑山祖', '青帝句芒', '沧溟水君', '幽都古神'],
  realms: ['炼气', '筑基', '金丹', '元婴', '化神', '炼虚', '合体', '大乘', '渡劫', '人仙', '地仙', '天仙', '真仙'],
  pathsAndTiers: [
    '兵戈战道', '天地法道', '心魂情道', '造化百艺', '荒古旧道',
    '初窥', '巧手', '大家', '宗师', '圣手', '仙师',
    '丹圣', '剑圣', '阵圣', '医圣', '蛊圣', '琴圣', '器圣', '画圣', '情圣',
    '凡法', '灵法', '玄法', '道法', '仙法', '太古神法',
    '凡器', '灵器', '法宝', '通天灵宝', '仙器', '镇界古器',
    '凡脉', '灵脉', '宝脉', '圣脉', '太古祖脉',
  ],
  veinTiers: ['凡脉', '灵脉', '宝脉', '圣脉', '太古祖脉'],
  erasAndHeirs: [
    '太初纪', '神佑纪', '荒古武纪', '沧海定域纪', '星路征伐纪', '问天大世纪',
    '立序开法纪', '百艺兴文纪', '心火分流纪', '龙妖会盟纪', '守堤同舟纪', '天衍盛纪',
    '青囊客', '算天先生', '千机巧圣', '观宇画师', '清弦客', '无名剑客',
    ['稼穑老农', '稼穑老翁'],
  ],
  immortalsArtifactsRealms: [
    '太初燃灯真仙', '幽冥执契真仙', '星海破界战仙', '昆仑问天剑仙', '神农济世丹医真仙',
    '燃心红莲魔仙', '太古青鸾妖仙', '沧溟镇海龙仙', '观宇归真逍遥真仙', '守灯古尊', '幽都司命',
    '长明青灯', '九霄古神琴', '镇岳昆仑鼎', '界脉玉衡', '太古开天断剑',
    '星海观宇山河图', '三生渡魂铃', '百草万象匣', '燃心断戟',
    '镜水沉星渊', '东溟扶桑神墟', '熄火古原', '坠星古界残陆', '万灵生春谷',
    '太古建木祖林', '照心冰窟', '昆仑问天青莲台', '归墟云渡',
  ],
  mortalKingdoms: ['景明古朝', '瀚海诸国', '彩云百族邦', '苍雪古部'],
  geography: [
    '昆仑天墟', '问道原',
    '东苍', '西荒', '南蛮', '北海',
    '苍龙绝岭', '天柱赤脉', '横断万药岭', '青冥云嶂',
    '沧澜大江', '赤沙天河', '灵渊翠江', '玄冥寒川',
    '落日剑关', '青鸾渡关', '镇北冰关', '断云关',
    '青冥剑域', '千镜水国', '扶风青原', '东溟海畔',
    '瑶光绿洲道', '熄火赤原', '千灯丹霞岭', '坠星西极漠',
    '丹穴药谷', '句芒林', '九歌灵渊', '九歌歌城', '归墟南港',
    '北冥雪国', '玄冰裂谷', '幽烛断崖', '鲲鹏渡', '北溟寒海',
    '无尽太古外海',
  ],
  calendarAndBeasts: [
    '下品灵石', '中品灵石', '上品灵石', '极品灵石',
    '散晶', '澄石', '蕴华', '太髓',
    ...LOCKED_SOLAR_TERMS,
    '昆仑问道大典',
    '开灵', '通脉', '凝妖丹', '化形婴', '妖王', '妖尊', '妖圣', '妖仙',
    '同心伴生契',
  ],
  factions: [
    '青霄剑宗', '太虚书院', '镇岳武院', '昭阳剑阁', '灵渊青莲宗', '九歌琴阁', '太微玄冰宫', '沧冥道宗',
    '赤霄魔殿', '幽月魔阁', '孤星魔宗', '红莲无羁谷',
    '百草药王谷', '天机星阵阁', '神火百炼坊', '云裳倾心阙', '织星灵蛊宗',
    '万妖圣庭', '东溟龙宫', '四海云驿', '问道社',
  ],
  figures: [
    '镜水垂钓翁', '断戟老守碑', '青茶老树灵', '听涛古龙叟', '昆仑扫阶哑道人', '望星孤岛织网人',
    '谢清辞', '燕狂澜', '温绯烟', '沈百草', '陆星沉', '顾寒衣', '墨子渊', '敖沧澜', '凰九歌', '萧独明',
    '林霁川', '烈红缨', '苏辞月', '裴景行', '苗灵汐', '花惜朝', '秦镇北', '叶雪吟', '凤栖梧', '敖明珠', '陈远舟',
  ],
  vol11Clues: [
    '檐下点青灯，莫问灯归谁',
    '故星遥望，唯祝此间长春',
    '宁断赤戟碎心火，不教孤城落寒灰',
    '鱼群皆朝北俯首',
    '曦光定昼，句芒生春',
    '会自己挪步避开山洪',
  ],
};

const VOLUME_LEXICON_REQUIREMENTS = new Map([
  [1, LEXICON_GROUPS.congenitalGods],
  [3, LEXICON_GROUPS.realms],
  [4, LEXICON_GROUPS.pathsAndTiers],
  [5, LEXICON_GROUPS.erasAndHeirs],
  [6, LEXICON_GROUPS.immortalsArtifactsRealms],
  [7, [...LEXICON_GROUPS.geography, ...LEXICON_GROUPS.mortalKingdoms, ...LEXICON_GROUPS.veinTiers]],
  [8, [...LEXICON_GROUPS.calendarAndBeasts, ...LEXICON_GROUPS.mortalKingdoms]],
  [9, LEXICON_GROUPS.factions],
  [10, LEXICON_GROUPS.figures],
  [11, LEXICON_GROUPS.vol11Clues],
  [12, [
    ...LEXICON_GROUPS.congenitalGods,
    ...LEXICON_GROUPS.realms,
    ...LEXICON_GROUPS.pathsAndTiers,
    ...LEXICON_GROUPS.erasAndHeirs,
    ...LEXICON_GROUPS.immortalsArtifactsRealms,
    ...LEXICON_GROUPS.mortalKingdoms,
    ...LEXICON_GROUPS.geography,
    ...LEXICON_GROUPS.calendarAndBeasts,
    ...LEXICON_GROUPS.factions,
  ]],
]);

// Regexes
const ENTRY_HEADING_RE = /^###\s+(.+?)\s+\{#(WY-V(0[1-9]|1[0-2])-([A-Z]{3})-([0-9]{3}))\}\s*$/;
const SUSPECT_H3_RE = /^###(?!#)/;
const H2_WITH_WY_ANCHOR_RE = /^##(?!#).*\{#WY-/;
const REF_TOKEN_RE = /\[\[ref:([^\]]+)\]\]/g;
const VALID_ID_RE = /^WY-V(0[1-9]|1[0-2])-([A-Z]{3})-([0-9]{3})$/;
const SLOT_TOKEN_RE = /SLOT:(WY-V(?:0[1-9]|1[0-2])-[A-Z]{3}-[0-9]{3})-([A-Z0-9-]+)/g;
const H4_RE = /^####\s+(.+?)\s*$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

// Forbidden-term patterns
const GRADE_NUM_PATTERN = '(?:[一二三四五六七八九十零两\\d]+)';
const GRADE_MOD_PATTERN = '(?:顶级|极品|上等|中等|下等|高阶|中阶|低阶|绝世|普通|基础|核心|残缺|镇派|护宗|通天|先天|后天|大){0,2}';
const GRADE_NOUN_PATTERN = '(?:炼?[丹器符阵药蛊]师|炼[丹器药蛊]|制符师?|布阵师?|[丹器阵符医蛊琴画剑]师|[丹器阵符医蛊琴画剑体]修|[药魔妖]修|医者|宗师|圣手|仙师|修士|散修|武者|太古神法|功法|功诀|剑诀|心法|武技|凡法|灵法|玄法|道法|仙法|神法|镇界古器|通天灵宝|准仙器|神兵|道器|灵剑|灵舟|凡器|灵器|法宝|灵宝|仙器|古器|灵丹|仙丹|丹药|符箓|灵符|阵法|阵图|灵阵|灵草|灵药|灵根|太古祖脉|凡脉|灵脉|宝脉|圣脉|祖脉|秘术|神通|宗门)';
const NUMERIC_GRADE_RE = new RegExp(`(?:${GRADE_NUM_PATTERN}品${GRADE_MOD_PATTERN}${GRADE_NOUN_PATTERN}|${GRADE_NOUN_PATTERN}${GRADE_NUM_PATTERN}品(?![种味尝茗茶格性行]))`, 'g');
const TIER_STRIP_SAFE_RE = /(?:天地阶[梯砖石]|通天阶[梯级]?|登天阶)/g;
const TIER_FORBIDDEN_RE = /(?:天阶|地阶|玄阶|黄阶)/g;
const ADMIN_STRIP_SAFE_RE = /摒弃行政州名/g;
const ADMIN_PLACE_RE = /(?:[\u4e00-\u9fff]{0,3}[州郡][\u4e00-\u9fff]{0,2})/g;

const SLANG_CJK_TERMS = [
  '系统面板', '属性栏', '经验值', '升级流', '氪金', '副本', '抽卡', '十连抽',
  '外挂', '金手指', '小鲜肉', '霸总', '龙傲天', '装逼', '牛逼', '奥利给',
  '绝绝子', '破防了', '内卷', '躺平', '打工人', '社畜', '画大饼', '弹幕',
  '直播间', '短视频', '外卖', '奶茶店', '智能手机', '退婚', '莫欺少年穷',
  '三十年河东', '三十年河西', '打脸', '爽文',
];
const SLANG_CJK_RE = new RegExp(`(?:${SLANG_CJK_TERMS.join('|')})`, 'g');
const SLANG_JIADIAN_RE = /加点(?![缀拨化染])/g;
const SLANG_ASCII_RE = /(?<![A-Za-z])(?:NPCs?|YYDS|BOSS(?:es)?|HP|MP|CDs?|SSR|PUA|CPU|WiFi|emo|buffs?|debuffs?)(?![A-Za-z])/gi;
const MACHINE_TOKEN_STRIP_RE = /(?:\{#WY-V(?:0[1-9]|1[0-2])-[A-Z]{3}-[0-9]{3}\}|\[\[ref:WY-V(?:0[1-9]|1[0-2])-[A-Z]{3}-[0-9]{3}\]\]|SLOT:WY-V(?:0[1-9]|1[0-2])-[A-Z]{3}-[0-9]{3}-[A-Z0-9-]+)/g;

const CONTEXT_CONCEPT_RE = /(?:废灵根|炉鼎|天命之子)/g;
const ABOLITION_PREFIX_RE = /(?:废除|绝无|并无|摒弃|屏绝|摒绝|严禁|杜绝|禁止|驳斥|岂有|不受(?:任何)?)[“「『"'\s]{0,3}(?:强采|低俗|血祭|唯一)?$/;
const DEPRECATED_NAMES_RE = /(?:问心书院|巨木药谷|万里玄冰原)/g;

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256String(str) {
  return crypto.createHash('sha256').update(Buffer.from(str, 'utf8')).digest('hex');
}

function analyzeCodeFences(lines) {
  const closedFenceLines = new Set();
  let inFence = false;
  let openIdx = -1;
  let openFenceChar = '';
  let openFenceLen = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!inFence) {
      const m = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
      if (m) {
        const fence = m[1];
        const info = m[2];
        // CommonMark: backtick fence info strings cannot contain backticks
        if (fence[0] === '`' && info.includes('`')) {
          continue;
        }
        inFence = true;
        openIdx = i;
        openFenceChar = fence[0];
        openFenceLen = fence.length;
      }
    } else {
      const m = line.match(/^\s*(`{3,}|~{3,})\s*$/);
      if (m && m[1][0] === openFenceChar && m[1].length >= openFenceLen) {
        for (let j = openIdx; j <= i; j += 1) {
          closedFenceLines.add(j);
        }
        inFence = false;
        openIdx = -1;
        openFenceChar = '';
        openFenceLen = 0;
      }
    }
  }
  return {
    closedFenceLines,
    unclosedFenceLine: inFence ? openIdx + 1 : null,
    unclosedFenceToken: inFence ? openFenceChar.repeat(openFenceLen) : null,
  };
}

function analyzeHtmlComments(lines, closedFenceLines) {
  const commentFreeLines = [...lines];
  const htmlCommentLines = new Set();
  const closedSpans = [];

  let inComment = false;
  let openLine = -1;
  let openCol = -1;

  for (let i = 0; i < lines.length; i += 1) {
    if (closedFenceLines.has(i)) continue;
    const line = lines[i];
    let pos = 0;
    while (pos < line.length) {
      if (!inComment) {
        const idx = line.indexOf('<!--', pos);
        if (idx === -1) break;
        inComment = true;
        openLine = i;
        openCol = idx;
        pos = idx + 4;
      } else {
        const idx = line.indexOf('-->', pos);
        if (idx === -1) break;
        closedSpans.push({ openLine, openCol, closeLine: i, closeEndCol: idx + 3 });
        inComment = false;
        openLine = -1;
        openCol = -1;
        pos = idx + 3;
      }
    }
  }

  // Group per-line column masks for single-line / boundary lines
  const masksByLine = new Map();
  const addMask = (lineIdx, startCol, endCol) => {
    if (!masksByLine.has(lineIdx)) masksByLine.set(lineIdx, []);
    masksByLine.get(lineIdx).push([startCol, endCol]);
  };

  for (const span of closedSpans) {
    if (span.openLine === span.closeLine) {
      addMask(span.openLine, span.openCol, span.closeEndCol);
    } else {
      addMask(span.openLine, span.openCol, lines[span.openLine].length);
      for (let k = span.openLine + 1; k < span.closeLine; k += 1) {
        if (!closedFenceLines.has(k)) {
          commentFreeLines[k] = '';
          htmlCommentLines.add(k);
        }
      }
      addMask(span.closeLine, 0, span.closeEndCol);
    }
  }

  for (const [lineIdx, ranges] of masksByLine.entries()) {
    if (htmlCommentLines.has(lineIdx)) continue;
    const orig = lines[lineIdx];
    const chars = orig.split('');
    for (const [sCol, eCol] of ranges) {
      for (let c = sCol; c < eCol && c < chars.length; c += 1) {
        chars[c] = ' ';
      }
    }
    const masked = chars.join('');
    commentFreeLines[lineIdx] = masked;
    if (masked.trim() === '') {
      htmlCommentLines.add(lineIdx);
    }
  }

  return { commentFreeLines, htmlCommentLines };
}

function stripClosedCodeFences(normalizedText) {
  const lines = normalizedText.split('\n');
  const { closedFenceLines } = analyzeCodeFences(lines);
  if (closedFenceLines.size === 0) return normalizedText;
  return lines.filter((_, idx) => !closedFenceLines.has(idx)).join('\n');
}

/**
 * Exact substantive character count per CANON_SCHEMA_CONTRACT.md §5.1
 */
export function countSubstantiveChars(raw) {
  let s = raw.replace(/\r\n/g, '\n');
  s = stripClosedCodeFences(s);
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<br\s*\/?>/gi, '');
  s = s.replace(/^\s*([-*_])(?:\s*\1){2,}\s*$/gm, '');
  s = s.replace(/^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/gm, '');

  s = s.replace(/^\s*>\s*\*\*(?:词条元数据|跨卷索引|扩写槽位)\*\*.*$/gm, '');
  s = s.replace(/\{#WY-V(?:0[1-9]|1[0-2])-[A-Z]{3}-[0-9]{3}\}/g, '');
  s = s.replace(/\[\[ref:WY-V(?:0[1-9]|1[0-2])-[A-Z]{3}-[0-9]{3}\]\]/g, '');
  s = s.replace(/SLOT:WY-V(?:0[1-9]|1[0-2])-[A-Z]{3}-[0-9]{3}-[A-Z0-9-]+/g, '');
  s = s.replace(
    /^\s*#{4}\s*【(?:表\s*·\s*公开传闻\s*\/\s*当代流传|里\s*·\s*真史密档\s*\/\s*大道本相|脉络与扩写留白|规则详述|词条详述|大道实相|体系详述|表\s*·\s*俗世认知|里\s*·\s*大道实相|表层流传原句\s*\/\s*奇闻|流传地域|里层对应真史密档真相|关联卷册与伏笔用途)】\s*$/gm,
    '',
  );
  s = s.replace(/^\s*[-*+]\s*\*\*(?:关联人物\/势力\/地理|预留扩写接口（[^）]*）)\*\*\s*[:：]?/gm, '');

  s = s.replace(/^\s*#{1,6}\s+/gm, '');
  s = s.replace(/^\s*>\s?/gm, '');
  s = s.replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '');
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  s = s.replace(/[`*_~|]/g, '');

  const cjkMatches = s.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g);
  const punctMatches = s.match(/[\u3001-\u303f\uff01-\uffef\u2014\u2018\u2019\u201c\u201d\u2026\u00b7]/g);
  const tokenMatches = s.match(/[A-Za-z0-9]+/g);

  return (cjkMatches ? cjkMatches.length : 0)
    + (punctMatches ? punctMatches.length : 0)
    + (tokenMatches ? tokenMatches.length : 0);
}

function hasSubstantiveText(text) {
  if (!text) return false;
  return countSubstantiveChars(text) > 0;
}

function stripOuterCodeTicks(val) {
  const trimmed = val.trim();
  if (trimmed.startsWith('`') && trimmed.endsWith('`') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseMetadataLine(line) {
  // > **词条元数据** | `ID`: `WY-...` | `归属`: `...` | `类别`: `...` | `表里结构`: `...` | `状态`: `...`
  const parts = line.split('|').map((p) => p.trim());
  const fields = {};
  for (let i = 1; i < parts.length; i += 1) {
    const seg = parts[i];
    const colonIdx = seg.search(/[:：]/);
    if (colonIdx === -1) continue;
    const rawKey = stripOuterCodeTicks(seg.slice(0, colonIdx));
    const rawVal = stripOuterCodeTicks(seg.slice(colonIdx + 1));
    if (rawKey) {
      fields[rawKey] = rawVal;
    }
  }
  return fields;
}

function parseArgs(argv) {
  const opts = {
    root: null,
    buildIndex: false,
    allowPartial: false,
    json: false,
  };
  const errors = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--build-index') {
      opts.buildIndex = true;
    } else if (arg === '--allow-partial') {
      opts.allowPartial = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--root') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        errors.push({ code: 'ERR_INVALID_ARGS', message: '--root requires a directory path argument' });
      } else {
        opts.root = next;
        i += 1;
      }
    } else if (arg.startsWith('--root=')) {
      const val = arg.slice('--root='.length);
      if (!val) {
        errors.push({ code: 'ERR_INVALID_ARGS', message: '--root= requires a non-empty directory path' });
      } else {
        opts.root = val;
      }
    } else {
      errors.push({ code: 'ERR_UNKNOWN_FLAG', message: `Unknown CLI argument: ${arg}` });
    }
  }

  return { opts, errors };
}

function isValidUtcIsoTimestamp(val) {
  if (typeof val !== 'string' || !ISO_UTC_RE.test(val)) return false;
  const ms = Date.parse(val);
  if (Number.isNaN(ms)) return false;
  const roundTrip = new Date(ms).toISOString();
  return val.includes('.')
    ? roundTrip === val
    : roundTrip.replace('.000Z', 'Z') === val;
}

function findDeepDiff(expected, actual, currentPath = '') {
  if (expected === actual) return null;
  if (expected === null || actual === null || typeof expected !== typeof actual) {
    return `${currentPath || '<root>'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) {
      return `${currentPath || '<root>'}: expected array, got object`;
    }
    if (expected.length !== actual.length) {
      return `${currentPath || '<root>'}.length: expected ${expected.length}, got ${actual.length}`;
    }
    for (let i = 0; i < expected.length; i += 1) {
      const d = findDeepDiff(expected[i], actual[i], `${currentPath}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (typeof expected === 'object') {
    if (Array.isArray(actual)) {
      return `${currentPath || '<root>'}: expected object, got array`;
    }
    const expectedKeys = Object.keys(expected).sort();
    const actualKeys = Object.keys(actual).sort();
    if (expectedKeys.length !== actualKeys.length || expectedKeys.some((k, idx) => k !== actualKeys[idx])) {
      return `${currentPath || '<root>'} keys mismatch: expected [${expectedKeys.join(',')}], got [${actualKeys.join(',')}]`;
    }
    for (const k of expectedKeys) {
      if (currentPath === '' && k === 'generated_at') {
        if (!isValidUtcIsoTimestamp(actual[k])) {
          return `generated_at: invalid ISO-8601 UTC timestamp ${JSON.stringify(actual[k])}`;
        }
        continue;
      }
      const d = findDeepDiff(expected[k], actual[k], currentPath ? `${currentPath}.${k}` : k);
      if (d) return d;
    }
    return null;
  }
  return `${currentPath || '<root>'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
}

function scanForbiddenTerms(fileName, lines, closedFenceLines, errors) {
  for (let idx = 0; idx < lines.length; idx += 1) {
    if (closedFenceLines.has(idx)) continue;
    const lineNo = idx + 1;
    const line = lines[idx];

    // 1. Numeric grades
    NUMERIC_GRADE_RE.lastIndex = 0;
    let m;
    while ((m = NUMERIC_GRADE_RE.exec(line)) !== null) {
      errors.push({
        code: 'ERR_FORBIDDEN_NUMERIC_GRADE',
        file: fileName,
        line: lineNo,
        message: `${fileName}:${lineNo}: forbidden numeric grade "${m[0]}"`,
      });
    }

    // 2. Abolished cultivation tiers
    const lineForTier = line.replace(TIER_STRIP_SAFE_RE, (s) => ' '.repeat(s.length));
    TIER_FORBIDDEN_RE.lastIndex = 0;
    while ((m = TIER_FORBIDDEN_RE.exec(lineForTier)) !== null) {
      errors.push({
        code: 'ERR_FORBIDDEN_TIER',
        file: fileName,
        line: lineNo,
        message: `${fileName}:${lineNo}: forbidden abolished tier "${m[0]}"`,
      });
    }

    // 3. Administrative place names (州 / 郡)
    const lineForAdmin = line.replace(ADMIN_STRIP_SAFE_RE, (s) => ' '.repeat(s.length));
    ADMIN_PLACE_RE.lastIndex = 0;
    while ((m = ADMIN_PLACE_RE.exec(lineForAdmin)) !== null) {
      errors.push({
        code: 'ERR_FORBIDDEN_ADMIN_PLACE',
        file: fileName,
        line: lineNo,
        message: `${fileName}:${lineNo}: forbidden administrative place term "${m[0]}"`,
      });
    }

    // 4. Modern slang & banned tropes
    SLANG_CJK_RE.lastIndex = 0;
    while ((m = SLANG_CJK_RE.exec(line)) !== null) {
      errors.push({
        code: 'ERR_FORBIDDEN_SLANG_TROPE',
        file: fileName,
        line: lineNo,
        message: `${fileName}:${lineNo}: forbidden modern slang or trope "${m[0]}"`,
      });
    }

    SLANG_JIADIAN_RE.lastIndex = 0;
    while ((m = SLANG_JIADIAN_RE.exec(line)) !== null) {
      errors.push({
        code: 'ERR_FORBIDDEN_SLANG_TROPE',
        file: fileName,
        line: lineNo,
        message: `${fileName}:${lineNo}: forbidden game trope "加点"`,
      });
    }

    const lineWithoutMachineTokens = line.replace(MACHINE_TOKEN_STRIP_RE, ' ');
    SLANG_ASCII_RE.lastIndex = 0;
    while ((m = SLANG_ASCII_RE.exec(lineWithoutMachineTokens)) !== null) {
      errors.push({
        code: 'ERR_FORBIDDEN_SLANG_TROPE',
        file: fileName,
        line: lineNo,
        message: `${fileName}:${lineNo}: forbidden modern ASCII slang "${m[0]}"`,
      });
    }

    // 5. Context-sensitive prohibited concepts (废灵根 / 炉鼎 / 天命之子)
    CONTEXT_CONCEPT_RE.lastIndex = 0;
    while ((m = CONTEXT_CONCEPT_RE.exec(line)) !== null) {
      const prefix = line.slice(Math.max(0, m.index - 16), m.index);
      if (!ABOLITION_PREFIX_RE.test(prefix)) {
        errors.push({
          code: 'ERR_FORBIDDEN_CONCEPT',
          file: fileName,
          line: lineNo,
          message: `${fileName}:${lineNo}: "${m[0]}" used without immediate doctrinal abolition context`,
        });
      }
    }

    // 6. Deprecated early-round names
    DEPRECATED_NAMES_RE.lastIndex = 0;
    while ((m = DEPRECATED_NAMES_RE.exec(line)) !== null) {
      errors.push({
        code: 'ERR_DEPRECATED_CANON_NAME',
        file: fileName,
        line: lineNo,
        message: `${fileName}:${lineNo}: deprecated early-round name "${m[0]}"`,
      });
    }
  }
}

function parseAndValidateVolume(vol, rawContent, opts, errors, warnings, globalState) {
  const normalized = rawContent.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const { closedFenceLines, unclosedFenceLine, unclosedFenceToken } = analyzeCodeFences(lines);
  const { commentFreeLines } = analyzeHtmlComments(lines, closedFenceLines);

  if (unclosedFenceLine !== null) {
    errors.push({
      code: 'ERR_UNCLOSED_CODE_FENCE',
      file: vol.file,
      line: unclosedFenceLine,
      message: `${vol.file}:${unclosedFenceLine}: unclosed fenced code block (missing closing "${unclosedFenceToken}")`,
    });
  }

  const wordCount = countSubstantiveChars(rawContent);
  const inRange = wordCount >= vol.target_min && wordCount <= vol.target_max;

  if (!inRange) {
    errors.push({
      code: 'ERR_WORD_COUNT_RANGE',
      file: vol.file,
      message: `${vol.file}: substantive word count ${wordCount} is outside [${vol.target_min}, ${vol.target_max}]`,
    });
  }

  // Scan forbidden terms across the volume
  scanForbiddenTerms(vol.file, lines, closedFenceLines, errors);

  // Extract all [[ref:...]] in file (even outside entry blocks) for validation
  for (let i = 0; i < lines.length; i += 1) {
    if (closedFenceLines.has(i)) continue;
    const line = lines[i];
    REF_TOKEN_RE.lastIndex = 0;
    let rm;
    while ((rm = REF_TOKEN_RE.exec(line)) !== null) {
      globalState.allRefs.push({
        targetId: rm[1],
        sourceFile: vol.file,
        line: i + 1,
        sourceEntryId: null,
      });
    }
  }

  // Lexicon coverage check (strip closed code fences and HTML comments)
  const textForLexicon = stripClosedCodeFences(normalized).replace(/<!--[\s\S]*?-->/g, '');
  const requiredLexemes = VOLUME_LEXICON_REQUIREMENTS.get(vol.volume) || [];
  for (const reqItem of requiredLexemes) {
    if (Array.isArray(reqItem)) {
      if (!reqItem.some((alt) => textForLexicon.includes(alt))) {
        errors.push({
          code: 'ERR_LEXICON_MISSING',
          file: vol.file,
          message: `${vol.file}: missing required canonical lexicon term (${reqItem.join(' / ')})`,
        });
      }
    } else if (!textForLexicon.includes(reqItem)) {
      errors.push({
        code: 'ERR_LEXICON_MISSING',
        file: vol.file,
        message: `${vol.file}: missing required canonical lexicon term "${reqItem}"`,
      });
    }
  }

  // Parse H3 modular entry blocks
  const entryStarts = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (closedFenceLines.has(i)) continue;
    const line = commentFreeLines[i];

    if (H2_WITH_WY_ANCHOR_RE.test(line)) {
      errors.push({
        code: 'ERR_MALFORMED_ENTRY_HEADING',
        file: vol.file,
        line: i + 1,
        message: `${vol.file}:${i + 1}: H2 heading must not contain {#WY-...} anchor`,
      });
    }

    if (SUSPECT_H3_RE.test(line)) {
      const m = line.match(ENTRY_HEADING_RE);
      if (!m) {
        errors.push({
          code: 'ERR_MALFORMED_ENTRY_HEADING',
          file: vol.file,
          line: i + 1,
          message: `${vol.file}:${i + 1}: H3 heading does not match "### <title> {#WY-Vxx-CAT-nnn}"`,
        });
      } else {
        entryStarts.push({
          lineIdx: i,
          title: m[1].trim(),
          id: m[2],
          idVolCode: `V${m[3]}`,
          category: m[4],
          num: m[5],
        });
      }
    }
  }

  const volumeEntries = [];
  let volumeSlotCount = 0;
  let volumeRefCount = 0;

  for (let eIdx = 0; eIdx < entryStarts.length; eIdx += 1) {
    const start = entryStarts[eIdx];
    const nextEntryStartIdx = eIdx + 1 < entryStarts.length ? entryStarts[eIdx + 1].lineIdx : lines.length;

    // Entry ends immediately before next H3, H2, H1, or EOF
    let boundaryIdx = nextEntryStartIdx;
    for (let li = start.lineIdx + 1; li < nextEntryStartIdx; li += 1) {
      if (closedFenceLines.has(li)) continue;
      const ln = commentFreeLines[li];
      if (/^#{1,2}(?:\s|$)/.test(ln)) {
        boundaryIdx = li;
        break;
      }
    }

    // Trim trailing blank lines for clean line_end
    let endIdx = boundaryIdx - 1;
    while (endIdx > start.lineIdx && lines[endIdx].trim() === '') {
      endIdx -= 1;
    }

    const lineStart = start.lineIdx + 1;
    const lineEnd = endIdx + 1;
    const entryLines = lines.slice(start.lineIdx, endIdx + 1);
    const entryText = entryLines.join('\n');
    const entryWordCount = countSubstantiveChars(entryText);
    const entrySha256 = sha256String(entryText);

    // ID uniqueness & binding checks
    if (globalState.entryMap.has(start.id)) {
      errors.push({
        code: 'ERR_DUPLICATE_ID',
        file: vol.file,
        line: lineStart,
        message: `${vol.file}:${lineStart}: duplicate entry ID "${start.id}" (already defined in ${globalState.entryMap.get(start.id).file})`,
      });
    }

    if (start.idVolCode !== vol.volume_code) {
      errors.push({
        code: 'ERR_VOLUME_ID_MISMATCH',
        file: vol.file,
        line: lineStart,
        message: `${vol.file}:${lineStart}: entry ID "${start.id}" volume code ${start.idVolCode} does not match file volume ${vol.volume_code}`,
      });
    }

    if (!ALLOWED_CATEGORIES.has(start.category)) {
      errors.push({
        code: 'ERR_INVALID_CATEGORY',
        file: vol.file,
        line: lineStart,
        message: `${vol.file}:${lineStart}: unknown category code "${start.category}" in "${start.id}"`,
      });
    } else if (!vol.categories.includes(start.category)) {
      errors.push({
        code: 'ERR_CATEGORY_VOLUME_MISMATCH',
        file: vol.file,
        line: lineStart,
        message: `${vol.file}:${lineStart}: category "${start.category}" is not allowed in ${vol.volume_code} (allowed: ${vol.categories.join(', ')})`,
      });
    }

    // Parse metadata blockquote lines immediately after ### (0-1 blank lines, no intervening prose)
    const firstH4Offset = entryLines.findIndex(
      (_ln, idx) => idx > 0 && !closedFenceLines.has(start.lineIdx + idx) && H4_RE.test(commentFreeLines[start.lineIdx + idx]),
    );
    const headerLines = firstH4Offset === -1 ? entryLines.slice(1) : entryLines.slice(1, firstH4Offset);

    let headerCursor = 0;
    let leadingBlanks = 0;
    while (headerCursor < headerLines.length && headerLines[headerCursor].trim() === '') {
      leadingBlanks += 1;
      headerCursor += 1;
    }
    const initialQuoteLines = [];
    if (leadingBlanks <= 1) {
      while (headerCursor < headerLines.length && /^\s*>/.test(headerLines[headerCursor])) {
        initialQuoteLines.push(headerLines[headerCursor]);
        headerCursor += 1;
      }
    }

    const metaLine = initialQuoteLines.find((ln) => /^\s*>\s*\*\*词条元数据\*\*/.test(ln));
    const refHeaderLine = initialQuoteLines.find((ln) => /^\s*>\s*\*\*跨卷索引\*\*/.test(ln));
    const slotHeaderLine = initialQuoteLines.find((ln) => /^\s*>\s*\*\*扩写槽位\*\*/.test(ln));

    const anyMetaInHeader = headerLines.some((ln) => /^\s*>\s*\*\*词条元数据\*\*/.test(ln));
    const anyRefInHeader = headerLines.some((ln) => /^\s*>\s*\*\*跨卷索引\*\*/.test(ln));
    const anySlotInHeader = headerLines.some((ln) => /^\s*>\s*\*\*扩写槽位\*\*/.test(ln));

    let belonging = '';
    let categoryLabel = '';
    let layerMode = '';
    let status = '';

    if (!metaLine) {
      if (anyMetaInHeader) {
        errors.push({
          code: 'ERR_METADATA_PLACEMENT',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: entry "${start.id}" "> **词条元数据**" must appear immediately after ### heading (0-1 blank lines, no intervening prose)`,
        });
      } else {
        errors.push({
          code: 'ERR_MISSING_METADATA',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: entry "${start.id}" missing "> **词条元数据**" blockquote line`,
        });
      }
    } else {
      const fields = parseMetadataLine(metaLine);
      const metaId = fields.ID || '';
      belonging = fields['归属'] || '';
      categoryLabel = fields['类别'] || '';
      layerMode = fields['表里结构'] || '';
      status = fields['状态'] || '';

      if (!metaId || !belonging || !categoryLabel || !layerMode || !status) {
        errors.push({
          code: 'ERR_MISSING_METADATA',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: entry "${start.id}" has incomplete metadata fields (requires ID, 归属, 类别, 表里结构, 状态)`,
        });
      }

      if (metaId && metaId !== start.id) {
        errors.push({
          code: 'ERR_METADATA_ID_MISMATCH',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: metadata ID "${metaId}" does not match heading anchor "${start.id}"`,
        });
      }

      if (layerMode && (!ALLOWED_LAYER_MODES.has(layerMode) || (vol.volume !== 11 && layerMode === '四栏对照'))) {
        errors.push({
          code: 'ERR_INVALID_LAYER_MODE',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: invalid 表里结构 "${layerMode}" for ${vol.volume_code} entry "${start.id}"`,
        });
      }

      if (status && !ALLOWED_STATUSES.has(status)) {
        errors.push({
          code: 'ERR_INVALID_STATUS',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: invalid 状态 "${status}" for entry "${start.id}"`,
        });
      } else if (status && !opts.allowPartial && status !== '正文已定稿') {
        errors.push({
          code: 'ERR_ENTRY_NOT_FINALIZED',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: entry "${start.id}" has 状态="${status}" (full mode requires "正文已定稿")`,
        });
      }
    }

    if (!refHeaderLine) {
      if (anyRefInHeader) {
        errors.push({
          code: 'ERR_METADATA_PLACEMENT',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: entry "${start.id}" "> **跨卷索引**" must appear in the initial metadata blockquote immediately after ### heading`,
        });
      } else {
        errors.push({
          code: 'ERR_MISSING_REF_HEADER',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: entry "${start.id}" missing "> **跨卷索引**" blockquote line`,
        });
      }
    } else {
      REF_TOKEN_RE.lastIndex = 0;
      const hasHeaderRefToken = REF_TOKEN_RE.test(refHeaderLine);
      const colonIdx = refHeaderLine.search(/[:：]/);
      const refHeaderVal = colonIdx === -1 ? '' : stripOuterCodeTicks(refHeaderLine.slice(colonIdx + 1));
      if (!hasHeaderRefToken && refHeaderVal !== '无' && refHeaderVal !== '暂无') {
        errors.push({
          code: 'ERR_INVALID_REF_HEADER',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: entry "${start.id}" "> **跨卷索引**" must contain [[ref:WY-...]] or "无"`,
        });
      }
    }

    if (!slotHeaderLine) {
      if (anySlotInHeader) {
        errors.push({
          code: 'ERR_METADATA_PLACEMENT',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: entry "${start.id}" "> **扩写槽位**" must appear in the initial metadata blockquote immediately after ### heading`,
        });
      } else {
        errors.push({
          code: 'ERR_MISSING_SLOT_HEADER',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: entry "${start.id}" missing "> **扩写槽位**" blockquote line`,
        });
      }
    } else {
      SLOT_TOKEN_RE.lastIndex = 0;
      let hasOwnHeaderSlot = false;
      let hsm;
      while ((hsm = SLOT_TOKEN_RE.exec(slotHeaderLine)) !== null) {
        if (hsm[1] === start.id) {
          hasOwnHeaderSlot = true;
        }
      }
      if (!hasOwnHeaderSlot) {
        errors.push({
          code: 'ERR_MISSING_SLOT_HEADER',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: entry "${start.id}" "> **扩写槽位**" line must contain SLOT:${start.id}-<SUFFIX>`,
        });
      }
    }

    // Extract SLOT tokens across non-fenced lines of the entry block
    const entrySlotsSet = new Set();
    for (let li = 0; li < entryLines.length; li += 1) {
      if (closedFenceLines.has(start.lineIdx + li)) continue;
      const ln = entryLines[li];
      SLOT_TOKEN_RE.lastIndex = 0;
      let sm;
      while ((sm = SLOT_TOKEN_RE.exec(ln)) !== null) {
        const fullSlot = sm[0];
        const slotOwnerId = sm[1];
        if (slotOwnerId !== start.id) {
          errors.push({
            code: 'ERR_SLOT_ID_MISMATCH',
            file: vol.file,
            line: lineStart + li,
            message: `${vol.file}:${lineStart + li}: slot "${fullSlot}" inside entry "${start.id}" does not match entry ID`,
          });
        } else {
          entrySlotsSet.add(fullSlot);
        }
      }
    }
    const entrySlots = [...entrySlotsSet];
    if (entrySlots.length === 0) {
      errors.push({
        code: 'ERR_MISSING_ENTRY_SLOT',
        file: vol.file,
        line: lineStart,
        message: `${vol.file}:${lineStart}: entry "${start.id}" defines no SLOT:${start.id}-<SUFFIX> token`,
      });
    }

    for (const slotId of entrySlots) {
      if (globalState.slotRegistry[slotId]) {
        errors.push({
          code: 'ERR_DUPLICATE_SLOT',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: duplicate slot "${slotId}" (already owned by ${globalState.slotRegistry[slotId]})`,
        });
      } else {
        globalState.slotRegistry[slotId] = start.id;
      }
    }

    // Extract [[ref:...]] tokens inside this entry
    const entryRefsSet = new Set();
    for (let li = 0; li < entryLines.length; li += 1) {
      if (closedFenceLines.has(start.lineIdx + li)) continue;
      const ln = entryLines[li];
      REF_TOKEN_RE.lastIndex = 0;
      let rm;
      while ((rm = REF_TOKEN_RE.exec(ln)) !== null) {
        const targetId = rm[1];
        entryRefsSet.add(targetId);
        if (targetId === start.id) {
          warnings.push({
            code: 'WARN_SELF_REF',
            file: vol.file,
            line: lineStart + li,
            message: `${vol.file}:${lineStart + li}: entry "${start.id}" self-references itself`,
          });
        }
      }
    }
    const entryRefs = [...entryRefsSet];

    // Parse H4 subsections inside entry
    const h4Sections = [];
    let currentH4 = null;
    for (let li = 1; li < entryLines.length; li += 1) {
      const absIdx = start.lineIdx + li;
      const ln = entryLines[li];
      if (closedFenceLines.has(absIdx)) {
        if (currentH4) currentH4.bodyLines.push(ln);
        continue;
      }
      const hm = commentFreeLines[absIdx].match(H4_RE);
      if (hm) {
        currentH4 = { title: hm[1].trim(), bodyLines: [] };
        h4Sections.push(currentH4);
        continue;
      }
      if (currentH4) {
        currentH4.bodyLines.push(ln);
      }
    }

    const nonEmptyH4 = (pattern) => h4Sections.some(
      (sec) => pattern.test(sec.title) && hasSubstantiveText(sec.bodyLines.join('\n')),
    );

    const hasExplicitSurfaceH4 = nonEmptyH4(/^【表\s*[·・]/) || nonEmptyH4(/^【表层流传原句\s*\/\s*奇闻】$/);
    const hasExplicitInnerH4 = nonEmptyH4(/^【里\s*[·・]/) || nonEmptyH4(/^【里层对应真史密档真相】$/);
    const hasSystemBodyH4 = nonEmptyH4(/^【(?:规则详述|词条详述|大道实相|体系详述)】$/);
    const hasExpansionBlock = nonEmptyH4(/^【脉络与扩写留白】$/);

    let hasSurface = hasExplicitSurfaceH4;
    let hasInner = hasExplicitInnerH4;
    let vol11Fields = null;

    if (vol.volume === 11) {
      const f1 = nonEmptyH4(/^【表层流传原句\s*\/\s*奇闻】$/);
      const f2 = nonEmptyH4(/^【流传地域】$/);
      const f3 = nonEmptyH4(/^【里层对应真史密档真相】$/);
      const f4Section = h4Sections.find((sec) => /^【关联卷册与伏笔用途】$/.test(sec.title));
      const f4Text = f4Section ? f4Section.bodyLines.join('\n') : '';
      const f4 = Boolean(f4Section && hasSubstantiveText(f4Text));

      vol11Fields = {
        surface_quote: f1,
        region: f2,
        inner_truth: f3,
        cross_refs_and_foreshadowing: f4,
      };
      hasSurface = f1;
      hasInner = f3;

      if (!f1 || !f2 || !f3 || !f4) {
        errors.push({
          code: 'ERR_VOL11_MISSING_FIELD',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: Vol 11 entry "${start.id}" missing one or more mandatory 4-column H4 fields`,
        });
      }
      if (entryRefs.length === 0) {
        errors.push({
          code: 'ERR_VOL11_MISSING_REF',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: Vol 11 entry "${start.id}" must include at least one [[ref:WY-...]]`,
        });
      }
    } else {
      const requiresDualLayer = vol.volume === 5 || vol.volume === 6 || layerMode === '双层对照';
      if (requiresDualLayer) {
        if (!hasExplicitSurfaceH4 || !hasExplicitInnerH4) {
          errors.push({
            code: 'ERR_MISSING_LAYER',
            file: vol.file,
            line: lineStart,
            message: `${vol.file}:${lineStart}: entry "${start.id}" (${vol.volume_code}, ${layerMode}) requires both non-empty 【表 · ...】 and 【里 · ...】 H4 sections`,
          });
        }
      } else {
        // Variant B (Vol 01-10 non-dual or Vol 12)
        const okSystemOrDual = (hasExplicitSurfaceH4 && hasExplicitInnerH4) || hasSystemBodyH4;
        if (!okSystemOrDual) {
          errors.push({
            code: 'ERR_MISSING_LAYER',
            file: vol.file,
            line: lineStart,
            message: `${vol.file}:${lineStart}: entry "${start.id}" requires either (【表 · ...】 + 【里 · ...】) or 【规则详述/词条详述/大道实相/体系详述】`,
          });
        }
        hasInner = hasExplicitInnerH4 || hasSystemBodyH4;
        const h4BodyText = stripClosedCodeFences(
          h4Sections.map((sec) => sec.bodyLines.join('\n')).join('\n'),
        ).replace(/<!--[\s\S]*?-->/g, '');
        if (!hasSurface && (layerMode === '表里一体' || /(?:表层俗称|民间流传|表\s*·\s*俗世认知)/.test(h4BodyText))) {
          hasSurface = true;
        }
      }

      if (vol.volume <= 10 && !hasExpansionBlock) {
        errors.push({
          code: 'ERR_MISSING_EXPANSION_BLOCK',
          file: vol.file,
          line: lineStart,
          message: `${vol.file}:${lineStart}: entry "${start.id}" in ${vol.volume_code} missing non-empty "#### 【脉络与扩写留白】"`,
        });
      }
    }

    const entryRecord = {
      id: start.id,
      title: start.title,
      volume: vol.volume,
      volume_code: vol.volume_code,
      file: vol.file,
      anchor: start.id,
      category: start.category,
      belonging,
      category_label: categoryLabel,
      layer_mode: layerMode,
      status,
      has_surface: hasSurface,
      has_inner: hasInner,
      has_expansion_block: hasExpansionBlock,
      vol11_fields: vol11Fields,
      refs: entryRefs,
      slots: entrySlots,
      word_count: entryWordCount,
      line_start: lineStart,
      line_end: lineEnd,
      entry_sha256: entrySha256,
    };

    if (!globalState.entryMap.has(start.id)) {
      globalState.entryMap.set(start.id, entryRecord);
    }
    volumeEntries.push(entryRecord);
    volumeSlotCount += entrySlots.length;
    volumeRefCount += entryRefs.length;
  }

  if (vol.volume === 11 && volumeEntries.length < 40) {
    errors.push({
      code: 'ERR_VOL11_ENTRY_COUNT',
      file: vol.file,
      message: `${vol.file}: found ${volumeEntries.length} entries, minimum required is 40`,
    });
  }

  return {
    volumeStat: {
      volume: vol.volume,
      volume_code: vol.volume_code,
      file: vol.file,
      present: true,
      sha256: sha256Buffer(Buffer.from(rawContent, 'utf8')),
      word_count: wordCount,
      target_min: vol.target_min,
      target_max: vol.target_max,
      in_range: inRange,
      entry_count: volumeEntries.length,
      slot_count: volumeSlotCount,
      ref_count: volumeRefCount,
    },
    entries: volumeEntries,
  };
}

function writeJsonAtomic(filePath, dataObj) {
  const dir = path.dirname(filePath);
  const tmpPath = path.join(dir, `${path.basename(filePath)}.tmp.${process.pid}.${Date.now()}`);
  fs.writeFileSync(tmpPath, `${JSON.stringify(dataObj, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function runValidator(argv) {
  const { opts, errors: argErrors } = parseArgs(argv);
  const scriptDir = typeof import.meta.dirname === 'string'
    ? import.meta.dirname
    : path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(opts.root || scriptDir);

  const errors = [...argErrors];
  const warnings = [];
  const modeLabel = `${opts.buildIndex ? 'build-index' : 'verify'}:${opts.allowPartial ? 'partial' : 'full'}`;

  if (errors.length === 0) {
    if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
      errors.push({
        code: 'ERR_ROOT_NOT_FOUND',
        message: `Target root directory does not exist or is not a directory: ${rootDir}`,
      });
    }
  }

  let planSha256Actual = null;
  let volumeStats = [];
  let allEntries = [];
  const globalState = {
    entryMap: new Map(),
    slotRegistry: {},
    allRefs: [],
    presentVolumeCodes: new Set(),
  };

  if (errors.length === 0) {
    // Check 1a: 00_ plan integrity
    const planPath = path.join(rootDir, CANON_PLAN_FILE);
    if (!fs.existsSync(planPath)) {
      errors.push({
        code: 'ERR_PLAN_MISSING',
        file: CANON_PLAN_FILE,
        message: `Missing authoritative plan file: ${CANON_PLAN_FILE}`,
      });
    } else {
      const planBuf = fs.readFileSync(planPath);
      planSha256Actual = sha256Buffer(planBuf);
      if (planSha256Actual !== CANON_PLAN_SHA256) {
        errors.push({
          code: 'ERR_PLAN_TAMPERED',
          file: CANON_PLAN_FILE,
          message: `${CANON_PLAN_FILE} SHA-256 mismatch: expected ${CANON_PLAN_SHA256}, got ${planSha256Actual}`,
        });
      }
    }

    // Check 1b: Legacy V0 files
    for (const v0Name of LEGACY_V0_FILES) {
      if (fs.existsSync(path.join(rootDir, v0Name))) {
        const msg = `Legacy V0 draft still exists and must be cleaned up: ${v0Name}`;
        if (opts.allowPartial) {
          warnings.push({ code: 'WARN_LEGACY_V0_PRESENT', file: v0Name, message: msg });
        } else {
          errors.push({ code: 'ERR_LEGACY_V0_PRESENT', file: v0Name, message: msg });
        }
      }
    }

    // Check 1c: Stray numbered volume files
    const dirEntries = fs.readdirSync(rootDir, { withFileTypes: true });
    for (const ent of dirEntries) {
      if (!ent.isFile()) continue;
      if (/^(0[1-9]|1[0-2])_.*\.md$/.test(ent.name)) {
        if (!CANONICAL_FILES.has(ent.name) && !LEGACY_V0_FILES.includes(ent.name)) {
          const msg = `Conflicting stray volume-numbered file found: ${ent.name}`;
          if (opts.allowPartial) {
            warnings.push({ code: 'WARN_STRAY_VOLUME_FILE', file: ent.name, message: msg });
          } else {
            errors.push({ code: 'ERR_STRAY_VOLUME_FILE', file: ent.name, message: msg });
          }
        }
      }
    }

    // Check 1d & 2 & 3: Volumes 01-12
    for (const vol of VOLUMES) {
      const volPath = path.join(rootDir, vol.file);
      if (!fs.existsSync(volPath)) {
        if (!opts.allowPartial) {
          errors.push({
            code: 'ERR_MISSING_VOLUME',
            file: vol.file,
            message: `Missing required canonical volume: ${vol.file}`,
          });
        }
        volumeStats.push({
          volume: vol.volume,
          volume_code: vol.volume_code,
          file: vol.file,
          present: false,
          sha256: null,
          word_count: 0,
          target_min: vol.target_min,
          target_max: vol.target_max,
          in_range: false,
          entry_count: 0,
          slot_count: 0,
          ref_count: 0,
        });
        continue;
      }

      globalState.presentVolumeCodes.add(vol.volume_code);
      const rawBuf = fs.readFileSync(volPath);
      const rawContent = rawBuf.toString('utf8');
      const parsed = parseAndValidateVolume(vol, rawContent, opts, errors, warnings, globalState);
      parsed.volumeStat.sha256 = sha256Buffer(rawBuf);
      volumeStats.push(parsed.volumeStat);
      allEntries.push(...parsed.entries);
    }

    if (opts.allowPartial && globalState.presentVolumeCodes.size === 0) {
      errors.push({
        code: 'ERR_NO_VOLUMES_PRESENT',
        message: 'Partial mode requires at least 1 canonical volume (01_–12_) present on disk',
      });
    }

    // Check 2b: Global word-count bounds in full mode
    const totalWordCount = volumeStats.reduce((acc, s) => acc + s.word_count, 0);
    if (!opts.allowPartial && globalState.presentVolumeCodes.size === VOLUMES.length) {
      if (totalWordCount < HARD_MIN_WORDS || totalWordCount > HARD_MAX_WORDS) {
        errors.push({
          code: 'ERR_TOTAL_WORD_COUNT_RANGE',
          message: `Total substantive word count ${totalWordCount} is outside hard gate [${HARD_MIN_WORDS}, ${HARD_MAX_WORDS}]`,
        });
      } else if (totalWordCount < TARGET_MIN_WORDS || totalWordCount > TARGET_MAX_WORDS) {
        warnings.push({
          code: 'WARN_OUTSIDE_TARGET_BAND',
          message: `Total substantive word count ${totalWordCount} passes hard gate [${HARD_MIN_WORDS}, ${HARD_MAX_WORDS}] but is outside recommended authoring band [${TARGET_MIN_WORDS}, ${TARGET_MAX_WORDS}]`,
        });
      }
    }

    // Check 4: Cross-volume [[ref:...]] resolution
    for (const ref of globalState.allRefs) {
      const m = ref.targetId.match(VALID_ID_RE);
      if (!m) {
        errors.push({
          code: 'ERR_MALFORMED_REF',
          file: ref.sourceFile,
          line: ref.line,
          message: `${ref.sourceFile}:${ref.line}: malformed cross-reference ID "[[ref:${ref.targetId}]]"`,
        });
        continue;
      }
      const targetVolCode = `V${m[1]}`;
      const targetCat = m[2];
      const targetVol = VOLUME_BY_CODE.get(targetVolCode);
      if (!targetVol || !targetVol.categories.includes(targetCat)) {
        errors.push({
          code: 'ERR_INVALID_REF_CATEGORY',
          file: ref.sourceFile,
          line: ref.line,
          message: `${ref.sourceFile}:${ref.line}: invalid category "${targetCat}" for ${targetVolCode} in "[[ref:${ref.targetId}]]"`,
        });
        continue;
      }

      if (globalState.presentVolumeCodes.has(targetVolCode)) {
        if (!globalState.entryMap.has(ref.targetId)) {
          errors.push({
            code: 'ERR_UNRESOLVED_REF',
            file: ref.sourceFile,
            line: ref.line,
            message: `${ref.sourceFile}:${ref.line}: unresolved reference "[[ref:${ref.targetId}]]"`,
          });
        }
      } else if (!opts.allowPartial) {
        errors.push({
          code: 'ERR_UNRESOLVED_REF',
          file: ref.sourceFile,
          line: ref.line,
          message: `${ref.sourceFile}:${ref.line}: unresolved reference "[[ref:${ref.targetId}]]"`,
        });
      } else {
        warnings.push({
          code: 'WARN_DEFERRED_REF',
          file: ref.sourceFile,
          line: ref.line,
          message: `${ref.sourceFile}:${ref.line}: deferred reference "[[ref:${ref.targetId}]]" (target volume ${targetVolCode} not yet present)`,
        });
      }
    }
  }

  const totalWordCount = volumeStats.reduce((acc, s) => acc + s.word_count, 0);
  const totalSlots = Object.keys(globalState.slotRegistry).length;
  const totalRefs = allEntries.reduce((acc, e) => acc + e.refs.length, 0);
  const vol11Stat = volumeStats.find((s) => s.volume === 11);

  const expectedIndex = {
    schema_version: SCHEMA_VERSION,
    mode: opts.allowPartial ? 'partial' : 'full',
    complete: !opts.allowPartial && globalState.presentVolumeCodes.size === VOLUMES.length,
    generated_at: new Date().toISOString(),
    canon_plan_file: CANON_PLAN_FILE,
    canon_plan_sha256: planSha256Actual || CANON_PLAN_SHA256,
    volume_stats: volumeStats,
    total_stats: {
      present_volumes: globalState.presentVolumeCodes.size,
      expected_volumes: VOLUMES.length,
      total_word_count: totalWordCount,
      hard_min_words: HARD_MIN_WORDS,
      hard_max_words: HARD_MAX_WORDS,
      target_min_words: TARGET_MIN_WORDS,
      target_max_words: TARGET_MAX_WORDS,
      total_entries: allEntries.length,
      total_slots: totalSlots,
      total_refs: totalRefs,
      vol11_entry_count: vol11Stat ? vol11Stat.entry_count : 0,
    },
    entries: allEntries,
    slot_registry: globalState.slotRegistry,
  };

  // Mode-specific index sync / atomic write
  const indexPath = path.join(rootDir, INDEX_FILE);
  if (opts.buildIndex) {
    if (errors.length === 0) {
      writeJsonAtomic(indexPath, expectedIndex);
    }
  } else if (argErrors.length === 0 && !errors.some((e) => e.code === 'ERR_ROOT_NOT_FOUND')) {
    if (!fs.existsSync(indexPath)) {
      errors.push({
        code: 'ERR_INDEX_MISSING',
        file: INDEX_FILE,
        message: `Missing ${INDEX_FILE}; run with --build-index after all checks pass`,
      });
    } else {
      let existingIndex = null;
      let indexLoaded = false;
      try {
        existingIndex = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        indexLoaded = true;
      } catch (err) {
        errors.push({
          code: 'ERR_INDEX_INVALID_JSON',
          file: INDEX_FILE,
          message: `Invalid JSON in ${INDEX_FILE}: ${err.message}`,
        });
      }

      if (indexLoaded) {
        if (existingIndex === null || typeof existingIndex !== 'object' || Array.isArray(existingIndex)) {
          errors.push({
            code: 'ERR_INDEX_SYNC_MISMATCH',
            file: INDEX_FILE,
            message: `${INDEX_FILE} must contain a plain JSON object (got ${existingIndex === null ? 'null' : Array.isArray(existingIndex) ? 'array' : typeof existingIndex})`,
          });
        } else if (!opts.allowPartial && (existingIndex.mode !== 'full' || existingIndex.complete !== true)) {
          errors.push({
            code: 'ERR_INDEX_SYNC_MISMATCH',
            file: INDEX_FILE,
            message: `${INDEX_FILE} has mode="${existingIndex.mode}", complete=${existingIndex.complete}; full mode requires mode="full" and complete=true`,
          });
        } else {
          // In --allow-partial read-only mode, allow comparing against a "partial" or "full" index
          const expectedForCompare = opts.allowPartial && existingIndex.mode === 'full'
            ? { ...expectedIndex, mode: 'full', complete: globalState.presentVolumeCodes.size === VOLUMES.length }
            : expectedIndex;
          const diff = findDeepDiff(expectedForCompare, existingIndex);
          if (diff) {
            errors.push({
              code: 'ERR_INDEX_SYNC_MISMATCH',
              file: INDEX_FILE,
              message: `${INDEX_FILE} out of sync (${diff})`,
            });
          }
        }
      }
    }
  }

  const ok = errors.length === 0;
  const report = {
    ok,
    mode: modeLabel,
    root: rootDir,
    errors,
    warnings,
    summary: {
      present_volumes: globalState.presentVolumeCodes.size,
      expected_volumes: VOLUMES.length,
      total_word_count: totalWordCount,
      total_entries: allEntries.length,
      total_slots: totalSlots,
      total_refs: totalRefs,
      vol11_entry_count: vol11Stat ? vol11Stat.entry_count : 0,
      index_written: Boolean(opts.buildIndex && ok),
    },
  };

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const statusLabel = ok ? 'PASS' : 'FAIL';
    process.stdout.write(
      `[validate_canon] ${statusLabel} (${modeLabel}) | volumes=${report.summary.present_volumes}/12 | words=${totalWordCount} | entries=${allEntries.length} | slots=${totalSlots} | errors=${errors.length} | warnings=${warnings.length}\n`,
    );
    for (const w of warnings) {
      process.stdout.write(`  WARN [${w.code}] ${w.message}\n`);
    }
    for (const e of errors) {
      process.stderr.write(`  ERR  [${e.code}] ${e.message}\n`);
    }
    if (opts.buildIndex && ok) {
      process.stdout.write(`  WROTE ${indexPath}\n`);
    }
  }

  return ok ? 0 : 1;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const exitCode = runValidator(process.argv.slice(2));
  process.exit(exitCode);
}
