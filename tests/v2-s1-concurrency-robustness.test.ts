import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FrontPipelineConfigSchema, NarratorBriefSchema, NpcIntentWireSchema } from '../packages/shared/src/index.ts';
import type { AgentRole, ChannelWrite, SeedBundleInput } from '../packages/shared/src/index.ts';
import { createRuntime } from '../apps/server/src/api/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { promptPath, readTreePath } from '../apps/server/src/domain/tree/index.ts';
import { createEngine } from '../apps/server/src/engine/index.ts';
import { adaptiveRelease } from '../apps/server/src/engine/pipeline/front.ts';
import { PurityViolation } from '../apps/server/src/engine/pipeline/purity.ts';
import { writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import type { Db } from '../apps/server/src/infra/db/index.ts';
import { CapsStore, ModelRouter, RouterError } from '../apps/server/src/infra/router/index.ts';
import type { ModelCall, ModelFetch } from '../apps/server/src/infra/router/index.ts';
import { PriorityQueue } from '../apps/server/src/infra/router/queue.ts';
import { repairJson } from '../apps/server/src/infra/router/structured.ts';
import { estimateTokens } from '../apps/server/src/infra/tokens.ts';
import { rumor } from './context-fixture.ts';
import { makeBundle, npcId, stamp, tempDirectory } from './helpers.ts';
import { openaiFrame, openaiText, sseData, sseResponse, textCall } from './router-fixtures.ts';
import { diceSave, ferry, finished, s5, settle, successful, textResult } from './s5-fixture.ts';
import { character, decoded, frontModelJson, json, modelJson, rejected } from './s6-fixture.ts';

afterEach(() => vi.useRealTimers());

const channel = { id: 'v2-fixture', kind: 'openai_compat', baseUrl: 'https://v2.fixture.invalid/v1' } as const;
const target = { channel: channel.id, model: 'gpt-4o-mini', fallback: [] };
const wire = (init: RequestInit) => JSON.parse(String(init.body)) as {
  stream: boolean; model: string; messages: { role: string; content: string }[];
  response_format?: { json_schema: { name: string } };
  tools?: { function: { name: string } }[];
};
const outputName = (body: ReturnType<typeof wire>) => body.response_format?.json_schema.name ?? body.tools?.[0]?.function.name;
const routerFor = (fetch: ModelFetch, channels: ChannelWrite[] = [channel]) =>
  new ModelRouter({ channels, defaults: target, fetch, now: Date.now, random: () => 0.5, caps: new CapsStore({ overrideFile: false }) });
const delay = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const saveRequest = { name: 'V2-S1 离线回归', mode: 'formal' as const, character: { ...character, pastLifeRefs: [], talents: [] } };
const breakthrough = { kind: 'breakthrough', subject: 'player', key: 'lianqi/early->lianqi/middle' } as const;

function fixture(bundle: SeedBundleInput, fetch: ModelFetch, options: {
  lore?: ChannelWrite; loreModel?: string; saveId?: string; minDispatchGapMs?: number;
} = {}) {
  const temp = tempDirectory();
  const file = join(temp.path, 'world_master.db');
  const plain = { ...channel, initialConcurrent: 12, minDispatchGapMs: options.minDispatchGapMs ?? 0 };
  const clock = { now: Date.now };
  try {
    seedWorldMaster(file, bundle);
    writeLocalConfig({ configVersion: 2, channels: options.lore ? [plain, options.lore] : [plain], defaults: target,
      ...(options.lore ? { roles: { 'probe.lore': { channel: options.lore.id, model: options.loreModel ?? target.model } } } : {}) }, temp.path);
    const router = new ModelRouter({ channels: options.lore ? [plain, options.lore] : [plain], defaults: target,
      ...(options.lore ? { roles: { 'probe.lore': { channel: options.lore.id, model: options.loreModel ?? target.model, fallback: [] } } } : {}),
      now: clock.now, random: () => 0.5, caps: new CapsStore({ overrideFile: false }), fetch });
    // Pin the save identifier only for the deterministic winning breakthrough fixture.
    if (options.saveId) {
      const starter = createEngine({ dataDirectory: temp.path, worldFile: file, router, clock, newId: () => options.saveId! });
      try { starter.createSave(saveRequest); } finally { starter.close(); }
    }
    const runtime = createRuntime({ dataDirectory: temp.path, router, clock, dev: true, extractor: () => ({}) });
    const { engine } = runtime;
    const saveId = options.saveId ?? engine.createSave(saveRequest).saveId;
    const raw = <T>(read: (db: Db) => T, id = saveId): T => {
      const db = openWritableDb(join(temp.path, 'saves', 'save_' + id + '.db'));
      try { return read(db); } finally { db.close(); }
    };
    return { ...runtime, saveId, raw, root: engine.getSave(saveId).activeHead!,
      turn(input: string, id = saveId) { return engine.createTurn(id, { headNodeId: engine.getSave(id).activeHead!, input }); },
      brief(userNodeId: string) {
        return raw((db) => NarratorBriefSchema.parse(JSON.parse(gunzipSync(
          db.get('SELECT brief_gz FROM turn_briefs WHERE user_node = ?', userNodeId)?.brief_gz as Uint8Array).toString('utf8'))));
      },
      dispose() { runtime.close(); temp.cleanup(); },
    };
  } catch (error) { temp.cleanup(); throw error; }
}

describe('V2-S1 · shared adaptive channel governor', () => {
  it('takes at most two 429s and loses no request in a mixed burst of twenty against a three-slot gateway', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    let active = 0;
    const rejectedAt: number[] = [];
    const dispatched: number[] = [];
    const fetch = vi.fn<ModelFetch>(async () => {
      dispatched.push(Date.now());
      if (active === 3) {
        rejectedAt.push(Date.now());
        return Response.json({ error: { type: 'rate_limit_error' } }, { status: 429, headers: { 'retry-after': '1' } });
      }
      active++;
      try { await delay(80); return openaiText('仍然有回音。'); } finally { active--; }
    });
    const router = routerFor(fetch);
    const calls = Array.from({ length: 20 }, (_, i) => router.call({ ...textCall,
      role: i % 2 ? 'npc_life' : 'narrator', priority: i % 2 ? 2 : 0 }));
    const complete = Promise.allSettled(calls);
    await vi.advanceTimersByTimeAsync(25_000);
    const results = await complete;
    expect(results).toHaveLength(20);
    expect(results.every((result) => result.status === 'fulfilled' && result.value.text === '仍然有回音。')).toBe(true);
    expect(rejectedAt.length).toBeGreaterThan(0);
    expect(rejectedAt.length).toBeLessThanOrEqual(2);
    expect(fetch).toHaveBeenCalledTimes(20 + rejectedAt.length);
    expect(dispatched.slice(0, 4)).toEqual([0, 25, 50, 75]);
    for (const at of rejectedAt) expect(dispatched.find((time) => time > at)! - at).toBeGreaterThanOrEqual(1_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts at six, grows only after a full window of successes, and lowers the window before the shared cooldown reopens', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const queue = new PriorityQueue(() => ({ maxConcurrent: 12, minDispatchGapMs: 0 }), { now: Date.now, random: () => 0.5 });
    const attempts: ReturnType<typeof Promise.withResolvers<string>>[] = [];
    const launch = () => queue.run('main', 0, () => {
      const attempt = Promise.withResolvers<string>();
      attempts.push(attempt);
      return attempt.promise;
    });
    const outcomes = Promise.allSettled(Array.from({ length: 18 }, launch));
    await settle();
    expect(attempts).toHaveLength(6);
    for (let i = 0; i < 5; i++) { attempts[i]!.resolve('ok'); await settle(); }
    expect(attempts).toHaveLength(11); // one replacement per success, no growth yet
    attempts[5]!.resolve('ok'); await settle();
    expect(attempts).toHaveLength(13); // sixth success grew the window to seven
    attempts[6]!.reject(new RouterError('retryable', { status: 529, retryAfterMs: 1_200 }));
    await settle();
    // Existing successful attempts may finish, but cannot dispatch through the cooldown.
    for (let i = 7; i < 9; i++) attempts[i]!.resolve('ok');
    await vi.advanceTimersByTimeAsync(1_199);
    expect(attempts).toHaveLength(13);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts).toHaveLength(13); // four outstanding, which no longer fit the halved window
    attempts[9]!.resolve('ok'); await settle();
    expect(attempts).toHaveLength(14);
    for (let i = 10; i < 18; i++) { attempts[i]!.resolve('ok'); await settle(); }
    expect((await outcomes).filter(({ status }) => status === 'rejected')).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('paces an RPM-limited channel, honors P0 sub-priority over FIFO, and refreshes without discarding waiters', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const order: Array<[number, string]> = [];
    const fetch: ModelFetch = async (_url, init) => {
      order.push([Date.now(), wire(init).messages.at(-1)!.content]);
      return openaiText('ok');
    };
    const policy = { ...channel, rpmLimit: 120, minDispatchGapMs: 0 };
    const router = routerFor(fetch, [policy]);
    const call = (role: AgentRole, text: string, priority: ModelCall['priority'] = 0) =>
      router.call({ ...textCall, role, priority, messages: [{ kind: 'turn', role: 'user', text }] });
    const first = call('narrator', 'warmup');
    const queued = [call('probe.lore', 'lore'), call('probe.memory', 'memory'), call('steward.scene', 'scene'),
      call('npc_intent', 'npc'), call('narrator', 'narrator'), call('tiandao_judge', 'judge'), call('npc_life', 'background', 2)];
    await vi.advanceTimersByTimeAsync(499);
    expect(order).toEqual([[0, 'warmup']]);
    await vi.advanceTimersByTimeAsync(1);
    expect(order.at(-1)).toEqual([500, 'narrator']);
    router.updateSettings({ channels: [{ ...policy, rpmLimit: null, minDispatchGapMs: 30 }] });
    await vi.advanceTimersByTimeAsync(180);
    expect(order).toEqual([[0, 'warmup'], [500, 'narrator'], [530, 'judge'], [560, 'scene'], [590, 'npc'],
      [620, 'memory'], [650, 'lore'], [680, 'background']]);
    await Promise.all([first, ...queued]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

function macroBundle(counts: readonly [number, number, number] = [18, 18, 18]) {
  const bundle = makeBundle();
  for (let i = 0; i < Math.max(...counts); i++) {
    const base = { region: 'dongcang' as const, activation: 'bound' as const, bind_json: { locations: [ferry] },
      summary_compact: '迁移前已确认的渡口记录。', content_core: '公开记录会随场景收进资料。'.repeat(40), keys: [] };
    if (i < counts[0]) bundle.entries.push({ ...base, id: 'v2.law.rule' + i, title: '律例' + i, category: 'law_cosmology',
      body_json: { principle: '时令与口径分开核对', scope: ['渡口'], limits: ['以当地记录为准'] } });
    if (i < counts[1]) bundle.entries.push(rumor('v2.beings.rumor' + i, '传闻' + i, base));
    if (i < counts[2]) bundle.entries.push({ ...base, id: 'v2.arts.artifact' + i, title: '法器' + i, category: 'treasure_artifact',
      body_json: { grade: 'faqi', materials: ['竹'], care: '束好', effect: '引路' } });
  }
  return bundle;
}

const standardReply = (body: ReturnType<typeof wire>) => frontModelJson(outputName(body))
  ?? modelJson({ intent: 'daily', confidence: 1, spans: [] });

it('records one timed attempt per foreground task even when two saves share a paced router', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(stamp));
  const bundle = macroBundle();
  const original = bundle.entries.find((entry) => entry.category === 'npc_core')!;
  bundle.entries.push({ ...original, id: 'npc.dongcang.lin_jichuan', title: '林霁川', keys: [{ key: '林霁川', kind: 'primary' }] });
  const f = fixture(bundle, async (_url, init) => {
    const body = wire(init);
    if (body.stream) return openaiText('渡口的灯正亮着。');
    if (outputName(body) === 'npc_intent') return modelJson({ stance: '照应', desire: '', beat: '', emotion: '', withhold: [] });
    return standardReply(body);
  }, { minDispatchGapMs: 50 });
  try {
    const other = f.engine.createSave({ ...saveRequest, name: '另一并发存档' }).saveId;
    const a = await f.turn('我在渡口等一等。');
    const b = await f.turn('我看一眼石桥。', other);
    await vi.advanceTimersByTimeAsync(2_000);
    await Promise.all([finished(f.engine, a), finished(f.engine, b)]);
    for (const [saveId, { turnId, userNodeId }] of [[f.saveId, a], [other, b]] as const) f.raw((db) => {
      const tasks = db.all("SELECT id, role, scope FROM agent_tasks WHERE kind = 'front' AND base_head = ? ORDER BY id", userNodeId);
      expect(tasks.map(({ role }) => role).sort()).toEqual([
        'npc_intent', 'npc_intent', 'probe.lore', 'probe.lore', 'probe.lore', 'probe.memory', 'probe.undercurrent', 'steward.scene',
      ]);
      expect(db.all("SELECT task_id, role, scope, turn_id, status, ttft_ms FROM llm_calls WHERE task_id IN (SELECT id FROM agent_tasks WHERE kind='front') ORDER BY task_id"))
        .toEqual(tasks.map(({ id, role, scope }) => ({ task_id: id, role, scope, turn_id: turnId, status: 'ok', ttft_ms: expect.any(Number) })));
      expect(db.get("SELECT count(*) AS n FROM llm_calls WHERE role='lore_scribe' AND turn_id IS NULL")?.n).toBeGreaterThan(0);
      expect(db.all('SELECT DISTINCT turn_id FROM llm_calls WHERE turn_id IS NOT NULL')).toEqual([{ turn_id: turnId }]);
    }, saveId);
  } finally { f.dispose(); }
});

describe('V2-S1 · D1 adaptive release', () => {
  it('uses both quorum clocks and never expires critical or scene lanes on explicit opt-out', () => {
    const config = FrontPipelineConfigSchema.parse({ disableTimeout: true });
    const lore = [{ group: 'lore', settledMs: 400 }, { group: 'lore', settledMs: 4_000 }, { group: 'lore' }] as const;
    expect(adaptiveRelease(config, 6_499, lore)).toMatchObject({ ready: false, nextAt: 6_500 });
    expect(adaptiveRelease(config, 6_500, lore)).toMatchObject({ ready: true, loreOutcome: 'straggler_cutoff' });
    expect(adaptiveRelease(config, 90_000, [...lore, { group: 'critical' }, { group: 'scene' }])).toMatchObject({
      ready: false, deadlines: { critical: Infinity, scene: Infinity, lore: 6_500 },
    });
    expect(adaptiveRelease(config, 90_000, [lore[0], lore[2]])).toMatchObject({ ready: false, nextAt: Infinity });
    expect(adaptiveRelease(config, 90_000, [lore[2]])).toMatchObject({ ready: false, nextAt: Infinity });
    const timed = FrontPipelineConfigSchema.parse({ safetyTimeoutMs: 8_000, castTimeoutMs: 2_000 });
    const pending = [...lore, { group: 'critical' }, { group: 'scene' }] as const;
    expect(adaptiveRelease(timed, 2_000, pending)).toMatchObject({
      ready: false, deadlines: { critical: 8_000, scene: 2_000, lore: 2_000 }, loreOutcome: 'timeout', nextAt: 8_000,
    });
    expect(adaptiveRelease(timed, 8_000, pending).ready).toBe(true);
    for (const castTimeoutMs of [0, 2_000, 120_000]) expect(FrontPipelineConfigSchema.parse({ castTimeoutMs }).castTimeoutMs).toBe(castTimeoutMs);
    for (const castTimeoutMs of [1, 1_999, 120_001]) expect(FrontPipelineConfigSchema.safeParse({ castTimeoutMs }).success).toBe(false);
  });

  it.each([false, true])('freezes deterministic lore and cuts the straggler, with queued=%s', async (queued) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(stamp));
    const begin = Date.now();
    const narration: number[] = [];
    const sent: string[] = [];
    const wireSignals: AbortSignal[] = [];
    const loreChannel = { ...channel, id: 'lore', baseUrl: 'https://lore.fixture.invalid/v1',
      minDispatchGapMs: 0, ...(queued ? { rpmLimit: 20 } : {}) };
    const f = fixture(macroBundle(), async (_url, init) => {
      const body = wire(init);
      if (body.stream) { narration.push(Date.now() - begin); return openaiText('渡边炉火一直亮着。'); }
      if (outputName(body) !== 'lore_picks') return standardReply(body);
      const macro = /知识分片：(\w+)/u.exec(body.messages.at(-1)!.content)![1]!;
      sent.push(macro);
      if (macro === 'world_forces') wireSignals.push(init.signal!);
      await delay(macro === 'world_forces' ? 30_000 : 400);
      return modelJson({ picks: [] });
    }, { lore: loreChannel });
    try {
      const turn = await f.turn('我看向岸边的灯。');
      const expected = queued ? 5_900 : 4_500; // second response at 3,400 ms when RPM is enabled
      await vi.advanceTimersByTimeAsync(expected - 1);
      expect(narration).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      await finished(f.engine, turn);
      expect(narration).toEqual([expected]);
      if (!queued) expect(narration[0]).toBeLessThanOrEqual(4_600);
      const frozen = f.brief(turn.userNodeId);
      expect(frozen.degraded).toEqual(['probe.lore#world_forces:straggler_cutoff']);
      expect(frozen.lore).toHaveLength(18);
      expect(frozen.lore.every(({ id, relevance }) => id.startsWith('v2.law.') && relevance >= 0.35)).toBe(true);
      const straggler = () => f.raw((db) => db.get("SELECT status, error, output_json FROM agent_tasks WHERE scope = 'lore_shard:world_forces'"));
      expect(straggler()).toMatchObject({ status: 'failed', error: 'straggler_cutoff' });
      expect(f.engine.inspector(turn.turnId)?.front?.lanes.find(({ scope }) => scope.endsWith('world_forces')))
        .toMatchObject({ settledMs: expected, outcome: 'straggler_cutoff' });
      expect(wireSignals.map(({ aborted }) => aborted)).toEqual(queued ? [] : [false]);
      await vi.advanceTimersByTimeAsync(30_000 - expected);
      expect(sent).toEqual(queued ? ['arts_treasures', 'beings_events'] : ['arts_treasures', 'beings_events', 'world_forces']);
      expect(straggler()).toMatchObject(queued ? { status: 'failed', error: 'straggler_cutoff' }
        : { status: 'done', error: null, output_json: '[]' });
      expect(f.brief(turn.userNodeId)).toEqual(frozen);
    } finally { f.dispose(); }
  });
});

describe('V2-S1 · lore prefix and structured output', () => {
  it('merges a bucket of fewer than eight entries into the smaller viable bucket without losing pick eligibility', async () => {
    const merged = 'v2.arts.artifact1';
    const shardOf = new Map<string, string>();
    const f = fixture(macroBundle([22, 24, 3]), async (_url, init) => {
      const body = wire(init);
      if (body.stream) return openaiText('渡边还留着灯。');
      if (outputName(body) !== 'lore_picks') return standardReply(body);
      const macro = /知识分片：(\w+)/u.exec(body.messages.at(-1)!.content)![1]!;
      for (const { content } of body.messages) for (const [, id] of content.matchAll(/词条 ([\w.]+)【/gu)) {
        expect(shardOf.has(id!)).toBe(false);
        shardOf.set(id!, macro);
      }
      return modelJson({ picks: macro === 'world_forces' ? [{ id: merged, granularity: 1, relevance: 0.95, why: '' }] : [] });
    });
    try {
      const turn = await f.turn('我把渡口的灯挂好。');
      await finished(f.engine, turn);
      expect(shardOf.size).toBe(49);
      expect([...new Set(shardOf.values())].sort()).toEqual(['beings_events', 'world_forces']);
      expect(shardOf.get(merged)).toBe('world_forces');
      expect(f.brief(turn.userNodeId).lore).toEqual([{ id: merged, granularity: 1, relevance: 0.95 }]);
    } finally { f.dispose(); }
  });

  it('keeps the same Z1/Z2 for three real wire calls, keeps full public cards, and counts DeepSeek cache reads', async () => {
    const bundle = makeBundle();
    const sceneA = 'v2.fixed.a', sceneB = 'v2.fixed.b';
    const keyword = 'v2.dynamic.keyword', skip = 'v2.fixed.skip';
    const pinnedLaw = 'v2.constant.rule';
    const longBody = '起首的公开资料可核对。' + '为测试准备的一段长正文。'.repeat(45) + '不应出现在摘要末尾的标记。';
    bundle.entries.push(rumor(sceneB, '远处的回音', { content_core: longBody }), rumor(sceneA, '本地线索', {
      activation: 'bound', bind_json: { locations: [ferry] }, content_core: longBody,
      content_secret: '严禁出窗的未解锁示例。', secret_gate: { flags: ['secret.' + sceneA] },
    }), rumor(skip, '当前略过', { activation: 'bound', bind_json: { locations: [ferry] } }),
    // Keep the keyword-only fixture out of the regional rumor draw on turn zero.
    { ...rumor(keyword, '曲港水牌', { content_core: longBody }), category: 'treasure_artifact',
      body_json: { grade: 'faqi', materials: ['木'], care: '擦净', effect: '示意' } },
    { id: pinnedLaw, title: '常驻测试公理', category: 'law_cosmology', region: 'global', activation: 'constant',
      summary_compact: '这是主笔固定收到的公理。', content_core: '这是主笔固定收到的公理。', keys: [{ key: '常驻测试公理', kind: 'primary' }],
      body_json: { principle: '公示口径', scope: ['五域'], limits: ['此项不参与分片选择'] } });
    bundle.lore_relations!.push({ src: ferry, dst: sceneB, rel: 'located_in' });
    const lore = { ...channel, id: 'deepseek', minDispatchGapMs: 0, baseUrl: 'https://deepseek.fixture.invalid/v1' };
    const seen: ReturnType<typeof wire>[] = [];
    const f = fixture(bundle, async (_url, init) => {
      const body = wire(init);
      if (body.stream) return openaiText('渡工把茶置在桥边。');
      if (body.model !== 'deepseek-chat') return standardReply(body);
      seen.push(body);
      const picks = [[sceneA, 3], [sceneB, 1], [skip, 0], [keyword, 2], [ferry, 3], [pinnedLaw, 3]] as const;
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
          picks: picks.map(([id, granularity]) => ({ id, granularity, relevance: 0.9, why: '候选回归' })),
        }) } }],
        usage: { prompt_tokens: 2_000, completion_tokens: 100, prompt_cache_hit_tokens: 1_200, prompt_cache_miss_tokens: 800 },
      });
    }, { lore, loreModel: 'deepseek-chat' });
    try {
      const inputs = ['常驻测试公理我记住了。', '今天问一问曲港水牌。', '我把茶盏放回桌面。'];
      const hashes: unknown[] = [];
      for (const input of inputs) {
        const turn = await f.turn(input);
        await finished(f.engine, turn);
        const lane = f.engine.inspector(turn.turnId)?.front?.lanes.find(({ role }) => role === 'probe.lore');
        expect(lane).toMatchObject({ scope: 'lore_shard:unified', outcome: 'ok', cacheReadRatio: 0.6,
          stableHash: { Z1: expect.stringMatching(/^sha256:/u), Z2: expect.stringMatching(/^sha256:/u) } });
        hashes.push(lane!.stableHash);
        const picks = f.brief(turn.userNodeId).lore;
        expect(picks).toContainEqual({ id: sceneA, granularity: 2, relevance: 0.9 }); // 3 cannot reveal the locked layer
        expect(picks).toContainEqual({ id: sceneB, granularity: 1, relevance: 0.9 });
        expect(picks.map(({ id }) => id)).not.toContain(ferry);
        expect(picks.map(({ id }) => id)).not.toContain(pinnedLaw);
        expect(picks.map(({ id }) => id)).not.toContain(skip);
        if (input === inputs[1]) expect(picks).toContainEqual({ id: keyword, granularity: 2, relevance: 0.9 });
      }
      expect(hashes).toEqual(Array.from({ length: 3 }, () => hashes[0]));
      expect(seen).toHaveLength(3);
      const system = seen[0]!.messages[0]!.content;
      const [rubric, stable] = system.split('\n\n');
      expect(estimateTokens(rubric!)).toBeGreaterThanOrEqual(1_100);
      expect([...stable!.matchAll(/词条 ([a-z0-9.]+)【/gu)].map((match) => match[1])).toEqual([sceneA, sceneB, skip]);
      for (const card of stable!.split(/\n(?=词条 )/u).slice(1)) {
        expect(card).toContain('摘要：');
        if (!card.includes(skip)) expect(card).toContain(longBody);
      }
      expect(stable).not.toContain(keyword);
      expect(stable).toContain('不应出现在摘要末尾的标记');
      expect(stable).not.toContain('严禁出窗');
      for (const [i, call] of seen.entries()) {
        expect(call.messages[0]).toEqual({ role: 'system', content: system });
        const tail = call.messages.at(-1)!;
        expect(tail).toMatchObject({ role: 'user' });
        expect(tail.content.endsWith('本轮玩家输入：' + inputs[i])).toBe(true);
        expect(tail.content).not.toContain('词条 ' + ferry + '【');
        expect(tail.content).not.toContain('词条 ' + pinnedLaw + '【');
        expect(tail.content).not.toContain('词条 ' + npcId + '【');
      }
      expect(seen[0]!.messages.at(-1)!.content).not.toContain('词条 ' + keyword);
      expect(seen[1]!.messages.at(-1)!.content).toContain('词条 ' + keyword);
    } finally { f.dispose(); }
  });

  it('normalizes NPC titles, punctuated titles, slugs, exact IDs and omissions without ever accepting a second actor', async () => {
    const bundle = makeBundle();
    const id = 'archetype.dongcang.fan_shuyao';
    const lin = 'npc.dongcang.lin_jichuan';
    const original = bundle.entries.find((entry) => entry.category === 'npc_core')!;
    bundle.entries.push({ ...original, id, title: '范疏瑶', keys: [{ key: '范疏瑶', kind: 'primary' },
      { key: '药茶寮范执事', kind: 'alias' }, { key: '仅作正则', kind: 'regex' }] },
    { ...original, id: lin, title: '林霁川', keys: [{ key: '林霁川', kind: 'primary' },
      { key: 'core_npc.dongcang.fan_shuyao', kind: 'alias' }] });
    const good = ['范疏瑶', '「范·疏瑶」', ' FAN_SHUYAO ', 'fan-shuyao', id.toUpperCase(), undefined, null, '', '　',
      'npc.dongcang.fan_shuyao', 'actor:' + id, 'npc_archetype.dongcang.fan_shuyao', 'dongcang.fan_shuyao',
      '范疏瑶（' + id + '）', '【本人 ' + id + '】范疏瑶', '@ 角色：范疏瑶', '药茶寮范执事'];
    const bad = ['npc.beihai.fan_shuyao', 'loc.dongcang.fan_shuyao', lin, '兰舟', 'player', '玩家', character.name, 'actor:player',
      '仅作正则', 'core_npc.dongcang.fan_shuyao', '范疏瑶（兰舟）', '【本人 ' + id + '】未知角色'];
    const cases = [...good, ...bad];
    let chosen: string | null | undefined;
    let ownCalls = 0;
    const f = fixture(bundle, async (_url, init) => {
      const body = wire(init);
      if (body.stream) return openaiText('范疏瑶望向渡口。');
      if (outputName(body) !== 'npc_intent') return standardReply(body);
      if (!body.messages[0]?.content.includes('【本人 ' + id + '】')) return modelJson({ stance: '照应', desire: '', beat: '', emotion: '', withhold: [] });
      ownCalls++;
      const data = JSON.stringify({ npcId: chosen, stance: '主动接话', desire: '斟茶', beat: '停一停', emotion: '静',
        withhold: [], activeFacet: 1, transitionTo: 2, guardrailTopic: '关于温柔', escalateFullPersona: false });
      const noisy = '<think>思考中：{"npcId":"player"}</think>\n<analysis>不是最终答案</analysis>\n好的，输出如下：\n'
        + '\x60\x60\x60json\n' + data.slice(0, -1) + ',}\n\x60\x60\x60\n补记。';
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: noisy } }] });
    });
    try {
      for (const [i, alias] of cases.entries()) {
        chosen = alias;
        const turn = await f.turn('范疏瑶，喝一杯吗？');
        await finished(f.engine, turn);
        const brief = f.brief(turn.userNodeId);
        const accepted = i < good.length;
        expect(brief.cast.find(({ npcId }) => npcId === id)?.stance === '主动接话', String(alias)).toBe(accepted);
        expect(brief.degraded.includes('npc_intent:' + id + ':error')).toBe(!accepted);
        const notes = f.engine.inspector(turn.turnId)?.uncertainties ?? [];
        expect(notes.some(({ code, refs }) => code === 'npc_intent_actor_mismatch' && refs?.includes(id)), String(alias)).toBe(!accepted);
      }
      expect(ownCalls).toBe(cases.length); // even Schema mode repairs the first complete result
    } finally { f.dispose(); }
  });

  it('repairs tool arguments and balanced arrays without changing quoted tags, brackets or escapes', async () => {
    const literal = '留着 <think>字面</think> 和 }、]、引号" 与反斜线\\';
    const array = '说明[略] <analysis>["不要读"]</analysis> 最终 ' + JSON.stringify([{ literal }]).replace('}]', ',},]') + ' end';
    expect(JSON.parse(repairJson(array))).toEqual([{ literal }]);
    const fetch = vi.fn<ModelFetch>(async (_url, init) => {
      expect(outputName(wire(init))).toBe('npc_intent');
      return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ function: { name: 'npc_intent',
        arguments: '<think>[0]</think>参数如下：' + JSON.stringify({ stance: literal, desire: '', beat: '', emotion: '', withhold: [] })
          .replace(/\}$/u, ',}') + ' 完毕' } }] } }] });
    });
    const result = await routerFor(fetch).call({ ...textCall, role: 'npc_intent', stream: false,
      output: { type: 'json', name: 'npc_intent', schema: NpcIntentWireSchema } }, { chain: [{ ...target, ...channel, model: 'gpt-4-turbo' }] });
    expect(result).toMatchObject({ structuredMode: 'tools', json: { stance: literal } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('V2-S1 · failed-turn tree and retry API', () => {
  it('survives five streamed 429s in a formal save and reuses the winning verdict, context and single user node', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(stamp));
    const narration: ReturnType<typeof wire>['messages'][] = [];
    const fronts: string[] = [];
    const f = fixture(makeBundle(), async (_url, init) => {
      const body = wire(init);
      if (body.stream) {
        narration.push(body.messages);
        return narration.length <= 5 ? sseResponse(openaiFrame('这一句还没有定稿。')
          + sseData({ error: { type: 'rate_limit_error' } })) : openaiText('渡口的灯一直亮着。');
      }
      const name = outputName(body);
      fronts.push(name!);
      if (name === 'tiandao_ruling') return modelJson(successful([{ op: 'realm.set', target: 'player', to: 'lianqi', phase: 'middle' }]));
      return standardReply(body);
    }, { saveId: diceSave(breakthrough, true) });
    try {
      const input = '准备突破炼气二层。';
      const first = await f.turn(input);
      let run = first;
      let originalVerdict;
      const retry = (id: string) => f.app.request('/api/turns/' + id + '/retry', { method: 'POST' });
      for (let n = 0; n < 5; n++) {
        await vi.advanceTimersByTimeAsync(20_000);
        await f.engine.waitForTurn(run.turnId);
        expect(f.engine.getTurn(run.turnId)).toMatchObject({ status: 'failed', outputNodeId: null, userNodeId: first.userNodeId });
        expect(f.engine.readTurnEvents(run.turnId).at(-1)).toMatchObject({ event: 'error', data: { code: 'model_retryable' } });
        expect(f.engine.getSave(f.saveId).activeHead).toBe(first.userNodeId);
        originalVerdict ??= f.engine.getVerdict(first.userNodeId);
        expect(originalVerdict).toMatchObject({ dice: null, ruling: { verdict: 'allow' } });
        expect(f.engine.getVerdict(run.userNodeId)).toEqual(originalVerdict);
        expect(f.engine.attempts(f.saveId)).toMatchObject([{ verdictId: originalVerdict!.id, outcome: 'success', cooldownUntilSeason: null }]);
        run = n % 2 === 0 ? await decoded(await retry(run.turnId), 'POST /api/turns/:id/retry') : await f.turn('  ' + input + '  ');
      }
      await vi.advanceTimersByTimeAsync(20_000);
      await finished(f.engine, run);
      expect(f.engine.getState(f.saveId).player.realmPhase).toBe('middle');
      expect(f.engine.getVerdict(run.userNodeId)).toEqual(originalVerdict);
      expect(fronts.filter((name) => name === 'tiandao_ruling')).toHaveLength(1);
      expect(fronts.filter((name) => name === 'npc_intent')).toHaveLength(1);
      expect(narration).toHaveLength(6);
      expect(narration).toEqual(Array.from({ length: 6 }, () => narration[0]));
      expect(narration[5]!.flatMap(({ role, content }) => role === 'user' ? content.split(input).slice(1) : [])).toHaveLength(1);
      expect(f.raw((db) => db.get("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'formal_no_node_delete'")))
        .toEqual({ name: 'formal_no_node_delete' });
      expect(f.raw((db) => db.all('SELECT role, count(*) AS n FROM nodes GROUP BY role ORDER BY role'))).toEqual([
        { role: 'narrator', n: 1 }, { role: 'system_note', n: 1 }, { role: 'user', n: 1 },
      ]);
      expect(f.raw((db) => db.all('SELECT user_node, verdict_id FROM turn_runs'))).toEqual(
        Array.from({ length: 6 }, () => ({ user_node: first.userNodeId, verdict_id: originalVerdict!.id })));
      await rejected(await retry(run.turnId), 409, 'CONFLICT');
      await rejected(await retry(first.turnId), 409, 'CONFLICT');
      await rejected(await retry('missing-turn'), 404, 'NOT_FOUND');
    } finally { f.dispose(); }
  });

  it('hides and rolls back a pre-verdict failure, then gives the same user node clean new front tasks on retry', async () => {
    let failFront = true;
    const f = s5({ script(call) {
      if (failFront && call.role === 'steward.scene') throw new PurityViolation('steward.scene', 'fixture', []);
      if (call.role === 'narrator') return textResult('只是添了盏热茶。');
      throw new RouterError('parse');
    } });
    try {
      const saveId = f.save(), e = f.engine, root = e.getSave(saveId).activeHead!;
      const before = e.getState(saveId);
      const attempt = await e.createTurn(saveId, { headNodeId: root, input: '我望望水面。' });
      await e.waitForTurn(attempt.turnId);
      expect(e.getTurn(attempt.turnId).status).toBe('failed');
      expect(e.getVerdict(attempt.userNodeId)).toBeUndefined();
      expect(e.getNode(attempt.userNodeId)).toMatchObject({ hidden: true, taint: 'turn_failed', parentId: root });
      expect(e.getSave(saveId).activeHead).toBe(root);
      expect(e.getState(saveId)).toEqual(before);
      failFront = false;
      const retry = e.retryTurn(attempt.turnId);
      expect(retry.userNodeId).toBe(attempt.userNodeId);
      await finished(e, retry);
      expect(e.getNode(attempt.userNodeId)).toMatchObject({ hidden: false, taint: null });
      expect(f.raw(saveId, (db) => db.get("SELECT count(*) AS n FROM agent_tasks WHERE role = 'steward.scene' AND base_head = ?", retry.userNodeId)))
        .toEqual({ n: 2 });
    } finally { f.cleanup(); }
  });

  it('attaches modified input as a sibling and conceals eight old dangling nodes on read without deleting any', async () => {
    let failing = true;
    const f = s5({ script(call) {
      if (call.role !== 'narrator') throw new RouterError('parse');
      if (failing) throw new RouterError('retryable');
      return textResult('新写的回复。');
    } });
    try {
      const id = f.save(), e = f.engine, root = e.getSave(id).activeHead!;
      const old = await e.createTurn(id, { headNodeId: root, input: '不再用的旧稿。' });
      await e.waitForTurn(old.turnId);
      expect(e.getVerdict(old.userNodeId)).toBeDefined();
      failing = false;
      const replacement = await e.createTurn(id, { headNodeId: old.userNodeId, input: '改一条新稿。' });
      const answer = await finished(e, replacement);
      expect(e.getNode(old.userNodeId)).toMatchObject({ parentId: root, hidden: true });
      expect(e.getNode(replacement.userNodeId).parentId).toBe(root);

      const legacy = '旧版本堆积的输入';
      const ghosts = Array.from({ length: 8 }, (_, i) => 'legacy-user-' + i);
      const goodUser = 'legacy-answered', goodNarrator = 'legacy-narrator';
      f.raw(id, (db) => {
        const insert = (node: string, parent: string, role: string, content: string) => db.run(
          'INSERT INTO nodes(id,parent_id,role,season_index,content_raw,content_canon,created_at) VALUES (?,?,?,0,?,?,?)',
          node, parent, role, content, content, stamp);
        let parent = answer;
        for (const ghost of ghosts) { insert(ghost, parent, 'user', legacy); parent = ghost; }
        insert(goodUser, parent, 'user', '这条有回复的历史输入。');
        insert(goodNarrator, goodUser, 'narrator', '这里有一条有效回复。');
        const path = promptPath(readTreePath(db, goodNarrator));
        expect(path.filter(({ id }) => ghosts.includes(id))).toEqual(ghosts.map((identifier) => expect.objectContaining({
          id: identifier, role: 'system_note', contentCanon: '',
        })));
        expect(path.find(({ id }) => id === goodUser)).toMatchObject({ role: 'user', contentCanon: '这条有回复的历史输入。' });
        expect(promptPath(readTreePath(db, ghosts.at(-1)!), ghosts.at(-1)).at(-1)).toMatchObject({ role: 'user', contentCanon: legacy });
      });
      e.switchBranch(id, goodNarrator);
      await finished(e, await e.createTurn(id, { headNodeId: goodNarrator, input: '当前正文只出现一次。' }));
      const sent = f.sent.filter(({ role }) => role === 'narrator').at(-1)!.messages.map(({ text }) => text).join('\n');
      expect(sent).not.toContain(legacy);
      expect(sent).toContain('这条有回复的历史输入。');
      expect(sent.split('当前正文只出现一次。')).toHaveLength(2);
      expect(f.raw(id, (db) => db.get('SELECT count(*) AS n FROM nodes WHERE content_canon = ?', legacy))).toEqual({ n: 8 });
    } finally { f.cleanup(); }
  });
});

it('round trips optional governor settings through the public API without returning credentials', async () => {
  const f = fixture(makeBundle(), async () => { throw new Error('Settings must not call a model'); });
  try {
    const limits = { maxConcurrent: 20, minConcurrent: 2, initialConcurrent: 5, rpmLimit: 120, minDispatchGapMs: 0 };
    const route = '/api/settings/channels';
    expect(await decoded(await f.app.request(route, json('PUT', [{ ...channel, ...limits, apiKey: 'offline-only' }])),
      'PUT /api/settings/channels')).toEqual([{ ...channel, ...limits }]);
    expect(await decoded(await f.app.request(route), 'GET /api/settings/channels')).toEqual([{ ...channel, ...limits }]);
    await rejected(await f.app.request(route, json('PUT', [{ ...channel, rpmLimit: 0 }])), 400, 'INVALID_REQUEST');
  } finally { f.dispose(); }
});
