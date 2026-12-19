import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  CrisisTemplateSchema, DailySummarySchema, PublicCrisisTemplateSchema, YEAR_FLOW,
} from '../packages/shared/src/index.ts';
import type { StoryEngine } from '../apps/server/src/engine/index.ts';
import { createRuntime } from '../apps/server/src/api/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { chooseCrisis } from '../apps/server/src/domain/crises/index.ts';
import { upgradeSaveV7 } from '../apps/server/src/infra/db/index.ts';
import { makeBundle, npcId, privateText, tempDirectory } from './helpers.ts';
import { defaultAnswer, deferred, manualClock, rareItem, s5, say, successful, textResult } from './s5-fixture.ts';
import { runLorePacksCli } from '../apps/server/src/cli/lore-packs.ts';
import { bundle, lab, makeEntry, privateFront, shard } from './fixtures/lore-packs/validation.ts';
import { character, decoded, json, rejected } from './s6-fixture.ts';

function stampFor(e: StoryEngine, id: string, summaryId?: string) {
  const revision = summaryId ? e.listDailySummaries(id).find(s=>s.id===summaryId)?.revision : e.contextManagement(id).revision;
  return { expectedRevision: revision ?? 0, expectedHeadNodeId: e.save(id).activeHead! };
}

async function advance(e: StoryEngine, id: string) {
  const result = await e.advanceYear(id);
  if ('locked' in result) throw new Error(result.reason);
  expect(await e.waitForSeasonJob(id, result.jobId)).toBe('committed');
  expect(e.state(id).clock.year).toBe(result.year);
  return result;
}
const pools = ['periodic', 'irregular'] as const;
const files = pools.map((pool) => JSON.parse(readFileSync(new URL('../content/crisis-pools/' + pool + '.json', import.meta.url), 'utf8')) as unknown[]);
const privateHints = files.flat().map((item) => CrisisTemplateSchema.parse(item).secretHint).filter(Boolean);
const expectPublic = (input: unknown) => {
  const serialized = JSON.stringify(input);
  for (const s of ['secretHint', 'content_secret', privateText, ...privateHints]) expect(serialized).not.toContain(s);
};

describe('V3 annual clock and continuity', () => {
  it('charges the save timezone at 04:00, shares a job between endpoints, and permits ordinary play while locked', async () => {
    const edge = Date.parse('2026-11-27T20:00:00Z');
    const f = s5({ initial: edge - 1, judgement: successful([
      { op: 'time.advance', shichen: 1081 }, { op: 'realm.set', target: 'player', to: 'jindan', phase: 'late' },
      { op: 'realm.set', target: 'player', to: 'yuanying' },
      { op: 'item.add', target: 'player', item: { id: rareItem }, provenance: '获赠' },
      { op: 'obsession.shift', target: 'player', to: '复仇', polarity: 'negative', villainStance: 'hostile', why: '旧债' },
    ]) });
    try {
      const id = f.save(), e = f.engine;
      expect(e.advance(id)).toBe(e.advanceYear(id));
      const first = await advance(e, id);
      expect(first).toMatchObject({ ...YEAR_FLOW, fromYear: 1, year: 2 });
      expect(e.yearStatus(id)).toMatchObject({ lastAdvanceJobId: first.jobId, locked: true, nextUnlockAt: new Date(edge).toISOString() });
      expect(await e.advanceSeason(id)).toMatchObject({ locked: true, year: 2, reason: 'daily_quota' });
      const turn = await say(e, id, '闭关后，我已修至元婴。');
      expect(e.getVerdict(turn.userNodeId)?.dice).toBeNull();
      expect(e.state(id)).toMatchObject({
        clock: { ...YEAR_FLOW, year: 2, seasonIndex: 4, season: 1, solarTerm: 6, shichen: 1 },
        player: { realm: 'yuanying', items: [{ id: rareItem, grade: 'xianqi' }], obsessionPolarity: 'negative', villainStance: 'hostile' },
      });
      expect(e.clockLedger(id)).toHaveLength(1);
      f.clock.set(edge);
      expect(e.yearStatus(id).locked).toBe(false);
      await advance(e, id);
      expect(e.clockLedger(id).map((r) => r.realLocalDay)).toEqual(['2026-11-27','2026-11-28']);
      expect(f.reopen().state(id).player.obsession).toBe('复仇');
      f.raw(id, (db) => {
        expect(upgradeSaveV7(db).schemaVersion).toBe(9);
        expect(db.all('PRAGMA foreign_key_check')).toEqual([]);
        expect(() => db.run('UPDATE world_clock SET year=year+1')).toThrow('ledger');
      });
    } finally { f.cleanup(); }
  });

  it('logs the actual breakthrough instead of an adjacent step and keeps private fields out of public records', async () => {
    const f = s5({ judgement: successful([
      { op: 'realm.set', target: 'player', to: 'jindan', phase: 'late' },
      { op: 'obsession.shift', target: 'player', to: privateText, why: '不可公开' },
      { op: 'relation.step', a: 'player', b: npcId, dir: 1, why: privateText },
    ]) });
    try {
      const id = f.save(), e = f.engine;
      await say(e,id,'兰舟助我突破到金丹后期。');
      expect(e.attempts(id)[0]?.key).toBe('lianqi/early->jindan/late');
      expect(e.state(id).player.realm).toBe('jindan');
      expectPublic([e.state(id), await e.generateDailySummary(id), f.sent.filter((c) => c.profile === 'narrator')]);
    } finally { f.cleanup(); }
  });

  it('keeps a failed year transaction free of partial summaries, crisis events and charges', async () => {
    const f = s5();
    try {
      const id = f.save(), e = f.engine;
      f.raw(id, (db) => db.exec("CREATE TRIGGER stop_v3 BEFORE INSERT ON crisis_events BEGIN SELECT RAISE(ABORT,'fixture'); END"));
      const job = await e.advance(id);
      if ('locked' in job) throw new Error();
      expect(await e.waitForSeasonJob(id, job.jobId)).toBe('failed');
      expect(e.state(id).clock.year).toBe(1);
      expect(e.clockLedger(id)).toEqual([]);
      expect(e.listDailySummaries(id)).toEqual([]);
      expect(e.listChronicle(id)).toEqual([]);
      f.raw(id, (db) => db.exec('DROP TRIGGER stop_v3'));
      await advance(e, id);
      expect(e.listDailySummaries(id)).toHaveLength(1);
      expect(e.listCrises(id).active.filter((c) => c.poolType === 'periodic')).toHaveLength(1);
    } finally { f.cleanup(); }
  });

  it('supports repeated sandbox years, including moving back into a skipped quarter', async () => {
    const f = s5();
    try {
      const id = f.save('sandbox'), e = f.engine;
      await advance(e, id);
      await advance(e, id);
      expect(e.yearStatus(id)).toMatchObject({ year: 3, locked: false });
      expect(e.dial(id, -1).clock).toMatchObject({ year: 2, season: 3, seasonIndex: 7 });
      expect(e.dial(id, -4).clock).toMatchObject({ year: 1, season: 3 });
      expect(e.dial(id, 4).clock).toMatchObject({ year: 2, season: 3 });
      expect(e.listCrises(id).active).toEqual([]);
    } finally { f.cleanup(); }
  });

  it('accepts selected-reply cultivation and time while protecting unknown operations and empty edits', async () => {
    const f = s5({ extractor: () => ({ deltas: [
      { op: 'realm.set', target: 'player', to: 'huashen', phase: 'late' },
      { op: 'time.advance', shichen: 180 }, { op: 'item.add', target: 'player', item: { id: rareItem }, provenance: '遗赠' },
    ] }) });
    try {
      const id = f.save(), e = f.engine;
      const turn = await say(e, id, '[OOC] 改为我闭关后突破到化神，收下天心剑。');
      await f.clock.elapse(1000);
      expect(e.state(id)).toMatchObject({ clock: { dayInSeason: 16 }, player: { realm: 'huashen', items: [{ id: rareItem }] } });
      expect(await e.edit(turn.nodeId, '她收了信。三年后，你已踏入渡劫期。')).toMatchObject({ ok: true });
      await expect(e.edit(turn.nodeId, '   ')).rejects.toMatchObject({ code: 'invalid_text', status: 400 });
      expect(e.state(id).player.realm).toBe('huashen');
    } finally { f.cleanup(); }
  });
});

describe('V3 day archive and narrator inputs', () => {
  it('closes the previous real day on a new turn, records public changes and respects manual edits', async () => {
    const f = s5({ initial: Date.parse('2026-11-27T19:59:00Z'), judgement: successful([
      { op: 'relation.step', a: 'player', b: npcId, dir: 1, why: privateText },
      { op: 'obsession.shift', target: 'player', to: '寻医', polarity: 'positive', why: privateText },
    ]) });
    try {
      const id = f.save(), e = f.engine;
      e.patchCrisisConfig(id, { irregularEnabled: false });
      const turn = await say(e, id, '我要立下誓约。');
      await f.clock.elapse(60_000);
      await say(e, id);
      const [s] = e.listDailySummaries(id);
      expect(s).toMatchObject({ realDayKey: '2026-11-27', gameYear: 1, sourceTurnCount: 1, generationMode: 'deterministic',
        sourceNodeIds: expect.arrayContaining([turn.nodeId, turn.userNodeId]) });
      expect(s!.relationChanges[0]).toContain('兰舟');
      expect(s!.obsessionShifts[0]).toContain('寻医');
      expectPublic(s);
      expect(e.yearStatus(id).year).toBe(1);
      const today = await e.generateDailySummary(id);
      e.patchDailySummary(id, s!.id, { ...stampFor(e,id,s!.id), title: '旧约', summaryText: '桥头托付青玉簪', priority: 0, pinned: true });
      e.patchDailySummary(id, today.id, { ...stampFor(e,id,today.id), summaryText: '未寄出的红笺', priority: 100 });
      const prefs = e.patchContextManagement(id, { ...stampFor(e,id), maxDailySummaries: 1, dailySummaryBudget: 32 });
      expect(prefs.preview.dailySummaries.ids).toEqual([s!.id]);
      const next = await say(e, id);
      const usage = e.inspector(next.turnId)!.contextUsage!.dailySummaries;
      expect(usage.ids).toEqual([s!.id]);
      expect(usage.usedChars).toBeGreaterThan(0);
      expect(usage.usedChars).toBeLessThanOrEqual(32);
      const prompt = () => JSON.stringify(f.sent.findLast((call) => call.profile === 'narrator')!.messages);
      expect(prompt()).toContain('桥头托付青玉簪');
      expect(prompt()).not.toContain('未寄出的红笺');
      e.patchDailySummary(id, s!.id, { ...stampFor(e,id,s!.id), archived: true });
      await say(e, id);
      expect(prompt()).not.toContain('桥头托付青玉簪');
      expect(prompt()).toContain('未寄出的红笺');
      e.patchDailySummary(id, today.id, { ...stampFor(e,id,today.id), includedInContext: false });
      expect(e.contextManagement(id).preview.dailySummaries.usedChars).toBe(0);
      await advance(e, id);
      const reopened = f.reopen();
      expect(reopened.listDailySummaries(id, { status: 'archived' })[0]?.summaryText).toBe('桥头托付青玉簪');
      expect(reopened.listDailySummaries(id, { status: 'muted' })[0]?.summaryText).toBe('未寄出的红笺');
      expect(reopened.contextManagement(id).preferences.dailySummaryBudget).toBe(32);
    } finally { f.cleanup(); }
  });

  it('uses only public material for opt-in model refinement and drops late output after an edit', async () => {
    const hold = deferred(), ready = deferred();
    let mode = 'fail';
    const f = s5({ script: async (call) => {
      if (call.role !== 'memory_compactor') return textResult(defaultAnswer);
      expectPublic(call.messages);
      if (mode === 'fail') throw new Error('offline');
      if (mode === 'late') { ready.resolve(); await hold.promise; }
      return { ...textResult(''), json: { summaryText: '兰舟给归舟在旧渡留灯。' } };
    } });
    try {
      const id = f.save(), e = f.engine;
      await say(e, id);
      expect((await e.generateDailySummary(id, { mode: 'llm' })).generationMode).toBe('deterministic');
      mode = 'ok';
      const s = await e.generateDailySummary(id, { ...stampFor(e,id,e.listDailySummaries(id)[0]!.id), mode: 'llm' });
      expect(s).toMatchObject({ generationMode: 'llm', summaryText: '兰舟给归舟在旧渡留灯。' });
      mode = 'late';
      const pending = e.generateDailySummary(id, { ...stampFor(e,id,s.id), mode: 'llm' });
      await ready.promise;
      e.patchDailySummary(id, s.id, { ...stampFor(e,id,s.id), summaryText: '亲笔记录。' });
      hold.resolve();
      expect(await pending).toMatchObject({ summaryText: '亲笔记录。', generationMode: 'manual' });
    } finally { hold.resolve(); f.cleanup(); }
  });
});

describe('V3 dual crisis pools', () => {
  it('checks both input schemas, content coverage, public projection and private wording', () => {
    const rows = files.flat().map((item) => CrisisTemplateSchema.parse(item));
    const names = new Set(rows.map((item) => item.title));
    expect(names.size).toBe(rows.length);
    expect(new Set(rows.map((item) => item.id)).size).toBe(rows.length);
    const prose = JSON.stringify(rows);
    expect(prose).not.toMatch(/——|似乎|仿佛|宛如|如同|几乎|进行|加以|予以|嘴角微微上扬|眼中闪过|心湖泛起涟漪|投石入湖|像小兽|万念俱灰|一股莫名|感到一阵|意识到自己|不禁|不由得|本条目|玩家可以在此|设计意图/u);
    const publicRows = rows.map(({ secretHint: _, ...rest }) => PublicCrisisTemplateSchema.parse(rest));
    expectPublic(publicRows);
    const flat = (s: string) => s.replace(/[^\p{Script=Han}]/gu, '');
    const shown = flat(JSON.stringify(publicRows));
    for (const s of privateHints) {
      const hint = flat(s!);
      for (let i = 0; i + 8 <= hint.length; i++) expect(shown).not.toContain(hint.slice(i, i + 8));
    }
    for (const [i, pool] of pools.entries()) {
      expect(files[i]!.length).toBeGreaterThanOrEqual(12);
      const entries = files[i]!.map((item) => CrisisTemplateSchema.parse(item));
      expect(entries.every((item) => item.poolType === pool)).toBe(true);
      expect([...new Set(entries.flatMap((item) => item.regions))].sort())
        .toEqual(['beihai', 'dongcang', 'global', 'nanman', 'xihuang', 'zhongtian']);
    }
  });

  it('passes the six lore gates with an isolated public B23 projection of both catalogs', async () => {
    const f = lab();
    try {
      const entries = files.flat().map((input, index) => {
        const t = CrisisTemplateSchema.parse(input);
        const region = t.regions[0]!;
        return makeEntry('B23', index, {
          id: 'macro.' + region + '.preview_' + index, region, title: t.title,
          summary_compact: [...t.omen].slice(0, 110).join(''), content_core: t.eruption,
          group_weight: t.weight, bind_json: { events: ['crisis:' + t.poolType] },
          body_json: { omens: [t.omen], phases: [t.eruption, t.escalation], response: [t.resolutionHooks[0]], aftermath: t.resolutionHooks[1] },
          keys: [{ kind: 'primary', key: t.title }],
          ...(t.secretHint ? { content_secret: t.secretHint, secret_gate: privateFront } : {}),
        });
      });
      const chunks = entries.length <= 45
        ? [shard(1, 'M1', bundle(entries))]
        : [
          shard(1, 'M1', bundle(entries.slice(0, 22))),
          shard(2, 'M1', bundle(entries.slice(22, 45))),
          shard(3, 'M2', bundle(entries.slice(45))),
        ];
      f.build('B23', chunks);
      const report = await runLorePacksCli(['validate','--batch','B23','--json'], f.files);
      if (!('gates' in report)) throw new Error('Missing gate evidence');
      expect(report.issues.filter((row) => row.severity === 'error')).toEqual([]);
      expect(report.gates.map((g) => g.ok)).toEqual([true,true,true,true,true,true]);
    } finally { f.cleanup(); }
  });

  it('applies local and realm eligibility, reproducible weights, cooldown and both random extremes', async () => {
    const f = s5();
    try {
      const e = f.engine, id = f.save();
      const catalog = e.crisisCatalog({ poolType: 'periodic', region: 'dongcang', realm: 'lianqi' });
      const local = catalog.find((item) => item.regions.includes('dongcang'))!;
      const game = e.state(id), state = e.listCrises(id);
      const pick = (entries: typeof catalog) => chooseCrisis(entries, state, game, { poolType: 'periodic' }, 'test');
      expect(pick([{ ...local, regions: ['beihai'] }, { ...local, minRealm: 'jindan' }])).toBe('no_candidate');
      expect(pick(catalog)).toEqual(pick(catalog));
      state.cooldowns.push({ templateId: local.id, untilYear: 99 });
      expect(pick([local])).toBe('no_candidate');
      e.patchCrisisConfig(id, { irregularProbability: 0 });
      const check = { poolType: 'irregular', randomCheck: true } as const;
      expect(e.drawCrisis(id, check).reason).toBe('quiet');
      await say(e, id);
      expect(e.listCrises(id).active).toEqual([]);
      e.patchCrisisConfig(id, { irregularProbability: 1, maxActiveIrregular: 1 });
      await say(e, id);
      const first = e.listCrises(id).active[0]!;
      expect(first).toMatchObject({ poolType: 'irregular', stage: 'erupted' });
      expect(e.drawCrisis(id, check).reason).toBe('at_capacity');
      e.patchCrisis(id, first.id, { stage: 'resolved', response: '众人转往旧渡。' });
      expect(e.listCrises(id).history[0]!.events.at(-1)?.response).toBe('众人转往旧渡。');
      expect(e.listCrises(id).cooldowns.map((c) => c.templateId)).toContain(first.templateId);
      await advance(e, id);
      expect(e.listCrises(id).active.map((item) => item.poolType).sort()).toEqual(['irregular', 'periodic']);
      expect(e.listCrises(id).active.every((item) => item.templateId !== first.templateId)).toBe(true);
    } finally { f.cleanup(); }
  });

  it('advances an existing periodic crisis before filling open slots and persists only its public snapshot', async () => {
    const f = s5();
    try {
      const id = f.save('sandbox'), e = f.engine;
      e.patchCrisisConfig(id, { maxActivePeriodic: 1, irregularEnabled: false });
      await advance(e, id);
      const first = e.listCrises(id).active[0]!;
      expect(first.stage).toBe('latent');
      expect(e.drawCrisis(id, { poolType: 'periodic' }).reason).toBe('at_capacity');
      const turn = await say(e, id);
      const input = f.sent.findLast((call) => call.profile === 'narrator')!.messages;
      expect(JSON.stringify(input)).toContain(first.publicText);
      expect(e.inspector(turn.turnId)!.contextUsage?.crises.ids).toEqual([first.id]);
      expectPublic(input);
      await advance(e, id);
      expect(e.listCrises(id).active[0]).toMatchObject({ id: first.id, stage: 'erupted' });
      await advance(e, id);
      expect(e.listCrises(id).active[0]).toMatchObject({ id: first.id, stage: 'escalating' });
      await advance(e, id);
      const restored = f.reopen(), after = restored.listCrises(id);
      expect(after.history[0]!.events.map(({ stage }) => stage)).toEqual(['latent', 'erupted', 'escalating', 'subsided']);
      expect(after.active[0]!.templateId).not.toBe(first.templateId);
      const notes = restored.listDailySummaries(id).flatMap((s) => s.crisisNotes);
      expect(notes.some((s) => s.includes(first.title))).toBe(true);
      expect(restored.listChronicle(id).filter((row) => row.title.startsWith(first.title))).toHaveLength(4);
      expectPublic([after, restored.listChronicle(id), notes, f.raw(id, (db) => db.all('SELECT * FROM save_crises'))]);
    } finally { f.cleanup(); }
  });

  it('hides sibling summaries, crisis records and cooldowns after a branch switch', async () => {
    const f = s5();
    try {
      const id = f.save(), e = f.engine, root = e.save(id).activeHead!;
      e.patchCrisisConfig(id, { irregularEnabled: false });
      const turn = await say(e, id);
      const crisis = e.drawCrisis(id, { poolType: 'periodic', seed: 'branch' }).crisis!;
      e.patchCrisis(id, crisis.id, { stage: 'resolved' });
      const daily = await e.generateDailySummary(id);
      e.switchBranch(id, root);
      expect(e.listDailySummaries(id)).toEqual([]);
      expect(e.listDailySummaries(id, { branchId: turn.nodeId })).toEqual([daily]);
      expect(() => e.patchDailySummary(id, daily.id, { ...stampFor(e,id,daily.id), pinned: true })).toThrow();
      expect(e.listCrises(id)).toMatchObject({ active: [], history: [], cooldowns: [] });
      expect(e.listChronicle(id)).toEqual([]);
      expect(e.drawCrisis(id, { poolType: 'periodic', seed: 'branch' }).crisis?.templateId).toBe(crisis.templateId);
    } finally { f.cleanup(); }
  });
});

it('serves the complete V3 API over the local HTTP stack and merges public B23 entries', async () => {
  const temp = tempDirectory();
  const file = join(temp.path, 'world_master.db');
  const bundle = makeBundle();
  bundle.entries.push({ id: 'event.testing.tide', title: '潮水翻岸', category: 'event_tianmo', region: 'dongcang',
    content_core: '旧渡旁竖着河堤新刻的水尺。', summary_compact: '入夏汛期水位上涨，河堤危急。',
    body_json: { omens: ['水尺没顶'], phases: ['河堤开裂', '两岸停航'], response: ['修复堤坝'], aftermath: '洪峰渐退' },
    content_secret: privateText, secret_gate: { flags: ['tide'] }, bind_json: { events: ['crisis:periodic'] },
    keys: [{ kind: 'primary', key: '洪峰' }] });
  seedWorldMaster(file, bundle);
  const fetch = vi.fn(async () => { throw new Error('offline'); });
  const clock = manualClock();
  const rt = createRuntime({ dataDirectory: temp.path, dev: true, fetch, clock, timeZone: 'Asia/Shanghai' });
  try {
    const { app, engine } = rt;
    const { saveId } = await decoded(await app.request('/api/saves', json('POST', {
      name: '春水', mode: 'sandbox', character: { ...character, obsessionPolarity: 'neutral' },
    })), 'POST /api/saves');
    const base = '/api/saves/' + saveId;
    const send = (path: string, method = 'GET', body?: unknown) => app.request(base + path, body ? json(method, body) : { method });
    const catalog = await decoded(await app.request('/api/crises/catalog?poolType=periodic&region=dongcang&realm=lianqi'), 'GET /api/crises/catalog');
    expect(catalog.find((t) => t.id === 'event.testing.tide')).toMatchObject({ eruption: '河堤开裂', escalation: '两岸停航' });
    expectPublic(catalog);
    expect(catalog.every((t) => t.poolType === 'periodic' && t.regions.some((r) => r === 'dongcang' || r === 'global'))).toBe(true);
    await rejected(await app.request('/api/crises/catalog?realm=xxxx'), 400, 'INVALID_REQUEST');
    const config = await decoded(await send('/crises/config', 'PATCH', { irregularEnabled: false }), 'PATCH /api/saves/:id/crises/config');
    expect(config.irregularEnabled).toBe(false);
    await rejected(await send('/crises/config', 'PATCH', { irregularProbability: 1.2 }), 400, 'INVALID_REQUEST');
    const drawn = await decoded(await send('/crises/draw', 'POST', { poolType: 'periodic', seed: 'test' }), 'POST /api/saves/:id/crises/draw');
    const key = '/crises/' + drawn.crisis!.id;
    await rejected(await send(key, 'PATCH', { stage: 'escalating' }), 409, 'CONFLICT');
    const change = await decoded(await send(key, 'PATCH', { stage: 'erupted' }), 'PATCH /api/saves/:id/crises/:crisisId');
    expect((await decoded(await send('/crises'), 'GET /api/saves/:id/crises')).active[0]).toEqual(change);
    const day = await decoded(await send('/daily-summaries', 'POST'), 'POST /api/saves/:id/daily-summaries');
    expect(day.crisisNotes).toHaveLength(2);
    const again = await decoded(await send('/daily-summaries/generate', 'POST', { ...stampFor(engine,saveId,day.id), realDayKey: day.realDayKey }), 'POST /api/saves/:id/daily-summaries/generate');
    expect(again.id).toBe(day.id);
    const entry = '/daily-summaries/' + day.id;
    const edited = await decoded(await send(entry, 'PATCH', { ...stampFor(engine,saveId,day.id), title: '雨季', pinned: true, priority: 97 }), 'PATCH /api/saves/:id/daily-summaries/:summaryId');
    expect(DailySummarySchema.parse(edited)).toMatchObject({ pinned: true, title: '雨季', editedByUser: true });
    await rejected(await send(entry, 'PATCH', { ...stampFor(engine,saveId,day.id), summaryText: '   ' }), 400, 'INVALID_REQUEST');
    expect(await decoded(await send('/daily-summaries?status=pinned'), 'GET /api/saves/:id/daily-summaries')).toEqual([edited]);
    expectPublic([drawn, change, day, edited]);
    const manage = await decoded(await send('/context-management', 'PATCH', { ...stampFor(engine,saveId), dailySummaryBudget: 25, crisisBudget: 0 }), 'PATCH /api/saves/:id/context-management');
    expect(manage.preview.dailySummaries.usedChars).toBeLessThanOrEqual(25);
    expect(manage.preview.crises.ids).toEqual([]);
    expect(await decoded(await send('/context-management'), 'GET /api/saves/:id/context-management')).toEqual(manage);
    const deletion = stampFor(engine,saveId,day.id);
    await decoded(await send(entry, 'DELETE', deletion), 'DELETE /api/saves/:id/daily-summaries/:summaryId');
    expect(engine.listDailySummaries(saveId)).toEqual([]);
    await rejected(await send(entry, 'DELETE', deletion), 409, 'CONFLICT');
    const accepted = await decoded(await send('/year/advance', 'POST'), 'POST /api/saves/:id/year/advance');
    if ('locked' in accepted) throw new Error();
    expect(await engine.waitForSeasonJob(saveId, accepted.jobId)).toBe('committed');
    expect(await decoded(await send('/year/status'), 'GET /api/saves/:id/year/status')).toMatchObject({ ...YEAR_FLOW, year: 2 });
    expect((await decoded(await send('/sandbox/dial', 'POST', { years: -1 }), 'POST /api/saves/:id/sandbox/dial')).clock.year).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
  } finally { rt.close(); temp.cleanup(); }
});

it('keeps a manual offline summary local even when model-based extraction is scheduled', async () => {
  const f = s5();
  try {
    const id = f.save(), e = f.engine;
    await say(e, id);
    const count = f.sent.length;
    expect((await e.generateDailySummary(id)).summaryText).toContain('茶盏');
    expect(f.sent).toHaveLength(count);
    e.patchContextManagement(id, { ...stampFor(e,id), dailySummariesEnabled: false, autoSummaries: false });
    expect(e.contextManagement(id).preview.dailySummaries.ids).toEqual([]);
    await advance(e, id);
    expect(e.listDailySummaries(id)).toHaveLength(1);
  } finally { f.cleanup(); }
});
