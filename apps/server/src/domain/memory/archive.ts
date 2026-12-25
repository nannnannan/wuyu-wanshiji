import { DailyVersionSchema, NarrativePresetConfigSchema, NpcPatchSchema } from '@wuyu/shared';
import type { CastMember, DailySummary, PathNode, StateSnapshot } from '@wuyu/shared';
import { meetingGap } from '../clock/index.ts';
import type { DbReader, ReadonlyStatement } from '../../infra/db/read/index.ts';
import { memoryVisibility } from './eligibility.ts';

const archiveStmts = new WeakMap<DbReader, Map<string, ReadonlyStatement>>();
function archiveStmt(db: DbReader, sql: string): ReadonlyStatement {
  let cache = archiveStmts.get(db);
  if (!cache) { cache = new Map(); archiveStmts.set(db, cache); }
  let stmt = cache.get(sql);
  if (!stmt) { stmt = db.prepare(sql); cache.set(sql, stmt); }
  return stmt;
}

const presetCache = new WeakMap<DbReader, Map<string, { raw: string; value: ReturnType<typeof NarrativePresetConfigSchema.parse> }>>();

export function narrativePreset(db: DbReader, saveId: string) {
  const data = archiveStmt(db, 'SELECT narrative_preset_json FROM context_preferences WHERE save_id=?').get(saveId);
  const raw = data ? String(data.narrative_preset_json) : '';
  let bySave = presetCache.get(db);
  if (!bySave) { bySave = new Map(); presetCache.set(db, bySave); }
  const cached = bySave.get(saveId);
  if (cached && cached.raw === raw) {
    return {
      ...cached.value,
      modules: { ...cached.value.modules },
      summary: { ...cached.value.summary },
      generation: { ...cached.value.generation },
    };
  }
  const value = NarrativePresetConfigSchema.parse(raw ? JSON.parse(raw) : {});
  bySave.set(saveId, { raw, value });
  return value;
}

export function npcPatches(db: DbReader, saveId: string, ids?: readonly string[]) {
  if (ids && !ids.length) return [];
  if (!archiveStmt(db, 'SELECT 1 FROM npc_patches WHERE save_id=? LIMIT 1').get(saveId)) return [];
  return archiveStmt(db, `SELECT npc_id AS npcId,note,updated_at AS updatedAt FROM npc_patches
    WHERE save_id=? AND (?2 IS NULL OR npc_id IN (SELECT value FROM json_each(?2))) ORDER BY npc_id`)
    .all(saveId, ids ? JSON.stringify(ids) : null).map(row => NpcPatchSchema.parse(row));
}

export function versionsForDay(db: DbReader, day: DailySummary, path: readonly { id:string; hidden:boolean }[]) {
  if (day.stale) return [];
  const visible = new Set(path.filter(n => !n.hidden).map(n => n.id));
  return db.all(`SELECT version_id AS versionId, title, summary_text AS summaryText, generation_mode AS generationMode,
    updated_at AS updatedAt,source_node_ids_json FROM daily_summary_versions WHERE summary_id=?
    ORDER BY version_id DESC LIMIT 3`, day.id).flatMap(({ source_node_ids_json, ...row }) =>
    (JSON.parse(String(source_node_ids_json)) as string[]).every(id => visible.has(id)) ? [DailyVersionSchema.parse(row)] : []);
}

export const safeMemoryLine = (line: string) => !/content[_-]?secret|secretHint|moodNote|\bnotes\b|op\.why|\b(?:authorization|api[_-]?key|bearer)\b|<\|(?:system|assistant)|【场外，主角尚不知情】/iu.test(line);

// Public records only. No NPC state blobs, proposals, reports, rationale or raw task output.
export function readCastMemory(db: DbReader, state: StateSnapshot, path: readonly PathNode[],
  clean: (value: string, npcId: string) => string): CastMember[] {
  const { visible, validSource, validRange } = memoryVisibility(db, path);
  const present = new Set(state.scene.npcIds);
  const seen = new Set<string>();
  for (const n of path) if (n.role !== 'system_note') {
    for (const actor of n.presentNpcIds ?? []) seen.add(actor);
    if (n.speaker) seen.add(n.speaker);
  }
  const members = new Map<string, CastMember>();
  const records: CastMember[] = [];
  for (const row of db.all("SELECT id,lore_id,name FROM entities WHERE id<>'player' ORDER BY name,id")) {
    const id = String(row.id), npcId = String(row.lore_id ?? id);
    const isHere = present.has(npcId);
    const stage = state.relations.find(r => (r.a==='player' && (r.b===id || r.b===npcId))
      || (r.b==='player' && (r.a===id || r.a===npcId)))?.stage ?? null;
    const member: CastMember = { npcId, ...(id===npcId ? {} : {entityId:id}), name: String(row.name), present:isHere, stage, memoryCount:0,
      gap: meetingGap(state.clock, path, npcId, id, path.at(-1)?.id), episodes:[], facts:[], promises:[] };
    if (isHere || stage || seen.has(id)) seen.add(npcId);
    members.set(id, member);
    members.set(npcId, member);
    records.push(member);
  }
  const include = (key: 'episodes' | 'facts' | 'promises', owner: string, value: string) => {
    const person = members.get(owner);
    if (!person || !safeMemoryLine(value)) return;
    const line = clean(value, person.npcId).trim();
    if (!line || !safeMemoryLine(line)) return;
    person.memoryCount++;
    if (key === 'promises' || person[key].length < 12) person[key].push(line);
  };
  const season = state.clock.seasonIndex;
  for (const row of db.all('SELECT id,owner,node_id,text FROM memory_episodes WHERE season_index<=? ORDER BY id DESC',season)) {
    if (validSource('episode:' + row.id, row.node_id)) include('episodes', String(row.owner), String(row.text));
  }
  for (const row of db.all(`SELECT id,owner,from_node,to_node,text FROM memory_summaries
    WHERE owner<>'world' AND season_index<=? AND superseded_by IS NULL ORDER BY id DESC`,season)) {
    if (validRange(row.id,row.from_node,row.to_node)) include('episodes',String(row.owner),String(row.text));
  }
  const retired = new Set(db.all('SELECT fact_id,by_node_id,superseded_by_fact_id FROM memory_fact_retractions')
    .filter(r => validSource('fact:' + r.superseded_by_fact_id, r.by_node_id)).map(r => r.fact_id));
  for (const row of db.all(`SELECT id,subject,predicate,object,node_id FROM memory_facts
      WHERE retracted=0 AND season_index<=? ORDER BY id DESC`,season)) {
    if (!retired.has(row.id) && validSource('fact:' + row.id, row.node_id)) {
      include('facts', String(row.subject), String(row.predicate) + ' · ' + String(row.object));
    }
  }
  for (const row of db.all("SELECT counterparty,summary,source_node FROM commitments WHERE status='open' ORDER BY due_season,id")) {
    if (visible(row.source_node)) include('promises', String(row.counterparty), String(row.summary));
  }
  return records.filter(m => seen.has(m.npcId) || m.memoryCount > 0).sort((a,b) => Number(b.present)-Number(a.present));
}
