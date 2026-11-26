import { expect, it, vi } from 'vitest';
import { createRuntime } from '../apps/server/src/api/index.ts';
import { npcId } from './helpers.ts';
import { manualClock } from './s5-fixture.ts';
import { character, decoded, fixtureWorld, json, nextGlobal } from './s6-fixture.ts';

it('forwards next-season jade once and only credits actual online time', async () => {
  const world = fixtureWorld();
  try {
    const clock = manualClock();
    const fetch = vi.fn(async () => { throw new Error('No model calls expected'); });
    const draft = { sender: npcId, threadId: 'next-season', content: '灯火还亮着。' };
    const runtime = createRuntime({ dataDirectory: world.path, clock, timeZone: 'Asia/Shanghai', fetch,
      seasonPlugin: { steps: [{ id: 'rollover', run: () => ({ jade: [draft,
        { ...draft, threadId: 'online-only', deliverAfterOnlineMin: 1 }] }) }] } });
    try {
      const { app, engine } = runtime;
      const { saveId } = await decoded(await app.request('/api/saves', json('POST', { name: '新季验收', mode: 'formal', character })), 'POST /api/saves');
      engine.beginOnline(saveId);
      await clock.elapse(60_000);
      engine.pulseOnline(saveId); // A minute from the old season cannot pay for new jade.
      const reader = (await app.request('/api/events', { signal: AbortSignal.timeout(2_500) })).body!.getReader();
      expect((await nextGlobal(reader)).event).toBe('lore_revision');
      const advance = await decoded(await app.request(`/api/saves/${saveId}/season/advance`, { method: 'POST' }), 'POST /api/saves/:id/season/advance');
      if (!('jobId' in advance)) throw new Error('Expected a season job');
      expect(await engine.waitForSeasonJob(saveId, advance.jobId)).toBe('committed');
      const [ready] = engine.listJade(saveId, draft.threadId);
      const [waiting] = engine.listJade(saveId, 'online-only');
      expect(ready).toMatchObject({ status: 'delivered', seasonIndex: 1 });
      expect(waiting).toMatchObject({ status: 'queued', seasonIndex: 1 });

      clock.set(clock.now() + 30 * 86_400_000);
      expect(engine.pulseOnline(saveId).delivered).toEqual([]);
      await clock.elapse(60_000);
      expect(engine.pulseOnline(saveId).delivered).toEqual([waiting!.id]);
      expect(engine.pulseOnline(saveId).delivered).toEqual([]);
      const marker = engine.queueJade(saveId, { ...draft, threadId: 'end-marker' });
      const jade: string[] = [];
      for (;;) {
        const event = await nextGlobal(reader);
        if (event.event !== 'jade') continue;
        if (event.data.id === marker.id) break;
        jade.push(event.data.id);
      }
      expect(jade).toEqual([ready!.id, waiting!.id]);
      expect(fetch).not.toHaveBeenCalled();
      await reader.cancel();
    } finally { runtime.close(); }
  } finally { world.cleanup(); }
});
