export const debugPage = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>五域万世纪 · 验收试卷</title>
<style>
  :root {
    color-scheme: light;
    --paper:#f8f4ea;
    --paper-soft:#fcfaf3;
    --ink:#2c322a;
    --muted:#575c50;
    --line:#d3c9b4;
    --green:#245144;
    --green-soft:#e6efe9;
    --red:#92412c;
    --red-soft:#f7ebe6;
    --gold:#8a6327;
    --gold-soft:#f6eedc;
    --warm:#efe7d6;
  }
  * { box-sizing:border-box; }
  body { margin:0; background:#eee8db; color:var(--ink); font:15px/1.55 "Microsoft YaHei",sans-serif; }
  main { width:min(100% - 32px,1280px); margin:24px auto; }
  header { border-top:4px solid var(--green); border-bottom:1px solid var(--line); padding:14px 0; display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:10px; }
  h1,h2,h3 { font-family:"STSong","SimSun",serif; }
  h1 { margin:0; font-size:clamp(26px,4vw,38px); letter-spacing:.05em; }
  h2 { margin:0 0 10px; font-size:21px; }
  h3 { margin:0; font-size:16px; color:var(--green); letter-spacing:.02em; }
  .badge { color:var(--red); border:1px solid; padding:2px 9px; font-weight:700; }
  .layout { margin-top:15px; display:grid; grid-template-columns:minmax(0,1.5fr) minmax(0,1fr); gap:14px; align-items:start; }
  section,aside { min-width:0; padding:16px; background:var(--paper); border:1px solid var(--line); }
  section+section { margin-top:14px; }
  form,.row { display:flex; gap:8px; flex-wrap:wrap; align-items:end; }
  .grid-row { display:grid; grid-template-columns:repeat(auto-fit,minmax(165px,1fr)); gap:8px; width:100%; }
  label { display:grid; min-width:0; gap:3px; flex:1; color:var(--muted); font-size:13.5px; }
  textarea,input,select,button { font:inherit; padding:7px 10px; color:inherit; border:1px solid var(--line); border-radius:4px; background:#fffcf5; }
  input,select,textarea { min-width:0; width:100%; }
  textarea { display:block; resize:vertical; }
  button { cursor:pointer; transition:border-color .14s, background-color .14s, color .14s; }
  button:hover:not(:disabled) { border-color:var(--green); }
  button:disabled { opacity:.48; cursor:default; }
  button.primary { background:var(--green); color:white; border-color:var(--green); font-weight:600; padding:8px 16px; }
  button.accent { background:var(--warm); color:var(--green); border-color:var(--green); font-weight:600; }
  :focus-visible { outline:2px solid var(--green); outline-offset:2px; }
  .quiet { color:var(--muted); font-size:13px; }
  .step-block { width:100%; padding:11px 12px; background:var(--paper-soft); border:1px solid var(--line); border-radius:5px; }
  .step-block+.step-block { margin-top:10px; }
  .step-head { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; margin-bottom:9px; }
  .step-num { display:inline-block; padding:1px 7px; margin-right:6px; border-radius:999px; background:var(--green); color:#fff; font:700 12px/1.5 "Microsoft YaHei",sans-serif; }
  .toolbar { display:flex; flex-wrap:wrap; gap:6px; align-items:center; width:100%; margin-bottom:9px; }
  .tab-bar { display:flex; flex-wrap:wrap; gap:5px; }
  .tab-btn { padding:4px 11px; border-radius:999px; font-size:13px; background:#fffcf5; color:var(--ink); }
  .tab-btn.is-active { background:var(--green); color:#fff; border-color:var(--green); font-weight:600; }
  .search-input { flex:1 1 150px; max-width:220px; padding:4px 9px; font-size:13px; border-radius:999px; }
  .mini-btn { padding:4px 10px; font-size:13px; border-radius:999px; background:var(--warm); }
  .solo-btn.is-active { background:var(--red); color:#fff; border-color:var(--red); font-weight:600; }
  .heroine-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; width:100%; }
  .heroine-card {
    text-align:left; padding:10px 11px; border:1px solid var(--line); border-radius:5px; background:#fffdf8;
    display:flex; flex-direction:column; gap:5px; position:relative;
  }
  .heroine-card:hover { border-color:var(--green); background:#faf7ed; }
  .heroine-card.is-selected {
    border:2px solid var(--green); background:var(--green-soft); padding:9px 10px;
    box-shadow:0 2px 7px rgba(36,81,68,.12);
  }
  .card-top { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:5px; }
  .heroine-name { font:700 16px/1.3 "STSong","SimSun",serif; color:var(--ink); }
  .heroine-card.is-selected .heroine-name { color:var(--green); }
  .tag-row { display:flex; flex-wrap:wrap; gap:4px; align-items:center; }
  .tag { display:inline-block; font-size:11.5px; line-height:1.35; padding:1px 6px; border-radius:3px; border:1px solid var(--line); background:var(--paper); color:var(--muted); }
  .tag-zheng { color:var(--green); border-color:#9ab7ab; background:#edf4f0; }
  .tag-zhongli { color:var(--gold); border-color:#d5be93; background:var(--gold-soft); }
  .tag-mo { color:var(--red); border-color:#cfa296; background:var(--red-soft); }
  .heroine-epithet { font-size:12.5px; font-weight:600; color:var(--green); }
  .heroine-hook {
    font-size:12.5px; color:var(--ink); line-height:1.45;
    display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden;
  }
  .heroine-quote {
    margin-top:auto; padding-top:4px; border-top:1px dashed var(--line);
    font-style:italic; font-size:12.5px; color:#3c4a3e;
    display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden;
  }
  .solo-banner { width:100%; padding:9px 11px; border-radius:4px; background:var(--warm); border-left:3px solid var(--red); font-size:13px; }
  .pill-row { display:flex; flex-wrap:wrap; gap:6px; width:100%; margin-bottom:9px; }
  .role-pill { padding:5px 12px; border-radius:999px; font-size:13.5px; background:#fffcf5; }
  .role-pill.is-active { background:var(--green); color:#fff; border-color:var(--green); font-weight:600; }
  details.advanced-panel { width:100%; margin-top:10px; border:1px dashed var(--line); border-radius:5px; background:var(--paper-soft); padding:7px 11px; }
  details.advanced-panel summary { cursor:pointer; color:var(--muted); font-size:13.5px; font-weight:600; user-select:none; }
  details.advanced-panel[open] summary { margin-bottom:9px; color:var(--green); }
  .preview-card { width:100%; margin:8px 0 0; padding:9px 11px; background:var(--warm); border-left:3px solid var(--green); font-size:13px; color:var(--ink); }
  .preview-card strong { color:var(--green); }
  .status { min-height:1.55em; color:var(--green); font-weight:600; overflow-wrap:anywhere; }
  .status[data-error="true"] { color:var(--red); }
  #transcript { min-height:150px; max-height:460px; overflow:auto; border-block:1px solid var(--line); margin:12px 0; }
  .floor { border-bottom:1px dotted var(--line); margin:0; padding:9px 4px; white-space:pre-wrap; overflow-wrap:anywhere; }
  .floor strong { display:block; color:var(--green); font-size:13px; margin-bottom:2px; }
  #live { margin:0 0 12px; padding:9px; border-left:3px solid var(--green); background:#eaf0e8; white-space:pre-wrap; overflow-wrap:anywhere; }
  #composer { align-items:stretch; flex-direction:column; }
  .reply-chips-box { padding:8px 10px; background:var(--paper-soft); border:1px solid var(--line); border-radius:5px; margin-bottom:4px; }
  .reply-chips-title { font-size:12.5px; color:var(--green); font-weight:600; margin-bottom:6px; display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; }
  .reply-chips-list { display:flex; flex-direction:column; gap:6px; }
  .reply-chip-row { display:flex; gap:6px; align-items:stretch; }
  .reply-chip {
    flex:1; text-align:left; padding:6px 11px; border-radius:14px; font-size:13px;
    background:#fffdf8; border:1px solid #b8c9bf; color:var(--ink); line-height:1.4;
  }
  .reply-chip:hover:not(:disabled) { background:var(--green-soft); border-color:var(--green); }
  .reply-send-now { flex:0 0 auto; padding:5px 10px; border-radius:14px; font-size:12.5px; background:var(--warm); color:var(--green); border-color:#b8c9bf; font-weight:600; }
  .row+.row, form+.row, .row+form { margin-top:9px; }
  pre { max-height:560px; padding:10px; border-top:1px solid var(--line); overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; font:13px/1.5 Consolas,monospace; }
  [hidden] { display:none!important; }
  @media(max-width:820px) {
    .layout { grid-template-columns:minmax(0,1fr); }
    .heroine-grid { grid-template-columns:minmax(0,1fr); }
    main { margin-top:14px; }
  }
</style>
</head>
<body>
<main>
  <header>
    <div>
      <h1>五域万世纪 · 本地验收</h1>
      <span class="quiet">三秒选女主结缘入世 · 落地即见第一幕互动与破冰话头</span>
    </div>
    <span class="badge">开发模式</span>
  </header>
  <div class="layout">
    <div>
      <section aria-labelledby="opening-title">
        <h2 id="opening-title">入世定位开场</h2>
        <form id="create">
          <input type="hidden" id="openingHeroineId" value="">

          <div class="step-block">
            <div class="step-head">
              <h3><span class="step-num">第一步</span>选一位初见结缘的女主</h3>
              <span id="heroineCount" class="quiet">正在载入五域名录……</span>
            </div>
            <div class="toolbar">
              <div class="tab-bar" id="heroineTabs" role="tablist" aria-label="女主地域筛选">
                <button type="button" class="tab-btn is-active" data-filter="featured">精选推荐</button>
                <button type="button" class="tab-btn" data-filter="dongcang">东苍</button>
                <button type="button" class="tab-btn" data-filter="xihuang">西荒</button>
                <button type="button" class="tab-btn" data-filter="nanman">南蛮</button>
                <button type="button" class="tab-btn" data-filter="beihai">北海</button>
              </div>
              <input id="heroineSearch" class="search-input" type="search" maxlength="40" placeholder="搜姓名 / 地点 / 印象…" aria-label="搜索女主">
              <button type="button" class="mini-btn" id="shuffleHeroines">换一批</button>
              <button type="button" class="mini-btn solo-btn" id="soloToggle" aria-pressed="false">独自入世（不指定）</button>
            </div>
            <div id="soloBanner" class="solo-banner" hidden>当前为<strong>独自入世</strong>模式：不预设初见女主，按下方身份与地域自由踏入坊市；点击任意女主卡片即可恢复初见结缘。</div>
            <div id="heroineGrid" class="heroine-grid" aria-label="初见结缘女主卡片列表"></div>
          </div>

          <div class="step-block">
            <div class="step-head">
              <h3><span class="step-num">第二步</span>选「我」的身份定位与心头执念</h3>
              <span id="roleTagline" class="quiet">一囊散晶，凭手艺与眼力走四方</span>
            </div>
            <div id="rolePills" class="pill-row" role="radiogroup" aria-label="入世身份定位">
              <button type="button" class="role-pill" data-role="sect_disciple">宗门初入弟子</button>
              <button type="button" class="role-pill is-active" data-role="wandering_folk">坊市江湖散修</button>
              <button type="button" class="role-pill" data-role="legacy_heir">残脉守器传人</button>
              <button type="button" class="role-pill" data-role="reincarnated">轮回转世客</button>
              <button type="button" class="role-pill" data-role="custom">完全自定义</button>
            </div>
            <div id="customRoleWrap" class="row" style="width:100%;margin-bottom:8px" hidden>
              <label>自定义身份名号<input id="customRoleLabel" maxlength="40" placeholder="如：青溪抄书寒士、游方绘卷画客"></label>
            </div>
            <div class="row" style="width:100%">
              <label style="flex:0 1 145px">我的姓名<input id="name" required maxlength="80" value="归舟"></label>
              <label style="flex:1 1 260px">随身执念<input id="obsession" required maxlength="160" value="走到五域尽头，看清这方天地与众生道途的真相"></label>
              <button type="button" class="accent" id="randomRoll">天机一签</button>
              <button type="submit" class="primary" id="newSave">踏入五域</button>
            </div>
          </div>

          <details class="advanced-panel" id="advancedSettings">
            <summary>更多进阶设定（道途倾向、起始地域、落脚地点、开场方式、存档模式、已建存档切换）</summary>
            <div class="grid-row">
              <label hidden>身份同步下拉
                <select id="rolePosition">
                  <option value="sect_disciple">宗门初入弟子</option>
                  <option value="wandering_folk" selected>坊市江湖散修</option>
                  <option value="legacy_heir">残脉守器传人</option>
                  <option value="reincarnated">轮回转世客</option>
                  <option value="custom">完全自定义</option>
                </select>
              </label>
              <label>道途倾向
                <select id="pathTendency">
                  <option value="zheng">正道·守戒明心</option>
                  <option value="zhongli" selected>中立·随心逐道</option>
                  <option value="mo">魔道·纵执掠道</option>
                </select>
              </label>
              <label>起始地域
                <select id="region">
                  <option value="dongcang">东苍</option>
                  <option value="xihuang">西荒</option>
                  <option value="nanman">南蛮</option>
                  <option value="beihai">北海</option>
                </select>
              </label>
              <label>落脚地点
                <select id="startingLocation">
                  <option value="">默认起始地点</option>
                </select>
              </label>
              <label>开场方式
                <select id="openingMode">
                  <option value="curated" selected>典藏开场（零消耗秒开）</option>
                  <option value="llm">主笔润色（离线自动回退）</option>
                </select>
              </label>
              <label>存档模式
                <select id="mode">
                  <option value="formal">正式档</option>
                  <option value="sandbox">沙盒档</option>
                </select>
              </label>
              <label>已建存档切换
                <select id="saves"><option value="">选择存档</option></select>
              </label>
            </div>
          </details>

          <div id="openingPreview" class="preview-card">正在载入五域入世风物与初见名录……</div>
        </form>
      </section>

      <section>
        <h2>对话</h2>
        <div id="clock" class="quiet">尚未选档</div>
        <div id="transcript" aria-label="活动分支对话" tabindex="0"></div>
        <div id="live" hidden></div>
        <form id="composer">
          <div id="suggestedRepliesBox" class="reply-chips-box" hidden>
            <div class="reply-chips-title">
              <span>破冰快捷回复（点话头填入输入框可改字，点「直发」即刻接话）</span>
              <span class="quiet">第一步不知聊什么？点下面任意一句即可</span>
            </div>
            <div id="suggestedRepliesList" class="reply-chips-list"></div>
          </div>
          <label>玩家发言<textarea id="input" rows="3" required placeholder="点上方破冰话头，或直接写下你的第一句话……"></textarea></label>
          <div class="row">
            <button class="primary" id="send" disabled>发送</button>
            <button type="button" id="stop" disabled>停笔</button>
            <button type="button" id="swipe" disabled>换一版（Swipe）</button>
            <button type="button" id="selectReply" disabled>选定这版</button>
            <button type="button" id="continueReply" disabled>续写</button>
            <button type="button" id="season" disabled>渡过本年</button>
          </div>
        </form>
        <p id="status" class="status" role="status" aria-live="polite">正在读取存档。</p>
      </section>
    </div>

    <aside aria-labelledby="inspect-title">
      <h2 id="inspect-title">上下文透视</h2>
      <div class="row">
        <label>回合<select id="round"><option value="">尚无回合</option></select></label>
        <button id="snapshot" disabled>召回和预算</button>
        <button id="diff" disabled>与上一回合对比</button>
      </div>
      <p class="quiet" id="overview">发送后，这里会显示主笔拿到了哪些词条、四个槽位各用了多少字。</p>
      <pre id="inspector" aria-label="上下文透视详情" tabindex="0"></pre>
    </aside>
  </div>
</main>
<script>
'use strict';
const el = (id) => document.getElementById(id);
const url = encodeURIComponent;
const HEROINE_PAGE_SIZE = 8;
let save, active, activeParentRole, candidate, stream, running, busy = false, inspectorRequest = 0;
let seasonIndex;
let rounds = [];
let openingCatalog = null;
let heroineFilter = 'featured';
let heroinePageOffset = 0;
let soloMode = false;
const suggestedRepliesBySave = new Map();

const labels = { allow:'已记录', soften:'待续', reject:'未成', not_needed:'日常' };
const regionNames = { dongcang:'东苍', xihuang:'西荒', nanman:'南蛮', beihai:'北海' };
const alignmentLabels = { zheng:'正', zhongli:'中立', mo:'魔' };
const roleLabels = {
  sect_disciple:'宗门初入弟子',
  wandering_folk:'坊市江湖散修',
  legacy_heir:'残脉守器传人',
  reincarnated:'轮回转世客',
  custom:'自在行客',
};
const pathLabels = {
  zheng:'正道·守戒明心',
  zhongli:'中立·随心逐道',
  mo:'魔道·纵执掠道',
};
const channel = (node, op) => '/api/nodes/' + url(node) + '/' + op;

function status(text, error = false) {
  el('status').textContent = text;
  el('status').dataset.error = String(error);
}

async function api(path, method = 'GET', data) {
  const options = { method };
  if (data !== undefined) {
    options.headers = { 'Content-Type':'application/json' };
    options.body = JSON.stringify(data);
  }
  const response = await fetch(path, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || result.reason || '请求失败（' + response.status + '）');
  return result;
}

const savePath = () => '/api/saves/' + url(save);
function pickRandom(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function findSelectedHeroine() {
  if (soloMode || !openingCatalog?.heroines?.length) return null;
  const currentId = el('openingHeroineId').value;
  return openingCatalog.heroines.find((h) => h.id === currentId) || null;
}

function filteredHeroines() {
  const all = openingCatalog?.heroines || [];
  const q = el('heroineSearch').value.trim().toLowerCase();
  return all.filter((item) => {
    if (heroineFilter === 'featured' && !q && !item.featured) return false;
    if (heroineFilter !== 'featured' && item.region !== heroineFilter) return false;
    if (!q) return true;
    const hay = [item.title, item.locationTitle, item.epithet, item.publicHook, regionNames[item.region] || ''].join(' ').toLowerCase();
    return hay.includes(q);
  });
}

function updateCtaAndSoloState() {
  const heroine = findSelectedHeroine();
  el('soloToggle').classList.toggle('is-active', soloMode);
  el('soloToggle').setAttribute('aria-pressed', String(soloMode));
  el('soloBanner').hidden = !soloMode;
  el('newSave').textContent = heroine
    ? '与〈' + heroine.title + '〉初见 · 踏入五域'
    : (soloMode ? '独自入世 · 踏入五域' : '踏入五域');
}

function selectHeroine(heroine, shouldRender = true) {
  if (!heroine) {
    soloMode = true;
    el('openingHeroineId').value = '';
    updateCtaAndSoloState();
    if (shouldRender) renderHeroineCards();
    updateOpeningPreview();
    return;
  }
  soloMode = false;
  el('openingHeroineId').value = heroine.id;
  el('region').value = heroine.region;
  populateLocationsForRegion(heroine.locationId, heroine);
  updateCtaAndSoloState();
  if (shouldRender) renderHeroineCards();
  updateOpeningPreview();
}

function renderHeroineCards() {
  const grid = el('heroineGrid');
  const totalRoster = openingCatalog?.heroines?.length || 0;
  const list = filteredHeroines();
  const countEl = el('heroineCount');
  if (!totalRoster) {
    countEl.textContent = '名录载入中';
    grid.replaceChildren();
    return;
  }
  if (!list.length) {
    countEl.textContent = '没有匹配的女主，可清空搜索词或切换地域';
    const empty = document.createElement('div');
    empty.className = 'quiet';
    empty.textContent = '未找到符合筛选条件的初见女主。';
    grid.replaceChildren(empty);
    return;
  }
  const start = heroinePageOffset % list.length;
  const page = [];
  const take = Math.min(HEROINE_PAGE_SIZE, list.length);
  for (let i = 0; i < take; i++) {
    page.push(list[(start + i) % list.length]);
  }
  const filterTitle = heroineFilter === 'featured' ? '精选推荐' : (regionNames[heroineFilter] || heroineFilter);
  countEl.textContent = filterTitle + ' ' + list.length + ' 位（全凡域共 ' + totalRoster + ' 位可结缘）';

  const selectedId = soloMode ? '' : el('openingHeroineId').value;
  const cards = page.map((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'heroine-card' + (item.id === selectedId ? ' is-selected' : '');
    btn.dataset.heroineId = item.id;
    btn.setAttribute('aria-pressed', String(item.id === selectedId));

    const top = document.createElement('div');
    top.className = 'card-top';
    const nameEl = document.createElement('span');
    nameEl.className = 'heroine-name';
    nameEl.textContent = (item.id === selectedId ? '✓ ' : '') + item.title;

    const tags = document.createElement('span');
    tags.className = 'tag-row';
    const alignTag = document.createElement('span');
    alignTag.className = 'tag tag-' + item.alignment;
    alignTag.textContent = alignmentLabels[item.alignment] || '中立';
    const locTag = document.createElement('span');
    locTag.className = 'tag';
    locTag.textContent = (regionNames[item.region] || item.region) + ' · ' + item.locationTitle;
    tags.append(alignTag, locTag);
    top.append(nameEl, tags);

    const epithet = document.createElement('div');
    epithet.className = 'heroine-epithet';
    epithet.textContent = item.epithet;

    const hook = document.createElement('div');
    hook.className = 'heroine-hook';
    hook.textContent = item.publicHook;

    const quote = document.createElement('div');
    quote.className = 'heroine-quote';
    quote.textContent = '「' + item.firstLine + '」';

    btn.append(top, epithet, hook, quote);
    btn.addEventListener('click', () => selectHeroine(item, true));
    return btn;
  });
  grid.replaceChildren(...cards);
}

function syncRolePillsAndCustom() {
  const roleId = el('rolePosition').value;
  for (const btn of el('rolePills').querySelectorAll('.role-pill')) {
    const activeRole = btn.dataset.role === roleId;
    btn.classList.toggle('is-active', activeRole);
    btn.setAttribute('aria-checked', String(activeRole));
  }
  const rolePreset = openingCatalog?.rolePositions?.find((item) => item.id === roleId);
  if (rolePreset?.tagline) el('roleTagline').textContent = rolePreset.tagline;
  const isCustom = roleId === 'custom';
  el('customRoleWrap').hidden = !isCustom;
  el('customRoleLabel').required = isCustom;
  if (isCustom && !el('customRoleLabel').value.trim()) {
    const pool = openingCatalog?.randomPool?.customRoleLabels;
    el('customRoleLabel').value = pool?.length ? pool[0] : '青溪抄书寒士';
  }
}

function populateLocationsForRegion(preferredId, pinnedHeroine) {
  const regionId = el('region').value;
  const regionMeta = openingCatalog?.regions?.find((item) => item.id === regionId);
  const select = el('startingLocation');
  const options = [];
  const seen = new Set();
  const heroine = pinnedHeroine ?? findSelectedHeroine();
  if (heroine && heroine.region === regionId && heroine.locationId) {
    options.push(new Option(heroine.locationTitle + ' · ' + heroine.title + '常驻', heroine.locationId));
    seen.add(heroine.locationId);
  }
  const roleId = el('rolePosition').value;
  for (const loc of regionMeta?.locations || []) {
    if (seen.has(loc.id)) continue;
    seen.add(loc.id);
    const rec = loc.recommendedFor?.includes(roleId) ? ' · 契合' : '';
    options.push(new Option(loc.title + rec, loc.id));
  }
  if (!options.length) {
    select.replaceChildren(new Option('默认起始地点', ''));
    updateOpeningPreview();
    return;
  }
  select.replaceChildren(...options);
  if (preferredId && seen.has(preferredId)) {
    select.value = preferredId;
  } else if (heroine && heroine.region === regionId && seen.has(heroine.locationId)) {
    select.value = heroine.locationId;
  } else {
    const recommended = regionMeta?.locations?.find((loc) => loc.recommendedFor?.includes(roleId));
    select.value = recommended?.id || regionMeta?.defaultLocationId || options[0].value;
  }
  updateOpeningPreview();
}

function updateOpeningPreview() {
  const preview = el('openingPreview');
  if (!openingCatalog) {
    preview.textContent = '按所选女主、身份与执念踏入五域，自动生成专属初见互动开场白。';
    return;
  }
  const roleId = el('rolePosition').value;
  const rolePreset = openingCatalog.rolePositions.find((item) => item.id === roleId);
  const pathPreset = openingCatalog.pathTendencies.find((item) => item.id === el('pathTendency').value);
  const regionMeta = openingCatalog.regions.find((item) => item.id === el('region').value);
  const loc = regionMeta?.locations?.find((item) => item.id === el('startingLocation').value);
  const heroine = findSelectedHeroine();
  const roleTitle = roleId === 'custom'
    ? (el('customRoleLabel').value.trim() || '自定义行客')
    : (rolePreset?.nameZh || roleId);

  preview.replaceChildren();
  const head = document.createElement('strong');
  if (heroine) {
    const locName = loc?.title || heroine.locationTitle;
    head.textContent = '【与 ' + heroine.title + ' 初见 · ' + (regionMeta?.nameZh || regionNames[heroine.region]) + ' · ' + locName + '】' + roleTitle + '｜' + (pathPreset?.nameZh || '');
    const body = document.createTextNode(' ' + heroine.publicHook + ' 初见第一句：「' + heroine.firstLine + '」');
    preview.append(head, body);
  } else {
    const npcs = loc?.featuredNpcs?.length ? ' · 常驻人物：' + loc.featuredNpcs.map((n) => n.title).join('、') : '';
    head.textContent = '【独自入世 · ' + (regionMeta?.nameZh || '') + ' · ' + (loc?.title || '起始坊市') + '】' + roleTitle + '｜' + (pathPreset?.nameZh || '');
    const body = document.createTextNode(' ' + (rolePreset?.tagline ? rolePreset.tagline + '。' : '') + (loc?.atmosphere || '') + npcs);
    preview.append(head, body);
  }
}

function renderSuggestedReplies() {
  const box = el('suggestedRepliesBox');
  const listEl = el('suggestedRepliesList');
  const hasUserTurn = active?.role === 'user' || activeParentRole === 'user';
  const replies = (save && !hasUserTurn) ? (suggestedRepliesBySave.get(save) || []) : [];
  if (!replies.length || !active || running || candidate) {
    box.hidden = true;
    listEl.replaceChildren();
    return;
  }
  box.hidden = false;
  const rows = replies.map((text) => {
    const row = document.createElement('div');
    row.className = 'reply-chip-row';

    const fillBtn = document.createElement('button');
    fillBtn.type = 'button';
    fillBtn.className = 'reply-chip';
    fillBtn.textContent = '💬 ' + text;
    fillBtn.addEventListener('click', () => {
      el('input').value = text;
      el('input').focus();
      status('已填入破冰话头，可直接点「发送」或按心意微调措辞。');
    });

    const sendNowBtn = document.createElement('button');
    sendNowBtn.type = 'button';
    sendNowBtn.className = 'reply-send-now';
    sendNowBtn.textContent = '直发';
    sendNowBtn.addEventListener('click', () => {
      el('input').value = text;
      submitCurrentInput();
    });

    row.append(fillBtn, sendNowBtn);
    return row;
  });
  listEl.replaceChildren(...rows);
}

async function loadOpeningCatalog() {
  try {
    openingCatalog = await api('/api/opening/options');
    el('rolePosition').replaceChildren(...openingCatalog.rolePositions.map((item) =>
      new Option(item.nameZh, item.id, item.id === 'wandering_folk', item.id === 'wandering_folk')));
    el('pathTendency').replaceChildren(...openingCatalog.pathTendencies.map((item) =>
      new Option(item.nameZh, item.id, item.id === 'zhongli', item.id === 'zhongli')));
    el('region').replaceChildren(...openingCatalog.regions.map((item) =>
      new Option(item.nameZh + ' · ' + item.epithet.split(' · ')[0], item.id)));
    syncRolePillsAndCustom();
    const firstHeroine = openingCatalog.heroines?.[0] || null;
    if (firstHeroine) {
      selectHeroine(firstHeroine, true);
    } else {
      populateLocationsForRegion();
      updateCtaAndSoloState();
    }
  } catch {
    updateOpeningPreview();
  }
}

function rollRandomCharacter() {
  const pool = openingCatalog?.randomPool;
  const regions = openingCatalog?.regions || [{ id:'dongcang', locations:[] }, { id:'xihuang', locations:[] }, { id:'nanman', locations:[] }, { id:'beihai', locations:[] }];
  const roles = openingCatalog?.rolePositions || [{ id:'sect_disciple' }, { id:'wandering_folk' }, { id:'legacy_heir' }, { id:'reincarnated' }, { id:'custom' }];
  const paths = openingCatalog?.pathTendencies || [{ id:'zheng' }, { id:'zhongli' }, { id:'mo' }];
  const chosenRole = pickRandom(roles);
  const chosenPath = pickRandom(paths);

  if (pool) {
    el('name').value = pickRandom(pool.surnames) + pickRandom(pool.givenNames);
  }
  el('rolePosition').value = chosenRole.id;
  el('pathTendency').value = chosenPath.id;
  if (chosenRole.id === 'custom') {
    el('customRoleLabel').value = pool?.customRoleLabels?.length ? pickRandom(pool.customRoleLabels) : '游方绘卷画客';
  }
  syncRolePillsAndCustom();

  let chosenRegionId;
  if (!soloMode && openingCatalog?.heroines?.length) {
    const candidatePool = filteredHeroines();
    const pickedHeroine = pickRandom(candidatePool.length ? candidatePool : openingCatalog.heroines);
    chosenRegionId = pickedHeroine.region;
    selectHeroine(pickedHeroine, true);
  } else {
    const chosenRegion = pickRandom(regions);
    chosenRegionId = chosenRegion.id;
    el('region').value = chosenRegion.id;
    const loc = chosenRegion.locations?.length ? pickRandom(chosenRegion.locations) : undefined;
    populateLocationsForRegion(loc?.id);
  }

  if (pool?.obsessions?.length) {
    const matched = pool.obsessions.filter((o) =>
      (!o.region || o.region === chosenRegionId) && (!o.rolePosition || o.rolePosition === chosenRole.id));
    const picked = pickRandom(matched.length ? matched : pool.obsessions);
    el('obsession').value = picked.text;
  }
  updateOpeningPreview();
  const heroine = findSelectedHeroine();
  status(heroine
    ? '天机一签已落定：将与「' + heroine.title + '」在' + heroine.locationTitle + '初见！'
    : '天机一签已落定，点击「独自入世 · 踏入五域」即可开启第一幕。');
}

function controls() {
  const blocked = busy || !!running;
  const hasHead = !!active;
  const assistant = active?.role === 'narrator' && !active.sealed && activeParentRole === 'user';
  el('newSave').disabled = el('randomRoll').disabled = el('saves').disabled = blocked;
  el('send').disabled = blocked || !hasHead || !!candidate;
  el('swipe').disabled = blocked || !assistant;
  el('continueReply').disabled = blocked || !assistant || !!candidate;
  el('season').disabled = blocked || !save || !!candidate;
  el('stop').disabled = !running;
  el('selectReply').disabled = blocked || !candidate;
  const index = rounds.indexOf(el('round').value);
  el('snapshot').disabled = index < 0;
  el('diff').disabled = index <= 0;
  renderSuggestedReplies();
}

function renderPath(nodes, head) {
  const index = new Map(nodes.map((node) => [node.id, node]));
  active = index.get(head) || (head && { id:head });
  activeParentRole = active?.parentId ? index.get(active.parentId)?.role : undefined;
  const path = [];
  for (let node = index.get(head); node; node = index.get(node.parentId)) path.push(node);
  const floors = path.reverse().filter((n) => !n.hidden && n.content).map((node) => {
    const row = document.createElement('p');
    row.className = 'floor';
    const title = document.createElement('strong');
    const isOpening = node.role === 'narrator' && (!node.parentId || index.get(node.parentId)?.role === 'system_note');
    title.textContent = node.role === 'user' ? '你' : isOpening ? '入世序幕' : node.role === 'narrator' ? '主笔' : '纪事';
    row.append(title, document.createTextNode(node.content));
    return row;
  });
  if (path[0]?.parentId) {
    const omitted = document.createElement('p');
    omitted.className = 'quiet';
    omitted.textContent = '只展示当前分支末尾，较早楼层已省略。';
    floors.unshift(omitted);
  }
  el('transcript').replaceChildren(...floors);
  el('transcript').scrollTop = el('transcript').scrollHeight;
}

async function refresh() {
  const path = savePath();
  const [detail, state, tree] = await Promise.all([api(path), api(path + '/state'), api(path + '/tree?depth=100')]);
  const clock = detail.clock;
  seasonIndex = clock?.seasonIndex;
  const mode = detail.mode === 'formal' ? '正式档' : '沙盒档';
  const player = state?.player;
  const roleTag = player?.rolePosition
    ? ' · ' + (player.rolePosition === 'custom' && player.customRoleLabel ? player.customRoleLabel : (roleLabels[player.rolePosition] || player.rolePosition))
    : '';
  const pathTag = player?.pathTendency ? '（' + (pathLabels[player.pathTendency] || player.pathTendency) + '）' : '';
  const presentHeroine = state?.scene?.npcIds?.length === 1 && openingCatalog?.heroines
    ? openingCatalog.heroines.find((h) => h.id === state.scene.npcIds[0])
    : null;
  const sceneTag = presentHeroine ? ' · 同场：' + presentHeroine.title : '';
  el('clock').textContent = (clock
    ? mode + ' · 第 ' + clock.year + ' 年 ' + '春夏秋冬'[clock.season] + '季 · 第 ' + clock.dayInSeason + ' 日 · 时辰 ' + clock.shichen
    : mode) + roleTag + pathTag + sceneTag;
  const head = detail.activeHead;
  const nodes = head && !tree.nodes.some((node) => node.id === head)
    ? (await api(path + '/tree?from=' + url(head) + '&depth=0')).nodes : tree.nodes;
  renderPath(nodes, head);
  controls();
}

async function listSaves(selected) {
  const saves = await api('/api/saves');
  el('saves').replaceChildren(new Option('选择存档',''), ...saves.map((item) =>
    new Option(item.name + (item.mode === 'formal' ? ' · 正式档' : ' · 沙盒档'), item.saveId)));
  el('saves').value = selected || saves[0]?.saveId || '';
}

async function choose(next) {
  save = next;
  active = activeParentRole = candidate = undefined;
  seasonIndex = undefined;
  rounds = [];
  el('round').replaceChildren(new Option('尚无回合',''));
  el('inspector').textContent = '';
  el('overview').textContent = '选中回合后可以查看模型收到的词条和预算。';
  el('live').hidden = true;
  if (next) await refresh();
  else {
    el('transcript').replaceChildren();
    el('clock').textContent = '尚未选档';
    controls();
  }
}

async function inspect(turnId = el('round').value, previous) {
  if (!turnId) return;
  const ticket = ++inspectorRequest;
  const data = await api('/api/inspector/' + url(turnId) + (previous ? '?diff=' + url(previous) : ''));
  if (ticket !== inspectorRequest || el('round').value !== turnId) return;
  el('overview').textContent = previous
    ? '新增 ' + data.added.length + ' 条 · 减少 ' + data.removed.length + ' 条 · 降级 ' + data.downgraded.length + ' 条'
    : '候选 ' + data.candidates.length + ' 条 · 总预算 ' + data.budget.total + ' 字'
      + (data.vector ? ' · 向量 ' + ({ok:'已用',disabled:'关闭',unavailable:'不可用',timeout:'超时'}[data.vector] || data.vector) : '');
  el('inspector').textContent = JSON.stringify(data, null, 2);
}

function requestInspector(previous) {
  controls();
  const pending = inspect(el('round').value, previous);
  const ticket = inspectorRequest;
  pending.catch((err) => { if (ticket === inspectorRequest) el('overview').textContent = err.message; });
}

async function action(fn) {
  if (busy) return;
  busy = true;
  controls();
  try { await fn(); } catch (err) { status(err.message, true); }
  finally { busy = false; controls(); }
}

function observe(turnId, kind) {
  running = turnId;
  rounds.push(turnId);
  el('round').replaceChildren(...rounds.map((id, index) => new Option('回合 ' + (index + 1), id)));
  el('round').value = turnId;
  el('inspector').textContent = '';
  el('overview').textContent = '正在准备这一回合的上下文。';
  el('live').textContent = '';
  el('live').hidden = false;
  status('等待主笔接笔。');
  const segments = new Map();
  let previewRequested = false;
  const source = new EventSource('/api/turns/' + url(turnId) + '/stream');
  stream = source;
  function ended() {
    source.close();
    if (stream === source) { stream = running = undefined; controls(); }
  }
  source.addEventListener('open', () => status('主笔已接笔。'));
  source.addEventListener('verdict', (event) => {
    const verdict = JSON.parse(event.data);
    status('因果记录 · ' + (labels[verdict.verdict] || verdict.verdict));
  });
  source.addEventListener('token', (event) => {
    el('live').textContent += JSON.parse(event.data).delta;
    if (!previewRequested && el('round').value === turnId) {
      previewRequested = true;
      inspect(turnId).catch(() => {});
    }
  });
  source.addEventListener('segment', (event) => {
    const part = JSON.parse(event.data);
    segments.set(part.index, part.text);
  });
  source.addEventListener('done', async (event) => {
    const data = JSON.parse(event.data);
    source.close();
    try {
      if (kind === 'swipe' || (kind === 'continue' && data.status === 'aborted')) candidate = data.nodeId;
      if (segments.size) {
        el('live').textContent = [...segments].sort((a,b) => a[0] - b[0]).map((part) => part[1]).join('\n');
      }
      await refresh();
      if (!candidate) el('live').hidden = true;
      status(data.status === 'aborted' ? '已停笔，保留已写内容。'
        : candidate ? '备选已写好，点「选定这版」后才会用它继续。' : '回复已落盘。');
      if (el('round').value === turnId) requestInspector();
    } catch (err) {
      status(err.message, true);
    } finally {
      ended();
    }
  });
  source.addEventListener('error', (event) => {
    if (typeof event.data === 'string') {
      const problem = JSON.parse(event.data);
      ended();
      status(problem.message || '生成中止。', true);
      refresh().catch(() => {});
    } else if (source.readyState === EventSource.CLOSED) {
      ended();
      status('无法连接回合事件。请检查服务和当前存档。', true);
      refresh().catch(() => {});
    } else {
      status('连接暂时断开，正在从最后一条事件续接。');
    }
  });
  controls();
}

function submitCurrentInput() {
  action(async () => {
    if (!active || running || candidate) return;
    const input = el('input').value.trim();
    if (!input) return;
    const result = await api(savePath() + '/turns', 'POST', { headNodeId: active.id, input });
    el('input').value = '';
    if (save) suggestedRepliesBySave.delete(save);
    observe(result.turnId, 'normal');
  });
}

for (const tabBtn of el('heroineTabs').querySelectorAll('.tab-btn')) {
  tabBtn.addEventListener('click', () => {
    heroineFilter = tabBtn.dataset.filter || 'featured';
    heroinePageOffset = 0;
    for (const other of el('heroineTabs').querySelectorAll('.tab-btn')) {
      other.classList.toggle('is-active', other === tabBtn);
    }
    renderHeroineCards();
  });
}
el('heroineSearch').addEventListener('input', () => {
  heroinePageOffset = 0;
  renderHeroineCards();
});
el('shuffleHeroines').addEventListener('click', () => {
  const list = filteredHeroines();
  if (list.length <= HEROINE_PAGE_SIZE) {
    // Rotate by 2 even on small lists so user gets fresh visual ordering
    heroinePageOffset = (heroinePageOffset + 2) % Math.max(1, list.length);
  } else {
    heroinePageOffset = (heroinePageOffset + HEROINE_PAGE_SIZE) % list.length;
  }
  renderHeroineCards();
});
el('soloToggle').addEventListener('click', () => {
  if (soloMode) {
    const list = filteredHeroines();
    const first = list[0] || openingCatalog?.heroines?.[0] || null;
    selectHeroine(first, true);
  } else {
    selectHeroine(null, true);
  }
});

for (const pillBtn of el('rolePills').querySelectorAll('.role-pill')) {
  pillBtn.addEventListener('click', () => {
    el('rolePosition').value = pillBtn.dataset.role || 'wandering_folk';
    syncRolePillsAndCustom();
    populateLocationsForRegion(el('startingLocation').value);
  });
}
el('rolePosition').addEventListener('change', () => {
  syncRolePillsAndCustom();
  populateLocationsForRegion(el('startingLocation').value);
});
el('customRoleLabel').addEventListener('input', updateOpeningPreview);
el('pathTendency').addEventListener('change', updateOpeningPreview);
el('region').addEventListener('change', () => {
  const heroine = findSelectedHeroine();
  if (heroine && heroine.region !== el('region').value) {
    soloMode = true;
    el('openingHeroineId').value = '';
    updateCtaAndSoloState();
    renderHeroineCards();
  }
  populateLocationsForRegion();
});
el('startingLocation').addEventListener('change', updateOpeningPreview);
el('randomRoll').addEventListener('click', rollRandomCharacter);

el('create').addEventListener('submit', (event) => {
  event.preventDefault();
  action(async () => {
    const name = el('name').value.trim();
    const rolePosition = el('rolePosition').value;
    const customRoleLabel = el('customRoleLabel').value.trim();
    const startingLocationId = el('startingLocation').value;
    const heroine = findSelectedHeroine();
    const saveDisplayName = heroine ? (name + '·初见' + heroine.title) : name;
    const draft = {
      name,
      originRegion: el('region').value,
      obsession: el('obsession').value.trim(),
      rolePosition,
      ...(rolePosition === 'custom' && customRoleLabel ? { customRoleLabel } : {}),
      pathTendency: el('pathTendency').value,
      ...(startingLocationId ? { startingLocationId } : {}),
      ...(heroine ? { openingHeroineId: heroine.id } : {}),
    };
    const result = await api('/api/saves', 'POST', {
      name: saveDisplayName,
      mode: el('mode').value,
      character: draft,
      generateOpening: true,
      openingMode: el('openingMode').value,
    });
    if (result.opening?.suggestedReplies?.length) {
      suggestedRepliesBySave.set(result.saveId, result.opening.suggestedReplies);
    }
    await listSaves(result.saveId);
    await choose(result.saveId);
    const locTitle = result.opening?.locationTitle || '五域';
    const heroineTitle = result.opening?.heroineTitle;
    status(heroineTitle
      ? '已抵达' + locTitle + '并与「' + heroineTitle + '」初见！点下方破冰话头即可开口。'
      : '已踏入' + locTitle + '，开场序幕已展卷，请发出第一句话。');
    el('input').focus();
  });
});

el('saves').addEventListener('change', () => action(async () => {
  await choose(el('saves').value);
  status(save ? '档案已切换。' : '尚未选档。');
}));
el('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  submitCurrentInput();
});
el('stop').addEventListener('click', () => {
  if (!running) return;
  el('stop').disabled = true;
  api('/api/turns/' + url(running) + '/abort','POST').catch((err) => { status(err.message, true); controls(); });
});
el('swipe').addEventListener('click', () => action(async () => {
  const result = await api(channel(active.id,'swipe'),'POST');
  candidate = undefined;
  observe(result.turnId,'swipe');
}));
el('continueReply').addEventListener('click', () => action(async () => {
  const result = await api(channel(active.id,'continue'),'POST');
  observe(result.turnId,'continue');
}));
el('selectReply').addEventListener('click', () => action(async () => {
  await api(channel(candidate,'select'),'POST');
  candidate = undefined;
  el('live').hidden = true;
  await refresh();
  status('已选定该回复。');
}));
el('season').addEventListener('click', () => action(async () => {
  const before = seasonIndex;
  const result = await api(savePath() + '/year/advance','POST');
  if (result.locked) {
    const reason = {daily_quota:'今日已跨年，凌晨四时刷新，不影响交谈与修行',clock_rollback:'检测到系统时钟回拨'}[result.reason] || result.reason;
    status(reason + ' · 下次可尝试 ' + new Date(result.nextUnlockAt).toLocaleString(), true);
    return;
  }
  await refresh();
  status(seasonIndex !== before ? '本年已落定。' : '推演已受理，尚未落定。');
}));
el('round').addEventListener('change', () => requestInspector());
el('snapshot').addEventListener('click', () => requestInspector());
el('diff').addEventListener('click', () => requestInspector(rounds[rounds.indexOf(el('round').value) - 1]));
window.addEventListener('pagehide', () => stream?.close());
action(async () => {
  await Promise.all([loadOpeningCatalog(), listSaves()]);
  await choose(el('saves').value);
  const heroine = findSelectedHeroine();
  status(save
    ? '档案已载入；也可在上方选一位女主随时新开初见局。'
    : (heroine ? '已默认选中「' + heroine.title + '」，直接点「与〈' + heroine.title + '〉初见 · 踏入五域」即可开篇。' : '选定女主或入世定位后点击「踏入五域」即可开篇。'));
});
</script>
</body>
</html>`;
