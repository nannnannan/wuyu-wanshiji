import { GlobalStreamEventSchema } from '@wuyu/shared';
import type { GlobalStreamEvent } from '@wuyu/shared';
import { readLoreRevision } from '../../infra/db/read/index.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import { EventJournal, sseResponse } from '../sse/index.ts';

export function createGlobalEvents(world: ReadonlyDb, signal: AbortSignal, heartbeatMs: number, pollMs: number) {
  const journal = new EventJournal<GlobalStreamEvent>(128);
  let revision = readLoreRevision(world);

  function publish(event: GlobalStreamEvent): void {
    if (signal.aborted) return;
    const checked = GlobalStreamEventSchema.parse(event);
    if (checked.event === 'lore_revision') {
      if (revision === checked.data.loreRevision) return;
      revision = checked.data.loreRevision;
    }
    journal.push(checked);
  }

  function refresh(): void {
    const actual = readLoreRevision(world);
    if (revision !== actual) publish({ event: 'lore_revision', data: { loreRevision: actual } });
  }

  // Detect publications made by another local process without issuing background model calls.
  const timer = setInterval(() => {
    if (!journal.subscribers) return;
    try { refresh(); } catch { /* A later tick can retry; database errors never go out as events. */ }
  }, pollMs);
  timer.unref();
  signal.addEventListener('abort', () => { clearInterval(timer); journal.finish(); }, { once: true });

  return {
    publish,
    stream(request: Request): Response {
      refresh();
      return sseResponse(journal, journal.end, {
        abortSources: [signal, request], heartbeatMs,
        initial: GlobalStreamEventSchema.parse({ event: 'lore_revision', data: { loreRevision: revision } }),
      });
    },
  };
}
