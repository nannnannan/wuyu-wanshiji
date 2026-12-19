import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { ContextConfigSchema, NarratorBriefSchema, RecallSchema, roleWindowSettings } from '../packages/shared/src/index.ts';
import type { AgentRole, NarratorBrief, SeedBundleInput } from '../packages/shared/src/index.ts';
import { assembleFrontLayout, frontScenePrefix } from '../apps/server/src/context/layout/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { createEngine } from '../apps/server/src/engine/index.ts';
import type { Extractor } from '../apps/server/src/engine/index.ts';
import { planFrontLanes } from '../apps/server/src/engine/pipeline/front.ts';
import { createLeakGuard } from '../apps/server/src/engine/pipeline/leak-guard.ts';
import { assertPurity } from '../apps/server/src/engine/pipeline/purity.ts';
import type { ScopedWindow, WindowRef } from '../apps/server/src/engine/pipeline/purity.ts';
import { writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import type { Db } from '../apps/server/src/infra/db/index.ts';
import { CapsStore, createCassetteFetch, ModelRouter, requestHash, RouterError } from '../apps/server/src/infra/router/index.ts';
import type { FinalResult, ModelCall, RouteOptions, RouterErrorKind } from '../apps/server/src/infra/router/index.ts';
import { defaultCleaner, makeReq, makeSnap, openFixture, rumor } from './context-fixture.ts';
import { makeBundle, npcId, privateText, stamp, tempDirectory } from './helpers.ts';
import { ferry, finished, manualClock, say, settle, successful, target, textResult, usage } from './s5-fixture.ts';

const hiddenId = 'front.secret.mirror';
const hiddenTitle = '石镜卷';
const term = '石镜归主密诰';
const shadow = '未解锁的原始里层正文·石镜归主密诰。';
const otherId = 'front.secret.unrelated';
const otherTerm = '南峰绝不在场密辛';
const proverb = '千篙渡水，一盏照归人。';
const poem = '风吹竹叶，月照石阶。';
const otherLocation = 'loc.testing.other';
const otherLocationBody = '他地点完整卡，墙面涂的是紫砂。';
const fixedReply = '归舟收了伞，渡工把茶送来。';
const npcs = Array.from({ length: 9 }, (_, i) => i === 0 ? npcId : 'npc.testing.companion' + i);
const ownSecret = (id: string) => id === npcId ? privateText : '自身里层只给「' + id + '」。';
const ownEpisode = (id: string) => '个人情节记忆只给「' + id + '」。';
const high = Array.from({ length: 40 }, (_, i) => 'front.relevant.' + String(i).padStart(2, '0'));
const low = Array.from({ length: 4 }, (_, i) => 'front.irrelevant.' + i);
const seasonal = 'front.irrelevant.season';
const fullExcerpt = (id: string) => '完整正文开始·' + id + '。' + '旧渡船边一丛芦花。'.repeat(201) + '完整正文结尾·' + id + '。';
const ambiance = { sensory: '几缕新风进了茶棚。', crowd: '船夫收篙。', weather: '阴', rumors: [], offstage: [] };
const under = (hint: string | null = null) => ({ hint, sourceIds: [hiddenId], unlockSuggest: [], arcClues: [] });
const prompt = (call: ModelCall) => call.messages.map(({ text }) => text).join('\n');
const actorId = (call: ModelCall) => call.scope?.replace(/^actor:/u, '') ?? npcId;
const frontRoles = new Set<AgentRole>(['probe.lore', 'probe.undercurrent', 'probe.memory', 'steward.scene', 'npc_intent', 'tiandao_judge']);
type Tape = { after?: number; json?: unknown; error?: RouterErrorKind; text?: string; chunks?: readonly { at: number; text: string }[] };
type Seen = { call: ModelCall; at: number };

function coverageBundle(cast: number, wide: boolean): SeedBundleInput {
  const bundle = makeBundle();
  const original = bundle.entries.find((row) => row.category === 'npc_core')!;
  const location = bundle.entries.find((row) => row.category === 'location_city')!;
  bundle.entries.push(...npcs.slice(1, cast).map((id, i) => ({ ...original, id, title: '同席' + (i + 1),
    content_core: '同席人完整表层：' + id + '。', summary_compact: '只写在廊下候舟的名片。',
    content_secret: ownSecret(id), keys: [{ key: '同席' + (i + 1), kind: 'primary' as const }] })));
  bundle.entries.push({ ...location, id: otherLocation, title: '西山院', region: 'xihuang',
    content_core: otherLocationBody, keys: [{ key: '西山院', kind: 'primary' }] });
  bundle.entries.push(rumor(hiddenId, hiddenTitle, { content_secret: shadow, secret_gate: { flags: ['secret.' + hiddenId] } }));
  bundle.entries.push(rumor(otherId, '离场卷', { content_secret: '他地点专属正文' + otherTerm, secret_gate: { flags: ['secret.' + otherId] } }));
  bundle.entries.push({ id: 'front.canon.proverb', title: '渡口古谚', category: 'canon_prv', region: 'dongcang',
    activation: 'bound', bind_json: { locations: [ferry] }, summary_compact: proverb, content_core: proverb,
    keys: [{ key: '渡口古谚', kind: 'primary' }],
    body_json: { volume: 11, belonging: '旧渡', categoryLabel: '古谚', layerMode: 'public' } });
  if (wide) bundle.entries.push(...[...high, ...low].map((id, index) => rumor(id, '查阅线索' + index, {
    activation: 'bound', bind_json: { locations: [ferry] }, content_core: fullExcerpt(id),
  })), rumor(seasonal, '新岁巡河录', { activation: 'bound', bind_json: { seasons: [0] }, content_core: fullExcerpt(seasonal) }));
  return bundle;
}

function defaultTape(call: ModelCall): Tape {
  switch (call.role) {
    case 'probe.lore': return { json: { picks: [...prompt(call).matchAll(/词条 ([a-z0-9_.-]+)【/gu)].map(([, id]) => ({
      id, granularity: 3, relevance: id!.startsWith('front.irrelevant.') ? 0.34 : 0.9, why: '录制夹具相关度',
    })) } };
    case 'probe.undercurrent': return { json: under() };
    case 'probe.memory': return { json: { callbacks: [], continuity: [] } };
    case 'steward.scene': return { json: ambiance };
    case 'npc_intent': return { json: { npcId: actorId(call), stance: '在廊下接话', desire: '递一盏茶', beat: '等对方说完', emotion: '静', withhold: [] } };
    case 'tiandao_judge': return { json: successful() };
    case 'intent_gate': return { json: { intent: 'daily', confidence: 0.9, spans: [] } };
    case 'narrator': return { text: fixedReply };
    default: throw new Error('C4 fixture received an out-of-scope role: ' + call.role);
  }
}

function fixture(options: {
  cast?: number; wide?: boolean; extractor?: Extractor; budgetChars?: number;
  frontPipeline?: { mode?: 'wait_all' | 'soft_deadline'; safetyTimeoutMs?: number; softDeadlineMs?: number; disableTimeout?: boolean };
  tape?: (call: ModelCall, base: Tape) => Tape;
} = {}) {
  const tmp = tempDirectory();
  const worldFile = join(tmp.path, 'master.db');
  seedWorldMaster(worldFile, coverageBundle(options.cast ?? 1, options.wide ?? false));
  const world = openWritableDb(worldFile);
  try {
    world.run('UPDATE lore_secrets SET leak_terms = ? WHERE entry_id = ?', JSON.stringify([term]), hiddenId);
    world.run('UPDATE lore_secrets SET leak_terms = ? WHERE entry_id = ?', JSON.stringify([otherTerm]), otherId);
    world.run("INSERT INTO canon_refs (src, dst, section, occurrences) VALUES (?, ?, 'secret', 1)", hiddenId, ferry);
  } finally { world.close(); }
  writeLocalConfig({ configVersion: 2, ...(options.frontPipeline ? { frontPipeline: options.frontPipeline } : {}) }, tmp.path);
  const clock = manualClock();
  const origin = clock.now();
  const calls: Seen[] = [];
  const network = vi.fn(() => { throw new Error('No live model allowed'); });
  const dir = join(tmp.path, 'c4-cassette');
  mkdirSync(dir);
  const replay = createCassetteFetch({ dir, mode: 'replay', fetch: network });
  const delay = (ms: number) => ms ? new Promise<void>((resolve) => clock.schedule(resolve, ms)) : Promise.resolve();
  const router = { ...(options.wide ? { budgetFor: (role: AgentRole) => ({ settings: roleWindowSettings(undefined, role),
    ...(role === 'narrator' ? { narratorExcerptTokens: 200_000 } : {}) }) } : {}),
    async call<T>(call: ModelCall<T>, opts?: RouteOptions): Promise<FinalResult<T>> {
    calls.push({ call, at: clock.now() - origin });
    const base = defaultTape(call);
    const item = options.tape?.(call, base) ?? base;
    const url = 'https://c4.cassette.invalid/' + call.role + '/' + calls.length;
    const req = { method: 'POST', body: JSON.stringify({ role: call.role, scope: call.scope }) };
    // The transport can still land a completion after cancellation. It replays a synthetic body, never makes a connection.
    const encoded = Buffer.from(JSON.stringify(item)).toString('base64');
    writeFileSync(join(dir, requestHash(url, req) + '.json'), JSON.stringify({ version: 1, status: 200, headers: {}, chunks: [encoded] }));
    const arrived = delay(item.after ?? 0);
    const recorded = await (await replay(url, req)).json() as Tape;
    await arrived;
    if (recorded.error) throw new RouterError(recorded.error);
    if (!call.stream) return { ...textResult(JSON.stringify(recorded.json)), json: recorded.json as T };
    let sentAt = 0;
    const chunks = recorded.chunks ?? [{ at: 0, text: recorded.text ?? '' }];
    for (const chunk of chunks) {
      if (chunk.at > sentAt) await delay(chunk.at - sentAt);
      sentAt = chunk.at;
      opts?.onEvent?.({ type: 'text', delta: chunk.text });
    }
    return { text: chunks.map(({ text }) => text).join(''), stopReason: 'end', target, usage };
  } };
  const engine = createEngine({ worldFile, dataDirectory: tmp.path, router, clock, measure: clock.now,
    timeZone: 'Asia/Shanghai', ...(options.extractor ? { extractor: options.extractor } : {}),
    ...(options.budgetChars ? { budgetChars: options.budgetChars } : {}) });
  const { saveId } = engine.createSave({ name: 'C4 离线回放档', mode: 'sandbox',
    character: { name: '归舟', originRegion: 'dongcang', obsession: '替旧渡留灯', pastLifeRefs: [], talents: [] } });
  const root = engine.getSave(saveId).activeHead!;
  const raw = <T>(fn: (db: Db) => T): T => {
    const db = openWritableDb(join(tmp.path, 'saves', 'save_' + saveId + '.db'));
    try { return fn(db); } finally { db.close(); }
  };
  const brief = (user: string) => raw((db) => {
    const bytes = db.get('SELECT brief_gz FROM turn_briefs WHERE user_node = ?', user)?.brief_gz;
    expect(bytes).toBeInstanceOf(Uint8Array);
    return NarratorBriefSchema.parse(JSON.parse(gunzipSync(bytes as Uint8Array).toString('utf8')));
  });
  return { raw, brief, engine, saveId, root, clock, origin, calls, network,
    start: (input = '我在旧渡看看茶棚。') => engine.createTurn(saveId, { headNodeId: engine.getSave(saveId).activeHead!, input }),
    say: (input?: string) => say(engine, saveId, input),
    dispose() { engine.close(); tmp.cleanup(); expect(network).not.toHaveBeenCalled(); },
  };
}

const narratorCalls = (f: ReturnType<typeof fixture>) => f.calls.filter(({ call }) => call.role === 'narrator');
const laneCalls = (f: ReturnType<typeof fixture>) => f.calls.filter(({ call }) => frontRoles.has(call.role));
const narratesAt = (f: ReturnType<typeof fixture>) => narratorCalls(f).map(({ at }) => at);
const flush = async () => { await settle(); await settle(); };

describe('C4 · fake clock + offline cassette foreground', () => {
  it('opens nine separate NPC windows and each lore shard on the same tick without merging or capping actors', async () => {
    const f = fixture({ cast: 9 });
    try {
      const first = await f.say('我望望旧渡，听渡口古谚。');
      const cast = f.calls.filter(({ call }) => call.role === 'npc_intent');
      expect(cast.map(({ call }) => actorId(call)).sort()).toEqual([...npcs].sort());
      expect(new Set(cast.map(({ call }) => call.taskId)).size).toBe(9);
      expect(new Set(laneCalls(f).map(({ at }) => at))).toEqual(new Set([0]));
      expect(laneCalls(f).every(({ call }) => call.deadlineOwner === 'front')).toBe(true);
      expect(f.calls.filter(({ call }) => call.role === 'probe.lore').map(({ call }) => call.scope)).toEqual(
        ['lore_shard:unified']);
      expect(f.brief(first.userNodeId).cast).toHaveLength(9);
      const text = prompt(narratorCalls(f)[0]!.call);
      for (const id of npcs) expect(text).toContain('"npcId":"' + id + '"');
      expect(planFrontLanes([], [...npcs, ...Array.from({ length: 64 }, (_, i) => 'actor.' + i)], ferry, 'u', 'daily')
        .filter(({ role }) => role === 'npc_intent')).toHaveLength(73);
      expect(planFrontLanes([], [], ferry, 'u', 'ooc').some(({ role }) => role === 'tiandao_judge')).toBe(false);
    } finally { f.dispose(); }
  });

  it('waits for 300/900/2400 ms in parallel and skips the judge on a daily turn', async () => {
    const f = fixture({ frontPipeline: { mode: 'wait_all' }, tape: (call, base) => ({ ...base, after: call.role === 'probe.memory' ? 300 : call.role === 'probe.lore' ? 900
      : call.role === 'steward.scene' ? 2_400 : 0 }) });
    try {
      const start = await f.start(); await flush();
      expect(new Set(laneCalls(f).map(({ at }) => at))).toEqual(new Set([0]));
      expect(f.calls.some(({ call }) => call.role === 'tiandao_judge')).toBe(false);
      await f.clock.elapse(300); expect(narratesAt(f)).toEqual([]);
      await f.clock.elapse(600); expect(narratesAt(f)).toEqual([]);
      await f.clock.elapse(1_499); expect(narratesAt(f)).toEqual([]);
      await f.clock.elapse(1);
      await finished(f.engine, start);
      expect(narratesAt(f)).toEqual([2_400]);
      expect(f.engine.inspector(start.turnId)?.front?.lanes.map(({ settledMs }) => settledMs)).toEqual(expect.arrayContaining([300, 900, 2_400]));
    } finally { f.dispose(); }
  });

  it('settles a lane failure at 200 ms and keeps every successful sibling', async () => {
    const f = fixture({ tape: (call, base) => call.role === 'steward.scene' ? { after: 200, error: 'auth' } :
      call.role === 'probe.memory' ? { ...base, after: 900 } : base });
    try {
      const start = await f.start(); await flush(); await f.clock.elapse(200);
      expect(f.raw((db) => db.get("SELECT status, error, finished_at_ms FROM agent_tasks WHERE role = 'steward.scene'")))
        .toEqual({ status: 'failed', error: 'error', finished_at_ms: f.origin + 200 });
      expect(narratesAt(f)).toEqual([]);
      await f.clock.elapse(700); await finished(f.engine, start);
      expect(narratesAt(f)).toEqual([900]);
      const brief = f.brief(start.userNodeId);
      expect(brief.degraded).toEqual(['steward.scene:error']);
      expect(brief.ambience?.sensory).toContain('浅水处有停车的石桥');
      expect(brief.cast[0]?.stance).toBe('在廊下接话');
    } finally { f.dispose(); }
  });

  it.each([30_000, 5_000])('cuts a 35-second lane at the configured %i ms safety deadline without stopping the narrator', async (ms) => {
    const f = fixture({ frontPipeline: { safetyTimeoutMs: ms },
      tape: (call, base) => call.role === 'steward.scene' ? { ...base, after: 35_000 } : base });
    try {
      const start = await f.start(); await flush(); await f.clock.elapse(ms - 1);
      expect(narratesAt(f)).toEqual([]);
      await f.clock.elapse(1); await finished(f.engine, start);
      expect(narratesAt(f)).toEqual([ms]);
      expect(f.calls.find(({ call }) => call.role === 'steward.scene')?.call.signal?.aborted).toBe(true);
      expect(f.brief(start.userNodeId).degraded).toEqual(['steward.scene:timeout']);
    } finally { f.dispose(); }
  });

  it('registers no hard timer on explicit opt-out and waits for a slow lane to finish on its own', async () => {
    const f = fixture({ frontPipeline: { disableTimeout: true },
      tape: (call, base) => call.role === 'steward.scene' ? { ...base, after: 35_000 } : base });
    const schedule = vi.spyOn(f.clock, 'schedule');
    try {
      const start = await f.start(); await flush();
      expect(schedule).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 35_000);
      await f.clock.elapse(34_999); expect(narratesAt(f)).toEqual([]);
      await f.clock.elapse(1); await finished(f.engine, start);
      expect(narratesAt(f)).toEqual([35_000]);
      expect(f.calls.find(({ call }) => call.role === 'steward.scene')?.call.signal?.aborted).toBe(false);
      expect(f.brief(start.userNodeId)).toMatchObject({ degraded: [], ambience: { sensory: ambiance.sensory } });
    } finally { f.dispose(); }
  });

  it.each([[300, 900], [2_400, 2_400]])('soft deadline never skips judge (%i ms), starts narrator at %i ms', async (judgeDelay, startAt) => {
    const f = fixture({ frontPipeline: { mode: 'soft_deadline', softDeadlineMs: 900 }, tape: (call, base) => ({ ...base,
      after: call.role === 'tiandao_judge' ? judgeDelay : call.role === 'steward.scene' ? 4_000 : call.role === 'probe.memory' ? 1_500 : 0 }) });
    try {
      const start = await f.start('三年以后，我再回来。'); await flush();
      expect(new Set(laneCalls(f).map(({ at }) => at))).toEqual(new Set([0]));
      await f.clock.elapse(startAt - 1); expect(narratesAt(f)).toEqual([]);
      await f.clock.elapse(1); await finished(f.engine, start);
      expect(narratesAt(f)).toEqual([startAt]);
      expect(f.brief(start.userNodeId).degraded).toEqual(judgeDelay < 900
        ? ['probe.memory:soft_deadline', 'steward.scene:soft_deadline'] : ['steward.scene:soft_deadline']);
      expect(f.engine.getVerdict(start.userNodeId)?.ruling.verdict).toBe('allow');
    } finally { f.dispose(); }
  });

  it('takes the conservative ruling when the judge hits the hard deadline and never applies a later unlock', async () => {
    const f = fixture({ frontPipeline: { mode: 'soft_deadline', softDeadlineMs: 400, safetyTimeoutMs: 5_000 }, tape: (call, base) =>
      call.role === 'tiandao_judge' ? { after: 7_000, json: { ...successful(), unlock: [{ loreId: hiddenId, depth: 'full' }] } } : base });
    try {
      const start = await f.start('我立下誓约，请看石镜卷。'); await flush();
      await f.clock.elapse(4_999); expect(narratesAt(f)).toEqual([]);
      await f.clock.elapse(1); await finished(f.engine, start);
      expect(narratesAt(f)).toEqual([5_000]);
      expect(f.brief(start.userNodeId)).toMatchObject({ degraded: ['tiandao_judge:timeout'], verdict: { verdict: 'not_needed' } });
      await f.clock.elapse(2_000); await flush();
      expect(f.raw((db) => db.get("SELECT output_json FROM agent_tasks WHERE role = 'tiandao_judge'"))?.output_json).toContain('"unlock"');
      expect(f.raw((db) => db.get('SELECT key FROM state_flags WHERE key = ?', 'secret.' + hiddenId))).toBeUndefined();
      expect(f.engine.getVerdict(start.userNodeId)?.ruling.unlock).toBeUndefined();
    } finally { f.dispose(); }
  });

  it('writes late results to agent_tasks without mutating the gzip brief or rerunning any lane on swipe/continue', async () => {
    const late = '迟来的风声，不能改稿。';
    const f = fixture({ frontPipeline: { safetyTimeoutMs: 30_000 },
      tape: (call, base) => call.role === 'steward.scene' ? { after: 35_000, json: { ...ambiance, sensory: late } } :
        call.role === 'probe.undercurrent' ? { json: under(poem) } : base });
    try {
      const start = await f.start(); await flush(); await f.clock.elapse(30_000);
      const node = await finished(f.engine, start);
      const before = f.brief(start.userNodeId);
      const count = laneCalls(f).length;
      const bytes = () => f.raw((db) => Buffer.from(db.get('SELECT brief_gz FROM turn_briefs WHERE user_node = ?', start.userNodeId)?.brief_gz as Uint8Array));
      const frozen = bytes();
      await f.clock.elapse(5_000); await flush();
      const receipt = f.raw((db) => db.get("SELECT status, output_json, finished_at_ms FROM agent_tasks WHERE role = 'steward.scene'"));
      expect(receipt).toMatchObject({ status: 'done', finished_at_ms: f.origin + 35_000 });
      expect(JSON.parse(String(receipt?.output_json)).sensory).toBe(late);
      expect(bytes()).toEqual(frozen);
      expect(f.brief(start.userNodeId)).toEqual(before);
      const swipe = f.engine.swipe(node); await finished(f.engine, swipe);
      expect(narratorCalls(f)[1]!.call.messages).toEqual(narratorCalls(f)[0]!.call.messages);
      expect(f.engine.inspector(swipe.turnId)?.contextHash).toBe(f.engine.inspector(start.turnId)?.contextHash);
      await finished(f.engine, f.engine.continueTurn(node));
      expect(prompt(narratorCalls(f)[2]!.call)).toContain(poem);
      expect(prompt(narratorCalls(f)[2]!.call)).not.toContain(late);
      expect(laneCalls(f)).toHaveLength(count);
    } finally { f.dispose(); }
  });

  it('sends all 40 relevant picks, all requested full entries intact, and no item below 0.35 even with room', async () => {
    const f = fixture({ wide: true });
    try {
      const start = await f.say();
      const text = prompt(narratorCalls(f)[0]!.call);
      const placed = f.engine.inspector(start.turnId)?.candidates ?? [];
      const fullIds = f.brief(start.userNodeId).lore.filter(({ granularity }) => granularity === 3).map(({ id }) => id);
      expect(placed.filter(({ placed }) => placed?.slot === 'C' && placed.granularity === 3).map(({ id }) => id).sort()).toEqual(fullIds.sort());
      for (const id of high) {
        if (fullIds.includes(id)) expect(text).toContain(fullExcerpt(id));
        else {
          expect(text).toContain('完整正文开始·' + id + '。');
          expect(text).toContain('完整正文结尾·' + id + '。');
        }
        expect(placed.find((item) => item.id === id)?.placed).toMatchObject({ granularity: fullIds.includes(id) ? 3 : 2, slot: 'C' });
      }
      for (const id of low) {
        expect(text).not.toContain(fullExcerpt(id));
        expect(placed.find((item) => item.id === id)?.placed).toBeUndefined();
      }
      expect(f.brief(start.userNodeId).lore.filter(({ id }) => high.includes(id))).toHaveLength(40);
    } finally { f.dispose(); }
  });

  it('falls back to evidence-scored lore instead of padding the budget with a season-only match', async () => {
    const f = fixture({ wide: true, tape: (call, base) => call.scope === 'lore_shard:unified' ? { error: 'parse' } : base });
    try {
      const start = await f.say();
      expect(f.brief(start.userNodeId).degraded).toEqual(['probe.lore#unified:error']);
      const picks = f.brief(start.userNodeId).lore.filter(({ id }) => high.includes(id));
      expect(picks.map(({ id }) => id)).toEqual(high);
      expect(picks.every(({ relevance, granularity }) => relevance >= 0.35 && granularity === 3)).toBe(true);
      expect(prompt(narratorCalls(f)[0]!.call)).not.toContain(fullExcerpt(seasonal));
    } finally { f.dispose(); }
  });

  it('replays a pre-C4 frozen context that has no turn_briefs row without calling any new lane', async () => {
    const f = fixture();
    try {
      const first = await f.say();
      f.raw((db) => { db.run('DELETE FROM turn_briefs WHERE user_node = ?', first.userNodeId); db.run('DELETE FROM agent_tasks'); });
      const before = f.calls.length;
      const alternate = f.engine.swipe(first.nodeId);
      await finished(f.engine, alternate);
      expect(f.calls.slice(before).map(({ call }) => call.role)).toEqual(['narrator']);
      expect(narratorCalls(f)[1]!.call.messages).toEqual(narratorCalls(f)[0]!.call.messages);
      expect(f.engine.getVerdict(first.userNodeId)?.ruling).not.toHaveProperty('unlock');
    } finally { f.dispose(); }
  });

  it('continues from the frozen brief within a full input window without clipping the hint or rerunning a lane', async () => {
    const budgetChars = 8_000;
    const f = fixture({ budgetChars, tape: (call, base) => call.role === 'probe.undercurrent' ? { json: under(poem) }
      : call.role === 'narrator' ? { text: '天光渐移，'.repeat(128) + '落在窗纸上。' } : base });
    try {
      const first = await f.say('竹'.repeat(8_300));
      const before = laneCalls(f).length;
      const continuation = f.engine.continueTurn(first.nodeId);
      await finished(f.engine, continuation);
      const { call } = narratorCalls(f)[1]!;
      expect(call.messages.reduce((sum, item) => sum + [...item.text].length, 0)).toBeLessThanOrEqual(budgetChars);
      expect(prompt(call)).toContain(poem);
      expect(prompt(call)).toContain('落在窗纸上。');
      expect(laneCalls(f)).toHaveLength(before);
    } finally { f.dispose(); }
  });

  it('keeps a 3000-character hint verbatim for one frozen brief and never writes it into history, nodes, memory, or task receipts', async () => {
    const hint = '松'.repeat(2_999) + '。';
    let turn = 0;
    const f = fixture({ tape: (call, base) => call.role === 'probe.undercurrent' ? { json: under(turn++ === 0 ? hint : null) } : base,
      extractor: ({ answer }) => ({ memory: { summaries: [{ level: 1, text: answer }] } }) });
    try {
      const first = await f.say();
      expect(f.brief(first.userNodeId).hint).toBe(hint);
      const message = narratorCalls(f)[0]!.call.messages.find((m) => m.kind === 'injection' && m.label === 'hint');
      expect(message?.text.split('\n')[1]).toBe(hint);
      await f.say('我向船夫道谢。');
      expect(prompt(narratorCalls(f)[1]!.call)).not.toContain(hint);
      f.raw((db) => {
        for (const table of ['nodes', 'memory_episodes', 'memory_facts', 'memory_summaries', 'response_effects', 'agent_tasks']) {
          expect(JSON.stringify(db.all('SELECT * FROM ' + table))).not.toContain(hint);
        }
        const frozen = db.all('SELECT assembled_gz FROM turn_contexts');
        expect(frozen).toHaveLength(2);
        for (const { assembled_gz } of frozen) expect(gunzipSync(assembled_gz as Uint8Array).toString('utf8')).not.toContain(hint);
      });
    } finally { f.dispose(); }
  });

  it('isolates self secrets, individual episodes, knowledge shards, and location cards', async () => {
    const f = fixture({ cast: 3 });
    try {
      f.raw((db) => {
        for (const id of npcs.slice(0, 3)) db.run('INSERT INTO memory_episodes(owner,node_id,season_index,text,importance,created_at) VALUES (?,?,0,?,6,?)',
          id, f.root, ownEpisode(id), stamp);
        db.run('INSERT INTO memory_summaries(level,owner,season_index,text,created_at) VALUES (1,\'world\',0,\'旧约已约在河边\',?)', stamp);
        db.run("INSERT INTO jade_messages(id,sender,thread_id,season_index,kind,content,status,created_at) VALUES ('jade-c4',?,'t1',0,'scheduled','在茶棚留了回信','read',?)", npcId, stamp);
        for (const [id, observer, text] of [['loc-news', 'location:' + ferry, '本地点已收到船期。'],
          ['player-news', 'player', '只有玩家收到的公文。'], ['remote-news', 'location:' + otherLocation, '没有抵达的异地消息。']]) {
          db.run("INSERT INTO news_ledger(id,season_index,origin_scope,origin_region,scope,importance,public_text,created_at) VALUES (?,0,?,'dongcang','local','B',?,?)",
            id!, 'location:' + ferry, text!, stamp);
          db.run("INSERT INTO news_receipts(news_id,observer,via,season_index) VALUES (?,?,'presence',0)", id!, observer!);
        }
        const scope = 'location:' + ferry;
        db.run("INSERT INTO scope_reports(scope,season_index,source,report_json,created_at) VALUES (?,0,'season',?,?)", scope,
          JSON.stringify({ scope, digest: '旧渡近日收网早。', offstage: ['船匠已经返家。'] }), stamp);
      });
      const turn = await f.say('我望向西山院的渡口古谚。');
      const frames = Object.fromEntries(f.calls.filter(({ call }) => call.role !== 'npc_intent').map(({ call }) => [call.role, prompt(call)]));
      for (const { call } of f.calls.filter(({ call }) => call.role === 'npc_intent')) {
        const id = actorId(call), text = prompt(call);
        expect(text).toContain(ownSecret(id));
        expect(text).toContain(ownEpisode(id));
        for (const other of npcs.slice(0, 3).filter((item) => item !== id)) {
          expect(text).not.toContain(ownSecret(other));
          expect(text).not.toContain(ownEpisode(other));
          expect(text).not.toContain('同席人完整表层：' + other);
        }
      }
      const lore = f.calls.filter(({ call }) => call.role === 'probe.lore');
      expect(lore.map(({ call }) => call.scope)).toEqual(['lore_shard:unified']);
      expect(prompt(lore[0]!.call)).toContain(proverb);
      expect(prompt(lore[0]!.call)).toContain('仅名片可见');
      expect(prompt(lore[0]!.call)).not.toContain(otherLocationBody);
      expect(f.brief(turn.userNodeId).lore.find(({ id }) => id === otherLocation)?.granularity).toBe(1);
      expect(frames.narrator).toContain('【西山院】');
      expect(frames.narrator).not.toContain(otherLocationBody);
      expect(frames['steward.scene']).not.toContain(otherLocationBody);
      expect(frames['steward.scene']).toContain('本地点已收到船期。');
      expect(frames['steward.scene']).toContain('旧渡近日收网早。');
      expect(frames['steward.scene']).toContain('船匠已经返家。');
      expect(frames['steward.scene']).not.toContain('只有玩家收到的公文。');
      expect(frames.narrator).toContain('只有玩家收到的公文。');
      expect(frames.narrator).not.toContain('没有抵达的异地消息。');
      expect(frames['probe.undercurrent']).toContain(shadow); // inbound secret ref, no keyword hit needed
      expect(frames['probe.undercurrent']).not.toContain(otherTerm);
      expect(frames['probe.memory']).toContain(ownEpisode(npcId));
      expect(frames['probe.memory']).toContain('旧约已约在河边');
      expect(frames['probe.memory']).toContain('在茶棚留了回信');
      for (const role of ['probe.memory', 'narrator', 'steward.scene'] as const) {
        expect(frames[role]).not.toContain(shadow);
        expect(frames[role]).not.toContain(privateText);
      }
    } finally { f.dispose(); }
  });

  it('throws on other actors’ secret cards and episodes in development and removes just those pieces in production', () => {
    const bad: ScopedWindow<{ projection: string; text: string; refs: WindowRef[] }> = {
      role: 'npc_intent', scope: { kind: 'actor', id: 'a' }, grants: {
        lore: new Set(['a', 'b']), secret: new Set(['a', 'b']), episodeOwners: new Set(['a', 'b']),
      }, parts: [
        { projection: 'actor_full_card', text: 'a private', refs: [{ kind: 'lore', id: 'a', access: 'secret', owner: 'a' }] },
        { projection: 'related_public_namecards_and_stages', text: 'b card', refs: [{ kind: 'lore', id: 'b', access: 'public' }] },
        { projection: 'actor_full_card', text: 'b private', refs: [{ kind: 'lore', id: 'b', access: 'secret', owner: 'b' }] },
        { projection: 'actor_episodes', text: 'b episode', refs: [{ kind: 'episode', id: 'b-episode', owner: 'b' }] },
      ],
    };
    expect(() => assertPurity(bad)).toThrow(/purity_violation.*lore:b.*episode:b-episode/u);
    const report = vi.fn();
    expect(assertPurity(bad, { production: true, onViolation: report }).map(({ text }) => text)).toEqual(['a private', 'b card']);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ code: 'purity_violation', refs: ['lore:b', 'episode:b-episode'] }));
  });

  it('removes just the locked sentence from hints and marks split stream hits without blocking or extracting that sentence', async () => {
    const firstSentence = '山灯未灭。';
    const bad = '脱口说出' + term + '。';
    const lastSentence = '仍然能听见橹声。';
    const answer = firstSentence + bad + lastSentence;
    const extract = vi.fn<Extractor>(() => ({}));
    let narrated = 0;
    const f = fixture({ extractor: extract, tape: (call, base) => call.role === 'probe.undercurrent'
      ? { json: under(poem + bad + proverb + otherTerm + '。') }
      : call.role === 'narrator' && narrated++ === 0 ? { chunks: [
        { at: 0, text: firstSentence + '脱口说出' + term.slice(0, 3) }, { at: 100, text: term.slice(3) + '。' }, { at: 200, text: lastSentence },
      ] } : base });
    try {
      const start = await f.start(); await flush();
      const hint = f.brief(start.userNodeId).hint;
      expect(hint).toBe(poem + proverb + otherTerm + '。'); // Unrelated entries are not global blocklists.
      await f.clock.elapse(100);
      expect(f.engine.inspector(start.turnId)?.uncertainties).toContainEqual(expect.objectContaining({ code: 'spoiler_term_hit', refs: [hiddenId] }));
      expect(f.engine.getTurn(start.turnId).status).toBe('streaming');
      await f.clock.elapse(100); const node = await finished(f.engine, start);
      expect(f.engine.getNode(node)).toMatchObject({ taint: 'spoiler_risk', content: answer });
      expect(f.engine.readTurnEvents(start.turnId).flatMap((item) => item.event === 'token' ? [item.data.delta] : []).join('')).toBe(answer);
      await f.say('我拾起竹枝。');
      expect(extract.mock.calls[0]?.[0].answer).toBe(firstSentence + lastSentence);
      expect(prompt(narratorCalls(f)[1]!.call)).not.toContain(term);
      expect(createLeakGuard([{ loreId: hiddenId, term }]).strip(poem + proverb)).toBe(poem + proverb);
    } finally { f.dispose(); }
  });

  it('turns judge unlock into a branch flag, reveals it next turn, and keeps old branches locked', async () => {
    const unlock = [{ loreId: hiddenId, depth: 'full' }, { loreId: otherId, depth: 'full' }];
    const f = fixture({ tape: (call, base) => call.role === 'tiandao_judge' ? { json: { ...successful(), unlock } }
      : call.role === 'probe.undercurrent' ? { json: { ...under('且留一句' + term + '。' + proverb), unlockSuggest: [unlock[0]] } }
      : call.role === 'narrator' ? { text: '此卷可称' + term + '。' + fixedReply } : base });
    try {
      const first = await f.say('我立下誓约，请看石镜卷。');
      expect(prompt(f.calls.find(({ call }) => call.role === 'tiandao_judge')!.call)).toContain(shadow);
      expect(f.engine.getVerdict(first.userNodeId)?.ruling.unlock).toEqual([unlock[0]]);
      expect(f.raw((db) => db.all("SELECT node_id, source, payload_json FROM state_deltas WHERE op = 'flag.set'"))).toEqual([{
        node_id: first.userNodeId, source: 'judge', payload_json: JSON.stringify({ op: 'flag.set', key: 'secret.' + hiddenId, value: 'full' }),
      }]);
      expect(prompt(narratorCalls(f)[0]!.call)).not.toContain(shadow);
      expect(f.brief(first.userNodeId).hint).toBe(proverb);
      const next = await f.say('我再看看石镜卷。');
      expect(prompt(narratorCalls(f)[1]!.call)).toContain(shadow);
      expect(f.brief(next.userNodeId).hint).toContain(term);
      expect(f.engine.getNode(next.nodeId).taint).toBeNull();
      f.engine.switchBranch(f.saveId, f.root);
      const sibling = await f.say('我再看看石镜卷。');
      expect(prompt(narratorCalls(f)[2]!.call)).not.toContain(shadow);
      expect(f.brief(sibling.userNodeId).hint).not.toContain(term);
      expect(f.engine.getNode(sibling.nodeId).taint).toBe('spoiler_risk');
    } finally { f.dispose(); }
  });

  it('holds byte-identical Z1/Z2 for three turns and actor stable blocks while time and recalls change after BP2', async () => {
    const f = fixture({ extractor: () => ({ deltas: [{ op: 'time.advance', shichen: 1 }] }),
      tape: (call, base) => call.role === 'probe.memory' ? { json: { callbacks: [
        { ref: 'summary:1', text: '从旧约召回的唯一摘录。', why: '在场' },
      ], continuity: [] } } : base });
    try {
      f.raw((db) => db.run("INSERT INTO memory_summaries(level,owner,season_index,text,created_at) VALUES (1,'world',0,'旧约',?)", stamp));
      const played = [await f.say('我在旧渡望向竹叶。'), await f.say('我在旧渡细听船声。'), await f.say('我在旧渡斟茶。')];
      const prefixes = narratorCalls(f).map(({ call }) => call.messages.slice(0, 2));
      expect(prefixes[0]).toEqual(prefixes[1]); expect(prefixes[1]).toEqual(prefixes[2]);
      const inspectors = played.map(({ turnId }) => f.engine.inspector(turnId)!);
      expect(inspectors.map(({ cache }) => cache.stableHash)).toEqual(Array(3).fill(inspectors[0]!.cache.stableHash));
      expect(inspectors[0]!.cache.stableHash?.Z2).toMatch(/^sha256:/u);
      expect(new Set(played.map(({ userNodeId }) => f.brief(userNodeId).sceneEpoch)).size).toBe(1);
      const actor = inspectors.map(({ front }) => front!.lanes.find(({ role }) => role === 'npc_intent')!.stableHash!);
      expect(actor[0]?.Z2).toBeDefined(); expect(actor[0]).toEqual(actor[1]); expect(actor[1]).toEqual(actor[2]);
      const changing = narratorCalls(f).map(({ call }) => call.messages.find((item) => item.kind === 'injection' && item.label === 'state')?.text);
      expect(new Set(changing).size).toBe(3);
      expect(changing.every((item) => item?.includes('从旧约召回的唯一摘录。'))).toBe(true);
      expect(prefixes[0]!.some(({ text }) => text.includes('唯一摘录'))).toBe(false);
    } finally { f.dispose(); }
  });

  it('records a changed stable scene prefix after an adjudicated change of location', async () => {
    const f = fixture({ tape: (call, base) => call.role === 'tiandao_judge'
      ? { json: successful([{ op: 'location.move', target: 'player', to: otherLocation }]) } : base });
    try {
      const first = await f.say('我在旧渡告别。');
      await f.say('我立下誓约，前往西山院。');
      expect(f.engine.getState(f.saveId).scene.locationId).toBe(otherLocation);
      const second = await f.say('我在此收伞。');
      const a = f.engine.inspector(first.turnId)!, b = f.engine.inspector(second.turnId)!;
      expect(a.cache.stableHash?.Z1).toBe(b.cache.stableHash?.Z1);
      expect(a.cache.stableHash?.Z2).not.toBe(b.cache.stableHash?.Z2);
      expect(b.uncertainties).toContainEqual(expect.objectContaining({ code: 'cache_prefix_changed', refs: expect.arrayContaining(['Z2']) }));
    } finally { f.dispose(); }
  });
});

it('keeps the production router from preempting a C4 lane at the legacy 8-second first-token timeout', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const tmp = tempDirectory();
  const network = vi.fn(() => { throw new Error('No live model allowed'); });
  try {
    const replay = createCassetteFetch({ dir: tmp.path, mode: 'replay', fetch: network });
    const timeoutObserved = vi.fn();
    const router = new ModelRouter({ firstTokenMs: 8_000, caps: new CapsStore({ overrideFile: false }),
      channels: [{ id: 'c4', kind: 'openai_compat', baseUrl: 'https://c4.fixture.invalid/v1', apiKey: 'tape-key' }],
      defaults: { channel: 'c4', model: 'c4-tape', fallback: [] }, async fetch(url, init) {
        init.signal?.addEventListener('abort', timeoutObserved, { once: true });
        const body = { choices: [{ message: { content: JSON.stringify({ callbacks: [], continuity: [] }) }, finish_reason: 'stop' }] };
        writeFileSync(join(tmp.path, requestHash(url, init) + '.json'), JSON.stringify({ version: 1, status: 200,
          headers: {}, chunks: [Buffer.from(JSON.stringify(body)).toString('base64')] }));
        await new Promise<void>((resolve) => setTimeout(resolve, 11_000));
        return replay(url, init);
      } });
    const controller = new AbortController();
    const settled = vi.fn();
    const result = router.call({ role: 'probe.memory', deadlineOwner: 'front', signal: controller.signal,
      messages: [{ kind: 'turn', role: 'user', text: '查找旧渡之约。' }], priority: 0, stream: false, maxOutputTokens: 100,
      output: { type: 'json', schema: RecallSchema, name: 'recall' } });
    void result.then(settled, settled);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(settled).not.toHaveBeenCalled(); expect(timeoutObserved).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(result).resolves.toMatchObject({ json: { callbacks: [], continuity: [] } });
    expect(network).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); tmp.cleanup(); }
});

it('assembles a synthetic million-token narrator window below 50 ms', () => {
  const f = openFixture();
  try {
    const id = 'test.fts';
    const synthetic = '竹'.repeat(999_980) + '百万窗口正文完整结尾。';
    const snap = makeSnap(f.index.revision);
    const req = makeReq(snap, '我看向竹林。');
    const config = ContextConfigSchema.parse({ defaultModelWindowTokens: 1_100_000, roles: { narrator: { focusTokens: 1_010_000 } } });
    const router = new ModelRouter({ context: config, caps: new CapsStore({ overrideFile: false }),
      channels: [{ id: 'bench', kind: 'openai_compat', baseUrl: 'https://bench.fixture.invalid/v1', models: [{ id: 'wide', contextWindowTokens: 1_100_000 }] }],
      defaults: { channel: 'bench', model: 'wide', fallback: [] }, fetch: async () => { throw new Error('Assembly benchmark must never call a model'); } });
    const deps = { lore: { ...f.view, publicBody: (key: string) => key === id ? synthetic : f.view.publicBody(key) },
      cleaner: defaultCleaner(), z1Core: '旧渡道途常驻说明。', modelBudget: router.budgetFor('narrator') };
    const brief: NarratorBrief = { v: 3, userNodeId: 'u-bench', sceneEpoch: frontScenePrefix(snap, deps, []).sceneEpoch, verdict: null,
      lore: [{ id, granularity: 3, relevance: 0.99 }], cast: [], ambience: null, recall: [], hint: null, arcClues: [], news: [], degraded: [] };
    const assemble = () => assembleFrontLayout(req, snap, deps, { prefix: frontScenePrefix(snap, deps, []), brief, visibility: snap,
      activation: { ranked: [{ id }], candidates: [], groups: [], vector: 'disabled' }, uncertainties: [] });
    for (let n = 0; n < 3; n++) assemble();
    const ms = Array.from({ length: 15 }, () => {
      const start = performance.now();
      const result = assemble();
      const elapsed = performance.now() - start;
      expect(result.messages.find((item) => item.kind === 'injection' && item.label === 'lore')?.text.endsWith('百万窗口正文完整结尾。')).toBe(true);
      expect(result.inspector.budget.total).toBeGreaterThan(1_000_000);
      return elapsed;
    }).sort((a, b) => a - b);
    const p95 = ms[Math.ceil(ms.length * 0.95) - 1]!;
    process.stdout.write(`[C4 window] chars≈1,000,000 n=${ms.length} p50=${ms[7]!.toFixed(3)}ms p95=${p95.toFixed(3)}ms max=${ms.at(-1)!.toFixed(3)}ms\n`);
    expect(p95).toBeLessThan(50);
  } finally { f.close(); }
});
