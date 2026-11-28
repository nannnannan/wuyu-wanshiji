import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assertPurity } from '../apps/server/src/context/layout/index.ts';
import { leaseMs, renewEveryMs } from '../apps/server/src/engine/tasks/index.ts';
import { npcId, stamp } from './helpers.ts';
import { deferred, ferry, grove, say, successful } from './s5-fixture.ts';
import { actorEpisode, actorIds, actorSecret, c5, crossSecret, localSecret, north, prompt, sameRegionSecret, spin } from './c5-fixture.ts';

const minute = 60_000;

describe('C5 restart and single durable task receipt', () => {
  it('deduplicates the same companion task and result by sha256 of role, scope and input hash', async () => {
    const f = c5();
    try {
      const request = { npcId, threadId: 'same', input: '茶叶好些了吗？' };
      const results = await Promise.all([
        f.engine.generateCompanion(f.saveId, request), f.engine.generateCompanion(f.saveId, request),
      ]);
      expect(results[0]).toEqual(results[1]);
      expect(f.calls.filter(({ role }) => role === 'npc_companion')).toHaveLength(1);
      expect(f.engine.listJade(f.saveId, 'same')).toMatchObject([{ id: results[0]!.id, status: 'delivered' }]);
      const task = f.raw((db) => db.get("SELECT role, scope_key, input_hash, idempotency_key, status FROM agent_tasks WHERE role = 'npc_companion'"))!;
      const hash = createHash('sha256').update(JSON.stringify([task.role, task.scope_key, task.input_hash])).digest('hex');
      expect(task).toMatchObject({ status: 'done', idempotency_key: hash });
      expect(f.raw((db) => db.all('SELECT task_id, status FROM proposal_queue'))).toEqual([{ task_id: results[0]!.id, status: 'applied' }]);
      f.restart();
      expect(await f.engine.generateCompanion(f.saveId, request)).toEqual(results[0]);
      expect(f.calls.filter(({ role }) => role === 'npc_companion')).toHaveLength(1);
    } finally { f.close(); }
  });

  it('renews a running lease at 30 seconds, then requeues after expiry on restart using the same task id', async () => {
    const blocked = deferred();
    let attempts = 0;
    const f = c5({ stub: async (call, base) => {
      if (call.role === 'npc_companion' && ++attempts === 1) await blocked.promise;
      return base;
    } });
    try {
      const t0 = f.clock.now();
      const input = { npcId, threadId: 'crash' };
      const old = f.engine.generateCompanion(f.saveId, input);
      void old.catch(() => {});
      await spin();
      const row = () => f.raw((db) => db.get("SELECT id, status, attempts, lease_until_ms FROM agent_tasks WHERE role = 'npc_companion'"))!;
      const id = row().id;
      expect(row()).toMatchObject({ status: 'running', attempts: 1, lease_until_ms: t0 + leaseMs });
      await f.clock.elapse(renewEveryMs);
      expect(row().lease_until_ms).toBe(t0 + renewEveryMs + leaseMs);
      f.restart();
      await expect(old).rejects.toMatchObject({ code: 'task_unavailable' });
      expect(row()).toMatchObject({ id, status: 'running', attempts: 1 });
      f.clock.set(t0 + renewEveryMs + leaseMs + 1);
      f.restart();
      const recovered = await f.engine.generateCompanion(f.saveId, input);
      expect(recovered.id).toBe(id);
      expect(row()).toMatchObject({ id, status: 'done', attempts: 2, lease_until_ms: null });
      blocked.resolve();
      await spin();
      expect(f.engine.listJade(f.saveId, 'crash')).toHaveLength(1);
    } finally { blocked.resolve(); f.close(); }
  });

  it('supersedes an in-flight result when its original head leaves the active path', async () => {
    const blocked = deferred();
    const f = c5({ stub: async (call, base) => {
      if (call.role === 'npc_companion') await blocked.promise;
      return base;
    } });
    try {
      await say(f.engine, f.saveId, '我在渡口坐下。');
      const output = f.engine.generateCompanion(f.saveId, { npcId, threadId: 'old-branch' });
      void output.catch(() => {});
      await spin();
      f.engine.switchBranch(f.saveId, f.root);
      await spin();
      await expect(output).rejects.toMatchObject({ code: 'base_superseded' });
      blocked.resolve();
      await spin();
      expect(f.raw((db) => db.get("SELECT status, error FROM agent_tasks WHERE role = 'npc_companion'")))
        .toEqual({ status: 'superseded', error: 'base_superseded' });
      expect(f.engine.listJade(f.saveId, 'old-branch')).toEqual([]);
    } finally { blocked.resolve(); f.close(); }
  });

  it('uses the same persisted proposal route for selected extraction and scoped memory compaction', async () => {
    const f = c5({ extractor: () => ({ deltas: [{ op: 'time.advance', shichen: 1 }] }) });
    try {
      const { nodeId } = await say(f.engine, f.saveId, '斟茶等一时辰。');
      await f.clock.elapse(minute);
      expect(f.engine.getState(f.saveId).clock.shichen).toBe(1);
      const draft = await f.engine.compactMemory(f.saveId, { from: f.root, to: nodeId });
      expect(draft.summaries).toMatchObject([{ level: 1, text: '这一段在河边候茶。' }]);
      expect(f.raw((db) => db.all(`SELECT t.role, q.status FROM agent_tasks t JOIN proposal_queue q ON q.task_id = t.id
        WHERE t.kind = 'background' ORDER BY q.seq`))).toEqual([
        { role: 'extractor', status: 'applied' }, { role: 'memory_compactor', status: 'applied' },
      ]);
      expect(prompt(f.calls.find(({ role }) => role === 'memory_compactor')!)).toContain('斟茶等一时辰');
      expect(prompt(f.calls.find(({ role }) => role === 'memory_compactor')!)).not.toContain(actorSecret(npcId));
    } finally { f.close(); }
  });

  it('supersedes a completed model output that was never merged when its branch is discarded', async () => {
    const f = c5();
    try {
      const old = await say(f.engine, f.saveId, '甲处短坐。');
      f.raw((db) => {
        db.run(`INSERT INTO agent_tasks(id, role, scope, kind, scope_key, idempotency_key, input_hash, base_head, priority,
          status, input_json, output_json, created_at, updated_at, finished_at_ms)
          VALUES ('waiting','npc_life',?,'background',?,'wait-key','test',?,3,'done','{}','{}',?,?,?)`,
        'actor:' + npcId, 'actor:' + npcId, old.nodeId, stamp, stamp, f.clock.now());
        db.run(`INSERT INTO proposal_queue(task_id,source,scope,ops_json,read_set_json,status,created_at,base_head,base_seq)
          VALUES ('waiting','npc_life',?,'[]','{}','queued',?,?,0)`, 'actor:' + npcId, stamp, old.nodeId);
      });
      f.engine.switchBranch(f.saveId, f.root);
      await spin();
      expect(f.raw((db) => db.get("SELECT status, error FROM agent_tasks WHERE id = 'waiting'")))
        .toEqual({ status: 'superseded', error: 'base_superseded' });
      expect(f.raw((db) => db.get("SELECT status, reason FROM proposal_queue WHERE task_id = 'waiting'")))
        .toEqual({ status: 'rejected', reason: 'base_superseded' });
    } finally { f.close(); }
  });
});

describe('C5 live presence, pacing and independent windows', () => {
  it('runs neither live role without presence and cancels in-flight background work at heartbeat expiry', async () => {
    const blocked = deferred();
    const f = c5({ stub: async (call, base) => {
      if (call.role === 'macro.location' || call.role === 'npc_life') await blocked.promise;
      return base;
    } });
    try {
      await f.clock.elapse(minute * 3);
      expect(f.calls).toHaveLength(0);
      expect(f.raw((db) => db.get("SELECT count(*) AS n FROM agent_tasks WHERE kind = 'background'")?.n)).toBe(0);
      f.engine.beginOnline(f.saveId);
      await spin();
      const backgrounds = f.calls.filter(({ role }) => role === 'npc_life' || role === 'macro.location');
      expect(backgrounds.map(({ role }) => role).sort()).toEqual(['macro.location', 'npc_life']);
      await f.clock.elapse(minute);
      expect(backgrounds.every(({ signal }) => !signal?.aborted)).toBe(true);
      await f.clock.elapse(1);
      expect(backgrounds.every(({ signal }) => signal?.aborted)).toBe(true);
      blocked.resolve();
      await spin();
      expect(f.raw((db) => db.get("SELECT count(*) AS n FROM scope_reports")?.n)).toBe(0);
      expect(f.raw((db) => db.all("SELECT status FROM agent_tasks WHERE kind = 'background'"))).toEqual([
        { status: 'pending' }, { status: 'pending' },
      ]);
      await f.clock.elapse(minute);
      expect(f.calls).toHaveLength(2);
      f.restart();
      await spin();
      expect(f.calls).toHaveLength(2); // Old open rows are not live presence on a restarted process.
      f.engine.beginOnline(f.saveId);
      await spin();
      await f.clock.elapse(10);
      expect(f.calls).toHaveLength(4);
      expect(f.raw((db) => db.all("SELECT status, attempts FROM agent_tasks WHERE kind = 'background'"))).toEqual([
        { status: 'done', attempts: 2 }, { status: 'done', attempts: 2 },
      ]);
    } finally { blocked.resolve(); f.close(); }
  });

  it('sends 20 jobs as 20 self-only windows, reaches exactly the parallel cap and honors a null hourly limit', async () => {
    let running = 0;
    let peak = 0;
    const f = c5({ cast: 20, config: { ambient: { enabled: false }, concurrency: { backgroundMaxParallel: 4 } },
      stub: async (call, base) => {
        if (call.role !== 'npc_life') return base;
        peak = Math.max(peak, ++running);
        await new Promise<void>((resolve) => f.clock.schedule(resolve, 30));
        running--;
        return base;
      } });
    try {
      for (const id of actorIds) f.addEpisode(id);
      f.engine.beginOnline(f.saveId);
      await spin();
      await f.clock.elapse(300);
      const windows = f.calls.filter(({ role }) => role === 'npc_life');
      expect(windows).toHaveLength(20);
      expect(peak).toBe(4);
      expect(new Set(windows.map(({ scope }) => scope))).toEqual(new Set(actorIds.map((id) => 'actor:' + id)));
      for (const call of windows) {
        const id = call.scope!.slice(6);
        const text = prompt(call);
        expect(text).toContain(actorSecret(id));
        expect(text).toContain(actorEpisode(id));
        expect(call.taskId).toBeTruthy();
        for (const other of actorIds.filter((value) => value !== id)) {
          expect(text).not.toContain(actorSecret(other));
          expect(text).not.toContain(actorEpisode(other));
          expect(text).not.toContain('完整人物卡「' + other + '」。');
        }
      }
      const releases = f.raw((db) => db.all("SELECT status, finished_at_ms FROM agent_tasks WHERE role = 'npc_life'"));
      expect(releases.every(({ status, finished_at_ms }) => status === 'done' && typeof finished_at_ms === 'number')).toBe(true);
      f.restart();
      const now = f.clock.now();
      f.clock.set(now + 29 * minute);
      f.engine.beginOnline(f.saveId);
      await spin();
      expect(f.calls.filter(({ role }) => role === 'npc_life')).toHaveLength(20);
      f.clock.set(now + 30 * minute + 300);
      f.engine.beginOnline(f.saveId);
      await spin();
      await f.clock.elapse(300);
      expect(f.calls.filter(({ role }) => role === 'npc_life')).toHaveLength(40);
    } finally { f.close(); }
  });

  it('applies the configured sliding hourly cap and rotates to never-run actors before an older repeat', async () => {
    const f = c5({ cast: 5, config: { ambient: { enabled: false }, npcLife: { globalPerHour: 2, perActorIntervalMin: 1 } } });
    try {
      f.engine.beginOnline(f.saveId);
      await spin();
      await f.clock.elapse(20);
      expect(f.calls).toHaveLength(2);
      const end = f.raw((db) => Number(db.get("SELECT max(finished_at_ms) AS n FROM agent_tasks")?.n));
      f.clock.set(end + 59 * minute);
      f.engine.beginOnline(f.saveId);
      await spin();
      expect(f.calls).toHaveLength(2);
      f.clock.set(end + 60 * minute);
      f.engine.beginOnline(f.saveId);
      await spin();
      await f.clock.elapse(20);
      expect(f.calls).toHaveLength(4);
      expect(new Set(f.calls.map(({ scope }) => scope)).size).toBe(4);
    } finally { f.close(); }
  });

  it('keeps runtime scope labels and personal episodes under the purity guard', () => {
    expect(() => assertPurity({ role: 'npc_life', scope: { kind: 'actor', id: npcId },
      grants: { secret: new Set(['other']), lore: new Set(['other']), episodeOwners: new Set(['other']) },
      parts: [{ projection: 'actor_full_card', refs: [{ kind: 'lore', id: 'other', owner: 'other', access: 'secret' }] },
        { projection: 'actor_memory', refs: [{ kind: 'episode', id: 'episode:other', owner: 'other' }] }],
    })).toThrow('purity_violation');
    expect(() => assertPurity({ role: 'macro.location', scope: { kind: 'location', id: ferry },
      grants: { scope: new Set(['location:' + north]) }, parts: [{ projection: 'last_location_report', refs: [{ kind: 'scope', id: 'location:' + north }] }],
    })).toThrow('purity_violation');
  });
});

describe('C5 local steward', () => {
  it('opens one window per active place in the current region, keeps inner cards local and supplies the newest report to C4', async () => {
    const f = c5({ config: { npcLife: { enabled: false } }, stub(call, base) {
      if (call.role === 'macro.location' && call.scope === 'location:' + ferry) {
        return { json: { digest: '茶棚今天开得早。暗舵绝对密语。', news: [{ text: '兰舟添了一把凳。暗舵绝对密语。' }] } };
      }
      return base;
    } });
    try {
      f.addActivity(grove, 'location');
      f.addActivity(north, 'location');
      f.worldRaw((db) => {
        db.run("INSERT OR IGNORE INTO scopes(id,level,kind,parent,lore_id,region) VALUES (?,2,'location',NULL,?,'dongcang')",
          'location:' + ferry, ferry);
        db.run("INSERT INTO scope_members(scope_id,lore_id,role) VALUES (?,?,'secret_lore')",
          'location:' + ferry, north); // A wrong-region source must not slip through a bad scope mapping.
      });
      f.restart();
      f.raw((db) => db.run("INSERT INTO scope_reports(scope,season_index,source,report_json,created_at) VALUES (?,0,'season',?,'2026-01-01T00:00:00.000Z')",
        'location:' + ferry, JSON.stringify({ digest: '过时旧报告。' })));
      f.engine.beginOnline(f.saveId);
      await spin();
      await f.clock.elapse(10);
      const ambient = f.calls.filter(({ role }) => role === 'macro.location');
      expect(new Set(ambient.map(({ scope }) => scope))).toEqual(new Set(['location:' + ferry, 'location:' + grove]));
      const here = prompt(ambient.find(({ scope }) => scope === 'location:' + ferry)!);
      expect(here).toContain(localSecret);
      expect(here).not.toContain(sameRegionSecret);
      expect(here).not.toContain(crossSecret);
      expect(f.raw((db) => db.all("SELECT scope FROM scope_reports WHERE source = 'ambient' ORDER BY scope")))
        .toEqual([{ scope: 'location:' + ferry }, { scope: 'location:' + grove }]);
      expect(f.raw((db) => db.all('SELECT scope, origin_region, public_text FROM news_ledger')))
        .toEqual(expect.arrayContaining([{ scope: 'local', origin_region: 'dongcang', public_text: '兰舟添了一把凳。' }]));
      await say(f.engine, f.saveId, '我听听渡口的声息。');
      const scene = prompt(f.calls.find(({ role }) => role === 'steward.scene')!);
      expect(scene).toContain('茶棚今天开得早。');
      expect(scene).toContain('兰舟添了一把凳。');
      expect(scene).not.toContain('过时旧报告');
      expect(scene).not.toContain('暗舵绝对密语');
    } finally { f.close(); }
  });

  it('permits the all_active option without combining locations into a window', async () => {
    const f = c5({ config: { npcLife: { enabled: false }, ambient: { scope: 'all_active' } } });
    try {
      f.addActivity(north, 'location', 'S');
      f.addActivity(grove, 'location', 'C');
      f.engine.beginOnline(f.saveId);
      await spin();
      await f.clock.elapse(10);
      const calls = f.calls.filter(({ role }) => role === 'macro.location');
      expect(new Set(calls.map(({ scope }) => scope))).toEqual(new Set(['location:' + ferry, 'location:' + north]));
      expect(prompt(calls.find(({ scope }) => scope === 'location:' + north)!)).not.toContain(localSecret);
      expect(prompt(calls.find(({ scope }) => scope === 'location:' + ferry)!)).not.toContain(crossSecret);
    } finally { f.close(); }
  });
});

it('locks the cast before a real narrator stream and carries released offstage news into the next local scene', async () => {
  const blocked = deferred();
  let started = false;
  const f = c5({ config: { ambient: { enabled: false } }, async stub(call, base) {
    if (call.role === 'narrator' && !started) { started = true; await blocked.promise; }
    if (call.role === 'npc_life') return { json: { log: '无人知晓的心事。', mood: '微澜' } };
    if (call.role === 'tiandao_judge' && prompt(call).includes('前往南坡')) {
      return { json: successful([{ op: 'location.move', target: 'player', to: grove }]) };
    }
    return base;
  } });
  try {
    const run = await f.engine.createTurn(f.saveId, { headNodeId: f.root, input: '我向兰舟讨茶喝。' });
    await spin();
    expect(started).toBe(true);
    expect(f.raw((db) => db.all('SELECT entity_id FROM scene_locks ORDER BY entity_id'))).toEqual([{ entity_id: npcId }, { entity_id: 'player' }]);
    f.engine.beginOnline(f.saveId);
    await spin();
    expect(f.raw((db) => db.get("SELECT status FROM proposal_queue WHERE source = 'npc_life'")?.status)).toBe('deferred');
    expect(f.raw((db) => db.get("SELECT json_extract(state_json,'$.mood') AS mood FROM entities WHERE id = ?", npcId)?.mood)).toBe('澄明');
    blocked.resolve();
    await f.engine.waitForTurn(run.turnId);
    await say(f.engine, f.saveId, '我立下誓约，前往南坡。');
    expect(f.engine.getState(f.saveId).scene.locationId).toBe(grove);
    await spin();
    expect(f.raw((db) => db.get("SELECT json_extract(state_json,'$.mood') AS mood FROM entities WHERE id = ?", npcId)?.mood)).toBe('微澜');
    await say(f.engine, f.saveId, '我在南坡立了一会。');
    const context = prompt(f.calls.filter(({ role }) => role === 'steward.scene').at(-1)!);
    expect(context).toContain('兰舟离场后');
    expect(context).not.toContain('无人知晓的心事');
  } finally { blocked.resolve(); f.close(); }
});
