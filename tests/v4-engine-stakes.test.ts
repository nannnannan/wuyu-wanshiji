import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AGENT_ROLES, CURATED_STARTER_LOCATIONS, OPENING_REGIONS_META, PATH_TENDENCY_OPTIONS,
  PRESET_CATALOG, SAMPLE_OBSESSIONS,
} from '../packages/shared/src/index.ts';
import { ROLE_PROMPTS } from '../apps/server/src/context/profiles/index.ts';
import { chooseCrisis } from '../apps/server/src/domain/crises/index.ts';
import { FEATURED_HEROINE_CATALOG } from '../apps/server/src/domain/opening/index.ts';
import {
  migrateSave, openWritableDb, upgradeSaveV2, upgradeSaveV3, upgradeSaveV4, upgradeSaveV5,
  upgradeSaveV6, upgradeSaveV7, upgradeSaveV8, upgradeSaveV9,
} from '../apps/server/src/infra/db/index.ts';
import { stamp } from './helpers.ts';
import { defaultAnswer, diceSave, npcId, s5, say, successful, textResult } from './s5-fixture.ts';

const duel = { kind: 'duel', subject: 'player', key: npcId } as const;

describe('V4 · mechanical stakes, dark bonds, rupture, and anti-whitewash calibration', () => {
  it('allows foreground judge NPC life.end on duel/karma, removes dead NPC from scene, persists across reopen, and logs in daily summary', async () => {
    const f = s5({
      saveName: diceSave(duel, true),
      judgement: successful([{ op: 'life.end', target: npcId, cause: 'battle' }]),
    });
    try {
      const id = f.save(), e = f.engine;
      expect(e.state(id).scene.npcIds).toContain(npcId);
      const turn = await say(e, id, '我和兰舟斗法。');
      expect(e.inspector(turn.turnId)?.stateWrites?.[0]).toEqual({ source: 'judge', status: 'accepted' });
      expect(e.state(id).scene.npcIds).not.toContain(npcId);
      expect(f.raw(id, (db) => JSON.parse(String(db.get('SELECT state_json FROM entities WHERE id = ?', npcId)?.state_json))).alive).toBe(false);
      expect(f.raw(id, (db) => db.get("SELECT value, source FROM world_overlay WHERE lore_id = ? AND field = 'alive'", npcId)))
        .toEqual({ value: 'false', source: 'judge' });
      const reopened = f.reopen();
      expect(reopened.state(id).scene.npcIds).not.toContain(npcId);
      await say(reopened, id, '我打听兰舟的下落。');
      const nextNarrator = f.sent.findLast((c) => c.profile === 'narrator');
      expect(JSON.stringify(nextNarrator?.messages)).toContain('已故，不得作为活人在场');
      const day = await reopened.generateDailySummary(id);
      expect(day.summaryText).toContain('兰舟殒命');
      expect(day.summaryText).not.toContain('此世终了');
    } finally { f.cleanup(); }
  });

  it('allows dark consequence bonds (cost/blood_feud/betrayal) on a lost duel while still blocking reward bonds', async () => {
    const defeat = (deltas: unknown[]) => ({ verdict: 'reject', reason: '斗法落败。', guidance: '写出败局重创与反目。', deltas });
    const f = s5({
      saveName: diceSave(duel, false),
      judgement: defeat([
        { op: 'bond.add', bond: { a: 'player', b: npcId, kind: 'cost', summary: '败战左臂经脉震裂。' } },
        { op: 'bond.add', bond: { a: 'player', b: npcId, kind: 'blood_feud', summary: '就此结下死仇。' } },
        { op: 'relation.step', a: 'player', b: npcId, dir: -1, rupture: true, why: '死斗反目' },
      ]),
    });
    const blocked = s5({
      saveName: diceSave(duel, false),
      judgement: defeat([
        { op: 'bond.add', bond: { a: 'player', b: npcId, kind: 'rescue', summary: '败中反获护道之恩。' } },
      ]),
    });
    try {
      const id = f.save(), e = f.engine;
      const turn = await say(e, id, '我和兰舟斗法。');
      expect(e.inspector(turn.turnId)?.stateWrites?.[0]).toEqual({ source: 'judge', status: 'accepted' });
      expect(f.raw(id, (db) => db.all('SELECT kind FROM immutable_bonds ORDER BY id').map((r) => String(r.kind))))
        .toEqual(['cost', 'blood_feud']);
      expect(e.state(id).relations.find((r) => r.a === npcId || r.b === npcId)?.stage).toBe('rival');

      const badId = blocked.save();
      const badTurn = await say(blocked.engine, badId, '我和兰舟斗法。');
      expect(blocked.engine.inspector(badTurn.turnId)?.stateWrites?.[0]).toEqual({
        source: 'judge', status: 'rejected', reason: 'dice_does_not_allow_reward',
      });
    } finally { f.cleanup(); blocked.cleanup(); }
  });

  it('still blocks foreground judge NPC life.end on non-lethal intents like time_skip', async () => {
    const f = s5({
      judgement: successful([{ op: 'life.end', target: npcId, cause: 'battle' }]),
    });
    try {
      const id = f.save(), e = f.engine;
      const turn = await say(e, id, '三年后我再来旧渡。');
      expect(e.inspector(turn.turnId)?.stateWrites?.[0]).toEqual({
        source: 'judge', status: 'rejected', reason: 'npc_life_end_forbidden',
      });
      expect(e.state(id).scene.npcIds).toContain(npcId);
    } finally { f.cleanup(); }
  });

  it('syncs overlay.set(alive=false) with entity liveness and scene departure across replay', async () => {
    const f = s5({
      seasonPlugin: {
        steps: [{
          id: 'overlay-death',
          run: () => ({ deltas: [{ op: 'overlay.set', loreId: npcId, field: 'alive', value: 'false' }] }),
        }],
      },
    });
    try {
      const id = f.save(), e = f.engine;
      expect(e.state(id).scene.npcIds).toContain(npcId);
      const job = await e.advance(id);
      if ('locked' in job) throw new Error(job.reason);
      expect(await e.waitForSeasonJob(id, job.jobId)).toBe('committed');
      expect(e.state(id).scene.npcIds).not.toContain(npcId);
      expect(f.raw(id, (db) => JSON.parse(String(db.get('SELECT state_json FROM entities WHERE id = ?', npcId)?.state_json))).alive).toBe(false);
      expect(f.reopen().state(id).scene.npcIds).not.toContain(npcId);
    } finally { f.cleanup(); }
  });

  it('supports dark irreversible bonds (betrayal/blood_feud/cost) and relation.step rupture to rival/nemesis while blocking extractor rupture', async () => {
    let phase = 0;
    const f = s5({
      script: (call, route) => {
        if (call.role === 'tiandao_judge') {
          phase++;
          const json = phase === 1
            ? {
              verdict: 'allow', reason: '背刺夺物。', guidance: '写出当场反目。',
              deltas: [
                { op: 'relation.step', a: 'player', b: npcId, dir: -1, rupture: true, why: '背后捅刀' },
                { op: 'bond.add', bond: { a: 'player', b: npcId, kind: 'betrayal', summary: '旧渡雨夜背后暗算夺剑。' } },
                { op: 'bond.add', bond: { a: 'player', b: npcId, kind: 'cost', summary: '左臂经脉震裂留下旧伤。' } },
              ],
            }
            : {
              verdict: 'allow', reason: '血仇升级。', guidance: '结成不死不休死敌。',
              deltas: [
                { op: 'relation.step', a: 'player', b: npcId, dir: -1, rupture: true, why: '再下杀手' },
                { op: 'bond.add', bond: { a: 'player', b: npcId, kind: 'blood_feud', summary: '立誓不死不休。' } },
              ],
            };
          return { ...textResult(JSON.stringify(json)), json };
        }
        if (call.output.type === 'json') {
          const json = { intent: 'daily', confidence: 0.66, spans: [] };
          return { ...textResult(JSON.stringify(json)), json };
        }
        route?.onEvent?.({ type: 'text', delta: defaultAnswer });
        return textResult(defaultAnswer);
      },
      extractor: () => ({
        deltas: [{ op: 'relation.step', a: 'player', b: npcId, dir: -1, rupture: true, why: '抽取越权决裂' }],
      }),
    });
    try {
      const id = f.save(), e = f.engine;
      const bondKinds = () => f.raw(id, (db) => db.all('SELECT kind FROM immutable_bonds ORDER BY id').map((r) => String(r.kind)));
      await say(e, id, '我要立下誓约与兰舟当场决裂。');
      expect(e.state(id).relations.find((r) => r.a === npcId || r.b === npcId)?.stage).toBe('rival');
      expect(bondKinds()).toEqual(['betrayal', 'cost']);

      await say(e, id, '我要立下誓约与兰舟结成血仇。');
      expect(e.state(id).relations.find((r) => r.a === npcId || r.b === npcId)?.stage).toBe('nemesis');
      expect(bondKinds()).toEqual(['betrayal', 'cost', 'blood_feud']);

      // Extractor attempting rupture is rejected cleanly
      const bad = await say(e, id, '路过茶摊。');
      await f.clock.elapse(60_000);
      expect(e.inspector(bad.turnId)?.stateWrites?.some((w) => w.source === 'extractor' && w.reason === 'rupture_source_forbidden')).toBe(true);

      // Reopen verifies SQLite persistence without schema bump
      const reopened = f.reopen();
      expect(reopened.state(id).relations.find((r) => r.a === npcId || r.b === npcId)?.stage).toBe('nemesis');
      expect(bondKinds()).toEqual(['betrayal', 'cost', 'blood_feud']);
      const day = await reopened.generateDailySummary(id);
      expect(day.relationChanges.some((line) => line.includes('决裂成敌'))).toBe(true);
    } finally { f.cleanup(); }
  });

  it('idempotently upgrades an existing V9 save containing sealed bonds without losing rows or immutability triggers', () => {
    const db = openWritableDb(':memory:');
    try {
      migrateSave(db, { mode: 'formal', createdAt: stamp, tz: 'UTC' });
      upgradeSaveV2(db, stamp);
      upgradeSaveV3(db, stamp);
      upgradeSaveV4(db, stamp);
      upgradeSaveV5(db, stamp);
      upgradeSaveV6(db, stamp);
      upgradeSaveV7(db, stamp);
      upgradeSaveV8(db, stamp);
      db.run(
        "INSERT INTO immutable_bonds(id, a, b, kind, summary, season_index, life_no, source_node, sealed) VALUES (1, 'npc.a', 'player', 'vow', '旧誓。', 0, 1, NULL, 1)",
      );
      expect(upgradeSaveV9(db, stamp).schemaVersion).toBe(9);
      expect(upgradeSaveV9(db, stamp).schemaVersion).toBe(9);
      expect(db.get('SELECT kind, sealed FROM immutable_bonds WHERE id = 1')).toEqual({ kind: 'vow', sealed: 1 });
      expect(() => db.run('DELETE FROM immutable_bonds WHERE id = 1')).toThrow('sealed bond cannot be deleted');
      expect(() => db.run("UPDATE immutable_bonds SET summary = '改写' WHERE id = 1")).toThrow('sealed bond cannot be changed');
      db.run(
        "INSERT INTO immutable_bonds(id, a, b, kind, summary, season_index, life_no, source_node, sealed) VALUES (2, 'npc.a', 'player', 'blood_feud', '血仇。', 1, 1, NULL, 0)",
      );
      db.run("INSERT INTO relationships(a, b, stage, affinity_hidden, notes) VALUES ('npc.a', 'player', 'nemesis', -90, '死敌')");
      expect(db.get("SELECT stage FROM relationships WHERE a = 'npc.a'")).toEqual({ stage: 'nemesis' });
      expect(db.all('PRAGMA foreign_key_check')).toEqual([]);
    } finally { db.close(); }
  });

  it('surfaces active local crises to tiandao_judge and injects villainStance into narrator state', async () => {
    const f = s5({
      judgement: successful([
        { op: 'obsession.shift', target: 'player', to: '夺脉称尊', polarity: 'negative', villainStance: 'hostile', why: '立意掠夺' },
        { op: 'obsession.shift', target: npcId, to: '借刀杀人', polarity: 'negative', villainStance: 'latent', why: '暗中布局' },
      ]),
    });
    try {
      const id = f.save(), e = f.engine;
      e.patchCrisisConfig(id, { irregularEnabled: false });
      const drawn = e.drawCrisis(id, { poolType: 'periodic', seed: 'v4-judge-crisis' }).crisis!;
      await say(e, id, '我要立下誓约夺脉称尊。');
      await say(e, id, '我和兰舟斗法。');
      const judgeCall = f.sent.findLast((c) => c.profile === 'tiandao_judge');
      const narratorCall = f.sent.findLast((c) => c.profile === 'narrator');
      expect(JSON.stringify(judgeCall?.messages)).toContain(drawn.title);
      expect(JSON.stringify(narratorCall?.messages)).toContain('反派立场：敌对');
      expect(JSON.stringify(narratorCall?.messages)).toContain('反派立场：潜伏');
    } finally { f.cleanup(); }
  });

  it('aligns chooseCrisis with pathTendency and obsessionPolarity (including neutral/negative)', () => {
    const f = s5();
    try {
      const id = f.save(), e = f.engine;
      const baseGame = e.state(id);
      const state = e.listCrises(id);
      const a = {
        id: 't-mo-neg', title: '魔劫', category: '魔道', poolType: 'periodic' as const,
        regions: ['dongcang' as const], minRealm: 'lianqi' as const, maxRealm: 'zhenxian' as const,
        weight: 10, cooldownYears: 3, villainNpcIds: [], factionIds: [],
        omen: '黑雾压城。', eruption: '血战起。', escalation: '城破。', resolutionHooks: ['反攻', '余烬'],
        triggers: { path: 'mo' as const, polarity: 'negative' as const, multiplier: 1000 },
      };
      const b = { ...a, id: 't-plain', title: '常事', triggers: undefined };
      const picked = chooseCrisis([b, a], state, {
        ...baseGame,
        player: { ...baseGame.player, path: 'undecided', pathTendency: 'mo', obsessionPolarity: 'negative' },
      }, { poolType: 'periodic' }, 'v4-polarity-seed');
      expect(typeof picked === 'object' && picked.id).toBe('t-mo-neg');
    } finally { f.cleanup(); }
  });

  it('keeps ZERO em-dashes across V4 prompts, Z1 core, pace table, presets, and opening catalog copy', () => {
    const z1 = readFileSync(new URL('../content/z1-core.md', import.meta.url), 'utf8');
    const pace = readFileSync(new URL('../content/pace-table.json', import.meta.url), 'utf8');
    const corpus = [
      z1, pace,
      ...AGENT_ROLES.map((r) => ROLE_PROMPTS[r]),
      ...PRESET_CATALOG.map((p) => p.titleZh + p.summaryZh),
      ...PATH_TENDENCY_OPTIONS.map((p) => p.nameZh + p.motto + p.description),
      ...Object.values(OPENING_REGIONS_META).map((r) => r.epithet + r.summary),
      ...Object.values(CURATED_STARTER_LOCATIONS).flat().map((l) => l.summary + l.atmosphere),
      ...SAMPLE_OBSESSIONS.map((o) => o.text),
      ...FEATURED_HEROINE_CATALOG.map((h) => h.epithet + h.publicHook + h.firstLine),
    ].join('\n');
    expect(corpus).not.toContain('——');
  });
});
