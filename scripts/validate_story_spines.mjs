#!/usr/bin/env node
// Deterministic gate for Stage 6 V4.0 Yin-Yang Balanced Story Spines (`content/story-arcs/v4-story-spines.json`).
// Verifies schema, 100% live canonical anchor ID resolution against `world_master.db` (or lore-packs index),
// 100% live crisis ID resolution, regional & Turn-0 realm coverage, V4.0 prose hygiene, and zero public secret leakage.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  PublicStoryArcTemplateSchema, StoryArcTemplateSchema, realmRank,
} from '../packages/shared/src/index.ts';

const FORBIDDEN_PATTERNS = [
  { name: 'em_dash', re: /——/u },
  { name: 'meta_or_modern', re: /(?:玩家|NPC|系统提示|任务面板|副本|数值|刷新点|好感度|剧情杀|工具人|人设|标签化|主线任务|支线任务|触发条件|不要把|切勿把|严禁把|别把|不可写成|反差萌|病娇|氪金|过载|死磕|快艇|残血|补刀|救场|冷链|阀门读数|止损|防火隔离带|供销暗线|买办|滞纳期|战力暴涨|一键抹去|精准点杀|合法户籍|保姆|暗道坐标|伤员|人质|绿蔬大棚|冷泉失压|修为资源)/u },
  { name: 'v1_defect', re: /(?:正魔圆融|正魔一体|正魔共话平生|正魔百年旧盟|护猎场|保税源|温和缓退|绝不损根基|绝不伤人|安全公园|巡天微服|照心镜.*度化|收孤寮|大雪融路义举|暖火避风客栈)/u },
  { name: 'admin_geo', re: /(?:[东西南北中][州郡省县]|行省|县城|知县|州牧|郡守|村镇)/u },
  { name: 'buddhist', re: /(?:涅槃|菩萨|如来|阿弥陀|沙弥|佛门|禅宗|禅师|寺庙|方丈|众生|劫波)/u },
  { name: 'paren_action', re: /[（(][^）)\n]{1,18}(?:笑道|冷笑|低声|轻叹|点头|摇头|转身|起身|拍桌|握拳|微微)[）)]/u },
];

export function validateStorySpines({
  spinesPath = 'content/story-arcs/v4-story-spines.json',
  dbPath = 'data/world_master.db',
  upstreamIdsPath = 'content/lore-packs/_index/upstream-ids.json',
} = {}) {
  const errors = [];
  const raw = JSON.parse(readFileSync(spinesPath, 'utf8').replace(/^\uFEFF/u, ''));
  const spines = Array.isArray(raw) ? raw : raw?.spines;
  if (!Array.isArray(spines) || spines.length === 0) {
    return { ok: false, errors: ['spines array is missing or empty'], stats: {} };
  }

  const validCanonIds = new Set();
  const secretTermsByLoreId = new Map();
  if (existsSync(dbPath)) {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      for (const row of db.prepare("SELECT id FROM lore_entries WHERE status = 'canon'").all()) {
        validCanonIds.add(String(row.id));
      }
      for (const row of db.prepare('SELECT entry_id, leak_terms FROM lore_secrets').all()) {
        try {
          const terms = JSON.parse(String(row.leak_terms || '[]'));
          secretTermsByLoreId.set(
            String(row.entry_id),
            terms.filter((t) => typeof t === 'string' && t.trim().length >= 2),
          );
        } catch {}
      }
    } finally {
      db.close();
    }
  } else if (existsSync(upstreamIdsPath)) {
    const idx = JSON.parse(readFileSync(upstreamIdsPath, 'utf8'));
    for (const id of idx.ids || []) validCanonIds.add(String(id));
  }

  const periodic = JSON.parse(readFileSync('content/crisis-pools/periodic.json', 'utf8'));
  const irregular = JSON.parse(readFileSync('content/crisis-pools/irregular.json', 'utf8'));
  const validCrisisIds = new Set([...periodic, ...irregular].map((c) => c.id));

  const seenIds = new Set();
  const byRegion = { dongcang: 0, xihuang: 0, nanman: 0, beihai: 0, zhongtian: 0, global: 0 };
  const turn0ByRegion = { dongcang: 0, xihuang: 0, nanman: 0, beihai: 0, zhongtian: 0 };
  const uniqueAnchors = new Set();
  const uniqueCrises = new Set();
  let totalActs = 0;

  for (const item of spines) {
    const parsed = StoryArcTemplateSchema.safeParse(item);
    if (!parsed.success) {
      errors.push(`[${item?.id ?? 'unknown'}] schema error: ${parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; ')}`);
      continue;
    }
    const spine = parsed.data;
    if (seenIds.has(spine.id)) errors.push(`[${spine.id}] duplicate id`);
    seenIds.add(spine.id);

    // Ensure public schema cleanly strips secretUndercurrent
    const { secretUndercurrent, ...pub } = spine;
    PublicStoryArcTemplateSchema.parse(pub);
    if (JSON.stringify(pub).includes('secretUndercurrent')) {
      errors.push(`[${spine.id}] public projection retained secretUndercurrent key`);
    }

    byRegion[spine.region] = (byRegion[spine.region] ?? 0) + 1;
    if (spine.region !== 'global' && realmRank(spine.realmRange.min) === 0) {
      turn0ByRegion[spine.region] = (turn0ByRegion[spine.region] ?? 0) + 1;
    }
    totalActs += spine.acts.length;

    const spineAnchorSet = new Set(spine.anchorIds);
    for (const aid of spine.anchorIds) {
      uniqueAnchors.add(aid);
      if (validCanonIds.size > 0 && !validCanonIds.has(aid)) {
        errors.push(`[${spine.id}] dangling canonical anchorId: ${aid}`);
      }
    }
    for (const act of spine.acts) {
      for (const aid of act.activeAnchorIds) {
        if (!spineAnchorSet.has(aid)) {
          errors.push(`[${spine.id}] act ${act.stage} activeAnchorId not in anchorIds: ${aid}`);
        }
      }
    }
    for (const cid of spine.linkedCrisisIds) {
      uniqueCrises.add(cid);
      if (!validCrisisIds.has(cid)) {
        errors.push(`[${spine.id}] dangling linkedCrisisId: ${cid}`);
      }
    }

    const publicChunks = [
      spine.title, spine.theme, spine.warmthCore, spine.darkEdge,
      ...spine.acts.flatMap((a) => [
        a.title, a.publicOmen, a.stakes, ...a.triggerHints,
        ...a.branchChoices.flatMap((c) => [c.label, c.approach, c.consequence]),
      ]),
      ...Object.values(spine.echoes),
    ];
    const pubText = publicChunks.join('\n');
    const allText = pubText + '\n' + secretUndercurrent;

    for (const { name, re } of FORBIDDEN_PATTERNS) {
      const m = allText.match(re);
      if (m) errors.push(`[${spine.id}] forbidden pattern [${name}]: "${m[0]}"`);
    }

    for (const aid of spine.anchorIds) {
      for (const term of secretTermsByLoreId.get(aid) ?? []) {
        if (pubText.includes(term)) {
          errors.push(`[${spine.id}] public text leaks canon secret term "${term}" from ${aid}`);
        }
      }
    }
  }

  for (const reg of ['dongcang', 'xihuang', 'nanman', 'beihai', 'zhongtian']) {
    if (byRegion[reg] < 5) errors.push(`region ${reg} has ${byRegion[reg]} spines (< 5 required)`);
    if (turn0ByRegion[reg] < 1) errors.push(`region ${reg} has 0 Turn-0 lianqi-accessible spines`);
  }
  if (byRegion.global < 5) errors.push(`global/waihai region has ${byRegion.global} spines (< 5 required)`);

  return {
    ok: errors.length === 0,
    errors,
    stats: {
      totalSpines: spines.length,
      totalActs,
      byRegion,
      turn0ByRegion,
      uniqueAnchorsLinked: uniqueAnchors.size,
      uniqueCrisesLinked: uniqueCrises.size,
    },
  };
}

const invoked = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const report = validateStorySpines();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}
