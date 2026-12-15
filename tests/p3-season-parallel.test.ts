import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { SeasonJob, SeasonPlugin, SeasonProposal, SeasonResult, SeasonStep } from '../apps/server/src/engine/contracts/index.ts';
import { createSeasons } from '../apps/server/src/engine/season/index.ts';
import { RouterError } from '../apps/server/src/infra/router/index.ts';
import type { GlobalStreamEvent } from '../packages/shared/src/index.ts';
import { makeSnap } from './context-fixture.ts';
import { deferred, s5, settle } from './s5-fixture.ts';

type Progress = Extract<GlobalStreamEvent, { event: 'job_progress' }>['data'];
function harness(plugin: SeasonPlugin) {
  const saveId = 'fake-save';
  const job: SeasonJob = { id: 'fake-job', head: 'test-head', fromSeason: 3, status: 'pending' };
  const steps = new Map<string, { attempts: number; inputHash: string; status: 'running' | 'done' | 'failed'; result?: SeasonResult }>();
  const progress: Progress[] = [];
  const commits: Array<readonly SeasonResult[]> = [];
  const coordinator = createSeasons({
    plugin,
    store: () => ({
      prepareSeason: () => ({ ...job }),
      readJob: () => ({ ...job }),
      jobStatus: (_id, status) => { job.status = status; },
      readStep: (_id, step) => steps.get(step)?.result,
      beginStep: (_id, step, inputHash) => {
        steps.set(step, { attempts: (steps.get(step)?.attempts ?? 0) + 1, inputHash, status: 'running' });
      },
      finishStep: (_id, step, result) => {
        const row = steps.get(step)!;
        row.status = result ? 'done' : 'failed';
        if (result) row.result = result;
      },
      commitSeason: (_job, results) => { commits.push(results); job.status = 'committed'; return undefined; },
    }),
    acquire: () => () => {},
    flush: async () => {},
    snapshot: () => makeSnap(1, { headNodeId: job.head }),
    emit(event) { if (event.event === 'job_progress') progress.push(event.data); },
    afterCommit() {},
  });
  const start = async () => {
    expect(await coordinator.advance(saveId)).toEqual({ jobId: job.id, fromYear: 1, year: 2, timeScale: 'real_day_to_game_year', yearsPerAdvance: 1 });
    await settle();
  };
  return { job, steps, progress, commits, start, wait: () => coordinator.wait(saveId, job.id), close: coordinator.close };
}

const resultOf = (title: string): SeasonProposal => ({ chronicle: [{ title, text: title + '：渡船已经靠岸。' }] });
const noOp = (id: string, extra: Partial<SeasonStep> = {}): SeasonStep => ({ id, run: () => ({}), ...extra });

it('keeps the original serial start order, priorSteps, input hash and progress for an unannotated plugin', async () => {
  const order: string[] = [];
  const seen: Record<string, string[]> = {};
  const first = deferred();
  const ids = ['water', 'mountain', 'scribe'];
  const f = harness({ steps: ids.map((id) => ({ id, async run({ priorSteps }) {
    order.push(id);
    seen[id] = Object.values(priorSteps).map((output) => output.chronicle[0]!.title);
    if (id === 'water') await first.promise;
    return resultOf(id);
  } })) });
  try {
    await f.start();
    expect(order).toEqual(['water']);
    first.resolve();
    expect(await f.wait()).toBe('committed');
    expect(order).toEqual(ids);
    expect(seen).toEqual({ water: [], mountain: ['water'], scribe: ['water', 'mountain'] });
    const oldInput = Object.fromEntries(ids.slice(0, 2).map((id) => [id, f.steps.get(id)?.result]));
    expect(f.steps.get('scribe')?.inputHash).toBe(createHash('sha256').update(
      JSON.stringify([f.job.head, f.job.fromSeason, 'scribe', oldInput]),
    ).digest('hex'));
    expect(f.progress.map(({ status, completed, total }) => [status, completed, total])).toEqual([
      ['pending', 0, 3], ['running', 0, 3], ['running', 1, 3], ['running', 2, 3], ['running', 3, 3],
      ['awaiting_commit', 3, 3], ['committed', 3, 3],
    ]);
  } finally { first.resolve(); f.close(); }
});

it('runs two steps in the same layer before either has resolved', async () => {
  const a = deferred();
  const b = deferred();
  const started: string[] = [];
  const f = harness({ steps: ([['a', a], ['b', b]] as const).map(([id, gate]) => ({
    id, layer: 0, async run({ priorSteps }) {
      expect(priorSteps).toEqual({});
      started.push(id);
      await gate.promise;
      return resultOf(id);
    },
  })) });
  try {
    await f.start();
    expect(started).toEqual(['a', 'b']);
    expect(f.steps.get('a')?.status).toBe('running');
    expect(f.steps.get('b')?.status).toBe('running');
    a.resolve();
    b.resolve();
    expect(await f.wait()).toBe('committed');
  } finally { a.resolve(); b.resolve(); f.close(); }
});

it('caps five ready steps at two in flight and starts them in declaration order', async () => {
  const gates = Array.from({ length: 5 }, () => deferred());
  const order: number[] = [];
  let running = 0;
  let highWater = 0;
  const f = harness({ maxConcurrency: 2, steps: gates.map((gate, i) => ({
    id: 'step-' + i, layer: 0, async run() {
      order.push(i);
      highWater = Math.max(highWater, ++running);
      await gate.promise;
      running--;
      return {};
    },
  })) });
  try {
    await f.start();
    expect(order).toEqual([0, 1]);
    for (const [gate, expected] of [[1, 3], [0, 4], [2, 5]] as const) {
      gates[gate]!.resolve();
      await settle();
      expect(order).toEqual([0, 1, 2, 3, 4].slice(0, expected));
    }
    for (const gate of gates) gate.resolve();
    expect(await f.wait()).toBe('committed');
    expect(highWater).toBe(2);
  } finally { for (const gate of gates) gate.resolve(); f.close(); }
});

it('joins layer dependencies with explicit forward edges and passes only their transitive outputs in declaration order', async () => {
  const a = deferred(), independent = deferred();
  const received: Record<string, string[]> = {};
  const step = (id: string, extra: Partial<SeasonStep> = {}, wait?: Promise<void>): SeasonStep => ({
    id, ...extra, async run({ priorSteps }) {
      received[id] = Object.keys(priorSteps);
      await wait;
      return resultOf(id);
    },
  });
  const f = harness({ steps: [
    step('final', { dependsOn: ['middle', 'extra'] }),
    step('middle', { layer: 1 }),
    step('a', { layer: 0 }, a.promise),
    step('b', { layer: 0 }),
    step('extra', { dependsOn: ['b'] }),
    step('unrelated', {}, independent.promise),
  ] });
  try {
    await f.start();
    expect(received).toEqual({ a: [], b: [], extra: ['b'], unrelated: [] });
    a.resolve();
    await settle();
    expect(received.middle).toEqual(['a', 'b']);
    expect(received.final).toEqual(['middle', 'a', 'b', 'extra']);
    expect(f.steps.get('unrelated')?.status).toBe('running');
    independent.resolve();
    expect(await f.wait()).toBe('committed');
    expect(f.commits[0]?.map((output) => output.chronicle[0]?.title)).toEqual(['final', 'middle', 'a', 'b', 'extra', 'unrelated']);
  } finally { a.resolve(); independent.resolve(); f.close(); }
});

it('cancels unfinished peers, waits for their settled results, and resumes only missing checkpoints', async () => {
  const fail = deferred(), canceled = deferred(), settlePeer = deferred();
  const completed = vi.fn(() => resultOf('checkpoint'));
  const broken = vi.fn(async () => {
    if (broken.mock.calls.length === 1) { await fail.promise; throw new Error('incomplete proposal'); }
    return resultOf('retried after resume');
  });
  const peer = vi.fn(async ({ signal }: Parameters<SeasonStep['run']>[0]) => {
    if (peer.mock.calls.length === 1) {
      signal.addEventListener('abort', () => canceled.resolve(), { once: true });
      await settlePeer.promise;
    }
    return resultOf('peer output');
  });
  const final = vi.fn(() => resultOf('final'));
  const f = harness({ steps: [
    { id: 'checkpoint', layer: 0, run: completed }, { id: 'broken', layer: 0, retries: 0, run: broken },
    { id: 'peer', layer: 0, run: peer }, { id: 'final', layer: 1, run: final },
  ] });
  try {
    await f.start();
    expect(f.steps.get('checkpoint')?.status).toBe('done');
    expect(f.steps.get('peer')?.status).toBe('running');
    const pending = f.wait();
    fail.resolve();
    await canceled.promise;
    expect(f.job.status).toBe('running');
    expect(final).not.toHaveBeenCalled();
    settlePeer.resolve();
    expect(await pending).toBe('failed');
    expect(f.job.status).toBe('failed');
    expect(f.commits).toEqual([]);
    expect(f.steps.get('checkpoint')).toMatchObject({ attempts: 1, status: 'done' });
    expect(f.steps.get('peer')).toMatchObject({ attempts: 1, status: 'failed' });
    expect(f.steps.get('peer')?.result).toBeUndefined();
    expect(f.progress.at(-1)).toMatchObject({ status: 'failed', completed: 1 });

    const resumedAt = f.progress.length;
    await f.start();
    expect(await f.wait()).toBe('committed');
    expect(f.progress.slice(resumedAt, resumedAt + 2)).toMatchObject([
      { status: 'failed', completed: 1 }, { status: 'running', completed: 1 },
    ]);
    expect([completed, broken, peer, final].map((fn) => fn.mock.calls.length)).toEqual([1, 2, 2, 1]);
    expect(f.steps.get('peer')).toMatchObject({ attempts: 2, status: 'done' });
    expect(f.commits[0]?.map((output) => output.chronicle[0]?.title))
      .toEqual(['checkpoint', 'retried after resume', 'peer output', 'final']);
  } finally { fail.resolve(); settlePeer.resolve(); f.close(); }
});

it('retries one thrown proposal failure by default and records two attempts in SQLite', async () => {
  const run = vi.fn(() => {
    if (run.mock.calls.length === 1) throw new Error('proposal validation failed');
    return resultOf('第二次通过');
  });
  const f = s5({ seasonPlugin: { steps: [{ id: 'retry', layer: 0, run }] } });
  try {
    const save = f.save();
    const job = await f.engine.advance(save);
    if (!('jobId' in job)) throw new Error(job.reason);
    expect(await f.engine.waitForSeasonJob(save, job.jobId)).toBe('committed');
    expect(run).toHaveBeenCalledTimes(2);
    expect(f.raw(save, (db) => db.get('SELECT step, attempts, status FROM sim_steps WHERE job_id = ?', job.jobId)))
      .toEqual({ step: 'retry', attempts: 2, status: 'done' });
    expect(f.engine.listChronicle(save).filter((entry) => entry.jobId !== null).map(({ title }) => title)).toEqual(['第二次通过']);
  } finally { f.cleanup(); }
});

it('retries schema validation without compounding model router transport retries', async () => {
  const invalid = vi.fn(() => invalid.mock.calls.length === 1 ? resultOf('') : resultOf('repaired'));
  const good = harness({ steps: [{ id: 'validate', layer: 0, retries: 1, run: invalid }] });
  await good.start();
  expect(await good.wait()).toBe('committed');
  expect(good.steps.get('validate')?.attempts).toBe(2);
  const network = vi.fn(() => { throw new RouterError('retryable'); });
  const bad = harness({ steps: [{ id: 'transport', layer: 0, retries: 3, run: network }] });
  await bad.start();
  expect(await bad.wait()).toBe('failed');
  expect(network).toHaveBeenCalledTimes(1);
});

it.each([
  ['explicit cycle', [noOp('a', { dependsOn: ['b'] }), noOp('b', { dependsOn: ['a'] })]],
  ['cycle involving a layer', [noOp('a', { layer: 0, dependsOn: ['b'] }), noOp('b', { layer: 1 })]],
  ['unknown dependency', [noOp('a', { dependsOn: ['missing'] })]],
  ['self-dependency', [noOp('a', { dependsOn: ['a'] })]],
  ['negative layer', [noOp('a', { layer: -1 })]],
  ['fractional layer', [noOp('a', { layer: 0.5 })]],
  ['layer above 99', [noOp('a', { layer: 100 })]],
  ['negative retries', [noOp('a', { retries: -1 })]],
  ['fractional retries', [noOp('a', { retries: 1.5 })]],
  ['retries above three', [noOp('a', { retries: 4 })]],
  ['duplicate id', [noOp('a'), noOp('a')]],
  ['invalid id', [noOp('a/b')]],
] as const)('rejects %s at construction', (_name, steps) => {
  expect(() => harness({ steps })).toThrow(/^Invalid season step graph:/u);
});

it.each([0, 1.5, 1025])('rejects maxConcurrency %s at construction', (maxConcurrency) => {
  expect(() => harness({ steps: [], maxConcurrency })).toThrow('invalid maxConcurrency');
});

it('writes chronicle rows in declaration order even when SQLite checkpoints finish in the opposite order', async () => {
  const gate = deferred(), reached = deferred();
  const f = s5({ seasonPlugin: { steps: [
    { id: 'declared-first', layer: 0, async run() { await gate.promise; return resultOf('先声明'); } },
    { id: 'declared-second', layer: 0, run() { reached.resolve(); return resultOf('后声明'); } },
  ] } });
  try {
    const save = f.save();
    const job = await f.engine.advance(save);
    if (!('jobId' in job)) throw new Error(job.reason);
    await reached.promise;
    await settle();
    expect(f.raw(save, (db) => db.all('SELECT step, status FROM sim_steps WHERE job_id = ? ORDER BY step', job.jobId)))
      .toEqual([{ step: 'declared-first', status: 'running' }, { step: 'declared-second', status: 'done' }]);
    expect(f.engine.listChronicle(save)).toEqual([]);
    gate.resolve();
    expect(await f.engine.waitForSeasonJob(save, job.jobId)).toBe('committed');
    expect(f.engine.listChronicle(save).filter((entry) => entry.jobId !== null).map(({ title }) => title)).toEqual(['先声明', '后声明']);
  } finally { gate.resolve(); f.cleanup(); }
});

it('aborts running steps on close without committing or writing to a closed store', async () => {
  const resume = deferred();
  let observed: AbortSignal | undefined;
  const f = harness({ steps: [{ id: 'wait', layer: 0, async run({ signal }) {
    observed = signal;
    await resume.promise;
    return resultOf('must not persist');
  } }] });
  try {
    await f.start();
    const done = f.wait();
    f.close();
    expect(observed?.aborted).toBe(true);
    resume.resolve();
    expect(await done).toBe('abandoned');
    expect(f.steps.get('wait')?.status).toBe('running');
    expect(f.commits).toEqual([]);
  } finally { resume.resolve(); f.close(); }
});
