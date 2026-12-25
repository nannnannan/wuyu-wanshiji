import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LensViewSchema,
  StoryArcCatalogSchema,
} from '../packages/shared/src/index.ts';
import type { MortalRegion, RealmStage, Region } from '../packages/shared/src/index.ts';
import { createApp } from '../apps/server/src/api/index.ts';
import { chooseCrisis } from '../apps/server/src/domain/crises/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { createEngine, EngineError } from '../apps/server/src/engine/index.ts';
import type { EngineOptions } from '../apps/server/src/engine/index.ts';
import { openReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import { ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { FinalResult, ModelCall, RouteOptions } from '../apps/server/src/infra/router/index.ts';
import { makeBundle, npcId, tempDirectory } from './helpers.ts';
import { defaultAnswer, manualClock, successful, textResult } from './s5-fixture.ts';

type PackEntry = ReturnType<typeof makeBundle>['entries'][number];

function loadAllPacks(): Map<string, PackEntry> {
  const allPacks = new Map<string, PackEntry>();
  const loreDir = join(WORKSPACE_ROOT, 'content', 'lore-packs');
  for (const dir of readdirSync(loreDir)) {
    if (!dir.startsWith('B')) continue;
    const bundle = JSON.parse(readFileSync(join(loreDir, dir, 'bundle.json'), 'utf8')) as { entries?: PackEntry[] };
    for (const entry of bundle.entries ?? []) allPacks.set(entry.id, entry);
  }
  return allPacks;
}

function loadRealArcBundle(arcIds: readonly string[], extraEntryIds: readonly string[] = []) {
  const arcsPath = join(WORKSPACE_ROOT, 'content', 'story-arcs', 'arcs.json');
  const catalog = StoryArcCatalogSchema.parse(JSON.parse(readFileSync(arcsPath, 'utf8')) as unknown);
  const allPacks = loadAllPacks();
  const targets = arcIds.map((arcId) => {
    const found = catalog.arcs.find((arc) => arc.id === arcId);
    if (!found) throw new Error('Missing target story arc: ' + arcId);
    return found;
  });

  const needed = new Set<string>(extraEntryIds);
  for (const target of targets) {
    for (const id of target.keyNpcIds) needed.add(id);
    for (const id of target.factionIds) needed.add(id);
    for (const id of target.secretRealmIds ?? []) needed.add(id);
    for (const act of target.acts) {
      for (const id of act.entryIds) needed.add(id);
    }
  }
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
  const secrets: string[] = [];
  for (const id of needed) {
    const entry = allPacks.get(id);
    if (!entry) continue;
    if (typeof entry.content_secret === 'string' && entry.content_secret.length > 10) {
      secrets.push(entry.content_secret.slice(0, 18));
    }
    if (bundle.entries.some((item) => item.id === entry.id)) continue;
    const nextEntry: PackEntry = {
      ...entry,
      location_id: entry.location_id && validIds.has(entry.location_id) ? entry.location_id : null,
      faction_id: entry.faction_id && validIds.has(entry.faction_id) ? entry.faction_id : null,
    };
    bundle.entries.push(nextEntry);
  }
  return { targets, bundle, secrets };
}

function makeMockRouter(
  sent: { role: string; text: string }[],
  setup?: { hasPending: () => boolean; take: () => { op: string; [k: string]: unknown }[] | undefined },
): NonNullable<EngineOptions['router']> {
  return {
    async call<T>(call: ModelCall<T>, opts?: RouteOptions): Promise<FinalResult<T>> {
      sent.push({ role: call.role, text: call.messages.map((m) => m.text).join('\n') });
      if (call.output.type === 'json') {
        const json: unknown = call.role === 'intent_gate'
          ? { intent: setup?.hasPending() ? 'action' : 'daily', confidence: 0.9, spans: [] }
          : call.role === 'tiandao_judge'
            ? successful(setup?.take() ?? [])
            : call.role === 'probe.lore'
              ? { picks: [] }
              : call.role === 'probe.undercurrent'
                ? { hint: null, sourceIds: [], unlockSuggest: [], arcClues: [] }
                : call.role === 'probe.memory'
                  ? { callbacks: [], continuity: [] }
                  : call.role === 'steward.scene'
                    ? { sensory: '风物依势流转。', crowd: '行人各自忙碌。', weather: '晴云', rumors: [], offstage: [] }
                    : { npcId, stance: '立于近旁', desire: '留心势局动向', beat: '低声应答', emotion: '沉静', withhold: [] };
        return { ...textResult(JSON.stringify(json)), json: json as T };
      }
      opts?.onEvent?.({ type: 'text', delta: defaultAnswer });
      return textResult(defaultAnswer) as FinalResult<T>;
    },
  };
}

function findCrisisSeed(
  engine: ReturnType<typeof createEngine>,
  saveId: string,
  templateId: string,
): string {
  const catalog = engine.crisisCatalog();
  const gameState = engine.state(saveId);
  const crisisState = engine.listCrises(saveId);
  for (let i = 0; i < 2500; i++) {
    const candidate = `e2e-${templateId}-${i}`;
    const picked = chooseCrisis(catalog, crisisState, gameState, { poolType: 'periodic' }, candidate);
    if (typeof picked === 'object' && picked.id === templateId) return candidate;
  }
  throw new Error('Could not find draw seed for ' + templateId);
}

describe('V5.0 · Real-Corpus Story-Arc E2E & Six-Region Continuity Matrix', () => {
  it('progresses monotonically through Act 1 -> Act 2 -> Act 3 -> Act 4 and rewinds cleanly across branch switches', async () => {
    const arcId = 'arc.dongcang.01_darkpeak_canal_and_silk';
    const { targets: [target], bundle, secrets } = loadRealArcBundle([arcId]);
    expect(target!.acts).toHaveLength(4);
    expect(secrets.length).toBeGreaterThanOrEqual(2);

    const tmp = tempDirectory();
    const worldFile = join(tmp.path, 'world_real_arc.db');
    seedWorldMaster(worldFile, bundle);

    const sent: { role: string; text: string }[] = [];
    const clock = manualClock();
    const router = makeMockRouter(sent);

    const opts: EngineOptions = {
      dataDirectory: tmp.path,
      worldFile,
      clock,
      timeZone: 'Asia/Shanghai',
      storyArcContentRoot: join(WORKSPACE_ROOT, 'content'),
      router,
    };
    const engine = createEngine(opts);
    const worldRead = openReadonlyDb(worldFile);

    const assertNoSecretsOrDashes = (payload: unknown) => {
      const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
      expect(text).not.toContain('——');
      expect(text).not.toContain('secretHint');
      for (const secret of secrets) expect(text).not.toContain(secret);
    };

    try {
      const app = createApp({
        world: worldRead,
        dataDirectory: tmp.path,
        router: new ModelRouter({ fetch: async () => { throw new Error('offline'); } }),
        dev: true,
        story: engine,
        signal: new AbortController().signal,
        storyError: (err) => (err instanceof EngineError && err.status === 404 ? 'NOT_FOUND' : undefined),
        turnStream: () => new Response(null, { status: 200 }),
        globalStream: () => new Response(null, { status: 200 }),
      });

      const { saveId } = engine.createSave({
        name: '实库四幕主线演练',
        mode: 'sandbox',
        character: { name: '归舟', originRegion: 'dongcang', obsession: '护住青莲圩船工', pastLifeRefs: [], talents: [] },
      });
      engine.patchCrisisConfig(saveId, { irregularEnabled: false });

      const readHttpSpine = async () => {
        const res = await app.request('/api/story-arcs?saveId=' + encodeURIComponent(saveId));
        expect(res.status).toBe(200);
        const parsed = StoryArcCatalogSchema.parse(await res.json());
        expect(parsed.arcs.length).toBe(30);
        assertNoSecretsOrDashes(parsed);
        return parsed.activeSpines?.find((s) => s.arcId === arcId);
      };

      const verifyTurnAtStage = async (turnId: string, stage: 1 | 2 | 3 | 4, phase: string, nextTitle?: string) => {
        const head = engine.getSave(saveId).activeHead!;
        const liveSpines = engine.activeStorySpines(saveId);
        expect(liveSpines[0]).toMatchObject({
          arcId,
          currentStage: stage,
          currentPhase: phase,
          ...(nextTitle ? { nextActTitle: nextTitle } : {}),
        });
        assertNoSecretsOrDashes(liveSpines);

        const httpSpine = await readHttpSpine();
        expect(httpSpine).toEqual(liveSpines[0]);

        const narratorCall = sent.findLast((c) => c.role === 'narrator')!;
        expect(narratorCall.text).toContain('【当前因果主线与势局脉络】');
        expect(narratorCall.text).toContain(`第${stage}幕`);
        expect(narratorCall.text).toContain(target!.title);
        assertNoSecretsOrDashes(narratorCall.text);

        const lensRecorded = LensViewSchema.parse(engine.promptLens(saveId, head));
        expect(lensRecorded.mode).toBe('recorded');
        expect(lensRecorded.storyTrace?.spines[0]).toMatchObject({ arcId, currentStage: stage, currentPhase: phase });
        const spineBlock = lensRecorded.blocks.find((b) => b.title === '当前因果主线与势局脉络');
        expect(spineBlock?.text).toContain(`第${stage}幕`);
        expect(lensRecorded.blocks.filter((b) => b.text).map((b) => b.text).join('\n')).not.toMatch(/在场人物意图|未明线索/u);
        assertNoSecretsOrDashes(lensRecorded);

        const lensPreview = LensViewSchema.parse(engine.previewLens(saveId, { input: '环顾渡口四周。' }));
        expect(lensPreview.storyTrace?.spines[0]).toMatchObject({ arcId, currentStage: stage, currentPhase: phase });
        assertNoSecretsOrDashes(lensPreview);

        return { head, insp: engine.inspector(turnId)!, lensRecorded };
      };

      // --- ACT 1: rumor ---
      let head = engine.getSave(saveId).activeHead!;
      const turn1 = await engine.createTurn(saveId, {
        headNodeId: head,
        input: '我向老船工打听幽月暗峰霜廊夜茶与岁末问诺风声。',
      });
      await engine.waitForTurn(turn1.turnId);
      const act1 = await verifyTurnAtStage(turn1.turnId, 1, 'rumor', target!.acts[1]!.title);
      expect(act1.insp.candidates.some((c) => c.id === 'event.dongcang.youyue_frost_corridor_night_tea'
        && c.hits?.some((h) => h.channel === 'bound' && h.detail === 'active_arc'))).toBe(true);
      expect(act1.lensRecorded.storyTrace?.arcSources.some((s) => s.id === 'event.dongcang.youyue_frost_corridor_night_tea')).toBe(true);

      // Neutral turn proves active_arc foreshadowing never falsely escalates Act 1 -> Act 2
      const idleTurn = await engine.createTurn(saveId, {
        headNodeId: act1.head,
        input: '我在岸边石阶喝茶观水，暂不动作。',
      });
      await engine.waitForTurn(idleTurn.turnId);
      const stillAct1 = await verifyTurnAtStage(idleTurn.turnId, 1, 'rumor', target!.acts[1]!.title);

      // --- ACT 2: escalation ---
      const turn2 = await engine.createTurn(saveId, {
        headNodeId: stillAct1.head,
        input: '我顺线追查幽月暗峰外缘霜廊催命账，核对账页去向。',
      });
      await engine.waitForTurn(turn2.turnId);
      const act2 = await verifyTurnAtStage(turn2.turnId, 2, 'escalation', target!.acts[2]!.title);
      expect(act2.insp.candidates.some((c) => c.id === 'macro.dongcang.jingshui_frost_thaw_lantern_night'
        && c.hits?.some((h) => h.channel === 'bound' && h.detail === 'active_arc'))).toBe(true);

      // Clean pre-crisis Act 2 side branch before drawCrisis attaches to act2.head
      engine.switchBranch(saveId, stillAct1.head);
      const act2ForkTurn = await engine.createTurn(saveId, {
        headNodeId: stillAct1.head,
        input: '我另行查问幽月暗峰外缘霜廊催命账，先记下涉事水鬼名录。',
      });
      await engine.waitForTurn(act2ForkTurn.turnId);
      const act2Fork = await verifyTurnAtStage(act2ForkTurn.turnId, 2, 'escalation', target!.acts[2]!.title);
      engine.switchBranch(saveId, act2.head);

      // --- ACT 3: climax via real periodic crisis p-dongcang-white-flags ---
      const drawSeed = findCrisisSeed(engine, saveId, 'p-dongcang-white-flags');
      const drawn = engine.drawCrisis(saveId, { poolType: 'periodic', seed: drawSeed });
      expect(drawn.crisis?.templateId).toBe('p-dongcang-white-flags');
      const crisisKey = drawn.crisis!.id;

      const turn3 = await engine.createTurn(saveId, {
        headNodeId: act2.head,
        input: '我赶赴运河埠查验白旗下的空粮船。',
      });
      await engine.waitForTurn(turn3.turnId);
      const act3 = await verifyTurnAtStage(turn3.turnId, 3, 'climax', target!.acts[3]!.title);
      expect(act3.insp.candidates.some((c) => c.id === 'npc.dongcang.qi_zhuying'
        && c.hits?.some((h) => h.channel === 'bound' && h.detail === 'active_arc'))).toBe(true);
      expect(act3.insp.candidates.some((c) => c.id === 'event.dongcang.m2_adv_231'
        && c.hits?.some((h) => h.channel === 'bound' && h.detail === 'active_arc'))).toBe(true);
      expect(act3.lensRecorded.storyTrace?.arcSources.some((s) => s.id === 'npc.dongcang.v3_qi_xiuhun')).toBe(false);

      // --- ACT 4: aftermath ---
      engine.patchCrisis(saveId, crisisKey, { stage: 'resolved', response: '破坞焚契，斩断水闸暗桩。' });
      const turn4 = await engine.createTurn(saveId, {
        headNodeId: act3.head,
        input: '风波平息后，我去查看石鞘巷互市护冷案与梅片寄鸽。',
      });
      await engine.waitForTurn(turn4.turnId);
      const act4 = await verifyTurnAtStage(turn4.turnId, 4, 'aftermath');
      expect(engine.activeStorySpines(saveId)[0]?.nextActTitle).toBeUndefined();

      // --- Branch Switch / Rewind ---
      engine.switchBranch(saveId, act2Fork.head);
      expect(engine.activeStorySpines(saveId)[0]).toMatchObject({ arcId, currentStage: 2, currentPhase: 'escalation' });
      expect(await readHttpSpine()).toMatchObject({ arcId, currentStage: 2, currentPhase: 'escalation' });

      engine.switchBranch(saveId, act1.head);
      expect(engine.activeStorySpines(saveId)[0]).toMatchObject({ arcId, currentStage: 1, currentPhase: 'rumor' });
      expect(await readHttpSpine()).toMatchObject({ arcId, currentStage: 1, currentPhase: 'rumor' });

      engine.switchBranch(saveId, act4.head);
      expect(engine.activeStorySpines(saveId)[0]).toMatchObject({ arcId, currentStage: 4, currentPhase: 'aftermath' });

      engine.close();
      const reopened = createEngine(opts);
      try {
        const frozenAct4 = LensViewSchema.parse(reopened.promptLens(saveId, act4.head));
        expect(frozenAct4.mode).toBe('frozen');
        expect(frozenAct4.blocks).toEqual(act4.lensRecorded.blocks);
        expect(frozenAct4.storyTrace).toEqual(act4.lensRecorded.storyTrace);
        assertNoSecretsOrDashes(frozenAct4);
      } finally {
        reopened.close();
      }
    } finally {
      worldRead.close();
      try { engine.close(); } catch { /* already closed above */ }
      tmp.cleanup();
    }
  });

  const regionalMatrix: ReadonlyArray<{
    label: string;
    arcId: string;
    originRegion: MortalRegion;
    crisisRegion: Region;
    crisisId: string;
    realm: RealmStage;
    moveLocationId?: string;
    act1Prompt: string;
    act2Prompt: string;
    act4Prompt: string;
  }> = [
    {
      label: '西荒 · 红尺枯渠血契与焚骨矿奴道',
      arcId: 'arc.xihuang.01_red_gauge_and_iron_slaves',
      originRegion: 'xihuang',
      crisisRegion: 'xihuang',
      crisisId: 'p-xihuang-red-gauge',
      realm: 'lianqi',
      moveLocationId: 'loc.xihuang.chisha_gudu_fang',
      act1Prompt: '我在沙海问起瀚海废矿红漆尺与共市旧谚。',
      act2Prompt: '我查访赤岩哨堡验矿断指案的实情。',
      act4Prompt: '劫后我走过熄火古原战神碑林与夜砂阵纹。',
    },
    {
      label: '南蛮 · 归墟南港红泥死契与黑莲血祭',
      arcId: 'arc.nanman.01_nangang_black_lotus_bloodtide',
      originRegion: 'nanman',
      crisisRegion: 'nanman',
      crisisId: 'p-nanman-red-clay-debt',
      realm: 'jindan',
      moveLocationId: 'loc.nanman.cuijiang_terraced_waterlanes',
      act1Prompt: '我在港边打听归墟南港水灯祝词与红莲赤崖灯号。',
      act2Prompt: '我追查翠江暴汛青红争闸夜的契书。',
      act4Prompt: '风波收束后，我立在归墟南港归航放海灯。',
    },
    {
      label: '北海 · 幽烛骨铃追命与寒川地泉血劫',
      arcId: 'arc.beihai.01_guxing_bone_bells_and_springs',
      originRegion: 'beihai',
      crisisRegion: 'beihai',
      crisisId: 'p-beihai-bone-bells',
      realm: 'lianqi',
      moveLocationId: 'loc.beihai.polar_reindeer_postroad',
      act1Prompt: '雪夜听起苍雪冬帐马头琴谣与幽烛石屋异闻。',
      act2Prompt: '我顺路查探幽烛炭栈黑契夺奴案。',
      act4Prompt: '残局中我查验玄冰裂谷风雪残亭僵局。',
    },
    {
      label: '中天 · 太微星幕双灯与九星裂穹之劫',
      arcId: 'arc.zhongtian.01_taiwei_beacon_breach',
      originRegion: 'beihai',
      crisisRegion: 'zhongtian',
      crisisId: 'p-zhongtian-twin-beacons',
      realm: 'lianxu',
      moveLocationId: 'loc.zhongtian.kunlun_foothill_lamp_tea_post',
      act1Prompt: '我在茶驿问起观云驿铜浑仪倒转与天魔边隙闻。',
      act2Prompt: '我查阅太微秋分星潮暗隙警报与天庭宵禁肃清令。',
      act4Prompt: '事了之后我登临灵鹤总驿坪拓碑觅弈宫。',
    },
    {
      label: '跨疆 · 青灯岁市焚心火与换物集疯乱',
      arcId: 'arc.global.01_wan_e_ash_markets',
      originRegion: 'dongcang',
      crisisRegion: 'global',
      crisisId: 'p-v3-global-v3_yan_wan_e',
      realm: 'lianxu',
      act1Prompt: '江湖间有人议论散修大墟暗传焚心邪会招徒闻。',
      act2Prompt: '我搭船探查青灯岁市借螺拼舱渡寒江的来由。',
      act4Prompt: '市集平息后，我重走五域关市行囊互换市集与古水府灯津换物节。',
    },
  ];

  it.each(regionalMatrix)(
    'exercises real four-act progression and crisis climax in $label without secret or em-dash leakage',
    async (spec) => {
      const extraLocs = spec.moveLocationId ? [spec.moveLocationId] : [];
      const { targets: [target], bundle, secrets } = loadRealArcBundle([spec.arcId], extraLocs);
      expect(target!.acts).toHaveLength(4);

      const tmp = tempDirectory();
      const worldFile = join(tmp.path, 'world_region.db');
      seedWorldMaster(worldFile, bundle);

      const sent: { role: string; text: string }[] = [];
      let pendingSetup: { op: string; [k: string]: unknown }[] | undefined;
      if (spec.realm !== 'lianqi' || spec.moveLocationId) {
        pendingSetup = [];
        if (spec.realm !== 'lianqi') {
          pendingSetup.push({ op: 'realm.set', target: 'player', to: spec.realm, phase: 'early' });
        }
        if (spec.moveLocationId) {
          pendingSetup.push({ op: 'location.move', target: 'player', to: spec.moveLocationId });
        }
      }
      const router = makeMockRouter(sent, {
        hasPending: () => !!pendingSetup,
        take: () => {
          const current = pendingSetup;
          pendingSetup = undefined;
          return current;
        },
      });
      const engine = createEngine({
        dataDirectory: tmp.path,
        worldFile,
        clock: manualClock(),
        timeZone: 'Asia/Shanghai',
        storyArcContentRoot: join(WORKSPACE_ROOT, 'content'),
        router,
      });

      const assertClean = (payload: unknown) => {
        const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
        expect(text).not.toContain('——');
        expect(text).not.toContain('secretHint');
        for (const secret of secrets) expect(text).not.toContain(secret);
      };

      try {
        const { saveId } = engine.createSave({
          name: spec.label,
          mode: 'sandbox',
          character: { name: '寻脉人', originRegion: spec.originRegion, obsession: '查明域内因果', pastLifeRefs: [], talents: [], openingHeroineId: npcId },
        });
        engine.patchCrisisConfig(saveId, { irregularEnabled: false });

        let head = engine.getSave(saveId).activeHead!;
        if (pendingSetup) {
          const setupTurn = await engine.createTurn(saveId, { headNodeId: head, input: '我要破境提升修为并动身赶赴此地。' });
          await engine.waitForTurn(setupTurn.turnId);
          head = engine.getSave(saveId).activeHead!;
          expect(engine.state(saveId).player.realm).toBe(spec.realm);
          expect(engine.state(saveId).scene.region).toBe(spec.crisisRegion === 'global' ? spec.originRegion : spec.crisisRegion);
        }

        // Act 1
        const t1 = await engine.createTurn(saveId, { headNodeId: head, input: spec.act1Prompt });
        await engine.waitForTurn(t1.turnId);
        head = engine.getSave(saveId).activeHead!;
        const act1ForkHead = head;
        expect(engine.activeStorySpines(saveId).find((s) => s.arcId === spec.arcId)).toMatchObject({
          currentStage: 1,
          currentPhase: 'rumor',
        });

        // Act 2
        const t2 = await engine.createTurn(saveId, { headNodeId: head, input: spec.act2Prompt });
        await engine.waitForTurn(t2.turnId);
        head = engine.getSave(saveId).activeHead!;
        expect(engine.activeStorySpines(saveId).find((s) => s.arcId === spec.arcId)).toMatchObject({
          currentStage: 2,
          currentPhase: 'escalation',
        });

        // Act 3 via real regional crisis
        const drawSeed = findCrisisSeed(engine, saveId, spec.crisisId);
        const drawn = engine.drawCrisis(saveId, { poolType: 'periodic', seed: drawSeed });
        expect(drawn.crisis?.templateId).toBe(spec.crisisId);

        const t3 = await engine.createTurn(saveId, { headNodeId: head, input: '我即刻赴事发之处查看异象。' });
        await engine.waitForTurn(t3.turnId);
        head = engine.getSave(saveId).activeHead!;
        expect(engine.activeStorySpines(saveId).find((s) => s.arcId === spec.arcId)).toMatchObject({
          currentStage: 3,
          currentPhase: 'climax',
        });
        const lens3 = LensViewSchema.parse(engine.promptLens(saveId, head));
        expect(lens3.storyTrace?.spines.some((s) => s.arcId === spec.arcId && s.currentStage === 3)).toBe(true);
        assertClean(lens3);
        assertClean(sent.findLast((c) => c.role === 'narrator')?.text);

        // Act 4 aftermath after crisis resolution
        engine.patchCrisis(saveId, drawn.crisis!.id, { stage: 'resolved', response: '风波已定，余患待清。' });
        const t4 = await engine.createTurn(saveId, { headNodeId: head, input: spec.act4Prompt });
        await engine.waitForTurn(t4.turnId);
        expect(engine.activeStorySpines(saveId).find((s) => s.arcId === spec.arcId)).toMatchObject({
          currentStage: 4,
          currentPhase: 'aftermath',
        });

        // Branch rewind to Act 1
        engine.switchBranch(saveId, act1ForkHead);
        expect(engine.activeStorySpines(saveId).find((s) => s.arcId === spec.arcId)).toMatchObject({
          currentStage: 1,
          currentPhase: 'rumor',
        });
      } finally {
        engine.close();
        tmp.cleanup();
      }
    },
  );

  it('tracks concurrent regional and cross-domain spines independently without cross-bleed', async () => {
    const dongArc = 'arc.dongcang.01_darkpeak_canal_and_silk';
    const globalArc = 'arc.global.01_wan_e_ash_markets';
    const { bundle, secrets } = loadRealArcBundle([dongArc, globalArc]);

    const tmp = tempDirectory();
    const worldFile = join(tmp.path, 'world_dual.db');
    seedWorldMaster(worldFile, bundle);

    const sent: { role: string; text: string }[] = [];
    let setupDeltas: { op: string; [k: string]: unknown }[] | undefined = [
      { op: 'realm.set', target: 'player', to: 'lianxu', phase: 'early' },
    ];
    const engine = createEngine({
      dataDirectory: tmp.path,
      worldFile,
      clock: manualClock(),
      timeZone: 'Asia/Shanghai',
      storyArcContentRoot: join(WORKSPACE_ROOT, 'content'),
      router: makeMockRouter(sent, {
        hasPending: () => !!setupDeltas,
        take: () => {
          const cur = setupDeltas;
          setupDeltas = undefined;
          return cur;
        },
      }),
    });

    try {
      const { saveId } = engine.createSave({
        name: '双线并发无串味验证',
        mode: 'sandbox',
        character: { name: '兼观', originRegion: 'dongcang', obsession: '稳守渡口航道', pastLifeRefs: [], talents: [], openingHeroineId: npcId },
      });
      engine.patchCrisisConfig(saveId, { irregularEnabled: false });

      let head = engine.getSave(saveId).activeHead!;
      const setupTurn = await engine.createTurn(saveId, { headNodeId: head, input: '我要破境提升修为到炼虚境。' });
      await engine.waitForTurn(setupTurn.turnId);
      head = engine.getSave(saveId).activeHead!;
      expect(engine.state(saveId).player.realm).toBe('lianxu');
      const preCrisisHead = head;

      // Advance one clean turn so drawCrisis binds to anchorTurn instead of preCrisisHead
      const anchorTurn = await engine.createTurn(saveId, { headNodeId: head, input: '我在渡口茶摊静候行船。' });
      await engine.waitForTurn(anchorTurn.turnId);
      head = engine.getSave(saveId).activeHead!;

      // Activate regional Dongcang crisis (Stage 3) AND mention cross-domain Act 2 anchor in dialogue (Stage 2)
      const seed = findCrisisSeed(engine, saveId, 'p-dongcang-white-flags');
      engine.drawCrisis(saveId, { poolType: 'periodic', seed });

      const dualTurn = await engine.createTurn(saveId, {
        headNodeId: head,
        input: '我一边核查白旗下的空粮船，一边打听青灯岁市借螺拼舱渡寒江的消息。',
      });
      await engine.waitForTurn(dualTurn.turnId);
      head = engine.getSave(saveId).activeHead!;

      const spines = engine.activeStorySpines(saveId);
      expect(spines).toHaveLength(2);
      const regional = spines.find((s) => s.arcId === dongArc);
      const cross = spines.find((s) => s.arcId === globalArc);
      expect(regional).toMatchObject({ currentStage: 3, currentPhase: 'climax' });
      expect(cross).toMatchObject({ currentStage: 2, currentPhase: 'escalation' });
      expect(regional?.matchedBy).toContain('crisis:p-dongcang-white-flags');
      expect(cross?.matchedBy).not.toContain('crisis:p-dongcang-white-flags');
      expect(cross?.matchedBy).toContain('entry:event.global.m4_b22_58_08');

      const lens = LensViewSchema.parse(engine.promptLens(saveId, head));
      expect(lens.storyTrace?.spines).toHaveLength(2);
      const narratorText = sent.findLast((c) => c.role === 'narrator')!.text;
      expect(narratorText).toContain('第3幕·劫难高潮');
      expect(narratorText).toContain('第2幕·局势激化');
      for (const secret of secrets) {
        expect(narratorText).not.toContain(secret);
        expect(JSON.stringify(lens)).not.toContain(secret);
      }
      expect(narratorText).not.toContain('——');
      expect(JSON.stringify(lens)).not.toContain('——');

      // Rewind cleanly clears both later triggers
      engine.switchBranch(saveId, preCrisisHead);
      const afterRewind = engine.activeStorySpines(saveId);
      expect(afterRewind.some((s) => s.arcId === globalArc)).toBe(false);
      expect(afterRewind.every((s) => s.currentStage === 1)).toBe(true);
    } finally {
      engine.close();
      tmp.cleanup();
    }
  });
});
