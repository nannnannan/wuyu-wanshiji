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
import { RouterError } from '../apps/server/src/infra/router/index.ts';
import type { FinalResult, ModelCall, RouteOptions } from '../apps/server/src/infra/router/index.ts';
import { makeBundle, npcId, tempDirectory } from './helpers.ts';
import { defaultAnswer as fixtureDefault, manualClock, textResult } from './s5-fixture.ts';

type PackEntry = ReturnType<typeof makeBundle>['entries'][number];

function loadDongcangAnnualBundle(secretWatchword: string) {
  const arcsPath = join(WORKSPACE_ROOT, 'content', 'story-arcs', 'arcs.json');
  const catalog = StoryArcCatalogSchema.parse(JSON.parse(readFileSync(arcsPath, 'utf8')) as unknown);
  const target = catalog.arcs.find((a) => a.id === 'arc.dongcang.01_darkpeak_canal_and_silk')!;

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

  // Ensure a clean location_city exists in dongcang and xihuang for region scopes
  if (!bundle.entries.some((e) => e.id === 'loc.dongcang.tongzui_stele_embankment')) {
    throw new Error('Missing loc.dongcang.tongzui_stele_embankment in closure');
  }
  return { target, bundle, secrets };
}

describe('V5.1 · Annual Living World Story-Arc Integration', () => {
  it('injects active regional story spines into macro.tiandao, macro.region, macro.faction, and chronicle without cross-region or secret leaks', async () => {
    const watchword = '太古玄石九幽暗诏';
    const { target, bundle, secrets } = loadDongcangAnnualBundle(watchword);
    const tmp = tempDirectory();
    const worldFile = join(tmp.path, 'world_annual_arcs.db');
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
          if (call.role === 'chronicle.historian' && call.scope === 'personal') {
            throw new RouterError('parse');
          }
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
                      ? { sensory: '风冷堤静。', crowd: '船工散去。', weather: '冷雨', rumors: [], offstage: [] }
                      : call.role === 'npc_intent'
                        ? { npcId, stance: '守渡', desire: '留心船只', beat: '低声答话', emotion: '沉静', withhold: [] }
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
            return textResult('是岁东苍渡口白旗空船风波未平。') as FinalResult<T>;
          }
          opts?.onEvent?.({ type: 'text', delta: fixtureDefault });
          return textResult(fixtureDefault) as FinalResult<T>;
        },
      },
    });

    const msgText = (call: ModelCall) => call.messages.map((m) => m.text).join('\n');

    try {
      const { saveId } = engine.createSave({
        name: '跨年主线推演',
        mode: 'formal',
        character: { name: '归舟', originRegion: 'dongcang', obsession: '护渡安船', pastLifeRefs: [], talents: [], openingHeroineId: npcId },
      });
      engine.patchCrisisConfig(saveId, { irregularEnabled: false });

      // Trigger Act 2 and draw real periodic crisis p-dongcang-white-flags -> Act 3 (climax)
      const t1 = await engine.createTurn(saveId, {
        headNodeId: engine.getSave(saveId).activeHead!,
        input: '我顺线追查幽月暗峰外缘霜廊催命账。',
      });
      await engine.waitForTurn(t1.turnId);

      const cat = engine.crisisCatalog();
      const state = engine.state(saveId);
      const cState = engine.listCrises(saveId);
      let seed = '';
      for (let i = 0; i < 1200; i++) {
        const cand = 'annual-wf-' + i;
        const picked = chooseCrisis(cat, cState, state, { poolType: 'periodic' }, cand);
        if (typeof picked === 'object' && picked.id === 'p-dongcang-white-flags') { seed = cand; break; }
      }
      expect(seed).not.toBe('');
      engine.drawCrisis(saveId, { poolType: 'periodic', seed });

      const res = await engine.advanceYear(saveId);
      if ('locked' in res) throw new Error(res.reason);
      expect(await engine.waitForSeasonJob(saveId, res.jobId)).toBe('committed');

      // 1. macro.tiandao sees story_spines at Stage 3 (climax)
      const tiandaoCall = calls.find((c) => c.role === 'macro.tiandao')!;
      expect(tiandaoCall).toBeDefined();
      const tiandaoText = msgText(tiandaoCall);
      expect(tiandaoText).toContain('story_spines');
      expect(tiandaoText).toContain(target.id);
      expect(tiandaoText).toContain(target.title);
      expect(tiandaoText).toContain('"stage":3');

      // 2. macro.region (dongcang) sees region_story_spines, while macro.region (xihuang) does NOT see Dongcang's spine
      const dongCall = calls.find((c) => c.role === 'macro.region' && c.scope === 'region:dongcang')!;
      const xiCall = calls.find((c) => c.role === 'macro.region' && c.scope === 'region:xihuang')!;
      expect(dongCall).toBeDefined();
      expect(xiCall).toBeDefined();
      expect(msgText(dongCall)).toContain('region_story_spines');
      expect(msgText(dongCall)).toContain(target.title);
      expect(msgText(xiCall)).not.toContain(target.title);

      // 3. macro.faction (youyue_darkpeak_oath_court) is promoted & receives faction_story_spines
      const factionCall = calls.find((c) => c.role === 'macro.faction' && c.scope === 'faction:sect.dongcang.youyue_darkpeak_oath_court')!;
      expect(factionCall).toBeDefined();
      expect(msgText(factionCall)).toContain('faction_story_spines');
      expect(msgText(factionCall)).toContain(target.title);

      // 4. chronicle.historian receives active spine for world & region:dongcang, NOT region:xihuang
      const worldChronCall = calls.find((c) => c.role === 'chronicle.historian' && c.scope === 'world')!;
      const dongChronCall = calls.find((c) => c.role === 'chronicle.historian' && c.scope === 'region:dongcang')!;
      const xiChronCall = calls.find((c) => c.role === 'chronicle.historian' && c.scope === 'region:xihuang')!;
      expect(msgText(worldChronCall)).toContain(`因果主线《${target.title}》（第3幕·劫难高潮`);
      expect(msgText(dongChronCall)).toContain(`因果主线《${target.title}》（第3幕·劫难高潮`);
      expect(msgText(xiChronCall)).not.toContain(target.title);

      // 5. fallbackChronicle on personal scope includes clean story-arc line
      const chronicles = engine.listChronicle(saveId);
      const personalChron = chronicles.find((c) => c.scope === 'personal')!;
      expect(personalChron.text).toContain(`因果主线《${target.title}》（第3幕·劫难高潮`);

      // 6. Strict zero em-dash and zero secret/watchword leakage across non-actor macro/chronicle outputs & saved chronicles
      for (const call of calls) {
        const text = msgText(call);
        expect(text).not.toContain('——');
        expect(text).not.toContain('secretHint');
        if (call.role === 'macro.tiandao' || call.role === 'chronicle.historian' || call.role === 'macro.region' || call.role === 'macro.faction') {
          if (call.role !== 'macro.tiandao') {
            for (const s of secrets) expect(text).not.toContain(s);
          }
          // Even in tiandao, the story_spines JSON block itself must never include watchword or secretHint
          const spineMatch = /\{"kind":"story_spines".*?\n/u.exec(text)?.[0] ?? '';
          for (const s of secrets) expect(spineMatch).not.toContain(s);
        }
      }
      for (const row of chronicles) {
        expect(row.text).not.toContain('——');
        for (const s of secrets) expect(row.text).not.toContain(s);
      }
    } finally {
      engine.close();
      tmp.cleanup();
    }
  });
});
