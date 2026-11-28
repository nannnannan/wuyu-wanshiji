import { gunzipSync, gzipSync } from 'node:zlib';
import { z } from 'zod';
import {
  BondDraftSchema, CategoryCodeSchema, DeltaOpSchema, EntityStateSchema, FlagValueSchema, LifeEndCauseSchema,
  MortalRegionSchema, OverlayFieldSchema, RelationStageSchema, RegionSchema, SourceSchema, StateSnapshotSchema, WorldClockSchema,
} from '@wuyu/shared';
import type { ContextBond, DeltaOp, RelationStage, Source, StateSnapshot } from '@wuyu/shared';
import type { DbReader } from '../../../infra/db/read/index.ts';
import { advanceShichen } from '../../clock/index.ts';
import type { SaveLore } from '../../lore/read/index.ts';
import { readTreePath } from '../../tree/index.ts';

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
  source: z.enum(['season_sim', 'judge', 'reincarnation_leap', 'sandbox']), deltaSeq: seq,
});
const Dynamic = z.strictObject({
  id, category: CategoryCodeSchema, title: id, region: RegionSchema, summary_compact: id, content_core: id,
  keys: z.array(id.min(2)), promoted: z.boolean(), createdNode: id, createdSeasonIndex: ordinal,
});
const Bond = BondDraftSchema.extend({ id: z.int().positive(), seasonIndex: ordinal, lifeNo: z.int().positive(), sourceNode: id, sealed: z.boolean() });
const ReplayStateSchema = z.strictObject({
  clock: WorldClockSchema, entities: z.array(Entity), relations: z.array(Relation),
  overlays: z.array(Overlay), dynamic: z.array(Dynamic), bonds: z.array(Bond), flags: z.record(id, FlagValueSchema),
  life: z.strictObject({ no: z.int().positive(), originRegion: MortalRegionSchema,
    end: z.strictObject({ seasonIndex: ordinal, cause: LifeEndCauseSchema }).nullable() }),
});
export type ReplayState = z.infer<typeof ReplayStateSchema>;
export type StoredDelta = {
  seq: number; nodeId: string; userNodeId: string; source: Source; op: DeltaOp; createdAt: string; resolved: StoredEntity[];
};
export function lastDeltaSeq(db: DbReader): number {
  // Sandbox pruning must not let an old read set mistake a reused sequence for the same write.
  return Number(db.get(`SELECT max((SELECT coalesce(max(seq), 0) FROM state_deltas),
    coalesce((SELECT CAST(value AS INTEGER) FROM save_meta WHERE key = 'delta_seq_highwater'), 0)) AS seq`)!.seq);
}
const blobLimit = 32 * 1024 * 1024;
export function packState(state: ReplayState): Uint8Array {
  return gzipSync(JSON.stringify(ReplayStateSchema.parse(state)));
}
export function unpackState(blob: unknown): ReplayState {
  if (!(blob instanceof Uint8Array)) throw new Error('Invalid season baseline data');
  return ReplayStateSchema.parse(JSON.parse(gunzipSync(blob, { maxOutputLength: blobLimit }).toString('utf8')));
}

export const entity = (state: ReplayState, id: string) => state.entities.find((row) => row.id === id);
export const orderedPair = (a: string, b: string): [string, string] => a < b ? [a, b] : [b, a];
const relationLadder = ['rival', 'estranged', 'stranger', 'acquainted', 'friendly', 'confidant', 'jiaoxin', 'xindong', 'qingxin', 'daolv'] as const;
export const stepRelationStage = (stage: RelationStage, amount: number): RelationStage =>
  relationLadder[Math.max(0, Math.min(relationLadder.length - 1, relationLadder.indexOf(stage) + amount))]!;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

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
  switch (op.op) {
    case 'time.advance': state.clock = advanceShichen(state.clock, op.shichen, 0, createdAt); break;
    case 'location.move': target(op.target).locationId = op.to; break;
    case 'mood.shift': Object.assign(target(op.target), { mood: op.to, moodNote: op.why }); break;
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
      row.stage = stepRelationStage(row.stage, op.dir);
      row.affinity = Math.max(-100, Math.min(100, row.affinity + op.dir * 10));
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
    case 'entity.spawn': {
      const spawned = delta.resolved.find((row) => row.kind === 'dynamic');
      if (!spawned) throw new Error('Spawn delta is missing its resolved entity');
      state.dynamic.push({ ...op.draft, keys: op.draft.keys.filter((key) => key.length >= 2), id: spawned.id, promoted: false,
        createdNode: nodeId, createdSeasonIndex: state.clock.seasonIndex });
      break;
    }
    case 'overlay.set': {
      const index = state.overlays.findIndex((row) => row.loreId === op.loreId && row.field === op.field);
      // V1's overlay projection calls trusted system overlays season_sim. The delta still records its precise source.
      const row = { loreId: op.loreId, field: op.field, value: op.value, sinceSeasonIndex: state.clock.seasonIndex,
        deltaSeq: seq, source: source === 'sandbox' ? 'sandbox' as const : 'season_sim' as const };
      if (index < 0) state.overlays.push(row);
      else state.overlays[index] = row;
      break;
    }
    case 'life.end':
      if (op.target && op.target !== 'player') target(op.target).alive = false;
      else state.life.end = { cause: op.cause, seasonIndex: state.clock.seasonIndex };
      break;
  }
}

export function replayState(db: DbReader, head: string) {
  const path = readTreePath(db, head);
  const members = JSON.stringify(path.map(({ id }) => id));
  const bases = db.all(`SELECT committed_head, snapshot_gz FROM season_baselines WHERE committed_head IN (SELECT value FROM json_each(?1))
    UNION ALL SELECT committed_head, snapshot_gz FROM sandbox_baselines WHERE committed_head IN (SELECT value FROM json_each(?1))`, members);
  const byId = new Map(bases.map((row) => [row.committed_head, row.snapshot_gz]));
  const start = path.findLastIndex(({ id }) => byId.has(id));
  if (start < 0) throw new Error('Save has no season baseline for this path');
  const baseId = path[start]!.id;
  const state = unpackState(byId.get(baseId));
  // A new baseline is itself a playable head. Online effects can arrive there before its first turn.
  const sameEpoch = path.slice(start);
  const nodes = new Map(sameEpoch.map((node) => [node.id, node]));
  const deltas: StoredDelta[] = db.all(`SELECT d.seq, d.node_id, coalesce(m.source, d.source) AS source, d.op, d.payload_json, d.resolved_json, d.created_at
    FROM state_deltas d LEFT JOIN state_delta_merge_sources m ON m.seq = d.seq
    WHERE d.season_index = ? AND d.node_id IN (SELECT value FROM json_each(?)) ORDER BY d.seq`,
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
  // Sealing is deliberately not rolled back when rereading a historical path.
  const sealed = new Set(db.all('SELECT id FROM immutable_bonds WHERE sealed = 1').map(({ id }) => Number(id)));
  for (const bond of state.bonds) if (sealed.has(bond.id)) bond.sealed = true;
  return { baseId, state, path, deltas };
}

type LocationRegion = (id: string) => StateSnapshot['scene']['region'] | undefined;
type PublicStateRows = Pick<ReplayState, 'clock'> & {
  entities: ReadonlyArray<Pick<StoredEntity, 'id' | 'loreId' | 'state'>>;
  relations: ReadonlyArray<Pick<ReplayState['relations'][number], 'a' | 'b' | 'stage' | 'notes'>>;
  life: Pick<ReplayState['life'], 'originRegion'>;
};

export function readWorldClock(db: DbReader) {
  const row = db.get('SELECT * FROM world_clock WHERE id = 1');
  if (!row) throw new Error('Save clock is missing');
  return {
    clock: WorldClockSchema.parse({
      eraName: row.era_name, year: row.year, season: row.season, seasonIndex: row.season_index, dayInSeason: row.day_in_season,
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
  const originRegion = MortalRegionSchema.parse(db.get('SELECT origin_region FROM lives ORDER BY life_no DESC LIMIT 1')?.origin_region);
  return publicState({ clock: readWorldClock(db).clock, entities, relations, life: { originRegion } }, (id) => locationRegion(id)
    ?? RegionSchema.optional().parse(db.get('SELECT region FROM dynamic_lore WHERE id = ?', id)?.region));
}

export function publicState(state: PublicStateRows, locationRegion: LocationRegion): StateSnapshot {
  const player = state.entities.find(({ id }) => id === 'player')?.state;
  if (!player) throw new Error('Save has no player state');
  const locationId = player.locationId;
  const npcIds = state.entities.filter((row) => row.id !== 'player' && row.state.alive !== false && row.state.locationId === locationId && locationId !== null)
    .map((row) => row.loreId ?? row.id).sort(compare);
  return StateSnapshotSchema.parse({ clock: state.clock, player,
    scene: { locationId, npcIds, region: (locationId ? locationRegion(locationId) : undefined) ?? state.life.originRegion },
    relations: [...state.relations].sort((x, y) => compare(x.a, y.a) || compare(x.b, y.b))
      .map(({ a, b, stage, notes }) => ({ a, b, stage, notes })),
  });
}

export function stateLore(state: ReplayState): SaveLore {
  return { dynamic: state.dynamic.map(({ promoted: _, createdNode: _node, createdSeasonIndex: _season, ...row }) => row),
    overlays: state.overlays.map(({ source: _, deltaSeq: _seq, ...row }) => row) };
}

const ProjectedDynamic = Dynamic.omit({ promoted: true, createdNode: true, createdSeasonIndex: true });
const ProjectedOverlay = Overlay.omit({ source: true, deltaSeq: true });
/** The active branch already owns these projections. Background windows do not need a full story replay to read cards. */
export function readMaterializedLore(db: DbReader): SaveLore {
  return {
    dynamic: db.all(`SELECT id, category, title, region, summary_compact, content_core, keys_json FROM dynamic_lore`)
      .map(({ keys_json, ...row }) => ProjectedDynamic.parse({ ...row, keys: JSON.parse(String(keys_json)) })),
    overlays: db.all('SELECT lore_id AS loreId, field, value, since_season_index AS sinceSeasonIndex FROM world_overlay')
      .map((row) => ProjectedOverlay.parse(row)),
  };
}

export const stateBonds = (state: ReplayState): ContextBond[] => state.bonds
  .map(({ id, a, b, summary, sourceNode, sealed, seasonIndex }) => ({ id, a, b, summary, sourceNode, sealed, seasonIndex }));
