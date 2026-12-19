import { GlobalStreamEventSchema, TimestampSchema } from '@wuyu/shared';
import type { GlobalStreamEvent } from '@wuyu/shared';

type Jade = Extract<GlobalStreamEvent, { event: 'jade' }>['data'];
export type JadeLetter = Jade & { receivedAt: string; read: boolean };
export type FeedUpdate = Extract<GlobalStreamEvent, { event: 'state_updated' | 'job_progress' }>
  | { event: 'interrupted' | 'reconnected' };

type FeedState = {
  connection: 'connecting' | 'open' | 'reconnecting' | 'closed';
  letters: JadeLetter[];
  unread: number;
  storageWarning: string | null;
};

const storageWarning = '浏览器无法保存传音。关闭本页后，未保存的传音和已读标记会丢失。';

function readInbox(inboxKey: string, saveId?: string): JadeLetter[] {
  const stored: unknown = JSON.parse(localStorage.getItem(inboxKey) ?? '[]');
  if (!Array.isArray(stored)) throw new Error('传音副本格式无效。');
  const letters: JadeLetter[] = [];
  const ids = new Set<string>();
  for (const row of stored) {
    if (!row || typeof row !== 'object') continue;
    const { read, receivedAt, ...data } = row;
    const item = GlobalStreamEventSchema.safeParse({ event: 'jade', data });
    if (typeof read !== 'boolean' || !TimestampSchema.safeParse(receivedAt).success
      || !item.success || item.data.event !== 'jade' || item.data.data.saveId !== saveId || ids.has(item.data.data.id)) continue;
    ids.add(item.data.data.id);
    letters.push({ ...item.data.data, read, receivedAt });
  }
  return letters;
}

export function createFeed(saveId?: string) {
  // Old letters carry no ownership. Never assign them to whichever save happens to open first.
  const inboxKey = saveId ? 'wuyu.jade.inbox.v2.' + encodeURIComponent(saveId) : 'wuyu.jade.inbox.v1';
  let state: FeedState = { connection: 'connecting', letters: [], unread: 0, storageWarning: null };
  const subscribers = new Set<() => void>();
  let listener: ((event: FeedUpdate) => void) | undefined;
  function publish(patch: Partial<FeedState>) {
    state = { ...state, ...patch };
    if (patch.letters) state.unread = patch.letters.filter(letter => !letter.read).length;
    for (const fn of subscribers) fn();
  }
  function restore() {
    try { publish({ letters: readInbox(inboxKey, saveId), storageWarning: null }); }
    catch { publish({ storageWarning }); }
  }
  function update(change: (letters: JadeLetter[]) => JadeLetter[]) {
    let latest = state.letters;
    let warning: string | null = null;
    // Avoid undoing a read or a clear in another tab if its storage event is still queued.
    if (!state.storageWarning) {
      try { latest = readInbox(inboxKey, saveId); }
      catch { warning = storageWarning; }
    }
    const letters = change(latest);
    if (!warning && letters !== latest) {
      try { localStorage.setItem(inboxKey, JSON.stringify(letters)); }
      catch { warning = storageWarning; }
    }
    publish({ letters, storageWarning: warning ?? (letters === latest ? state.storageWarning : null) });
  }
  function clearLetters() {
    try {
      localStorage.removeItem(inboxKey);
      publish({ letters: [], storageWarning: null });
    } catch {
      publish({ letters: [], storageWarning: '已清空本页。浏览器拒绝删除本地副本，重新打开时仍可能显示。' });
    }
  }
  function accept(event: MessageEvent<string>) {
    let data: unknown;
    try { data = JSON.parse(event.data); } catch { return; }
    const result = GlobalStreamEventSchema.safeParse({ event: event.type, data });
    if (!result.success) return;
    const frame = result.data;
    if (frame.event === 'summary_updated') {
      if (frame.data.saveId === saveId && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('wuyu:summary_updated', { detail: frame.data }));
      }
    } else if (frame.event === 'jade') {
      if (frame.data.saveId !== saveId) return;
      update(letters => letters.some(row => row.id === frame.data.id) ? letters
        : [{ ...frame.data, read: false, receivedAt: new Date().toISOString() }, ...letters]);
    } else if (frame.event !== 'lore_revision') listener?.(frame);
  }
  // Give a newly mounted tab a chance to receive even a very short season job.
  // A failed stream must not prevent verification through the save endpoint.
  function ready(signal: AbortSignal) {
    if (state.connection === 'open' || state.connection === 'closed') return Promise.resolve();
    return new Promise<void>(resolve => {
      const timeout = setTimeout(finish, 1_000);
      function finish() {
        clearTimeout(timeout);
        subscribers.delete(test);
        signal.removeEventListener('abort', finish);
        resolve();
      }
      function test() {
        if (state.connection === 'open' || state.connection === 'closed') finish();
      }
      subscribers.add(test);
      signal.addEventListener('abort', finish, { once: true });
    });
  }
  function connect() {
    publish({ connection: 'connecting' });
    restore();
    let source: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 2_000;
    let gap = false;
    function start() {
      try { source = new EventSource('/api/events'); }
      catch { publish({ connection: 'closed' }); return; }
      const active = source;
      active.onopen = () => {
        if (source !== active) return;
        delay = 2_000;
        publish({ connection: 'open' });
        if (gap) listener?.({ event: 'reconnected' });
        gap = false;
      };
      active.onerror = () => {
        if (source !== active) return;
        if (!gap) listener?.({ event: 'interrupted' });
        gap = true;
        publish({ connection: 'reconnecting' });
        // A live EventSource owns ordinary retries. An HTTP failure can instead close it permanently.
        if (active.readyState === 2) {
          source = undefined;
          active.close();
          retry = setTimeout(start, delay);
          delay = Math.min(delay * 2, 30_000);
        }
      };
      for (const name of ['jade', 'job_progress', 'state_updated', 'summary_updated']) {
        active.addEventListener(name, event => {
          if (active === source) accept(event as MessageEvent<string>);
        });
      }
    }
    function storage(event: StorageEvent) {
      if (event.key === inboxKey || event.key === null) restore();
    }
    if (typeof window !== 'undefined') window.addEventListener('storage', storage);
    start();
    return () => {
      if (typeof window !== 'undefined') window.removeEventListener('storage', storage);
      clearTimeout(retry);
      const old = source;
      source = undefined;
      old?.close();
    };
  }

  return {
    connect, ready,
    listen(fn: (event: FeedUpdate) => void) {
      listener = fn;
      return () => { if (listener === fn) listener = undefined; };
    },
    subscribe(fn: () => void) { subscribers.add(fn); return () => { subscribers.delete(fn); }; },
    snapshot: () => state,
    actions: {
      markRead: (id?: string) => update(rows => rows.map(row => !row.read && (id === undefined || id === row.id)
        ? { ...row, read: true } : row)),
      clearLetters,
    },
  };
}
