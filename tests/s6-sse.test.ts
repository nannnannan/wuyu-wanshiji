import { expect, it } from 'vitest';
import { EventJournal, sseResponse } from '../apps/server/src/api/sse/index.ts';
import { TurnStreamEventSchema } from '../packages/shared/src/index.ts';
import type { TurnStreamEvent } from '../packages/shared/src/index.ts';

const read = (journal: EventJournal<TurnStreamEvent>, cursor: number, signal = new AbortController().signal) =>
  sseResponse(journal, cursor, { heartbeatMs: 60_000, abortSources: [signal] });

it('disconnects one subscriber without closing the journal or its other subscribers', async () => {
  const journal = new EventJournal<TurnStreamEvent>();
  const firstSignal = new AbortController();
  const first = read(journal, journal.start, firstSignal.signal);
  const other = read(journal, journal.start);
  expect(journal.subscribers).toBe(2);
  firstSignal.abort();
  expect(await first.text()).toBe('');
  expect(journal.subscribers).toBe(1);

  journal.push(TurnStreamEventSchema.parse({ id: 'a:1', event: 'token', data: { delta: '一句\n不冒充 SSE 字段' } }));
  journal.push(TurnStreamEventSchema.parse({ id: 'a:2', event: 'done', data: { nodeId: 'a', status: 'done' } }));
  journal.finish();

  const streamed = await other.text();
  expect(streamed).toContain('id: a:1\nevent: token\ndata: {"delta":"一句\\n不冒充 SSE 字段"}\n\n');
  expect(streamed).toContain('id: a:2\nevent: done\n');
  expect(await read(journal, journal.after('a:1')!).text()).not.toContain('id: a:1');
  expect(journal.after('missing')).toBeUndefined();
  expect(journal.subscribers).toBe(0);
  expect(other.headers.get('cache-control')).toContain('no-store');
});

it('cleans up when a body reader cancels an idle stream and bounds the global backlog', async () => {
  const journal = new EventJournal<TurnStreamEvent>(2);
  const reader = read(journal, journal.start).body!.getReader();
  expect(journal.subscribers).toBe(1);
  await reader.cancel();
  expect(journal.subscribers).toBe(0);
  for (const id of ['a:1', 'a:2', 'a:3']) journal.push({ id, event: 'token', data: { delta: id } });
  expect(journal.start).toBe(1);
  expect(journal.after('a:1')).toBeUndefined();
  expect(await read(journal, 0).text()).toBe('');
  expect(journal.subscribers).toBe(0);
});
