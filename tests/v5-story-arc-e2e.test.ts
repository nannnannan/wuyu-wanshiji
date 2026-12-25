import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LensViewSchema,
  StoryArcCatalogSchema,
} from '../packages/shared/src/index.ts';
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
import { defaultAnswer, manualClock, textResult } from './s5-fixture.ts';

type PackEntry = ReturnType<typeof makeBundle>['entries'][number];

function loadRealArcBundle(arcId: string) {
  const arcsPath = join(WORKSPACE_ROOT, 'content', 'story-arcs', 'arcs.json');
  const catalog = StoryArcCatalogSchema.parse(JSON.parse(readFileSync(arcsPath, 'utf8')) as unknown);
  const target = catalog.arcs.find((arc) => arc.id === arcId);
  if (!target) throw new Error('Missing target story arc: ' + arcId);

  const allPacks = new Map<string, PackEntry>();
  const loreDir = join(WORKSPACE_ROOT, 'content', 'lore-packs');
  for (const dir of readdirSync(loreDir)) {
    if (!dir.startsWith('B')) continue;
    const bundle = JSON.parse(readFileSync(join(loreDir, dir, 'bundle.json'), 'utf8')) as { entries?: PackEntry[] };
    for (const entry of bundle.entries ?? []) allPacks.set(entry.id, entry);
  }

  const needed = new Set<string>([
    ...target.keyNpcIds,
    ...target.factionIds,
    ...(target.secretRealmIds ?? []),
    ...target.acts.flatMap((act) => act.entryIds),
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
  return { target, bundle, secrets };
}

describe('V5.0 · Real-Corpus Four-Act Story-Arc E2E', () => {
  it('progresses monotonically through Act 1 -> Act 2 -> Act 3 -> Act 4 and rewinds cleanly across branch switches', async () => {
    const arcId = 'arc.dongcang.01_darkpeak_canal_and_silk';
    const { target, bundle, secrets } = loadRealArcBundle(arcId);
    expect(target.acts).toHaveLength(4);
    expect(secrets.length).toBeGreaterThanOrEqual(2);

    const tmp = tempDirectory();
    const worldFile = join(tmp.path, 'world_real_arc.db');
    seedWorldMaster(worldFile, bundle);

    const sent: { role: string; text: string }[] = [];
    const clock = manualClock();
    const router: NonNullable<EngineOptions['router']> = {
      async call<T>(call: ModelCall<T>, opts?: RouteOptions): Promise<FinalResult<T>> {
        sent.push({ role: call.role, text: call.messages.map((m) => m.text).join('\n') });
        if (call.output.type === 'json') {
          const json: unknown = call.role === 'intent_gate'
            ? { intent: 'daily', confidence: 0.9, spans: [] }
            : call.role === 'probe.lore'
              ? { picks: [] }
              : call.role === 'probe.undercurrent'
                ? { hint: null, sourceIds: [], unlockSuggest: [], arcClues: [] }
                : call.role === 'probe.memory'
                  ? { callbacks: [], continuity: [] }
                  : call.role === 'steward.scene'
                    ? { sensory: '冷雨落上石堤。', crowd: '船工收缆散去。', weather: '冷雨', rumors: [], offstage: [] }
                    : { npcId, stance: '立于渡头', desire: '留心来往商船', beat: '低声应答', emotion: '沉静', withhold: [] };
          return { ...textResult(JSON.stringify(json)), json: json as T };
        }
        opts?.onEvent?.({ type: 'text', delta: defaultAnswer });
        return textResult(defaultAnswer) as FinalResult<T>;
      },
    };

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
        expect(parsed.arcs.length).toBeGreaterThanOrEqual(30);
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
        expect(narratorCall.text).toContain(target.title);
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

      // --- ACT 1: rumor (第一幕：白旗空船与霜廊暗香) ---
      let head = engine.getSave(saveId).activeHead!;
      const turn1 = await engine.createTurn(saveId, {
        headNodeId: head,
        input: '我向老船工打听幽月暗峰霜廊夜茶与岁末问诺风声。',
      });
      await engine.waitForTurn(turn1.turnId);
      const act1 = await verifyTurnAtStage(turn1.turnId, 1, 'rumor', target.acts[1]!.title);
      // Verify activeArcSourceRefs pulls next-act (Act 2) anchor into candidates and PromptLens storyTrace
      expect(act1.insp.candidates.some((c) => c.id === 'event.dongcang.youyue_frost_corridor_night_tea'
        && c.hits?.some((h) => h.channel === 'bound' && h.detail === 'active_arc'))).toBe(true);
      expect(act1.lensRecorded.storyTrace?.arcSources.some((s) => s.id === 'event.dongcang.youyue_frost_corridor_night_tea')).toBe(true);

      // Verify a neutral turn does NOT falsely escalate Act 1 -> Act 2 just because Act 2 was foreshadowed via active_arc
      const idleTurn = await engine.createTurn(saveId, {
        headNodeId: act1.head,
        input: '我在岸边石阶喝茶观水，暂不动作。',
      });
      await engine.waitForTurn(idleTurn.turnId);
      const stillAct1 = await verifyTurnAtStage(idleTurn.turnId, 1, 'rumor', target.acts[1]!.title);

      // --- ACT 2: escalation (第二幕：霜廊催契与潭影试剑) ---
      const turn2 = await engine.createTurn(saveId, {
        headNodeId: stillAct1.head,
        input: '我顺线追查幽月暗峰外缘霜廊催命账，核对账页去向。',
      });
      await engine.waitForTurn(turn2.turnId);
      const act2 = await verifyTurnAtStage(turn2.turnId, 2, 'escalation', target.acts[2]!.title);
      expect(act2.insp.candidates.some((c) => c.id === 'macro.dongcang.jingshui_frost_thaw_lantern_night'
        && c.hits?.some((h) => h.channel === 'bound' && h.detail === 'active_arc'))).toBe(true);

      // Create a clean Act-2 side branch from stillAct1.head before drawCrisis attaches to act2.head
      engine.switchBranch(saveId, stillAct1.head);
      const act2ForkTurn = await engine.createTurn(saveId, {
        headNodeId: stillAct1.head,
        input: '我另行查问幽月暗峰外缘霜廊催命账，先记下涉事水鬼名录。',
      });
      await engine.waitForTurn(act2ForkTurn.turnId);
      const act2Fork = await verifyTurnAtStage(act2ForkTurn.turnId, 2, 'escalation', target.acts[2]!.title);

      // Switch back to act2.head for main trunk Act 3 -> Act 4 progression
      engine.switchBranch(saveId, act2.head);

      // --- ACT 3: climax (第三幕：借月夺舍与魂绫暴走 via real periodic crisis p-dongcang-white-flags) ---
      const crisisCatalog = engine.crisisCatalog({ poolType: 'periodic', region: 'dongcang', realm: 'lianqi' });
      const gameState = engine.state(saveId);
      const crisisState = engine.listCrises(saveId);
      let drawSeed = '';
      for (let i = 0; i < 500; i++) {
        const candidate = 'e2e-white-flags-' + i;
        const picked = chooseCrisis(crisisCatalog, crisisState, gameState, { poolType: 'periodic' }, candidate);
        if (typeof picked === 'object' && picked.id === 'p-dongcang-white-flags') {
          drawSeed = candidate;
          break;
        }
      }
      expect(drawSeed).not.toBe('');
      const drawn = engine.drawCrisis(saveId, { poolType: 'periodic', seed: drawSeed });
      expect(drawn.crisis?.templateId).toBe('p-dongcang-white-flags');
      const crisisKey = drawn.crisis!.id;

      const turn3 = await engine.createTurn(saveId, {
        headNodeId: act2.head,
        input: '我赶赴运河埠查验白旗下的空粮船。',
      });
      await engine.waitForTurn(turn3.turnId);
      const act3 = await verifyTurnAtStage(turn3.turnId, 3, 'climax', target.acts[3]!.title);
      expect(act3.insp.candidates.some((c) => c.id === 'npc.dongcang.qi_zhuying'
        && c.hits?.some((h) => h.channel === 'bound' && h.detail === 'active_arc'))).toBe(true);
      expect(act3.insp.candidates.some((c) => c.id === 'event.dongcang.m2_adv_231'
        && c.hits?.some((h) => h.channel === 'bound' && h.detail === 'active_arc'))).toBe(true);
      // Realm-gated secret NPC (v3_qi_xiuhun, realm_visibility 2) must stay excluded for lianqi player
      expect(act3.lensRecorded.storyTrace?.arcSources.some((s) => s.id === 'npc.dongcang.v3_qi_xiuhun')).toBe(false);

      // --- ACT 4: aftermath (第四幕：残闸血契与冷石断盟) ---
      engine.patchCrisis(saveId, crisisKey, { stage: 'resolved', response: '破坞焚契，斩断水闸暗桩。' });
      const turn4 = await engine.createTurn(saveId, {
        headNodeId: act3.head,
        input: '风波平息后，我去查看石鞘巷互市护冷案与梅片寄鸽。',
      });
      await engine.waitForTurn(turn4.turnId);
      const act4 = await verifyTurnAtStage(turn4.turnId, 4, 'aftermath');
      expect(engine.activeStorySpines(saveId)[0]?.nextActTitle).toBeUndefined();

      // --- Branch Switch / Rewind Verification ---
      engine.switchBranch(saveId, act2Fork.head);
      expect(engine.activeStorySpines(saveId)[0]).toMatchObject({ arcId, currentStage: 2, currentPhase: 'escalation' });
      expect(await readHttpSpine()).toMatchObject({ arcId, currentStage: 2, currentPhase: 'escalation' });

      engine.switchBranch(saveId, act1.head);
      expect(engine.activeStorySpines(saveId)[0]).toMatchObject({ arcId, currentStage: 1, currentPhase: 'rumor' });
      expect(await readHttpSpine()).toMatchObject({ arcId, currentStage: 1, currentPhase: 'rumor' });

      engine.switchBranch(saveId, act4.head);
      expect(engine.activeStorySpines(saveId)[0]).toMatchObject({ arcId, currentStage: 4, currentPhase: 'aftermath' });

      // Verify frozen PromptLens after full engine restart preserves Act 4 storyTrace and blocks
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
});
