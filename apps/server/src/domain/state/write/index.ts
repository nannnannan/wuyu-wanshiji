export { keepVersion, setPreferences, saveSummary, editSummary, refineSummary } from './daily.ts';
export { configureCrises, crisisActions } from './crises.ts';
export { ensurePlayerBook, writePlayerPage } from './player-book.ts';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  DELTA_POLICY, DeltaOpSchema, isPlaceCategory, RealmStageSchema, SourceSchema, PLAYER_BOOK_ID,
} from '@wuyu/shared';
import type { Commitment, DeltaOp, DynamicLoreDraft, Region, Source, TreasureGrade } from '@wuyu/shared';
import type { DbReader, DbValue } from '../../../infra/db/read/index.ts';
import type { AttemptGate, FrozenVerdict } from '../../ledger/index.ts';
import { MemoryDraftSchema } from '../../memory/index.ts';
import type { MemoryDraft } from '../../memory/index.ts';
import { applyDelta, entity, lastDeltaSeq, orderedPair, presentNpcEntityIds } from '../read/index.ts';
import type { Pace, ReplayState, StoredDelta, StoredEntity } from '../read/index.ts';

export { readPace } from '../read/index.ts';
export type { Pace } from '../read/index.ts';

export interface StateDb extends DbReader {
  run(sql: string, ...params: DbValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
}
export interface CatalogLookup {
  locationRegion(id: string): Region | undefined;
  newsRegion?(id: string): string | undefined;
  npcRegion?(id: string): Region | undefined;
  npc(id: string, at: string): StoredEntity | undefined;
  itemGrade(id: string): { grade: TreasureGrade; natal?: boolean; stackable?: boolean } | undefined;
  loreExists(id: string): boolean;
  isArt?(id: string): boolean;
  conflictsWithCanon(subject: string, predicate: string, object: string): boolean;
}
export class WriteRejected extends Error {
  override readonly name = 'WriteRejected';
  readonly reason: string;
  constructor(reason: string) { super(reason); this.reason = reason; }
}
function requireWrite(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new WriteRejected(reason);
}

type Provenance = { kind: 'judge'; verdict: FrozenVerdict; gate: AttemptGate | null }
  | { kind: 'extractor'; verdict: FrozenVerdict }
  | { kind: 'season_sim'; jobId: string; claims?: boolean }
  | { kind: 'npc_life' | 'steward'; scopeId: string }
  | { kind: 'system'; publicLore?: true }
  | { kind: 'sandbox' };
interface BatchOptions {
  db: StateDb; state: ReplayState; pathDeltas: readonly StoredDelta[];
  nodeId: string; userNodeId: string; at: string; pace: Pace; catalog: CatalogLookup; provenance: Provenance;
  onDrop?: DropItem | undefined;
}
type DropItem = (item: string, reason: string) => void;
const opArray = z.array(DeltaOpSchema).max(32);
const unlockOps = z.array(DeltaOpSchema);
const seasonOps = z.array(DeltaOpSchema).max(512);
const keyPair = (a: string, b: string) => JSON.stringify(orderedPair(a, b));
export function deltaEntityIds(op: DeltaOp, state?: Pick<ReplayState, 'scene'>): string[] {
  if (op.op === 'scene.shift') return ['player', ...op.enter ?? [], ...op.leave ?? [], ...op.companions ?? state?.scene?.companions ?? []];
  if (op.op === 'location.move' && op.target === 'player') return ['player', ...state?.scene?.companions ?? []];
  if ('target' in op && op.target !== undefined) return [op.target];
  if (op.op === 'relation.step') return [op.a, op.b];
  if (op.op === 'bond.add') return [op.bond.a, op.bond.b];
  if (op.op === 'life.end') return ['player'];
  return [];
}
const dynamicKeys = (keys: string[]) => JSON.stringify([...new Set(keys.filter((key) => key.length >= 2))].sort());
function sameAppend(state: ReplayState, op: Extract<DeltaOp, { op: 'entity.spawn' | 'bond.add' }>): boolean {
  if (op.op === 'bond.add') {
    const { a, b, kind } = op.bond;
    return state.bonds.some((row) => row.lifeNo === state.life.no && row.kind === kind && keyPair(row.a, row.b) === keyPair(a, b));
  }
  const { category, title, region, summary_compact, content_core, keys } = op.draft;
  return state.dynamic.some((row) => row.category === category && row.title === title && row.region === region
    && row.summary_compact === summary_compact && row.content_core === content_core && dynamicKeys(row.keys) === dynamicKeys(keys));
}
const crockford = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function encodeBase32(value: bigint, length: number): string {
  let result = '';
  for (let i = 0; i < length; ++i, value >>= 5n) result = crockford[Number(value & 31n)]! + result;
  return result;
}
export function storyId(ms: number): string {
  const entropy = BigInt('0x' + randomBytes(10).toString('hex'));
  return encodeBase32(BigInt(Math.max(0, ms)), 10) + encodeBase32(entropy, 16);
}

// Only already-authorized operations reach the deterministic reducer. The caller owns a single transaction.
export function appendDeltas(opts: BatchOptions, proposals: unknown): StoredDelta[] {
  const { db, state, at, catalog, nodeId, userNodeId, provenance } = opts;
  const source: Source = SourceSchema.parse(provenance.kind);
  const unlocks = new Set(provenance.kind === 'judge' ? provenance.verdict.ruling.unlock?.map(({ loreId }) => loreId) : []);
  const parsed = (source === 'season_sim' ? seasonOps : unlocks.size ? unlockOps.max(32 + unlocks.size) : opArray).safeParse(proposals);
  requireWrite(parsed.success, 'invalid_delta_shape');
  if (provenance.kind === 'season_sim') {
    requireWrite(db.get("SELECT id FROM sim_jobs WHERE id = ? AND status = 'awaiting_commit'", provenance.jobId), 'unverified_season_job');
  }
  if (source === 'sandbox') requireWrite(db.get("SELECT value FROM save_meta WHERE key = 'mode'")?.value === 'sandbox', 'formal_sandbox_source');
  const verdict = 'verdict' in provenance ? provenance.verdict : undefined;
  if (verdict) {
    requireWrite(verdict.userNodeId === userNodeId && db.get('SELECT id FROM verdicts WHERE id = ? AND user_node = ?', verdict.id, userNodeId),
      'unverified_verdict');
  }
  const currentSeason = state.clock.seasonIndex;
  const recent = source === 'npc_life' || source === 'steward' ? [] : opts.pathDeltas.filter((delta) =>
    delta.userNodeId === userNodeId && delta.source !== 'npc_life' && delta.source !== 'steward');
  const relations = new Map<string, number>();
  for (const delta of recent) {
    if (delta.op.op === 'relation.step') {
      const key = keyPair(delta.op.a, delta.op.b);
      relations.set(key, (relations.get(key) ?? 0) + 1);
    }
  }
  const written: StoredDelta[] = [];
  const touched = new Set<string>();
  let seq = lastDeltaSeq(db);
  const validPlace = (id: string) => catalog.locationRegion(id)
    || state.dynamic.some((row) => row.id === id && isPlaceCategory(row.category));
  const knownLore = (id: string) => state.dynamic.some((row) => row.id === id) || catalog.loreExists(id);
  const checkLoreBindings = ({ location_id, faction_id, bind_json }: Pick<DynamicLoreDraft, 'location_id' | 'faction_id' | 'bind_json'>) => {
    for (const location of [...location_id ? [location_id] : [], ...bind_json?.locations ?? []]) {
      requireWrite(validPlace(location), 'unknown_lore_location');
    }
    for (const faction of [...faction_id ? [faction_id] : [], ...bind_json?.factions ?? []]) {
      requireWrite(knownLore(faction), 'unknown_lore_faction');
    }
  };
  const acceptOp = (proposed: DeltaOp) => {
    let op = proposed;
    requireWrite((DELTA_POLICY[op.op] as readonly Source[]).includes(source), 'source_forbidden:' + op.op);
    if (provenance.kind === 'system' && op.op.startsWith('lore.')) requireWrite(provenance.publicLore, 'source_forbidden:' + op.op);
    const hierarchy = provenance.kind === 'season_sim' && provenance.claims === true;
    if (source === 'season_sim' && !hierarchy) {
      requireWrite(op.op !== 'location.move' && op.op !== 'item.remove' && op.op !== 'bond.add', 'source_forbidden:' + op.op);
    }
    if (provenance.kind === 'judge') {
      const { intent, dice } = provenance.verdict;
      if (intent === 'duel' && dice?.won === false) {
        const rewardBond = op.op === 'bond.add'
          && op.bond.kind !== 'betrayal' && op.bond.kind !== 'blood_feud' && op.bond.kind !== 'cost';
        requireWrite(op.op !== 'item.add' && !rewardBond, 'dice_does_not_allow_reward');
      }
    }
    if (provenance.kind === 'extractor') {
      if (op.op === 'location.move' || op.op === 'item.remove') requireWrite(op.target === 'player', 'extractor_target_forbidden');
      if (op.op === 'relation.step') requireWrite(op.a === 'player' || op.b === 'player', 'extractor_relation_requires_player');
      if (op.op === 'overlay.set') requireWrite(['title_alias', 'public_append', 'persona_shift'].includes(op.field), 'extractor_overlay_forbidden');
    }
    const resolved: StoredEntity[] = [];
    const getEntity = (id: string) => {
      const existing = entity(state, id) ?? resolved.find((row) => row.id === id);
      if (existing) return existing;
      // A named stranger joins the cast only when an authorized state operation needs the actor.
      const actor = state.dynamic.find(row => row.id === id && (row.category === 'npc_archetype' || row.category === 'npc_core'));
      const initial: StoredEntity | undefined = actor ? {
        id, loreId: id, name: actor.title, kind: 'dynamic', activeCircle: false, updatedAt: at, updatedSeq: seq + 1,
        state: { realm: 'lianqi', realmPhase: 'early', items: [], mood: '澄明', obsession: actor.summary_compact,
          lifespanYears: 80, locationId: actor.location_id ?? null },
      } : catalog.npc(id, at);
      requireWrite(initial, 'unknown_entity');
      resolved.push(initial);
      return initial;
    };
    switch (op.op) {
      case 'time.advance': break;
      case 'location.move': {
        const { to } = op;
        getEntity(op.target);
        requireWrite(validPlace(to), 'unknown_location');
        break;
      }
      case 'scene.shift': {
        requireWrite(!op.locationId || validPlace(op.locationId), 'unknown_location');
        const present = new Set(presentNpcEntityIds(state));
        const entered = new Set(op.enter);
        const departed = new Set(op.leave);
        const validActor = (id: string) => id !== 'player' && !state.dynamic.some((row) => row.id === id && isPlaceCategory(row.category));
        for (const id of entered) {
          requireWrite(validActor(id) && !departed.has(id), 'invalid_scene_actor');
          const row = getEntity(id);
          requireWrite(row.state.alive !== false && !state.overlays.some((overlay) => (overlay.loreId === id || overlay.loreId === row.loreId)
            && overlay.field === 'alive' && (overlay.value === '0' || overlay.value === 'false')), 'inactive_scene_actor');
        }
        for (const id of departed) requireWrite(validActor(id) && entity(state, id), 'unknown_scene_actor');
        for (const id of op.companions ?? []) requireWrite(validActor(id) && !departed.has(id) && (present.has(id) || entered.has(id)),
          'companion_not_in_scene');
        break;
      }
      case 'obsession.shift': case 'realm.set': case 'mood.shift': getEntity(op.target); break;
      case 'relation.step': {
        requireWrite(op.a !== op.b, 'relation_to_self');
        if (op.rupture) {
          requireWrite(op.dir === -1, 'rupture_requires_negative');
          requireWrite(source === 'judge' || source === 'season_sim' || source === 'sandbox', 'rupture_source_forbidden');
        }
        const a = getEntity(op.a);
        const b = getEntity(op.b);
        if (source === 'extractor') {
          requireWrite(a.state.locationId !== null && a.state.locationId === b.state.locationId, 'extractor_relation_requires_scene');
          if (state.scene) requireWrite(presentNpcEntityIds(state).includes(a.id === 'player' ? b.id : a.id), 'extractor_relation_requires_scene');
        }
        const key = keyPair(op.a, op.b);
        const used = relations.get(key) ?? 0;
        requireWrite(used < (hierarchy ? 2 : 1), 'relation_step_limit');
        relations.set(key, used + 1);
        break;
      }
      case 'item.add': {
        const target = getEntity(op.target);
        const rank = catalog.itemGrade(op.item.id);
        requireWrite(rank, 'unknown_item_grade');
        const { grade, natal } = rank;
        requireWrite((!op.item.grade || op.item.grade === grade) && (op.item.natal !== true || natal === true),
          'item_grade_does_not_match_catalog');
        const itemId = op.item.id;
        if (natal === true || rank.stackable === false) {
          requireWrite(op.item.count === 1, 'unique_item_count');
          requireWrite(!target.state.items.some(({ id }) => id === itemId), 'unique_item_exists');
          if (hierarchy) requireWrite(!state.entities.some((row) => row.state.items.some(({ id }) => id === itemId)), 'unique_item_owned');
        }
        requireWrite(Number.isSafeInteger((target.state.items.find(({ id }) => id === itemId)?.count ?? 0) + op.item.count), 'item_count_overflow');
        op = { ...op, item: { id: itemId, count: op.item.count, grade, ...(natal === undefined ? {} : { natal }) } };
        break;
      }
      case 'item.remove': {
        const { itemId } = op;
        requireWrite(getEntity(op.target).state.items.some((item) => item.id === itemId), 'missing_item');
        break;
      }
      case 'bond.add': {
        const { a, b } = op.bond;
        requireWrite(a !== b, 'bond_to_self');
        getEntity(a);
        getEntity(b);
        if (sameAppend(state, op)) return;
        break;
      }
      case 'pact.open': {
        const { id: pactId, counterparty, dueSeason, locationId } = op;
        requireWrite(counterparty !== 'player' && !state.commitments?.some(({ id }) => id === pactId), 'invalid_or_duplicate_commitment');
        getEntity(counterparty);
        requireWrite(dueSeason == null || dueSeason >= currentSeason, 'past_commitment_due_season');
        requireWrite(!locationId || validPlace(locationId), 'unknown_commitment_location');
        break;
      }
      case 'pact.settle': {
        const pactId = op.id;
        requireWrite(state.commitments?.some(({ id, status }) => id === pactId && status === 'open'), 'commitment_not_open');
        break;
      }
      case 'art.learn': {
        const { artId } = op;
        const art = state.dynamic.find(({ id }) => id === artId);
        requireWrite(art ? art.category === 'art_technique' : (catalog.isArt?.(artId) ?? catalog.loreExists(artId)), 'unknown_art');
        const prior = getEntity(op.target).state.arts?.find(({ id }) => id === artId);
        if (prior && prior.mastery >= (op.mastery ?? 1)) return;
        break;
      }
      case 'entity.spawn': {
        checkLoreBindings(op.draft);
        if (sameAppend(state, op)) return;
        const id = 'dyn.' + storyId(Date.parse(at)).toLowerCase();
        const playerLocation = entity(state, 'player')?.state.locationId ?? null;
        const spawnLocation = isPlaceCategory(op.draft.category)
          || (hierarchy && playerLocation && catalog.locationRegion(playerLocation) !== op.draft.region) ? null : playerLocation;
        resolved.push({ id, loreId: id, kind: 'dynamic', name: op.draft.title, activeCircle: false,
          state: { realm: 'lianqi', realmPhase: 'early', items: [], mood: '澄明', obsession: op.draft.summary_compact, lifespanYears: 80,
            locationId: spawnLocation }, updatedAt: at, updatedSeq: seq + 1 });
        break;
      }
      case 'lore.create': {
        requireWrite(op.loreId.startsWith('dyn.' + op.draft.region + '.') && /^dyn\.[a-z]+\.[a-z0-9_-]+$/u.test(op.loreId)
          && !knownLore(op.loreId) && !entity(state, op.loreId), 'invalid_lore_id');
        const { title } = op.draft;
        requireWrite(!state.dynamic.some(row => row.title === title), 'duplicate_dynamic_lore');
        checkLoreBindings(op.draft);
        break;
      }
      case 'lore.delete': {
        const { loreId } = op;
        requireWrite(state.dynamic.some(row => row.id === loreId), 'unknown_dynamic_lore');
        break;
      }
      case 'lore.evolve': {
        const { loreId } = op;
        requireWrite(state.dynamic.some(({ id }) => id === loreId), 'unknown_dynamic_lore');
        requireWrite(Object.keys(op.patch).length > 0, 'empty_dynamic_lore_patch');
        checkLoreBindings(op.patch);
        break;
      }
      case 'overlay.set': {
        const { loreId, field, value } = op;
        requireWrite(knownLore(loreId), 'unknown_overlay_lore');
        if (field === 'alive') requireWrite(value === '0' || value === '1' || value === 'true' || value === 'false', 'invalid_overlay_alive');
        if (field === 'realm') requireWrite(RealmStageSchema.safeParse(value).success, 'invalid_overlay_realm');
        if (field === 'location_id') requireWrite(validPlace(value), 'unknown_overlay_location');
        break;
      }
      case 'life.end':
        if (op.target && op.target !== 'player') {
          const judgeLethal = provenance.kind === 'judge'
            && (provenance.verdict.intent === 'duel' || provenance.verdict.intent === 'karma');
          requireWrite((hierarchy || judgeLethal) && getEntity(op.target).state.alive !== false, 'npc_life_end_forbidden');
        } else requireWrite(!state.life.end, 'life_already_ended');
        break;
      case 'flag.set':
        requireWrite(/^[a-zA-Z0-9_.:-]{1,100}$/u.test(op.key) && !['__proto__', 'prototype', 'constructor'].includes(op.key), 'invalid_flag_key');
        if (op.key.startsWith('secret.')) {
          const loreId = op.key.slice('secret.'.length);
          requireWrite(source === 'judge' && unlocks.has(loreId) && op.value === 'full' && catalog.loreExists(loreId), 'unverified_secret_unlock');
        }
        break;
    }
    const delta: StoredDelta = { seq: seq + 1, nodeId, source, userNodeId, op, createdAt: at, resolved };
    if (!resolved.length && (op.op === 'location.move' || (op.op === 'scene.shift' && state.scene))) {
      const current = entity(state, op.op === 'location.move' ? op.target : 'player')?.state.locationId;
      if (current === (op.op === 'location.move' ? op.to : op.locationId ?? current)) {
        if (!state.scene) return;
        // Probe the same reducer used for replay without changing entity versions or the ledger.
        const preview = { ...state, scene: { ...state.scene }, entities: state.entities.map((row) => ({ ...row, state: { ...row.state } })) };
        applyDelta(preview, delta);
        const sceneFields = (scene: NonNullable<ReplayState['scene']>) => [scene.subLocation, scene.presentNpcIds, scene.companions];
        if (isDeepStrictEqual(sceneFields(state.scene), sceneFields(preview.scene))) return;
      }
    }
    seq = delta.seq;
    const onlineSource = source === 'npc_life' || source === 'steward' ? source : null;
    db.run(`INSERT INTO state_deltas(seq, node_id, season_index, source, op, payload_json, verdict_id, created_at, resolved_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, seq, nodeId, currentSeason, onlineSource ? 'system' : source, op.op, JSON.stringify(op), verdict?.id ?? null, at,
    resolved.length ? JSON.stringify(resolved) : null);
    if (onlineSource) db.run('INSERT INTO state_delta_merge_sources(seq, source) VALUES (?, ?)', seq, onlineSource);
    for (const key of [...deltaEntityIds(op, state), ...resolved.map(({ id }) => id)]) touched.add(key);
    applyDelta(state, delta);
    if (op.op === 'flag.set' && provenance.kind === 'npc_life') touched.add(provenance.scopeId);
    if (op.op === 'overlay.set') {
      for (const row of state.entities) if (row.id === op.loreId || row.loreId === op.loreId) touched.add(row.id);
    }
    written.push(delta);
  };
  for (const op of parsed.data) {
    try { acceptOp(op); } catch (error) {
      if (!opts.onDrop || !(error instanceof WriteRejected)) throw error;
      opts.onDrop(op.op, error.reason);
    }
  }
  for (const key of touched) {
    db.run(`INSERT INTO entity_versions(id, version) VALUES (?, 1)
      ON CONFLICT(id) DO UPDATE SET version = entity_versions.version + 1`, key);
    db.run('UPDATE entities SET version = (SELECT version FROM entity_versions WHERE id = ?) WHERE id = ?', key, key);
  }
  if (written.length) db.run(`INSERT INTO save_meta(key, value) VALUES ('delta_seq_highwater', ?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value`, String(seq));
  return written;
}

function writeClock(db: StateDb, state: ReplayState) {
  db.run(`UPDATE world_clock SET era_name = ?, year = ?, season = ?, season_index = ?, day_in_season = ?, shichen = ?,
    solar_term = ?, updated_at = ? WHERE id = 1`, state.clock.eraName, state.clock.year, state.clock.season, state.clock.seasonIndex,
  state.clock.dayInSeason, state.clock.shichen, state.clock.solarTerm, state.clock.updatedAt);
}
function writeEntity(db: StateDb, row: StoredEntity) {
  db.run(`INSERT INTO entities(id, kind, lore_id, name, state_json, active_circle, updated_seq, updated_at, version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, coalesce((SELECT version FROM entity_versions WHERE id = ?), 0))
      ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, lore_id=excluded.lore_id,
      name=excluded.name, state_json=excluded.state_json, active_circle=excluded.active_circle,
      updated_seq=excluded.updated_seq, updated_at=excluded.updated_at, version=excluded.version`, row.id, row.kind, row.loreId, row.name,
    JSON.stringify(row.state), Number(row.activeCircle), row.updatedSeq, row.updatedAt, row.id);
}
function writeLife(db: StateDb, state: ReplayState) {
  db.run('UPDATE lives SET end_season_index = ?, end_cause = ? WHERE life_no = ?',
    state.life.end?.seasonIndex ?? null, state.life.end?.cause ?? null, state.life.no);
}
function writeSpawn(db: StateDb, row: ReplayState['dynamic'][number]) {
  db.run(`INSERT INTO dynamic_lore
    (id, category, title, region, summary_compact, content_core, keys_json, promoted, created_node, created_season_index,
     location_id, faction_id, importance, activation, bind_json, body_json, updated_node)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title, summary_compact=excluded.summary_compact, content_core=excluded.content_core,
      keys_json=excluded.keys_json, promoted=excluded.promoted, location_id=excluded.location_id, faction_id=excluded.faction_id,
      importance=excluded.importance, activation=excluded.activation, bind_json=excluded.bind_json, body_json=excluded.body_json,
      updated_node=excluded.updated_node
    WHERE dynamic_lore.updated_node IS NOT excluded.updated_node OR dynamic_lore.title <> excluded.title
      OR dynamic_lore.summary_compact <> excluded.summary_compact OR dynamic_lore.content_core <> excluded.content_core
      OR dynamic_lore.keys_json <> excluded.keys_json OR dynamic_lore.promoted <> excluded.promoted
      OR dynamic_lore.location_id IS NOT excluded.location_id OR dynamic_lore.faction_id IS NOT excluded.faction_id
      OR dynamic_lore.importance <> excluded.importance OR dynamic_lore.activation <> excluded.activation
      OR dynamic_lore.bind_json <> excluded.bind_json OR dynamic_lore.body_json <> excluded.body_json`,
  row.id, row.category, row.title, row.region, row.summary_compact, row.content_core,
  JSON.stringify(row.keys), Number(row.promoted), row.createdNode, row.createdSeasonIndex, row.location_id ?? null,
  row.faction_id ?? null, row.importance ?? 'B', row.activation ?? 'keyword', JSON.stringify(row.bind_json ?? {}),
  JSON.stringify(row.body_json ?? {}), row.updatedNode ?? null);
}
export function writeSceneProjection(db: StateDb, state: ReplayState) {
  const scene = state.scene;
  db.run('UPDATE scene_projection SET sub_location = ?, present_npcs_json = ?, companions_json = ? WHERE id = 1',
    scene?.subLocation ?? null, JSON.stringify(presentNpcEntityIds(state)), JSON.stringify(scene?.companions ?? []));
  db.run(`INSERT INTO save_meta(key, value) VALUES ('scene_projection_kind', ?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value`, !scene ? 'inferred' : scene.subLocation === undefined ? 'explicit_unset' : 'explicit');
}
function writeCommitment(db: StateDb, row: Commitment) {
  db.run(`INSERT INTO commitments(id, counterparty, kind, summary, status, opened_season, due_season, location_id, source_node, updated_seq)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET status=excluded.status, updated_seq=excluded.updated_seq`,
  row.id, row.counterparty, row.kind, row.summary, row.status, row.openedSeason, row.dueSeason, row.locationId, row.sourceNode, row.updatedSeq);
}
function writeBond(db: StateDb, row: ReplayState['bonds'][number]) {
  db.run(`INSERT OR IGNORE INTO immutable_bonds
    (id, a, b, kind, summary, season_index, life_no, source_node, sealed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  row.id, row.a, row.b, row.kind, row.summary, row.seasonIndex, row.lifeNo, row.sourceNode, Number(row.sealed));
}

/** Online merges already know the affected rows. Never rebuild the whole save in the stream's write transaction. */
export function materializeAcceptedDeltas(db: StateDb, state: ReplayState, deltas: readonly StoredDelta[]): void {
  const ids = new Set<string>();
  const sceneSeqs = new Set<number>();
  for (const { op, seq, resolved } of deltas) {
    for (const { id } of resolved) ids.add(id);
    if ('target' in op && op.target !== undefined) ids.add(op.target);
    if (op.op === 'scene.shift' || (op.op === 'location.move' && op.target === 'player')
      || (op.op === 'life.end' && op.target !== undefined && op.target !== 'player')) sceneSeqs.add(seq);
    if (op.op === 'time.advance') writeClock(db, state);
    if (op.op === 'life.end') {
      if (!op.target || op.target === 'player') writeLife(db, state);
      else {
        const loreId = entity(state, op.target)?.loreId;
        const row = loreId ? state.overlays.find((o) => o.loreId === loreId && o.field === 'alive') : undefined;
        if (row) db.run(`INSERT INTO world_overlay VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(lore_id, field) DO UPDATE SET
          value=excluded.value, since_season_index=excluded.since_season_index, source=excluded.source, delta_seq=excluded.delta_seq`,
        row.loreId, row.field, row.value, row.sinceSeasonIndex, row.source, row.deltaSeq);
      }
    }
    if (op.op === 'flag.set') db.run('INSERT INTO state_flags VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json',
      op.key, JSON.stringify(state.flags[op.key]));
    if (op.op === 'overlay.set') {
      const row = state.overlays.find(({ loreId, field }) => loreId === op.loreId && field === op.field)!;
      db.run(`INSERT INTO world_overlay VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(lore_id, field) DO UPDATE SET
        value=excluded.value, since_season_index=excluded.since_season_index, source=excluded.source, delta_seq=excluded.delta_seq`,
      row.loreId, row.field, row.value, row.sinceSeasonIndex, row.source, row.deltaSeq);
      if (op.field === 'alive') {
        for (const actor of state.entities) {
          if (actor.id !== 'player' && (actor.id === op.loreId || actor.loreId === op.loreId)) ids.add(actor.id);
        }
        sceneSeqs.add(seq);
      }
    }
    if (op.op === 'relation.step') {
      const [a, b] = orderedPair(op.a, op.b);
      const row = state.relations.find((row) => row.a === a && row.b === b)!;
      db.run(`INSERT INTO relationships VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(a, b) DO UPDATE SET
        stage=excluded.stage, affinity_hidden=excluded.affinity_hidden, notes=excluded.notes, updated_seq=excluded.updated_seq`,
      row.a, row.b, row.stage, row.affinity, row.notes, row.updatedSeq);
      ids.add(a); ids.add(b);
    }
    if (op.op === 'bond.add') writeBond(db, state.bonds.find(({ id }) => id === seq)!);
    if (op.op === 'pact.open' || op.op === 'pact.settle') writeCommitment(db, state.commitments!.find(({ id }) => id === op.id)!);
    if (op.op === 'entity.spawn') {
      const id = resolved.find(({ kind }) => kind === 'dynamic')!.id;
      writeSpawn(db, state.dynamic.find((row) => row.id === id)!);
    }
    if (op.op === 'lore.delete') {
      db.run('DELETE FROM world_overlay WHERE lore_id=?', op.loreId);
      db.run('DELETE FROM dynamic_lore WHERE id=?', op.loreId);
    }
    if (op.op === 'lore.create' || op.op === 'lore.evolve') {
      writeSpawn(db, state.dynamic.find(({ id }) => id === op.loreId)!);
      if (op.op === 'lore.evolve' && op.patch.title && entity(state, op.loreId)?.kind === 'dynamic') ids.add(op.loreId);
    }
  }
  // A move can carry companions inherited from an earlier scene delta, not named in its own payload.
  if (sceneSeqs.size) for (const row of state.entities) if (row.updatedSeq !== null && sceneSeqs.has(row.updatedSeq)) ids.add(row.id);
  for (const id of ids) writeEntity(db, entity(state, id)!);
  writeSceneProjection(db, state);
}

export function materialize(db: StateDb, state: ReplayState): void {
  writeClock(db, state);
  const ids = (rows: { id: string }[]) => JSON.stringify(rows.map((row) => row.id));
  db.run('DELETE FROM entities WHERE id NOT IN (SELECT value FROM json_each(?))', ids(state.entities));
  for (const row of state.entities) writeEntity(db, row);
  db.run('DELETE FROM relationships');
  for (const row of state.relations) db.run('INSERT INTO relationships VALUES (?, ?, ?, ?, ?, ?)',
    row.a, row.b, row.stage, row.affinity, row.notes, row.updatedSeq);
  // The player's permanent page belongs to the save, not a disposable branch projection.
  db.run('DELETE FROM dynamic_lore WHERE id<>? AND id NOT IN (SELECT value FROM json_each(?))',PLAYER_BOOK_ID,ids(state.dynamic));
  for (const row of state.dynamic) writeSpawn(db, row);
  db.run('DELETE FROM commitments');
  for (const row of state.commitments ?? []) writeCommitment(db, row);
  writeSceneProjection(db, state);
  db.run('DELETE FROM world_overlay');
  for (const row of state.overlays) db.run('INSERT INTO world_overlay VALUES (?, ?, ?, ?, ?, ?)',
    row.loreId, row.field, row.value, row.sinceSeasonIndex, row.source, row.deltaSeq);
  db.run('DELETE FROM immutable_bonds WHERE sealed = 0');
  for (const row of state.bonds) writeBond(db, row);
  db.run('DELETE FROM state_flags');
  for (const [key, value] of Object.entries(state.flags)) db.run('INSERT INTO state_flags VALUES (?, ?)', key, JSON.stringify(value));
  writeLife(db, state);
}

const protectedFact = /realm|境界|修为|突破|inventory|item|物品|loot|time|时钟|历法|clock|last_advance|season_index|verdict|裁[定决]|骰|entity\.spawn|flag\.set|pact\.|commitment_status|承诺状态|履约状态|art\.learn|功法熟练/iu;
export function appendMemory(db: StateDb, input: unknown, source: 'extractor' | 'season_sim' | 'memory_compactor',
  from: string, to: string, season: number, at: string, catalog: CatalogLookup,
  scope: { path: ReadonlySet<string>; entities: readonly string[]; compactedPath?: readonly string[] }, onDrop?: DropItem): void {
  const decoded = MemoryDraftSchema.safeParse(input);
  requireWrite(decoded.success, 'invalid_memory_shape');
  const draft: MemoryDraft = decoded.data;
  const compacted = source === 'memory_compactor' && (scope.compactedPath?.length ?? 0) >= 2
    ? JSON.stringify(scope.compactedPath) : undefined;
  const remember = (ref: string, isScene = false) => db.run(`INSERT INTO memory_provenance
    (doc_ref, source_nodes_json, compacted) VALUES (?, ?, ?)`, ref, compacted ?? JSON.stringify([from, to]), Number(isScene));
  const link = (kind: 'summary' | 'episode' | 'fact', id: number | bigint, related: readonly string[] = []) => {
    const keys = JSON.stringify([...new Set([...scope.entities, ...related])]);
    db.run(`INSERT OR IGNORE INTO memory_entities(doc_kind, doc_id, entity_id, season_index)
      SELECT ?, ?, value, ? FROM json_each(?)`, kind, String(id), season, keys);
  };
  for (const row of draft.summaries) {
    requireWrite(source !== 'extractor' || row.level === 1, 'extractor_only_scene_summaries');
    const inserted = db.run(`INSERT INTO memory_summaries(level, owner, from_node, to_node, season_index, text, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, row.level, row.owner, from, to, season, row.text, at);
    link('summary', inserted.lastInsertRowid);
    remember('summary:' + inserted.lastInsertRowid, compacted !== undefined && row.level === 1 && row.owner === 'world');
    if (compacted !== undefined && row.level === 1 && row.owner === 'world') {
      // A per-reply beat spans one direct user-to-narrator edge on the compacted path.
      db.run(`UPDATE memory_summaries SET superseded_by = ?1
        WHERE sealed = 0 AND level = 1 AND owner = 'world' AND superseded_by IS NULL AND id <> ?1
          AND from_node IN (SELECT value FROM json_each(?2)) AND to_node IN (SELECT value FROM json_each(?2))
          AND EXISTS (SELECT 1 FROM nodes AS reply JOIN nodes AS input ON input.id = reply.parent_id
            WHERE reply.id = memory_summaries.to_node AND input.id = memory_summaries.from_node
              AND reply.role = 'narrator' AND input.role = 'user')`, inserted.lastInsertRowid, compacted);
    }
  }
  for (const [index, row] of draft.facts.entries()) {
    let denial = protectedFact.test(row.predicate.normalize('NFKC')) ? 'state_fact_requires_ledger'
      : catalog.conflictsWithCanon(row.subject, row.predicate, row.object) ? 'canon_fact_conflict' : undefined;
    if (!denial && row.supersedesFactId !== undefined) {
      const prior = db.get('SELECT subject, predicate, node_id, season_index FROM memory_facts WHERE id = ? AND retracted = 0', row.supersedesFactId);
      if (!prior || prior.subject !== row.subject || prior.predicate !== row.predicate || Number(prior.season_index) > season
        || (prior.node_id !== null && !scope.path.has(String(prior.node_id)))
        || db.all('SELECT by_node_id FROM memory_fact_retractions WHERE fact_id = ?', row.supersedesFactId)
          .some(({ by_node_id }) => scope.path.has(String(by_node_id)))) denial = 'invalid_fact_supersession';
    }
    if (denial && onDrop) { onDrop('memory.facts[' + index + ']', denial); continue; }
    requireWrite(!denial, denial ?? '');
    const inserted = db.run(`INSERT INTO memory_facts(subject, predicate, object, node_id, season_index, confidence)
      VALUES (?, ?, ?, ?, ?, ?)`, row.subject, row.predicate, row.object, to, season, row.confidence);
    link('fact', inserted.lastInsertRowid);
    remember('fact:' + inserted.lastInsertRowid);
    if (row.supersedesFactId !== undefined) db.run(`INSERT INTO memory_fact_retractions(fact_id, by_node_id, superseded_by_fact_id, created_at)
      VALUES (?, ?, ?, ?)`, row.supersedesFactId, to, inserted.lastInsertRowid, at);
  }
  for (const row of draft.episodes) {
    const inserted = db.run(`INSERT INTO memory_episodes(owner, node_id, season_index, text, importance, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`, row.owner, to, season, row.text, row.importance, at);
    link('episode', inserted.lastInsertRowid, row.relatedIds);
    remember('episode:' + inserted.lastInsertRowid);
  }
  for (const [index, hook] of (draft.hooks ?? []).entries()) {
    const hookId = hook.hookId ?? (hook.action === 'open' ? storyId(Date.parse(at)) : undefined);
    const prior = hookId && db.get('SELECT origin_node FROM memory_hooks WHERE id = ?', hookId);
    const last = prior && db.all('SELECT node_id, status FROM memory_hook_events WHERE hook_id = ? ORDER BY seq DESC', hookId)
      .find(({ node_id }) => scope.path.has(String(node_id)));
    const allowed = !!hookId && (hook.action === 'open' ? !prior
      : !!prior && scope.path.has(String(prior.origin_node)) && !!last && (last.status === 'open' || last.status === 'progressed'));
    if (!allowed && onDrop) { onDrop('memory.hooks[' + index + ']', 'invalid_hook_transition'); continue; }
    requireWrite(allowed, 'invalid_hook_transition');
    if (hook.action === 'open') db.run(`INSERT INTO memory_hooks VALUES (?, ?, ?, ?, ?, ?, ?)`,
      hookId, hook.title, hook.summary, to, season, JSON.stringify([...new Set([...scope.entities, ...hook.relatedIds ?? []])]), at);
    if (hook.action === 'open') remember('hook:' + hookId);
    const event = db.run(`INSERT INTO memory_hook_events(hook_id, node_id, status, note, created_at) VALUES (?, ?, ?, ?, ?)`,
      hookId, to, { open: 'open', progress: 'progressed', resolve: 'resolved' }[hook.action], hook.summary, at);
    remember('hook-event:' + event.lastInsertRowid);
  }
}
