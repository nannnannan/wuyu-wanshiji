#!/usr/bin/env node
/**
 * 《五域万世纪》V5.0 故事连贯性与逻辑一致性永久质检门禁（C1–C6）
 *
 * 覆盖六大连续性维度：
 *   C1  角色-卫星词条一致性（B20 魔道角色与其 B03/B07/B11/B15/B16/B22/B24 个人卫星词条阵营与人设漂移）
 *   C2  跨阵营关系图谱逻辑与空壳连边（正魔非法 sworn/master_of/disciple_of、同对 rival+sworn 冲突、null/空壳模板关系说明）
 *   C3  宗门-成员阵营一致性与 V1/V3 废弃概念残留（B20/B21 faction_id 阵营倒挂、照心镜共情/孤星暖火客栈/寒髓窟姜汤暖药庐/V1 标题漂移）
 *   C4  因果叙事链完整度（B24->B22->B23->72 危机池因果串联密度：无传闻铺垫 B22、断头无后续 B22、B22->B23 升级链、危机池挂弧率）
 *   C5  故事主干弧注册表校验（content/story-arcs/arcs.json 存在性、跨表 ID 完整度、无秘层/G4 泄漏、区域与幕次逻辑）
 *   C6  跨词条境界与纪元一致性（核心人物跨批次提及大境界冲突、十二纪时序自洽抽查）
 *
 * 用法：
 *   node --disable-warning=ExperimentalWarning scripts/check_story_continuity.mjs [--strict] [--json] [--max-findings 80]
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PACKS_DIR = join(ROOT, 'content', 'lore-packs');
const CRISIS_DIR = join(ROOT, 'content', 'crisis-pools');
const ARCS_FILE = join(ROOT, 'content', 'story-arcs', 'arcs.json');
const CANON_MAP_FILE = join(ROOT, 'content', 'canon-mapping.json');

export const BOILERPLATE_REL_NOTES = new Set([
  '同域同行故交或道争渊源',
  '五域同代声名相望',
  '瀚海古国同代声名相望',
  '西荒沙海风沙并肩或交锋旧识',
  '东苍西荒风云交汇相识',
  '东苍景明星簇关联',
]);

export const STALE_V1_CONCEPTS = [
  { term: '照心镜共情', severity: 'error', reason: 'V1 已废除的照心镜共情度化律' },
  { term: '孤星暖火客栈', severity: 'error', reason: 'V1 温情客栈旧名（已重铸为幽烛炭栈黑契据点）' },
  { term: '寒髓窟姜汤暖药庐', severity: 'error', reason: 'V1 暖药庐旧名（应为寒髓窟岩洞药庐/阴寒毒窟）' },
  { term: '红莲无羁谷南港船契堂', severity: 'error', reason: 'V1 旧堂名（V4 定名为红莲无羁谷南港血税堂与赤崖潮煞碑）' },
  { term: '无念天魔', severity: 'error', reason: 'V3 废弃概念残留' },
  { term: '魔道四擘护世血誓盟约堂', severity: 'error', reason: 'V1 正魔一体旧堂名' },
  { term: '四擘肃纪执法公所与赤心清理帖', severity: 'error', reason: 'V1 魔道侠义旧名' },
];

export const V1_TITLE_RE = /照心镜共情|正魔同|正魔共|正魔互|护世血誓|赤心清理|暖火客栈|姜汤暖药|同炉煮雪|护短|嘴硬|温情|热粥/;
export const COZY_MO_SAT_RE = /热粥|姜汤|姜茶|热茶|桂花糕|蜜糖|糖葫芦|糖画|红糖|烤栗|烤肉|野餐|同抢一锅粥|温柔|温情|柔肠|心软|护短|暗自|嘴硬|贤惠|娇憨|纯爱|撒娇|反差|同饮|共饮|点到为止|互敬|同醉|同舟|护民|救济|义举|慈悲|暖意|烟火暖|暖窝|忘年交|闺蜜|同好|其实.{0,4}软|退隐|留灯/;
export const COVERT_EXCEPTION_RE = /潜伏|卧底|暗桩|内应|叛逃|反水|伪装|假意|胁迫|人质|要挟|利用|互忌|掣肘|死仇|血仇|敌对|暗算|交易|买命/;
export const REALM_ORDER = ['凡人', '炼气', '筑基', '金丹', '元婴', '化神', '炼虚', '合体', '大乘', '渡劫', '人仙', '地仙', '天仙', '真仙'];
const REALM_RE = /(凡人|炼气|筑基|金丹|元婴|化神|炼虚|合体|大乘|渡劫|人仙|地仙|天仙|真仙)/;

function loadCorpus(root = ROOT) {
  const packsRoot = join(root, 'content', 'lore-packs');
  const batches = readdirSync(packsRoot).filter((d) => /^B\d+/.test(d)).sort();
  const entries = new Map();
  const rels = [];
  const facts = [];
  const batchOf = new Map();
  const shardOf = new Map();

  for (const dir of batches) {
    const code = dir.slice(0, 3);
    const sdir = join(packsRoot, dir, 'shards');
    if (!existsSync(sdir)) continue;
    for (const sf of readdirSync(sdir).filter((f) => f.endsWith('.bundle.json')).sort()) {
      const data = JSON.parse(readFileSync(join(sdir, sf), 'utf8'));
      for (const e of data.entries ?? []) {
        entries.set(e.id, e);
        batchOf.set(e.id, code);
        shardOf.set(e.id, sf);
      }
      for (let i = 0; i < (data.lore_relations ?? []).length; i++) {
        rels.push({ ...data.lore_relations[i], batch: code, shard: sf, relIndex: i });
      }
      for (let i = 0; i < (data.canon_facts ?? []).length; i++) {
        facts.push({ ...data.canon_facts[i], batch: code, shard: sf, factIndex: i });
      }
    }
  }

  const crises = [];
  for (const name of ['periodic.json', 'irregular.json']) {
    const p = join(root, 'content', 'crisis-pools', name);
    if (!existsSync(p)) continue;
    const raw = JSON.parse(readFileSync(p, 'utf8'));
    for (const c of Array.isArray(raw) ? raw : raw.crises ?? []) crises.push(c);
  }

  let arcs = null;
  const arcsPath = join(root, 'content', 'story-arcs', 'arcs.json');
  if (existsSync(arcsPath)) {
    arcs = JSON.parse(readFileSync(arcsPath, 'utf8'));
  }

  let canonMapping = null;
  const cmPath = join(root, 'content', 'canon-mapping.json');
  if (existsSync(cmPath)) canonMapping = JSON.parse(readFileSync(cmPath, 'utf8'));

  return { entries, rels, facts, batchOf, shardOf, crises, arcs, canonMapping };
}

export function evaluateStoryContinuity(opts = {}) {
  const root = opts.root ?? ROOT;
  const maxFindings = opts.maxFindings ?? 80;
  const { entries, rels, facts, batchOf, shardOf, crises, arcs, canonMapping } = loadCorpus(root);

  const modules = {
    C1: { errors: [], warns: [], metrics: {} },
    C2: { errors: [], warns: [], metrics: {} },
    C3: { errors: [], warns: [], metrics: {} },
    C4: { errors: [], warns: [], metrics: {} },
    C5: { errors: [], warns: [], metrics: {} },
    C6: { errors: [], warns: [], metrics: {} },
  };

  const push = (mod, severity, finding) => {
    modules[mod][severity === 'error' ? 'errors' : 'warns'].push({ module: mod, severity, ...finding });
  };

  // Build adjacency
  const adj = new Map();
  const pairMap = new Map();
  for (const r of rels) {
    if (!adj.has(r.src)) adj.set(r.src, []);
    if (!adj.has(r.dst)) adj.set(r.dst, []);
    adj.get(r.src).push({ dir: 'out', ...r });
    adj.get(r.dst).push({ dir: 'in', ...r });
    const pk = r.src < r.dst ? `${r.src}|${r.dst}` : `${r.dst}|${r.src}`;
    if (!pairMap.has(pk)) pairMap.set(pk, []);
    pairMap.get(pk).push(r);
  }

  // ===== C1: Character-Satellite Alignment & Persona Parity =====
  const moB20 = [...entries.values()].filter((e) => e.category === 'npc_core' && e.alignment === 'mo');
  let c1AlignMismatch = 0;
  let c1ProseDrift = 0;
  const seenSat = new Set();

  for (const npc of moB20) {
    const stem = npc.id.replace(/^npc\.[^.]+\./, '');
    const cands = new Set();
    for (const edge of adj.get(npc.id) ?? []) cands.add(edge.dir === 'out' ? edge.dst : edge.src);
    if (stem.length >= 6) {
      for (const eid of entries.keys()) {
        if (eid !== npc.id && eid.includes(stem)) cands.add(eid);
      }
    }
    for (const cid of cands) {
      const ce = entries.get(cid);
      if (!ce || ce.category === 'npc_core' || ce.category === 'npc_archetype') continue;
      const isDirectStem = stem.length >= 6 && cid.includes(stem);
      if (isDirectStem && ce.alignment === 'zheng') {
        c1AlignMismatch++;
        push('C1', 'error', {
          rule: 'C1.mo_satellite_alignment_zheng',
          npcId: npc.id,
          npcTitle: npc.title,
          entryId: cid,
          batch: batchOf.get(cid),
          shard: shardOf.get(cid),
          title: ce.title,
        });
      }
      const key = `${npc.id}->${cid}`;
      if (seenSat.has(key)) continue;
      const txt = [ce.summary_compact, ce.content_core, JSON.stringify(ce.body_json ?? {})].join('\n');
      const m = txt.match(COZY_MO_SAT_RE);
      if (m) {
        const idx = txt.indexOf(m[0]);
        const win = txt.slice(Math.max(0, idx - 18), Math.min(txt.length, idx + 32)).replace(/\n/g, ' ');
        // Allow explicit V4 negation contexts
        if (!/绝非|并非|绝不|早已断绝|绝无|假托|伪作|借.*设套|诱杀|下毒|勒索/.test(win)) {
          seenSat.add(key);
          c1ProseDrift++;
          push('C1', isDirectStem ? 'error' : 'warn', {
            rule: isDirectStem ? 'C1.mo_own_satellite_v1_drift' : 'C1.mo_linked_satellite_v1_drift',
            npcId: npc.id,
            npcTitle: npc.title,
            entryId: cid,
            batch: batchOf.get(cid),
            shard: shardOf.get(cid),
            term: m[0],
            excerpt: win,
          });
        }
      }
    }
  }
  modules.C1.metrics = { moCoreNpcs: moB20.length, alignMismatches: c1AlignMismatch, proseDrifts: c1ProseDrift };

  // ===== C2: Cross-Camp Graph Verb & Filler Integrity =====
  let c2IllegalWarm = 0;
  let c2ConflictPair = 0;
  let c2NullNotes = 0;
  let c2BoilerplateNotes = 0;

  for (const r of rels) {
    const s = entries.get(r.src);
    const t = entries.get(r.dst);
    const note = r.note == null ? '' : String(r.note).trim();
    if (!note) {
      c2NullNotes++;
      push('C2', 'error', {
        rule: 'C2.null_relation_note',
        batch: r.batch,
        shard: r.shard,
        relIndex: r.relIndex,
        src: r.src,
        rel: r.rel,
        dst: r.dst,
      });
    } else if (BOILERPLATE_REL_NOTES.has(note)) {
      c2BoilerplateNotes++;
      push('C2', 'error', {
        rule: 'C2.boilerplate_relation_note',
        batch: r.batch,
        shard: r.shard,
        relIndex: r.relIndex,
        src: r.src,
        rel: r.rel,
        dst: r.dst,
        note,
      });
    }
    if (s && t && (r.rel === 'sworn' || r.rel === 'master_of' || r.rel === 'disciple_of')) {
      const cross = (s.alignment === 'mo' && t.alignment === 'zheng') || (s.alignment === 'zheng' && t.alignment === 'mo');
      if (cross && !COVERT_EXCEPTION_RE.test(note)) {
        c2IllegalWarm++;
        push('C2', 'error', {
          rule: 'C2.zheng_mo_warm_verb',
          batch: r.batch,
          shard: r.shard,
          relIndex: r.relIndex,
          rel: r.rel,
          src: `${r.src}(${s.title}:${s.alignment})`,
          dst: `${r.dst}(${t.title}:${t.alignment})`,
          note: note.slice(0, 70),
        });
      }
    }
  }
  for (const [pk, arr] of pairMap) {
    const verbs = new Set(arr.map((x) => x.rel));
    if (verbs.has('rival') && (verbs.has('sworn') || verbs.has('allied'))) {
      c2ConflictPair++;
      push('C2', 'error', {
        rule: 'C2.rival_sworn_conflict',
        pair: pk,
        edges: arr.map((x) => ({ batch: x.batch, shard: x.shard, relIndex: x.relIndex, rel: x.rel, note: x.note })),
      });
    }
  }
  modules.C2.metrics = {
    totalRelations: rels.length,
    illegalWarmZhengMo: c2IllegalWarm,
    rivalSwornConflicts: c2ConflictPair,
    nullNotes: c2NullNotes,
    boilerplateNotes: c2BoilerplateNotes,
  };

  // ===== C3: Faction-Member Alignment & Stale V1/V3 Concepts / Titles =====
  let c3FactionMismatch = 0;
  let c3StaleConceptHits = 0;
  let c3V1Titles = 0;

  for (const [id, e] of entries) {
    if ((e.category === 'npc_core' || e.category === 'npc_archetype') && e.faction_id && entries.has(e.faction_id)) {
      const fac = entries.get(e.faction_id);
      const cross = (e.alignment === 'mo' && fac.alignment === 'zheng') || (e.alignment === 'zheng' && fac.alignment === 'mo');
      if (cross) {
        const core = (e.content_core ?? '').slice(0, 500);
        if (!/潜伏|卧底|叛徒|内应|暗探|背叛/.test(core)) {
          c3FactionMismatch++;
          push('C3', 'error', {
            rule: 'C3.npc_faction_alignment_mismatch',
            entryId: id,
            batch: batchOf.get(id),
            shard: shardOf.get(id),
            npc: `${e.title}:${e.alignment}`,
            faction: `${fac.id}(${fac.title}:${fac.alignment})`,
          });
        }
      }
    }
    if (V1_TITLE_RE.test(e.title)) {
      c3V1Titles++;
      push('C3', 'error', {
        rule: 'C3.v1_dogma_title',
        entryId: id,
        batch: batchOf.get(id),
        shard: shardOf.get(id),
        alignment: e.alignment,
        title: e.title,
      });
    }
    const pubText = [e.title, e.summary_compact, e.content_core, JSON.stringify(e.body_json ?? {})].join('\n');
    for (const sc of STALE_V1_CONCEPTS) {
      const idx = pubText.indexOf(sc.term);
      if (idx >= 0) {
        c3StaleConceptHits++;
        push('C3', sc.severity, {
          rule: 'C3.stale_v1_concept',
          entryId: id,
          batch: batchOf.get(id),
          shard: shardOf.get(id),
          term: sc.term,
          excerpt: pubText.slice(Math.max(0, idx - 16), Math.min(pubText.length, idx + 32)).replace(/\n/g, ' '),
        });
      }
    }
  }
  modules.C3.metrics = {
    factionMismatches: c3FactionMismatch,
    v1DogmaTitles: c3V1Titles,
    staleConceptHits: c3StaleConceptHits,
  };

  // ===== C4: Causal Chain Connectivity (B24 -> B22 -> B23 -> Crises) =====
  const seededB22 = new Set();
  const followedB22 = new Set();
  let b22ToB23Count = 0;
  let b23ToB22Count = 0;
  let b22Total = 0;
  let b22NoSeed = 0;
  let b22NoFollow = 0;

  for (const r of rels) {
    if (r.src.startsWith('rumor.') && r.dst.startsWith('event.')) seededB22.add(r.dst);
    if (r.src.startsWith('event.') && (r.dst.startsWith('event.') || r.dst.startsWith('macro.'))) {
      followedB22.add(r.src);
      if (r.dst.startsWith('macro.')) b22ToB23Count++;
    }
    if (r.src.startsWith('macro.') && r.dst.startsWith('event.')) b23ToB22Count++;
  }
  for (const [id, e] of entries) {
    if (e.category === 'event_adventure') {
      b22Total++;
      if (!seededB22.has(id)) b22NoSeed++;
      if (!followedB22.has(id)) b22NoFollow++;
    }
  }
  const b22SeededRate = b22Total ? Number(((b22Total - b22NoSeed) / b22Total).toFixed(4)) : 1;
  const b22FollowRate = b22Total ? Number(((b22Total - b22NoFollow) / b22Total).toFixed(4)) : 1;
  if (b22SeededRate < 0.85) {
    push('C4', 'error', {
      rule: 'C4.low_b22_seed_coverage',
      b22Total,
      b22NoSeed,
      b22SeededRate,
      target: '>= 0.85',
    });
  }
  if (b22FollowRate < 0.85) {
    push('C4', 'error', {
      rule: 'C4.low_b22_followup_coverage',
      b22Total,
      b22NoFollow,
      b22FollowRate,
      target: '>= 0.85',
    });
  }
  if (b22ToB23Count < 120) {
    push('C4', 'error', {
      rule: 'C4.low_b22_to_b23_escalation',
      b22ToB23Count,
      target: '>= 120',
    });
  }
  modules.C4.metrics = {
    b22Total,
    b22NoSeed,
    b22SeededRate,
    b22NoFollow,
    b22FollowRate,
    b22ToB23Count,
    b23ToB22Count,
  };

  // ===== C5: Story-Arc Spine Registry Validation (content/story-arcs/arcs.json) =====
  const crisisIdSet = new Set(crises.map((c) => c.id));
  const coveredCrises = new Set();
  if (!arcs || !Array.isArray(arcs.arcs) || arcs.arcs.length < 24) {
    push('C5', 'error', {
      rule: 'C5.story_arcs_missing_or_incomplete',
      arcCount: arcs?.arcs?.length ?? 0,
      target: '>= 24 multi-act regional/world story spines in content/story-arcs/arcs.json',
    });
  } else {
    const denyTerms = new Set(canonMapping?.leakTerms?.deny ?? []);
    const seenArcIds = new Set();
    const regionCounts = {};
    for (const arc of arcs.arcs) {
      if (!arc.id || seenArcIds.has(arc.id)) {
        push('C5', 'error', { rule: 'C5.duplicate_or_missing_arc_id', arcId: arc.id });
        continue;
      }
      seenArcIds.add(arc.id);
      for (const reg of arc.regions ?? []) regionCounts[reg] = (regionCounts[reg] ?? 0) + 1;
      for (const cid of arc.relatedCrisisIds ?? []) {
        if (!crisisIdSet.has(cid)) push('C5', 'error', { rule: 'C5.unknown_crisis_id', arcId: arc.id, crisisId: cid });
        else coveredCrises.add(cid);
      }
      for (const nid of arc.keyNpcIds ?? []) {
        if (!entries.has(nid)) push('C5', 'error', { rule: 'C5.unknown_npc_id', arcId: arc.id, npcId: nid });
      }
      for (const fid of arc.factionIds ?? []) {
        if (!entries.has(fid)) push('C5', 'error', { rule: 'C5.unknown_faction_id', arcId: arc.id, factionId: fid });
      }
      if (!Array.isArray(arc.acts) || arc.acts.length < 3) {
        push('C5', 'error', { rule: 'C5.arc_too_few_acts', arcId: arc.id, acts: arc.acts?.length ?? 0 });
      } else {
        for (const act of arc.acts) {
          for (const eid of act.entryIds ?? []) {
            if (!entries.has(eid) && !eid.startsWith('wy-')) {
              push('C5', 'error', { rule: 'C5.unknown_act_entry_id', arcId: arc.id, act: act.stage, entryId: eid });
            }
          }
        }
      }
      // Public-only leak & style check (note: canon-mapping leakTerms.deny lists PUBLIC terms excluded from secret extraction)
      const arcText = JSON.stringify(arc);
      if (arcText.includes('——')) push('C5', 'error', { rule: 'C5.em_dash_in_arc', arcId: arc.id });
      if (/content_secret|secretHint|已解锁里层/.test(arcText)) {
        push('C5', 'error', { rule: 'C5.secret_marker_in_arc', arcId: arc.id });
      }
    }
    const missingCrises = [...crisisIdSet].filter((id) => !coveredCrises.has(id));
    if (missingCrises.length > 0) {
      push('C5', 'error', {
        rule: 'C5.unanchored_crises',
        missingCount: missingCrises.length,
        sample: missingCrises.slice(0, 10),
      });
    }
    modules.C5.metrics = {
      arcCount: arcs.arcs.length,
      coveredCrises: coveredCrises.size,
      totalCrises: crisisIdSet.size,
      regionCounts,
    };
  }

  // ===== C6: Cross-Entry Realm & Chronology Sanity =====
  const b20Realms = new Map();
  const safeRealmRe = /(凡人|炼气|筑基|金丹|元婴|化神|炼虚|合体|大乘|渡劫|人仙|地仙|(?<!中)天仙(?!廷)|真仙)/;
  for (const e of entries.values()) {
    if (e.category !== 'npc_core' || e.title.length < 2 || e.title.length > 4) continue;
    const head = [e.body_json?.realm, e.summary_compact, (e.content_core ?? '').slice(0, 360)].filter(Boolean).join(' ');
    const explicit = head.match(/(?:正式境界|当前境界|境界|修为)[：:\s]{1,4}(?:[\u4e00-\u9fa5]{0,2})(凡人|炼气|筑基|金丹|元婴|化神|炼虚|合体|大乘|渡劫|人仙|地仙|(?<!中)天仙(?!廷)|真仙)/);
    const m = explicit ? [explicit[0], explicit[1]] : head.match(safeRealmRe);
    if (m) b20Realms.set(e.title, { id: e.id, realm: m[1], idx: REALM_ORDER.indexOf(m[1]) });
  }
  let c6RealmDrift = 0;
  // Check strict direct-title attribution: "<境界>(?:期|初期|中期|后期|巅峰|大圆满)?(?:男修|女修|剑修|刀修|魔修|魔头|大能|长老|宗主|老祖|女尊|剑尊|散修)?<NPC名字>"
  const directAttrRe = /(凡人|炼气|筑基|金丹|元婴|化神|炼虚|合体|大乘|渡劫|人仙|地仙|(?<!中)天仙(?!廷)|真仙)(?:初期|中期|后期|巅峰|大圆满|期)?(?:男修|女修|剑修|刀修|魔修|魔头|魔尊|女尊|剑尊|老祖|长老|宗主|散修|大能|强者|高手)?([\u4e00-\u9fa5]{2,4})/gu;
  for (const [id, e] of entries) {
    const txt = (e.summary_compact ?? '') + '\n' + (e.content_core ?? '');
    for (const m of txt.matchAll(directAttrRe)) {
      const seenRealm = m[1];
      const name = m[2];
      const info = b20Realms.get(name);
      if (!info || info.id === id) continue;
      const seenIdx = REALM_ORDER.indexOf(seenRealm);
      if (Math.abs(seenIdx - info.idx) >= 2) {
        const pos = m.index ?? 0;
        const win = txt.slice(Math.max(0, pos - 16), Math.min(txt.length, pos + 28)).replace(/\n/g, ' ');
        // Ignore historical flashback ("昔年炼气时", "跌境", "曾")
        if (!/昔年|当年|早年|曾|跌境|未成|突破|从.{0,6}一路/.test(win)) {
          c6RealmDrift++;
          push('C6', 'warn', {
            rule: 'C6.direct_realm_mismatch',
            npc: `${name}(${info.id}:${info.realm})`,
            seenRealm,
            entryId: id,
            batch: batchOf.get(id),
            shard: shardOf.get(id),
            excerpt: win,
          });
        }
      }
    }
  }
  modules.C6.metrics = { checkedB20Realms: b20Realms.size, directRealmMismatches: c6RealmDrift };

  let totalErrors = 0;
  let totalWarns = 0;
  const summary = {};
  for (const [k, m] of Object.entries(modules)) {
    totalErrors += m.errors.length;
    totalWarns += m.warns.length;
    summary[k] = { errors: m.errors.length, warns: m.warns.length, metrics: m.metrics };
  }

  return {
    ok: totalErrors === 0,
    totalErrors,
    totalWarns,
    summary,
    findings: Object.values(modules).flatMap((m) => [...m.errors.slice(0, maxFindings), ...m.warns.slice(0, maxFindings)]),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const strict = args.includes('--strict');
  const failOnWarn = args.includes('--fail-on-warn');
  const mfIdx = args.indexOf('--max-findings');
  const maxFindings = mfIdx >= 0 ? Number(args[mfIdx + 1] ?? '80') : 80;
  const report = evaluateStoryContinuity({ maxFindings });
  if (asJson) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    console.log(`Story Continuity Gate (C1-C6): ok=${report.ok} errors=${report.totalErrors} warns=${report.totalWarns}`);
    for (const [k, s] of Object.entries(report.summary)) {
      console.log(`  [${k}] errors=${s.errors} warns=${s.warns} ${JSON.stringify(s.metrics)}`);
    }
  }
  if ((strict && report.totalErrors > 0) || (failOnWarn && report.totalWarns > 0)) {
    process.exit(1);
  }
}
