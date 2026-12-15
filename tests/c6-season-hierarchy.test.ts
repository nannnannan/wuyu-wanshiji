import { setImmediate, setTimeout } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import { ActorPlanSchema, ClaimSchema, ClusterRulingSchema, RegionDigestSchema, ScopeDirectiveSchema, ScopeReportSchema,
  WorldDigestSchema } from '../packages/shared/src/index.ts';
import type { Claim, ScopeDirective } from '../packages/shared/src/index.ts';
import { readNews } from '../apps/server/src/domain/world/index.ts';
import { assertPurity, PurityViolation } from '../apps/server/src/context/layout/index.ts';
import { SeasonGraphSchema } from '../apps/server/src/engine/contracts/index.ts';
import { readLocalConfig, writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { RouterError } from '../apps/server/src/infra/router/index.ts';
import type { ModelCall } from '../apps/server/src/infra/router/index.ts';
import { actor, areas, c6, chooseFirst, defaultAnswer, faction, highItem, innerActor, innerFaction, innerLoc,
  jsonAnswer, loc, messageText, proposal, report, section, stackableItem, uniqueItem } from './c6-fixture.ts';
import { deferred, textResult } from './s5-fixture.ts';

type Fixture = ReturnType<typeof c6>;
const cast = (n: number) => 'actor:' + actor(n);
const listing = (f: Fixture, role: ModelCall['role']) => f.calls.filter((x) => x.role === role);
const sent = (f: Fixture, role: ModelCall['role'], scope: string) => listing(f, role).find((call) => call.scope === scope)!;
function graph(f: Fixture, jobId: string) {
  return SeasonGraphSchema.parse(JSON.parse(String(f.raw((db) => db.get('SELECT plan_json FROM sim_jobs WHERE id = ?', jobId)?.plan_json))));
}
const jobPlan = (f: Fixture, jobId: string) => f.raw((db) => db.get('SELECT plan_json FROM sim_jobs WHERE id = ?', jobId)?.plan_json);
async function next(f: Fixture) {
  const job = await f.start();
  expect(await f.wait(job), JSON.stringify(f.raw((db) => db.all("SELECT step, attempts, status FROM sim_steps WHERE status <> 'done'"))))
    .toBe('committed');
  return job;
}
const directive = (from: string, to: string, season: number, text: string, constraints: string[] = []): ScopeDirective => ({
  from, to, season, signals: [{ kind: 'policy', text, refs: [] }], constraints,
});
const matches = (f: Fixture, pattern: RegExp) => f.raw((db) => db.all('SELECT step, attempts, status FROM sim_steps ORDER BY step'))
  .filter(({ step }) => pattern.test(String(step)));
const stepOutput = (f: Fixture, id: string) => JSON.parse(String(f.raw((db) => db.get('SELECT output_json FROM sim_steps WHERE step = ?', id)?.output_json)));

describe('C6 quarterly hierarchy on the normal game engine', () => {
  it('persists 8 L1, 12 active locations, 7 active factions, 40 active actors and ten separate archives', async () => {
    const f = c6();
    try {
      const job = await next(f);
      const plan = graph(f, job);
      expect(plan.steps.filter(({ id }) => id.startsWith('L0.'))).toHaveLength(1);
      expect(plan.steps.filter(({ id }) => id.startsWith('L1.'))).toHaveLength(8);
      expect(plan.steps.filter(({ id }) => id.startsWith('L2.location.'))).toHaveLength(12);
      expect(plan.steps.filter(({ id }) => id.startsWith('L2.faction.'))).toHaveLength(7);
      expect(plan.steps.filter(({ id }) => id.startsWith('L3.actor.'))).toHaveLength(40);
      expect(plan.steps.filter(({ id }) => /^L4\.(region|subregion)\./u.test(id))).toHaveLength(8);
      expect(plan.steps.filter(({ id }) => id === 'L4.world')).toHaveLength(1);
      expect(plan.steps.filter(({ id }) => id.startsWith('L5.history.'))).toHaveLength(10);
      expect(listing(f, 'macro.region').map(({ scope }) => scope).sort()).toEqual([...areas].sort());
      expect(listing(f, 'macro.faction').map(({ scope }) => scope)).toContain('faction:' + faction(6)); // Memberless cross-region sect.
      expect(listing(f, 'actor.npc')).toHaveLength(40);
      expect(f.raw((db) => db.get("SELECT tier, season_index FROM activity_scores WHERE entity_id = ?", actor(40))))
        .toEqual({ tier: 'C', season_index: 0 });
      const quiet = f.raw((db) => db.get("SELECT report_json FROM scope_reports WHERE scope = ? AND source = 'season'", cast(40)));
      expect(ActorPlanSchema.parse(JSON.parse(String(quiet?.report_json)))).toMatchObject({ intent: '安稳度日', claims: [] });
      expect(f.engine.listChronicle(f.save).filter((c) => c.jobId !== null).map(({ scope }) => scope).sort()).toEqual(['world', 'personal', ...areas].sort());
    } finally { f.cleanup(); }
  });

  it('opens forty one-person windows and never lets a second personal secret into any model input', async () => {
    const f = c6();
    try {
      await next(f);
      const privateTags = Array.from({ length: 41 }, (_, i) => innerActor(actor(i)));
      for (const call of f.calls) {
        const hit = privateTags.filter((tag) => messageText(call).includes(tag));
        if (call.role === 'actor.npc') expect(hit).toEqual([innerActor(call.scope!.slice(6))]);
        else expect(hit).toEqual([]);
      }
      expect(new Set(listing(f, 'actor.npc').map(({ scope }) => scope)).size).toBe(40);
      const r = sent(f, 'macro.region', 'region:dongcang');
      expect(messageText(r)).toContain(innerLoc(loc(0)));
      expect(messageText(r)).not.toContain(innerLoc(loc(2)));
      expect(messageText(r)).not.toContain(innerFaction(faction(1)));
      const s = sent(f, 'macro.faction', 'faction:' + faction(0));
      expect(messageText(s)).toContain(innerFaction(faction(0)));
      expect(messageText(s)).not.toContain(innerFaction(faction(2)));
      const l = sent(f, 'macro.location', 'location:' + loc(0));
      expect(messageText(l)).toContain(innerLoc(loc(0)));
      expect(messageText(l)).not.toContain(innerLoc(loc(1)));
      for (const h of listing(f, 'chronicle.historian')) expect(messageText(h)).not.toContain('只属此地的底页');
    } finally { f.cleanup(); }
  });

  it('lets an actor run immediately after its own place and faction, with a different place still waiting', async () => {
    const locClear = deferred(), factionClear = deferred(), distantClear = deferred(), actorStarted = deferred();
    const f = c6({ use: async (call) => {
      if (call.role === 'macro.location' && call.scope === 'location:' + loc(0)) await locClear.promise;
      if (call.role === 'macro.faction' && call.scope === 'faction:' + faction(0)) await factionClear.promise;
      if (call.role === 'macro.location' && call.scope === 'location:' + loc(11)) await distantClear.promise;
      if (call.role === 'actor.npc' && call.scope === cast(0)) actorStarted.resolve();
      return defaultAnswer(call);
    } });
    try {
      const id = await f.start();
      await vi.waitFor(() => expect(sent(f, 'macro.location', 'location:' + loc(11))).toBeTruthy());
      expect(sent(f, 'actor.npc', cast(0))).toBeUndefined();
      locClear.resolve();
      await setImmediate();
      expect(sent(f, 'actor.npc', cast(0))).toBeUndefined();
      factionClear.resolve();
      await actorStarted.promise;
      expect(matches(f, /^L2\.location\.loc\.c6\.11$/u)).toEqual([{ step: 'L2.location.' + loc(11), attempts: 1, status: 'running' }]);
      distantClear.resolve();
      expect(await f.wait(id)).toBe('committed');
    } finally { locClear.resolve(); factionClear.resolve(); distantClear.resolve(); f.cleanup(); }
  });

  it('activates a named dormant L2 before releasing its B-tier actor and resumes the stored graph without rescanning', async () => {
    const pause = deferred(), reached = deferred();
    let hold = true;
    const f = c6({ use: async (call) => {
      if (call.role === 'macro.region' && call.scope === 'region:dongcang') {
        return jsonAnswer(report(call, { directives: [directive(call.scope, 'location:' + loc(12), 0, '请预备灯会'),
          directive(call.scope, 'faction:' + faction(7), 0, '照看山门灯会')] }));
      }
      if (call.role === 'macro.faction' && call.scope === 'faction:' + faction(7) && hold) {
        reached.resolve();
        await pause.promise;
      }
      return defaultAnswer(call);
    } });
    try {
      f.raw((db) => db.run("INSERT INTO activity_scores VALUES (?, 'actor', 1, 'B', 0)", actor(40)));
      const id = await f.start();
      await reached.promise;
      const plan = jobPlan(f, id);
      const actorNode = graph(f, id).steps.find(({ id }) => id === 'L3.actor.' + actor(40))!;
      expect(actorNode.dependsOn).toEqual(expect.arrayContaining(['L2.location.' + loc(12), 'L2.faction.' + faction(7)]));
      expect(sent(f, 'actor.npc', cast(40))).toBeUndefined();
      await vi.waitFor(() => expect(matches(f, /^L2\.location\.loc\.c6\.12$/u)[0]?.status).toBe('done'));
      const waitOld = f.wait(id);
      f.reopen();
      hold = false;
      pause.resolve();
      expect(await waitOld).toBe('abandoned');
      const config = readLocalConfig(f.configFile);
      writeLocalConfig({ ...config, world: { actorTierFloor: 'A', regionScopes: ['region:beihai'] } }, f.configFile);
      f.raw((db) => db.run("UPDATE activity_scores SET tier = 'C' WHERE entity_id = ?", actor(40)));
      expect(await f.start()).toBe(id);
      expect(await f.wait(id)).toBe('committed');
      expect(jobPlan(f, id)).toEqual(plan);
      expect(listing(f, 'macro.tiandao')).toHaveLength(1);
      expect(listing(f, 'macro.location').filter(({ scope }) => scope === 'location:' + loc(12))).toHaveLength(1);
      expect(listing(f, 'macro.faction').filter(({ scope }) => scope === 'faction:' + faction(7))).toHaveLength(2);
      expect(sent(f, 'actor.npc', cast(40))).toBeTruthy();
    } finally { pause.resolve(); f.cleanup(); }
  });

  it('uses strict envelopes, strips echoed private material, and retrieves only each scope’s own prior report', async () => {
    expect(ScopeDirectiveSchema.safeParse({ ...directive('heaven', 'region:dongcang', 0, '海潮'), privateCard: 'x' }).success).toBe(false);
    expect(ScopeReportSchema.safeParse({ scope: 'heaven', season: 0, digest: '摘要', claims: [], window: [] }).success).toBe(false);
    expect(ClaimSchema.safeParse({ ...proposal('x', { op: 'flag.set', key: 'test', value: true }), confidence: 1.1 }).success).toBe(false);
    expect(ClusterRulingSchema.safeParse({ accepted: [], raw: [] }).success).toBe(false);
    expect(RegionDigestSchema.safeParse({ digest: '摘要', claims: [] }).success).toBe(false);
    expect(WorldDigestSchema.safeParse({ digest: '摘要', actors: [] }).success).toBe(false);
    const f = c6({ use: (call) => {
      if (call.role !== 'macro.location' || call.scope !== 'location:' + loc(0)) return;
      const base = report(call);
      return jsonAnswer({ ...base, digest: '本地摘要-S' + base.season, directives: [
        directive(call.scope, cast(0), base.season, innerLoc(loc(0))),
        directive(call.scope, cast(0), base.season, '本季请在渡头照看灯火'),
        directive(call.scope, cast(1), base.season, '禁止给别处人物发指令'),
      ] });
    } });
    try {
      const first = await next(f);
      const rows = f.raw((db) => db.all('SELECT from_scope, to_scope, directive_json FROM scope_directives WHERE job_id = ?', first));
      expect(rows.map(({ from_scope, to_scope }) => [from_scope, to_scope])).toEqual([['location:' + loc(0), cast(0)]]);
      expect(ScopeDirectiveSchema.parse(JSON.parse(String(rows[0]?.directive_json))).signals.map(({ text }) => text))
        .toEqual(['本季请在渡头照看灯火']);
      expect(messageText(sent(f, 'actor.npc', cast(0)))).toContain('本季请在渡头照看灯火');
      expect(messageText(sent(f, 'actor.npc', cast(0)))).not.toContain(innerLoc(loc(0)));
      expect(messageText(sent(f, 'actor.npc', cast(1)))).not.toContain('禁止给别处人物发指令');
      f.calls.length = 0;
      f.clock.set(f.clock.now() + 86_400_000);
      await next(f);
      const follow = sent(f, 'actor.npc', cast(0));
      expect(section<{ intent: string }>(follow, 'actor_previous_plan').intent).toBe('人物专属计划-0-' + cast(0));
      expect(messageText(follow)).not.toContain('人物专属计划-0-' + cast(1));
      const home = sent(f, 'macro.location', 'location:' + loc(0));
      expect(section<{ digest: string }>(home, 'last_location_report').digest).toBe('本地摘要-S0');
      expect(f.raw((db) => db.all("SELECT season_index FROM scope_reports WHERE scope = ? AND source = 'season' ORDER BY season_index", cast(0))))
        .toEqual([{ season_index: 0 }, { season_index: 4 }]);
    } finally { f.cleanup(); }
  });

  it('arbitrates real same-area and cross-area disputes, folds commutative resources, and skips AI for priority decisions', async () => {
    const f = c6({ use: (call) => {
      if (call.role === 'macro.tiandao') return jsonAnswer(report(call, { directives: [
        directive('heaven', 'region:dongcang', 0, '渡口不挂新旗', ['freeze:flag:scope.' + loc(0) + '.keep']),
      ] }));
      if (call.role === 'macro.region' && call.scope === 'region:dongcang') return jsonAnswer(report(call, { claims: [
        proposal('regional-note', { op: 'overlay.set', loreId: loc(0), field: 'content_note', value: '域定稿' }),
      ] }));
      if (call.role === 'macro.location' && call.scope === 'location:' + loc(0)) return jsonAnswer(report(call, { claims: [
        proposal('local-note', { op: 'overlay.set', loreId: loc(0), field: 'content_note', value: '地旧稿' }),
        proposal('blocked-by-heaven', { op: 'flag.set', key: 'scope.' + loc(0) + '.keep', value: false }),
      ] }));
      if (call.role === 'macro.faction' && [faction(0), faction(1)].includes(call.scope!.slice(8))) return jsonAnswer(report(call, { claims: [
        proposal('land', { op: 'overlay.set', loreId: loc(2), field: 'faction_id', value: call.scope!.slice(8) }),
      ] }));
      if (call.role === 'actor.npc' && [cast(0), cast(1)].includes(call.scope!)) {
        const id = call.scope!.slice(6);
        const claims: Claim[] = [proposal('only-jade', { op: 'item.add', target: id, item: { id: uniqueItem, count: 1 }, provenance: '旧匣' })];
        for (let i = 0; i < 3; i++) claims.push(proposal('relation-' + i, { op: 'relation.step', a: actor(i % 2), b: actor(1 - i % 2), dir: 1, why: '相助' }));
        if (id === actor(0)) claims.push(
          proposal('ordinary-sand-a', { op: 'item.add', target: id, item: { id: stackableItem, count: 3 }, provenance: '河堤' }),
          proposal('ordinary-sand-b', { op: 'item.add', target: id, item: { id: stackableItem, count: 2 }, provenance: '筛沙' }),
          proposal('too-rare', { op: 'item.add', target: id, item: { id: highItem, count: 1 }, provenance: '高阶' }, { atomicGroup: 'no-half-credit' }),
          proposal('rejected-with-rare', { op: 'flag.set', key: 'life.' + id + '.unsafe', value: true }, { atomicGroup: 'no-half-credit' }),
          proposal('cannot-shove', { op: 'location.move', target: actor(1), to: loc(2) }),
        );
        return jsonAnswer(report(call, { claims }));
      }
      return;
    } });
    try {
      const job = await next(f);
      const clusters = f.raw((db) => db.all('SELECT scope, claim_ids_json, resolution, ruling_json FROM season_clusters WHERE job_id = ?', job));
      expect(clusters).toHaveLength(3);
      expect(clusters.map(({ scope, resolution }) => [scope, resolution])).toEqual(expect.arrayContaining([
        ['region:dongcang', 'council'], ['heaven', 'council'], ['region:dongcang', 'deterministic'],
      ]));
      expect(listing(f, 'council.cluster')).toHaveLength(2);
      const dispute = listing(f, 'council.cluster').find(({ scope }) => scope!.startsWith('region:dongcang/'))!;
      const actual = section<{ claims: Claim[] }>(dispute, 'cluster_claims_and_reasons');
      expect(actual.claims.map(({ keys }) => keys)).toEqual(Array.from({ length: 2 }, () => ['item:' + uniqueItem + ':owner']));
      expect(messageText(dispute)).not.toContain(innerFaction(faction(1)));
      expect(messageText(dispute)).not.toContain(innerActor(actor(0)));
      const blocked = stepOutput(f, 'L4.prepare').arbitration.rejected;
      expect(blocked).toEqual(expect.arrayContaining([
        { id: 'location:' + loc(0) + '/blocked-by-heaven', reason: 'tiandao_constraint' },
        { id: cast(0) + '/cannot-shove', reason: 'scope_or_source_forbidden' },
      ]));
      const relation = f.raw((db) => db.all("SELECT payload_json FROM state_deltas WHERE op = 'relation.step'"));
      expect(relation.map(({ payload_json }) => JSON.parse(String(payload_json)).dir)).toEqual([1, 1]);
      expect(f.raw((db) => db.get('SELECT stage FROM relationships WHERE a = ? AND b = ?', actor(0), actor(1))?.stage)).toBe('friendly');
      const items = f.raw((db) => db.all("SELECT state_json FROM entities WHERE id IN (?, ?)", actor(0), actor(1)))
        .flatMap(({ state_json }) => JSON.parse(String(state_json)).items as { id: string; count: number }[]);
      expect(items.find(({ id }) => id === highItem)?.count).toBe(1);
      expect(items.filter(({ id }) => id === uniqueItem)).toHaveLength(1);
      expect(items.find(({ id }) => id === stackableItem)?.count).toBe(5);
      expect(f.raw((db) => db.get("SELECT value FROM world_overlay WHERE lore_id = ? AND field = 'content_note'", loc(0))?.value)).toBe('域定稿');
      const world = sent(f, 'council.world', 'heaven');
      expect(section<{ id: string }[]>(world, 'cross_region_cluster_rulings')).toHaveLength(1);
      expect(messageText(world)).not.toContain('only-jade');
      expect(messageText(world)).not.toContain('夹具可核实的提案');
    } finally { f.cleanup(); }
  });

  it('keeps the general council input sublinear when the population grows from 40 to 200', async () => {
    const measure = async (count: number) => {
      const f = c6({ count, quiet: 0, use(call) {
        if (call.role === 'actor.npc') return jsonAnswer(report(call, {
          claims: [proposal('raw-actor-id', { op: 'flag.set', key: 'life.' + call.scope!.slice(6) + '.large', value: true },
            { rationale: 'RAW-L3-SENTINEL-' + call.scope })],
        }));
        if (call.role === 'council.region') return jsonAnswer({
          digest: '本域大势稳定。' + JSON.stringify(section<unknown>(call, 'region_l1_l3_digests')),
        });
        return;
      } });
      try {
        await next(f);
        expect(listing(f, 'actor.npc')).toHaveLength(count);
        const world = sent(f, 'council.world', 'heaven');
        const wire = messageText(world);
        expect(wire.match(/^region_digests$/gmu)).toHaveLength(8);
        expect(wire).toContain('cross_region_cluster_rulings');
        expect(wire).toContain('fact_ledger');
        expect(wire).not.toMatch(/RAW-L3-SENTINEL|raw-actor-id|actor_previous_plan|cluster_claims_and_reasons|heaven_report/u);
        return wire.length;
      } finally { f.cleanup(); }
    };
    const small = await measure(40), large = await measure(200);
    console.info('[C6 world council] actors 40 → 200, prompt chars ' + small + ' → ' + large);
    expect((large - small) / small).toBeLessThan((200 / 40 - 1) * 0.1);
  });

  it.each([64, 3])('obeys seasonMaxParallel=%s even when all actor calls are ready', async (cap) => {
    let active = 0, peak = 0, open = false;
    const reached = deferred(), release = deferred();
    const f = c6({ count: 100, quiet: 0, concurrency: cap, use: async (call) => {
      peak = Math.max(peak, ++active);
      if (active === cap) reached.resolve();
      try {
        if (call.role === 'actor.npc' && !open) await release.promise;
        else await setImmediate();
        return defaultAnswer(call);
      } finally { active--; }
    } });
    try {
      const job = await f.start();
      await Promise.race([reached.promise, setTimeout(2200).then(() => { throw new Error('configured peak was never reached'); })]);
      expect(peak).toBe(cap);
      open = true;
      release.resolve();
      expect(await f.wait(job)).toBe('committed');
      expect(peak).toBe(cap);
    } finally { open = true; release.resolve(); f.cleanup(); }
  });

  it('falls back after actor and cluster retries, fails a broken world council, then resumes only the world and downstream', async () => {
    let worldBroken = true;
    const f = c6({ use: (call) => {
      if (call.role === 'actor.npc' && call.scope === cast(0)) throw new RouterError('parse');
      if (call.role === 'actor.npc' && [cast(1), cast(12)].includes(call.scope!)) return jsonAnswer(report(call, { claims: [
        proposal('race', { op: 'item.add', target: call.scope!.slice(6), item: { id: uniqueItem, count: 1 }, provenance: '旧藏' }),
      ] }));
      if (call.role === 'council.cluster') throw new RouterError('parse');
      if (call.role === 'council.world' && worldBroken) throw new RouterError('parse');
      return;
    } });
    try {
      const job = await f.start();
      expect(await f.wait(job)).toBe('failed');
      expect(matches(f, /^L3\.actor\.npc\.c6\.000$/u)).toEqual([{ step: 'L3.actor.' + actor(0), attempts: 2, status: 'done' }]);
      expect(stepOutput(f, 'L3.actor.' + actor(0)).report).toMatchObject({ intent: '安稳度日', claims: [] });
      const cluster = f.raw((db) => db.get('SELECT cluster_id, resolution, ruling_json FROM season_clusters'));
      expect(cluster).toMatchObject({ resolution: 'deterministic' });
      expect(listing(f, 'council.cluster')).toHaveLength(2);
      expect(listing(f, 'council.world')).toHaveLength(2);
      expect(f.engine.getState(f.save).clock.seasonIndex).toBe(0);
      expect(f.engine.listChronicle(f.save)).toEqual([]);
      const before = jobPlan(f, job);
      f.calls.length = 0;
      f.reopen();
      worldBroken = false;
      expect(await f.start()).toBe(job);
      expect(await f.wait(job)).toBe('committed');
      expect(jobPlan(f, job)).toEqual(before);
      expect(f.raw((db) => db.get('SELECT cluster_id, resolution, ruling_json FROM season_clusters'))).toEqual(cluster);
      expect(f.calls.map(({ role }) => role).sort()).toEqual(['council.world', ...Array.from({ length: 10 }, () => 'chronicle.historian')].sort());
      expect(matches(f, /^L4\.world$/u)).toEqual([{ step: 'L4.world', attempts: 3, status: 'done' }]);
    } finally { f.cleanup(); }
  });

  it('writes news with information delay and generates each archive and seasonal jade in its own window', async () => {
    const eastNews = '渡口清早有河灯。', westNews = '西荒深处新开茶市。';
    const f = c6({ use: (call) => {
      if (call.role === 'macro.region' && call.scope === 'region:xihuang') return jsonAnswer(report(call, { news: [{ text: westNews, scope: 'regional' }] }));
      if (call.role === 'macro.region' && call.scope === 'region:dongcang') return jsonAnswer(report(call, { news: [{ text: eastNews, scope: 'local' }] }));
      if (call.role === 'actor.npc' && call.scope === cast(0)) return jsonAnswer(report(call, {
        jadeSeeds: [{ sender: actor(0), gist: '问候友人' }],
        claims: [proposal('go', { op: 'location.move', target: actor(0), to: loc(1) })],
      }));
      if (call.role === 'chronicle.historian' && call.scope === 'personal') throw new RouterError('parse');
      return;
    } });
    try {
      const head = f.engine.getSave(f.save).activeHead!;
      f.raw((db) => db.run('INSERT INTO scene_locks(entity_id, scene_epoch, head_at_lock, locked_at) VALUES (?, 1, ?, ?)', actor(0), head,
        new Date(f.clock.now()).toISOString()));
      await next(f);
      expect(f.raw((db) => db.all('SELECT entity_id FROM scene_locks'))).toEqual([]);
      expect(f.raw((db) => db.get('SELECT json_extract(state_json, ?) AS place FROM entities WHERE id = ?', '$.locationId', actor(0))?.place))
        .toBe(loc(1));
      const observation = { region: 'dongcang', realmRank: 0, ids: ['player'] };
      const path = new Set([head]);
      expect(f.raw((db) => readNews(db, 1, path).at(observation).map(({ text }) => text))).toEqual([eastNews]);
      expect(f.raw((db) => readNews(db, 2, path).at(observation).map(({ text }) => text))).toEqual(expect.arrayContaining([eastNews, westNews]));
      expect(listing(f, 'npc_companion').map(({ scope }) => scope)).toEqual([cast(0)]);
      const jade = sent(f, 'npc_companion', cast(0));
      expect(messageText(jade)).toContain(innerActor(actor(0)));
      expect(messageText(jade)).toContain(eastNews);
      expect(messageText(jade)).not.toContain(westNews);
      expect(f.engine.listJade(f.save)).toMatchObject([{ sender: actor(0), seasonIndex: 4, status: 'queued' }]);
      f.engine.beginOnline(f.save);
      expect(f.engine.listJade(f.save)).toMatchObject([{ sender: actor(0), status: 'delivered' }]);
      const history = f.engine.listChronicle(f.save).filter((c) => c.jobId !== null);
      expect(history).toHaveLength(10);
      expect(history.find(({ scope }) => scope === 'personal')?.text).toContain(eastNews);
      for (const call of listing(f, 'chronicle.historian')) expect(messageText(call)).not.toContain(westNews);
    } finally { f.cleanup(); }
  });

  it('commits more than 512 operations in one transaction, rolls all chunks back on late failure, and resumes checkpoints', async () => {
    const f = c6({ use: (call) => {
      if (call.role === 'actor.npc') return jsonAnswer(report(call, { claims: Array.from({ length: 14 }, (_, i) => proposal('flag-' + i,
        { op: 'flag.set', key: 'life.' + call.scope!.slice(6) + '.k' + i, value: true })) }));
      return;
    } });
    try {
      const root = f.engine.getSave(f.save).activeHead!;
      f.raw((db) => {
        db.exec("CREATE TRIGGER c6_fixture_late_write BEFORE INSERT ON state_deltas WHEN NEW.seq = 525 BEGIN SELECT RAISE(ABORT, 'c6 fixture abort'); END");
        db.run('INSERT INTO scene_locks(entity_id, scene_epoch, head_at_lock, locked_at) VALUES (?, 1, ?, ?)', actor(0), root,
          new Date(f.clock.now()).toISOString());
      });
      const id = await f.start();
      expect(await f.wait(id)).toBe('failed');
      expect(f.raw((db) => db.get('SELECT count(*) AS count FROM state_deltas')?.count)).toBe(0);
      expect(f.raw((db) => db.get('SELECT entity_id FROM scene_locks')?.entity_id)).toBe(actor(0));
      expect(f.engine.listChronicle(f.save)).toEqual([]);
      expect(f.engine.clockLedger(f.save)).toEqual([]);
      f.raw((db) => db.exec('DROP TRIGGER c6_fixture_late_write'));
      f.calls.length = 0;
      expect(await f.start()).toBe(id);
      expect(await f.wait(id)).toBe('committed');
      expect(f.calls).toEqual([]);
      expect(f.raw((db) => db.get('SELECT count(*) AS count FROM state_deltas')?.count)).toBe(560);
      expect(f.raw((db) => db.get('SELECT count(*) AS count FROM scene_locks')?.count)).toBe(0);
      expect(f.engine.listChronicle(f.save).filter((c) => c.jobId !== null)).toHaveLength(10);
    } finally { f.cleanup(); }
  });

  it('requires the world’s explicit confirmation for a regional life ending and rejects an entire vetoed actor group', async () => {
    const f = c6({ use: (call) => {
      if (call.role === 'macro.region' && call.scope === 'region:dongcang') return jsonAnswer(report(call, { claims: [
        proposal('end', { op: 'life.end', target: actor(1), cause: 'lifespan' }),
        proposal('pace', { op: 'realm.set', target: actor(0), to: 'lianqi', phase: 'middle' }),
      ] }));
      if (call.role === 'actor.npc' && call.scope === cast(0)) return jsonAnswer(report(call, { claims: [
        proposal('move', { op: 'location.move', target: actor(0), to: loc(1) }, { atomicGroup: 'same' }),
        proposal('signal', { op: 'flag.set', key: 'life.' + actor(0) + '.move', value: true }, { atomicGroup: 'same' }),
      ] }));
      if (call.role === 'council.world') return jsonAnswer({ digest: '依凭事实，缓行另候。',
        vetoes: [{ claimId: cast(0) + '/move', reason: '时机未到' }], facts: [
          { subject: actor(1), predicate: 'season.confirmed', object: 'region:dongcang/end' },
          { subject: actor(1), predicate: 'season.confirmed', object: 'region:dongcang/pace' }, // Wrong subject.
        ] });
      return;
    } });
    try {
      await next(f);
      const deltas = f.raw((db) => db.all('SELECT op, payload_json FROM state_deltas'));
      expect(deltas.map(({ op, payload_json }) => [op, JSON.parse(String(payload_json))]))
        .toEqual([['life.end', { op: 'life.end', cause: 'lifespan', target: actor(1) }]]);
      expect(f.raw((db) => db.get("SELECT json_extract(state_json, '$.alive') AS alive FROM entities WHERE id = ?", actor(1))?.alive)).toBe(0);
      expect(messageText(sent(f, 'council.world', 'heaven'))).toContain('region:dongcang/end');
    } finally { f.cleanup(); }
  });

  it('rejects a second actor’s private reference even if the caller accidentally grants it', () => {
    const own = actor(0), other = actor(1);
    const window = {
      role: 'actor.npc', scope: { kind: 'actor', id: own }, grants: {
        lore: new Set([own, other]), secret: new Set([own, other]), actorLoreId: own,
      },
      parts: [own, other].map((id) => ({ projection: 'actor_full_card', refs: [{
        kind: 'lore' as const, access: 'secret' as const, id, owner: own,
      }] })),
    } as const;
    expect(() => assertPurity(window, { production: false })).toThrow(PurityViolation);
    const note = vi.fn();
    expect(assertPurity(window, { production: true, onViolation: note })).toEqual([window.parts[0]]);
    expect(note).toHaveBeenCalledWith(expect.objectContaining({ code: 'purity_violation', refs: ['lore:' + other] }));
  });

  it('activates a place for this season’s arriving event and opens C-tier actors only when requested', async () => {
    const f = c6({ floor: 'C' });
    try {
      f.raw((db) => db.run("INSERT INTO news_ledger(id, season_index, origin_scope, origin_region, scope, importance, public_text, lore_ref, created_at) VALUES (?, 0, ?, 'xihuang', 'local', 'B', '风灯已至。', ?, ?)",
        'event-fixture', 'location:' + loc(13), loc(13), new Date(f.clock.now()).toISOString()));
      const job = await next(f);
      expect(graph(f, job).steps.map(({ id }) => id)).toEqual(expect.arrayContaining(['L3.actor.' + actor(40), 'L2.location.' + loc(13)]));
      expect(messageText(sent(f, 'macro.location', 'location:' + loc(13)))).toContain('风灯已至。');
      expect(messageText(sent(f, 'actor.npc', cast(40)))).toContain(innerActor(actor(40)));
    } finally { f.cleanup(); }
  });
});
