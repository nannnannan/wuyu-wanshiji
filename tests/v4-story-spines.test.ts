import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRuntime } from '../apps/server/src/api/index.ts';
import { assembleContext } from '../apps/server/src/context/index.ts';
import {
  activeStoryArcAnchorIds, clearStoryArcCatalogCache, formatActiveStoryArcPrompt, loadStoryArcCatalog,
  readDefaultStoryArcCatalog, storyArcFlagKey,
} from '../apps/server/src/domain/story-arcs/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { StoryArcTemplateSchema } from '../packages/shared/src/index.ts';
import type { ReadSnapshot } from '../packages/shared/src/index.ts';
import { defaultCleaner, makeReq, makeSnap, openFixture, rumor } from './context-fixture.ts';
import { makeBundle, tempDirectory } from './helpers.ts';
import { s5, say } from './s5-fixture.ts';
import { character, decoded, json, rejected } from './s6-fixture.ts';

describe('V4.0 Stage 6 Yin-Yang Balanced Multi-Act Story Spines', () => {
  it('Case 1: validates all 30 authored story spines against live world_master.db, crisis pools, and zero-leak rules', async () => {
    const validatorPath: string = '../scripts/validate_story_spines.mjs';
    const { validateStorySpines } = (await import(validatorPath)) as {
      validateStorySpines: () => { ok: boolean; errors: string[]; stats: Record<string, unknown> };
    };
    const report = validateStorySpines();
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.stats.totalSpines).toBe(30);
    expect(report.stats.totalActs).toBe(120);

    clearStoryArcCatalogCache();
    const rawFile = JSON.parse(readFileSync(new URL('../content/story-arcs/v4-story-spines.json', import.meta.url), 'utf8')) as {
      spines: unknown[];
    };
    const secrets = rawFile.spines.map((item) => StoryArcTemplateSchema.parse(item).secretUndercurrent);
    expect(secrets).toHaveLength(30);

    const publicCatalog = loadStoryArcCatalog();
    expect(publicCatalog).toHaveLength(30);
    const serialized = JSON.stringify(publicCatalog);
    expect(serialized).not.toContain('secretUndercurrent');
    for (const secret of secrets) expect(serialized).not.toContain(secret);
  });

  it('Case 2: enforces strict spoiler-free 4-act lifecycle, stance/note recording, and invalid-transition guards', () => {
    const f = s5();
    try {
      const saveId = f.save();
      const engine = f.engine;

      const catalog = engine.storyArcCatalog({ region: 'dongcang', realm: 'lianqi' });
      expect(catalog.length).toBeGreaterThanOrEqual(2);
      const first = catalog[0]!;
      expect(first.openingAct.stage).toBe(1);
      expect(first.actCount).toBe(4);
      expect(JSON.stringify(catalog)).not.toContain('secretUndercurrent');

      const initial = engine.listStoryArcs(saveId);
      expect(initial.totalCatalog).toBe(30);
      expect(initial.active).toHaveLength(0);
      expect(initial.noticed.length).toBeGreaterThanOrEqual(2);
      const targetArc = initial.noticed.find((a) => a.region === 'dongcang')!;
      expect(targetArc.visibleActs).toHaveLength(1);
      expect(targetArc.finalEcho).toBeNull();

      expect(() => engine.patchStoryArc(saveId, targetArc.id, { action: 'advance' })).toThrow();
      expect(() => engine.patchStoryArc(saveId, targetArc.id, { action: 'resolve' })).toThrow();
      expect(() => engine.patchStoryArc(saveId, 'arc.v4.missing.none', { action: 'activate' })).toThrow();

      const act1 = engine.patchStoryArc(saveId, targetArc.id, { action: 'activate', stance: 'warmth', note: '先替抄书铺护下旧图。' });
      expect(act1.status).toBe('active');
      expect(act1.stage).toBe(1);
      expect(act1.pinned).toBe(true);
      expect(act1.stance).toBe('warmth');
      expect(act1.note).toBe('先替抄书铺护下旧图。');
      expect(act1.visibleActs).toHaveLength(1);
      expect(act1.finalEcho).toBeNull();

      const act2 = engine.patchStoryArc(saveId, targetArc.id, { action: 'advance', stance: 'pragmatic' });
      expect(act2.stage).toBe(2);
      expect(act2.visibleActs).toHaveLength(2);
      expect(act2.finalEcho).toBeNull();

      const act3 = engine.patchStoryArc(saveId, targetArc.id, { action: 'advance' });
      expect(act3.stage).toBe(3);
      expect(act3.visibleActs).toHaveLength(3);

      const act4 = engine.patchStoryArc(saveId, targetArc.id, { action: 'advance', stance: 'warmth', note: '终局决断守住书城。' });
      expect(act4.stage).toBe(4);
      expect(act4.visibleActs).toHaveLength(4);
      expect(act4.finalEcho).toBeNull();

      expect(() => engine.patchStoryArc(saveId, targetArc.id, { action: 'advance' })).toThrow();

      const resolved = engine.patchStoryArc(saveId, targetArc.id, { action: 'resolve', stance: 'warmth' });
      expect(resolved.status).toBe('resolved');
      expect(resolved.stage).toBe(4);
      expect(resolved.pinned).toBe(false);
      expect(resolved.finalEcho).toBeTruthy();

      expect(() => engine.patchStoryArc(saveId, targetArc.id, { action: 'activate' })).toThrow();

      const reloaded = f.reopen().listStoryArcs(saveId);
      expect(reloaded.resolved.some((a) => a.id === targetArc.id && a.finalEcho === resolved.finalEcho)).toBe(true);
    } finally {
      f.cleanup();
    }
  });

  it('Case 3: isolates story-arc progression strictly per branch (switching branch rolls back cleanly)', async () => {
    const f = s5();
    try {
      const saveId = f.save();
      const engine = f.engine;
      const rootHead = engine.save(saveId).activeHead!;

      const turnA = await say(engine, saveId, '去青溪街巷走走。');
      const arcId = engine.listStoryArcs(saveId).noticed[0]!.id;
      engine.patchStoryArc(saveId, arcId, { action: 'activate', stance: 'warmth' });
      engine.patchStoryArc(saveId, arcId, { action: 'advance', stance: 'ruthless', note: '分支甲取狠辣路数' });
      expect(engine.listStoryArcs(saveId).active.find((a) => a.id === arcId)?.stage).toBe(2);

      engine.switchBranch(saveId, rootHead);
      const onRoot = engine.listStoryArcs(saveId);
      expect(onRoot.active).toHaveLength(0);
      expect(onRoot.noticed.some((a) => a.id === arcId)).toBe(true);

      engine.switchBranch(saveId, turnA.nodeId);
      const restoredA = engine.listStoryArcs(saveId).active.find((a) => a.id === arcId)!;
      expect(restoredA.stage).toBe(2);
      expect(restoredA.stance).toBe('ruthless');
      expect(restoredA.note).toBe('分支甲取狠辣路数');
    } finally {
      f.cleanup();
    }
  });

  it('Case 4: keeps legacy snapshots byte-identical while injecting spoiler-free current-act context & anchor boost for active arcs', async () => {
    const catalog = readDefaultStoryArcCatalog();
    expect(catalog.length).toBe(30);
    const spine = catalog[0]!;

    const f = openFixture({
      entries: [rumor('rumor.test.local', '街角茶话')],
      lore_relations: [],
      canon_facts: [],
    });
    try {
      const legacySnap = makeSnap(f.view.revision);
      expect(activeStoryArcAnchorIds(catalog, legacySnap.flags)).toEqual([]);
      expect(formatActiveStoryArcPrompt(catalog, legacySnap.flags, f.view)).toBe('');

      const legacyCtx = await assembleContext(makeReq(legacySnap, '在茶棚歇脚'), legacySnap, {
        lore: f.view, cleaner: defaultCleaner(), z1Core: '规约',
      });
      expect(legacyCtx.messages.map((m) => m.text).join('\n')).not.toContain('山海纪事·当前脉络');

      const activeSnap: ReadSnapshot = {
        ...legacySnap,
        flags: {
          ...legacySnap.flags,
          [storyArcFlagKey(spine.id, 'status')]: 'active',
          [storyArcFlagKey(spine.id, 'stage')]: 1,
          [storyArcFlagKey(spine.id, 'pinned')]: true,
          [storyArcFlagKey(spine.id, 'stance')]: 'warmth',
        },
      };
      const boosted = activeStoryArcAnchorIds(catalog, activeSnap.flags);
      expect(boosted).toEqual(spine.acts[0]!.activeAnchorIds);

      const activeCtx = await assembleContext(makeReq(activeSnap, '在茶棚歇脚'), activeSnap, {
        lore: f.view, cleaner: defaultCleaner(), z1Core: '规约',
      });
      const promptText = activeCtx.messages.map((m) => m.text).join('\n');
      expect(promptText).toContain('山海纪事·当前脉络');
      expect(promptText).toContain(spine.title);
      expect(promptText).toContain(spine.acts[0]!.title);
      expect(promptText).not.toContain(spine.acts[1]!.publicOmen);
      expect(promptText).not.toContain(spine.acts[2]!.publicOmen);
      expect(promptText).not.toContain(spine.acts[3]!.publicOmen);
    } finally {
      f.close();
    }
  });

  it('Case 5: serves spoiler-safe story-arc catalog and save endpoints over local HTTP API', async () => {
    const dir = tempDirectory();
    seedWorldMaster(join(dir.path, 'world_master.db'), makeBundle());
    const runtime = createRuntime({ dataDirectory: dir.path });
    const req = (path: string, init?: RequestInit) => runtime.app.request('http://127.0.0.1' + path, init);
    try {
      const catRes = await decoded(await req('/api/story-arcs/catalog?region=dongcang'), 'GET /api/story-arcs/catalog');
      expect(catRes.length).toBeGreaterThanOrEqual(5);
      expect(JSON.stringify(catRes)).not.toContain('secretUndercurrent');

      const created = await decoded(
        await req('/api/saves', json('POST', { name: '脉络测试档', mode: 'formal', character })),
        'POST /api/saves',
      );
      const listed = await decoded(
        await req(`/api/saves/${created.saveId}/story-arcs`),
        'GET /api/saves/:id/story-arcs',
      );
      expect(listed.totalCatalog).toBe(30);
      expect(listed.noticed.length).toBeGreaterThanOrEqual(2);

      const chosen = listed.noticed[0]!;
      const activated = await decoded(
        await req(`/api/saves/${created.saveId}/story-arcs/${chosen.id}`, json('PATCH', { action: 'activate', stance: 'warmth' })),
        'PATCH /api/saves/:id/story-arcs/:arcId',
      );
      expect(activated.status).toBe('active');
      expect(activated.stage).toBe(1);

      await rejected(
        await req(`/api/saves/${created.saveId}/story-arcs/arc.v4.nope.missing`, json('PATCH', { action: 'activate' })),
        404,
        'NOT_FOUND',
      );
      await rejected(
        await req(`/api/saves/${created.saveId}/story-arcs/${chosen.id}`, json('PATCH', { action: 'notice' })),
        409,
        'CONFLICT',
      );
    } finally {
      runtime.close();
      dir.cleanup();
    }
  });
});
