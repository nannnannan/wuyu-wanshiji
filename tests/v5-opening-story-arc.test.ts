import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { StoryArcCatalogSchema } from '../packages/shared/src/index.ts';
import { buildOpeningStoryArcPromptSlice, OPENING_BANNED_PHRASES } from '../apps/server/src/domain/opening/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { createEngine } from '../apps/server/src/engine/index.ts';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import type { FinalResult, ModelCall, RouteOptions } from '../apps/server/src/infra/router/index.ts';
import { makeBundle, tempDirectory } from './helpers.ts';
import { manualClock, textResult } from './s5-fixture.ts';

describe('V5.3 · Opening Stage-1 Story-Arc Subtle Foreshadowing', () => {
  it('builds clean Stage-1 regional opening hints for all 4 mortal regions without Stage 2-4 spoilers, secrets, or em-dashes', () => {
    const raw = JSON.parse(readFileSync(join(WORKSPACE_ROOT, 'content', 'story-arcs', 'arcs.json'), 'utf8')) as unknown;
    const catalog = StoryArcCatalogSchema.parse(raw);

    for (const region of ['dongcang', 'xihuang', 'nanman', 'beihai'] as const) {
      const slice = buildOpeningStoryArcPromptSlice(catalog, region, { maxArcs: 2 });
      expect(slice).toContain('【本域初起江湖风声');
      expect(slice).not.toContain('——');
      expect(slice).not.toContain('--');
      expect(slice).not.toMatch(/secretHint|content_secret|affinity_hidden|已解锁里层/u);
      for (const banned of OPENING_BANNED_PHRASES) {
        expect(slice).not.toContain(banned);
      }

      const regional = catalog.arcs.filter((a) => a.regions.includes(region) && a.scope === 'regional');
      expect(regional.length).toBeGreaterThan(0);
      expect(slice).toContain(regional[0]!.title);
      for (const act of regional[0]!.acts.filter((a) => a.stage >= 2)) {
        expect(slice).not.toContain(act.title);
      }
    }
  });

  it('threads Stage-1 story-arc slice into LLM opening Z2 prompt while keeping curated mode deterministic and blocking locked secrets', async () => {
    const tmp = tempDirectory();
    const worldFile = join(tmp.path, 'opening_arcs.db');
    const watchword = '太古绝密真名不可言传';
    const bundle = makeBundle();
    const dongLoc = bundle.entries.find((e) => e.category === 'location_city')!;
    const patchedEntries = bundle.entries.map((e) => e.id === dongLoc.id
      ? { ...e, content_secret: watchword, secret_gate: { flags: ['secret.opening_loc'] } }
      : e);
    seedWorldMaster(worldFile, { ...bundle, entries: patchedEntries });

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
          const text = '天衍元年立春晨时，东苍晨雾未散，石阶码头边的早市已经支起木案，茶水微沸。几名赶潮的船客低声聊起近来河港里几桩古怪传闻，你背着行囊立在渡口檐下，静静听着风声。';
          opts?.onEvent?.({ type: 'text', delta: text });
          return textResult(text) as FinalResult<T>;
        },
      },
    });

    try {
      const created = engine.createSave({
        name: '开局暗流验证',
        mode: 'formal',
        character: {
          name: '苏问津',
          originRegion: 'dongcang',
          startingLocationId: dongLoc.id,
          obsession: '探看运河风波',
          pastLifeRefs: [],
          talents: [],
        },
      });
      const res = await engine.createOpening(created.saveId, { mode: 'llm' });
      expect(res.effectiveMode).toBe('llm');

      const openingCall = calls.find((c) => c.role === 'narrator')!;
      expect(openingCall).toBeDefined();
      const promptJoined = openingCall.messages.map((m) => m.text).join('\n');
      expect(promptJoined).toContain('【本域初起江湖风声');
      expect(promptJoined).toContain('幽月暗峰白旗夺魂与魂绫血路');
      expect(promptJoined).not.toContain('——');
      expect(promptJoined).not.toContain(watchword);
      expect(promptJoined).not.toMatch(/secretHint|content_secret|affinity_hidden/u);
    } finally {
      engine.close();
      tmp.cleanup();
    }
  });
});
