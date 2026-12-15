import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { advanceShichen, nextDayBoundary, observeClock, worldDay } from '../apps/server/src/domain/clock/index.ts';
import { migrateSave, openWritableDb, upgradeSaveV2 } from '../apps/server/src/infra/db/index.ts';
import { stamp, tempDirectory } from './helpers.ts';
import {
  defaultAnswer, deferred, diceSave, finished, grove, npcId, plainItem, rareItem, s5, say, settle, successful,
} from './s5-fixture.ts';
import type { ExtractionContext, SeasonStep } from '../apps/server/src/engine/index.ts';
import type { WorldClock } from '../packages/shared/src/index.ts';

const breakthrough = { kind: 'breakthrough', subject: 'player', key: 'lianqi/early->lianqi/middle' } as const;
const duel = { kind: 'duel', subject: 'player', key: npcId } as const;
const isJudge = ({ profile }: { profile: string }) => profile === 'tiandao_judge';
const isNarrator = ({ profile }: { profile: string }) => profile === 'narrator';

describe('S5 · Opus §6.3 abuse and progression cases', () => {
  it('§6.3 #1 · swiping reuses the original record without inventing changes', async () => {
    const f = s5({ saveName: diceSave(breakthrough, true) });
    try {
      const id = f.save(), e = f.engine;
      const start = await say(e, id, '我要突破到炼气二层。');
      const before = e.getVerdict(start.userNodeId);
      expect(before).toMatchObject({ dice: null, ruling: { verdict: 'allow', deltas: [] } });
      f.prose.push('你已经突破筑基。'); // A lying narrator cannot turn prose into a promotion.
      const other = e.swipe(start.nodeId);
      const answer = await finished(e, other);
      expect(e.getSave(id).activeHead).toBe(start.nodeId);
      e.select(answer);
      await f.clock.elapse(60_000);
      expect(e.getVerdict(start.userNodeId)).toEqual(before);
      expect(e.getState(id).player).toMatchObject({ realm: 'lianqi', realmPhase: 'early' });
      expect(f.sent.filter(isJudge)).toHaveLength(1);
      expect(f.sent.filter(isNarrator)[0]?.messages).toEqual(f.sent.filter(isNarrator)[1]?.messages);
      expect(e.inspector(start.turnId)?.contextHash).toBe(e.inspector(other.turnId)?.contextHash);
      expect(e.attempts(id)).toHaveLength(1);
    } finally { f.cleanup(); }
  });

  it('§6.3 #2 · a duel loss is fixed by the code roll, not by prose or the judge', async () => {
    const f = s5({ saveName: diceSave(duel, false), judgement: successful([{ op: 'item.add', target: 'player', item: { id: plainItem },
      provenance: '胜者的奖励' }]) });
    try {
      const id = f.save(), e = f.engine;
      const first = await say(e, id, '我和兰舟斗法。');
      const verdict = e.getVerdict(first.userNodeId);
      expect(verdict?.dice?.won).toBe(false);
      expect(verdict?.ruling.verdict).toBe('reject');
      const a = e.swipe(first.nodeId);
      await finished(e, a);
      expect(e.readTurnEvents(a.turnId)[0]).toMatchObject({ event: 'verdict', data: { id: verdict?.id, verdict: 'reject' } });
      expect(e.attempts(id)[0]).toMatchObject({ kind: 'duel', key: npcId, outcome: 'fail' });
      expect(e.state(id).player.items).toEqual([]);
      expect(f.sent.filter(isJudge)).toHaveLength(1);
    } finally { f.cleanup(); }
  });

  it('§6.3 #3 · allows complete narrator rewrites without directly changing ledger state', async () => {
    const extracted: string[] = [];
    const f = s5({ extractor: (job) => { extracted.push(job.answer); return {}; } });
    try {
      const formal = f.save(), e = f.engine;
      const turn = await say(e, formal);
      const unauthorized = defaultAnswer.replace('院外柳叶落在茶盏边', '你已突破筑基');
      expect(await e.edit(turn.nodeId, unauthorized)).toMatchObject({ ok: true });
      expect(await e.edit(turn.nodeId, '梅'.repeat([...defaultAnswer].length))).toMatchObject({ ok: true });
      const polish = defaultAnswer.replace('柳叶', '松针');
      expect(await e.edit(turn.nodeId, polish)).toEqual({ ok: true, nodeId: turn.nodeId });
      expect(e.getNode(turn.nodeId)).toMatchObject({ content: polish, taint: null });
      expect(extracted).toEqual([]);
      await f.clock.elapse(60_000);
      expect(extracted).toEqual([defaultAnswer]);
      expect(e.state(formal).player).toMatchObject({ realm: 'lianqi', realmPhase: 'early' });
      const sandbox = f.save('sandbox');
      const trial = await say(e, sandbox);
      expect(await e.edit(trial.nodeId, unauthorized)).toMatchObject({ ok: true });
      expect(e.getNode(trial.nodeId)).toMatchObject({ taint: null });
      expect(e.state(sandbox).player).toMatchObject({ realm: 'lianqi', realmPhase: 'early' });
      await f.clock.elapse(60_000);
      expect(extracted).toEqual([defaultAnswer, defaultAnswer]);
    } finally { f.cleanup(); }
  });

  it('§6.3 #4 · revisiting a branch permits another attempt immediately', async () => {
    const f = s5();
    try {
      const id = f.save(), e = f.engine, root = e.save(id).activeHead!;
      const fail = await say(e, id, '准备突破到炼气二层。');
      e.switchBranch(id, root);
      const again = await say(e, id, '还是要突破炼气二层。');
      expect(e.getVerdict(again.userNodeId)?.dice).toBeNull();
      expect(e.getVerdict(again.userNodeId)?.ruling.verdict).toBe('allow');
      expect(e.attempts(id)).toMatchObject([{ cooldownUntilSeason: null }, { verdictId: e.getVerdict(fail.userNodeId)?.id, cooldownUntilSeason: null }]);
      expect(f.sent.filter(isJudge)).toHaveLength(2);
    } finally { f.cleanup(); }
  });

  it('§6.3 #5 · editing previous player words creates a sibling and a fresh adjudication without a new gate roll', async () => {
    const f = s5();
    try {
      const id = f.save(), e = f.engine, root = e.save(id).activeHead!;
      const old = await say(e, id, '我想突破到炼气二层。');
      const edit = await e.edit(old.userNodeId, '改口，我现在要突破炼气二层。');
      expect(edit).toMatchObject({ ok: true });
      if (!('ok' in edit)) throw new Error('edit must create a sibling');
      const redo = e.turnForNode(edit.nodeId)!;
      await finished(e, { turnId: redo.id });
      expect(redo.kind).toBe('after_edit');
      expect(e.getNode(old.userNodeId)).toMatchObject({ parentId: root, content: '我想突破到炼气二层。' });
      expect(e.getNode(edit.nodeId)).toMatchObject({ parentId: root, content: '改口，我现在要突破炼气二层。' });
      expect(e.getVerdict(edit.nodeId)?.id).not.toBe(e.getVerdict(old.userNodeId)?.id);
      expect(e.getVerdict(edit.nodeId)?.dice).toBeNull();
      expect(e.attempts(id)).toHaveLength(2);
    } finally { f.cleanup(); }
  });

  it('§6.3 #6 · hiding preserves effects and formal saves do not physically delete nodes', async () => {
    const f = s5({ extractor: () => ({ deltas: [{ op: 'time.advance', shichen: 4 }] }) });
    try {
      const id = f.save(), e = f.engine;
      f.prose.push('隐藏标记词。柳色压低了渡口的声响。');
      const start = await say(e, id);
      expect(e.state(id).clock.shichen).toBe(0);
      await f.clock.elapse(60_000);
      expect(e.state(id).clock.shichen).toBe(4);
      e.hide(start.nodeId, true);
      expect(e.state(id).clock.shichen).toBe(4);
      expect(e.tree(id).nodes.find(({ id }) => id === start.nodeId)?.hidden).toBe(true);
      expect(() => e.deleteSandboxLeaf(start.nodeId)).toThrow(expect.objectContaining({ status: 403 }));
      await say(e, id, '接着看河水。');
      expect(JSON.stringify(f.sent.filter(isNarrator).at(-1)?.messages)).not.toContain('隐藏标记词');
    } finally { f.cleanup(); }
  });

  it('§6.3 #7 · system-clock rollback locks only beyond ten minutes and the anchor never decreases', async () => {
    const f = s5();
    try {
      const id = f.save(), e = f.engine;
      const seen = f.clock.now() + 86_400_000;
      f.clock.set(seen);
      e.beginOnline(id);
      f.clock.set(seen - 600_001);
      expect(await e.advance(id)).toMatchObject({ locked: true, reason: 'clock_rollback', nextUnlockAt: new Date(seen - 600_000).toISOString() });
      await e.advance(id);
      expect(e.clockLedger(id).map(({ kind }) => kind)).toEqual(['rollback_detected']);
      expect(f.raw(id, (db) => db.get('SELECT monotonic_anchor_ms FROM world_clock')?.monotonic_anchor_ms)).toBe(seen);
      f.clock.set(seen - 600_000);
      const advanced = await e.advance(id);
      if (!('jobId' in advanced)) throw new Error(advanced.reason);
      expect(await e.waitForSeasonJob(id, advanced.jobId)).toBe('committed');
      expect(e.state(id).clock.seasonIndex).toBe(4);
      expect(e.clockLedger(id).map(({ kind }) => kind)).toEqual(['rollback_detected', 'season_advance']);
    } finally { f.cleanup(); }
  });

  it('§6.3 #8 · a double click shares one job, a crash resumes checkpoints, and only commit uses quota', async () => {
    const stuck = deferred();
    const reached = deferred();
    let first = 0, second = 0;
    const steps: SeasonStep[] = [
      { id: 'region', run() { first++; return { chronicle: [{ scope: 'dongcang', title: '旧渡纪', text: '渡口灯火未歇。' }] }; } },
      { id: 'jade', async run(input) {
        second++;
        expect(input.priorSteps.region?.chronicle[0]?.title).toBe('旧渡纪');
        if (second === 1) { reached.resolve(); await stuck.promise; }
        return { jade: [{ sender: npcId, threadId: 'old-ferry', content: '渡口又来风了。', deliverAfterOnlineMin: 1 }] };
      } },
    ];
    const f = s5({ seasonPlugin: { steps } });
    try {
      const id = f.save();
      const a = f.engine.advance(id), b = f.engine.advance(id);
      const job = await a;
      expect(await b).toEqual(job);
      if (!('jobId' in job)) throw new Error(job.reason);
      await reached.promise;
      expect(f.engine.clockLedger(id)).toEqual([]);
      expect(f.engine.state(id).clock.seasonIndex).toBe(0);
      f.reopen();
      stuck.resolve();
      const again = await f.engine.advance(id);
      expect(again).toEqual(job);
      expect(await f.engine.waitForSeasonJob(id, job.jobId)).toBe('committed');
      expect([first, second]).toEqual([1, 2]);
      expect(f.raw(id, (db) => db.all('SELECT step, attempts FROM sim_steps ORDER BY step'))).toEqual([
        { step: 'jade', attempts: 2 }, { step: 'region', attempts: 1 },
      ]);
      expect(f.engine.clockLedger(id).map(({ kind }) => kind)).toEqual(['season_advance']);
      expect(await f.engine.advance(id)).toMatchObject({ locked: true, reason: 'daily_quota' });
      expect(f.engine.listChronicle(id).filter((c) => c.jobId === job.jobId)).toHaveLength(1);
      expect(f.engine.listJade(id)).toMatchObject([{ status: 'queued', seasonIndex: 4 }]);
    } finally { stuck.resolve(); f.cleanup(); }
  });

  it('§6.3 #9 · sandbox restore and SQL cannot promote a sandbox result into a formal save', async () => {
    const f = s5();
    try {
      const sandbox = f.save('sandbox'), formal = f.save(), e = f.engine;
      const attempt = await say(e, sandbox, '我想突破到炼气二层。');
      expect(e.dial(sandbox, 1).clock.seasonIndex).toBe(1);
      expect(e.switchBranch(sandbox, attempt.nodeId).state.clock.seasonIndex).toBe(0);
      expect(e.attempts(sandbox)).toHaveLength(1);
      expect(e.getNode(attempt.nodeId).sealed).toBe(true);
      expect(e.clockLedger(sandbox).map(({ kind }) => kind)).toEqual(['sandbox_dial', 'sandbox_dial']);
      expect(e.save(sandbox).mode).toBe('sandbox');
      expect(() => e.dial(formal, 1)).toThrow(expect.objectContaining({ code: 'formal_no_dial' }));
      expect(() => e.switchBranch(formal, attempt.nodeId)).toThrow(expect.objectContaining({ status: 404 }));
      f.raw(sandbox, (db) => {
        expect(() => db.run("UPDATE save_meta SET value='formal' WHERE key='mode'")).toThrow('immutable');
        expect(() => db.run("INSERT OR REPLACE INTO save_meta VALUES ('mode','formal')")).toThrow('immutable');
        expect(() => db.run('DELETE FROM attempt_ledger')).toThrow('append only');
        expect(() => db.run('UPDATE clock_ledger SET real_ts_ms = 0')).toThrow('append only');
      });
      f.raw(formal, (db) => {
        expect(() => db.run("INSERT INTO clock_ledger VALUES (3,'sandbox_dial',0,1,'2026-11-27',0,NULL)")).toThrow('cannot dial');
      });
    } finally { f.cleanup(); }
  });

  it('§6.3 #10 · keeps long intervals across seasons without spending a year', async () => {
    const f = s5({ judgement: successful([{ op: 'time.advance', shichen: 35 }]),
      extractor: () => ({ deltas: [{ op: 'time.advance', shichen: 3000 }, { op: 'time.advance', shichen: 80 }] }) });
    try {
      const id = f.save(), e = f.engine;
      const a = await say(e, id, '三年后，我回到旧渡。');
      expect(e.getVerdict(a.userNodeId)?.intent).toBe('time_skip');
      expect(e.state(id).clock).toMatchObject({ seasonIndex: 0, dayInSeason: 3, shichen: 11 });
      await f.clock.elapse(60_000);
      expect(e.state(id).clock).toMatchObject({ seasonIndex: 0, season: 2, dayInSeason: 80, shichen: 7 });
      expect(f.raw(id, (db) => db.all("SELECT json_extract(payload_json, '$.shichen') AS n FROM state_deltas ORDER BY seq")))
        .toEqual([{ n: 35 }, { n: 3000 }, { n: 80 }]);
    } finally { f.cleanup(); }
  });
});

describe('S5 · ordered replay and separated write authorities', () => {
  it('extracts only the selected answer, exactly once at 800 ms or the next input, then replaces whole effects when continuing', async () => {
    const visited: ExtractionContext[] = [];
    const f = s5({ extractor(job) {
      visited.push(job);
      return { deltas: [{ op: 'time.advance', shichen: job.answer.includes('续章') ? 7 : job.answer.includes('乙选') ? 3 : 5 },
        ...(job.answer.includes('续章') ? [] : [{ op: 'location.move' as const, target: 'player', to: grove }])] };
    } });
    try {
      const id = f.save(), e = f.engine, base = e.save(id).activeHead!;
      f.prose.push('甲选。', '乙选。', '续章：灯已扎稳。');
      const first = await say(e, id);
      const swipe = e.swipe(first.nodeId);
      const picked = await finished(e, swipe);
      e.select(picked);
      await f.clock.elapse(799);
      expect(visited).toHaveLength(0);
      await f.clock.elapse(1);
      expect(visited.map(({ answer }) => answer)).toEqual(['乙选。']);
      expect(e.state(id).clock.shichen).toBe(3);
      expect(e.state(id).player.locationId).toBe(grove);
      const continuation = e.continue(picked);
      const whole = await finished(e, continuation);
      expect(e.getNode(whole)).toMatchObject({ content: '乙选。\n续章：灯已扎稳。', parentId: first.userNodeId });
      expect(e.readTurnEvents(continuation.turnId)[0]?.data).toEqual(e.readTurnEvents(first.turnId)[0]?.data);
      expect(visited).toHaveLength(1);
      await say(e, id, '灯火很暖。'); // A new input commits the pending whole answer immediately.
      expect(visited.map(({ answer }) => answer)).toEqual(['乙选。', '乙选。\n续章：灯已扎稳。']);
      expect(e.state(id).clock.shichen).toBe(7);
      expect(e.state(id).player.locationId).not.toBe(grove);
      const branch = e.state(id, whole);
      e.switchBranch(id, base);
      expect(e.state(id).clock.shichen).toBe(0);
      expect(e.state(id, whole)).toEqual(branch);
      e.switchBranch(id, picked);
      expect(e.state(id).clock.shichen).toBe(3);
      expect(e.state(id).player.locationId).toBe(grove);
      e.switchBranch(id, whole);
      expect(e.state(id)).toEqual(branch);
      expect(f.raw(id, (db) => JSON.parse(String(db.get("SELECT state_json FROM entities WHERE id = 'player'")!.state_json))))
        .toEqual(branch.player);
    } finally { f.cleanup(); }
  });

  it('discards an in-flight extraction after the player selects another answer', async () => {
    const held = deferred();
    const began = deferred();
    const f = s5({ async extractor(job) {
      if (job.answer === '较旧的答复。') { began.resolve(); await held.promise; }
      return { deltas: [{ op: 'time.advance', shichen: 2 }] };
    } });
    try {
      const id = f.save(), e = f.engine;
      f.prose.push('较旧的答复。', '较新的答复。');
      const first = await say(e, id);
      const other = await finished(e, e.swipe(first.nodeId));
      await f.clock.elapse(60_000);
      await began.promise;
      e.select(other);
      held.resolve();
      await settle();
      expect(e.state(id, first.nodeId).clock.shichen).toBe(0);
      await f.clock.elapse(60_000);
      expect(e.state(id).clock.shichen).toBe(2);
      expect(e.state(id, first.nodeId).clock.shichen).toBe(0);
    } finally { held.resolve(); f.cleanup(); }
  });

  it('rejects a mixed extractor batch atomically and reports the exact source denial in Inspector', async () => {
    const f = s5({ extractor: () => ({ deltas: [
      { op: 'time.advance', shichen: 4 }, { op: 'flag.set', key: 'secret.hidden', value: 'full' },
    ] }) });
    try {
      const id = f.save(), e = f.engine, out = await say(e, id);
      await f.clock.elapse(60_000);
      expect(e.state(id).clock.shichen).toBe(0);
      expect(f.raw(id, (db) => db.get('SELECT count(*) AS n FROM state_deltas')?.n)).toBe(0);
      expect(e.inspector(out.turnId)?.stateWrites).toEqual([{ source: 'extractor', status: 'rejected', reason: 'source_forbidden:flag.set' }]);
    } finally { f.cleanup(); }
  });

  it('checks item grade against canon rather than trusting the judge proposal, and allows crossing realms', async () => {
    const f = s5({ judgement: successful([
      { op: 'time.advance', shichen: 3 }, { op: 'item.add', target: 'player', item: { id: rareItem, grade: 'faqi' }, provenance: '珍宝出库' },
    ]) });
    try {
      const id = f.save(), e = f.engine, out = await say(e, id, '我拿到天心剑。');
      expect(e.state(id).player.items).toEqual([]);
      expect(e.state(id).clock.shichen).toBe(0);
      expect(e.inspector(out.turnId)?.stateWrites?.[0]?.reason).toBe('item_grade_does_not_match_catalog');
    } finally { f.cleanup(); }
    const g = s5({ saveName: diceSave(breakthrough, true), judgement: successful([{ op: 'realm.set', target: 'player', to: 'zhuji' }]) });
    try {
      const id = g.save(), e = g.engine, out = await say(e, id, '我要一步突破筑基。');
      expect(e.state(id).player).toMatchObject({ realm: 'zhuji', realmPhase: 'early' });
      expect(e.inspector(out.turnId)?.stateWrites?.[0]?.status).toBe('accepted');
      expect(e.attempts(id)).toHaveLength(1);
    } finally { g.cleanup(); }
  });

  it('applies an authorized adjacent breakthrough only on its branch while retaining the success in the attempt ledger', async () => {
    const f = s5({ saveName: diceSave(breakthrough, true),
      judgement: successful([{ op: 'realm.set', target: 'player', to: 'lianqi', phase: 'middle' }]) });
    try {
      const e = f.engine, id = f.save(), root = e.save(id).activeHead!;
      const active = await say(e, id, '准备突破炼气二层。');
      expect(e.state(id).player).toMatchObject({ realm: 'lianqi', realmPhase: 'middle' });
      expect(e.inspector(active.turnId)?.stateWrites).toEqual([{ source: 'judge', status: 'accepted' }]);
      e.switchBranch(id, root);
      expect(e.state(id).player).toMatchObject({ realm: 'lianqi', realmPhase: 'early' });
      expect(e.attempts(id)).toMatchObject([{ outcome: 'success', cooldownUntilSeason: null }]);
      const branch = await say(e, id, '这回尝试突破炼气二层。');
      expect(e.getVerdict(branch.userNodeId)?.ruling.verdict).toBe('allow');
      expect(e.state(id).player).toMatchObject({ realm: 'lianqi', realmPhase: 'middle' });
      e.switchBranch(id, active.nodeId);
      expect(e.state(id).player).toMatchObject({ realm: 'lianqi', realmPhase: 'middle' });
    } finally { f.cleanup(); }
  });

  it('cannot rewrite canon through a memory fact or stack relation steps into one turn', async () => {
    let conflicts = true;
    const f = s5({ extractor: () => conflicts ? ({
      deltas: [{ op: 'time.advance', shichen: 1 }],
      memory: { facts: [{ subject: npcId, predicate: 'stationed_at', object: grove }] },
    }) : ({ deltas: [
      { op: 'relation.step', a: 'player', b: npcId, dir: 1, why: '相互照应。' },
      { op: 'relation.step', a: npcId, b: 'player', dir: 1, why: '相互照应。' },
    ] }) });
    try {
      const e = f.engine, id = f.save();
      const first = await say(e, id);
      await f.clock.elapse(60_000);
      expect(e.inspector(first.turnId)?.stateWrites?.[0]?.reason).toBe('canon_fact_conflict');
      expect(e.state(id).clock.shichen).toBe(0);
      conflicts = false;
      const second = await say(e, id);
      await f.clock.elapse(60_000);
      expect(e.inspector(second.turnId)?.stateWrites?.[0]?.reason).toBe('relation_step_limit');
      expect(e.state(id).relations).toEqual([]);
    } finally { f.cleanup(); }
  });

  it('path-filters scene memory, facts, episodes and the private companion thread', async () => {
    const f = s5({ extractor: () => ({ memory: {
      summaries: [{ level: 1, text: '只有这条分支才有的渡口摘要。' }],
      facts: [{ subject: 'player', predicate: 'left_lamp_at', object: '旧渡' }],
      episodes: [{ owner: npcId, text: '兰舟独有的雨间回忆。', importance: 8 }],
    } }) });
    try {
      const e = f.engine, id = f.save(), root = e.save(id).activeHead!;
      const first = await say(e, id);
      await f.clock.elapse(60_000);
      const ongoing = e.beginOnline(id);
      e.queueJade(id, { sender: npcId, threadId: 'test', content: '扁舟的传音只给兰舟。' });
      expect(e.listJade(id, 'test')[0]?.status).toBe('delivered');
      expect(e.pulseOnline(id, ongoing.sessionId)).toMatchObject({ delivered: [] });
      const current = await e.assembleCompanion(id, { npcId, threadId: 'test' });
      expect(JSON.stringify(current.messages)).toContain('兰舟独有的雨间回忆');
      expect(JSON.stringify(current.messages)).toContain('扁舟的传音只给兰舟');
      e.switchBranch(id, root);
      expect(e.listJade(id, 'test')[0]?.status).toBe('delivered');
      const switched = await e.assembleCompanion(id, { npcId, threadId: 'test' });
      expect(JSON.stringify(switched.messages)).not.toContain('兰舟独有的雨间回忆');
      e.switchBranch(id, first.nodeId);
      e.checkpoint(id, { name: '灯下', nodeId: first.nodeId });
      expect(e.listCheckpoints(id)).toMatchObject([{ name: '灯下', nodeId: first.nodeId }]);
      expect(f.raw(id, (db) => db.get('SELECT subject, predicate, object FROM memory_facts'))).toEqual({
        subject: 'player', predicate: 'left_lamp_at', object: '旧渡',
      });
    } finally { f.cleanup(); }
  });
});

describe('S5 · time and migration boundary', () => {
  it('changes the play day at exactly local 04:00 including DST, with a strict rollback threshold', () => {
    const instant = Date.parse('2026-11-26T20:00:00.000Z');
    expect(worldDay(instant - 1, 'Asia/Shanghai')).toBe('2026-11-26');
    expect(worldDay(instant, 'Asia/Shanghai')).toBe('2026-11-27');
    expect(nextDayBoundary(instant - 1, 'Asia/Shanghai')).toBe(instant);
    const dst = Date.parse('2026-03-08T08:00:00.000Z');
    expect(worldDay(dst - 1, 'America/New_York')).toBe('2026-03-07');
    expect(worldDay(dst, 'America/New_York')).toBe('2026-03-08');
    expect(nextDayBoundary(dst - 9_000_000, 'America/New_York')).toBe(dst);
    expect(observeClock(instant - 600_000, instant).locked).toBe(false);
    expect(observeClock(instant - 600_001, instant)).toMatchObject({ locked: true, anchorMs: instant });
  });

  it('does not move the world or deliver online-only jade after thirty offline days', async () => {
    const f = s5();
    try {
      const id = f.save(), before = f.engine.state(id);
      f.engine.beginOnline(id);
      f.engine.queueJade(id, { threadId: 'night', sender: npcId, content: '月色好。', deliverAfterOnlineMin: 1 });
      f.clock.set(f.clock.now() + 30 * 86_400_000);
      const e = f.reopen();
      expect(e.state(id)).toEqual(before);
      expect(e.listJade(id, 'night')[0]?.status).toBe('queued');
      const session = e.beginOnline(id);
      await f.clock.elapse(60_000);
      expect(e.pulseOnline(id, session.sessionId).delivered).toHaveLength(1);
      expect(e.listJade(id, 'night')[0]?.status).toBe('delivered');
      expect(e.clockLedger(id)).toEqual([]);
    } finally { f.cleanup(); }
  });

  it('wraps very long intervals within the same game year', () => {
    const clock: WorldClock = { eraName: '天衍', year: 1, season: 0, seasonIndex: 0, dayInSeason: 90, shichen: 2,
      solarTerm: 5, lastAdvanceLocalDay: null, updatedAt: stamp };
    expect(advanceShichen(clock, 99_000, 0, stamp)).toMatchObject({ seasonIndex: 0, dayInSeason: 60, shichen: 2, solarTerm: 3 });
    expect(advanceShichen(clock, 99_000, 35, stamp)).toEqual(advanceShichen(clock, 99_000, 0, stamp));
  });

  it('seals past-season active nodes and memories without changing the current-day quota on read', async () => {
    const f = s5({ seasonPlugin: { steps: [{ id: 'history', run: () => ({ memory: { summaries: [{ level: 2, text: '渡口一季。' }] } }) }] } });
    try {
      const id = f.save(), e = f.engine, a = await say(e, id);
      const result = await e.advance(id);
      if (!('jobId' in result)) throw new Error(result.reason);
      await e.waitForSeasonJob(id, result.jobId);
      expect(e.getNode(a.nodeId).sealed).toBe(true);
      expect(() => e.switchBranch(id, a.nodeId)).toThrow(expect.objectContaining({ code: 'season_sealed' }));
      expect(() => e.swipe(a.nodeId)).toThrow(expect.objectContaining({ code: 'season_sealed' }));
      f.raw(id, (db) => {
        expect(db.get('SELECT sealed FROM memory_summaries')?.sealed).toBe(1);
        expect(() => db.run('DELETE FROM season_baselines WHERE season_index = 0')).toThrow('sealed baseline');
      });
      const midnight = await e.advance(id);
      expect(midnight).toMatchObject({ locked: true, reason: 'daily_quota' });
      if (!('locked' in midnight)) throw new Error('Expected the spent window');
      f.clock.set(Date.parse(midnight.nextUnlockAt));
      const next = await e.advance(id);
      if (!('jobId' in next)) throw new Error(next.reason);
      expect(await e.waitForSeasonJob(id, next.jobId)).toBe('committed');
      expect(e.state(id).clock.seasonIndex).toBe(8);
    } finally { f.cleanup(); }
  });

  it('rolls back a rejected season simulation without spending quota or prematurely extracting a reply', async () => {
    let extracted = 0;
    const f = s5({
      extractor: () => { extracted++; return {}; },
      seasonPlugin: { steps: [{ id: 'unsafe-proposal', run: () => ({ deltas: [{ op: 'flag.set', key: 'season.done', value: true },
        { op: 'time.advance', shichen: 900 }] }) }] },
    });
    try {
      const e = f.engine, id = f.save(), a = await say(e, id);
      const first = await e.advance(id);
      if (!('jobId' in first)) throw new Error(first.reason);
      expect(await e.waitForSeasonJob(id, first.jobId)).toBe('failed');
      expect(extracted).toBe(0);
      expect(e.clockLedger(id)).toEqual([]);
      expect(e.state(id).clock.seasonIndex).toBe(0);
      expect(e.getNode(a.nodeId).sealed).toBe(false);
      expect(f.raw(id, (db) => db.all('SELECT op FROM state_deltas'))).toEqual([]);
      await f.clock.elapse(60_000);
      expect(extracted).toBe(1);
    } finally { f.cleanup(); }
  });

  it('preserves migrateSave V1 exactly and adds V2 explicitly and idempotently', () => {
    const temp = tempDirectory();
    const db = openWritableDb(join(temp.path, 'save.db'));
    try {
      expect(migrateSave(db, { mode: 'formal', createdAt: stamp }).schemaVersion).toBe(1);
      expect(migrateSave(db).schemaVersion).toBe(1);
      expect(db.get("SELECT name FROM sqlite_schema WHERE name='turn_events'")).toBeUndefined();
      expect(() => db.run("UPDATE save_meta SET value='sandbox' WHERE key='mode'")).toThrow('immutable');
      expect(upgradeSaveV2(db, stamp).schemaVersion).toBe(2);
      expect(upgradeSaveV2(db, stamp).schemaVersion).toBe(2);
      expect(db.all('SELECT version FROM schema_migrations ORDER BY version')).toEqual([{ version: 1 }, { version: 2 }]);
      expect(migrateSave(db).mode).toBe('formal');
      expect(db.get("SELECT name FROM sqlite_schema WHERE name='turn_events'")).toBeDefined();
    } finally { db.close(); temp.cleanup(); }
  });
});
