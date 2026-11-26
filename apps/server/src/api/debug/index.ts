export const debugPage = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>五域万世纪 · 验收试卷</title>
<style>
  :root { color-scheme: light; --paper:#f8f4ea; --ink:#2c322a; --muted:#575c50; --line:#d3c9b4; --green:#245144; --red:#92412c; }
  * { box-sizing:border-box; }
  body { margin:0; background:#eee8db; color:var(--ink); font:15px/1.55 "Microsoft YaHei",sans-serif; }
  main { width:min(100% - 32px,1220px); margin:28px auto; }
  header { border-top:4px solid var(--green); border-bottom:1px solid var(--line); padding:15px 0; display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:10px; }
  h1,h2 { font-family:"STSong","SimSun",serif; }
  h1 { margin:0; font-size:clamp(26px,4vw,40px); letter-spacing:.05em; }
  h2 { margin:0 0 12px; font-size:21px; }
  .badge { color:var(--red); border:1px solid; padding:2px 9px; font-weight:700; }
  .layout { margin-top:15px; display:grid; grid-template-columns:minmax(0,1.38fr) minmax(0,1fr); gap:14px; align-items:start; }
  section,aside { min-width:0; padding:16px; background:var(--paper); border:1px solid var(--line); }
  section+section { margin-top:14px; }
  form,.row { display:flex; gap:8px; flex-wrap:wrap; align-items:end; }
  label { display:grid; min-width:0; gap:3px; flex:1; color:var(--muted); }
  .choice { flex:0 1 auto; }
  textarea,input,select,button { font:inherit; padding:7px 9px; color:inherit; border:1px solid var(--line); border-radius:3px; background:#fffcf5; }
  input,select,textarea { min-width:0; width:100%; }
  textarea { display:block; resize:vertical; }
  button { cursor:pointer; }
  button:hover:not(:disabled) { border-color:var(--green); }
  button:disabled { opacity:.48; cursor:default; }
  button.primary { background:var(--green); color:white; border-color:var(--green); }
  :focus-visible { outline:2px solid var(--green); outline-offset:2px; }
  .quiet { color:var(--muted); font-size:13px; }
  .status { min-height:1.55em; color:var(--green); font-weight:600; overflow-wrap:anywhere; }
  .status[data-error="true"] { color:var(--red); }
  #transcript { min-height:115px; max-height:420px; overflow:auto; border-block:1px solid var(--line); margin:12px 0; }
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
      <section>
        <h2>开档</h2>
        <form id="create">
          <label>存档与角色名<input id="name" required maxlength="80" value="归舟"></label>
          <label class="choice">模式<select id="mode"><option value="formal">正式档</option><option value="sandbox">沙盒档</option></select></label>
          <label class="choice">出身<select id="region"><option value="dongcang">东苍</option><option value="xihuang">西荒</option><option value="nanman">南蛮</option><option value="beihai">北海</option></select></label>
          <label>执念<input id="obsession" required maxlength="160" value="把欠师门的一封信写完"></label>
          <button class="primary" id="newSave">建档</button>
        </form>
        <div class="row"><label>已建存档<select id="saves"><option value="">选择存档</option></select></label></div>
      </section>
      <section>
        <h2>对话</h2>
        <div id="clock" class="quiet">尚未选档</div>
        <div id="transcript" aria-label="活动分支对话" tabindex="0"></div>
        <div id="live" hidden></div>
        <form id="composer">
          <label>玩家发言<textarea id="input" rows="3" required placeholder="师姐，我来旁听今日的丹课。"></textarea></label>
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
let save, active, candidate, stream, running, busy = false, inspectorRequest = 0;
let seasonIndex;
let rounds = [];
const labels = {allow:'允许', soften:'温和改接', reject:'不认可', not_needed:'无需裁定'};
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
function controls() {
  const blocked = busy || !!running;
  const hasHead = !!active;
  const assistant = active?.role === 'narrator' && !active.sealed;
  el('newSave').disabled = el('saves').disabled = blocked;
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
  const path = [];
  for (let node = index.get(head); node; node = index.get(node.parentId)) path.push(node);
  const floors = path.reverse().filter((n) => !n.hidden && n.content).map((node) => {
    const row = document.createElement('p');
    row.className = 'floor';
    const title = document.createElement('strong');
    title.textContent = node.role === 'user' ? '你' : node.role === 'narrator' ? '主笔' : '纪事';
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
  const [detail, tree] = await Promise.all([api(path), api(path + '/tree?depth=100')]);
  const clock = detail.clock;
  seasonIndex = clock?.seasonIndex;
  const mode = detail.mode === 'formal' ? '正式档' : '沙盒档';
  el('clock').textContent = clock
    ? mode + ' · 第 ' + (clock.seasonIndex + 1) + ' 季 · 第 ' + clock.dayInSeason + ' 日 · 时辰 ' + clock.shichen
    : mode;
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
  active = candidate = undefined;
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
el('create').addEventListener('submit', (event) => {
  event.preventDefault();
  action(async () => {
    const name = el('name').value.trim();
    const draft = { name, originRegion:el('region').value, obsession:el('obsession').value.trim() };
    const result = await api('/api/saves', 'POST', { name, mode:el('mode').value, character:draft });
    await listSaves(result.saveId);
    await choose(result.saveId);
    status('已建档，可以发出第一句话。');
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
  await listSaves();
  await choose(el('saves').value);
  status(save ? '档案已载入。' : '建档后即可发送对话。');
});
</script>
</body>
</html>`;
