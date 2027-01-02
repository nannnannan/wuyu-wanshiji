#!/usr/bin/env node
// V4.0 Balanced Quality Gate (Yin-Yang Balance: Warmth-Protected, Zero Over-Correction).
// NEVER flags normal human warmth (热茶/姜茶/温暖/温柔/温情/善意/仁厚/慈爱/免费) on mortals, righteous, or neutral entries.
// ONLY checks true structural flaws:
//   Q1: Typography & mechanical AI slop (——, pure-dialogue parentheticals, narrow AI-filler clichés)
//   Q2: Positive-only obsession dogma (doctrinal erasure of neutral/dark obsession)
//   Q3: Forced villain excuses / whitewash & sanitized demonic sects (护猎场/保税源/苦衷/收孤寮/融路义举)
//   Q4: Orthodox-Demonic harmony / unity dogma (正魔一体/正魔圆融/正魔同源/燃心红莲魔仙不伤无辜)
//   Q5: Zero-stakes safe-parks & nanny deities (前六境温和缓退绝不损根基/绝不伤人/巡天微服兜底/照心镜共情度化)
//   Q6: Character card structural completeness (B20 6-component & B21 npc.md 5 modules)
//   Q7: Cross-pack faction_id vs alignment consistency (zero zheng<->mo or tianting/difu->mo contradictions)

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)));

export const CANON_FACTION_ALIGNMENTS = Object.freeze({
  'wy-v09-fac-003': 'zheng',
  'wy-v09-fac-004': 'zheng',
  'wy-v09-fac-005': 'zheng',
  'wy-v09-fac-006': 'zheng',
  'wy-v09-fac-007': 'zheng',
  'wy-v09-fac-008': 'zheng',
  'wy-v09-fac-009': 'zheng',
  'wy-v09-fac-010': 'zheng',
  'wy-v09-fac-012': 'mo',
  'wy-v09-fac-013': 'mo',
  'wy-v09-fac-014': 'mo',
  'wy-v09-fac-015': 'mo',
});

// Explicitly documented intentional dramatic-tension exceptions (both B20 and B11 prose confirm the split allegiance).
export const FACTION_ALIGNMENT_ALLOWLIST = new Set([
  'npc.beihai.baili_zhenbei->sect.beihai.m3v_baili_fuhuan_sect',
]);

// Explicitly documented intentional cross-alignment mo<->non-mo bond exceptions in B11/B20.
export const CROSS_ALIGNMENT_BOND_ALLOWLIST = new Set([
  'npc.xihuang.m0w3_duan_lieyang->npc.xihuang.m0_p2_31:sworn',
]);

export const CROSS_ALIGNMENT_BOND_PREDS = new Set(['sworn', 'daolv', 'master_of', 'disciple_of']);

export const RULES = Object.freeze({
  emDash: /——/gu,
  aiFiller: /(嘴角微微上扬|唇角微微勾起|心湖泛起涟漪|投石入湖|像受惊的小兽|万念俱灰|一股莫名|被一种[^，。！？\n]{1,10}包裹|意识到自己)/gu,
  q1NonTitleNetSlang: /(直球|病娇|反差萌|傲娇|内卷|摆拍|打卡|社死|破防(?!线)|躺平|光速|心巴|令人动容)/gu,
  q2PositiveOnlyObsession: /执念[^。！？\n]{0,24}(皆为善|必向善|归于大爱|本性向善|皆是温情|必归温善|绝无恶念|万情皆暖)/gu,
  q3DemonicExcusePatch: /(护猎场|保税源)/gu,
  q3MoWhitewashTerms: /(不得已而为之|自有苦衷|实乃苦衷|本性不坏|嘴硬心软|刀子嘴豆腐心|铁汉柔情|其实并不坏|实则心善|本心向善|暗中护民|默默守护凡人|为苍生甘背恶名|其实心怀慈悲)/gu,
  q3MoSanitized: /(收孤寮|大雪融路义举|融路义举|孤星融路|孤星魔宗融路|暖火避风客栈|魔道四擘护世血誓|孤星魔宗[^。！？\n]{0,18}(收孤|善堂|义诊|义举)|赤霄魔殿[^。！？\n]{0,18}(育孤规|善堂|义诊|义举)|血河[^。！？\n]{0,18}(善堂|义诊|收孤)|绝不伤无辜|爱憎如火而不伤无辜|断戟先贤堂|赤霄先贤堂|野行社从不以此牟利)/gu,
  q4ZhengMoUnity: /(正魔一体|正魔同源|正魔圆融|正魔互补|正魔并炉|正魔合演|正魔一家|正魔殊途同归|正魔共话平生|正魔相惜|正魔共治|魔道亦是正道|正魔同祭|正魔哨兵|正魔和解宴|正魔海陆同席|(?<!绝无|绝非|从无|全无|并无|半分|什么|无|非)正魔同席|(?<!绝无|绝非|从无|全无|并无|半分|什么|无|非)正魔共饮|(?<!绝无|绝非|从无|全无|并无|半分|什么|无|非)正魔换盏|(?<!绝无|绝非|从无|全无|并无|半分|什么|无|非|沿称此景为「|与)正魔共守)/gu,
  q5ZeroStakesNanny: /(前六境[^。！？\n]{0,18}(温和缓退|绝不损根基|不损道基|无大碍)|温和缓退|绝不损根基|不伤道基寿元|绝不伤人|寒意绝不伤生|寒不伤生|无生死之忧|被灵潮温和送返|陪饮热茶再启程|巡天微服使|巡天微服|微服使|微服兜底|青衫微服客|照心镜[^。！？\n]{0,24}(共情|度化|赎罪|感化|慈悲法度)|照心镜慈悲法度)/gu,
  q5NonTitleNannyEcho: /(微服玉杓)/gu,
});

export const WARMTH_SIGNALS_RE = /(温情|温暖|温柔|热茶|姜茶|热汤|姜汤|热粥|暖炉|暖炕|炭火|添炭|善意|善良|热心|仁厚|慈爱|和蔼|和气|宽厚|厚道|实诚|古道热肠|照拂|济急|施药|施茶|借宿|留宿|免费|无偿|分文不取|不收半文|不取分文|不收铜板|白添|白送|白尝|白喝|相赠|赠与|饶送|帮衬|顺手替|笑意|笑眯眯|眉眼含笑|体贴|烟火|热络)/gu;

const B20_REQUIRED_PATTERNS = [
  { label: '【一 · ...】', re: /【一\s*·/u },
  { label: '【二 · ...】', re: /【二\s*·/u },
  { label: '【三 · ...】', re: /【三\s*·/u },
  { label: '【四 · ...】', re: /【四\s*·/u },
];

const B21_REQUIRED_HEADERS = [
  '【功能定位】',
  '【基础信息与外貌特征】',
  '【性格核心与行为模式】',
  '【与游历者的互动画面】',
  '【语言特征与参考语料】',
];

export function auditTextBlock(text, opts = {}) {
  const { isMo = false, checkDialogueParens = false, checkNonTitleEcho = true, checkNonTitleSlang = false } = opts;
  const findings = [];
  const check = (gate, rule, re, severity = 'error') => {
    const matches = [...text.matchAll(re)];
    for (const m of matches) {
      const idx = m.index ?? 0;
      const excerpt = text.slice(Math.max(0, idx - 22), Math.min(text.length, idx + m[0].length + 22)).replace(/\s+/gu, ' ');
      findings.push({ gate, rule, severity, match: m[0], excerpt });
    }
  };

  check('Q1', 'em_dash', RULES.emDash, 'error');
  check('Q1', 'ai_filler', RULES.aiFiller, 'warn');
  if (checkNonTitleSlang) {
    check('Q1', 'net_slang_cliche', RULES.q1NonTitleNetSlang, 'error');
  }
  check('Q2', 'positive_only_obsession', RULES.q2PositiveOnlyObsession, 'error');
  check('Q3', 'demonic_excuse_patch', RULES.q3DemonicExcusePatch, 'error');
  check('Q3', 'mo_sanitized', RULES.q3MoSanitized, 'error');
  check('Q4', 'zhengmo_unity', RULES.q4ZhengMoUnity, 'error');
  check('Q5', 'zero_stakes_nanny', RULES.q5ZeroStakesNanny, 'error');
  if (checkNonTitleEcho) {
    check('Q5', 'nanny_relic_echo', RULES.q5NonTitleNannyEcho, 'error');
  }

  if (isMo) {
    check('Q3', 'mo_whitewash_motive', RULES.q3MoWhitewashTerms, 'error');
  }

  if (checkDialogueParens) {
    const lines = text.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^[「“].*[」”]$/.test(trimmed) && /[（(][^）)]{2,}[）)]/.test(trimmed)) {
        findings.push({ gate: 'Q1', rule: 'dialogue_parenthetical', severity: 'error', match: trimmed.slice(0, 40), excerpt: trimmed.slice(0, 80) });
      }
    }
  }

  return findings;
}

export function auditEntry(entry, batchCode = '') {
  const isMo = entry.alignment === 'mo' || /孤星魔宗|赤霄魔殿|幽月魔阁|红莲无羁谷|魔道四擘|血河/.test(entry.title ?? '');
  const bodyFields = [
    entry.summary_compact ?? '',
    entry.content_core ?? '',
    entry.content_secret ?? '',
    JSON.stringify(entry.body_json ?? {}),
  ];
  const combined = [entry.title ?? '', ...bodyFields].join('\n');
  const findings = auditTextBlock(combined, { isMo, checkDialogueParens: batchCode === 'B20' || batchCode === 'B21', checkNonTitleEcho: false, checkNonTitleSlang: false });
  const bodyCombined = bodyFields.join('\n');
  for (const m of bodyCombined.matchAll(RULES.q5NonTitleNannyEcho)) {
    const idx = m.index ?? 0;
    const excerpt = bodyCombined.slice(Math.max(0, idx - 22), Math.min(bodyCombined.length, idx + m[0].length + 22)).replace(/\s+/gu, ' ');
    findings.push({ gate: 'Q5', rule: 'nanny_relic_echo', severity: 'error', match: m[0], excerpt });
  }
  for (const m of bodyCombined.matchAll(RULES.q1NonTitleNetSlang)) {
    const idx = m.index ?? 0;
    const excerpt = bodyCombined.slice(Math.max(0, idx - 22), Math.min(bodyCombined.length, idx + m[0].length + 22)).replace(/\s+/gu, ' ');
    findings.push({ gate: 'Q1', rule: 'net_slang_cliche', severity: 'error', match: m[0], excerpt });
  }

  if (Array.isArray(entry.body_json?.voice)) {
    for (const line of entry.body_json.voice) {
      if (typeof line === 'string' && /[（(][^）)]{2,}[）)]/.test(line)) {
        findings.push({ gate: 'Q1', rule: 'voice_parenthetical', severity: 'error', match: line.slice(0, 40), excerpt: line.slice(0, 80) });
      }
    }
  } else if (typeof entry.body_json?.voice === 'string' && /[（(][^）)]{2,}[）)]/.test(entry.body_json.voice)) {
    findings.push({ gate: 'Q1', rule: 'voice_parenthetical', severity: 'error', match: entry.body_json.voice.slice(0, 40), excerpt: entry.body_json.voice.slice(0, 80) });
  }

  const core = entry.content_core ?? '';
  if (batchCode === 'B20') {
    for (const p of B20_REQUIRED_PATTERNS) {
      if (!p.re.test(core)) {
        findings.push({ gate: 'Q6', rule: 'b20_missing_section', severity: 'error', match: p.label, excerpt: `Missing ${p.label}` });
      }
    }
  } else if (batchCode === 'B21') {
    for (const h of B21_REQUIRED_HEADERS) {
      if (!core.includes(h)) {
        findings.push({ gate: 'Q6', rule: 'b21_missing_module', severity: 'error', match: h, excerpt: `Missing ${h}` });
      }
    }
  }

  return findings;
}

export function countWarmthSignals(text) {
  return (text.match(WARMTH_SIGNALS_RE) || []).length;
}

export function checkFactionAlignment(entry, factionAlignmentById) {
  const fid = entry?.faction_id;
  if (!fid || typeof fid !== 'string') return [];
  if (FACTION_ALIGNMENT_ALLOWLIST.has(`${entry.id}->${fid}`)) return [];
  const facAlign = factionAlignmentById.get(fid);
  if (!facAlign) return [];
  const align = entry.alignment;
  const oppositeZhengMo = (align === 'zheng' && facAlign === 'mo') || (align === 'mo' && facAlign === 'zheng');
  const divineInMo = (align === 'tianting' || align === 'difu') && facAlign === 'mo';
  if (oppositeZhengMo || divineInMo) {
    return [{
      gate: 'Q7',
      rule: 'faction_alignment_contradiction',
      severity: 'error',
      match: `${align}->${fid}(${facAlign})`,
      excerpt: `${entry.id} (${entry.title ?? ''}) alignment=${align} points to ${fid} (alignment=${facAlign})`,
    }];
  }
  return [];
}

export function checkCrossAlignmentBond(rel, entryAlignmentById) {
  if (!rel || !CROSS_ALIGNMENT_BOND_PREDS.has(rel.rel)) return [];
  if (CROSS_ALIGNMENT_BOND_ALLOWLIST.has(`${rel.src}->${rel.dst}:${rel.rel}`)) return [];
  const srcAlign = entryAlignmentById.get(rel.src);
  const dstAlign = entryAlignmentById.get(rel.dst);
  if (!srcAlign || !dstAlign) return [];
  if ((srcAlign === 'mo') !== (dstAlign === 'mo')) {
    return [{
      gate: 'Q7',
      rule: 'cross_alignment_bond_contradiction',
      severity: 'error',
      match: `${rel.src}(${srcAlign})-[${rel.rel}]->${rel.dst}(${dstAlign})`,
      excerpt: `${rel.src}(${srcAlign}) -[${rel.rel}]-> ${rel.dst}(${dstAlign}): ${String(rel.note ?? '').slice(0, 60)}`,
    }];
  }
  return [];
}

function runCli() {
  const args = new Set(process.argv.slice(2));
  const jsonMode = args.has('--json');
  const canonOnly = args.has('--canon');
  const packsOnly = args.has('--packs');
  const allMode = args.has('--all') || (!canonOnly && !packsOnly);

  const report = {
    ok: true,
    scanned: 0,
    errors: 0,
    warns: 0,
    byGate: { Q1: { e: 0, w: 0 }, Q2: { e: 0, w: 0 }, Q3: { e: 0, w: 0 }, Q4: { e: 0, w: 0 }, Q5: { e: 0, w: 0 }, Q6: { e: 0, w: 0 }, Q7: { e: 0, w: 0 } },
    samples: [],
  };

  const record = (source, list) => {
    report.scanned++;
    for (const f of list) {
      if (f.severity === 'error') {
        report.errors++;
        report.byGate[f.gate].e++;
      } else {
        report.warns++;
        report.byGate[f.gate].w++;
      }
      if (report.samples.length < 40) report.samples.push({ source, ...f });
    }
  };

  if (allMode || canonOnly) {
    const canonDir = join(ROOT_DIR, '世界观正典');
    for (const file of readdirSync(canonDir).filter((f) => f.endsWith('.md')).sort()) {
      const txt = readFileSync(join(canonDir, file), 'utf8');
      record(`canon:${file}`, auditTextBlock(txt, { isMo: false }));
    }
    const z1 = join(ROOT_DIR, 'content', 'z1-core.md');
    if (existsSync(z1)) record('content:z1-core.md', auditTextBlock(readFileSync(z1, 'utf8'), { isMo: false }));
  }

  if (allMode || packsOnly) {
    const crisesDir = join(ROOT_DIR, 'content', 'crisis-pools');
    if (existsSync(crisesDir)) {
      for (const file of ['periodic.json', 'irregular.json']) {
        const p = join(crisesDir, file);
        if (!existsSync(p)) continue;
        const arr = JSON.parse(readFileSync(p, 'utf8'));
        for (const item of arr) {
          record(`crisis:${file}:${item.id}`, auditTextBlock(JSON.stringify(item), { isMo: false }));
        }
      }
    }
    const packRoot = join(ROOT_DIR, 'content', 'lore-packs');
    const packDirs = readdirSync(packRoot).filter((d) => /^B\d+/u.test(d)).sort();
    const moEntryIds = new Set();
    const factionAlignmentById = new Map(Object.entries(CANON_FACTION_ALIGNMENTS));
    const entryAlignmentById = new Map();
    for (const dir of packDirs) {
      const p = join(packRoot, dir, 'bundle.json');
      if (!existsSync(p)) continue;
      const bundle = JSON.parse(readFileSync(p, 'utf8'));
      for (const entry of bundle.entries ?? []) {
        if (typeof entry.alignment === 'string') entryAlignmentById.set(entry.id, entry.alignment);
        if (entry.alignment === 'mo' || /孤星魔宗|赤霄魔殿|幽月魔阁|红莲无羁谷|魔道四擘|血河/.test(entry.title ?? '')) {
          moEntryIds.add(entry.id);
        }
        if (dir.startsWith('B11') && typeof entry.alignment === 'string') {
          factionAlignmentById.set(entry.id, entry.alignment);
        }
      }
    }
    for (const dir of packDirs) {
      const p = join(packRoot, dir, 'bundle.json');
      if (!existsSync(p)) continue;
      const code = dir.slice(0, 3);
      const bundle = JSON.parse(readFileSync(p, 'utf8'));
      for (const entry of bundle.entries ?? []) {
        const findings = [
          ...auditEntry(entry, code),
          ...checkFactionAlignment(entry, factionAlignmentById),
        ];
        record(`${code}:${entry.id}`, findings);
      }
      for (const rel of bundle.lore_relations ?? []) {
        const note = rel?.note ?? '';
        const bondFindings = checkCrossAlignmentBond(rel, entryAlignmentById);
        if (!note && !bondFindings.length) continue;
        const isMo = moEntryIds.has(rel.src) || moEntryIds.has(rel.dst);
        const textFindings = note ? auditTextBlock(note, { isMo, checkNonTitleSlang: true }) : [];
        record(`${code}:rel:${rel.src}->${rel.dst}:${rel.rel}`, [...textFindings, ...bondFindings]);
      }
      for (let i = 0; i < (bundle.canon_facts ?? []).length; i++) {
        const cf = bundle.canon_facts[i];
        const txt = `${cf?.subject ?? ''} ${cf?.predicate ?? ''} ${cf?.object ?? ''}`.trim();
        if (!txt) continue;
        const isMo = moEntryIds.has(cf.entry_id) || /孤星魔宗|赤霄魔殿|幽月魔阁|红莲无羁谷|魔道四擘|血河/.test(txt);
        const cfFindings = auditTextBlock(txt, { isMo, checkNonTitleEcho: false, checkNonTitleSlang: false });
        const po = `${cf?.predicate ?? ''} ${cf?.object ?? ''}`;
        for (const m of po.matchAll(RULES.q5NonTitleNannyEcho)) {
          const idx = m.index ?? 0;
          const excerpt = po.slice(Math.max(0, idx - 22), Math.min(po.length, idx + m[0].length + 22)).replace(/\s+/gu, ' ');
          cfFindings.push({ gate: 'Q5', rule: 'nanny_relic_echo', severity: 'error', match: m[0], excerpt });
        }
        for (const m of po.matchAll(RULES.q1NonTitleNetSlang)) {
          const idx = m.index ?? 0;
          const excerpt = po.slice(Math.max(0, idx - 22), Math.min(po.length, idx + m[0].length + 22)).replace(/\s+/gu, ' ');
          cfFindings.push({ gate: 'Q1', rule: 'net_slang_cliche', severity: 'error', match: m[0], excerpt });
        }
        record(`${code}:fact:${cf.entry_id}#${i}`, cfFindings);
      }
    }
  }

  report.ok = report.errors === 0 && (!args.has('--fail-on-warn') || report.warns === 0);

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`V4-Balanced Quality Gate: scanned=${report.scanned} errors=${report.errors} warns=${report.warns} -> ${report.ok ? 'PASS' : 'FAIL'}`);
    for (const [g, c] of Object.entries(report.byGate)) {
      console.log(`  [${g}] errors=${c.e} warns=${c.w}`);
    }
  }
  process.exit(report.ok ? 0 : 1);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  runCli();
}
