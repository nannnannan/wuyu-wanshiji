import type { TreeNode, TreeSlice } from '@wuyu/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { activePath, readSave } from './history.ts';
import { createTurnSession } from './session.ts';

const node = (id: string, parentId: string | null, role: TreeNode['role'] = 'narrator'): TreeNode => ({
  id, role, parentId, content: id, speaker: null, createdAt: '2026-01-01T00:00:00.000Z',
  seasonIndex: 0, hidden: false, edited: false, sealed: false,
});
const root = () => ({...node('root', null, 'system_note'),content:''});
const user = () => node('u', 'root', 'user');
const answer = () => node('a', 'u');
const frame = (id: number, name: string, data: object) => 'id: ' + id + '\nevent: ' + name + '\ndata: ' + JSON.stringify(data) + '\n\n';
const verdict = { intent: 'realm_claim', verdict: 'soften', id: 1 };
const events = (text: string) => new Response(text, { headers: { 'Content-Type': 'text/event-stream' } });
const done = (nodeId: string, status = 'done') => events(frame(1, 'done', { nodeId, status }));
const tick = () => vi.advanceTimersByTimeAsync(1);
const json = Response.json.bind(Response);

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function game(rows: TreeNode[] = [root()]) {
  vi.useFakeTimers();
  const stored = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    setItem: (key: string, value: string) => { stored.set(key, value); },
    getItem: (key: string) => stored.get(key) ?? null,
    removeItem: (key: string) => { stored.delete(key); },
  });

  const tree: TreeSlice = { activeHead: rows.at(-1)!.id, nodes: rows, truncated: false };
  const handler = vi.fn<(path: string, init: RequestInit) => Response | Promise<Response>>();
  const calls = vi.fn((path: string, init: RequestInit) => {
    if (path === '/api/saves/A') return json({ saveId: 'A', activeHead: tree.activeHead, clock: { seasonIndex: 0 } });
    if (path === '/api/saves/A/state') return json({ clock: { seasonIndex: 0 } });
    if (path === '/api/saves/A/tree') return json(tree);
    return handler(path, init);
  });
  vi.stubGlobal('fetch', calls);
  const open = () => {
    const session = createTurnSession('A');
    const close = session.connect();
    return { ...session.actions, view: session.getSnapshot, close };
  };
  return { open, tree, calls, handler, stored };
}

it('serialises local opening recovery with sends, and only writes to a still empty save', async () => {
  const { tree, open, handler } = game();
  const session = open();
  const store = vi.fn();
  await tick();
  handler.mockImplementationOnce(path=>{
    expect(path).toBe('/api/saves/A/opening');
    tree.activeHead='first';
    tree.nodes.push(node('first','root'));
    return json({nodeId:'first'});
  });
  const pending=session.recoverOpening(store);
  expect(await session.send('test')).toBe(false);
  expect(await pending).toBe(true);
  expect(session.view().path.at(-1)?.id).toBe('first');
  expect(store).toHaveBeenCalledWith({nodeId:'first'});
  expect(await session.recoverOpening(store)).toBe(true);
  expect(handler).toHaveBeenCalledTimes(1);
  session.close();
});

it('keeps an opening failure visible until the user can retry',async ()=>{
  const {open,handler}=game();
  const session=open();
  await tick();
  handler.mockImplementationOnce(()=>Response.json({code:'UNAVAILABLE',message:'服务暂时不可用。'},{status:503}));
  expect(await session.recoverOpening(vi.fn())).toBe(false);
  expect(session.view()).toMatchObject({busy:false,error:'服务暂时不可用。'});
  session.close();
});

it('reads back an accepted player line when its POST receipt is lost, with no guessed stream or second write',async()=>{
  const {open,tree,handler}=game();
  const t=open();
  await tick();
  handler.mockImplementationOnce(()=>{
    tree.nodes.push({...user(),content:'回渡口'});
    tree.activeHead='u';
    throw new TypeError('lost');
  });
  expect(await t.send('回渡口')).toBe(true);
  expect(t.view().path.at(-1)?.id).toBe('u');
  expect(t.view().canRetry).toBe(false);
  expect(t.view().error).toContain('无需重发');
  expect(handler).toHaveBeenCalledTimes(1);
  t.close();
});

it('keeps the unsent draft when a turn receipt and the visible tree cannot confirm acceptance',async()=>{
  const {open,handler}=game();
  const t=open();
  await tick();
  handler.mockResolvedValueOnce(json({}));
  expect(await t.send('回渡口')).toBe(false);
  expect(t.view().error).toContain('已保留草稿');
  expect(handler).toHaveBeenCalledTimes(1);
  t.close();
});

it('does not reopen a root with an existing side branch, even when the active path has one node',async ()=>{
  const {open,handler,tree}=game([root(),user(),answer()]);
  tree.activeHead='root';
  const session=open();
  await tick();
  await session.recoverOpening(vi.fn());
  expect(handler).not.toHaveBeenCalled();
  session.close();
});

it('loads only the active line in order, keeps hidden links, and fetches a truncated tail', async () => {
  const { tree, handler } = game([root(), { ...user(), hidden: true }, node('other', 'root')]);
  tree.truncated = true;
  tree.activeHead = 'a';
  handler.mockReturnValueOnce(json({ activeHead: 'a', nodes: [node('other', 'root')], truncated: false }))
    .mockReturnValueOnce(json({ activeHead: 'a', nodes: [answer()], truncated: false }));
  const result = await readSave('A', new AbortController().signal);
  expect(result.path.map(n => n.id)).toEqual(['root', 'u', 'a']);
  expect(result.path[1]?.hidden).toBe(true);
  expect(activePath({ ...tree, nodes: [node('a', 'a')] })).toHaveLength(1);
});

it('pages a missing parent chain in batches of 12 and keeps earlier rows fresh on reload', async () => {
  const rows = Array.from({ length: 41 }, (_, i) => node('n' + i, i ? 'n' + (i - 1) : null));
  const edge = node('unrelated', 'n0');
  const { open, tree, handler } = game([rows[0]!, edge]);
  tree.truncated = true;
  tree.activeHead = 'n40';
  handler.mockImplementation(path => {
    const query = new URL(path, 'http://127.0.0.1').searchParams;
    const from = query.get('from');
    const start = rows.findIndex(row => row.id === from);
    const nodes = from === edge.id ? [edge] : rows.slice(start, start + Number(query.get('depth')) + 1);
    return json({ nodes, activeHead: tree.activeHead, truncated: false });
  });
  const t = open();
  await tick();
  expect(t.view().path[0]?.id).toBe('n28');
  handler.mockClear();
  expect(await t.loadEarlier()).toBe(true);
  expect(handler).toHaveBeenCalledTimes(12);
  expect(t.view().path[0]?.id).toBe('n16');
  rows[18]!.hidden = true;
  handler.mockClear();
  await t.refresh();
  expect(t.view().path[0]?.id).toBe('n16');
  expect(t.view().path[2]?.hidden).toBe(true);
  expect(handler).toHaveBeenCalledTimes(2);
  await t.loadEarlier();
  expect(t.view().path[0]?.id).toBe('n4');
  await t.loadEarlier();
  expect(t.view().path).toEqual(rows);
  expect(await t.loadEarlier()).toBe(false);
  handler.mockImplementationOnce(() => { tree.activeHead = 'n0'; return json({ state: {} }); });
  expect(await t.switchBranch('n0')).toBe(true);
  await t.refresh();
  expect(t.view().path).toHaveLength(1);
  expect(t.view().tree?.nodes.some(row => row.id === 'n40')).toBe(true);
  t.close();
});

it('locks synchronous double submits and queues refresh without overwriting the live verdict or draft', async () => {
  const { open, handler, tree } = game();
  const t = open();
  await tick();
  let push!: ReadableStreamDefaultController<Uint8Array>;
  const feed = new ReadableStream<Uint8Array>({ start(c) { push = c; } });
  handler.mockImplementationOnce(() => {
    tree.nodes.push(user());
    tree.activeHead = 'u';
    return json({ turnId: 't', userNodeId: 'u' });
  }).mockReturnValueOnce(new Response(feed, { headers: { 'Content-Type': 'text/event-stream' } }));
  const action = t.send('  我已筑基。 ', ['arc']);
  expect(await t.send('第二次')).toBe(false);
  expect(await action).toBe(true);
  expect(JSON.parse(String(handler.mock.calls[0]?.[1].body))).toEqual({ input: '我已筑基。', headNodeId: 'root', arcResponses: ['arc'] });
  push.enqueue(new TextEncoder().encode(frame(1, 'verdict', verdict) + frame(2, 'token', { delta: '雨' })));
  await tick();
  await t.refresh();
  expect(t.view()).toMatchObject({ busy: true, canAbort: true, streaming: true, pendingInput: '我已筑基。', draft: '雨', verdict });
  tree.nodes.push({ ...answer(), content: '雨停了。' });
  tree.activeHead = 'a';
  push.enqueue(new TextEncoder().encode(frame(3, 'segment', { index: 0, text: '雨停了。' }) +
    frame(4, 'done', { status: 'done', nodeId: 'a' })));
  push.close();
  await tick();
  expect(t.view()).toMatchObject({ busy: false, streaming: false, draft: '', pendingInput: '', verdict, canRetry: false });
  expect(t.view().path.at(-1)?.content).toBe('雨停了。');
  expect(handler).toHaveBeenCalledTimes(2);
  t.close();
});

it('retries only a failed original turn and keeps the player text out of storage', async () => {
  const { open, tree, handler, stored } = game();
  const t = open();
  await tick();
  handler.mockReturnValueOnce(json({ turnId: 't1', userNodeId: 'u' })).mockImplementationOnce(() => {
    tree.nodes.push({ ...user(), hidden: true, content: '只在本次发送中出现' });
    return events(frame(1, 'error', { code: 'UPSTREAM_AUTH', message: '请检查通道。' }));
  });
  await t.send('只在本次发送中出现');
  await tick();
  expect(t.view()).toMatchObject({ canRetry: true, error: '请检查通道。', busy: false });
  expect([...stored.values()].join('')).not.toContain('只在本次发送中出现');
  handler.mockReturnValueOnce(json({ turnId: 't2', userNodeId: 'u' })).mockImplementationOnce(() => {
    tree.nodes[1]!.hidden = false;
    tree.nodes.push(answer());
    tree.activeHead = 'a';
    return done('a');
  });
  expect(await t.retry()).toBe(true);
  await tick();
  expect(handler.mock.calls.map(([path]) => path)).toEqual([
    '/api/saves/A/turns', '/api/turns/t1/stream', '/api/turns/t1/retry', '/api/turns/t2/stream',
  ]);
  expect(t.view()).toMatchObject({ canRetry: false, error: null, turnId: 't2' });
  expect(stored.size).toBe(0);
  t.close();
});

it('blocks writes while disconnected and resumes through GET without paying for a second turn', async () => {
  const { open, handler, tree } = game();
  const t = open();
  await tick();
  handler.mockImplementationOnce(() => {
    tree.nodes.push(user());
    tree.activeHead = 'u';
    return json({ turnId: 't', userNodeId: 'u' });
  }).mockRejectedValue(new TypeError('offline'));
  await t.send('只发一次');
  await vi.advanceTimersByTimeAsync(8_000);
  expect(t.view()).toMatchObject({ canRetry: true, busy: false });
  expect(await t.send('不应重发')).toBe(false);
  handler.mockImplementationOnce(() => {
    tree.nodes.push(answer());
    tree.activeHead = 'a';
    return done('a');
  });
  expect(await t.retry()).toBe(true);
  await tick();
  expect(handler.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
  expect(t.view()).toMatchObject({ canRetry: false, error: null, tree: { activeHead: 'a' } });
  t.close();
});

it('ignores foreign or obsolete recovery IDs on a different active line', async () => {
  const { open, handler, stored } = game();
  stored.set('wuyu.turn.A', JSON.stringify({ kind: 'normal', userId: 'other-branch', turnId: 'old' }));
  stored.set('wuyu.turn.B', JSON.stringify({ kind: 'normal', userId: 'other-save', turnId: 'foreign' }));
  const t = open();
  await tick();
  expect(t.view()).toMatchObject({ busy: false, canAbort: false, turnId: null, error: null });
  expect(handler).not.toHaveBeenCalled();
  expect(stored.has('wuyu.turn.A')).toBe(false);
  expect(stored.has('wuyu.turn.B')).toBe(true);
  t.close();
});

it('recovers a failed off-page user turn, then discards a retired reference without blocking the save', async () => {
  const { open, handler, stored, tree } = game();
  tree.truncated = true;
  stored.set('wuyu.turn.A', JSON.stringify({ kind: 'normal', userId: 'u', turnId: 't' }));
  handler.mockImplementation(path => path.endsWith('/stream')
    ? events(frame(1, 'error', { code: 'TURN_INTERRUPTED', message: '生成中断。' }))
    : json({ ...tree, nodes: [{ ...user(), hidden: true }] }));
  const t = open();
  await tick();
  expect(t.view()).toMatchObject({ canRetry: true, error: '生成中断。' });
  expect(t.view().path).toEqual([root()]);
  t.close();
  handler.mockReturnValueOnce(json({ code: 'NOT_FOUND', message: '找不到记录。' }, { status: 404 }));
  const reopened = open();
  await tick();
  expect(reopened.view()).toMatchObject({ canRetry: false, busy: false, error: null, path: [root()] });
  expect(stored.size).toBe(0);
  reopened.close();
});

it('reconnects after reload without a second POST and leaves generation running until explicit abort', async () => {
  const { open, tree, handler, stored } = game();
  const a = open();
  await tick();
  handler.mockReturnValueOnce(json({ turnId: 't', userNodeId: 'u' }))
    .mockImplementationOnce((_, init) => {
      tree.nodes.push(user());
      tree.activeHead = 'u';
      return new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    });
  await a.send('只需要一次');
  a.close();
  expect(await a.hide('u', true)).toBe(false);
  expect(stored.size).toBe(1);
  const stream = Promise.withResolvers<Response>();
  handler.mockReturnValueOnce(stream.promise).mockImplementationOnce(() => {
    tree.nodes.push(answer());
    tree.activeHead = 'a';
    stream.resolve(done('a', 'aborted'));
    return json({ ok: true });
  });
  const b = open();
  await tick();
  expect(b.view()).toMatchObject({ canAbort: true, busy: true, turnId: 't' });
  await Promise.all([b.abort(), b.abort()]);
  await tick();
  expect(handler.mock.calls.map(([path]) => path)).toEqual([
    '/api/saves/A/turns', '/api/turns/t/stream', '/api/turns/t/stream', '/api/turns/t/abort',
  ]);
  expect(b.view()).toMatchObject({ busy: false, aborted: true, canRetry: false, canAbort: false });
  expect(stored.size).toBe(0);
  b.close();
});

it('keeps an alternate separate until selected, and distinguishes an aborted continuation', async () => {
  const { open, tree, handler } = game([root(), user(), answer()]);
  const t = open();
  await tick();
  handler.mockReturnValueOnce(json({ turnId: 't' })).mockImplementationOnce(() => {
    tree.nodes.push(node('b', 'u'));
    return done('b');
  });
  expect(await t.swipe('a')).toBe(true);
  await tick();
  expect(t.view().path.at(-1)?.id).toBe('a');
  expect(t.view().candidate?.id).toBe('b');
  handler.mockImplementationOnce(() => { tree.activeHead = 'b'; return json({ ok: true }); });
  expect(await t.select('b')).toBe(true);
  expect(t.view().path.at(-1)?.id).toBe('b');
  expect(t.view().candidate).toBeNull();
  handler.mockReturnValueOnce(json({ turnId: 'c' })).mockImplementationOnce(() => {
    tree.nodes.push(node('c', 'u'));
    return done('c', 'aborted');
  });
  expect(await t.continueTurn('b')).toBe(true);
  await tick();
  expect(t.view()).toMatchObject({ aborted: true, candidate: { id: 'c' } });
  t.dismissCandidate();
  expect(t.view().candidate).toBeNull();
  handler.mockImplementationOnce(() => { tree.activeHead = 'a'; return json({ state: {} }); });
  await t.switchBranch('a');
  expect(t.view().path.at(-1)?.id).toBe('a');
  expect(handler.mock.calls.map(([path]) => path)).toEqual([
    '/api/nodes/a/swipe', '/api/turns/t/stream', '/api/nodes/b/select', '/api/nodes/b/continue',
    '/api/turns/c/stream', '/api/saves/A/branches/switch',
  ]);
  t.close();
});

it('handles stale or disallowed edits, bookmarks, and hidden nodes without changing the active line', async () => {
  const { open, tree, handler } = game([root(), user(), answer()]);
  const t = open();
  await tick();
  expect(await t.edit('unrelated', '改写')).toBe(false);
  expect(await t.send('  ')).toBe(false);
  expect(await t.checkpoint('a', '')).toBe(false);
  expect(handler).not.toHaveBeenCalled();
  handler.mockReturnValueOnce(json({ rejected: true, reason: '已封存。' }));
  expect(await t.edit('a', '改写')).toBe(false);
  expect(t.view().error).toBe('已封存。');
  t.clearError();
  handler.mockImplementationOnce(() => { tree.nodes[2]!.hidden = true; return json({ ok: true }); });
  expect(await t.hide('a', true)).toBe(true);
  expect(t.view().path.at(-1)?.hidden).toBe(true);
  handler.mockReturnValueOnce(json({ code: 'CONFLICT', message: '冲突' }, { status: 409 }));
  expect(await t.checkpoint('a', '山门')).toBe(false);
  expect(t.view().error).toContain('换个名字');
  handler.mockReturnValueOnce(json({ ok: true }));
  expect(await t.checkpoint('a', ' 山门 ')).toBe(true);
  expect(JSON.parse(String(handler.mock.calls.at(-1)?.[1].body))).toEqual({ nodeId: 'a', name: '山门' });
  t.close();
});

it('observes the new child after a user edit instead of starting another turn', async () => {
  const { open, tree, handler } = game([root(), user(), answer()]);
  const t = open();
  await tick();
  handler.mockImplementationOnce(() => {
    tree.nodes.push(node('new-u', 'root', 'user'));
    tree.activeHead = 'new-u';
    return json({ ok: true, nodeId: 'new-u' });
  }).mockImplementationOnce(() => {
    tree.nodes.push(node('new-a', 'new-u'));
    tree.activeHead = 'new-a';
    return json(tree);
  });
  expect(await t.edit('u', '改写')).toBe(true);
  await tick();
  expect(t.view()).toMatchObject({ busy: true, editing: true, canAbort: false });
  await vi.advanceTimersByTimeAsync(800);
  expect(t.view()).toMatchObject({ busy: false, editing: false, error: null });
  expect(t.view().path.map(n => n.id)).toEqual(['root', 'new-u', 'new-a']);
  expect(handler.mock.calls.map(([path]) => path)).toEqual(['/api/nodes/u/edit', '/api/saves/A/tree?from=new-u&depth=1']);
  t.close();
});

it.each([true,false])('sends explicit rebuildContext=%s, retains the original and exposes a truncated candidate',async rebuildContext=>{
  const {open,tree,handler}=game([root(),user(),answer()]);
  const t=open();
  await tick();
  handler.mockReturnValueOnce(json({turnId:'r'})).mockImplementationOnce(()=>{
    tree.nodes.push({...node('alt','u'),truncated:true});
    return done('alt');
  });
  expect(await t.swipe('a',rebuildContext)).toBe(true);
  await tick();
  expect(JSON.parse(String(handler.mock.calls[0]?.[1].body))).toEqual({rebuildContext});
  expect(t.view().path.at(-1)?.id).toBe('a');
  expect(t.view().candidate).toMatchObject({id:'alt',truncated:true});
  t.close();
});
