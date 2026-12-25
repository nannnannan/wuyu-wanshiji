import { gunzipSync, gzipSync } from 'node:zlib';
import { z } from 'zod';
import {
  BondDraftSchema, CategoryCodeSchema, CommitmentSchema, DeltaOpSchema, DynamicLoreMetadataSchema, EntityStateSchema, FlagValueSchema, isPlaceCategory, LifeEndCauseSchema,
  MortalRegionSchema, OverlayFieldSchema, RelationStageSchema, RegionSchema, SourceSchema, StateSnapshotSchema, WorldClockSchema, YEAR_FLOW,
} from '@wuyu/shared';
import type { ContextBond, DeltaOp, RelationStage, Source, StateSnapshot } from '@wuyu/shared';
import type { DbReader } from '../../../infra/db/read/index.ts';
import { advanceShichen } from '../../clock/index.ts';
import type { SaveLore } from '../../lore/read/index.ts';
import { readSaveLore } from '../../lore/read/index.ts';
import { readTreePath } from '../../tree/index.ts';
import type { StoryNode } from '../../tree/index.ts';

export { itemGradeCeiling, readPace, realmPaceGate, summarizePace } from './pace.ts';
export type { Pace } from './pace.ts';

const id = z.string().min(1);
const seq = z.int().positive().nullable();
const ordinal = z.int().nonnegative();
const Entity = z.strictObject({
  id, kind: z.enum(['player', 'core_npc', 'archetype_npc', 'dynamic']), loreId: id.nullable(), name: id,
  state: EntityStateSchema, activeCircle: z.boolean(), updatedSeq: seq, updatedAt: id,
});
export type StoredEntity = z.infer<typeof Entity>;
const Relation = z.strictObject({ a: id, b: id, stage: RelationStageSchema, affinity: z.int().min(-100).max(100), notes: z.string(), updatedSeq: seq });
const Overlay = z.strictObject({
  loreId: id, field: OverlayFieldSchema, value: z.string(), sinceSeasonIndex: ordinal,
  source: z.enum(['season_sim', 'judge', 'extractor', 'steward', 'reincarnation_leap', 'sandbox']), deltaSeq: seq,
});
const Dynamic = DynamicLoreMetadataSchema.extend({
  id, category: CategoryCodeSchema, title: id, region: RegionSchema, summary_compact: id, content_core: id,
  keys: z.array(id.min(2)), promoted: z.boolean(), createdNode: id, createdSeasonIndex: ordinal, updatedNode: id.optional(),
});
const Bond = BondDraftSchema.extend({ id: z.int().positive(), seasonIndex: ordinal, lifeNo: z.int().positive(), sourceNode: id, sealed: z.boolean() });
const ReplayStateSchema = z.strictObject({
  clock: WorldClockSchema, entities: z.array(Entity), relations: z.array(Relation),
  overlays: z.array(Overlay), dynamic: z.array(Dynamic), bonds: z.array(Bond), flags: z.record(id, FlagValueSchema),
  commitments: z.array(CommitmentSchema).optional(),
  // Old baselines have no explicit stage. The first scene.shift on a path establishes it.
  scene: z.strictObject({ subLocation: id.max(60).nullable().optional(), presentNpcIds: z.array(id), companions: z.array(id) }).optional(),
  life: z.strictObject({ no: z.int().positive(), originRegion: MortalRegionSchema,
    end: z.strictObject({ seasonIndex: ordinal, cause: LifeEndCauseSchema }).nullable() }),
});
export type ReplayState = z.infer<typeof ReplayStateSchema>;
export type StoredDelta = {
  seq: number; nodeId: string; userNodeId: string; source: Source; op: DeltaOp; createdAt: string; resolved: StoredEntity[];
};
const deltaSeqStmts = new WeakMap<DbReader, ReturnType<DbReader['prepare']>>();
export function lastDeltaSeq(db: DbReader): number {
  // Sandbox pruning must not let an old read set mistake a reused sequence for the same write.
  let stmt = deltaSeqStmts.get(db);
  if (!stmt) {
    stmt = db.prepare(`SELECT max((SELECT coalesce(max(seq), 0) FROM state_deltas),
      coalesce((SELECT CAST(value AS INTEGER) FROM save_meta WHERE key = 'delta_seq_highwater'), 0)) AS seq`);
    deltaSeqStmts.set(db, stmt);
  }
  return Number(stmt.get()!.seq);
}
const blobLimit = 32 * 1024 * 1024;
export function packState(state: ReplayState): Uint8Array {
  return gzipSync(JSON.stringify(ReplayStateSchema.parse(state)));
}
export function unpackState(blob: unknown): ReplayState {
  if (!(blob instanceof Uint8Array)) throw new Error('Invalid season baseline data');
  return ReplayStateSchema.parse(JSON.parse(gunzipSync(blob, { maxOutputLength: blobLimit }).toString('utf8')));
}

// Pre-persona saves kept these two lists only in lives and the opening draft. Read the
// corresponding life, never a later incarnation or a different branch's active player.
function readPlayerLife(db: DbReader, entities: SceneRows['entities'], lifeNo?: number) {
  const columns = 'SELECT origin_region, past_life_refs, legacy_json FROM lives';
  const life = lifeNo === undefined ? db.get(columns + ' ORDER BY life_no DESC LIMIT 1')
    : db.get(columns + ' WHERE life_no = ?', lifeNo);
  const player = entities.find(row => row.id === 'player')?.state;
  if (player && life) {
    const strings = (value: unknown) => Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string' && !!item.trim()) : [];
    if (!player.talents && typeof life.legacy_json === 'string') {
      const talents = strings(JSON.parse(life.legacy_json)?.talents);
      if (talents.length) player.talents = talents;
    }
    if (!player.pastLifeRefs && typeof life.past_life_refs === 'string') {
      const past = strings(JSON.parse(life.past_life_refs));
      if (past.length) player.pastLifeRefs = past;
    }
  }
  return life;
}

// Replays mutate their state. Cache only the last validated baseline per connection, never the
// branch or its applied deltas. Comparing the bytes also covers a replaced sandbox baseline.
const lastBaseline = new WeakMap<DbReader, { bytes: Buffer; state: ReplayState }>();
function cloneReplayState(src: ReplayState): ReplayState {
  return {
    clock: { ...src.clock },
    entities: src.entities.map((e) => ({
      ...e,
      state: {
        ...e.state,
        items: e.state.items.map((item) => ({ ...item })),
        ...(e.state.arts ? { arts: e.state.arts.map((art) => ({ ...art })) } : {}),
        ...(e.state.talents ? { talents: e.state.talents.slice() } : {}),
        ...(e.state.pastLifeRefs ? { pastLifeRefs: e.state.pastLifeRefs.slice() } : {}),
        ...(e.state.obsessionHistory ? { obsessionHistory: e.state.obsessionHistory.map((h) => ({ ...h })) } : {}),
      },
    })),
    relations: src.relations.map((r) => ({ ...r })),
    overlays: src.overlays.slice(),
    dynamic: src.dynamic.slice(),
    bonds: src.bonds.map((b) => ({ ...b })),
    flags: { ...src.flags },
    ...(src.commitments ? { commitments: src.commitments.map((c) => ({ ...c })) } : {}),
    ...(src.scene ? { scene: { ...src.scene, presentNpcIds: src.scene.presentNpcIds.slice(), companions: src.scene.companions.slice() } } : {}),
    life: { ...src.life, end: src.life.end ? { ...src.life.end } : null },
  };
}
export function baselineForReplay(db: DbReader, blob: unknown): ReplayState {
  const prior = lastBaseline.get(db);
  if (prior && blob instanceof Uint8Array && prior.bytes.equals(blob)) return cloneReplayState(prior.state);
  const state = unpackState(blob);
  readPlayerLife(db, state.entities, state.life.no);
  lastBaseline.set(db, { bytes: Buffer.from(blob as Uint8Array), state: cloneReplayState(state) });
  return state;
}

export const entity = (state: ReplayState, id: string) => state.entities.find((row) => row.id === id);
export const orderedPair = (a: string, b: string): [string, string] => a < b ? [a, b] : [b, a];
const relationLadder = ['nemesis', 'rival', 'estranged', 'stranger', 'acquainted', 'friendly', 'confidant', 'jiaoxin', 'xindong', 'qingxin', 'daolv'] as const;
export const stepRelationStage = (stage: RelationStage, amount: number): RelationStage =>
  relationLadder[Math.max(0, Math.min(relationLadder.length - 1, relationLadder.indexOf(stage) + amount))]!;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
type SceneRows = { scene?: ReplayState['scene']; entities: ReadonlyArray<Pick<StoredEntity, 'id' | 'loreId' | 'state'>> };
export function presentNpcEntityIds(state: SceneRows): string[] {
  const location = state.entities.find(({ id }) => id === 'player')?.state.locationId;
  const explicit = state.scene && new Set(state.scene.presentNpcIds);
  return state.entities.filter(({ id, state: row }) => id !== 'player' && row.alive !== false && row.locationId === location
    && (explicit ? explicit.has(id) : location !== null)).map(({ id }) => id);
}

// The reducer uses only durable, already-authorized data. It never calls a model, the wall clock, or mutable lore.
export function applyDelta(state: ReplayState, delta: StoredDelta): void {
  const { op, seq, nodeId, source, createdAt } = delta;
  for (const initial of delta.resolved) {
    if (!entity(state, initial.id)) state.entities.push(structuredClone(initial));
  }
  const target = (id: string) => {
    const row = entity(state, id);
    if (!row) throw new Error('State delta refers to an unknown entity');
    row.updatedSeq = seq;
    row.updatedAt = createdAt;
    return row.state;
  };
  const depart = (id: string) => {
    if (!state.scene) return;
    state.scene.presentNpcIds = state.scene.presentNpcIds.filter((actor) => actor !== id);
    state.scene.companions = state.scene.companions.filter((actor) => actor !== id);
  };
  const shift = (change: Extract<DeltaOp, { op: 'scene.shift' }>) => {
    const current = entity(state, 'player')!.state.locationId;
    const next = change.locationId ?? current;
    const moved = next !== current;
    const present = new Set(moved ? [] : presentNpcEntityIds(state));
    const departed = new Set(change.leave);
    const companions = [...new Set(change.companions ?? state.scene?.companions ?? [])].filter((id) => {
      const actor = entity(state, id);
      return actor && actor.state.alive !== false && !departed.has(id);
    });
    if (moved) target('player').locationId = next;
    for (const id of [...companions, ...change.enter ?? []]) {
      const actor = entity(state, id)!;
      if (actor.state.alive === false || departed.has(id)) continue;
      if (actor.state.locationId !== next) target(id).locationId = next;
      present.add(id);
    }
    for (const id of departed) present.delete(id);
    const subLocation = change.subLocation !== undefined ? change.subLocation : moved ? null : state.scene?.subLocation;
    state.scene = { subLocation, presentNpcIds: [...present], companions };
  };
  switch (op.op) {
    case 'time.advance': state.clock = advanceShichen(state.clock, op.shichen, 0, createdAt); break;
    case 'location.move':
      if (op.target === 'player' && state.scene) shift({ op: 'scene.shift', locationId: op.to });
      else {
        target(op.target).locationId = op.to;
        if (op.target !== 'player' && op.to !== entity(state, 'player')?.state.locationId) depart(op.target);
      }
      break;
    case 'scene.shift': shift(op); break;
    case 'mood.shift': Object.assign(target(op.target), { mood: op.to, moodNote: op.why }); break;
    case 'obsession.shift': {
      const current = target(op.target);
      if (op.to !== current.obsession) {
        const entry = { from: current.obsession, to: op.to, ...(op.polarity ? { polarity: op.polarity } : {}) };
        current.obsessionHistory = [...(current.obsessionHistory ?? []), entry].slice(-10);
        delete current.obsessionPolarity;
      }
      current.obsession = op.to;
      if (op.polarity) current.obsessionPolarity = op.polarity;
      if (op.villainStance) current.villainStance = op.villainStance;
      break;
    }
    case 'realm.set': {
      const current = target(op.target);
      current.realm = op.to;
      if (op.to === 'zhenxian') delete current.realmPhase;
      else current.realmPhase = op.phase ?? 'early';
      break;
    }
    case 'relation.step': {
      const [a, b] = orderedPair(op.a, op.b);
      let row = state.relations.find((row) => row.a === a && row.b === b);
      if (!row) {
        row = { a, b, stage: 'stranger', affinity: 0, notes: '', updatedSeq: null };
        state.relations.push(row);
      }
      if (op.dir === -1 && op.rupture) {
        row.stage = row.stage === 'rival' || row.stage === 'nemesis' ? 'nemesis' : 'rival';
        row.affinity = Math.max(-100, Math.min(row.affinity - 40, -60));
      } else {
        row.stage = stepRelationStage(row.stage, op.dir);
        row.affinity = Math.max(-100, Math.min(100, row.affinity + op.dir * 10));
      }
      row.notes = op.why;
      row.updatedSeq = seq;
      break;
    }
    case 'item.add': {
      const items = target(op.target).items;
      const existing = items.find(({ id }) => id === op.item.id);
      if (existing) {
        existing.count += op.item.count;
        if (op.item.natal === true) existing.natal = true;
      } else items.push({ ...op.item });
      break;
    }
    case 'item.remove': {
      const items = target(op.target).items;
      const index = items.findIndex(({ id }) => id === op.itemId);
      const item = items[index];
      if (!item) throw new Error('State delta consumes a missing item');
      if (item.count === 1) items.splice(index, 1);
      else item.count--;
      break;
    }
    case 'flag.set': Object.defineProperty(state.flags, op.key, { value: op.value, configurable: true, enumerable: true, writable: true }); break;
    case 'bond.add': {
      const [a, b] = orderedPair(op.bond.a, op.bond.b);
      state.bonds.push({ ...op.bond, a, b, id: seq, seasonIndex: state.clock.seasonIndex,
        lifeNo: state.life.no, sourceNode: nodeId, sealed: false });
      break;
    }
    case 'pact.open': {
      const { id, counterparty, kind, summary, dueSeason, locationId } = op;
      (state.commitments ??= []).push({ id, counterparty, kind, summary, status: 'open', dueSeason: dueSeason ?? null,
        locationId: locationId ?? null, openedSeason: state.clock.seasonIndex, sourceNode: nodeId, updatedSeq: seq });
      break;
    }
    case 'pact.settle': {
      const pact = state.commitments?.find(({ id }) => id === op.id);
      if (!pact) throw new Error('Settlement delta refers to an unknown commitment');
      pact.status = op.status;
      pact.updatedSeq = seq;
      break;
    }
    case 'art.learn': {
      const arts = (target(op.target).arts ??= []);
      const learned = arts.find(({ id }) => id === op.artId);
      const mastery = op.mastery ?? 1;
      if (learned) learned.mastery = Math.max(learned.mastery, mastery);
      else arts.push({ id: op.artId, mastery });
      break;
    }
    case 'entity.spawn': {
      const spawned = delta.resolved.find((row) => row.kind === 'dynamic');
      if (!spawned) throw new Error('Spawn delta is missing its resolved entity');
      state.dynamic.push({ ...op.draft, keys: op.draft.keys.filter((key) => [...key].length >= 2), id: spawned.id, promoted: false,
        createdNode: nodeId, createdSeasonIndex: state.clock.seasonIndex });
      break;
    }
    case 'lore.create':
      state.dynamic.push({ ...op.draft, id: op.loreId, promoted: false, createdNode: nodeId, createdSeasonIndex: state.clock.seasonIndex });
      break;
    case 'lore.delete':
      state.dynamic = state.dynamic.filter(row => row.id !== op.loreId);
      state.overlays = state.overlays.filter(row => row.loreId !== op.loreId);
      break;
    case 'lore.evolve': {
      const idx = state.dynamic.findIndex(({ id }) => id === op.loreId);
      if (idx < 0) throw new Error('Evolution delta refers to unknown dynamic lore');
      const row = state.dynamic[idx]!;
      const next = Object.assign({ ...row }, op.patch, { updatedNode: nodeId });
      if (op.patch.keys) next.keys = op.patch.keys.filter((key) => [...key].length >= 2);
      state.dynamic[idx] = next;
      const actor = entity(state, op.loreId);
      if (op.patch.title && actor?.kind === 'dynamic') actor.name = op.patch.title;
      break;
    }
    case 'overlay.set': {
      const index = state.overlays.findIndex((row) => row.loreId === op.loreId && row.field === op.field);
      const row: ReplayState['overlays'][number] = { loreId: op.loreId, field: op.field, value: op.value,
        sinceSeasonIndex: state.clock.seasonIndex, deltaSeq: seq,
        source: source === 'extractor' || source === 'steward' || source === 'sandbox' ? source : 'season_sim' };
      if (index < 0) state.overlays.push(row);
      else state.overlays[index] = row;
      if (op.field === 'alive') {
        const alive = op.value === '1' || op.value === 'true';
        for (const actor of state.entities) {
          if (actor.id === 'player' || (actor.id !== op.loreId && actor.loreId !== op.loreId)) continue;
          actor.state.alive = alive;
          actor.updatedSeq = seq;
          actor.updatedAt = createdAt;
          if (!alive) depart(actor.id);
        }
      }
      break;
    }
    case 'life.end':
      if (op.target && op.target !== 'player') {
        target(op.target).alive = false;
        depart(op.target);
        const loreId = entity(state, op.target)?.loreId;
        if (loreId) {
          const index = state.overlays.findIndex((row) => row.loreId === loreId && row.field === 'alive');
          const row: ReplayState['overlays'][number] = {
            loreId, field: 'alive', value: 'false', sinceSeasonIndex: state.clock.seasonIndex, deltaSeq: seq,
            source: source === 'judge' || source === 'sandbox' ? source : 'season_sim',
          };
          if (index < 0) state.overlays.push(row);
          else state.overlays[index] = row;
        }
      } else state.life.end = { cause: op.cause, seasonIndex: state.clock.seasonIndex };
      break;
  }
}

const stateStmts = new WeakMap<DbReader, Map<string, ReturnType<DbReader['prepare']>>>();
function stateStmt(db: DbReader, sql: string) {
  let cache = stateStmts.get(db);
  if (!cache) { cache = new Map(); stateStmts.set(db, cache); }
  let stmt = cache.get(sql);
  if (!stmt) { stmt = db.prepare(sql); cache.set(sql, stmt); }
  return stmt;
}

export function replayState(db: DbReader, head: string, path: readonly StoryNode[] = readTreePath(db, head)) {
  if (path.at(-1)?.id !== head) throw new Error('Replay path does not end at the requested head');
  // Baselines are large blobs. Find the branch's most recent baseline by key before
  // loading it. Copying every past compressed save into Node scales with the whole game.
  const bases = new Set(stateStmt(db, 'SELECT committed_head FROM season_baselines UNION ALL SELECT committed_head FROM sandbox_baselines')
    .all().map(({ committed_head }) => committed_head));
  const start = path.findLastIndex(({ id }) => bases.has(id));
  if (start < 0) throw new Error('Save has no season baseline for this path');
  const baseId = path[start]!.id;
  const state = baselineForReplay(db, stateStmt(db, `SELECT snapshot_gz FROM season_baselines WHERE committed_head = ?1
    UNION ALL SELECT snapshot_gz FROM sandbox_baselines WHERE committed_head = ?1 LIMIT 1`).get(baseId)?.snapshot_gz);
  // A new baseline is itself a playable head. Online effects can arrive there before its first turn.
  const sameEpoch = path.slice(start);
  let deltas: StoredDelta[] = [];
  if (stateStmt(db, 'SELECT 1 FROM state_deltas WHERE season_index = ? LIMIT 1').get(state.clock.seasonIndex)) {
    const nodes = new Map(sameEpoch.map((node) => [node.id, node]));
    deltas = stateStmt(db, `SELECT d.seq, d.node_id, coalesce(m.source, d.source) AS source, d.op, d.payload_json, d.resolved_json, d.created_at
      FROM state_deltas d LEFT JOIN state_delta_merge_sources m ON m.seq = d.seq
      WHERE d.season_index = ? AND d.node_id IN (SELECT value FROM json_each(?)) ORDER BY d.seq`).all(
    state.clock.seasonIndex, JSON.stringify(sameEpoch.map(({ id }) => id))).map((row) => {
      const node = nodes.get(String(row.node_id))!;
      const payload = DeltaOpSchema.parse(JSON.parse(String(row.payload_json)));
      if (payload.op !== row.op) throw new Error('State delta operation does not match its payload');
      return {
        seq: Number(row.seq), nodeId: node.id, userNodeId: node.role === 'narrator' ? node.parentId ?? node.id : node.id,
        source: SourceSchema.parse(row.source), op: payload, createdAt: String(row.created_at),
        resolved: row.resolved_json === null ? [] : z.array(Entity).parse(JSON.parse(String(row.resolved_json))),
      };
    });
    for (const delta of deltas) applyDelta(state, delta);
  }
  // Sealing is deliberately not rolled back when rereading a historical path.
  if (state.bonds.length) {
    const sealed = new Set(stateStmt(db, 'SELECT id FROM immutable_bonds WHERE sealed = 1').all().map(({ id }) => Number(id)));
    for (const bond of state.bonds) if (sealed.has(bond.id)) bond.sealed = true;
  }
  return { baseId, state, path, deltas };
}

type LocationRegion = (id: string) => StateSnapshot['scene']['region'] | undefined;
type PublicStateRows = Pick<ReplayState, 'clock'> & SceneRows & {
  relations: ReadonlyArray<Pick<ReplayState['relations'][number], 'a' | 'b' | 'stage' | 'notes'>>;
  life: Pick<ReplayState['life'], 'originRegion'>;
};

export function readWorldClock(db: DbReader) {
  const row = stateStmt(db, 'SELECT * FROM world_clock WHERE id = 1').get();
  if (!row) throw new Error('Save clock is missing');
  return {
    clock: WorldClockSchema.parse({
      ...YEAR_FLOW, eraName: row.era_name, year: row.year, season: row.season, seasonIndex: row.season_index, dayInSeason: row.day_in_season,
      shichen: row.shichen, solarTerm: row.solar_term, updatedAt: row.updated_at, lastAdvanceLocalDay: row.last_advance_local_day,
    }),
    anchorMs: Number(row.monotonic_anchor_ms), rollbackLocked: row.rollback_locked === 1,
  };
}

// The active head owns these projections. Historical heads must use replayState instead.
export function readMaterializedState(db: DbReader, locationRegion: LocationRegion): StateSnapshot {
  const entities = db.all('SELECT id, lore_id, state_json FROM entities').map((row) => ({
    id: String(row.id), loreId: row.lore_id === null ? null : String(row.lore_id), state: EntityStateSchema.parse(JSON.parse(String(row.state_json))),
  }));
  const relations = db.all('SELECT a, b, stage, notes FROM relationships').map((row) => ({
    a: String(row.a), b: String(row.b), stage: RelationStageSchema.parse(row.stage), notes: String(row.notes),
  }));
  const originRegion = MortalRegionSchema.parse(readPlayerLife(db, entities)?.origin_region);
  const cast = db.get(`SELECT *, (SELECT value FROM save_meta WHERE key = 'scene_projection_kind') AS kind
    FROM scene_projection WHERE id = 1`);
  const scene = cast?.kind === 'explicit' || cast?.kind === 'explicit_unset' ? {
    subLocation: cast.kind === 'explicit' ? cast.sub_location as string | null : undefined,
    presentNpcIds: z.array(id).parse(JSON.parse(String(cast.present_npcs_json))),
    companions: z.array(id).parse(JSON.parse(String(cast.companions_json))),
  } : undefined;
  return publicState({ clock: readWorldClock(db).clock, entities, relations, life: { originRegion }, scene }, (id) => {
    const dynamic = db.get('SELECT region, category FROM dynamic_lore WHERE id = ?', id);
    return dynamic && isPlaceCategory(CategoryCodeSchema.parse(dynamic.category)) ? RegionSchema.parse(dynamic.region) : locationRegion(id);
  });
}

export function publicState(state: PublicStateRows, locationRegion: LocationRegion, validate = true): StateSnapshot {
  const player = state.entities.find(({ id }) => id === 'player')?.state;
  if (!player) throw new Error('Save has no player state');
  const locationId = player.locationId;
  const present = new Set(presentNpcEntityIds(state));
  const companionIds = state.scene && new Set(state.scene.companions);
  const presentRows = state.entities.filter(({ id }) => present.has(id));
  const npcIds = presentRows.map(({ id, loreId }) => loreId ?? id).sort(compare);
  const { moodNote: _internal, ...visiblePlayer } = player;
  if (visiblePlayer.persona && !Object.keys(visiblePlayer.persona).length) delete visiblePlayer.persona;
  const snap: StateSnapshot = {
    clock: { ...state.clock, ...YEAR_FLOW },
    player: visiblePlayer,
    scene: {
      locationId,
      npcIds,
      region: (locationId ? locationRegion(locationId) : undefined) ?? state.life.originRegion,
      ...(state.scene?.subLocation !== undefined ? { subLocation: state.scene.subLocation } : {}),
      ...(companionIds ? { companions: presentRows.filter(({ id }) => companionIds.has(id)).map(({ id, loreId }) => loreId ?? id).sort(compare) } : {}),
    },
    relations: [...state.relations].sort((x, y) => compare(x.a, y.a) || compare(x.b, y.b))
      .map(({ a, b, stage }) => ({ a, b, stage })),
  };
  return validate ? StateSnapshotSchema.parse(snap) : snap;
}

export function stateLore(state: ReplayState): SaveLore {
  return { dynamic: state.dynamic.map(({ promoted: _, createdNode: _node, createdSeasonIndex: _season, updatedNode: _update, ...row }) => row),
    overlays: state.overlays.map(({ source: _, deltaSeq: _seq, ...row }) => row) };
}

/** The active branch already owns these projections. Background windows do not need a full story replay to read cards. */
export const readMaterializedLore = readSaveLore;

export const stateBonds = (state: ReplayState): ContextBond[] => state.bonds
  .map(({ id, a, b, summary, sourceNode, sealed, seasonIndex }) => ({ id, a, b, summary, sourceNode, sealed, seasonIndex }));
