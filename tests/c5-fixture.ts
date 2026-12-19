import { join } from 'node:path';
import { vi } from 'vitest';
import type { SeedBundleInput } from '../packages/shared/src/index.ts';
import { createApp } from '../apps/server/src/api/app/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { createEngine } from '../apps/server/src/engine/index.ts';
import type { EngineOptions } from '../apps/server/src/engine/index.ts';
import { writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import type { Db } from '../apps/server/src/infra/db/index.ts';
import { openWorldMasterReadonly } from '../apps/server/src/infra/db/read/index.ts';
import { ModelRouter } from '../apps/server/src/infra/router/index.ts';
import type { FinalResult, ModelCall, RouteOptions } from '../apps/server/src/infra/router/index.ts';
import { makeBundle, npcId, stamp, tempDirectory } from './helpers.ts';
import { ferry, grove, manualClock, settle, successful, target, usage } from './s5-fixture.ts';

export const north = 'loc.testing.north';
export const western = 'loc.testing.west';
export const northActor = 'npc.testing.north';
export const actorIds = [npcId, ...Array.from({ length: 19 }, (_, n) => 'npc.testing.life' + String(n + 1).padStart(2, '0'))];
export const actorSecret = (id: string) => '此人生平内页「' + id + '」。';
export const actorEpisode = (id: string) => '此人独有的记忆「' + id + '」。';
export const localSecret = '旧渡独有底稿·暗舵绝对密语。';
export const sameRegionSecret = '南坡别处绝密。';
export const crossSecret = '北海的绝密潮表。';
export const prompt = (call: ModelCall) => call.messages.map(({ text }) => text).join('\n');
export type Tape = { text?: string; json?: unknown; stopReason?: FinalResult['stopReason'] };
type Stub = (call: ModelCall, base: Tape) => Tape | Promise<Tape>;

function bundle(cast: number): SeedBundleInput {
  const b = makeBundle();
  const actor = b.entries[0]!;
  const location = b.entries[1]!;
  b.entries[0] = { ...actor, content_secret: actorSecret(npcId) };
  b.entries[1] = { ...location, importance: 'S', content_secret: localSecret, secret_gate: { flags: ['open.' + ferry] } };
  const place = (id: string, region: 'dongcang' | 'beihai' | 'xihuang', title: string, content_secret: string) =>
    ({ ...location, id, region, title, content_secret, secret_gate: { flags: ['open.' + id] },
      content_core: title + '的公开完整地点卡。', keys: [{ key: title, kind: 'primary' as const }] });
  b.entries.push(place(grove, 'dongcang', '南坡', sameRegionSecret), place(north, 'beihai', '北海茶棚', crossSecret),
    place(western, 'xihuang', '西坡', '西荒的底稿。'));
  for (const id of actorIds.slice(1, cast)) b.entries.push({ ...actor, id, title: '人物 ' + id, content_secret: actorSecret(id),
    content_core: '完整人物卡「' + id + '」。', keys: [{ key: id, kind: 'primary' }] });
  b.entries.push({ ...actor, id: northActor, title: '北海的纸伞客', region: 'beihai', location_id: north, content_secret: actorSecret(northActor) });
  return b;
}

function reply(call: ModelCall): Tape {
  switch (call.role) {
    case 'narrator': return { text: '竹帘轻响，兰舟将一盏新茶放在石阶上。' };
    case 'intent_gate': return { json: { intent: 'daily', confidence: 1, spans: [] } };
    case 'tiandao_judge': return { json: successful() };
    case 'probe.lore': return { json: { picks: [] } };
    case 'probe.memory': return { json: { callbacks: [], continuity: [] } };
    case 'probe.undercurrent': return { json: { hint: null, sourceIds: [], unlockSuggest: [], arcClues: [] } };
    case 'steward.scene': return { json: { sensory: '有风拂过茶旗。', crowd: '', weather: '', rumors: [], offstage: [] } };
    case 'npc_intent': return { json: { npcId: call.scope?.slice(6), stance: '候茶', desire: '等归人', beat: '不抢话', emotion: '澄明', withhold: [] } };
    case 'npc_life': return { json: { log: '一日平安。', contact: false, proposals: [] } };
    case 'macro.location': return { json: { digest: '最近报告 ' + call.scope, news: [{ text: '新近传闻 ' + call.scope }] } };
    case 'npc_companion': return { text: '茶叶已经晒过了，记得带伞。' };
    case 'lore_scribe': return { json: { newEntries: [], updateEntries: [], overlays: [] } };
    case 'memory_compactor': return { json: { summaries: [{ level: 1, text: '这一段在河边候茶。' }] } };
    default: throw new Error('Unexpected C5 model role ' + call.role);
  }
}

export async function spin() { await settle(); await settle(); }
export function c5(options: { dynamicEmbedder?: EngineOptions['dynamicEmbedder']; cast?: number; config?: object; stub?: Stub; extractor?: EngineOptions['extractor'] } = {}) {
  const tmp = tempDirectory();
  const path = join(tmp.path, 'master.db');
  seedWorldMaster(path, bundle(options.cast ?? 1));
  const w = openWritableDb(path);
  try {
    w.run('UPDATE lore_secrets SET leak_terms = ? WHERE entry_id = ?', JSON.stringify(['暗舵绝对密语']), ferry);
  } finally { w.close(); }
  writeLocalConfig({ configVersion: 2, ...options.config }, tmp.path);
  const clock = manualClock();
  const calls: ModelCall[] = [];
  const forbiddenNetwork = vi.fn(() => { throw new Error('C5 never calls a live model'); });
  const router = { async call<T>(call: ModelCall<T>, opts?: RouteOptions): Promise<FinalResult<T>> {
    calls.push(call);
    const base = reply(call);
    const value = options.stub ? await options.stub(call, base) : base;
    if (call.stream && value.text) opts?.onEvent?.({ type: 'text', delta: value.text });
    return { target, usage, stopReason: value.stopReason ?? 'end', text: value.text ?? JSON.stringify(value.json),
      ...(value.json === undefined ? {} : { json: value.json as T }) };
  } };
  const world = openWorldMasterReadonly(path);
  const create = () => createEngine({ clock, dataDirectory: tmp.path, world, router, timeZone: 'UTC',
    ...(options.dynamicEmbedder ? { dynamicEmbedder: options.dynamicEmbedder } : {}),
    ...(options.extractor ? { extractor: options.extractor } : {}) });
  let engine = create();
  const { saveId } = engine.createSave({ name: 'C5', mode: 'sandbox',
    character: { name: '归舟', originRegion: 'dongcang', obsession: '等雨歇', pastLifeRefs: [], talents: [] } });
  const root = engine.getSave(saveId).activeHead!;
  const raw = <T>(fn: (db: Db) => T): T => {
    const db = openWritableDb(join(tmp.path, 'saves', 'save_' + saveId + '.db'));
    try { return fn(db); } finally { db.close(); }
  };
  const http = () => createApp({ world, dataDirectory: tmp.path, router: new ModelRouter({ fetch: forbiddenNetwork }),
    dev: true, story: engine, signal: new AbortController().signal, storyError: () => undefined,
    turnStream: () => new Response(null, { status: 200 }), globalStream: () => new Response(null, { status: 200 }) });
  return {
    get engine() { return engine; }, saveId, root, clock, calls, raw, http, worldFile: path,
    worldRaw<T>(fn: (db: Db) => T): T { const db = openWritableDb(path); try { return fn(db); } finally { db.close(); } },
    restart() { engine.close(); engine = create(); },
    config(value: object) { writeLocalConfig({ configVersion: 2, ...value }, tmp.path); },
    addActivity(id: string, kind: 'actor' | 'location', tier: 'S' | 'A' | 'B' | 'C' = 'A') {
      raw((db) => db.run('INSERT OR REPLACE INTO activity_scores VALUES (?, ?, 2, ?, 0)', id, kind, tier));
    },
    addEpisode(id: string) { raw((db) => db.run('INSERT INTO memory_episodes(owner,node_id,season_index,text,importance,created_at) VALUES (?,?,0,?,6,?)',
      id, root, actorEpisode(id), stamp)); },
    close() { engine.close(); world.close(); tmp.cleanup(); },
  };
}
