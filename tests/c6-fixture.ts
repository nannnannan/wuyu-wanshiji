import { join } from 'node:path';
import type { Claim, DeltaOp, Region, Scope, SeedBundleInput } from '../packages/shared/src/index.ts';
import { seedWorldMaster } from '../apps/server/src/domain/lore/repository.ts';
import { createEngine } from '../apps/server/src/engine/index.ts';
import { readLocalConfig, writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { openWritableDb } from '../apps/server/src/infra/db/index.ts';
import type { Db } from '../apps/server/src/infra/db/index.ts';
import type { FinalResult, ModelCall, RouteOptions } from '../apps/server/src/infra/router/index.ts';
import { makeBundle, npcId, tempDirectory } from './helpers.ts';
import { manualClock, textResult } from './s5-fixture.ts';

export const areas = ['region:dongcang', 'region:xihuang', 'region:nanman', 'region:beihai', 'region:zhongtian',
  'subregion:tianting', 'subregion:difu', 'region:waihai'];
export const loc = (n: number) => 'loc.c6.' + String(n).padStart(2, '0');
export const faction = (n: number) => 'sect.c6.' + n;
export const actor = (n: number) => 'npc.c6.' + String(n).padStart(3, '0');
export const innerActor = (id: string) => '独立人物私档「' + id + '」不得流转。';
export const innerLoc = (id: string) => '只属此地的底页「' + id + '」秘径未开。';
export const innerFaction = (id: string) => '只属此门的底页「' + id + '」密函未寄。';
export const uniqueItem = 'treasure.c6.jade';
export const stackableItem = 'material.c6.sand';
export const highItem = 'treasure.c6.rare';
export const areaForLoc = [0, 0, 1, 1, 2, 3, 4, 5, 6, 7, 2, 3, 0, 1];
const areaForFaction = [0, 1, 0, 2, 3, 4, 7, 0];
const regionFor = ['dongcang', 'xihuang', 'nanman', 'beihai', 'zhongtian', 'zhongtian', 'zhongtian', 'global'] as const;
export const messageText = (call: ModelCall) => call.messages.map(({ text }) => text).join('\n');
export const jsonAnswer = (json: unknown): FinalResult => ({ ...textResult(JSON.stringify(json)), json });
export const proposal = (id: string, op: DeltaOp, extras: Partial<Claim> = {}): Claim =>
  ({ id, op, keys: ['model-untrusted-fake-key'], confidence: 0.9, rationale: '夹具可核实的提案。', ...extras });
export function report(call: ModelCall, extra: Record<string, unknown> = {}) {
  const current = /season(?: 为 |=)(\d+)/u.exec(call.messages[0]?.text ?? '')?.[1];
  if (current === undefined) throw new Error('Fixture did not see the bound season number');
  return { scope: call.scope, season: Number(current), digest: '季度摘要-' + current + '-' + call.scope,
    claims: [], ...(call.role === 'actor.npc' ? { intent: '人物专属计划-' + current + '-' + call.scope } : {}), ...extra };
}
export function section<T>(call: ModelCall, label: string): T {
  const rows = messageText(call).split('\n');
  const index = rows.indexOf(label);
  if (index < 0) throw new Error('Missing prompt projection: ' + label);
  return JSON.parse(rows[index + 1]!) as T;
}
export function chooseFirst(call: ModelCall) {
  const { choices } = section<{ choices: string[] }>(call, 'cluster_claims_and_reasons');
  return { accepted: choices.slice(0, 1), rejected: choices.slice(1).map((id) => ({ id, reason: '本季暂缓' })) };
}
export function defaultAnswer(call: ModelCall): FinalResult {
  if (call.role.startsWith('macro.') || call.role === 'actor.npc') return jsonAnswer(report(call));
  if (call.role === 'council.cluster') return jsonAnswer(chooseFirst(call));
  if (call.role === 'council.region') return jsonAnswer({ digest: '本域各处安好，循既定裁定行事。' });
  if (call.role === 'council.world') return jsonAnswer({ digest: '各域合议完毕。' });
  if (call.role === 'npc_companion') return textResult('渡头灯暖，等你得闲再来看。');
  if (call.role === 'chronicle.historian') return textResult('是季各域如常，唯记已知诸事。');
  if (call.role === 'tiandao_judge') return jsonAnswer({ verdict: 'reject', guidance: '谨慎。', reason: '未核实。', deltas: [] });
  if (call.role === 'intent_gate') return jsonAnswer({ intent: 'daily', confidence: 1, spans: [] });
  if (call.output.type === 'json') return jsonAnswer({});
  return textResult('渡口有人等茶。');
}

export function c6(options: { count?: number; quiet?: number; concurrency?: number; floor?: 'A' | 'B' | 'C';
  use?: (call: ModelCall, route?: RouteOptions) => FinalResult | Promise<FinalResult> | undefined } = {}) {
  const count = options.count ?? 40;
  const quiet = options.quiet ?? 1;
  const scratch = tempDirectory();
  const worldFile = join(scratch.path, 'world_master.db');
  const base = makeBundle();
  const npc = base.entries.find(({ id }) => id === npcId)!;
  const place = base.entries.find(({ id }) => id === 'loc.testing.ferry')!;
  const bundle: SeedBundleInput = { entries: [], lore_relations: [], canon_facts: [] };
  const scopes: Scope[] = [{ id: 'heaven', kind: 'heaven', level: 0, parent: null, lore_id: null, region: 'global', cross_region: 0 }];
  const regionMembers: [scope: string, id: string, role: string][] = [];
  for (const [i, id] of areas.entries()) {
    const name = id.startsWith('subregion:') ? 'subregion' : 'region';
    const region = regionFor[i]!;
    scopes.push({ id, kind: name, region, level: 1, parent: name === 'subregion' ? 'region:zhongtian' : 'heaven',
      lore_id: null, cross_region: 0 });
  }
  for (const [i, area] of areaForLoc.entries()) {
    const id = loc(i), region = regionFor[area]!, parent = areas[area]!;
    const title = '测试渡口' + i;
    bundle.entries.push({ ...place, id, title, region, content_secret: innerLoc(id), secret_gate: { flags: ['secret.' + id] },
      keys: [{ key: title, kind: 'primary' }] });
    scopes.push({ id: 'location:' + id, kind: 'location', parent, lore_id: id, region, level: 2, cross_region: 0 });
    regionMembers.push([parent, id, 'landmark']);
  }
  for (const [i, area] of areaForFaction.entries()) {
    const id = faction(i), region = regionFor[area]!, parent = areas[area]!;
    const title = '测试宗门' + i;
    bundle.entries.push({ id, title, region, category: 'sect_force', summary_compact: '只负责本门的事务，也会在渡口替往来的行人留下一碗清茶。',
      content_core: '众人在山门外议事。', content_secret: innerFaction(id), secret_gate: { flags: ['secret.' + id] },
      body_json: { mandate: '守门', practice: '静修', customs: ['借茶'], boundary: '不可欺人' }, keys: [{ key: title, kind: 'primary' }] });
    scopes.push({ id: 'faction:' + id, kind: 'faction', parent, lore_id: id, region, level: 2, cross_region: i === 0 || i === 6 ? 1 : 0 });
    regionMembers.push([parent, id, 'landmark']);
  }
  for (let i = 0; i < count + quiet; i++) {
    const id = actor(i), location = i >= count ? 12 : i % 12, fi = i >= count ? 7 : i % 6;
    const region: Region = regionFor[areaForLoc[location]!]!;
    const title = '测试修士' + i;
    bundle.entries.push({ ...npc, id, title, region, importance: i < count ? 'A' : 'B', faction_id: faction(fi), location_id: loc(location),
      summary_compact: '此人此季在河边设茶，常为邻里捎话，不轻易离开已经熟悉的渡口。', content_secret: innerActor(id), secret_gate: { flags: ['secret.' + id] },
      keys: [{ key: title, kind: 'primary' }] });
    regionMembers.push(['faction:' + faction(fi), id, 'member'], ['location:' + loc(location), id, 'resident']);
  }
  for (const [id, grade] of [[uniqueItem, 'faqi'], [highItem, 'xianqi']] as const) bundle.entries.push({
    id, category: 'treasure_artifact', title: id, region: 'dongcang',
    summary_compact: '世间仅此一件，渡口的老收藏家们都能说出它留在石匣上的痕迹。', content_core: '这件旧器的制法有公开记载。', keys: [{ key: id, kind: 'primary' }],
    body_json: { grade, materials: ['石'], care: '避雨', effect: '刻字' },
  });
  bundle.entries.push({ id: stackableItem, category: 'material_ore', title: '滩中砂', region: 'dongcang',
    summary_compact: '寻常的夹金砂，淘洗几回便能沉到筛底，可以按斗计量和交易。',
    content_core: '在旧河堤处就能找见。', keys: [{ key: '滩中砂', kind: 'primary' }],
    body_json: { origin: '浅滩', properties: ['重'], processing: '淘洗', applications: ['铺路'] } });
  seedWorldMaster(worldFile, bundle);
  const db = openWritableDb(worldFile);
  try {
    db.transaction(() => {
      for (const s of scopes) db.run('INSERT INTO scopes VALUES (?, ?, ?, ?, ?, ?, ?)', s.id, s.level, s.kind, s.parent, s.lore_id, s.region, s.cross_region);
      for (const row of regionMembers) db.run('INSERT INTO scope_members VALUES (?, ?, ?)', ...row);
      // Even bad memberships cannot broaden a physical or subject-specific capability.
      db.run("INSERT INTO scope_members VALUES ('region:dongcang', ?, 'secret_lore')", loc(2));
      db.run("INSERT INTO scope_members VALUES (?, ?, 'secret_lore')", 'faction:' + faction(0), faction(2));
      db.run("INSERT INTO scope_members VALUES (?, ?, 'secret_lore')", 'faction:' + faction(0), actor(1));
      db.run("INSERT INTO scope_members VALUES (?, ?, 'secret_lore')", 'location:' + loc(0), loc(1));
    });
  } finally { db.close(); }
  const configFile = scratch.path;
  writeLocalConfig({ ...readLocalConfig(configFile), npcLife: { ...readLocalConfig(configFile).npcLife, enabled: false },
    ambient: { ...readLocalConfig(configFile).ambient, enabled: false },
    world: { actorTierFloor: options.floor ?? 'B' },
    concurrency: { ...readLocalConfig(configFile).concurrency, seasonMaxParallel: options.concurrency ?? 64 },
  }, configFile);
  const calls: ModelCall[] = [];
  const mock = {
    async call<T>(call: ModelCall<T>, route?: RouteOptions): Promise<FinalResult<T>> {
      calls.push(call as ModelCall);
      const answer = await (options.use?.(call as ModelCall, route) ?? defaultAnswer(call as ModelCall));
      return answer as FinalResult<T>;
    },
  };
  const clock = manualClock();
  let ids = 0;
  const connect = () => createEngine({ worldFile, dataDirectory: scratch.path, router: mock, clock, timeZone: 'Asia/Shanghai',
    newId: () => 'c6-' + String(++ids).padStart(5, '0') });
  let engine = connect();
  const save = engine.createSave({ name: '季度夹具', mode: 'formal', character: { name: '归舟', originRegion: 'dongcang',
    obsession: '给往来人留灯', pastLifeRefs: [], talents: [] } }).saveId;
  return {
    get engine() { return engine; }, calls, clock, save, configFile, worldFile,
    reopen() { engine.close(); engine = connect(); },
    async start() {
      const result = await engine.advanceSeason(save);
      if (!('jobId' in result)) throw new Error(result.reason);
      return result.jobId;
    },
    wait(id: string) { return engine.waitForSeasonJob(save, id); },
    raw<T>(query: (db: Db) => T): T {
      const handle = openWritableDb(join(scratch.path, 'saves', 'save_' + save + '.db'));
      try { return query(handle); } finally { handle.close(); }
    },
    cleanup() { engine.close(); scratch.cleanup(); },
  };
}
