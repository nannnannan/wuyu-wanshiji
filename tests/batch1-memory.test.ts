import { expect, it, vi } from 'vitest';
import { readMemory } from '../apps/server/src/domain/memory/index.ts';
import { readTreePath } from '../apps/server/src/domain/tree/index.ts';
import { RouterError } from '../apps/server/src/infra/router/index.ts';
import { c5, prompt, spin } from './c5-fixture.ts';
import { npcId, stamp } from './helpers.ts';
import { deferred, say } from './s5-fixture.ts';
import { decoded } from './s6-fixture.ts';

type Fixture = ReturnType<typeof c5>;
const recall = (f: Fixture, node: string, terms: string[] = []) =>
  f.raw((db) => readMemory(db, readTreePath(db, node), 0, { terms }));
const compactions = (f: Fixture) => f.calls.filter((call) => call.role === 'memory_compactor');
async function eightTurns(f: Fixture) {
  const turns = [];
  for (let i = 1; i <= 8; i++) turns.push(await say(f.engine, f.saveId, '第' + i + '问，送茶。'));
  await spin();
  return turns;
}

it('retries transient failures after backoff, including a restart between attempts', async () => {
  let calls = 0;
  const f = c5({ extractor: () => ({}), stub(call, base) {
    if (call.role === 'memory_compactor' && ++calls <= 2) throw new Error('temporary');
    return base;
  } });
  try {
    const turns = await eightTurns(f);
    expect(calls).toBe(2);
    f.restart();
    await spin();
    await f.clock.elapse(1_999);
    expect(calls).toBe(2);
    await f.clock.elapse(1_100);
    expect(calls).toBe(3);
    expect(recall(f, turns[7]!.nodeId).summaries).toMatchObject([
      { fromNode: turns[0]!.userNodeId, toNode: turns[3]!.nodeId, text: '这一段在河边候茶。' },
    ]);
    expect(f.engine.contextManagement(f.saveId).memoryFailures).toEqual([]);
  } finally { f.close(); }
});

it('surfaces terminal failure without the exception body and permits an explicit retry through the local API', async () => {
  let fail = true;
  const f = c5({ extractor: () => ({}), stub(call, base) {
    if (call.role === 'memory_compactor' && fail) throw new Error('private_marker');
    return base;
  } });
  try {
    const turns = await eightTurns(f);
    await f.clock.elapse(60_000);
    expect(compactions(f)).toHaveLength(4);
    const app = f.http(), base = '/api/saves/' + f.saveId;
    const management = await decoded(await app.request(base + '/context-management'), 'GET /api/saves/:id/context-management');
    expect(management.memoryFailures).toHaveLength(1);
    expect(management.memoryFailures![0]!.reason).toContain('重试');
    expect(JSON.stringify(management)).not.toContain('private_marker');
    fail = false;
    expect(await decoded(await app.request(base + '/memory-tasks/' + management.memoryFailures![0]!.id + '/retry', { method: 'POST' }),
      'POST /api/saves/:id/memory-tasks/:taskId/retry')).toEqual({ ok: true });
    await spin();
    expect(compactions(f)).toHaveLength(5);
    expect(recall(f, turns[7]!.nodeId).summaries).toHaveLength(1);
    expect(f.engine.contextManagement(f.saveId).memoryFailures).toEqual([]);
  } finally { f.close(); }
});

it('bisects an over-window scene by complete pairs and verifies both halves actually settled', async () => {
  let calls = 0;
  const f = c5({ extractor: () => ({}), stub(call, base) {
    if (call.role === 'memory_compactor' && !calls++) throw new RouterError('param', { hint: 'context_window_exceeded' });
    return base;
  } });
  try {
    const turns = await eightTurns(f);
    await f.clock.elapse(1_100);
    const prompts = compactions(f).map(prompt);
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toContain('第4问');
    expect(prompts[0]).not.toContain('第5问');
    expect(prompts[1]).toContain('第2问');
    expect(prompts[1]).not.toContain('第3问');
    expect(prompts[2]).toContain('第3问');
    expect(prompts[2]).not.toContain('第2问');
    expect(recall(f, turns[7]!.nodeId).summaries).toEqual(expect.arrayContaining([0, 2].map((i) => expect.objectContaining({
      fromNode: turns[i]!.userNodeId, toNode: turns[i + 1]!.nodeId,
    }))));
    expect(f.engine.contextManagement(f.saveId).memoryFailures).toEqual([]);
  } finally { f.close(); }
});

it('parks disabled compaction without a poll loop and resumes pending work when enabled', async () => {
  const f = c5({ extractor: () => ({}), config: { roleTuning: { memory_compactor: { enabled: false } } } });
  try {
    await eightTurns(f);
    await f.clock.elapse(5_000);
    expect(compactions(f)).toHaveLength(0);
    expect(f.raw((db) => db.get("SELECT status FROM agent_tasks WHERE role='memory_compactor'")?.status)).toBe('pending');
    const scheduling = vi.spyOn(f.clock, 'schedule');
    await f.clock.elapse(30_000);
    expect(scheduling).not.toHaveBeenCalled();
    scheduling.mockRestore();
    f.config({});
    f.restart();
    await spin();
    expect(compactions(f)).toHaveLength(1);
  } finally { f.close(); }
});

it('preserves the opening while excluding a stopped reply inside the actual compaction and journal ranges', async () => {
  let narration = 0;
  const extracted: string[] = [];
  const f = c5({ extractor: ({ answer }) => { extracted.push(answer); return {}; }, stub(call, base) {
    if (call.role === 'narrator' && ++narration === 2) return { text: '未写完的孤帆残句', stopReason: 'aborted' };
    return base;
  } });
  try {
    const opening = await f.engine.createOpening(f.saveId, { mode: 'curated' });
    await say(f.engine, f.saveId, '头一问。');
    const stopped = await say(f.engine, f.saveId, '中途一问。');
    const last = await say(f.engine, f.saveId, '最后一问。');
    await f.clock.elapse(1_100);
    expect(f.engine.getNode(stopped.nodeId).content).toContain('孤帆残句');
    expect(extracted).toHaveLength(2);
    expect(extracted.join('')).not.toContain('孤帆残句');
    const journal = await f.engine.generateDailySummary(f.saveId);
    expect(journal.sourceNodeIds).toContain(opening.nodeId);
    expect(journal.sourceNodeIds).not.toContain(stopped.nodeId);
    expect(journal.summaryText).not.toContain('孤帆残句');
    await f.engine.compactMemory(f.saveId, { from: opening.nodeId, to: last.nodeId });
    const actual = prompt(compactions(f).at(-1)!);
    expect(actual).toContain(opening.content.slice(0, 12));
    expect(actual).toContain('头一问');
    expect(actual).toContain('最后一问');
    expect(actual).not.toContain('孤帆残句');
  } finally { f.close(); }
});

it.each(['edit', 'hide'] as const)('invalidates facts, episodes, hook events, beats and interior ranges after %s without undoing the ledger', async (action) => {
  let turn = 0;
  const f = c5({ extractor: () => ++turn === 2 ? {
    deltas: [{ op: 'time.advance', shichen: 2 }],
    memory: {
      facts: [{ subject: 'player', predicate: '目睹', object: '过时灯船' }],
      episodes: [{ owner: 'player', text: '过时灯船往事', importance: 8 }],
      summaries: [{ level: 1, text: '过时灯船节拍' }],
      hooks: [{ action: 'open', title: '过时灯船之谜', summary: '过时灯船尚未靠岸' }],
    },
  } : {} });
  try {
    const first = await say(f.engine, f.saveId);
    const middle = await say(f.engine, f.saveId);
    const last = await say(f.engine, f.saveId);
    await f.clock.elapse(1_100);
    expect(recall(f, last.nodeId, ['过时灯船']).summaries).toMatchObject([{ text: '过时灯船节拍' }]);
    await f.engine.compactMemory(f.saveId, { from: first.userNodeId, to: last.nodeId });
    const before = recall(f, last.nodeId, ['过时灯船']);
    for (const kind of ['episodes', 'facts', 'summaries', 'hooks'] as const) expect(before[kind]).toHaveLength(1);
    if (action === 'edit') await f.engine.edit(middle.nodeId, '灯船没有来。');
    else f.engine.hide(middle.nodeId, true);
    const after = recall(f, last.nodeId, ['过时灯船']);
    expect(after).toMatchObject({ episodes: [], facts: [], summaries: [], hooks: [] });
    expect(f.engine.getState(f.saveId).clock.shichen).toBe(2);
    await f.engine.compactMemory(f.saveId, { from: first.userNodeId, to: last.nodeId });
    expect(compactions(f)).toHaveLength(2);
    expect(recall(f, last.nodeId).summaries).toHaveLength(1);
  } finally { f.close(); }
});

it('does not merge a delayed compaction when an interior node was rewritten', async () => {
  const blocked = deferred(), entered = deferred();
  const f = c5({ extractor: () => ({}), async stub(call, base) {
    if (call.role === 'memory_compactor') { entered.resolve(); await blocked.promise; }
    return base;
  } });
  try {
    const first = await say(f.engine, f.saveId), last = await say(f.engine, f.saveId);
    const pending = f.engine.compactMemory(f.saveId, { from: first.userNodeId, to: last.nodeId });
    await entered.promise;
    await f.engine.edit(first.nodeId, '抬手谢过了茶。');
    blocked.resolve();
    await expect(pending).rejects.toMatchObject({ code: 'source_changed' });
    expect(recall(f, last.nodeId).summaries).toEqual([]);
  } finally { blocked.resolve(); f.close(); }
});

it('computes beat coverage on each branch and supersedes a two-node beat on a single-turn compaction', async () => {
  let scene = 0;
  const f = c5({ extractor: () => ({ memory: { summaries: [{ level: 1, text: '单轮节拍' }] } }), stub(call, base) {
    return call.role === 'memory_compactor' ? { json: { summaries: [{ level: 1, text: '新场幕' + ++scene }] } } : base;
  } });
  try {
    const first = await say(f.engine, f.saveId), a = await say(f.engine, f.saveId);
    await f.clock.elapse(1_100);
    const compact = (to: string) => f.engine.compactMemory(f.saveId, { from: first.userNodeId, to });
    const texts = (head: string) => recall(f, head).summaries?.map(({ text }) => text);
    await compact(a.nodeId);
    expect(texts(a.nodeId)).toEqual(['新场幕1']);
    f.engine.switchBranch(f.saveId, first.nodeId);
    const b = await say(f.engine, f.saveId);
    await f.clock.elapse(1_100);
    expect(texts(b.nodeId)).toEqual(['单轮节拍', '单轮节拍']);
    await compact(b.nodeId);
    expect(texts(b.nodeId)).toEqual(['新场幕2']);
    expect(texts(a.nodeId)).toEqual(['新场幕1']);
    f.engine.switchBranch(f.saveId, first.nodeId);
    await compact(first.nodeId);
    expect(texts(first.nodeId)).toEqual(['新场幕3']);
  } finally { f.close(); }
});

it('reaches pure FTS hits behind sibling branches and uses exact two-character name and alias postings', async () => {
  const f = c5({ extractor: () => ({}) });
  try {
    const a = await say(f.engine, f.saveId);
    f.engine.switchBranch(f.saveId, f.root);
    const b = await say(f.engine, f.saveId);
    f.raw((db) => db.transaction(() => {
      const add = db.prepare('INSERT INTO memory_episodes(owner,node_id,season_index,text,importance,created_at) VALUES (?,?,0,?,7,?)');
      add.run('unrelated', b.nodeId, '海市风灯在乙线。', stamp);
      add.run(npcId, b.nodeId, '她自己的记忆。', stamp);
      add.run('兰儿', b.nodeId, '另一个称呼。', stamp);
      for (let i = 0; i < 150; i++) add.run('unrelated', a.nodeId, '海市风灯在甲线。', stamp);
    }));
    const texts = (term: string) => recall(f, b.nodeId, [term]).episodes?.map(({ text }) => text);
    expect(texts('海市风灯')).toEqual(['海市风灯在乙线。']);
    expect(texts('兰舟')).toEqual(['她自己的记忆。']);
    expect(texts('兰儿')).toEqual(['另一个称呼。']);
  } finally { f.close(); }
});
