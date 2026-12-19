import { YEAR_FLOW } from '@wuyu/shared';
import type { SaveMode, StateResponse, WorldClock } from '@wuyu/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFeed } from './feed.ts';
import { createSeasonSession } from './season.ts';
import type { SeasonProgress } from './season.ts';

const timestamp = '2026-12-12T03:00:00.000Z';
const clock = (seasonIndex = 0): WorldClock => ({
  eraName: '天衍', year: Math.floor(seasonIndex / 4) + 1, season: (seasonIndex % 4) as WorldClock['season'],
  seasonIndex, dayInSeason: 1, shichen: 0, solarTerm: (seasonIndex % 4) * 6,
  updatedAt: timestamp, lastAdvanceLocalDay: null,
});
const gameState = (when: WorldClock): StateResponse => ({
  clock: when, player: { realm: 'lianqi', obsession: '留灯', mood: '澄明', lifespanYears: 70, items: [], locationId: null },
  scene: { region: 'dongcang', locationId: null, npcIds: [] }, relations: [],
});
const message = { id: 'm1', sender: 'npc.lan', threadId: 'ferry', seasonIndex: 1, content: '灯火还亮着。' };

let sources: FakeSource[];
class FakeSource extends EventTarget {
  readyState = 0;
  onopen?: () => void;
  onerror?: () => void;
  constructor(path: string) { super(); expect(path).toBe('/api/events'); sources.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  gap(terminal = false) { this.readyState = terminal ? 2 : 0; this.onerror?.(); }
  close() { this.readyState = 2; }
  send(event: string, data: unknown) { this.dispatchEvent(new MessageEvent(event, { data: JSON.stringify(data) })); }
  job(status: SeasonProgress['status'], jobId = 'job') {
    this.send('job_progress', { status, jobId, completed: 1, total: 1 });
  }
}

function storage() {
  const records = new Map<string, string>();
  return {
    getItem: (id: string) => records.get(id) ?? null,
    setItem: (id: string, value: string) => records.set(id, value),
    removeItem: (id: string) => records.delete(id),
    records,
  };
}
const tick = (ms = 1) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(timestamp));
  sources = [];
  vi.stubGlobal('EventSource', FakeSource);
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('sessionStorage', storage());
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('stores only valid, unique local letters and never resets a read flag on repeated delivery', () => {
  const feed = createFeed();
  const close = feed.connect();
  const source = sources[0]!;
  source.send('jade', { ...message, secret: 'unexpected' });
  source.dispatchEvent(new MessageEvent('jade', { data: '{' }));
  expect(feed.snapshot().letters).toEqual([]);
  source.send('jade', message);
  source.send('jade', { ...message, id: 'second' });
  expect(feed.snapshot().letters.map(row => row.id)).toEqual(['second', 'm1']);
  feed.actions.markRead('m1');
  source.send('jade', message);
  expect(feed.snapshot().unread).toBe(1);
  expect(feed.snapshot().letters[1]).toEqual({ ...message, receivedAt: timestamp, read: true });
  close();
  const restored = createFeed();
  const disconnect = restored.connect();
  expect(restored.snapshot().unread).toBe(1);
  restored.actions.markRead();
  expect(restored.snapshot().unread).toBe(0);
  restored.actions.clearLetters();
  expect(restored.snapshot().letters).toEqual([]);
  disconnect();
});

it('retains in-memory jade with a visible warning if the browser denies storage', () => {
  vi.stubGlobal('localStorage', undefined);
  const feed = createFeed();
  const close = feed.connect();
  sources[0]!.send('jade', message);
  expect(feed.snapshot()).toMatchObject({ unread: 1, storageWarning: expect.any(String) });
  feed.actions.markRead();
  expect(feed.snapshot().unread).toBe(0);
  feed.actions.clearLetters();
  expect(feed.snapshot().storageWarning).toContain('拒绝删除');
  close();
});

it('does not resurrect a letter or a read flag changed in another tab', () => {
  const browser = new EventTarget();
  vi.stubGlobal('window', browser);
  const left = createFeed();
  const right = createFeed();
  const stopLeft = left.connect();
  const stopRight = right.connect();
  const changed = () => browser.dispatchEvent(Object.assign(new Event('storage'), { key: 'wuyu.jade.inbox.v1' }));
  sources[0]!.send('jade', message);
  changed();
  expect(right.snapshot().unread).toBe(1);
  right.actions.markRead();
  sources[0]!.send('jade', { ...message, id: 'm2' });
  expect(left.snapshot().unread).toBe(1);
  right.actions.clearLetters();
  changed();
  expect(left.snapshot().letters).toHaveLength(0);
  stopLeft();
  stopRight();
});

it('lets a live source retry natively, recreates a closed one, and ignores a detached socket', async () => {
  const feed = createFeed();
  const close = feed.connect();
  const first = sources[0]!;
  first.open();
  expect(feed.snapshot().connection).toBe('open');
  first.gap();
  await tick(5_000);
  expect(feed.snapshot().connection).toBe('reconnecting');
  expect(sources).toHaveLength(1);
  first.gap(true);
  await tick(2_000);
  expect(sources).toHaveLength(2);
  first.send('jade', message);
  expect(feed.snapshot().letters).toHaveLength(0);
  sources[1]!.open();
  sources[1]!.gap(true);
  close();
  await tick(30_000);
  expect(sources).toHaveLength(2);
});

function fixture(mode: SaveMode = 'formal', origin = 0, id = 'A') {
  const base = '/api/saves/' + id;
  const file = { clock: clock(origin), lastAdvanceJobId: '' };
  const post = vi.fn<(path: string, init: RequestInit) => Response | Promise<Response>>();
  const fetch = vi.fn((path: string, init: RequestInit) => {
    if (init.method === 'POST') return post(path, init);
    if (path === base) return Response.json({ saveId: id, clock: file.clock, mode, yearStatus: { lastAdvanceJobId: file.lastAdvanceJobId } });
    if (path === base + '/state') return Response.json(gameState(file.clock));
    throw new Error('Unrecognized endpoint');
  });
  vi.stubGlobal('fetch', fetch);
  const refresh = vi.fn(async () => true);
  const feed = createFeed();
  const session = createSeasonSession(id);
  session.bind(gameState(file.clock), refresh);
  const stop = session.connect(feed);
  const close = feed.connect();
  const source = sources.at(-1)!;
  source.open();
  return {
    ...session.actions, file, post, fetch, source, refresh, view: session.snapshot,
    stop: () => { stop(); close(); },
  };
}

it('filters state events by save, coalesces bursts and catches up after a live stream gap', async () => {
  const t = fixture();
  const payload = { saveId: 'B', headNodeId: 'a', scene: gameState(clock()).scene };
  t.source.send('state_updated', payload);
  await tick(100);
  expect(t.refresh).not.toHaveBeenCalled();
  t.source.send('state_updated', { ...payload, saveId: 'A' });
  t.source.send('state_updated', { ...payload, saveId: 'A' });
  await tick(100);
  expect(t.refresh).toHaveBeenCalledTimes(1);
  t.source.gap();
  t.source.open();
  await tick(100);
  expect(t.refresh).toHaveBeenCalledTimes(2);
  expect(t.post).not.toHaveBeenCalled();
  t.stop();
});

it('accepts job events before POST resolves, matching the acknowledged job only and blocking duplicate clicks', async () => {
  const t = fixture();
  t.post.mockImplementationOnce(() => {
    t.source.job('running');
    t.file.clock = clock(4);
    t.source.job('committed');
    t.source.job('failed', 'other');
    return Response.json({ ...YEAR_FLOW, jobId: 'job', fromYear: 1, year: 2 });
  });
  const accepted = t.advance();
  expect(await t.advance()).toBe(false);
  expect(await t.dial(1)).toBe(false);
  expect(await accepted).toBe(true);
  expect(t.post).toHaveBeenCalledTimes(1);
  expect(t.post.mock.calls[0]?.[0]).toBe('/api/saves/A/year/advance');
  await tick();
  expect(t.view()).toMatchObject({
    phase: 'completed', busy: false, error: null, progress: { jobId: 'job', status: 'committed' },
    transition: { kind: 'advance', from: clock(), to: clock(4) },
  });
  expect(t.refresh).toHaveBeenCalledTimes(1);
  t.stop();
});

it('waits briefly for the subscription, then verifies through a save read even if the socket stays down', async () => {
  const t = fixture();
  t.source.gap();
  t.post.mockImplementationOnce(() => {
    t.file.clock = clock(4);
    return Response.json({ ...YEAR_FLOW, jobId: 'job', fromYear: 1, year: 2 });
  });
  const pending = t.advance();
  await tick(999);
  expect(t.post).not.toHaveBeenCalled();
  await tick(2);
  expect(await pending).toBe(true);
  await tick(2_001);
  expect(t.view()).toMatchObject({ phase: 'completed', progress: null, transition: { to: clock(4) } });
  t.stop();
});

it('never declares success on a completed counter, an unrelated job, or a commit with the old clock', async () => {
  const t = fixture();
  t.post.mockReturnValueOnce(Response.json({ ...YEAR_FLOW, jobId: 'job', fromYear: 1, year: 2 }));
  await t.advance();
  t.source.job('running');
  t.source.job('committed', 'other');
  await tick(4_001);
  expect(t.view()).toMatchObject({ phase: 'running', transition: null, progress: { completed: 1, total: 1 } });
  t.source.job('committed');
  await tick(5);
  expect(t.view()).toMatchObject({ phase: 'uncertain', busy: false, transition: null });
  expect(await t.advance()).toBe(false);
  t.file.clock = clock(4);
  expect(await t.check()).toBe(true);
  expect(t.post).toHaveBeenCalledTimes(1);
  t.stop();
});

it('uses the stored clock after lost events and handles no evidence without a new POST', async () => {
  const t = fixture();
  t.post.mockReturnValueOnce(Response.json({ ...YEAR_FLOW, jobId: 'job', fromYear: 1, year: 2 }));
  await t.advance();
  await tick(95_000);
  expect(t.view()).toMatchObject({ phase: 'uncertain', error: expect.any(String), busy: false });
  t.file.clock = clock(4);
  t.source.gap();
  t.source.open();
  await tick(10);
  expect(t.view()).toMatchObject({ phase: 'completed', progress: null });
  expect(t.post).toHaveBeenCalledTimes(1);
  t.stop();
});

it('reads back the save when the POST response itself is lost', async () => {
  const t = fixture();
  t.post.mockImplementationOnce(() => { t.file.clock = clock(4); throw new TypeError('network'); });
  expect(await t.advance()).toBe(true);
  expect(t.view()).toMatchObject({ phase: 'completed', transition: { to: clock(4) } });
  expect(t.post).toHaveBeenCalledTimes(1);
  t.stop();
});

it('only stops following an inconclusive write when explicitly dismissed and never resubmits it', async () => {
  const t = fixture();
  t.post.mockRejectedValueOnce(new TypeError('network'));
  expect(await t.advance()).toBe(false);
  expect(t.view()).toMatchObject({ phase: 'uncertain', transition: null });
  expect(await t.check()).toBe(false);
  expect(await t.advance()).toBe(false);
  t.clearResult();
  await tick(95_000);
  expect(t.view()).toMatchObject({ phase: 'idle', busy: false, error: null });
  expect(t.post).toHaveBeenCalledTimes(1);
  t.stop();
});

it.each(['daily_quota', 'clock_rollback'])('passes through the server lock reason %s and its precise unlock timestamp', async reason => {
  const t = fixture();
  const lock = { ...YEAR_FLOW, year: 1, locked: true, reason, nextUnlockAt: '2026-12-12T20:00:00.000Z' };
  t.post.mockReturnValueOnce(Response.json(lock));
  expect(await t.advance()).toBe(false);
  expect(t.view()).toMatchObject({ phase: 'locked', busy: false, lock, transition: null });
  t.clearResult();
  expect(t.view().phase).toBe('idle');
  t.stop();
});

it('tracks a resumed job past a stale failure but reports a real abandonment', async () => {
  const t = fixture();
  t.post.mockReturnValueOnce(Response.json({ ...YEAR_FLOW, jobId: 'job', fromYear: 1, year: 2 }));
  await t.advance();
  t.source.job('failed');
  t.source.job('running');
  await tick(200);
  expect(t.view().phase).toBe('running');
  t.source.job('abandoned');
  await tick(200);
  expect(t.view()).toMatchObject({ phase: 'failed', busy: false, transition: null });
  t.stop();
});

it('ignores an old save callback and restores an interrupted receipt only under its own save ID', async () => {
  const a = fixture();
  const result = Promise.withResolvers<Response>();
  a.post.mockReturnValueOnce(result.promise);
  const working = a.advance();
  await tick();
  a.stop();
  const b = fixture('formal', 0, 'B');
  result.resolve(Response.json({ ...YEAR_FLOW, jobId: 'job', fromYear: 1, year: 2 }));
  expect(await working).toBe(false);
  a.source.job('committed');
  await tick();
  expect(b.view().phase).toBe('idle');
  expect(b.fetch).not.toHaveBeenCalled();
  b.stop();
  const restored = fixture('formal', 4, 'A');
  await tick();
  expect(restored.view()).toMatchObject({ phase: 'completed', transition: { from: clock(), to: clock(4) } });
  expect(restored.post).not.toHaveBeenCalled();
  restored.stop();
});

it('rejects stale, formal, non-integral and out-of-range dial attempts before any write', async () => {
  const t = fixture();
  for (const seasons of [0, 1, -1, 0.5, Number.NaN]) expect(await t.dial(seasons)).toBe(false);
  t.file.clock = clock(2);
  expect(await t.advance()).toBe(false);
  expect(t.view().error).toContain('变化');
  expect(t.post).not.toHaveBeenCalled();
  t.stop();
});

it('checks sandbox time travel in both directions and does not mistake it for a season task', async () => {
  const t = fixture('sandbox', 3);
  t.post.mockImplementationOnce(() => {
    t.file.clock = clock(1);
    return Response.json({ clock: t.file.clock });
  });
  expect(await t.dial(-2)).toBe(true);
  expect(t.view().transition).toEqual({ kind: 'dial', from: clock(3), to: clock(1) });
  expect(JSON.parse(String(t.post.mock.calls[0]?.[1].body))).toEqual({ seasons: -2 });
  t.stop();

  const second = fixture('sandbox', 1);
  second.post.mockReturnValueOnce(Response.json({ ...YEAR_FLOW, jobId: 'job', fromYear: 1, year: 2 }));
  await second.advance();
  second.file.clock = clock(2);
  expect(await second.check()).toBe(false);
  expect(second.view()).toMatchObject({ phase: 'uncertain', transition: null });
  expect(await second.check()).toBe(true);
  expect(second.view()).toMatchObject({ phase: 'idle', transition: null });
  second.stop();
});

it('recognizes the exact sandbox annual job after a missed event even on a repeat day', async () => {
  const t = fixture('sandbox', 4);
  t.post.mockReturnValueOnce(Response.json({ ...YEAR_FLOW, jobId: 'repeat', fromYear: 2, year: 3 }));
  await t.advance();
  t.file.clock = clock(8);
  t.file.lastAdvanceJobId = 'repeat';
  expect(await t.check()).toBe(true);
  expect(t.view()).toMatchObject({ phase: 'completed', transition: { to: clock(8) } });
  expect(t.post).toHaveBeenCalledTimes(1);
  t.stop();
});

it('sends a year-only dial, verifies the baseline quarter and rejects fractional years',async()=>{
  const t=fixture('sandbox',2);
  expect(await t.dialYears(0.5)).toBe(false);
  expect(await t.dialYears(-1)).toBe(false);
  expect(t.post).not.toHaveBeenCalled();
  t.post.mockImplementationOnce(()=>{
    t.file.clock=clock(10);
    return Response.json({clock:t.file.clock});
  });
  expect(await t.dialYears(2)).toBe(true);
  expect(JSON.parse(String(t.post.mock.calls[0]?.[1].body))).toEqual({years:2});
  expect(t.view().transition).toEqual({kind:'dial',from:clock(2),to:clock(10)});
  t.stop();
});

it('keeps save-specific inboxes, unread flags and summary notifications separate even with identical message IDs',()=>{
  const browser=new EventTarget();
  vi.stubGlobal('window',browser);
  const left=createFeed('A'), right=createFeed('B');
  const offA=left.connect(), offB=right.connect();
  const updates:string[]=[];
  browser.addEventListener('wuyu:summary_updated',e=>updates.push((e as CustomEvent<{saveId:string}>).detail.saveId));
  for(const source of sources){
    source.send('jade',message);
    source.send('jade',{...message,saveId:'A',content:'甲档来信'});
    source.send('jade',{...message,saveId:'B',content:'乙档来信'});
    source.send('summary_updated',{saveId:'A',headNodeId:'node'});
  }
  expect(updates).toEqual(['A']);
  expect(left.snapshot().letters.map(l=>l.content)).toEqual(['甲档来信']);
  expect(right.snapshot().letters.map(l=>l.content)).toEqual(['乙档来信']);
  left.actions.markRead();
  expect(right.snapshot().unread).toBe(1);
  left.actions.clearLetters();
  offA();offB();
  const again=createFeed('B'),disconnect=again.connect();
  expect(again.snapshot().letters.map(l=>l.content)).toEqual(['乙档来信']);
  disconnect();
});
