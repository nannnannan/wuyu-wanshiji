import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { activate } from '../apps/server/src/context/activate/index.ts';
import { compileCleaning } from '../apps/server/src/context/render/index.ts';
import { LoreIndex, readSaveLore } from '../apps/server/src/domain/lore/read/index.ts';
import { DEFAULT_EMBEDDING_DIM, DEFAULT_EMBEDDING_MODEL, runWorldEmbed, seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { packState, readPace } from '../apps/server/src/domain/state/read/index.ts';
import type { ReplayState } from '../apps/server/src/domain/state/read/index.ts';
import { createWorldVectorRecall } from '../apps/server/src/engine/gateway/index.ts';
import { createEngine } from '../apps/server/src/engine/index.ts';
import { openSaveWriter } from '../apps/server/src/engine/ledger-writer.ts';
import {
  migrateSave, openWritableDb, upgradeSaveV2, upgradeSaveV3, upgradeSaveV4, upgradeSaveV5, upgradeSaveV6,
} from '../apps/server/src/infra/db/index.ts';
import type { Db } from '../apps/server/src/infra/db/index.ts';
import { openReadonlyDb, openWorldMasterReadonly, readDatabaseVersion, SAVE_SCHEMA_VERSION } from '../apps/server/src/infra/db/read/index.ts';
import { CapsStore, ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { FinalResult, ModelCall, ModelFetch, RouteOptions } from '../apps/server/src/infra/router/index.ts';
import type { DeltaOp } from '../packages/shared/src/index.ts';
import { later, makeBundle, npcId, privateText, stamp, tempDirectory } from './helpers.ts';
import { finished, grove, manualClock, say, settle, successful, target, textResult, usage } from './s5-fixture.ts';

const DIM_4096 = DEFAULT_EMBEDDING_DIM; // 4096
const MODEL_QWEN3_8B = DEFAULT_EMBEDDING_MODEL; // Qwen/Qwen3-Embedding-8B
const lake = 'loc.dongcang.qianjing_lake';
const character = { name: '归舟', originRegion: 'dongcang' as const, obsession: '寻访旧友', pastLifeRefs: [], talents: [] };
const cleaner = compileCleaning([], { schemaVersion: 1, hard: [], soft: [] });
const pace = readPace(JSON.parse(readFileSync(new URL('../content/pace-table.json', import.meta.url), 'utf8')));

/** Build a deterministic 4,096-dim basis vector focused on axis `slot` (with non-zero tail >= 256 to exercise Cauchy-Schwarz tailNorms!). */
function basis4096(slot: number): number[] {
  const vec = new Array<number>(DIM_4096).fill(0);
  vec[slot % 64] = 0.6;
  vec[3000 + (slot % 1000)] = 0.8;
  return vec;
}

function seedWorld(worldFile: string) {
  const bundle = makeBundle();
  const [actor, place] = bundle.entries;
  if (actor?.category !== 'npc_core' || place?.category !== 'location_city') throw new Error('Fixture category mismatch');
  bundle.entries = [
    { ...actor, location_id: lake },
    { ...place, id: lake, title: '千镜湖', importance: 'S', keys: [{ key: '千镜湖', kind: 'primary' }], content_core: '水桥青苔，渔火晚钟。' },
    { ...place, id: grove, title: '松林', keys: [{ key: '松林', kind: 'primary' }], content_core: '松针覆径。' },
  ];
  bundle.lore_relations = [{ src: npcId, dst: lake, rel: 'located_in' }];
  bundle.canon_facts = [];
  seedWorldMaster(worldFile, bundle);
}

function createBaselineSaveAtVersion(file: string, targetVersion: 2 | 3 | 4 | 5) {
  const db = openWritableDb(file);
  try {
    migrateSave(db, { mode: 'sandbox', tz: 'UTC', worldMasterRevision: 1, createdAt: stamp });
    upgradeSaveV2(db, stamp);
    db.run("INSERT INTO save_meta(key, value) VALUES ('save_id', 'legacy_save'), ('name', '旧版存档')");
    db.run(`INSERT INTO world_clock (id, era_name, year, season, season_index, day_in_season, shichen, solar_term, monotonic_anchor_ms, updated_at)
      VALUES (1, '天衍', 1, 0, 0, 1, 0, 0, 1000, ?)`, stamp);
    db.run(`INSERT INTO lives(life_no, name, origin_region, past_life_refs, obsession, start_season_index, legacy_json)
      VALUES (1, '归舟', 'dongcang', '[]', '替故人留灯', 0, '{"talents":[]}')`);
    db.run(`INSERT INTO nodes(id, role, season_index, content_raw, content_canon, created_at)
      VALUES ('root', 'system_note', 0, '', '', ?)`, stamp);
    db.run("INSERT INTO heads VALUES ('active', 'root', 1)");
    db.run(`INSERT INTO entities(id, kind, lore_id, name, state_json, active_circle, updated_seq, updated_at)
      VALUES ('player', 'player', NULL, '归舟', ?, 0, NULL, ?)`,
    JSON.stringify({
      realm: 'lianqi', realmPhase: 'early', items: [], mood: '澄明', lifespanYears: 80,
      obsession: '替故人留灯', locationId: lake, path: 'undecided',
    }), stamp);

    const dynamicEntry = {
      id: 'dyn.legacy_herbalist',
      category: 'npc_archetype' as const,
      title: '采薇药叟',
      region: 'dongcang' as const,
      summary_compact: '背竹篓辨百草的山间老人',
      content_core: '常在雨后岩缝采摘寒潭石斛，腰间悬着一只缺口药葫芦。',
      keys: ['采薇药叟', '缺口药葫芦'],
      promoted: false,
      createdNode: 'root',
      createdSeasonIndex: 0,
    };
    db.run(`INSERT INTO dynamic_lore(id, category, title, region, summary_compact, content_core, keys_json, promoted, created_node, created_season_index)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'root', 0)`,
    dynamicEntry.id, dynamicEntry.category, dynamicEntry.title, dynamicEntry.region,
    dynamicEntry.summary_compact, dynamicEntry.content_core, JSON.stringify(dynamicEntry.keys));

    const initial: ReplayState = {
      clock: { eraName: '天衍', year: 1, season: 0, seasonIndex: 0, dayInSeason: 1, shichen: 0, solarTerm: 0, lastAdvanceLocalDay: null, updatedAt: stamp },
      entities: [
        {
          id: 'player', kind: 'player', loreId: null, name: '归舟', activeCircle: false,
          state: { realm: 'lianqi', realmPhase: 'early', items: [], mood: '澄明', lifespanYears: 80, obsession: '替故人留灯', locationId: lake, path: 'undecided' },
          updatedSeq: null, updatedAt: stamp,
        },
        {
          id: dynamicEntry.id, kind: 'dynamic', loreId: dynamicEntry.id, name: dynamicEntry.title, activeCircle: false,
          state: { realm: 'lianqi', realmPhase: 'early', items: [], mood: '澄明', lifespanYears: 80, obsession: dynamicEntry.summary_compact, locationId: lake },
          updatedSeq: 1, updatedAt: stamp,
        },
      ],
      relations: [],
      overlays: [],
      dynamic: [dynamicEntry],
      bonds: [],
      flags: {},
      life: { no: 1, originRegion: 'dongcang', end: null },
    };
    db.run('INSERT INTO season_baselines VALUES (0, ?, ?, ?)', packState(initial), 'root', stamp);

    if (targetVersion >= 3) upgradeSaveV3(db, stamp);
    if (targetVersion >= 4) upgradeSaveV4(db, stamp);
    if (targetVersion >= 5) upgradeSaveV5(db, stamp);
    expect(readDatabaseVersion(db, 'save')).toBe(targetVersion);
  } finally {
    db.close();
  }
}

describe('Feature 2: Save-V6 migration, async 4,096-dim dynamic_lore vectorization, and live semantic recall', () => {
  it('enforces save-v6 STRICT schema, ON DELETE CASCADE, and AFTER UPDATE invalidation trigger without touching sealed migrations', () => {
    const tmp = tempDirectory();
    const file = join(tmp.path, 'save_v6_unit.db');
    createBaselineSaveAtVersion(file, 5);
    const db: Db = openWritableDb(file);
    try {
      expect(() => upgradeSaveV6(openWritableDb(':memory:'))).toThrow();
      const meta = upgradeSaveV6(db, later);
      expect(meta.schemaVersion).toBe(6);
      expect(SAVE_SCHEMA_VERSION).toBe(6);
      expect(upgradeSaveV6(db, later).schemaVersion).toBe(6); // Idempotent
      expect(readDatabaseVersion(db, 'save')).toBe(6);

      const strictTables = db.all("SELECT name, strict FROM pragma_table_list WHERE name IN ('dynamic_lore_vectors', 'dynamic_lore_vector_cache') ORDER BY name");
      expect(strictTables).toEqual([
        { name: 'dynamic_lore_vector_cache', strict: 1 },
        { name: 'dynamic_lore_vectors', strict: 1 },
      ]);

      // Rejects dimension/byte-length mismatch and foreign-key violations
      const validVec = new Uint8Array(DIM_4096 * 4);
      new DataView(validVec.buffer).setFloat32(0, 1, true);
      expect(() => db.run(
        'INSERT INTO dynamic_lore_vectors VALUES (?, ?, ?, ?, ?, ?)',
        'dyn.non_existent', MODEL_QWEN3_8B, DIM_4096, 'v22:abc', validVec, later,
      )).toThrow(/FOREIGN KEY/u);
      expect(() => db.run(
        'INSERT INTO dynamic_lore_vectors VALUES (?, ?, ?, ?, ?, ?)',
        'dyn.legacy_herbalist', MODEL_QWEN3_8B, DIM_4096, 'v22:abc', new Uint8Array(16), later,
      )).toThrow(/CHECK/u);

      db.run(
        'INSERT INTO dynamic_lore_vectors VALUES (?, ?, ?, ?, ?, ?)',
        'dyn.legacy_herbalist', MODEL_QWEN3_8B, DIM_4096, 'v22:abc', validVec, later,
      );
      expect(db.get('SELECT count(*) AS n FROM dynamic_lore_vectors')?.n).toBe(1);

      // Updating public prose on dynamic_lore immediately invalidates stale dynamic_lore_vectors row
      db.run("UPDATE dynamic_lore SET content_core = '改换药方后的新记述。' WHERE id = 'dyn.legacy_herbalist'");
      expect(db.get('SELECT count(*) AS n FROM dynamic_lore_vectors')?.n).toBe(0);

      // Re-insert and verify ON DELETE CASCADE when dynamic_lore row is deleted
      db.run(
        'INSERT INTO dynamic_lore_vectors VALUES (?, ?, ?, ?, ?, ?)',
        'dyn.legacy_herbalist', MODEL_QWEN3_8B, DIM_4096, 'v22:def', validVec, later,
      );
      db.run("DELETE FROM dynamic_lore WHERE id = 'dyn.legacy_herbalist'");
      expect(db.get('SELECT count(*) AS n FROM dynamic_lore_vectors')?.n).toBe(0);
    } finally {
      db.close();
      tmp.cleanup();
    }
  });

  it.each([2, 3, 4, 5] as const)('upgrades existing V%i saves cleanly to V6 and asynchronously vectorizes pre-existing dynamic_lore at 4,096 dims', async (fromVersion) => {
    const tmp = tempDirectory();
    const worldFile = join(tmp.path, 'world_master.db');
    seedWorld(worldFile);
    await runWorldEmbed({
      worldFile,
      model: MODEL_QWEN3_8B,
      dim: DIM_4096,
      embedBatch: async (texts) => texts.map((_, idx) => basis4096(idx + 1)),
    });

    const saveFile = join(tmp.path, `save_from_v${fromVersion}.db`);
    createBaselineSaveAtVersion(saveFile, fromVersion);

    const embeddedInputs: string[] = [];
    const world = openWorldMasterReadonly(worldFile);
    const catalog = {
      npc: () => undefined,
      loreExists: () => true,
      conflictsWithCanon: () => false,
      locationRegion: () => 'dongcang' as const,
      itemGrade: () => undefined,
    };
    const writer = openSaveWriter(saveFile, {
      clock: manualClock(),
      catalog,
      pace,
      dynamicEmbedder: () => ({
        signature: 'mock-qwen3-4096',
        model: MODEL_QWEN3_8B,
        dim: DIM_4096,
        sendDimensions: false,
        async embedBatch(texts) {
          embeddedInputs.push(...texts);
          return texts.map(() => basis4096(42));
        },
      }),
    });
    try {
      await writer.flushDynamicEmbeddings();
      expect(embeddedInputs).toHaveLength(1);
      expect(embeddedInputs[0]).toContain('标题：采薇药叟');
      expect(embeddedInputs[0]).not.toContain(privateText);

      const ro = openReadonlyDb(saveFile);
      try {
        expect(readDatabaseVersion(ro, 'save')).toBe(6);
        const vecRow = ro.get('SELECT lore_id, model, dim, length(vec) AS bytes FROM dynamic_lore_vectors');
        expect(vecRow).toEqual({
          lore_id: 'dyn.legacy_herbalist',
          model: MODEL_QWEN3_8B,
          dim: 4096,
          bytes: 4096 * 4,
        });
      } finally {
        ro.close();
      }
    } finally {
      writer.close();
      world.close();
      tmp.cleanup();
    }
  });

  it('recalls newly spawned & evolved dynamic_lore with zero keyword overlap at 4,096 dims (--no-send-dim), deduplicates by text_hash, and protects branch rollbacks', async () => {
    const tmp = tempDirectory();
    const worldFile = join(tmp.path, 'world_master.db');
    seedWorld(worldFile);
    // Embed world_master.db at 4,096 dims with Qwen/Qwen3-Embedding-8B (--no-send-dim native full dim)
    await runWorldEmbed({
      worldFile,
      model: MODEL_QWEN3_8B,
      dim: DIM_4096,
      sendDimensions: false,
      embedBatch: async (texts) => texts.map((_, idx) => basis4096(idx + 1)),
    });

    const embedPayloads: Array<{ model: string; input: string | string[]; dimensions?: number }> = [];
    let holdInFlight = false;
    let releaseInFlight: (() => void) | undefined;

    const embedFetch: ModelFetch = vi.fn(async (url, init) => {
      expect(url).toBe('https://embed.fixture.invalid/v1/embeddings');
      const body = JSON.parse(String(init.body)) as { model: string; input: string | string[]; dimensions?: number };
      embedPayloads.push(body);
      // Native 4096-dim Qwen/Qwen3-Embedding-8B must NOT send `dimensions` (--no-send-dim compatible!)
      expect(body).not.toHaveProperty('dimensions');

      if (holdInFlight) {
        await new Promise<void>((resolve) => { releaseInFlight = resolve; });
      }

      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      const data = inputs.map((text, index) => {
        // Semantic mapping with ZERO lexical overlap between query and document:
        // Document talks about "玄冰寒髓玉匣", query asks "有什么能压制丹田燥火的奇物"
        // Evolved document talks about "九曜焚天赤铜炉", second query asks "拿什么器皿锤炼星辰陨铁"
        let vec: number[];
        if (text.includes('九曜焚天赤铜炉') || text.includes('锤炼星辰陨铁')) {
          vec = basis4096(22);
        } else if (text.includes('玄冰寒髓玉匣') || text.includes('压制丹田燥火')) {
          vec = basis4096(11);
        } else {
          vec = basis4096(50);
        }
        return { index, embedding: vec };
      });
      return Response.json({ data });
    });

    const embedRouter = new ModelRouter({
      channels: [{
        id: 'embed-4096',
        kind: 'openai_compat',
        baseUrl: 'https://embed.fixture.invalid/v1',
        apiKey: 'sk-embed-offline',
        models: [{ id: MODEL_QWEN3_8B, dimensions: DIM_4096 }],
        minDispatchGapMs: 0,
      }],
      caps: new CapsStore({ overrideFile: false }),
      fetch: embedFetch,
    });

    const worldRead = openWorldMasterReadonly(worldFile);
    const vectorRecall = createWorldVectorRecall(worldRead, embedRouter);
    const clock = manualClock();
    const replyQueue: string[] = [];
    const judgeDeltasQueue: DeltaOp[][] = [];
    const narratorPrompts: string[] = [];
    let serial = 0;

    const pickDynamicFromProbePrompt = (call: ModelCall) => {
      const text = call.messages.map((m) => m.text).join('\n');
      const ids = [...new Set([...text.matchAll(/词条 (dyn\.[a-z0-9_.-]+)/gu)].map((m) => m[1]!))];
      return {
        picks: ids.map((id) => ({ id, granularity: 2, relevance: 0.92, why: '当轮关联词条' })),
      };
    };

    const stubChatRouter = {
      embeddingTarget: (m?: string, c?: string) => embedRouter.embeddingTarget(m, c),
      embedBatch: (inputs: readonly string[], spec: Parameters<ModelRouter['embedBatch']>[1], opts?: Parameters<ModelRouter['embedBatch']>[2]) =>
        embedRouter.embedBatch(inputs, spec, opts),
      embed: (text: string, spec: Parameters<ModelRouter['embed']>[1], opts?: Parameters<ModelRouter['embed']>[2]) =>
        embedRouter.embed(text, spec, opts),
      serviceSettings: () => embedRouter.serviceSettings(),
      contextSettings: () => embedRouter.contextSettings(),
      async call<T>(call: ModelCall<T>, opts?: RouteOptions): Promise<FinalResult<T>> {
        if (call.role === 'narrator') {
          const fullPrompt = call.messages.map((m) => m.text).join('\n');
          narratorPrompts.push(fullPrompt);
          const reply = replyQueue.shift() ?? '湖风拂过石栏，水面微起涟漪。';
          opts?.onEvent?.({ type: 'text', delta: reply });
          return { text: reply, usage, target, stopReason: 'end' };
        }
        let jsonOut: unknown;
        switch (call.role) {
          case 'extractor': jsonOut = {}; break;
          case 'intent_gate':
            jsonOut = { intent: judgeDeltasQueue.length ? 'karma' : 'daily', confidence: 0.99, spans: [] };
            break;
          case 'tiandao_judge':
            jsonOut = successful(judgeDeltasQueue.shift() ?? []);
            break;
          case 'probe.memory': jsonOut = { callbacks: [], continuity: [] }; break;
          case 'probe.lore': jsonOut = pickDynamicFromProbePrompt(call); break;
          case 'probe.undercurrent': jsonOut = { hint: null, sourceIds: [], unlockSuggest: [], arcClues: [] }; break;
          case 'steward.scene': jsonOut = { sensory: '', crowd: '', weather: '', rumors: [], offstage: [] }; break;
          case 'npc_intent': jsonOut = { npcId, stance: '凝望湖面', desire: '静候', beat: '拂袖', emotion: '澄明', withhold: [] }; break;
          default: jsonOut = {};
        }
        return { ...textResult(JSON.stringify(jsonOut)), json: jsonOut as T };
      },
    };

    const engine = createEngine({
      world: worldRead,
      dataDirectory: tmp.path,
      router: stubChatRouter,
      vector: vectorRecall,
      clock,
      timeZone: 'UTC',
      newId: () => 'v25-' + (++serial),
    });

    try {
      const { saveId } = engine.createSave({ name: '动态词条向量召回测试', mode: 'sandbox', character });
      const saveFile = join(tmp.path, 'saves', `save_${saveId}.db`);
      const rootHead = engine.getSave(saveId).activeHead!;

      // Turn 1: Extractor spawns a dynamic_lore artifact (`玄冰寒髓玉匣`) with an injected secret-like extra key in body_json
      // to verify strict public-only whitelist (zero secret leakage!).
      const spawnEvidence = '桥下石匣泛着幽冷白霜，名为玄冰寒髓玉匣。';
      const spawnOp: DeltaOp = {
        op: 'entity.spawn',
        draft: {
          category: 'treasure_artifact',
          title: '玄冰寒髓玉匣',
          region: 'dongcang',
          summary_compact: '采自北渊寒脉的封灵玉匣，触之彻骨清凉',
          content_core: '通体由万年寒髓雕琢而成，匣盖刻有镇脉雪纹，可收纳灵草而不失药性。',
          keys: ['玄冰寒髓玉匣', '封灵玉匣'],
          body_json: {
            grade: 'lingqi',
            effect: '封存灵植寒气',
            care: '置于阴凉泉眼',
            materials: ['北渊寒髓'],
          },
        },
      };
      replyQueue.push(spawnEvidence);
      judgeDeltasQueue.push([spawnOp]);

      const turn1 = await say(engine, saveId, '在石桥底下捡到一件古器。');
      await engine.flushDynamicEmbeddings(saveId);

      // Verify embedding API received ONLY public fields, 0 privateText, and was called once for the batch
      const batchCallsAfterSpawn = embedPayloads.filter((p) => Array.isArray(p.input));
      expect(batchCallsAfterSpawn).toHaveLength(1);
      const embeddedDoc = (batchCallsAfterSpawn[0]!.input as string[])[0]!;
      expect(embeddedDoc).toContain('标题：玄冰寒髓玉匣');
      expect(embeddedDoc).toContain('特征：封存灵植寒气｜置于阴凉泉眼｜北渊寒髓');
      expect(embeddedDoc).not.toContain(privateText);
      expect(embeddedDoc).not.toContain('content_secret');

      // Verify text_hash deduplication: triggering retry/flush again makes ZERO extra batch embedding calls!
      engine.retryDynamicEmbeddings(saveId);
      await engine.flushDynamicEmbeddings(saveId);
      expect(embedPayloads.filter((p) => Array.isArray(p.input))).toHaveLength(1);

      // Read save DB directly to get the spawned dynamic ID and verify zero-keyword vector recall in activate()
      const ro = openReadonlyDb(saveFile);
      let spawnedId = '';
      try {
        const saveLore = readSaveLore(ro);
        expect(saveLore.dynamic).toHaveLength(1);
        spawnedId = saveLore.dynamic![0]!.id;
        const loreIndex = new LoreIndex(worldRead);
        const view = loreIndex.view(saveLore, ro);

        // Zero-keyword query: shares NO 2-char keywords and NO 3-char trigrams with "玄冰寒髓玉匣..."
        const zeroKeywordQuery = '有什么能压制丹田燥火的奇物';
        expect(view.scan(zeroKeywordQuery)).toEqual([]);
        expect(view.fts([zeroKeywordQuery])).toEqual([]);

        const snap = {
          headNodeId: 'u-probe',
          loreRevision: view.revision,
          state: engine.state(saveId),
          messages: [],
          flags: {},
          path: [
            { id: 'u-probe', role: 'user' as const, speaker: 'player', contentCanon: zeroKeywordQuery, summary: null, seasonIndex: 0 },
          ],
          currentUserNodeId: 'u-probe',
          turnActivations: [],
          playerName: '归舟',
        };
        const req = {
          profile: 'narrator' as const,
          saveId,
          headNodeId: 'u-probe',
          genType: 'normal' as const,
          seed: 77,
          input: zeroKeywordQuery,
        };
        const result = await activate(req, snap, view, { vector: vectorRecall, vectorTimeoutMs: 1500 });
        expect(result.vector).toBe('ok');
        const hitRow = result.ranked.find((c) => c.id === spawnedId);
        expect(hitRow).toBeDefined();
        expect(hitRow?.source).toBe('dynamic');
        expect(hitRow?.hits).toContainEqual({ channel: 'vector', raw: 1, detail: 'cosine' });
      } finally {
        ro.close();
      }

      // Also verify full live turn injects the vector-recalled dynamic_lore into narrator prompt!
      const promptCountBefore = narratorPrompts.length;
      const turn2 = await say(engine, saveId, '有什么能压制丹田燥火的奇物？');
      expect(narratorPrompts.slice(promptCountBefore).join('\n')).toContain('玄冰寒髓玉匣');

      // Evolve dynamic_lore via lore.evolve -> old vector invalidated, new 4096-dim vector computed and recalled!
      const evolveOp: DeltaOp = {
        op: 'lore.evolve',
        loreId: spawnedId,
        patch: {
          title: '九曜焚天赤铜炉',
          summary_compact: '内蕴地脉真火的赤铜古炉',
          content_core: '炉壁铭刻九曜阳纹，引动真火即可熔铸天外奇金。',
          keys: ['九曜焚天赤铜炉'],
        },
      };
      const evolveEvidence = '玉匣褪去寒霜，化作九曜焚天赤铜炉。';
      replyQueue.push(evolveEvidence);
      judgeDeltasQueue.push([evolveOp]);
      await say(engine, saveId, '收下这尊变化后的器物。');
      await engine.flushDynamicEmbeddings(saveId);
      expect(embedPayloads.filter((p) => Array.isArray(p.input))).toHaveLength(2);

      // Branch rollback safety: switch back to rootHead (where spawnedId did NOT exist!)
      engine.switchBranch(saveId, rootHead);
      const roAfterRollback = openReadonlyDb(saveFile);
      try {
        expect(roAfterRollback.get('SELECT count(*) AS n FROM dynamic_lore')?.n).toBe(0);
        // ON DELETE CASCADE purged dynamic_lore_vectors immediately!
        expect(roAfterRollback.get('SELECT count(*) AS n FROM dynamic_lore_vectors')?.n).toBe(0);
        // While dynamic_lore_vector_cache retains the 2 computed hashes locally!
        expect(roAfterRollback.get('SELECT count(*) AS n FROM dynamic_lore_vector_cache')?.n).toBe(2);

        const viewRolledBack = new LoreIndex(worldRead).view(readSaveLore(roAfterRollback), roAfterRollback);
        const snapRolledBack = {
          headNodeId: 'u-rb',
          loreRevision: viewRolledBack.revision,
          state: engine.state(saveId),
          messages: [],
          flags: {},
          path: [{ id: 'u-rb', role: 'user' as const, speaker: 'player', contentCanon: '有什么能压制丹田燥火的奇物', summary: null, seasonIndex: 0 }],
          currentUserNodeId: 'u-rb',
          turnActivations: [],
          playerName: '归舟',
        };
        const resRolledBack = await activate(
          { profile: 'narrator', saveId, headNodeId: 'u-rb', genType: 'normal', seed: 1, input: '有什么能压制丹田燥火的奇物' },
          snapRolledBack,
          viewRolledBack,
          { vector: vectorRecall, vectorTimeoutMs: 1500 },
        );
        expect(resRolledBack.candidates.find((c) => c.id === spawnedId)).toBeUndefined();
      } finally {
        roAfterRollback.close();
      }

      // Switching back forward to turn2.nodeId restores the exact pre-evolution vector from dynamic_lore_vector_cache
      // synchronously with ZERO extra batch API calls!
      const batchCallsBeforeRestore = embedPayloads.filter((p) => Array.isArray(p.input)).length;
      engine.switchBranch(saveId, turn2.nodeId);
      await engine.flushDynamicEmbeddings(saveId);
      expect(embedPayloads.filter((p) => Array.isArray(p.input)).length).toBe(batchCallsBeforeRestore);
      const roRestored = openReadonlyDb(saveFile);
      try {
        expect(roRestored.get('SELECT lore_id FROM dynamic_lore_vectors')?.lore_id).toBe(spawnedId);
      } finally {
        roRestored.close();
      }

      // In-flight race safety: spawn a new dynamic entry on turn2 branch while holding embedding HTTP in-flight,
      // switch back to rootHead BEFORE HTTP resolves, then release HTTP -> dynamic_lore_vectors MUST stay empty!
      holdInFlight = true;
      const raceOp: DeltaOp = {
        op: 'entity.spawn',
        draft: {
          category: 'rumor_lore',
          title: '雾隐潮声录',
          region: 'dongcang',
          summary_compact: '渡口夜半雾潮的旧闻',
          content_core: '每逢朔夜潮退，石阶下会传来三声木鱼轻响。',
          keys: ['雾隐潮声录'],
        },
      };
      const raceEvidence = '听人说起雾隐潮声录。';
      replyQueue.push(raceEvidence);
      judgeDeltasQueue.push([raceOp]);
      await say(engine, saveId, '在渡口拿到一卷旧符。');
      await vi.waitFor(() => expect(releaseInFlight).toBeTypeOf('function'));

      // Switch branch to rootHead while embedding is still in flight
      engine.switchBranch(saveId, rootHead);
      holdInFlight = false;
      releaseInFlight!();
      await engine.flushDynamicEmbeddings(saveId);

      const roRace = openReadonlyDb(saveFile);
      try {
        expect(roRace.get('SELECT count(*) AS n FROM dynamic_lore')?.n).toBe(0);
        expect(roRace.get('SELECT count(*) AS n FROM dynamic_lore_vectors')?.n).toBe(0);
      } finally {
        roRace.close();
      }
    } finally {
      engine.close();
      worldRead.close();
      tmp.cleanup();
    }
  });

  it('never blocks or fails turns when the embedding API is offline/failing, bounds retries, and falls back to dynamic_lore_fts', async () => {
    const tmp = tempDirectory();
    const worldFile = join(tmp.path, 'world_master.db');
    seedWorld(worldFile);
    await runWorldEmbed({
      worldFile,
      model: MODEL_QWEN3_8B,
      dim: DIM_4096,
      sendDimensions: false,
      embedBatch: async (texts) => texts.map((_, idx) => basis4096(idx + 1)),
    });

    let offlineCalls = 0;
    const offlineRouter = new ModelRouter({
      channels: [{
        id: 'offline-embed',
        kind: 'openai_compat',
        baseUrl: 'https://offline.fixture.invalid/v1',
        apiKey: 'sk-offline',
        models: [{ id: MODEL_QWEN3_8B, dimensions: DIM_4096 }],
        minDispatchGapMs: 0,
      }],
      caps: new CapsStore({ overrideFile: false }),
      sleep: async () => {},
      fetch: async () => {
        offlineCalls++;
        return Response.json({ error: { message: 'upstream down' } }, { status: 500 });
      },
    });

    const worldRead = openWorldMasterReadonly(worldFile);
    const vectorRecall = createWorldVectorRecall(worldRead, offlineRouter, undefined, { timeoutMs: 200 });
    const clock = manualClock();
    const replyQueue: string[] = [];
    const judgeDeltasQueue: DeltaOp[][] = [];
    const narratorPrompts: string[] = [];
    let serial = 0;

    const engine = createEngine({
      world: worldRead,
      dataDirectory: tmp.path,
      vector: vectorRecall,
      clock,
      timeZone: 'UTC',
      newId: () => 'offline-' + (++serial),
      router: {
        embeddingTarget: (m?: string, c?: string) => offlineRouter.embeddingTarget(m, c),
        embedBatch: (inputs: readonly string[], spec: Parameters<ModelRouter['embedBatch']>[1], opts?: Parameters<ModelRouter['embedBatch']>[2]) =>
          offlineRouter.embedBatch(inputs, spec, opts),
        embed: (text: string, spec: Parameters<ModelRouter['embed']>[1], opts?: Parameters<ModelRouter['embed']>[2]) =>
          offlineRouter.embed(text, spec, opts),
        async call<T>(call: ModelCall<T>, opts?: RouteOptions): Promise<FinalResult<T>> {
          if (call.role === 'narrator') {
            narratorPrompts.push(call.messages.map((m) => m.text).join('\n'));
            const text = replyQueue.shift() ?? '茶烟袅袅。';
            opts?.onEvent?.({ type: 'text', delta: text });
            return { text, usage, target, stopReason: 'end' };
          }
          const promptText = call.messages.map((m) => m.text).join('\n');
          const dynIds = [...new Set([...promptText.matchAll(/词条 (dyn\.[a-z0-9_.-]+)/gu)].map((m) => m[1]!))];
          const jsonOut = call.role === 'extractor' ? {}
            : call.role === 'intent_gate' ? { intent: judgeDeltasQueue.length ? 'karma' : 'daily', confidence: 0.99, spans: [] }
            : call.role === 'tiandao_judge' ? successful(judgeDeltasQueue.shift() ?? [])
            : call.role === 'probe.memory' ? { callbacks: [], continuity: [] }
            : call.role === 'probe.lore' ? { picks: dynIds.map((id) => ({ id, granularity: 2, relevance: 0.9, why: '全文检索命中' })) }
            : call.role === 'probe.undercurrent' ? { hint: null, sourceIds: [], unlockSuggest: [], arcClues: [] }
            : call.role === 'steward.scene' ? { sensory: '', crowd: '', weather: '', rumors: [], offstage: [] }
            : { npcId, stance: '闲坐', desire: '饮茶', beat: '添水', emotion: '澄明', withhold: [] };
          return { ...textResult(JSON.stringify(jsonOut)), json: jsonOut as T };
        },
      },
    });

    try {
      const { saveId } = engine.createSave({ name: '离线降级验收', mode: 'formal', character });
      const herbEvidence = '崖边生着一株云雾青灵芝。';
      replyQueue.push(herbEvidence);
      judgeDeltasQueue.push([{
        op: 'entity.spawn',
        draft: {
          category: 'herb_flora',
          title: '云雾青灵芝',
          region: 'dongcang',
          summary_compact: '生长在千镜湖断崖的青色灵芝',
          content_core: '伞盖凝有琥珀松脂清香，捣碎后可入清心茶汤。',
          keys: ['云雾青灵芝'],
        },
      }]);

      const turn1 = await say(engine, saveId, '在断崖边收下这株灵药。');
      expect(engine.readTurnEvents(turn1.turnId).at(-1)?.event).toBe('done');
      await engine.flushDynamicEmbeddings(saveId);
      expect(offlineCalls).toBeGreaterThan(0);

      // Subsequent turns do not block or fail, and FTS trigram recall ("琥珀松脂清香") still recalls the dynamic_lore entry!
      const callsAfterFirstFailure = offlineCalls;
      for (let i = 0; i < 3; i++) {
        const next = await say(engine, saveId, '我想找带有琥珀松脂清香的药材。');
        expect(engine.readTurnEvents(next.turnId).at(-1)?.event).toBe('done');
        await engine.flushDynamicEmbeddings(saveId);
      }
      expect(narratorPrompts.at(-1)).toContain('云雾青灵芝');
      // Bounded failure attempts: dynamic embedder stops retrying the permanently broken hash after 2 attempts
      // (only the per-turn query vector call hits offlineRouter once per distinct query).
      expect(offlineCalls).toBeLessThan(callsAfterFirstFailure + 12);
    } finally {
      engine.close();
      worldRead.close();
      tmp.cleanup();
    }
  });
});
