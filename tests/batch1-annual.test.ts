import { describe, expect, it } from 'vitest';
import { readMemory } from '../apps/server/src/domain/memory/index.ts';
import { readTreePath } from '../apps/server/src/domain/tree/index.ts';
import { readLocalConfig, writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import { RouterError } from '../apps/server/src/infra/router/index.ts';
import { actor, c6, messageText } from './c6-fixture.ts';
import { deferred, grove, s5, say, settle } from './s5-fixture.ts';

describe('年度快照与旧年结算', () => {
  it.each([0, 100, 799])('回复后 %i ms 跨年会等待已选回复提取，且只执行一次', async delay => {
    let extracted = 0;
    const gate = deferred();
    const f = s5({ async extractor() {
      extracted++;
      await gate.promise;
      return { deltas: [{ op: 'location.move', target: 'player', to: grove }] };
    } });
    try {
      const id = f.save(), e = f.engine, response = await say(e, id);
      await f.clock.elapse(delay);
      expect(extracted).toBe(0);
      const pending = e.advanceYear(id);
      await settle();
      expect(extracted).toBe(1);
      expect(e.getNode(response.nodeId).sealed).toBe(false);
      expect(f.raw(id, db => db.get('SELECT id FROM sim_jobs'))).toBeUndefined();
      gate.resolve();
      const job = await pending;
      if ('locked' in job) throw new Error(job.reason);
      expect(await e.waitForSeasonJob(id, job.jobId)).toBe('committed');
      expect(e.state(id).player.locationId).toBe(grove);
      expect(f.raw(id, db => db.get('SELECT status FROM response_effects WHERE node_id=?', response.nodeId)?.status)).toBe('applied');
      await f.clock.elapse(1200);
      expect(extracted).toBe(1);
      await say(e, id);
      expect(await e.advanceYear(id)).toMatchObject({ reason: 'daily_quota' });
      expect(extracted).toBe(1);
    } finally { gate.resolve(); f.cleanup(); }
  });

  it('旧版插件拒绝非法操作时保留原提取时钟，通过后使用收束后的快照', async () => {
    let reject = true, extracted = 0;
    const f = s5({
      extractor: () => { extracted++; return { deltas: [{ op: 'location.move', target: 'player', to: grove }] }; },
      seasonPlugin: { steps: [{ id: 'review', run: ({ snapshot }) => reject
        ? { deltas: [{ op: 'time.advance', shichen: 1 }] }
        : { chronicle: [{ title: '抵达', text: '到访' + snapshot.state.player.locationId }] } }] },
    });
    try {
      const id = f.save(), e = f.engine;
      await say(e, id);
      const job = await e.advanceYear(id);
      if ('locked' in job) throw new Error(job.reason);
      expect(await e.waitForSeasonJob(id, job.jobId)).toBe('failed');
      expect(extracted).toBe(0);
      expect(e.clockLedger(id)).toEqual([]);
      reject = false;
      await f.clock.elapse(800);
      expect(extracted).toBe(1);
      await say(e, id);
      const other = await e.advanceYear(id);
      if ('locked' in other) throw new Error(other.reason);
      expect(await e.waitForSeasonJob(id, other.jobId)).toBe('committed');
      expect(extracted).toBe(2);
      expect(e.listChronicle(id).find(c => c.jobId === other.jobId)?.text).toContain(grove);
    } finally { f.cleanup(); }
  });

  it('按结算节点筛选年报后再取 32 条，旧版无绑定行仍可见', async () => {
    let line = '甲';
    const f = s5({ seasonPlugin: { steps: [{ id: 'report', run: () => ({
      chronicle: Array.from({ length: line === '甲' ? 32 : 1 }, (_, i) => ({ title: '天下', text: line + '线年报' + i })),
    }) }] } });
    try {
      const id = f.save('sandbox'), e = f.engine;
      const advance = async () => {
        const job = await e.advanceYear(id);
        if ('locked' in job) throw new Error(job.reason);
        expect(await e.waitForSeasonJob(id, job.jobId)).toBe('committed');
        return job.jobId;
      };
      const a = await advance();
      const binding = f.raw(id, db => db.get(`SELECT c.close_node_id,j.from_head,n.parent_id FROM chronicle c
        JOIN sim_jobs j ON c.job_id=j.id JOIN nodes n ON n.id=c.close_node_id WHERE j.id=?`, a));
      expect(binding?.close_node_id).toBeTruthy();
      expect(binding?.parent_id).toBe(binding?.from_head);
      e.dial(id, -4);
      expect(e.listChronicle(id).filter(c => c.jobId === a)).toEqual([]);
      line = '乙';
      const b = await advance();
      const head = e.getSave(id).activeHead!;
      const rows = f.raw(id, db => {
        db.run("INSERT INTO chronicle(season_index,scope,title,text,created_at) VALUES (0,'world','旧卷','兼容旧行',?)",
          new Date(f.clock.now()).toISOString());
        return readMemory(db, readTreePath(db, head), 4).chronicle;
      });
      expect(rows?.map(c => c.text)).toEqual(['乙线年报0', '兼容旧行']);
      expect(e.listChronicle(id).filter(c => c.jobId).map(c => c.jobId)).toEqual([b]);
    } finally { f.cleanup(); }
  });

  it('远方人物独立取得自己的旧记忆，天道和史官仅收到公开经历', async () => {
    const f = c6({ count: 6 });
    try {
      const node = await say(f.engine, f.save, '只告诉自己一个私密的打算。');
      const personal = '曾在北海约好等十年再见。';
      f.raw(db => {
        const insert = db.prepare('INSERT INTO memory_episodes(owner,node_id,season_index,text,importance,created_at) VALUES (?,?,0,?,?,?)');
        const stamp = new Date(f.clock.now()).toISOString();
        insert.run(actor(5), node.nodeId, personal, 1, stamp);
        for (let i = 0; i < 20; i++) insert.run('player', node.nodeId, '只在现场知道的往事' + i, 10, stamp);
      });
      f.calls.length = 0;
      expect(await f.wait(await f.start())).toBe('committed');
      const own = f.calls.find(c => c.role === 'actor.npc' && c.scope === 'actor:' + actor(5))!;
      expect(messageText(own)).toContain(personal);
      const others = f.calls.filter(c => c !== own && (c.role.startsWith('macro.') || c.role === 'actor.npc' || c.role === 'chronicle.historian'));
      for (const c of others) {
        expect(messageText(c)).not.toContain(personal);
        expect(messageText(c)).not.toContain('只在现场知道的往事');
        expect(messageText(c)).not.toContain('私密的打算');
      }
      for (const role of ['macro.tiandao', 'chronicle.historian']) {
        expect(others.filter(c => c.role === role).map(messageText).join('')).toContain('本年有 1 回已确认的经历');
      }
    } finally { f.cleanup(); }
  });

  it('400 条大事按 8K 窗口截取，降级原因同时出现在事件和重启后的回执里', async () => {
    const f = c6({ count: 2, use(call) {
      if (call.role === 'actor.npc') throw new RouterError('param', { hint: 'context_window_exceeded' });
      if (call.role === 'chronicle.historian') throw new Error('不能把这段底层报错交给前端');
      return undefined;
    } });
    try {
      const master = openWritableDb(f.worldFile);
      try {
        const insert = master.prepare(`INSERT INTO lore_entries(id,category,title,region,summary_compact,content_core,schema_version,updated_at)
          VALUES (?,'event_tianmo',?,'dongcang','河畔的灯火忽然接连熄灭。',?,1,?)`);
        master.transaction(() => {
          for (let i = 0; i < 400; i++) insert.run('event.batch1.' + i, '本地大事' + i, '潮声'.repeat(300), new Date(f.clock.now()).toISOString());
        });
      } finally { master.close(); }
      const config = readLocalConfig(f.configFile);
      config.context.roles['macro.tiandao'] = { windowTokens: 8000, maxOutputTokens: 1000 };
      writeLocalConfig(config, f.configFile);
      f.reopen();
      let warnings: string[] | undefined;
      f.engine.subscribeEvents(event => {
        if (event.event === 'job_progress' && event.data.status === 'committed') warnings = event.data.warnings;
      });
      expect(await f.wait(await f.start())).toBe('committed');
      const request = messageText(f.calls.find(c => c.role === 'macro.tiandao')!);
      expect(request).toContain('本地大事');
      expect([...request].length).toBeLessThanOrEqual(7000);
      expect(warnings?.join('')).toContain('人物本年行动（输入超窗）');
      expect(warnings?.join('')).toContain('天机录史官');
      expect(warnings?.join('')).not.toContain('底层报错');
      f.reopen();
      expect(f.engine.yearStatus(f.save).lastAdvanceWarnings).toEqual(warnings);
    } finally { f.cleanup(); }
  });

  it('同一剧情节点修订正文会令失败任务丢弃旧计划与已完成步骤', async () => {
    let fail = true;
    const f = c6({ count: 2, use(call) {
      if (call.role === 'council.world' && fail) throw new RouterError('parse');
      return undefined;
    } });
    try {
      const node = await say(f.engine, f.save);
      const job = await f.start();
      expect(await f.wait(job)).toBe('failed');
      const fingerprint = () => f.raw(db => db.get('SELECT input_fingerprint FROM sim_jobs WHERE id=?', job)?.input_fingerprint);
      const before = fingerprint();
      expect(before).toMatch(/^[a-f0-9]{64}$/u);
      await f.engine.edit(node.nodeId, '渡口的茶摊今天休息。');
      expect(f.engine.getSave(f.save).activeHead).toBe(node.nodeId);
      f.calls.length = 0;
      fail = false;
      expect(await f.start()).toBe(job);
      expect(await f.wait(job)).toBe('committed');
      expect(fingerprint()).not.toBe(before);
      expect(f.calls.some(c => c.role === 'macro.tiandao')).toBe(true);
    } finally { f.cleanup(); }
  });
});
