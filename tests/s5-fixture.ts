import { join } from 'node:path';
import { expect } from 'vitest';
import { createEngine } from '../apps/server/src/engine/index.ts';
import type { EngineClock, EngineOptions, StoryEngine } from '../apps/server/src/engine/index.ts';
import { rollGate } from '../apps/server/src/engine/dice.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import type { Db } from '../apps/server/src/infra/db/index.ts';
import { RouterError } from '../apps/server/src/infra/router/index.ts';
import type { FinalResult, ModelCall, RouteOptions } from '../apps/server/src/infra/router/index.ts';
import type { AttemptGate } from '../apps/server/src/domain/ledger/index.ts';
import type { ProfileId, SaveMode, TurnStartResponse } from '../packages/shared/src/index.ts';
import { makeBundle, npcId, stamp, tempDirectory } from './helpers.ts';

export const ferry = 'loc.testing.ferry';
export const grove = 'loc.testing.grove';
export const rareItem = 'treasure.testing.rare';
export const plainItem = 'treasure.testing.plain';
export { npcId };
export const defaultAnswer = '院外柳叶落在茶盏边。兰舟替归舟拂开杯沿，沿着旧石阶望去，远处的渡船还未收篙。晚风把竹帘轻轻掀了一角。';
export const successful = (deltas: unknown[] = []) => ({ verdict: 'allow', reason: '已有可核实的准备。', guidance: '沿既定结果接续。', deltas });
export const denied = { verdict: 'reject', reason: '功课未到家。', guidance: '停下来整理吐纳，不要写成突破。', deltas: [] };
export const usage = { inputTokens: 137, outputTokens: 28, cacheReadTokens: 17, cacheWriteTokens: 6 };
export const target = { channel: 'mock', kind: 'openai_compat', model: 'fiction-test' } as const;

export function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
export async function settle() { for (let i = 0; i < 24; i++) await Promise.resolve(); }
export function manualClock(initial = Date.parse(stamp)) {
  let now = initial;
  let id = 0;
  const queue = new Map<number, { at: number; call: () => void }>();
  return {
    now: () => now,
    schedule(call, ms) { const key = ++id; queue.set(key, { at: now + ms, call }); return () => { queue.delete(key); }; },
    set(next: number) { now = next; },
    async elapse(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...queue].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        queue.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].call();
        await settle();
      }
      now = end;
      await settle();
    },
  } satisfies EngineClock & { set(ms: number): void; elapse(ms: number): Promise<void> };
}

type RecordedCall = ModelCall & { profile: ProfileId };
type Script = (call: RecordedCall, opts?: RouteOptions) => FinalResult | Promise<FinalResult>;
export const textResult = (text: string, stopReason: FinalResult['stopReason'] = 'end'): FinalResult => ({ text, usage, target, stopReason });
export type TestOptions = Omit<EngineOptions, 'clock' | 'dataDirectory' | 'newId'> & {
  initial?: number; saveName?: string; script?: Script; judgement?: unknown;
};
export function s5(opts: TestOptions = {}) {
  const temp = tempDirectory();
  const bundle = makeBundle();
  const location = bundle.entries.find(({ id }) => id === ferry)!;
  if (location.category !== 'location_city') throw new Error('Fixture category mismatch');
  bundle.entries.push({ ...location, id: grove, title: '松林', keys: [{ key: '松林', kind: 'primary' }] });
  for (const [id, title, grade] of [[rareItem, '天心剑', 'xianqi'], [plainItem, '青竹剑', 'faqi']] as const) {
    bundle.entries.push({
      id, title, category: 'treasure_artifact', region: 'dongcang', summary_compact: '一柄可用于测试品阶的剑。',
      content_core: '此器有可核对的出处。', keys: [{ key: title, kind: 'primary' }],
      body_json: { grade, materials: ['竹'], care: '擦净', effect: '示意' },
    });
  }
  const worldFile = join(temp.path, 'world_master.db');
  seedWorldMaster(worldFile, bundle);
  const clock = manualClock(opts.initial);
  let names = 0;
  const sent: RecordedCall[] = [];
  const prose: string[] = [];
  const router = {
    async call<T>(call: ModelCall<T>, route?: RouteOptions): Promise<FinalResult<T>> {
      const recorded = { ...call, profile: call.profile ?? call.role };
      sent.push(recorded);
      if (opts.script) return await opts.script(recorded, route) as FinalResult<T>;
      // The default fixture exercises the conservative extraction fallback with no model bound.
      if (call.role === 'extractor') throw new RouterError('param', { hint: 'no_model_for_role' });
      if (call.output.type === 'json') {
        const json: unknown = call.role === 'intent_gate' ? { intent: 'daily', confidence: 0.66, spans: [] } : opts.judgement ?? denied;
        return { ...textResult(JSON.stringify(json)), json: json as T };
      }
      if (call.signal?.aborted) return textResult('', 'aborted') as FinalResult<T>;
      const text = prose.shift() ?? defaultAnswer;
      route?.onEvent?.({ type: 'text', delta: text });
      return textResult(text) as FinalResult<T>;
    },
  };
  const config: EngineOptions = { ...opts, timeZone: opts.timeZone ?? 'Asia/Shanghai', dataDirectory: temp.path,
    worldFile, router: opts.router ?? router, clock,
    newId: () => names++ === 0 ? opts.saveName ?? 's5-save' : 'id-' + String(names).padStart(6, '0') };
  let engine = createEngine(config);
  return {
    clock, sent, prose, temp,
    get engine() { return engine; },
    reopen() { engine.close(); engine = createEngine(config); return engine; },
    cleanup() { engine.close(); temp.cleanup(); },
    save(mode: SaveMode = 'formal') {
      return engine.createSave({ name: '旧渡光阴', mode,
        character: { name: '归舟', originRegion: 'dongcang', obsession: '给故人留一盏灯', pastLifeRefs: [], talents: [] } }).saveId;
    },
    raw<T>(saveId: string, task: (db: Db) => T): T {
      const db = openWritableDb(join(temp.path, 'saves', 'save_' + saveId + '.db'));
      try { return task(db); } finally { db.close(); }
    },
  };
}

export function diceSave(gate: AttemptGate, won: boolean) {
  for (let i = 0; i < 100; i++) {
    const id = 'dice-fixture-' + i;
    if (rollGate(id, 1, 0, gate).won === won) return id;
  }
  throw new Error('No fixture seed found');
}
export async function finished(engine: StoryEngine, started: TurnStartResponse): Promise<string> {
  await engine.waitForTurn(started.turnId);
  const event = engine.readTurnEvents(started.turnId).at(-1);
  expect(event?.event, JSON.stringify(event)).toBe('done');
  if (event?.event !== 'done') throw new Error('No completed story node');
  return event.data.nodeId;
}
export async function say(engine: StoryEngine, saveId: string, input = '我给茶盏添些热水。') {
  const started = await engine.createTurn(saveId, { headNodeId: engine.getSave(saveId).activeHead!, input });
  return { ...started, nodeId: await finished(engine, started) };
}
