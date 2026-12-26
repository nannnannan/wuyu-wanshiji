import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectCorpusHealth } from './world_health_check.mjs';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SECRET_MARKER_RE = /(?:content_secret|secretHint|secret_gate|affinity_hidden|已解锁里层[：:]?|<\|(?:system|assistant)[^>]*\|?>)/giu;

const REGION_ZH = {
  dongcang: '东苍',
  xihuang: '西荒',
  nanman: '南蛮',
  beihai: '北海',
  zhongtian: '中天',
  waihai: '外海',
  global: '五域跨疆',
};

const PHASE_ZH = {
  rumor: '风起初兆',
  escalation: '局势激化',
  climax: '劫难高潮',
  aftermath: '余波清算',
};

const SCOPE_ZH = {
  regional: '一域风波',
  cross_domain: '五域跨疆',
};

const REALM_ZH = {
  lianqi: '炼气',
  zhuji: '筑基',
  jindan: '金丹',
  yuanying: '元婴',
  huashen: '化神',
  lianxu: '炼虚',
  heti: '合体',
  dacheng: '大乘',
  dujie: '渡劫',
  dixian: '地仙',
  tianxian: '天仙',
  jinxian: '金仙',
  zhenxian: '真仙',
};

function cleanPublic(value) {
  return String(value ?? '')
    .replace(/\u2014+/gu, '，')
    .replace(SECRET_MARKER_RE, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeJsonScript(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function parseArgs(argv) {
  let outPath = join(ROOT_DIR, 'out', 'v5', 'chronicle.html');
  let rootDir = ROOT_DIR;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) {
      outPath = resolve(process.cwd(), argv[++i]);
    } else if (arg.startsWith('--out=')) {
      outPath = resolve(process.cwd(), arg.slice(6));
    } else if (arg === '--root' && argv[i + 1]) {
      rootDir = resolve(process.cwd(), argv[++i]);
    } else if (arg.startsWith('--root=')) {
      rootDir = resolve(process.cwd(), arg.slice(7));
    }
  }
  return { outPath, rootDir };
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
}

const CLUSTERS = [
  { key: 'beihai', label: '北海寒靛', cx: 450, cy: 84, rx: 170, ry: 56, labelX: 450, labelY: 22, slots: [[318, 86], [382, 58], [450, 48], [518, 58], [582, 86]] },
  { key: 'zhongtian', label: '中天玄玉', cx: 450, cy: 266, rx: 108, ry: 72, labelX: 450, labelY: 184, slots: [[450, 218], [518, 256], [492, 316], [408, 316], [382, 256]] },
  { key: 'xihuang', label: '西荒炽金', cx: 198, cy: 266, rx: 102, ry: 82, labelX: 198, labelY: 176, slots: [[134, 224], [212, 212], [262, 266], [212, 322], [134, 310]] },
  { key: 'dongcang', label: '东苍青碧', cx: 702, cy: 266, rx: 102, ry: 82, labelX: 702, labelY: 176, slots: [[766, 224], [688, 212], [638, 266], [688, 322], [766, 310]] },
  { key: 'nanman', label: '南蛮丹朱', cx: 450, cy: 422, rx: 170, ry: 52, labelX: 450, labelY: 368, slots: [[318, 412], [382, 434], [450, 444], [518, 434], [582, 412]] },
  { key: 'cross', label: '跨疆星环', cx: 450, cy: 282, rx: 398, ry: 248, labelX: 450, labelY: 564, slots: [[140, 104], [760, 104], [140, 456], [760, 456], [450, 524]] },
];

function clusterForArc(arc) {
  if (arc.scope === 'cross_domain') return 'cross';
  const primary = arc.regions[0];
  if (primary === 'beihai' || primary === 'dongcang' || primary === 'xihuang' || primary === 'nanman' || primary === 'zhongtian') {
    return primary;
  }
  return 'cross';
}

function buildSvgPanorama(arcs) {
  const grouped = new Map(CLUSTERS.map((c) => [c.key, []]));
  for (const arc of arcs) grouped.get(clusterForArc(arc)).push(arc);

  const nodes = [];
  const nodeMap = new Map();
  for (const c of CLUSTERS) {
    const list = grouped.get(c.key) ?? [];
    list.forEach((arc, idx) => {
      const slot = c.slots[idx % c.slots.length];
      const shift = Math.floor(idx / c.slots.length) * 18;
      const dx = slot[0] - c.cx;
      const dy = slot[1] - c.cy;
      const len = Math.hypot(dx, dy) || 1;
      const x = shift ? slot[0] + (dx / len) * shift : slot[0];
      const y = shift ? slot[1] + (dy / len) * shift : slot[1];
      const node = { arc, cluster: c.key, x, y };
      nodes.push(node);
      nodeMap.set(arc.id, node);
    });
  }

  const edgeSeen = new Set();
  const edges = [];
  for (const node of nodes) {
    for (const targetId of node.arc.crossArcLinks ?? []) {
      const target = nodeMap.get(targetId);
      if (!target || target.arc.id === node.arc.id) continue;
      const pair = node.arc.id < target.arc.id ? `${node.arc.id}|${target.arc.id}` : `${target.arc.id}|${node.arc.id}`;
      if (edgeSeen.has(pair)) continue;
      edgeSeen.add(pair);
      const mx = (node.x + target.x) / 2;
      const my = (node.y + target.y) / 2;
      const cx = mx + (450 - mx) * 0.24;
      const cy = my + (282 - my) * 0.24;
      edges.push({ pair, a: node.arc.id, b: target.arc.id, d: `M ${node.x.toFixed(1)} ${node.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${target.x.toFixed(1)} ${target.y.toFixed(1)}` });
    }
  }

  const halos = CLUSTERS.filter((c) => c.key !== 'cross').map((c) =>
    `<g class="pano-halo cluster-${c.key}"><ellipse cx="${c.cx}" cy="${c.cy}" rx="${c.rx}" ry="${c.ry}"></ellipse><text x="${c.labelX}" y="${c.labelY}">${escapeHtml(c.label)}</text></g>`).join('');
  const edgePaths = edges.map((e) =>
    `<path class="pano-edge" data-a="${escapeHtml(e.a)}" data-b="${escapeHtml(e.b)}" d="${e.d}"></path>`).join('');
  const stars = nodes.map((n) => {
    const shortChars = [...n.arc.title];
    const shortLabel = shortChars.length <= 6 ? n.arc.title : shortChars.slice(0, 5).join('') + '…';
    const labelY = n.y > 495 ? n.y - 16 : n.y + 20;
    return `<g class="pano-star cluster-${n.cluster}" data-arc-id="${escapeHtml(n.arc.id)}" tabindex="0" role="button" aria-label="${escapeHtml(n.arc.title)}" transform="translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})"><title>${escapeHtml(n.arc.title)}</title><circle r="7.5" class="pano-core"></circle><text y="${(labelY - n.y).toFixed(1)}" class="pano-label">${escapeHtml(shortLabel)}</text></g>`;
  }).join('');

  return `<svg class="pano-svg" viewBox="0 0 900 576" role="img" aria-label="五域三十线因果星图">${`<ellipse class="pano-ring" cx="450" cy="282" rx="398" ry="248"></ellipse><ellipse class="pano-ring inner" cx="450" cy="266" rx="250" ry="158"></ellipse>`}${halos}<text x="450" y="564" class="pano-cross-caption">跨疆星环</text><g>${edgePaths}</g><g>${stars}</g></svg>`;
}

export function exportChronicle(options = {}) {
  const rootDir = options.rootDir ?? ROOT_DIR;
  const outPath = options.outPath ?? join(rootDir, 'out', 'v5', 'chronicle.html');

  const canonIndex = readJson(join(rootDir, '世界观正典', 'canon_index.json'));
  const arcCatalog = readJson(join(rootDir, 'content', 'story-arcs', 'arcs.json'));
  const periodicRaw = readJson(join(rootDir, 'content', 'crisis-pools', 'periodic.json'));
  const irregularRaw = readJson(join(rootDir, 'content', 'crisis-pools', 'irregular.json'));
  const slotProgress = readJson(join(rootDir, 'content', 'lore-packs', '_index', 'slot-progress.json'));
  const titleRegistry = readJson(join(rootDir, 'content', 'lore-packs', '_index', 'title-registry.json'));
  const corpus = collectCorpusHealth({ rootDir });

  const titleById = new Map();
  for (const [id, title] of Object.entries(titleRegistry.titles ?? {})) {
    titleById.set(id, cleanPublic(title));
  }
  for (const item of canonIndex.entries ?? []) {
    if (item.id && item.title) titleById.set(item.id, cleanPublic(item.title));
  }

  const publicCrises = [...periodicRaw, ...irregularRaw].map((item) => ({
    id: cleanPublic(item.id),
    poolType: item.poolType === 'irregular' ? 'irregular' : 'periodic',
    title: cleanPublic(item.title),
    category: cleanPublic(item.category),
    regions: (item.regions ?? []).map((r) => cleanPublic(r)),
    minRealm: cleanPublic(item.minRealm),
    maxRealm: cleanPublic(item.maxRealm),
    cooldownYears: Number(item.cooldownYears ?? 0),
    omen: cleanPublic(item.omen),
    eruption: cleanPublic(item.eruption),
    escalation: cleanPublic(item.escalation),
    resolutionHooks: (item.resolutionHooks ?? []).map(cleanPublic).filter(Boolean),
  }));
  const crisisMap = new Map(publicCrises.map((c) => [c.id, c]));

  const publicArcs = (arcCatalog.arcs ?? []).map((arc) => ({
    id: cleanPublic(arc.id),
    title: cleanPublic(arc.title),
    scope: arc.scope === 'cross_domain' ? 'cross_domain' : 'regional',
    regions: (arc.regions ?? []).map((r) => cleanPublic(r)),
    tone: cleanPublic(arc.tone),
    premise: cleanPublic(arc.premise),
    stakes: cleanPublic(arc.stakes),
    relatedCrisisIds: (arc.relatedCrisisIds ?? []).map(cleanPublic),
    keyNpcs: (arc.keyNpcIds ?? []).map((id) => ({ id, title: titleById.get(id) ?? id })),
    factions: (arc.factionIds ?? []).map((id) => ({ id, title: titleById.get(id) ?? id })),
    secretRealms: (arc.secretRealmIds ?? []).map((id) => ({ id, title: titleById.get(id) ?? id })),
    crossArcLinks: (arc.crossArcLinks ?? []).map(cleanPublic),
    acts: [...(arc.acts ?? [])].sort((a, b) => a.stage - b.stage).map((act) => ({
      stage: act.stage,
      phase: act.phase,
      title: cleanPublic(act.title),
      summary: cleanPublic(act.summary),
      triggerHint: act.triggerHint ? cleanPublic(act.triggerHint) : undefined,
      entries: (act.entryIds ?? []).map((id) => ({ id, title: titleById.get(id) ?? id })),
    })),
  }));

  const volumes = (canonIndex.volume_stats ?? []).map((v) => ({
    code: cleanPublic(v.volume_code),
    file: cleanPublic(v.file).replace(/\.md$/u, ''),
    entries: Number(v.entry_count ?? 0),
    words: Number(v.word_count ?? 0),
  }));

  const lorePackCount = corpus.packEntries || Object.keys(titleRegistry.ids ?? {}).length;
  const totalCanonEntries = Number(canonIndex.total_stats?.total_entries ?? (canonIndex.entries ?? []).length);
  const totalCanonWords = Number(canonIndex.total_stats?.total_word_count ?? 0);
  const totalAllEntries = totalCanonEntries + lorePackCount;
  const totalRelations = corpus.relations;
  const b07CoveragePct = corpus.b07Total ? ((corpus.b07WithB22Count / corpus.b07Total) * 100).toFixed(1) : '100.0';
  const b07NpcCoveragePct = corpus.b07Total ? ((corpus.b07WithNpcCount / corpus.b07Total) * 100).toFixed(1) : '100.0';
  const b08CoveragePct = corpus.b08Total ? ((corpus.b08WithB22Count / corpus.b08Total) * 100).toFixed(1) : '100.0';
  const b08NpcCoveragePct = corpus.b08Total ? ((corpus.b08WithNpcCount / corpus.b08Total) * 100).toFixed(1) : '100.0';
  const b11CoveragePct = corpus.b11Total ? ((corpus.b11WithNpcCount / corpus.b11Total) * 100).toFixed(1) : '100.0';
  const b11B22Pct = corpus.b11Total ? ((corpus.b11WithB22Count / corpus.b11Total) * 100).toFixed(1) : '100.0';
  const b15CoveragePct = corpus.b15Total ? ((corpus.b15WithSectOrNpcCount / corpus.b15Total) * 100).toFixed(1) : '100.0';
  const b17CoveragePct = corpus.b17Total ? ((corpus.b17WithRawCount / corpus.b17Total) * 100).toFixed(1) : '100.0';
  const b18CoveragePct = corpus.b18Total ? ((corpus.b18WithPlaceCount / corpus.b18Total) * 100).toFixed(1) : '100.0';
  const b19CoveragePct = corpus.b19Total ? ((corpus.b19WithHolderCount / corpus.b19Total) * 100).toFixed(1) : '100.0';
  const b23CoveragePct = corpus.b23Total ? ((corpus.b23WithB20Count / corpus.b23Total) * 100).toFixed(1) : '100.0';
  const b24NpcPct = corpus.b24Total ? ((corpus.b24WithNpcCount / corpus.b24Total) * 100).toFixed(1) : '100.0';
  const b24PlacePct = corpus.b24Total ? ((corpus.b24WithPlaceCount / corpus.b24Total) * 100).toFixed(1) : '100.0';
  const thinBatchCount = Object.keys(corpus.degLe2ByBatch ?? {}).length;
  const thickBatchCount = Math.max(0, 24 - thinBatchCount);
  const thickBadgeTitle = corpus.degLe2TotalCount === 0
    ? '24/24 批次 100% deg >= 3'
    : `${thickBatchCount}/24 批次 100% deg >= 3`;
  const boundSlots = Number(slotProgress.bound ?? 0);
  const totalSlots = Number(slotProgress.total ?? 0);
  const updatedAt = cleanPublic(arcCatalog.updatedAt || canonIndex.generated_at?.slice(0, 10) || '2026-12-25');

  const panoramaSvg = buildSvgPanorama(publicArcs);

  const arcCardsHtml = publicArcs.map((arc) => {
    const crisisPoolFlags = new Set(arc.relatedCrisisIds.map((id) => crisisMap.get(id)?.poolType ?? (id.startsWith('p-') ? 'periodic' : id.startsWith('i-') ? 'irregular' : '')).filter(Boolean));
    const regionTags = arc.regions.map((r) => REGION_ZH[r] ?? r).join(' · ');
    const crisisTitles = arc.relatedCrisisIds.map((cid) => crisisMap.get(cid)?.title ?? '').filter(Boolean);
    const crisisChips = arc.relatedCrisisIds.map((cid) => {
      const c = crisisMap.get(cid);
      const label = c ? `${c.title}（${c.poolType === 'periodic' ? '定期' : '不定期'}）` : cid;
      return `<a class="chip crisis" href="#crisis-${escapeHtml(cid)}">${escapeHtml(label)}</a>`;
    }).join('');
    const npcChips = arc.keyNpcs.map((x) => `<span class="chip">${escapeHtml(x.title)}</span>`).join('');
    const factionChips = arc.factions.map((x) => `<span class="chip">${escapeHtml(x.title)}</span>`).join('');
    const actRows = arc.acts.map((act) => {
      const entryTags = act.entries.map((e) => `<span class="chip">${escapeHtml(e.title)}</span>`).join('');
      return `<li class="act-item"><div class="act-head"><span class="stage-tag">第 ${act.stage} 幕 · ${escapeHtml(PHASE_ZH[act.phase] ?? act.phase)}</span><strong>${escapeHtml(act.title)}</strong></div><p>${escapeHtml(act.summary)}</p>${act.triggerHint ? `<p class="hint">触发机缘：${escapeHtml(act.triggerHint)}</p>` : ''}${entryTags ? `<div class="chip-row">${entryTags}</div>` : ''}</li>`;
    }).join('');
    const crossLinks = arc.crossArcLinks.map((lid) => {
      const linked = publicArcs.find((x) => x.id === lid);
      return linked ? `<a class="chip link" href="#arc-${escapeHtml(lid)}">${escapeHtml(linked.title)}</a>` : '';
    }).join('');
    const searchBlob = [
      arc.title,
      arc.tone,
      arc.premise,
      arc.stakes,
      regionTags,
      ...crisisTitles,
      ...arc.keyNpcs.map((x) => x.title),
      ...arc.factions.map((x) => x.title),
      ...arc.acts.flatMap((a) => [a.title, a.summary, a.triggerHint ?? '']),
    ].join(' ').toLowerCase();
    return `<article id="arc-${escapeHtml(arc.id)}" class="card arc-card" data-regions="${escapeHtml(arc.regions.join(','))}" data-scope="${escapeHtml(arc.scope)}" data-pools="${escapeHtml([...crisisPoolFlags].join(','))}" data-search="${escapeHtml(searchBlob)}">
      <div class="card-meta"><span>${escapeHtml(regionTags)}</span><span>${escapeHtml(SCOPE_ZH[arc.scope])}</span><span class="tone">${escapeHtml(arc.tone)}</span></div>
      <h3>${escapeHtml(arc.title)}</h3>
      <p class="premise">${escapeHtml(arc.premise)}</p>
      <p class="stakes"><strong>势局代价：</strong>${escapeHtml(arc.stakes)}</p>
      <ol class="acts">${actRows}</ol>
      ${crisisChips ? `<div class="meta-block"><h4>关联危机</h4><div class="chip-row">${crisisChips}</div></div>` : ''}
      ${npcChips || factionChips ? `<div class="meta-block"><h4>牵涉人物与势力</h4><div class="chip-row">${npcChips}${factionChips}</div></div>` : ''}
      ${crossLinks ? `<div class="meta-block"><h4>跨线呼应</h4><div class="chip-row">${crossLinks}</div></div>` : ''}
    </article>`;
  }).join('\n');

  const crisisCardsHtml = publicCrises.map((c) => {
    const regionTags = c.regions.map((r) => REGION_ZH[r] ?? r).join(' · ');
    const hooksHtml = c.resolutionHooks.map((h) => `<li>${escapeHtml(h)}</li>`).join('');
    return `<article id="crisis-${escapeHtml(c.id)}" class="card crisis-card" data-regions="${escapeHtml(c.regions.join(','))}" data-pool="${escapeHtml(c.poolType)}" data-search="${escapeHtml((c.title + ' ' + c.category + ' ' + regionTags + ' ' + c.omen + ' ' + c.eruption + ' ' + c.escalation).toLowerCase())}">
      <div class="card-meta"><span class="pool-tag ${escapeHtml(c.poolType)}">${c.poolType === 'periodic' ? '定期劫数' : '不定期变局'}</span><span>${escapeHtml(regionTags)}</span><span>${escapeHtml(c.category)}</span><span>${escapeHtml(REALM_ZH[c.minRealm] ?? c.minRealm)}至${escapeHtml(REALM_ZH[c.maxRealm] ?? c.maxRealm)}</span></div>
      <h3>${escapeHtml(c.title)}</h3>
      <p><strong>初兆：</strong>${escapeHtml(c.omen)}</p>
      <p><strong>爆发：</strong>${escapeHtml(c.eruption)}</p>
      <p><strong>激化：</strong>${escapeHtml(c.escalation)}</p>
      ${hooksHtml ? `<ul class="hooks">${hooksHtml}</ul>` : ''}
    </article>`;
  }).join('\n');

  const volumeRowsHtml = volumes.map((v) =>
    `<tr><td>${escapeHtml(v.code)}</td><td>${escapeHtml(v.file)}</td><td>${v.entries}</td><td>${v.words.toLocaleString('en-US')}</td></tr>`).join('');

  const payloadMeta = safeJsonScript({
    updatedAt,
    arcCount: publicArcs.length,
    crisisCount: publicCrises.length,
    totalCanonEntries,
    lorePackCount,
    totalEntries: totalAllEntries,
    relations: totalRelations,
    b07Total: corpus.b07Total,
    b07WithB22Count: corpus.b07WithB22Count,
    b07WithNpcCount: corpus.b07WithNpcCount,
    b08Total: corpus.b08Total,
    b08WithB22Count: corpus.b08WithB22Count,
    b08WithNpcCount: corpus.b08WithNpcCount,
    b11Total: corpus.b11Total,
    b11WithNpcCount: corpus.b11WithNpcCount,
    b11WithB22Count: corpus.b11WithB22Count,
    b15Total: corpus.b15Total,
    b15WithSectOrNpcCount: corpus.b15WithSectOrNpcCount,
    b17Total: corpus.b17Total,
    b17WithRawCount: corpus.b17WithRawCount,
    b18Total: corpus.b18Total,
    b18WithPlaceCount: corpus.b18WithPlaceCount,
    b19Total: corpus.b19Total,
    b19WithHolderCount: corpus.b19WithHolderCount,
    b23Total: corpus.b23Total,
    b23WithB20Count: corpus.b23WithB20Count,
    b24Total: corpus.b24Total,
    b24WithNpcCount: corpus.b24WithNpcCount,
    b24WithPlaceCount: corpus.b24WithPlaceCount,
    shortUnder230Count: corpus.shortUnder230Count,
    shortUnder260Count: corpus.shortUnder260Count,
    shortUnder300Count: corpus.shortUnder300Count,
    degLe2TotalCount: corpus.degLe2TotalCount,
  });

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>五域万世纪 · V5.0 因果年鉴</title>
<style>
:root{--paper:#f6f0e2;--wash:#ede3cf;--ink:#2b2319;--deep:#16110c;--muted:#6d5f4e;--line:#d8ccb6;--cinnabar:#a23426;--jade:#255c54;--gold:#9c7530}
[data-theme=night]{--paper:#161513;--wash:#211e1a;--ink:#ddd4c5;--deep:#f3ebdd;--muted:#a29582;--line:#383229;--cinnabar:#d45b4a;--jade:#5ba699;--gold:#cfa85c}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.7 "Noto Serif SC","Songti SC",serif}
a{color:inherit;text-decoration:none}
.wrap{max-width:1160px;margin:0 auto;padding:28px 20px 64px}
.masthead{border-bottom:2px solid var(--gold);padding-bottom:18px;margin-bottom:22px;display:flex;flex-wrap:wrap;gap:14px;align-items:flex-end;justify-content:space-between}
.masthead h1{margin:0;font-size:clamp(26px,4vw,36px);letter-spacing:.12em;color:var(--deep)}
.masthead p{margin:4px 0 0;color:var(--muted);font:14px/1.5 sans-serif}
.theme-btn{border:1px solid var(--line);background:var(--wash);color:var(--deep);padding:7px 14px;border-radius:4px;cursor:pointer;font:13px sans-serif}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;margin-bottom:22px}
.stat{padding:12px 14px;border:1px solid var(--line);background:var(--wash);border-radius:4px}
.stat b{display:block;font-size:21px;color:var(--cinnabar)}
.stat span{font:13px/1.4 sans-serif;color:var(--muted)}
.panel{border:1px solid var(--line);background:color-mix(in srgb,var(--wash) 52%,var(--paper));border-radius:4px;padding:16px;margin-bottom:24px}
.panel h2{margin:0 0 10px;font-size:19px;color:var(--deep);letter-spacing:.08em}
.pano-svg{display:block;width:100%;height:auto;max-height:540px}
.pano-ring{fill:none;stroke:color-mix(in srgb,var(--gold) 36%,transparent);stroke-dasharray:5 5;stroke-width:1.2}
.pano-ring.inner{stroke:var(--line);stroke-dasharray:3 4}
.pano-halo ellipse{fill:color-mix(in srgb,var(--wash) 45%,transparent);stroke:var(--line);stroke-dasharray:4 4}
.pano-halo text,.pano-cross-caption{text-anchor:middle;font:600 13px/1 serif;fill:var(--muted);letter-spacing:.12em}
.pano-edge{fill:none;stroke:color-mix(in srgb,var(--gold) 38%,transparent);stroke-width:1.25;transition:opacity .15s}
.pano-edge.hot{stroke:var(--cinnabar);stroke-width:2.1}
.pano-edge.dim{opacity:.14}
.pano-star{cursor:pointer;transition:opacity .15s}
.pano-star.dim{opacity:.24}
.pano-core{fill:var(--paper);stroke:var(--jade);stroke-width:2.2}
.pano-star.cluster-xihuang .pano-core{stroke:var(--gold)}
.pano-star.cluster-nanman .pano-core{stroke:var(--cinnabar)}
.pano-star.cluster-beihai .pano-core{stroke:#4a7a96}
.pano-star.cluster-zhongtian .pano-core{stroke:var(--deep)}
.pano-star.cluster-cross .pano-core{stroke:var(--gold)}
.pano-star:hover .pano-core,.pano-star:focus-visible .pano-core{fill:var(--gold);stroke:var(--deep)}
.pano-label{text-anchor:middle;font:500 12px/1.2 serif;fill:var(--ink);pointer-events:none}
.controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:18px;padding:12px;border:1px solid var(--line);background:var(--wash);border-radius:4px}
.controls input{flex:1;min-width:200px;padding:7px 10px;border:1px solid var(--line);border-radius:3px;background:var(--paper);color:var(--ink);font:14px sans-serif}
.pill{border:1px solid var(--line);background:var(--paper);color:var(--muted);padding:4px 10px;border-radius:999px;cursor:pointer;font:12px sans-serif}
.pill[aria-pressed=true]{color:var(--cinnabar);border-color:var(--cinnabar);font-weight:600}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:14px;margin-bottom:28px}
.card{border:1px solid var(--line);background:var(--paper);border-radius:4px;padding:15px}
.card[hidden]{display:none}
.card-meta{display:flex;flex-wrap:wrap;gap:6px 10px;font:12px/1.4 sans-serif;color:var(--muted);margin-bottom:6px}
.card-meta .tone,.pool-tag.periodic{color:var(--jade);font-weight:600}
.pool-tag.irregular{color:var(--cinnabar);font-weight:600}
.card h3{margin:0 0 8px;font-size:18px;color:var(--deep)}
.stakes{padding:7px 10px;border-left:2px solid var(--cinnabar);background:color-mix(in srgb,var(--cinnabar) 5%,transparent);font-size:14px}
.acts{margin:10px 0;padding-left:18px}
.act-item{margin-bottom:8px}
.act-head{display:flex;flex-wrap:wrap;gap:6px;align-items:baseline}
.stage-tag{font:600 12px sans-serif;color:var(--gold)}
.hint{color:var(--jade);font-size:13px;margin:2px 0}
.meta-block h4{margin:10px 0 4px;font:600 13px sans-serif;color:var(--muted)}
.chip-row{display:flex;flex-wrap:wrap;gap:5px}
.chip{font:12px/1.4 sans-serif;padding:2px 8px;border:1px solid var(--line);border-radius:3px;background:var(--wash)}
.chip.crisis{border-color:color-mix(in srgb,var(--cinnabar) 45%,transparent);color:var(--cinnabar)}
.chip.link{border-color:color-mix(in srgb,var(--gold) 55%,transparent);color:var(--jade)}
.hooks{margin:8px 0 0;padding-left:18px;color:var(--muted);font-size:13px}
table{width:100%;border-collapse:collapse;font:13px/1.6 sans-serif}
th,td{padding:6px 10px;border-bottom:1px solid var(--line);text-align:left}
th{color:var(--muted)}
</style>
</head>
<body>
<div class="wrap">
  <header class="masthead">
    <div>
      <h1>五域万世纪 · V5.0 因果年鉴</h1>
      <p>公开世界编年总览 · 修订日期 ${escapeHtml(updatedAt)} · 严格零密层隔离</p>
    </div>
    <button type="button" class="theme-btn" id="theme-toggle">切换夜间墨笺</button>
  </header>

  <section class="stats" aria-label="卷宗与全库统计">
    <div class="stat"><b>${totalAllEntries.toLocaleString('en-US')} 条</b><span>全库总词条（正典 ${totalCanonEntries} 篇 · ${totalCanonWords.toLocaleString('en-US')} 字 · 扩展 ${lorePackCount.toLocaleString('en-US')} 条 · 槽位 ${boundSlots}/${totalSlots}）</span></div>
    <div class="stat"><b>${totalRelations.toLocaleString('en-US')} 条</b><span>总因果关系边（含全批互联图谱）</span></div>
    <div class="stat"><b>${escapeHtml(thickBadgeTitle)}</b><span>全厚图谱覆盖（全库 deg&lt;=2 节点 ${corpus.degLe2TotalCount} 个）</span></div>
    <div class="stat"><b>${corpus.shortUnder300Count} 条</b><span>全库 &gt;=300 字底线（&lt;300 字 ${corpus.shortUnder300Count} · &lt;260 字 ${corpus.shortUnder260Count} · &lt;230 字 ${corpus.shortUnder230Count}）</span></div>
    <div class="stat"><b>${corpus.b07WithNpcCount.toLocaleString('en-US')}/${corpus.b07Total.toLocaleString('en-US')} 城坊驻活人</b><span>B07 城坊驻活人 ${b07NpcCoveragePct}% · 接奇遇 ${corpus.b07WithB22Count}/${corpus.b07Total}（${b07CoveragePct}%）</span></div>
    <div class="stat"><b>${corpus.b08WithNpcCount.toLocaleString('en-US')}/${corpus.b08Total.toLocaleString('en-US')} 秘境系活人</b><span>B08 秘境系活人 ${b08NpcCoveragePct}% · 接奇遇 ${corpus.b08WithB22Count}/${corpus.b08Total}（${b08CoveragePct}%）</span></div>
    <div class="stat"><b>${corpus.b11WithB22Count.toLocaleString('en-US')}/${corpus.b11Total.toLocaleString('en-US')} 宗门接奇遇</b><span>B11 宗门接奇遇 ${b11B22Pct}% · 驻活人 ${corpus.b11WithNpcCount}/${corpus.b11Total}（${b11CoveragePct}%）</span></div>
    <div class="stat"><b>${corpus.b24WithNpcCount.toLocaleString('en-US')}/${corpus.b24Total.toLocaleString('en-US')} 传闻系人景</b><span>B24 系活人 ${b24NpcPct}% · 系实景 ${corpus.b24WithPlaceCount}/${corpus.b24Total}（${b24PlacePct}%）</span></div>
    <div class="stat"><b>${corpus.b18WithPlaceCount.toLocaleString('en-US')}/${corpus.b18Total.toLocaleString('en-US')} 阵法落景</b><span>B18 阵法落地实景 ${b18CoveragePct}% · 丹药溯灵材 ${corpus.b17WithRawCount}/${corpus.b17Total}（${b17CoveragePct}%）</span></div>
    <div class="stat"><b>${corpus.b15WithSectOrNpcCount.toLocaleString('en-US')}/${corpus.b15Total.toLocaleString('en-US')} 功法有传承</b><span>B15 功法承传 ${b15CoveragePct}% · 符傀归属 ${corpus.b19WithHolderCount}/${corpus.b19Total}（${b19CoveragePct}%）</span></div>
    <div class="stat"><b>${b23CoveragePct}%</b><span>B23 劫潮锚定核心人物覆盖率（${corpus.b23WithB20Count}/${corpus.b23Total}）</span></div>
    <div class="stat"><b>${publicArcs.length} 条 · ${publicCrises.length} 场</b><span>四幕因果主干主线与危机池</span></div>
  </section>

  <section class="panel" aria-label="五域三十线因果星图">
    <h2>五域三十线六域因果星图</h2>
    ${panoramaSvg}
  </section>

  <section class="controls" aria-label="筛选主线与危机">
    <input id="q" type="search" placeholder="检索主线、危机、基调或地域关键词">
    <button type="button" class="pill" data-region="" aria-pressed="true">全部地域</button>
    <button type="button" class="pill" data-region="dongcang" aria-pressed="false">东苍</button>
    <button type="button" class="pill" data-region="xihuang" aria-pressed="false">西荒</button>
    <button type="button" class="pill" data-region="nanman" aria-pressed="false">南蛮</button>
    <button type="button" class="pill" data-region="beihai" aria-pressed="false">北海</button>
    <button type="button" class="pill" data-region="zhongtian" aria-pressed="false">中天</button>
    <button type="button" class="pill" data-region="waihai" aria-pressed="false">外海</button>
    <button type="button" class="pill" data-region="global" aria-pressed="false">跨疆</button>
    <button type="button" class="pill" data-pool="" aria-pressed="true">全危机池</button>
    <button type="button" class="pill" data-pool="periodic" aria-pressed="false">定期劫数</button>
    <button type="button" class="pill" data-pool="irregular" aria-pressed="false">不定期变局</button>
  </section>

  <section class="panel" aria-label="三十条因果主线">
    <h2>三十条四幕因果主线（<span id="arc-count">${publicArcs.length}</span>）</h2>
    <div class="grid" id="arc-grid">${arcCardsHtml}</div>
  </section>

  <section class="panel" aria-label="七十二场五域危机池">
    <h2>七十二场五域危机池（<span id="crisis-count">${publicCrises.length}</span>）</h2>
    <div class="grid" id="crisis-grid">${crisisCardsHtml}</div>
  </section>

  <section class="panel" aria-label="十二卷世界观正典概览">
    <h2>十二卷世界观正典概览</h2>
    <table><thead><tr><th>卷号</th><th>典册</th><th>条目数</th><th>字数</th></tr></thead><tbody>${volumeRowsHtml}</tbody></table>
  </section>
</div>
<script id="chronicle-meta" type="application/json">${payloadMeta}</script>
<script>
(function(){
  var qEl=document.getElementById('q'),reg='',pool='';
  var arcCards=[].slice.call(document.querySelectorAll('.arc-card'));
  var crisisCards=[].slice.call(document.querySelectorAll('.crisis-card'));
  var arcCount=document.getElementById('arc-count'),crisisCount=document.getElementById('crisis-count');
  function apply(){
    var needle=(qEl.value||'').trim().toLowerCase(),ac=0,cc=0;
    arcCards.forEach(function(el){
      var regs=(el.dataset.regions||'').split(','),pools=(el.dataset.pools||'').split(',');
      var ok=(!reg||regs.indexOf(reg)>=0)&&(!pool||pools.indexOf(pool)>=0)&&(!needle||(el.dataset.search||'').indexOf(needle)>=0);
      el.hidden=!ok; if(ok) ac++;
    });
    crisisCards.forEach(function(el){
      var regs=(el.dataset.regions||'').split(','),p=el.dataset.pool||'';
      var ok=(!reg||regs.indexOf(reg)>=0)&&(!pool||p===pool)&&(!needle||(el.dataset.search||'').indexOf(needle)>=0);
      el.hidden=!ok; if(ok) cc++;
    });
    arcCount.textContent=String(ac); crisisCount.textContent=String(cc);
  }
  qEl.addEventListener('input',apply);
  document.querySelectorAll('[data-region]').forEach(function(btn){
    btn.addEventListener('click',function(){
      reg=btn.dataset.region||'';
      document.querySelectorAll('[data-region]').forEach(function(b){b.setAttribute('aria-pressed',String(b===btn));});
      apply();
    });
  });
  document.querySelectorAll('[data-pool]').forEach(function(btn){
    btn.addEventListener('click',function(){
      pool=btn.dataset.pool||'';
      document.querySelectorAll('[data-pool]').forEach(function(b){b.setAttribute('aria-pressed',String(b===btn));});
      apply();
    });
  });
  var stars=[].slice.call(document.querySelectorAll('.pano-star'));
  var edges=[].slice.call(document.querySelectorAll('.pano-edge'));
  stars.forEach(function(star){
    var id=star.dataset.arcId;
    function focusStar(on){
      if(!on){stars.forEach(function(s){s.classList.remove('dim');});edges.forEach(function(e){e.classList.remove('dim','hot');});return;}
      var linked={}; linked[id]=true;
      edges.forEach(function(e){
        var hit=e.dataset.a===id||e.dataset.b===id;
        e.classList.toggle('hot',hit); e.classList.toggle('dim',!hit);
        if(hit){linked[e.dataset.a]=true; linked[e.dataset.b]=true;}
      });
      stars.forEach(function(s){s.classList.toggle('dim',!linked[s.dataset.arcId]);});
    }
    star.addEventListener('mouseenter',function(){focusStar(true);});
    star.addEventListener('mouseleave',function(){focusStar(false);});
    star.addEventListener('focus',function(){focusStar(true);});
    star.addEventListener('blur',function(){focusStar(false);});
    star.addEventListener('click',function(){var card=document.getElementById('arc-'+id); if(card){card.hidden=false;card.scrollIntoView({behavior:'smooth'});}});
  });
  document.getElementById('theme-toggle').addEventListener('click',function(){
    var night=document.documentElement.dataset.theme==='night';
    document.documentElement.dataset.theme=night?'':'night';
    this.textContent=night?'切换夜间墨笺':'切换日间宣纸';
  });
})();
</script>
</body>
</html>
`;

  const sanitizedHtml = html.replace(/\u2014+/gu, '，');
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, sanitizedHtml, 'utf8');
  return {
    outPath,
    arcCount: publicArcs.length,
    crisisCount: publicCrises.length,
    canonEntries: totalCanonEntries,
    lorePackEntries: lorePackCount,
    bytes: Buffer.byteLength(sanitizedHtml, 'utf8'),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { outPath, rootDir } = parseArgs(process.argv.slice(2));
  const summary = exportChronicle({ outPath, rootDir });
  process.stdout.write(JSON.stringify(summary) + '\n');
}
