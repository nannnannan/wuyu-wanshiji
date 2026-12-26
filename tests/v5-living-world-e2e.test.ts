import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Scope } from '../packages/shared/src/index.ts';
import { StoryArcCatalogSchema } from '../packages/shared/src/index.ts';
import { chooseCrisis } from '../apps/server/src/domain/crises/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { createEngine } from '../apps/server/src/engine/index.ts';
import { readLocalConfig, writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import type { FinalResult, ModelCall, RouteOptions } from '../apps/server/src/infra/router/index.ts';
import { makeBundle, npcId, tempDirectory } from './helpers.ts';
import { manualClock, textResult } from './s5-fixture.ts';

type PackEntry = ReturnType<typeof makeBundle>['entries'][number];

function buildLivingWorldBundle(secretWatchword: string) {
  const catalog = StoryArcCatalogSchema.parse(
    JSON.parse(readFileSync(join(WORKSPACE_ROOT, 'content', 'story-arcs', 'arcs.json'), 'utf8')) as unknown,
  );
  const target = catalog.arcs.find((a) => a.id === 'arc.dongcang.01_darkpeak_canal_and_silk')!;

  const allPacks = new Map<string, PackEntry>();
  const loreDir = join(WORKSPACE_ROOT, 'content', 'lore-packs');
  for (const dir of readdirSync(loreDir)) {
    if (!dir.startsWith('B')) continue;
    const raw = JSON.parse(readFileSync(join(loreDir, dir, 'bundle.json'), 'utf8')) as { entries?: PackEntry[] };
    for (const entry of raw.entries ?? []) allPacks.set(entry.id, entry);
  }

  const needed = new Set<string>([
    ...target.keyNpcIds,
    ...target.factionIds,
    ...(target.secretRealmIds ?? []),
    ...target.acts.flatMap((a) => a.entryIds),
    'loc.xihuang.chisha_gudu_fang',
  ]);
  for (const id of [...needed]) {
    const entry = allPacks.get(id);
    if (!entry) continue;
    for (const ref of [entry.location_id, entry.faction_id]) {
      if (ref && !needed.has(ref) && allPacks.has(ref)) needed.add(ref);
    }
  }

  const bundle = makeBundle();
  const validIds = new Set(bundle.entries.map((entry) => String(entry.id)));
  for (const id of needed) {
    if (allPacks.has(id)) validIds.add(id);
  }

  const secrets = [secretWatchword];
  for (const id of needed) {
    const entry = allPacks.get(id);
    if (!entry) continue;
    if (typeof entry.content_secret === 'string' && entry.content_secret.length > 10) {
      secrets.push(entry.content_secret.slice(0, 18));
    }
    if (bundle.entries.some((item) => item.id === entry.id)) continue;
    const patchedSecret = entry.id === 'npc.dongcang.qi_zhuying'
      ? '绝密私档：' + secretWatchword + '，祁逐影私扣船税实录。'
      : entry.content_secret;
    bundle.entries.push({
      ...entry,
      ...(patchedSecret ? { content_secret: patchedSecret, secret_gate: entry.secret_gate ?? { flags: ['secret.' + entry.id] } } : {}),
      location_id: entry.location_id && validIds.has(entry.location_id) ? entry.location_id : null,
      faction_id: entry.faction_id && validIds.has(entry.faction_id) ? entry.faction_id : null,
    });
  }

  return { target, bundle, secrets };
}

describe('V5.4 · Full Lifecycle Living World Closed Loop E2E', () => {
  it('runs createOpening (Stage-1 slice) -> Turn runFront (Act 1->2->3) -> advanceYear (tiandao/region/chronicle) -> switchBranch rewind with 0 secret or em-dash leaks', async () => {
    const watchword = '九幽太古玄碑密诏';
    const { target, bundle, secrets } = buildLivingWorldBundle(watchword);
    const tmp = tempDirectory();
    const worldFile = join(tmp.path, 'living_world_e2e.db');
    seedWorldMaster(worldFile, bundle);

    const scopes: Scope[] = [
      { id: 'heaven', kind: 'heaven', level: 0, parent: null, lore_id: null, region: 'global', cross_region: 0 },
      { id: 'region:dongcang', kind: 'region', level: 1, parent: 'heaven', lore_id: null, region: 'dongcang', cross_region: 0 },
      { id: 'region:xihuang', kind: 'region', level: 1, parent: 'heaven', lore_id: null, region: 'xihuang', cross_region: 0 },
      { id: 'location:loc.dongcang.tongzui_stele_embankment', kind: 'location', level: 2, parent: 'region:dongcang', lore_id: 'loc.dongcang.tongzui_stele_embankment', region: 'dongcang', cross_region: 0 },
      { id: 'location:loc.xihuang.chisha_gudu_fang', kind: 'location', level: 2, parent: 'region:xihuang', lore_id: 'loc.xihuang.chisha_gudu_fang', region: 'xihuang', cross_region: 0 },
      { id: 'faction:sect.dongcang.youyue_darkpeak_oath_court', kind: 'faction', level: 2, parent: 'region:dongcang', lore_id: 'sect.dongcang.youyue_darkpeak_oath_court', region: 'dongcang', cross_region: 1 },
    ];
    const db = openWritableDb(worldFile);
    try {
      db.transaction(() => {
        db.run('UPDATE lore_secrets SET leak_terms = ? WHERE entry_id = ?', JSON.stringify([watchword]), 'npc.dongcang.qi_zhuying');
        for (const s of scopes) {
          db.run('INSERT INTO scopes VALUES (?, ?, ?, ?, ?, ?, ?)', s.id, s.level, s.kind, s.parent, s.lore_id, s.region, s.cross_region);
        }
        db.run("INSERT INTO scope_members VALUES ('region:dongcang', 'loc.dongcang.tongzui_stele_embankment', 'landmark')");
        db.run("INSERT INTO scope_members VALUES ('region:xihuang', 'loc.xihuang.chisha_gudu_fang', 'landmark')");
        db.run("INSERT INTO scope_members VALUES ('region:dongcang', 'sect.dongcang.youyue_darkpeak_oath_court', 'landmark')");
        db.run("INSERT INTO scope_members VALUES ('faction:sect.dongcang.youyue_darkpeak_oath_court', 'npc.dongcang.qi_zhuying', 'member')");
      });
    } finally {
      db.close();
    }

    writeLocalConfig({
      ...readLocalConfig(tmp.path),
      npcLife: { ...readLocalConfig(tmp.path).npcLife, enabled: false },
      ambient: { ...readLocalConfig(tmp.path).ambient, enabled: false },
      world: { actorTierFloor: 'A' },
      concurrency: { ...readLocalConfig(tmp.path).concurrency, seasonMaxParallel: 16 },
    }, tmp.path);

    const calls: ModelCall[] = [];
    const engine = createEngine({
      dataDirectory: tmp.path,
      worldFile,
      clock: manualClock(),
      timeZone: 'Asia/Shanghai',
      storyArcContentRoot: join(WORKSPACE_ROOT, 'content'),
      router: {
        async call<T>(call: ModelCall<T>, opts?: RouteOptions): Promise<FinalResult<T>> {
          calls.push(call as ModelCall);
          if (call.output.type === 'json') {
            const seasonMatch = /season(?: 为 |=)(\d+)/u.exec(call.messages[0]?.text ?? '');
            const seasonNum = Number(seasonMatch?.[1] ?? 0);
            const json: unknown = call.role === 'intent_gate'
              ? { intent: 'daily', confidence: 0.9, spans: [] }
              : call.role === 'probe.lore'
                ? { picks: [] }
                : call.role === 'probe.undercurrent'
                  ? { hint: null, sourceIds: [], unlockSuggest: [], arcClues: [] }
                  : call.role === 'probe.memory'
                    ? { callbacks: [], continuity: [] }
                    : call.role === 'steward.scene'
                      ? { sensory: '水冷堤静，茶烟浅起。', crowd: '船工散去。', weather: '冷雨', rumors: [], offstage: [] }
                      : call.role === 'npc_intent'
                        ? { npcId, stance: '守渡', desire: '留心闸口', beat: '低声答话', emotion: '沉静', withhold: [] }
                        : call.role === 'tiandao_judge'
                          ? { verdict: 'pass', guidance: '准予依实记录。', deltas: [] }
                          : call.role.startsWith('macro.')
                            ? { scope: call.scope, season: seasonNum, digest: `年度推演-${call.scope}`, claims: [] }
                            : call.role === 'actor.npc'
                              ? { scope: call.scope, season: seasonNum, digest: '如常行事', intent: '按部就班', claims: [] }
                              : call.role === 'council.region'
                                ? { digest: '本域各处依规而行。' }
                                : call.role === 'council.world'
                                  ? { digest: '五域岁末合议完毕。' }
                                  : { accepted: [], rejected: [] };
            return { ...textResult(JSON.stringify(json)), json: json as T };
          }
          if (call.role === 'chronicle.historian') {
            return textResult('是岁东苍渡口风声渐紧，各处船闸严查旧契。') as FinalResult<T>;
          }
          const prose = '天衍元年立春晨时，东苍渡口雾色未散，木案前茶烟微动，船工压低声音议论近来河港新事，你在檐下立定听清来龙去脉。';
          opts?.onEvent?.({ type: 'text', delta: prose });
          return textResult(prose) as FinalResult<T>;
        },
      },
    });

    const msgText = (call: ModelCall) => call.messages.map((m) => m.text).join('\n');

    try {
      // Phase 1: Create save and run Stage-1 LLM opening
      const created = engine.createSave({
        name: '活世界闭环测试',
        mode: 'formal',
        character: {
          name: '沈听风',
          originRegion: 'dongcang',
          startingLocationId: 'loc.dongcang.tongzui_stele_embankment',
          obsession: '查清东苍河港旧契风波',
          pastLifeRefs: [],
          talents: [],
        },
      });
      engine.patchCrisisConfig(created.saveId, { irregularEnabled: false });

      const opening = await engine.createOpening(created.saveId, { mode: 'llm' });
      expect(opening.effectiveMode).toBe('llm');
      const openCall = calls.find((c) => c.role === 'narrator')!;
      expect(msgText(openCall)).toContain('【本域初起江湖风声');
      expect(msgText(openCall)).toContain(target.title);
      expect(engine.activeStorySpines(created.saveId).map((s) => s.arcId)).toContain(target.id);
      const openingHead = opening.nodeId;

      // Phase 2: Turn triggers Act 2 escalation & draws periodic crisis -> Act 3 climax
      calls.length = 0;
      const t1 = await engine.createTurn(created.saveId, {
        headNodeId: openingHead,
        input: '我沿河追问幽月暗峰外缘霜廊催命账，打探近期催命船契来历。',
      });
      await engine.waitForTurn(t1.turnId);
      const act2Head = engine.getSave(created.saveId).activeHead!;

      const narratorTurnCall = calls.find((c) => c.role === 'narrator')!;
      expect(narratorTurnCall).toBeDefined();
      expect(msgText(narratorTurnCall)).toContain(target.title);

      // Intra-year branch rewind back to openingHead and restoration to act2Head
      engine.switchBranch(created.saveId, openingHead);
      const rewoundSpines = engine.activeStorySpines(created.saveId);
      const rewoundTarget = rewoundSpines.find((s) => s.arcId === target.id);
      expect(rewoundTarget?.currentStage ?? 1).toBe(1);

      engine.switchBranch(created.saveId, act2Head);
      const restoredSpines = engine.activeStorySpines(created.saveId);
      const restoredTarget = restoredSpines.find((s) => s.arcId === target.id)!;
      expect(restoredTarget.currentStage).toBeGreaterThanOrEqual(2);

      const cat = engine.crisisCatalog();
      const state = engine.state(created.saveId);
      const cState = engine.listCrises(created.saveId);
      let seed = '';
      for (let i = 0; i < 1200; i++) {
        const cand = 'living-e2e-' + i;
        const picked = chooseCrisis(cat, cState, state, { poolType: 'periodic' }, cand);
        if (typeof picked === 'object' && picked.id === 'p-dongcang-white-flags') { seed = cand; break; }
      }
      expect(seed).not.toBe('');
      engine.drawCrisis(created.saveId, { poolType: 'periodic', seed });

      const beforeAnnual = engine.activeStorySpines(created.saveId);
      const liveTarget = beforeAnnual.find((s) => s.arcId === target.id)!;
      expect(liveTarget.currentStage).toBeGreaterThanOrEqual(3);

      // Phase 3: Advance year and verify tiandao / region / faction / chronicle carry live Stage-3 spine cleanly
      calls.length = 0;
      const yearRes = await engine.advanceYear(created.saveId);
      if ('locked' in yearRes) throw new Error(yearRes.reason);
      expect(await engine.waitForSeasonJob(created.saveId, yearRes.jobId)).toBe('committed');

      const tiandaoCall = calls.find((c) => c.role === 'macro.tiandao')!;
      const dongCall = calls.find((c) => c.role === 'macro.region' && c.scope === 'region:dongcang')!;
      const xiCall = calls.find((c) => c.role === 'macro.region' && c.scope === 'region:xihuang')!;
      const worldChron = calls.find((c) => c.role === 'chronicle.historian' && c.scope === 'world')!;
      expect(msgText(tiandaoCall)).toContain('story_spines');
      expect(msgText(tiandaoCall)).toContain('"stage":3');
      expect(msgText(dongCall)).toContain('region_story_spines');
      expect(msgText(xiCall)).not.toContain(target.title);
      expect(msgText(worldChron)).toContain(`因果主线《${target.title}》（第3幕·劫难高潮`);

      for (const call of calls) {
        const text = msgText(call);
        expect(text).not.toContain('——');
        expect(text).not.toContain('secretHint');
        if (call.role !== 'actor.npc' || call.scope !== 'actor:npc.dongcang.qi_zhuying') {
          expect(text).not.toContain(watchword);
        }
        if (
          call.role === 'narrator'
          || call.role === 'chronicle.historian'
          || call.role === 'probe.lore'
          || call.role === 'probe.memory'
          || call.role === 'steward.scene'
          || call.role.startsWith('council.')
          || (call.role === 'macro.region' && call.scope === 'region:xihuang')
        ) {
          for (const s of secrets) expect(text).not.toContain(s);
        }
      }

      // Phase 4: Sealed Year-1 head cannot be rewritten across seasons, while Year-2 turns + branch rewind stay continuous
      expect(() => engine.switchBranch(created.saveId, openingHead)).toThrow('这一年已经落定');
      const year2Anchor = engine.getSave(created.saveId).activeHead!;
      const t2 = await engine.createTurn(created.saveId, {
        headNodeId: year2Anchor,
        input: '岁首再入白虹渡口打听新年船税风声。',
      });
      await engine.waitForTurn(t2.turnId);
      const year2Leaf = engine.getSave(created.saveId).activeHead!;
      expect(year2Leaf).not.toBe(year2Anchor);
      engine.switchBranch(created.saveId, year2Anchor);
      expect(engine.activeStorySpines(created.saveId).find((s) => s.arcId === target.id)?.currentStage).toBeGreaterThanOrEqual(3);
      engine.switchBranch(created.saveId, year2Leaf);
      expect(engine.listChronicle(created.saveId).find((c) => c.scope === 'world')?.text).toBe('是岁东苍渡口风声渐紧，各处船闸严查旧契。');
    } finally {
      engine.close();
      tmp.cleanup();
    }
  }, 20_000);
});
