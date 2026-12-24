#!/usr/bin/env node
// V4 deterministic prose, anti-whitewash & 6-component / npc.md quality gate.
// Read-only: never modifies lore packs, canon files, crisis pools, or databases.
// Usage: node --disable-warning=ExperimentalWarning scripts/check_v4_quality.mjs
//   [--all] [--packs | --batches B01,B20 | --shard <path>] [--canon] [--crises] [--z1]
//   [--strict] [--fail-on-warn] [--json] [--max-findings <N>]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePersona } from '../apps/server/src/domain/lore/read/persona-slicer.ts';

const BATCH_CODES = Array.from({ length: 24 }, (_, i) => 'B' + String(i + 1).padStart(2, '0'));

// Regexes calibrated against 内容创作与词条写作规范.md, tavern-cards/rules-check.md,
// tests/v3-year-summary-crisis.test.ts, and V4 Contract (#18/#25/#26).
export const RULES = Object.freeze({
  // Q1: Em-dash (use unicode escapes so the scanner file itself stays em-dash free).
  emDash: /\u2014\u2014|[\u4e00-\u9fff]--[\u4e00-\u9fff]/gu,
  // Q2: Hard AI clichés, generic beauty clichés, meta-narration, soft contrastive phrasing.
  aiHard: /似乎|仿佛|宛如|如同|几乎|进行|加以|予以|嘴角微微上扬|眼中闪过|心湖泛起涟漪|投石入湖|像小兽|万念俱灰|一股莫名|被一种[^，。；\n]{0,12}包裹|感到一阵|意识到自己|不禁|不由得/gu,
  beautyCliche: /倾国倾城|绝世容颜|盛世美颜|绝美无双|倾城之姿|冰肌玉骨|肌肤胜雪|完美无瑕|人间绝色|国色天香|天姿国色|沉鱼落雁|闭月羞花|风华绝代|美得不可方物|俊美无俦/gu,
  metaNarration: /本条目|玩家可以在此|设计意图|AI\s*写作要点|本卡独家|本卡专属|戏剧用途/gu,
  aiSoft: /近似|(?:并非|不是)[^，。；\n]{1,12}而是/gu,
  // Q3: Pure dialogue contamination (parenthetical stage directions or inline action markers).
  dialogueParen: /[（(][^）)\n]{1,40}[）)]/u,
  dialogueStageDir: /\*[^*\n]{1,30}\*|[」』”]\s*(?:说道?|笑道|轻声道|冷笑道|皱眉|低声道?|叹道|喃喃道?)/u,
  // Q4: V4 worldview regression scanners.
  v4V1Dogma: /正魔圆融|正魔一体|正魔同源|正魔无别|正魔互为归途|正魔共照|万情同源|浩瀚人间大爱|魔道总纲与铁血护短底线|铁血护短|护短底线|温和缓退律?|绝不暴毙|绝不强轰经脉|慈悲正法|微笑隐退法则|寂潮绝不侵扰|外围绝不设绝命杀阵|不设绝命杀阵|点到为止[^，。；\n]{0,8}魔道|魔道[^，。；\n]{0,8}点到为止/gu,
  v4AbolitionPrefix: /(?:绝无|严禁|废除|摒弃|屏绝|摒绝|杜绝|不再|绝不|并非|绝非|驳斥|破除|不写|禁用)(?:[「『“”」、，\s\u4e00-\u9fff]{0,14})?$/u,
  v4VillainWhitewash: /不伤无辜|从不伤及无辜|绝不伤无辜|绝不滥杀|其实内心深处|内心深处仍|本性不坏|本性纯良|刀子嘴豆腐心|嘴硬心软|只是为了守护|被逼无奈|实则心软|迫不得已才|另有苦衷|其实也是可怜|护猎场|保税源/gu,
  v4RighteousSafeVow: /^(?:不伤无辜|从不伤及无辜|绝不伤无辜|绝不滥杀)$/u,
  v4PositivizedCostless: /人间大爱|皆是人间情|天人同春|唯重赤诚大爱|以道果回哺苍生|无条件守护|绝不损根基|不损根基道寿|毫无代价|相视大笑[^，。；\n]{0,8}和解|护佑而不兼并/gu,
  v4MoBenevolentTenderness: /(?:善良|慈悲|心软|救下凡人|护着凡人|默默资助|不忍心|怜悯弱者)/gu,
  v4MoNegationPrefix: /(?:绝不|从不|非为|绝无|不会|不肯|不曾|不再|并非|绝非|毫无|并无|无半[点分毫]|不留半[分毫]|不对[^，。；\n]{0,12}|没(?:有)?半[点分毫])$/u,
  // Q4e: V3 tsundere-snack villain tenderness formulas (#26).
  v4MoTsundereWeidu: /绝无(?:慈悲|仁慈)[，,、；]?\s*唯(?:独|有|在|对)|(?:无半[点分毫]|毫无)(?:慈悲|仁慈|怜悯|同情)[^，。；\n]{0,8}[，,、；]?\s*唯(?:独|有|在|对)|(?:不对|从不|绝不)[^，。；\n]{0,18}(?:慈悲|怜悯|同情|心软)[，,、；]?\s*唯(?:独|有|在|对)|(?:外人皆惧|外人只见|外头人见人怕|人前[^，。；\n]{2,14})[，,、；]?\s*唯独/gu,
  v4MoFoodOffering: /麦芽糖|蜜渍|沙枣|脆红枣|脆枣|热粥|姜汤|热汤|羊肋汤|甜馕|烤饼|桂花糕|点心|糖块|糖葫芦|暖手匣|捂热|讨半柱香体温|递进[^，。；\n]{0,8}取暖|盛好热|多塞热汤|烤江鲈|羊肋排|讨揉药酒|靠进[^，。；\n]{0,8}取暖|靠在[^，。；\n]{0,8}肩窝/gu,
  v4MoFoodProp: /茶|汤|粥|饼|糖|梅|枣|糕|饭|馍|烤肉|羊肉|烈烧|老窖/gu,
  v4MoKeepsakeBox: /(?:暗格|密室|木匣|最里层)[^，。；\n]{0,24}(?:藏着|锁着|缝着|收着)/gu,
  // Q5: B20 6-component headings & Ch.3/Ch.4 rules.
  b20Ch1: /^【一\s*[·・]\s*角色基础信息】$/u,
  b20Ch2: /^【二\s*[·・]\s*性格调色盘与多阶段演化】$/u,
  b20Ch3: /^【三\s*[·・]\s*人物三面性】$/u,
  b20Ch4: /^【四\s*[·・]\s*二次解释(?:（对角色的理解与思考）)?】$/u,
  b20Ch3Why: /因为|本质上|其实|内心/gu,
  b20Ch4Summary: /(?:^|\n)\s*(?:[-*]\s+|#{1,6}\s+)?(?:\*\*)?(?:性格调色盘)?总结(?:[：:\n]|$)/u,
  b20Ch4FirstPerson: /(?:^|[：:。；，\n])\s*我(?:就|从来|不过|其实|只是|宁可|偏要|追她|追他|从不|最看不得)/u,
  b20Ch4Negation: /不是|绝非|并非|误解|不同于|而非|不等同于/u,
  pureDialogueLine: /^\s*(?:[-*]\s+)?[「『“].+[」』”]\s*$/u,
  // Q6: B21 npc.md leaks.
  b21B20Leak: /【二\s*[·・]\s*性格调色盘|【三\s*[·・]\s*人物三面性|【四\s*[·・]\s*二次解释/u,
});

const charLen = (text) => [...text].length;

function excerptAround(text, index, matchLen, radius = 18) {
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + matchLen + radius);
  return text.slice(start, end).replace(/\s+/gu, ' ').trim();
}

export function parseBatchSelection(raw) {
  if (!raw || !raw.trim()) throw new Error('--batches requires at least one batch code (e.g. B01,B20)');
  const selected = new Set();
  for (const token of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const range = /^B(\d{2})(?:\.\.|-|–)B?(\d{2})$/u.exec(token);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (from < 1 || to > 24 || from > to) throw new Error('Invalid batch range: ' + token);
      for (let n = from; n <= to; n++) selected.add('B' + String(n).padStart(2, '0'));
      continue;
    }
    if (!BATCH_CODES.includes(token)) throw new Error('Invalid batch code: ' + token);
    selected.add(token);
  }
  if (!selected.size) throw new Error('--batches resolved to empty selection');
  return BATCH_CODES.filter((code) => selected.has(code));
}

export function parseArgs(argv) {
  const opts = {
    all: false,
    packs: false,
    batches: null,
    shard: null,
    canon: false,
    crises: false,
    z1: false,
    packRoot: 'content/lore-packs',
    canonRoot: '世界观正典',
    crisisRoot: 'content/crisis-pools',
    z1File: 'content/z1-core.md',
    strict: false,
    failOnWarn: false,
    json: false,
    maxFindings: 100,
    help: false,
  };
  const takeValue = (flag, idx) => {
    const val = argv[idx];
    if (!val || val.startsWith('--')) throw new Error(flag + ' requires a value');
    return val;
  };
  const startIndex = argv[0] === '--' ? 1 : 0;
  for (let i = startIndex; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--all') opts.all = true;
    else if (arg === '--packs') opts.packs = true;
    else if (arg === '--canon') opts.canon = true;
    else if (arg === '--crises') opts.crises = true;
    else if (arg === '--z1') opts.z1 = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--fail-on-warn') opts.failOnWarn = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--batches' || arg === '--batch') opts.batches = parseBatchSelection(takeValue(arg, ++i));
    else if (arg.startsWith('--batches=')) opts.batches = parseBatchSelection(arg.slice('--batches='.length));
    else if (arg.startsWith('--batch=')) opts.batches = parseBatchSelection(arg.slice('--batch='.length));
    else if (arg === '--shard') opts.shard = takeValue('--shard', ++i);
    else if (arg.startsWith('--shard=')) opts.shard = arg.slice('--shard='.length);
    else if (arg === '--pack-root') opts.packRoot = takeValue('--pack-root', ++i);
    else if (arg.startsWith('--pack-root=')) opts.packRoot = arg.slice('--pack-root='.length);
    else if (arg === '--canon-root') opts.canonRoot = takeValue('--canon-root', ++i);
    else if (arg.startsWith('--canon-root=')) opts.canonRoot = arg.slice('--canon-root='.length);
    else if (arg === '--crisis-root') opts.crisisRoot = takeValue('--crisis-root', ++i);
    else if (arg.startsWith('--crisis-root=')) opts.crisisRoot = arg.slice('--crisis-root='.length);
    else if (arg === '--z1-file') opts.z1File = takeValue('--z1-file', ++i);
    else if (arg.startsWith('--z1-file=')) opts.z1File = arg.slice('--z1-file='.length);
    else if (arg === '--max-findings') opts.maxFindings = Number(takeValue('--max-findings', ++i));
    else if (arg.startsWith('--max-findings=')) opts.maxFindings = Number(arg.slice('--max-findings='.length));
    else throw new Error('Unknown argument: ' + arg);
  }
  if (!Number.isInteger(opts.maxFindings) || opts.maxFindings < 0) {
    throw new Error('--max-findings must be a non-negative integer');
  }
  const hasExplicit = opts.all || opts.packs || opts.batches !== null || opts.shard !== null || opts.canon || opts.crises || opts.z1;
  if (!hasExplicit || opts.all) {
    opts.packs = true;
    opts.canon = true;
    opts.crises = true;
    opts.z1 = true;
  }
  return opts;
}

function makeCollector(maxPerModule) {
  const modules = {
    Q1: { errors: 0, warns: 0, byRule: {}, findings: [] },
    Q2: { errors: 0, warns: 0, byRule: {}, findings: [] },
    Q3: { errors: 0, warns: 0, byRule: {}, findings: [] },
    Q4: { errors: 0, warns: 0, byRule: {}, findings: [] },
    Q5: { errors: 0, warns: 0, byRule: {}, findings: [] },
    Q6: { errors: 0, warns: 0, byRule: {}, findings: [] },
  };
  let errorCount = 0;
  let warnCount = 0;
  const byBatch = {};
  const byTarget = {};

  function add(module, rule, severity, meta, excerpt) {
    const mod = modules[module];
    if (severity === 'error') { mod.errors++; errorCount++; }
    else { mod.warns++; warnCount++; }
    mod.byRule[rule] = (mod.byRule[rule] ?? 0) + 1;

    const targetKey = meta.target;
    byTarget[targetKey] ??= { errors: 0, warns: 0 };
    byTarget[targetKey][severity === 'error' ? 'errors' : 'warns']++;

    if (meta.batch) {
      byBatch[meta.batch] ??= { errors: 0, warns: 0 };
      byBatch[meta.batch][severity === 'error' ? 'errors' : 'warns']++;
    }

    if (maxPerModule === 0 || mod.findings.length < maxPerModule) {
      mod.findings.push({
        module,
        rule,
        severity,
        target: meta.target,
        batch: meta.batch ?? null,
        shard: meta.shard ?? null,
        entryId: meta.entryId ?? null,
        field: meta.field ?? null,
        ...(meta.line !== undefined ? { line: meta.line } : {}),
        ...(meta.term !== undefined ? { term: meta.term } : {}),
        excerpt,
      });
    }
  }

  return {
    add,
    snapshot(checkedTargets, totalScanned) {
      return {
        ok: errorCount === 0,
        checkedTargets,
        summary: {
          totalScanned,
          errorCount,
          warnCount,
          byTarget,
          byBatch,
          byModule: Object.fromEntries(Object.entries(modules).map(([k, v]) => [k, {
            errors: v.errors,
            warns: v.warns,
            byRule: v.byRule,
            shownFindings: v.findings.length,
            totalFindings: v.errors + v.warns,
          }])),
        },
        findings: Object.values(modules).flatMap((m) => m.findings),
      };
    },
  };
}

function scanRegex(text, regex, onHit) {
  regex.lastIndex = 0;
  let m;
  while ((m = regex.exec(text)) !== null) {
    if (!m[0]) break;
    onHit(m[0], m.index);
  }
}

function *walkStrings(value, prefix) {
  if (typeof value === 'string') yield { field: prefix, text: value };
  else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) yield* walkStrings(value[i], prefix + '.' + i);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) yield* walkStrings(v, prefix + '.' + k);
  }
}

function scanProseText(collector, text, meta, context = {}) {
  if (!text) return;
  // Q1: Em-dash.
  scanRegex(text, RULES.emDash, (term, idx) => {
    collector.add('Q1', 'Q1.em_dash', 'error', { ...meta, term }, excerptAround(text, idx, term.length));
  });
  // Q2: Hard AI clichés, generic beauty, meta-narration.
  scanRegex(text, RULES.aiHard, (term, idx) => {
    collector.add('Q2', 'Q2.ai_cliche', 'error', { ...meta, term }, excerptAround(text, idx, term.length));
  });
  scanRegex(text, RULES.beautyCliche, (term, idx) => {
    collector.add('Q2', 'Q2.beauty_cliche', 'error', { ...meta, term }, excerptAround(text, idx, term.length));
  });
  scanRegex(text, RULES.metaNarration, (term, idx) => {
    collector.add('Q2', 'Q2.meta_narration', 'error', { ...meta, term }, excerptAround(text, idx, term.length));
  });
  if (!context.skipAiSoft) {
    scanRegex(text, RULES.aiSoft, (term, idx) => {
      collector.add('Q2', 'Q2.ai_soft', 'warn', { ...meta, term }, excerptAround(text, idx, term.length));
    });
  }
  // Q4a: V1/V2 dogma (skip explicit doctrinal abolition such as 绝无「正魔一体」).
  const v1Severity = context.isSurfaceRumor ? 'warn' : 'error';
  scanRegex(text, RULES.v4V1Dogma, (term, idx) => {
    const prefix = text.slice(Math.max(0, idx - 18), idx);
    if (RULES.v4AbolitionPrefix.test(prefix)) return;
    collector.add('Q4', 'Q4a.v1_dogma', v1Severity, { ...meta, term }, excerptAround(text, idx, term.length));
  });
  // Q4b: Villain whitewashing.
  scanRegex(text, RULES.v4VillainWhitewash, (term, idx) => {
    if (context.isRighteous && RULES.v4RighteousSafeVow.test(term)) return;
    if (context.isSurfaceRumor) {
      collector.add('Q4', 'Q4b.villain_whitewash', 'warn', { ...meta, term }, excerptAround(text, idx, term.length));
      return;
    }
    const sev = (context.isDemonic || context.strictWorldview) ? 'error' : 'warn';
    collector.add('Q4', 'Q4b.villain_whitewash', sev, { ...meta, term }, excerptAround(text, idx, term.length));
  });
  // Q4c: Positivized obsession / costless conflict.
  const posSeverity = context.isSurfaceRumor ? 'warn' : (context.strictPositivized ? 'error' : 'warn');
  scanRegex(text, RULES.v4PositivizedCostless, (term, idx) => {
    const prefix = text.slice(Math.max(0, idx - 18), idx);
    if (RULES.v4AbolitionPrefix.test(prefix)) return;
    collector.add('Q4', 'Q4c.positivized_costless', posSeverity, { ...meta, term }, excerptAround(text, idx, term.length));
  });
}

function checkDialogueLine(collector, line, meta) {
  if (RULES.dialogueParen.test(line)) {
    collector.add('Q3', 'Q3.dialogue_paren', 'error', meta, line.trim().slice(0, 80));
  }
  if (RULES.dialogueStageDir.test(line)) {
    collector.add('Q3', 'Q3.dialogue_stage_dir', 'error', meta, line.trim().slice(0, 80));
  }
}

function checkB20Entry(collector, entry, baseMeta, isDemonic) {
  const core = entry.content_core ?? '';
  const body = entry.body_json ?? {};
  const meta = { ...baseMeta, field: 'content_core' };

  if (charLen(core) < 1800) {
    collector.add('Q5', 'Q5.b20_short_core', 'error', meta, `content_core length=${charLen(core)} < 1800`);
  }
  const parsed = parsePersona('npc_core', core);
  if (parsed.kind !== 'core') {
    collector.add('Q5', 'Q5.b20_parse_failed', 'error', meta, 'parsePersona(npc_core) fell back to fallbackWhole');
  } else {
    const chLines = parsed.chapters.map((sp) => core.slice(sp.start, sp.end).split('\n')[0].trim().replace(/^(?:[-*]\s+|#{1,6}\s+)/u, '').replace(/^\*\*(.*)\*\*$/u, '$1'));
    if (!RULES.b20Ch1.test(chLines[0] ?? '')) {
      collector.add('Q5', 'Q5.b20_ch123_heading_drift', 'warn', meta, `Ch1 heading: ${chLines[0]}`);
    }
    if (!RULES.b20Ch2.test(chLines[1] ?? '')) {
      collector.add('Q5', 'Q5.b20_ch123_heading_drift', 'warn', meta, `Ch2 heading: ${chLines[1]}`);
    }
    if (!RULES.b20Ch3.test(chLines[2] ?? '')) {
      collector.add('Q5', 'Q5.b20_ch123_heading_drift', 'warn', meta, `Ch3 heading: ${chLines[2]}`);
    }
    if (!RULES.b20Ch4.test(chLines[3] ?? '')) {
      collector.add('Q5', 'Q5.b20_ch4_heading_drift', 'error', meta, `Ch4 heading: ${chLines[3]}`);
    }

    if (parsed.facets.length !== 3) {
      collector.add('Q5', 'Q5.b20_facet_count', 'error', meta, `facets=${parsed.facets.length} (expected 3)`);
    }
    const dialogueSpans = [];
    for (const [fi, facet] of parsed.facets.entries()) {
      const missing = [];
      if (!facet.trigger) missing.push('触发条件');
      if (!facet.energy) missing.push('能量状态');
      if (!facet.body) missing.push('身体行为模式');
      if (!facet.purpose) missing.push('功能');
      if (missing.length) {
        collector.add('Q5', 'Q5.b20_facet_incomplete', 'error', meta, `facet ${fi + 1} missing: ${missing.join(',')}`);
      }
      if (facet.dialogue.length < 5 || facet.dialogue.length > 8) {
        collector.add('Q5', 'Q5.b20_dialogue_count', 'error', meta, `facet ${fi + 1} dialogue lines=${facet.dialogue.length} (expected 5–8)`);
      }
      for (const dSpan of facet.dialogue) {
        dialogueSpans.push(dSpan);
        checkDialogueLine(collector, core.slice(dSpan.start, dSpan.end), { ...baseMeta, field: `content_core.facet${fi + 1}.dialogue` });
      }
    }
    if (parsed.transitions.length < 2) {
      collector.add('Q5', 'Q5.b20_transitions_incomplete', 'error', meta, `transitions=${parsed.transitions.length} (< 2)`);
    }
    if (parsed.leakage.length < 2) {
      collector.add('Q5', 'Q5.b20_leakage_incomplete', 'error', meta, `leakage=${parsed.leakage.length} (< 2)`);
    }
    if (parsed.guardrails.length < 4) {
      collector.add('Q5', 'Q5.b20_guardrails_incomplete', 'error', meta, `guardrails=${parsed.guardrails.length} (< 4)`);
    }

    // Q5 Ch.3 no-"why" check strictly excluding pure dialogue lines.
    const ch3Start = parsed.chapters[2].start;
    const ch3End = parsed.chapters[2].end;
    const ch3DialogueOffsets = new Set(dialogueSpans.map((sp) => sp.start));
    let cursor = ch3Start;
    for (const rawLine of core.slice(ch3Start, ch3End).split('\n')) {
      const lineStart = cursor;
      cursor += rawLine.length + 1;
      if (ch3DialogueOffsets.has(lineStart) || RULES.pureDialogueLine.test(rawLine)) continue;
      scanRegex(rawLine, RULES.b20Ch3Why, (term, idx) => {
        collector.add('Q5', 'Q5.b20_ch3_why_leak', 'error', { ...baseMeta, field: 'content_core.ch3', term }, excerptAround(rawLine, idx, term.length));
      });
    }

    // Q5 Ch.4 summary + anti-OOC checks.
    const ch4 = core.slice(parsed.chapters[3].start, parsed.chapters[3].end);
    if (!RULES.b20Ch4Summary.test(ch4)) {
      collector.add('Q5', 'Q5.b20_ch4_missing_summary', 'error', { ...baseMeta, field: 'content_core.ch4' }, 'Ch4 missing 性格调色盘总结 block');
    }
    const ch4Unquoted = ch4.replace(/「[^」\n]*」|『[^』\n]*』|“[^”\n]*”/gu, '');
    const fpMatch = RULES.b20Ch4FirstPerson.exec(ch4Unquoted);
    if (fpMatch) {
      collector.add('Q5', 'Q5.b20_ch4_first_person', 'warn', { ...baseMeta, field: 'content_core.ch4' }, excerptAround(ch4Unquoted, fpMatch.index, fpMatch[0].length));
    }
    if (!RULES.b20Ch4Negation.test(ch4)) {
      collector.add('Q5', 'Q5.b20_ch4_no_negation', 'warn', { ...baseMeta, field: 'content_core.ch4' }, 'Ch4 lacks contrastive anti-OOC negation');
    }
  }

  // Q3/Q5 body_json.voice checks.
  if (!Array.isArray(body.voice) || body.voice.length < 3 || body.voice.length > 5) {
    collector.add('Q5', 'Q5.b20_voice_count', 'error', { ...baseMeta, field: 'body_json.voice' }, `body_json.voice length=${Array.isArray(body.voice) ? body.voice.length : 'missing'}`);
  } else {
    for (const [vi, line] of body.voice.entries()) {
      if (typeof line === 'string') checkDialogueLine(collector, line, { ...baseMeta, field: `body_json.voice.${vi}` });
    }
  }

  // Q4d & Q4e: Demonic tenderness & tsundere-snack formula checks.
  if (isDemonic) {
    const tenderness = typeof body.tenderness === 'string' ? body.tenderness : '';
    scanRegex(tenderness, RULES.v4MoBenevolentTenderness, (term, idx) => {
      const prefix = tenderness.slice(Math.max(0, idx - 16), idx);
      if (RULES.v4MoNegationPrefix.test(prefix)) return;
      collector.add('Q4', 'Q4d.mo_benevolent_tenderness', 'error', { ...baseMeta, field: 'body_json.tenderness', term }, excerptAround(tenderness, idx, term.length));
    });
    scanRegex(tenderness, RULES.v4MoTsundereWeidu, (term, idx) => {
      collector.add('Q4', 'Q4e.mo_tsundere_weidu', 'error', { ...baseMeta, field: 'body_json.tenderness', term }, excerptAround(tenderness, idx, term.length));
    });
    scanRegex(core, RULES.v4MoTsundereWeidu, (term, idx) => {
      collector.add('Q4', 'Q4e.mo_tsundere_weidu', 'error', { ...baseMeta, field: 'content_core', term }, excerptAround(core, idx, term.length));
    });
    let hitFoodOffering = false;
    scanRegex(tenderness, RULES.v4MoFoodOffering, (term, idx) => {
      hitFoodOffering = true;
      collector.add('Q4', 'Q4e.mo_food_offering_tenderness', 'error', { ...baseMeta, field: 'body_json.tenderness', term }, excerptAround(tenderness, idx, term.length));
    });
    if (!hitFoodOffering) {
      scanRegex(tenderness, RULES.v4MoFoodProp, (term, idx) => {
        collector.add('Q4', 'Q4e.mo_food_prop_tenderness', 'warn', { ...baseMeta, field: 'body_json.tenderness', term }, excerptAround(tenderness, idx, term.length));
      });
    }
    scanRegex(tenderness, RULES.v4MoKeepsakeBox, (term, idx) => {
      collector.add('Q4', 'Q4e.mo_keepsake_box_formula', 'warn', { ...baseMeta, field: 'body_json.tenderness', term }, excerptAround(tenderness, idx, term.length));
    });
  }
}

function checkB21Entry(collector, entry, baseMeta, isDemonic) {
  const core = entry.content_core ?? '';
  const body = entry.body_json ?? {};
  const meta = { ...baseMeta, field: 'content_core' };
  const len = charLen(core);

  if (len < 550) {
    collector.add('Q6', 'Q6.b21_short_core', 'error', meta, `content_core length=${len} < 550`);
  } else if (len > 1500) {
    collector.add('Q6', 'Q6.b21_long_core', 'warn', meta, `content_core length=${len} > 1500`);
  }
  if (RULES.b21B20Leak.test(core)) {
    const m = RULES.b21B20Leak.exec(core);
    collector.add('Q6', 'Q6.b21_b20_section_leak', 'error', meta, `B20-only heading in B21: ${m[0]}`);
  }
  const parsed = parsePersona('npc_archetype', core);
  if (parsed.kind !== 'archetype') {
    collector.add('Q6', 'Q6.b21_parse_failed', 'error', meta, 'parsePersona(npc_archetype) failed 5-module check');
  } else {
    if (parsed.dialogue.length < 5 || parsed.dialogue.length > 8) {
      collector.add('Q6', 'Q6.b21_dialogue_count', 'error', meta, `dialogue lines=${parsed.dialogue.length} (expected 5–8)`);
    }
    for (const [di, dSpan] of parsed.dialogue.entries()) {
      checkDialogueLine(collector, core.slice(dSpan.start, dSpan.end), { ...baseMeta, field: `content_core.dialogue.${di}` });
    }
  }
  if (typeof body.voice !== 'string' || !body.voice.trim()) {
    collector.add('Q6', 'Q6.b21_voice_missing', 'error', { ...baseMeta, field: 'body_json.voice' }, 'missing body_json.voice');
  } else {
    checkDialogueLine(collector, body.voice, { ...baseMeta, field: 'body_json.voice' });
  }
  if (isDemonic) {
    scanRegex(core, RULES.v4MoTsundereWeidu, (term, idx) => {
      collector.add('Q4', 'Q4e.mo_tsundere_weidu', 'error', { ...baseMeta, field: 'content_core', term }, excerptAround(core, idx, term.length));
    });
  }
}

function scanPackBundle(collector, bundle, batchCode, shardName) {
  let scanned = 0;
  const entries = Array.isArray(bundle.entries) ? bundle.entries : [];
  for (const entry of entries) {
    if (!entry || typeof entry.id !== 'string') continue;
    scanned++;
    const baseMeta = { target: 'pack', batch: batchCode, shard: shardName, entryId: entry.id };
    const isDemonic = entry.alignment === 'mo' || entry.body_json?.path === 'mo' || /\bv3_/u.test(entry.id);
    const isRighteous = !isDemonic && (entry.alignment === 'zheng' || entry.body_json?.path === 'zheng');
    const isRumor = entry.category === 'rumor_lore' || batchCode === 'B24';
    const strictPositivized = batchCode === 'B01' || batchCode === 'B02' || batchCode === 'B03';

    // For B20, exempt Q2.ai_soft inside Ch.4 (rephrase) per 写作规范.md:108.
    let coreCh13 = entry.content_core ?? '';
    let coreCh4 = '';
    if (batchCode === 'B20' || entry.category === 'npc_core') {
      const parsed = parsePersona('npc_core', coreCh13);
      if (parsed.kind === 'core') {
        const splitAt = parsed.chapters[3].start;
        coreCh4 = coreCh13.slice(splitAt);
        coreCh13 = coreCh13.slice(0, splitAt);
      }
    }

    const publicCtx = { isDemonic, isRighteous, isSurfaceRumor: isRumor, strictPositivized };
    scanProseText(collector, entry.title ?? '', { ...baseMeta, field: 'title' }, publicCtx);
    scanProseText(collector, entry.summary_compact ?? '', { ...baseMeta, field: 'summary_compact' }, publicCtx);
    scanProseText(collector, coreCh13, { ...baseMeta, field: 'content_core' }, publicCtx);
    if (coreCh4) {
      scanProseText(collector, coreCh4, { ...baseMeta, field: 'content_core.ch4' }, { ...publicCtx, skipAiSoft: true });
    }
    for (const { field, text } of walkStrings(entry.body_json, 'body_json')) {
      scanProseText(collector, text, { ...baseMeta, field }, publicCtx);
    }
    if (typeof entry.content_secret === 'string' && entry.content_secret) {
      scanProseText(collector, entry.content_secret, { ...baseMeta, field: 'content_secret' }, {
        isDemonic, isRighteous, isSurfaceRumor: false, strictPositivized,
      });
    }

    if (batchCode === 'B20' || entry.category === 'npc_core') checkB20Entry(collector, entry, baseMeta, isDemonic);
    if (batchCode === 'B21' || entry.category === 'npc_archetype') checkB21Entry(collector, entry, baseMeta, isDemonic);
  }

  for (const [i, rel] of (bundle.lore_relations ?? []).entries()) {
    if (typeof rel?.note === 'string' && rel.note) {
      scanProseText(collector, rel.note, {
        target: 'pack', batch: batchCode, shard: shardName, entryId: rel.src ?? null, field: `lore_relations.${i}.note`,
      }, {});
    }
  }
  for (const [i, fact] of (bundle.canon_facts ?? []).entries()) {
    for (const k of ['subject', 'predicate', 'object']) {
      if (typeof fact?.[k] === 'string' && fact[k]) {
        scanProseText(collector, fact[k], {
          target: 'pack', batch: batchCode, shard: shardName, entryId: fact.entry_id ?? null, field: `canon_facts.${i}.${k}`,
        }, {});
      }
    }
  }
  return scanned;
}

function scanCanonDir(collector, canonRoot) {
  const dir = resolve(canonRoot);
  if (!existsSync(dir)) return 0;
  let scanned = 0;
  const files = readdirSync(dir).filter((f) => /^(?:0[0-9]|1[0-2])_.*\.md$/u.test(f)).sort();
  for (const file of files) {
    scanned++;
    const raw = readFileSync(join(dir, file), 'utf8').replace(/\r\n/gu, '\n');
    const lines = raw.split('\n');
    let inFence = false;
    let currentEntry = file.startsWith('00_') ? 'CANON-PLAN-00' : null;
    let isSurface = false;
    const isPlan = file.startsWith('00_');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*(?:```|~~~)/u.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;

      const h3 = /^###\s+.+\{#(WY-V\d{2}-[A-Z]{3}-\d{3})\}/u.exec(line);
      if (h3) { currentEntry = h3[1]; isSurface = false; }
      const h4 = /^####\s+(.+)$/u.exec(line);
      if (h4) {
        const heading = h4[1].trim();
        isSurface = /^【表\s*[·・]|^【表层流传原句/u.test(heading);
      }

      scanProseText(collector, line, {
        target: 'canon', shard: file, entryId: currentEntry, field: isSurface ? 'surface' : 'truth', line: i + 1,
      }, {
        isSurfaceRumor: isSurface,
        strictWorldview: !isSurface,
        strictPositivized: !isSurface,
        skipAiSoft: isPlan,
      });
    }
  }
  return scanned;
}

function scanCrisisPools(collector, crisisRoot) {
  const dir = resolve(crisisRoot);
  if (!existsSync(dir)) return 0;
  let scanned = 0;
  for (const file of ['periodic.json', 'irregular.json']) {
    const full = join(dir, file);
    if (!existsSync(full)) continue;
    const rows = JSON.parse(readFileSync(full, 'utf8'));
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      scanned++;
      const baseMeta = { target: 'crisis', shard: file, entryId: row?.id ?? null };
      for (const { field, text } of walkStrings(row, 'crisis')) {
        if (field === 'crisis.id' || field === 'crisis.poolType' || field.endsWith('NpcIds') || field.endsWith('factionIds')) continue;
        scanProseText(collector, text, { ...baseMeta, field }, { strictWorldview: true, strictPositivized: true });
      }
    }
  }
  return scanned;
}

function scanZ1Core(collector, z1File) {
  const full = resolve(z1File);
  if (!existsSync(full)) return 0;
  const lines = readFileSync(full, 'utf8').replace(/\r\n/gu, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    scanProseText(collector, lines[i], {
      target: 'z1', shard: basename(full), entryId: 'z1-core', field: 'prose', line: i + 1,
    }, { strictWorldview: true, strictPositivized: true, skipAiSoft: true });
  }
  return 1;
}

export function evaluateV4Quality(options) {
  const collector = makeCollector(options.maxFindings ?? 100);
  const checkedTargets = [];
  let totalScanned = 0;

  if (options.shard) {
    const shardPath = resolve(options.shard);
    const data = JSON.parse(readFileSync(shardPath, 'utf8'));
    const rel = relative(process.cwd(), shardPath);
    const batchMatch = /(B\d{2})_/u.exec(rel) ?? /(B\d{2})_/u.exec(shardPath);
    const batchCode = batchMatch ? batchMatch[1] : null;
    checkedTargets.push('shard:' + basename(shardPath));
    totalScanned += scanPackBundle(collector, data, batchCode, basename(shardPath));
  } else if (options.packs || options.batches) {
    const root = resolve(options.packRoot ?? 'content/lore-packs');
    const wanted = new Set(options.batches ?? BATCH_CODES);
    const dirs = new Map();
    if (existsSync(root) && statSync(root).isDirectory()) {
      for (const item of readdirSync(root, { withFileTypes: true })) {
        const m = /^(B\d{2})_/u.exec(item.name);
        if (item.isDirectory() && m && wanted.has(m[1])) dirs.set(m[1], join(root, item.name));
      }
    }
    checkedTargets.push(options.batches ? 'batches:' + options.batches.join(',') : 'packs:all');
    for (const code of BATCH_CODES) {
      const dir = dirs.get(code);
      if (!dir) continue;
      const shardsDir = join(dir, 'shards');
      const shardNames = existsSync(shardsDir)
        ? readdirSync(shardsDir).filter((n) => n.endsWith('.bundle.json')).sort()
        : [];
      if (shardNames.length) {
        for (const name of shardNames) {
          const bundle = JSON.parse(readFileSync(join(shardsDir, name), 'utf8'));
          totalScanned += scanPackBundle(collector, bundle, code, name);
        }
      } else if (existsSync(join(dir, 'bundle.json'))) {
        const bundle = JSON.parse(readFileSync(join(dir, 'bundle.json'), 'utf8'));
        totalScanned += scanPackBundle(collector, bundle, code, 'bundle.json');
      }
    }
  }

  if (options.canon) {
    checkedTargets.push('canon');
    totalScanned += scanCanonDir(collector, options.canonRoot ?? '世界观正典');
  }
  if (options.crises) {
    checkedTargets.push('crises');
    totalScanned += scanCrisisPools(collector, options.crisisRoot ?? 'content/crisis-pools');
  }
  if (options.z1) {
    checkedTargets.push('z1');
    totalScanned += scanZ1Core(collector, options.z1File ?? 'content/z1-core.md');
  }

  return collector.snapshot(checkedTargets, totalScanned);
}

function formatText(report) {
  const lines = [
    `V4 quality gate · targets=[${report.checkedTargets.join(', ')}]`,
    `scanned=${report.summary.totalScanned} errors=${report.summary.errorCount} warns=${report.summary.warnCount} -> ${report.ok ? 'PASS' : 'FAIL'}`,
  ];
  for (const [mod, info] of Object.entries(report.summary.byModule)) {
    const tag = info.errors === 0 ? '[PASS]' : '[FAIL]';
    lines.push(`${tag} ${mod} errors=${info.errors} warns=${info.warns} ${JSON.stringify(info.byRule)}`);
  }
  for (const f of report.findings.slice(0, 30)) {
    const loc = [f.batch, f.shard, f.entryId, f.field, f.line ? `L${f.line}` : null].filter(Boolean).join('/');
    lines.push(`  [${f.severity.toUpperCase()}] ${f.rule} (${loc}): ${f.excerpt}`);
  }
  if (report.findings.length > 30) {
    lines.push(`  ... ${report.findings.length - 30} more shown findings (use --json for full output)`);
  }
  return lines.join('\n');
}

const USAGE = [
  'Usage: node --disable-warning=ExperimentalWarning scripts/check_v4_quality.mjs [options]',
  '  --all                    Scan packs + canon + crises + z1-core (default)',
  '  --packs                  Scan all 24 lore pack batches (B01..B24)',
  '  --batches B01,B20-B24    Scan specific comma-separated batches or ranges',
  '  --shard <path>           Scan a single shard .bundle.json file',
  '  --canon                  Scan 世界观正典/00_..12_.md',
  '  --crises                 Scan content/crisis-pools/{periodic,irregular}.json',
  '  --z1                     Scan content/z1-core.md',
  '  --strict                 Exit 1 when any error finding is reported',
  '  --fail-on-warn           Exit 1 on warnings as well as errors (implies --strict)',
  '  --json                   Print structured JSON report',
  '  --max-findings <N>       Max detailed findings kept per module (default 100; 0 = unlimited)',
].join('\n');

function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); }
  catch (err) { process.stderr.write('check_v4_quality: ' + String(err.message) + '\n' + USAGE + '\n'); process.exit(2); }
  if (opts.help) { process.stdout.write(USAGE + '\n'); return; }

  let report;
  try { report = evaluateV4Quality(opts); }
  catch (err) { process.stderr.write('check_v4_quality: ' + String(err.message) + '\n'); process.exit(2); }

  process.stdout.write((opts.json ? JSON.stringify(report, null, 2) : formatText(report)) + '\n');
  const shouldFail = (opts.strict && report.summary.errorCount > 0)
    || (opts.failOnWarn && (report.summary.errorCount > 0 || report.summary.warnCount > 0));
  process.exitCode = shouldFail ? 1 : 0;
}

const invoked = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main();
