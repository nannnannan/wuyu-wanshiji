import type {
  NodeEditResponse, SaveDetail, SaveOpeningResponse, StateResponse, TreeNode, TreeSlice, TurnCreateResponse, TurnStartResponse, VerdictSummary,
} from '@wuyu/shared';
import { TurnCreateResponseSchema } from '@wuyu/shared';
import { ApiFailure, needsOpening, request } from '../net/index.ts';
import { activePath, extendTree, getBranch, readSave } from './history.ts';
import { followTurn, MissingTurn, waitFor } from './stream.ts';
import { browserIssue } from '../net/index.ts';

type Live = { kind: 'normal' | 'swipe' | 'continue'; turnId: string; userId: string };
type Receipt = Live | { kind: 'edit'; userId: string };
type View = {
  detail: SaveDetail | null;
  state: StateResponse | null;
  tree: TreeSlice | null;
  path: TreeNode[];
  loading: boolean;
  busy: boolean;
  streaming: boolean;
  editing: boolean;
  reconnecting: boolean;
  aborted: boolean;
  canAbort: boolean;
  canRetry: boolean;
  error: string | null;
  turnId: string | null;
  completed: {turnId:string;nodeId:string} | null;
  verdict: VerdictSummary | null;
  candidate: TreeNode | null;
  pendingInput: string;
  draft: string;
};

const blankTurn = { turnId: null, verdict: null, candidate: null, aborted: false, draft: '', pendingInput: '' };
const initial: View = {
  detail: null, state: null, tree: null, path: [], loading: true, busy: false, streaming: false, editing: false,
  reconnecting: false, canAbort: false, canRetry: false, error: null, completed:null, ...blankTurn,
};
const url = encodeURIComponent;
const nodeUrl = (id: string) => '/api/nodes/' + url(id);
const turnUrl = (id: string) => '/api/turns/' + url(id);
const message = (e: unknown) => e instanceof Error ? e.message : '暂时无法读取存档，请稍后刷新。';

function validText(value: string) {
  if (!value.trim()) throw new Error('请先写下想说的话。');
  return value.trim();
}

// A reload replays the journal for this tab and save. Never cache the conversation or a key.
function readReceipt(key: string): Receipt | null {
  try {
    const item = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Partial<Receipt> | null;
    if (!item || typeof item.userId !== 'string' || !item.userId) return null;
    const { kind, userId } = item;
    if (kind === 'edit') return { kind, userId };
    if ((kind === 'normal' || kind === 'continue' || kind === 'swipe') && typeof item.turnId === 'string' && item.turnId) {
      return { kind, userId, turnId: item.turnId };
    }
  } catch { /* Storage may be disabled. */ }
  return null;
}

export function createTurnSession(saveId: string) {
  const base = '/api/saves/' + url(saveId);
  const key = 'wuyu.turn.' + saveId;
  const listeners = new Set<() => void>();
  let view = initial;
  let life: AbortController | undefined;
  let pending: Receipt | null = null;
  let failed: Live | null = null;
  let previousHead: string | undefined;
  let queued = false;
  let readError: string | null = null;

  function publish(patch: Partial<View>) {
    view = { ...view, ...patch };
    for (const listener of listeners) listener();
  }
  function remember(receipt: Receipt | null) {
    pending = receipt;
    try {
      if (receipt) sessionStorage.setItem(key, JSON.stringify(receipt));
      else sessionStorage.removeItem(key);
    } catch { /* The active connection still works without session storage. */ }
  }
  function forget() {
    failed = null;
    remember(null);
  }
  function currentUser(userId: string) {
    const head = view.path.at(-1);
    const user = view.tree?.nodes.find(n => n.id === userId && n.role === 'user');
    return user && !user.sealed && (head?.id === user.id || head?.id === user.parentId || head?.parentId === user.id);
  }
  function unanswered(userId: string) {
    return currentUser(userId) && !view.tree?.nodes.some(n => n.parentId === userId && n.role === 'narrator');
  }
  function ownNode(id: string) {
    const node = view.tree?.nodes.find(n => n.id === id);
    if (!node) throw new Error('此处的记录已变化，请刷新后重试。');
    return node;
  }
  async function sync(signal: AbortSignal, focusId?: string) {
    queued = false;
    const next = await readSave(saveId, signal, focusId ?? previousHead, view.path);
    signal.throwIfAborted();
    const moved = view.tree?.activeHead !== next.tree.activeHead;
    const candidate = next.tree.nodes.find(n => n.id === view.candidate?.id);
    publish({
      ...next, loading: false,
      // Replace the provisional floor and its committed version in the same render.
      ...(view.streaming ? { draft: '', pendingInput: '' } : moved ? blankTurn : {}),
      candidate: moved ? null : candidate ?? null,
      ...(view.error === readError ? { error: null } : {}),
    });
    readError = null;
    if (failed && !unanswered(failed.userId)) forget();
  }
  function finish() {
    publish({
      loading: false, busy: false, streaming: false, editing: false, canAbort: false,
      reconnecting: false, canRetry: Boolean(failed || pending), pendingInput: '', draft: '',
    });
    if (queued) void refresh();
  }
  // A synchronous lock catches double clicks before React has had a chance to render.
  async function command(work: (signal: AbortSignal) => Promise<void>, read = false) {
    const signal = life?.signal;
    if (!signal || signal.aborted || view.busy || !saveId) return false;
    if (pending && !read) {
      publish({ error: '上一回合还没收完，请先重连。' });
      return false;
    }
    publish({ busy: true, canRetry: false, ...(read ? {} : { error: null }) });
    try {
      await work(signal);
      return !signal.aborted;
    } catch (e) {
      if (!signal.aborted) {
        if (read) readError = message(e);
        publish({ error: message(e) });
      }
      return false;
    } finally {
      if (!signal.aborted && !view.streaming && !view.editing) finish();
    }
  }
  function refresh() {
    if (view.busy) {
      queued = true;
      return Promise.resolve(false);
    }
    return command(async signal => {
      // A failed turn can be hidden beside (not on) the active route.
      await sync(signal, pending?.userId ?? failed?.userId);
      if (!pending) return;
      if (!currentUser(pending.userId)) { forget(); return; }
      observe(signal, pending);
    }, true);
  }
  function loadEarlier() {
    const current = view.tree;
    if (!current || !view.path[0]?.parentId) return Promise.resolve(false);
    return command(async signal => {
      const tree = await extendTree(base, current, signal);
      signal.throwIfAborted();
      const path = activePath(tree);
      if (path.length <= view.path.length) throw new Error('未读到更早的对话，请刷新存档。');
      publish({ tree, path, ...(view.error === readError ? { error: null } : {}) });
      readError = null;
    }, true);
  }
  function expandBranch(nodeId:string) {
    const tree=view.tree;
    if(!tree)return Promise.resolve(false);
    return command(async signal=>{
      ownNode(nodeId);
      const page=await getBranch(base,nodeId,100,signal);
      signal.throwIfAborted();
      if(page.activeHead!==tree.activeHead){
        queued=true;
        throw new Error('另一个窗口已切换进度，正在重新读取。');
      }
      const nodes=new Map(tree.nodes.map(n=>[n.id,n]));
      const before=nodes.size;
      for(const n of page.nodes)nodes.set(n.id,n);
      const expanded={...tree,nodes:[...nodes.values()]};
      publish({tree:expanded,path:activePath(expanded),error:null});
      if(nodes.size===before)throw new Error('这条分支已读到末尾。');
    },true);
  }
  function post<T>(path: string, signal: AbortSignal, body?: unknown) {
    return request<T>(path, { method: 'POST', body, signal });
  }

  // Editing a player line starts a new branch, but the public edit endpoint returns
  // only userNodeId. Read its children without generating a second reply.
  async function followEdit(signal: AbortSignal, userId: string) {
    await sync(signal, userId);
    if (view.tree?.activeHead === userId) {
      for (let i = 0; i < 60; i++) {
        await waitFor(i < 5 ? 750 : 2_000, signal);
        const branch = await getBranch(base, userId, 1, signal);
        if (branch.activeHead !== userId) break;
      }
      await sync(signal, userId);
    }
    signal.throwIfAborted();
    remember(null);
    if (view.path.at(-1)?.parentId !== userId) {
      publish({ error: '改写已提交，还没有收到回复。请稍后刷新，或检查主笔的模型设置。' });
    }
  }
  async function live(signal: AbortSignal, receipt: Live) {
    const end = await followTurn(receipt.turnId, signal, {
      event(frame) {
        if (frame.event === 'token') publish({ draft: view.draft + frame.data.delta });
        if (frame.event === 'verdict') publish({ verdict: frame.data });
      },
      reconnecting: value => publish({ reconnecting: value }),
      reset: () => publish({ draft: '', verdict: null }),
    });
    signal.throwIfAborted();
    publish({ canAbort: false, reconnecting: false });
    const alternate = end.event === 'done' && (receipt.kind === 'swipe'
      || (receipt.kind === 'continue' && end.data.status === 'aborted')) ? end.data.nodeId : undefined;
    await sync(signal, alternate ?? receipt.userId);
    signal.throwIfAborted();
    if (end.event === 'error') {
      // The server only permits /retry on a failed original turn with no reply.
      if (receipt.kind === 'normal' && unanswered(receipt.userId)) {
        failed = receipt;
        pending = null; // Keep the receipt in this tab so a reload can replay the failure.
      } else forget();
      publish({ error: end.data.message });
    } else {
      remember(null);
      const candidate = currentUser(receipt.userId) ? view.tree?.nodes.find(n => n.id === alternate) : null;
      publish({ aborted: end.data.status === 'aborted', candidate: candidate ?? null,
        completed:{turnId:receipt.turnId,nodeId:end.data.nodeId} });
    }
  }
  function observe(signal: AbortSignal, receipt: Receipt, input = '') {
    signal.throwIfAborted();
    failed = null;
    remember(receipt);
    const editing = receipt.kind === 'edit';
    publish({
      ...blankTurn, error: null, busy: true, editing, streaming: !editing, canAbort: !editing, canRetry: false,
      pendingInput: input, turnId: editing ? null : receipt.turnId,
    });
    const result = editing ? followEdit(signal, receipt.userId) : live(signal, receipt);
    void result.catch(e => {
      if (signal.aborted) return;
      browserIssue('STREAM');
      if (e instanceof MissingTurn) forget();
      publish({ error: message(e) });
    }).finally(() => { if (!signal.aborted) finish(); });
  }

  function recoverOpening(rememberOpening: (first: SaveOpeningResponse) => void) {
    return command(async signal => {
      // A previous opening may have committed after the tab lost its connection.
      await sync(signal);
      if (!needsOpening(view.tree)) return;
      const first = await post<SaveOpeningResponse>(base + '/opening', signal, {mode:'curated'});
      signal.throwIfAborted();
      rememberOpening(first);
      await sync(signal);
    });
  }
  function send(input: string, arcResponses?: string[]) {
    return command(async signal => {
      const headNodeId = view.tree?.activeHead;
      if (!headNodeId) throw new Error('请先载入存档。');
      const text = validText(input);
      let started:TurnCreateResponse;
      try {
        const raw=await post<unknown>(base+'/turns',signal,{
          headNodeId,input:text,...(arcResponses?.length?{arcResponses}:{}),
        });
        const receipt=TurnCreateResponseSchema.safeParse(raw);
        if(!receipt.success) throw new ApiFailure('没有收到有效的回合编号。','NO_RESPONSE',0);
        started=receipt.data;
      } catch(error) {
        if(signal.aborted || !(error instanceof ApiFailure) ||
          (error.status>0 && error.code!=='NO_RESPONSE' && error.status<500))throw error;
        // A lost POST cannot be retried or streamed by guessing an ID. Read the active tree once.
        try {await sync(signal);} catch {
          throw new Error(message(error)+' 发言可能已送达。请先刷新存档核对，不会自动重发。');
        }
        const received=view.path.find(row=>row.role==='user' && row.parentId===headNodeId && row.content.trim()===text);
        if(!received)throw new Error(message(error)+' 尚未确认发言是否送达，已保留草稿。');
        publish({error:'发言已写入存档，回合连接中断。请刷新查看后续文字，无需重发。'});
        return;
      }
      const echoed = view.path.at(-1)?.id === started.userNodeId;
      observe(signal, { kind: 'normal', turnId: started.turnId, userId: started.userNodeId }, echoed ? '' : text);
    });
  }
  function retry() {
    // Reopen a lost stream first, even if the previous read failed during page reload.
    if (pending) return refresh();
    return command(async signal => {
      if (!failed) throw new Error('当前没有待重试的回合。');
      const started = await post<TurnCreateResponse>(turnUrl(failed.turnId) + '/retry', signal);
      const user = view.tree?.nodes.find(n => n.id === started.userNodeId);
      observe(signal, { kind: 'normal', turnId: started.turnId, userId: started.userNodeId },
        view.path.at(-1)?.id === user?.id ? '' : user?.content);
    });
  }
  async function abort() {
    const signal = life?.signal;
    const id = view.turnId;
    if (!signal || !id || !view.canAbort) return false;
    publish({ canAbort: false });
    try {
      await post(turnUrl(id) + '/abort', signal);
      return !signal.aborted;
    } catch (e) {
      if (!signal.aborted && view.turnId === id && view.streaming) publish({ canAbort: true, error: message(e) });
      return false;
    }
  }
  function regenerate(id: string, kind: 'swipe' | 'continue', rebuildContext?: boolean) {
    return command(async signal => {
      const node = ownNode(id);
      if (node.role !== 'narrator' || !node.parentId || node.id !== view.tree?.activeHead || node.sealed
        || ownNode(node.parentId).role !== 'user') throw new Error('只能改写当前回合的回复。');
      const started = await post<TurnStartResponse>(nodeUrl(id) + '/' + kind, signal,
        rebuildContext === undefined ? undefined : { rebuildContext });
      observe(signal, { kind, turnId: started.turnId, userId: node.parentId });
    });
  }
  function edit(id: string, text: string) {
    return command(async signal => {
      const node = ownNode(id);
      const result = await post<NodeEditResponse>(nodeUrl(id) + '/edit', signal, { text: validText(text) });
      if ('rejected' in result) throw new Error(result.reason);
      if (node.role === 'user') observe(signal, { kind: 'edit', userId: result.nodeId });
      else await sync(signal, id);
    });
  }
  function switchHead(nodeId: string, select: boolean) {
    return command(async signal => {
      if (select) {
        ownNode(nodeId);
        await post(nodeUrl(nodeId) + '/select', signal);
      } else await post(base + '/branches/switch', signal, { nodeId });
      signal.throwIfAborted();
      // When jumping back beyond the first page, keep a route to the branch we left.
      previousHead = view.tree?.activeHead ?? undefined;
      forget();
      publish(blankTurn);
      await sync(signal);
    });
  }
  function hide(nodeId: string, hidden: boolean) {
    return command(async signal => {
      ownNode(nodeId);
      await post(nodeUrl(nodeId) + '/hide', signal, { hidden });
      await sync(signal, nodeId);
    });
  }
  function checkpoint(nodeId: string, name: string) {
    return command(async signal => {
      if (!name.trim()) throw new Error('请写下书签名。');
      try { await post(base + '/checkpoints', signal, { nodeId, name: name.trim() }); }
      catch (e) {
        if (e instanceof ApiFailure && e.code === 'CONFLICT') throw new Error('未能保存书签。请换个名字，或稍后再试。');
        throw e;
      }
    });
  }
  function connect() {
    life?.abort();
    const controller = new AbortController();
    life = controller;
    previousHead = undefined;
    pending = readReceipt(key);
    queued = false;
    failed = null;
    publish({ ...initial, loading: Boolean(saveId) });
    if (saveId) void refresh();
    return () => { controller.abort(); if (life === controller) life = undefined; };
  }

  return {
    connect,
    getSnapshot: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    actions: {
      refresh, loadEarlier, expandBranch, recoverOpening, send, abort, retry, edit, hide, checkpoint,
      swipe: (nodeId: string, rebuildContext?: boolean) => regenerate(nodeId, 'swipe', rebuildContext),
      continueTurn: (nodeId: string) => regenerate(nodeId, 'continue'),
      select: (nodeId: string) => switchHead(nodeId, true),
      switchBranch: (nodeId: string) => switchHead(nodeId, false),
      clearError: () => publish({ error: null }),
      dismissCandidate: () => publish({ candidate: null }),
    },
  };
}
