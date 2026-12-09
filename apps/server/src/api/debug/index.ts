export const debugPage = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>五域万世纪 · 验收试卷</title>
<style>
  :root { color-scheme: light; --paper:#f8f4ea; --ink:#2c322a; --muted:#575c50; --line:#d3c9b4; --green:#245144; --red:#92412c; --warm:#efe7d6; }
  * { box-sizing:border-box; }
  body { margin:0; background:#eee8db; color:var(--ink); font:15px/1.55 "Microsoft YaHei",sans-serif; }
  main { width:min(100% - 32px,1240px); margin:28px auto; }
  header { border-top:4px solid var(--green); border-bottom:1px solid var(--line); padding:15px 0; display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:10px; }
  h1,h2 { font-family:"STSong","SimSun",serif; }
  h1 { margin:0; font-size:clamp(26px,4vw,40px); letter-spacing:.05em; }
  h2 { margin:0 0 12px; font-size:21px; }
  .badge { color:var(--red); border:1px solid; padding:2px 9px; font-weight:700; }
  .layout { margin-top:15px; display:grid; grid-template-columns:minmax(0,1.42fr) minmax(0,1fr); gap:14px; align-items:start; }
  section,aside { min-width:0; padding:16px; background:var(--paper); border:1px solid var(--line); }
  section+section { margin-top:14px; }
  form,.row { display:flex; gap:8px; flex-wrap:wrap; align-items:end; }
  .grid-row { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:8px; width:100%; }
  label { display:grid; min-width:0; gap:3px; flex:1; color:var(--muted); font-size:14px; }
  .choice { flex:0 1 auto; }
  textarea,input,select,button { font:inherit; padding:7px 9px; color:inherit; border:1px solid var(--line); border-radius:3px; background:#fffcf5; }
  input,select,textarea { min-width:0; width:100%; }
  textarea { display:block; resize:vertical; }
  button { cursor:pointer; }
  button:hover:not(:disabled) { border-color:var(--green); }
  button:disabled { opacity:.48; cursor:default; }
  button.primary { background:var(--green); color:white; border-color:var(--green); font-weight:600; }
  button.accent { background:var(--warm); color:var(--green); border-color:var(--green); font-weight:600; }
  :focus-visible { outline:2px solid var(--green); outline-offset:2px; }
  .quiet { color:var(--muted); font-size:13px; }
  .preview-card { width:100%; margin:4px 0; padding:9px 11px; background:var(--warm); border-left:3px solid var(--green); font-size:13px; color:var(--ink); }
  .preview-card strong { color:var(--green); }
  .status { min-height:1.55em; color:var(--green); font-weight:600; overflow-wrap:anywhere; }
  .status[data-error="true"] { color:var(--red); }
  #transcript { min-height:140px; max-height:440px; overflow:auto; border-block:1px solid var(--line); margin:12px 0; }
  .floor { border-bottom:1px dotted var(--line); margin:0; padding:8px 3px; white-space:pre-wrap; overflow-wrap:anywhere; }
  .floor strong { display:block; color:var(--green); font-size:13px; }
  #live { margin:0 0 12px; padding:9px; border-left:3px solid var(--green); background:#eaf0e8; white-space:pre-wrap; overflow-wrap:anywhere; }
  #composer { align-items:stretch; flex-direction:column; }
  .row+.row, form+.row, .row+form { margin-top:9px; }
  pre { max-height:560px; padding:10px; border-top:1px solid var(--line); overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; font:13px/1.5 Consolas,monospace; }
  [hidden] { display:none!important; }
  @media(max-width:790px) { .layout { grid-template-columns:minmax(0,1fr); } main { margin-top:14px; } }
</style>
</head>
<body>
<main>
  <header><h1>五域万世纪 · 本地验收</h1><span class="badge">开发模式</span></header>
  <div class="layout">
    <div>
      <section aria-labelledby="opening-title">
        <h2 id="opening-title">入世定位开场</h2>
        <form id="create">
          <div class="grid-row">
            <label>角色与存档名<input id="name" required maxlength="80" value="归舟"></label>
            <label>入世定位
              <select id="rolePosition">
                <option value="sect_disciple">宗门初入弟子</option>
                <option value="wandering_folk" selected>坊市江湖散修</option>
                <option value="legacy_heir">残脉守器传人</option>
                <option value="reincarnated">轮回转世客</option>
                <option value="custom">完全自定义</option>
              </select>
            </label>
            <label id="customRoleWrap" hidden>自定义身份名号<input id="customRoleLabel" maxlength="40" placeholder="如：青溪抄书寒士"></label>
            <label>道途倾向
              <select id="pathTendency">
                <option value="zheng">正道·炼执成愿</option>
                <option value="zhongli" selected>中立·自在逍遥</option>
                <option value="mo">魔道·燃执破障</option>
              </select>
            </label>
          </div>
          <div class="grid-row">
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
          </div>
          <div class="row" style="width:100%">
            <label style="flex:1 1 320px">随身执念<input id="obsession" required maxlength="160" value="踏遍五域茶寮，尝尽四时新焙灵茶与人间风物"></label>
            <button type="button" class="accent" id="randomRoll">天机一签</button>
            <button type="submit" class="primary" id="newSave">踏入五域</button>
          </div>
          <div id="openingPreview" class="preview-card">正在载入五域入世风物与起始落脚点……</div>
        </form>
        <div class="row"><label>已建存档<select id="saves"><option value="">选择存档</option></select></label></div>
      </section>
      <section>
        <h2>对话</h2>
        <div id="clock" class="quiet">尚未选档</div>
        <div id="transcript" aria-label="活动分支对话" tabindex="0"></div>
        <div id="live" hidden></div>
        <form id="composer">
          <label>玩家发言<textarea id="input" rows="3" required placeholder="先向茶棚或身旁行客搭第一句话……"></textarea></label>
          <div class="row">
            <button class="primary" id="send" disabled>发送</button>
            <button type="button" id="stop" disabled>停笔</button>
            <button type="button" id="swipe" disabled>换一版（Swipe）</button>
            <button type="button" id="selectReply" disabled>选定这版</button>
            <button type="button" id="continueReply" disabled>续写</button>
            <button type="button" id="season" disabled>渡过本季</button>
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
let save, active, activeParentRole, candidate, stream, running, busy = false, inspectorRequest = 0;
let seasonIndex;
let rounds = [];
let openingCatalog = null;
const labels = {allow:'允许', soften:'温和改接', reject:'不认可', not_needed:'无需裁定'};
const roleLabels = {
  sect_disciple:'宗门初入弟子',
  wandering_folk:'坊市江湖散修',
  legacy_heir:'残脉守器传人',
  reincarnated:'轮回转世客',
  custom:'自在行客',
};
const pathLabels = {
  zheng:'正道·炼执成愿',
  zhongli:'中立·自在逍遥',
  mo:'魔道·燃执破障',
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
function syncCustomRoleVisibility() {
  const isCustom = el('rolePosition').value === 'custom';
  el('customRoleWrap').hidden = !isCustom;
  el('customRoleLabel').required = isCustom;
  if (isCustom && !el('customRoleLabel').value.trim()) {
    const pool = openingCatalog?.randomPool?.customRoleLabels;
    el('customRoleLabel').value = pool?.length ? pool[0] : '青溪抄书寒士';
  }
}
function populateLocationsForRegion(preferredId) {
  const regionId = el('region').value;
  const regionMeta = openingCatalog?.regions?.find((item) => item.id === regionId);
  const select = el('startingLocation');
  if (!regionMeta || !regionMeta.locations?.length) {
    select.replaceChildren(new Option('默认起始地点', ''));
    updateOpeningPreview();
    return;
  }
  const roleId = el('rolePosition').value;
  select.replaceChildren(...regionMeta.locations.map((loc) => {
    const rec = loc.recommendedFor?.includes(roleId) ? ' · 契合' : '';
    return new Option(loc.title + rec, loc.id);
  }));
  const recommended = regionMeta.locations.find((loc) => loc.recommendedFor?.includes(roleId));
  select.value = (preferredId && regionMeta.locations.some((loc) => loc.id === preferredId))
    ? preferredId
    : (recommended?.id || regionMeta.defaultLocationId || regionMeta.locations[0].id);
  updateOpeningPreview();
}
function updateOpeningPreview() {
  const preview = el('openingPreview');
  if (!openingCatalog) {
    preview.textContent = '按所选定位、地域、道途与执念踏入五域，自动生成专属入世开场白。';
    return;
  }
  const roleId = el('rolePosition').value;
  const rolePreset = openingCatalog.rolePositions.find((item) => item.id === roleId);
  const pathPreset = openingCatalog.pathTendencies.find((item) => item.id === el('pathTendency').value);
  const regionMeta = openingCatalog.regions.find((item) => item.id === el('region').value);
  const loc = regionMeta?.locations?.find((item) => item.id === el('startingLocation').value) || regionMeta?.locations?.[0];
  const roleTitle = roleId === 'custom'
    ? (el('customRoleLabel').value.trim() || '自定义行客')
    : (rolePreset?.nameZh || roleId);
  const npcs = loc?.featuredNpcs?.length ? ' · 常驻人物：' + loc.featuredNpcs.map((n) => n.title).join('、') : '';
  preview.replaceChildren();
  const head = document.createElement('strong');
  head.textContent = '【' + (regionMeta?.nameZh || '') + ' · ' + (loc?.title || '起始坊市') + '】' + roleTitle + '｜' + (pathPreset?.nameZh || '');
  const body = document.createTextNode(' ' + (rolePreset?.tagline ? rolePreset.tagline + '。' : '') + (loc?.atmosphere || '') + npcs);
  preview.append(head, body);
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
    syncCustomRoleVisibility();
    populateLocationsForRegion();
  } catch {
    updateOpeningPreview();
  }
}
function rollRandomCharacter() {
  const pool = openingCatalog?.randomPool;
  const regions = openingCatalog?.regions || [{ id:'dongcang', locations:[] }, { id:'xihuang', locations:[] }, { id:'nanman', locations:[] }, { id:'beihai', locations:[] }];
  const roles = openingCatalog?.rolePositions || [{ id:'sect_disciple' }, { id:'wandering_folk' }, { id:'legacy_heir' }, { id:'reincarnated' }, { id:'custom' }];
  const paths = openingCatalog?.pathTendencies || [{ id:'zheng' }, { id:'zhongli' }, { id:'mo' }];
  const chosenRegion = pickRandom(regions);
  const chosenRole = pickRandom(roles);
  const chosenPath = pickRandom(paths);
  if (pool) {
    el('name').value = pickRandom(pool.surnames) + pickRandom(pool.givenNames);
  }
  el('region').value = chosenRegion.id;
  el('rolePosition').value = chosenRole.id;
  el('pathTendency').value = chosenPath.id;
  if (chosenRole.id === 'custom') {
    el('customRoleLabel').value = pool?.customRoleLabels?.length ? pickRandom(pool.customRoleLabels) : '游方绘卷画客';
  }
  syncCustomRoleVisibility();
  const loc = chosenRegion.locations?.length ? pickRandom(chosenRegion.locations) : undefined;
  populateLocationsForRegion(loc?.id);
  if (pool?.obsessions?.length) {
    const matched = pool.obsessions.filter((o) =>
      (!o.region || o.region === chosenRegion.id) && (!o.rolePosition || o.rolePosition === chosenRole.id));
    const picked = pickRandom(matched.length ? matched : pool.obsessions);
    el('obsession').value = picked.text;
  }
  updateOpeningPreview();
  status('天机一签已落定，点击「踏入五域」即可开启第一幕。');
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
  el('clock').textContent = (clock
    ? mode + ' · 第 ' + (clock.seasonIndex + 1) + ' 季 · 第 ' + clock.dayInSeason + ' 日 · 时辰 ' + clock.shichen
    : mode) + roleTag + pathTag;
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
    status('天道裁定 · ' + (labels[verdict.verdict] || verdict.verdict));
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
el('rolePosition').addEventListener('change', () => {
  syncCustomRoleVisibility();
  populateLocationsForRegion(el('startingLocation').value);
});
el('customRoleLabel').addEventListener('input', updateOpeningPreview);
el('pathTendency').addEventListener('change', updateOpeningPreview);
el('region').addEventListener('change', () => populateLocationsForRegion());
el('startingLocation').addEventListener('change', updateOpeningPreview);
el('randomRoll').addEventListener('click', rollRandomCharacter);
el('create').addEventListener('submit', (event) => {
  event.preventDefault();
  action(async () => {
    const name = el('name').value.trim();
    const rolePosition = el('rolePosition').value;
    const customRoleLabel = el('customRoleLabel').value.trim();
    const startingLocationId = el('startingLocation').value;
    const draft = {
      name,
      originRegion: el('region').value,
      obsession: el('obsession').value.trim(),
      rolePosition,
      ...(rolePosition === 'custom' && customRoleLabel ? { customRoleLabel } : {}),
      pathTendency: el('pathTendency').value,
      ...(startingLocationId ? { startingLocationId } : {}),
    };
    const result = await api('/api/saves', 'POST', {
      name,
      mode: el('mode').value,
      character: draft,
      generateOpening: true,
      openingMode: el('openingMode').value,
    });
    await listSaves(result.saveId);
    await choose(result.saveId);
    const locTitle = result.opening?.locationTitle || '五域';
    const roleTitle = result.opening?.roleLabel || '新客';
    status('已踏入' + locTitle + '（' + roleTitle + '），开场序幕已展卷，请发出第一句话。');
    el('input').focus();
  });
});
el('saves').addEventListener('change', () => action(async () => {
  await choose(el('saves').value);
  status(save ? '档案已切换。' : '尚未选档。');
}));
el('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  action(async () => {
    if (!active || running || candidate) return;
    const input = el('input').value.trim();
    if (!input) return;
    const result = await api(savePath() + '/turns','POST',{ headNodeId:active.id, input });
    el('input').value = '';
    observe(result.turnId,'normal');
  });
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
  const result = await api(savePath() + '/season/advance','POST');
  if (result.locked) {
    const reason = {daily_quota:'今日本季已推进一次',clock_rollback:'检测到系统时钟回拨'}[result.reason] || result.reason;
    status(reason + ' · 下次可尝试 ' + new Date(result.nextUnlockAt).toLocaleString(), true);
    return;
  }
  await refresh();
  status(seasonIndex !== before ? '本季已落定。' : '推演已受理，尚未落定。');
}));
el('round').addEventListener('change', () => requestInspector());
el('snapshot').addEventListener('click', () => requestInspector());
el('diff').addEventListener('click', () => requestInspector(rounds[rounds.indexOf(el('round').value) - 1]));
window.addEventListener('pagehide', () => stream?.close());
action(async () => {
  await Promise.all([loadOpeningCatalog(), listSaves()]);
  await choose(el('saves').value);
  status(save ? '档案已载入。' : '选定入世定位后点击「踏入五域」即可开篇。');
});
</script>
</body>
</html>`;
