import { ContextPreferencesSchema, DailySummarySchema } from '@wuyu/shared';
import type { ContextPreferencePatch, DailySummary, DailySummaryPatch } from '@wuyu/shared';
import { preferences, summaryFromRow } from '../../memory/index.ts';
import type { StateDb } from './index.ts';

export function setPreferences(db: StateDb, saveId: string, patch: ContextPreferencePatch) {
  const updated = ContextPreferencesSchema.parse({ ...preferences(db, saveId), ...patch });
  db.run(`INSERT INTO context_preferences(save_id,preferences_json) VALUES (?,?)
    ON CONFLICT(save_id) DO UPDATE SET preferences_json=excluded.preferences_json`, saveId, JSON.stringify(updated));
}

function stored(db: StateDb, id: string) {
  return summaryFromRow(db.get('SELECT * FROM daily_summaries WHERE id=?', id)!);
}

export function saveSummary(db: StateDb, summary: DailySummary) {
  const s = DailySummarySchema.parse(summary);
  const row = db.get(`INSERT INTO daily_summaries(
    id,save_id,branch_id,real_day_key,game_year,season,title,summary_text,key_events_json,relation_changes_json,
    obsession_shifts_json,crisis_notes_json,source_node_ids_json,source_turn_count,pinned,archived,included_in_context,
    priority,edited_by_user,generation_mode,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(real_day_key,game_year,branch_id) DO UPDATE SET
      title=excluded.title,summary_text=excluded.summary_text,season=excluded.season,key_events_json=excluded.key_events_json,
      relation_changes_json=excluded.relation_changes_json,obsession_shifts_json=excluded.obsession_shifts_json,
      crisis_notes_json=excluded.crisis_notes_json,source_node_ids_json=excluded.source_node_ids_json,
      source_turn_count=excluded.source_turn_count,edited_by_user=0,generation_mode=excluded.generation_mode,
      deleted=0,revision=revision+1,updated_at=excluded.updated_at RETURNING id`,
  s.id, s.saveId, s.branchId, s.realDayKey, s.gameYear, s.season, s.title, s.summaryText,
  JSON.stringify(s.keyEvents), JSON.stringify(s.relationChanges), JSON.stringify(s.obsessionShifts),
  JSON.stringify(s.crisisNotes), JSON.stringify(s.sourceNodeIds), s.sourceTurnCount, +s.pinned, +s.archived,
  +s.includedInContext, s.priority, +s.editedByUser, s.generationMode, s.createdAt, s.updatedAt);
  return stored(db, String(row!.id));
}

export function editSummary(db: StateDb, s: DailySummary, patch: DailySummaryPatch | null, stamp: string) {
  const manual = patch?.title !== undefined || patch?.summaryText !== undefined;
  const updated = DailySummarySchema.parse({ ...s, ...patch });
  db.run(`UPDATE daily_summaries SET title=?,summary_text=?,pinned=?,archived=?,included_in_context=?,priority=?,
    edited_by_user=?,generation_mode=?,deleted=?,revision=revision+1,updated_at=? WHERE id=?`,
  updated.title, updated.summaryText, +updated.pinned, +updated.archived, +updated.includedInContext, updated.priority,
  +(manual || s.editedByUser), manual ? 'manual' : s.generationMode, +(patch === null), stamp, s.id);
  return stored(db, s.id);
}

export function refineSummary(db: StateDb, s: DailySummary, text: string, stamp: string) {
  // A late model reply cannot undo a player edit, deletion or a second generation.
  db.run(`UPDATE daily_summaries SET summary_text=?,generation_mode='llm',revision=revision+1,updated_at=?
    WHERE id=? AND revision=? AND deleted=0 AND edited_by_user=0`, text, stamp, s.id, s.revision);
  return stored(db, s.id);
}
