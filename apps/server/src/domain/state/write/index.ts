import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  DELTA_POLICY, DeltaOpSchema, RealmStageSchema, SourceSchema, TREASURE_GRADES, nextRealmStep,
} from '@wuyu/shared';
import type { DeltaOp, Region, Source, TreasureGrade } from '@wuyu/shared';
import type { DbReader, DbValue } from '../../../infra/db/read/index.ts';
import { advanceShichen, shichenOf } from '../../clock/index.ts';
import { breakthroughAttemptKey, cooldownUntil, normalizeAttemptKey } from '../../ledger/index.ts';
import type { AttemptGate, FrozenVerdict } from '../../ledger/index.ts';
import { MemoryDraftSchema } from '../../memory/index.ts';
import type { MemoryDraft } from '../../memory/index.ts';
import { applyDelta, entity, itemGradeCeiling, lastDeltaSeq, orderedPair } from '../read/index.ts';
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
  | { kind: 'system' }
  | { kind: 'sandbox' };
interface BatchOptions {
  db: StateDb; state: ReplayState; pathDeltas: readonly StoredDelta[];
  nodeId: string; userNodeId: string; at: string; pace: Pace; catalog: CatalogLookup; provenance: Provenance;
}
const opArray = z.array(DeltaOpSchema).max(32);
const unlockOps = z.array(DeltaOpSchema);
const seasonOps = z.array(DeltaOpSchema).max(512);
const qualifiedItemIntent = new Set(['item_claim', 'duel', 'karma']);
const keyPair = (a: string, b: string) => JSON.stringify(orderedPair(a, b));
export function deltaEntityIds(op: DeltaOp): string[] {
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
  const { db, state, at, catalog, pace, nodeId, userNodeId, provenance } = opts;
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
  const realms = new Set<string>();
  let shichen = 0;
  for (const delta of recent) {
    if (delta.op.op === 'time.advance') shichen += delta.op.shichen;
    if (delta.op.op === 'relation.step') {
      const key = keyPair(delta.op.a, delta.op.b);
      relations.set(key, (relations.get(key) ?? 0) + 1);
    }
    if (delta.op.op === 'realm.set') realms.add(delta.op.target);
  }
  const written: StoredDelta[] = [];
  const touched = new Set<string>();
  let seq = lastDeltaSeq(db);
  for (const proposed of parsed.data) {
    let op = proposed;
    requireWrite((DELTA_POLICY[op.op] as readonly Source[]).includes(source), 'source_forbidden:' + op.op);
    const hierarchy = provenance.kind === 'season_sim' && provenance.claims === true;
    if (source === 'season_sim' && !hierarchy) {
      requireWrite(op.op !== 'location.move' && op.op !== 'item.remove' && op.op !== 'bond.add', 'source_forbidden:' + op.op);
    }
    if (provenance.kind === 'judge') {
      const { ruling, intent, dice } = provenance.verdict;
      requireWrite(intent !== 'god_mode' && intent !== 'ooc' && (ruling.verdict === 'allow'
        || (ruling.verdict === 'soften' && intent === 'time_skip' && op.op === 'time.advance')), 'verdict_does_not_allow_delta');
      if (intent === 'duel' && dice?.won === false) {
        requireWrite(op.op !== 'item.add' && op.op !== 'bond.add', 'dice_does_not_allow_reward');
      }
    }
    if (provenance.kind === 'extractor') {
      const { intent, ruling } = provenance.verdict;
      requireWrite(intent !== 'god_mode' && intent !== 'ooc', 'untrusted_intent');
      if (op.op === 'time.advance' && intent === 'time_skip') {
        requireWrite(ruling.verdict === 'allow', 'judge_time_skip_not_allowed');
      }
      if (op.op === 'location.move' || op.op === 'item.remove') requireWrite(op.target === 'player', 'extractor_target_forbidden');
      if (op.op === 'relation.step') requireWrite(op.a === 'player' || op.b === 'player', 'extractor_relation_requires_player');
    }
    const resolved: StoredEntity[] = [];
    const getEntity = (id: string) => {
      const existing = entity(state, id) ?? resolved.find((row) => row.id === id);
      if (existing) return existing;
      const initial = catalog.npc(id, at);
      requireWrite(initial, 'unknown_entity');
      resolved.push(initial);
      return initial;
    };
    switch (op.op) {
      case 'time.advance': {
        const cap = Math.min(op.shichen, Math.max(0, pace.maxShichenPerTurn - shichen));
        const clock = advanceShichen(state.clock, cap, shichen, at);
        const allowed = shichenOf(clock) - shichenOf(state.clock);
        if (allowed === 0) continue;
        shichen += allowed;
        op = { ...op, shichen: allowed };
        break;
      }
      case 'location.move': {
        const { to } = op;
        getEntity(op.target);
        requireWrite(catalog.locationRegion(to) || state.dynamic.some((row) => row.id === to && row.category === 'location_city'),
          'unknown_location');
        break;
      }
      case 'mood.shift': getEntity(op.target); break;
      case 'relation.step': {
        requireWrite(op.a !== op.b, 'relation_to_self');
        const a = getEntity(op.a);
        const b = getEntity(op.b);
        if (source === 'extractor') {
          requireWrite(a.state.locationId !== null && a.state.locationId === b.state.locationId, 'extractor_relation_requires_scene');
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
        const ceiling = itemGradeCeiling(pace, target.state.realm, target.state.realmPhase);
        requireWrite(grade !== 'zhenjie' && ceiling && TREASURE_GRADES.indexOf(grade) <= TREASURE_GRADES.indexOf(ceiling), 'pace_item_grade');
        const itemId = op.item.id;
        if (natal === true || rank.stackable === false) {
          requireWrite(op.item.count === 1, 'unique_item_count');
          requireWrite(!target.state.items.some(({ id }) => id === itemId), 'unique_item_exists');
          if (hierarchy) requireWrite(!state.entities.some((row) => row.state.items.some(({ id }) => id === itemId)), 'unique_item_owned');
        }
        requireWrite(Number.isSafeInteger((target.state.items.find(({ id }) => id === itemId)?.count ?? 0) + op.item.count), 'item_count_overflow');
        if (provenance.kind === 'judge') requireWrite(qualifiedItemIntent.has(provenance.verdict.intent), 'item_requires_judge_provenance');
        op = { ...op, item: { id: itemId, count: op.item.count, grade, ...(natal === undefined ? {} : { natal }) } };
        break;
      }
      case 'item.remove': {
        const { itemId } = op;
        requireWrite(getEntity(op.target).state.items.some((item) => item.id === itemId), 'missing_item');
        break;
      }
      case 'realm.set': {
        const target = getEntity(op.target).state;
        const next = nextRealmStep(target.realm, target.realmPhase);
        requireWrite(next && next.major === op.to && next.phase === op.phase, 'realm_not_adjacent');
        requireWrite(!realms.has(op.target), 'realm_step_limit');
        realms.add(op.target);
        const key = breakthroughAttemptKey({ major: target.realm, phase: target.realmPhase }, next);
        const gate: AttemptGate = { kind: 'breakthrough', subject: op.target, key };
        requireWrite(cooldownUntil(db, gate, currentSeason) === null, 'attempt_cooldown');
        if (provenance.kind === 'judge') {
          requireWrite(provenance.verdict.intent === 'realm_claim' && provenance.verdict.dice?.won
            && provenance.gate?.kind === 'breakthrough' && normalizeAttemptKey(provenance.gate.key, 'breakthrough') === key
            && provenance.gate.subject === op.target,
          'realm_requires_breakthrough_provenance');
        } else requireWrite(op.target !== 'player', 'player_realm_requires_judge');
        break;
      }
      case 'bond.add': {
        const { a, b } = op.bond;
        requireWrite(a !== b, 'bond_to_self');
        getEntity(a);
        getEntity(b);
        if (sameAppend(state, op)) continue;
        break;
      }
      case 'entity.spawn': {
        if (sameAppend(state, op)) continue;
        const id = 'dyn.' + storyId(Date.parse(at)).toLowerCase();
        const playerLocation = entity(state, 'player')?.state.locationId ?? null;
        const spawnLocation = hierarchy && playerLocation && catalog.locationRegion(playerLocation) !== op.draft.region ? null : playerLocation;
        resolved.push({ id, loreId: id, kind: 'dynamic', name: op.draft.title, activeCircle: false,
          state: { realm: 'lianqi', realmPhase: 'early', items: [], mood: '澄明', obsession: op.draft.summary_compact, lifespanYears: 80,
            locationId: spawnLocation }, updatedAt: at, updatedSeq: seq + 1 });
        break;
      }
      case 'overlay.set': {
        const { loreId, field, value } = op;
        requireWrite(catalog.loreExists(loreId) || state.dynamic.some(({ id }) => id === loreId), 'unknown_overlay_lore');
        if (field === 'alive') requireWrite(value === '0' || value === '1' || value === 'true' || value === 'false', 'invalid_overlay_alive');
        if (field === 'realm') requireWrite(RealmStageSchema.safeParse(value).success, 'invalid_overlay_realm');
        if (field === 'location_id') requireWrite(catalog.locationRegion(value), 'unknown_overlay_location');
        break;
      }
      case 'life.end':
        if (op.target && op.target !== 'player') {
          requireWrite(hierarchy && getEntity(op.target).state.alive !== false, 'npc_life_end_forbidden');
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
    const delta: StoredDelta = { seq: ++seq, nodeId, source, userNodeId, op, createdAt: at, resolved };
    const onlineSource = source === 'npc_life' || source === 'steward' ? source : null;
    db.run(`INSERT INTO state_deltas(seq, node_id, season_index, source, op, payload_json, verdict_id, created_at, resolved_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, seq, nodeId, currentSeason, onlineSource ? 'system' : source, op.op, JSON.stringify(op), verdict?.id ?? null, at,
    resolved.length ? JSON.stringify(resolved) : null);
    if (onlineSource) db.run('INSERT INTO state_delta_merge_sources(seq, source) VALUES (?, ?)', seq, onlineSource);
    applyDelta(state, delta);
    for (const key of [...deltaEntityIds(op), ...resolved.map(({ id }) => id)]) touched.add(key);
    if (op.op === 'flag.set' && provenance.kind === 'npc_life') touched.add(provenance.scopeId);
    if (op.op === 'overlay.set') {
      for (const row of state.entities) if (row.id === op.loreId || row.loreId === op.loreId) touched.add(row.id);
    }
    written.push(delta);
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
  db.run(`INSERT OR IGNORE INTO dynamic_lore
    (id, category, title, region, summary_compact, content_core, keys_json, promoted, created_node, created_season_index)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, row.id, row.category, row.title, row.region, row.summary_compact, row.content_core,
  JSON.stringify(row.keys), Number(row.promoted), row.createdNode, row.createdSeasonIndex);
}
function writeBond(db: StateDb, row: ReplayState['bonds'][number]) {
  db.run(`INSERT OR IGNORE INTO immutable_bonds
    (id, a, b, kind, summary, season_index, life_no, source_node, sealed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  row.id, row.a, row.b, row.kind, row.summary, row.seasonIndex, row.lifeNo, row.sourceNode, Number(row.sealed));
}

/** Online merges already know the affected rows. Never rebuild the whole save in the stream's write transaction. */
export function materializeAcceptedDeltas(db: StateDb, state: ReplayState, deltas: readonly StoredDelta[]): void {
  const ids = new Set<string>();
  for (const { op, seq, resolved } of deltas) {
    for (const { id } of resolved) ids.add(id);
    if ('target' in op && op.target !== undefined) ids.add(op.target);
    if (op.op === 'time.advance') writeClock(db, state);
    if (op.op === 'life.end' && (!op.target || op.target === 'player')) writeLife(db, state);
    if (op.op === 'flag.set') db.run('INSERT INTO state_flags VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json',
      op.key, JSON.stringify(state.flags[op.key]));
    if (op.op === 'overlay.set') {
      const row = state.overlays.find(({ loreId, field }) => loreId === op.loreId && field === op.field)!;
      db.run(`INSERT INTO world_overlay VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(lore_id, field) DO UPDATE SET
        value=excluded.value, since_season_index=excluded.since_season_index, source=excluded.source, delta_seq=excluded.delta_seq`,
      row.loreId, row.field, row.value, row.sinceSeasonIndex, row.source, row.deltaSeq);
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
    if (op.op === 'entity.spawn') {
      const id = resolved.find(({ kind }) => kind === 'dynamic')!.id;
      writeSpawn(db, state.dynamic.find((row) => row.id === id)!);
    }
  }
  for (const id of ids) writeEntity(db, entity(state, id)!);
}

export function materialize(db: StateDb, state: ReplayState): void {
  writeClock(db, state);
  const ids = (rows: { id: string }[]) => JSON.stringify(rows.map((row) => row.id));
  db.run('DELETE FROM entities WHERE id NOT IN (SELECT value FROM json_each(?))', ids(state.entities));
  for (const row of state.entities) writeEntity(db, row);
  db.run('DELETE FROM relationships');
  for (const row of state.relations) db.run('INSERT INTO relationships VALUES (?, ?, ?, ?, ?, ?)',
    row.a, row.b, row.stage, row.affinity, row.notes, row.updatedSeq);
  db.run('DELETE FROM dynamic_lore WHERE id NOT IN (SELECT value FROM json_each(?))', ids(state.dynamic));
  for (const row of state.dynamic) writeSpawn(db, row);
  db.run('DELETE FROM world_overlay');
  for (const row of state.overlays) db.run('INSERT INTO world_overlay VALUES (?, ?, ?, ?, ?, ?)',
    row.loreId, row.field, row.value, row.sinceSeasonIndex, row.source, row.deltaSeq);
  db.run('DELETE FROM immutable_bonds WHERE sealed = 0');
  for (const row of state.bonds) writeBond(db, row);
  db.run('DELETE FROM state_flags');
  for (const [key, value] of Object.entries(state.flags)) db.run('INSERT INTO state_flags VALUES (?, ?)', key, JSON.stringify(value));
  writeLife(db, state);
}

const protectedFact = /realm|境界|修为|突破|inventory|item|物品|loot|time|时钟|历法|clock|last_advance|season_index|verdict|裁[定决]|骰|entity\.spawn|flag\.set/i;
export function appendMemory(db: StateDb, input: unknown, source: 'extractor' | 'season_sim' | 'memory_compactor',
  from: string, to: string, season: number, at: string, catalog: CatalogLookup): void {
  const decoded = MemoryDraftSchema.safeParse(input);
  requireWrite(decoded.success, 'invalid_memory_shape');
  const draft: MemoryDraft = decoded.data;
  for (const row of draft.summaries) {
    requireWrite(source !== 'extractor' || row.level === 1, 'extractor_only_scene_summaries');
    db.run(`INSERT INTO memory_summaries(level, owner, from_node, to_node, season_index, text, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, row.level, row.owner, from, to, season, row.text, at);
  }
  for (const row of draft.facts) {
    requireWrite(!protectedFact.test(row.predicate.normalize('NFKC')), 'state_fact_requires_ledger');
    requireWrite(!catalog.conflictsWithCanon(row.subject, row.predicate, row.object), 'canon_fact_conflict');
    db.run(`INSERT INTO memory_facts(subject, predicate, object, node_id, season_index, confidence)
      VALUES (?, ?, ?, ?, ?, ?)`, row.subject, row.predicate, row.object, to, season, row.confidence);
  }
  for (const row of draft.episodes) db.run(`INSERT INTO memory_episodes(owner, node_id, season_index, text, importance, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`, row.owner, to, season, row.text, row.importance, at);
}
