import { ContextPreferencesSchema, DailySummarySchema, NarrativePresetConfigSchema } from '@wuyu/shared';
import type { ContextPreferencePatch, DailySummary, DailySummaryPatch, PresetPatch } from '@wuyu/shared';
import { narrativePreset, preferences, summaryFromRow } from '../../memory/index.ts';
import type { StateDb } from './index.ts';

export function setPreferences(db: StateDb, saveId: string, patch: ContextPreferencePatch,
  preset?: { changes: PresetPatch; stamp: string }) {
  const { expectedHeadNodeId, expectedRevision, schedule, ...fields } = patch;
  const original = narrativePreset(db, saveId);
  const config = preset?.changes.config ?? (schedule ? { ...original, summary: { ...original.summary, ...schedule } } : original);
  const json = JSON.stringify(NarrativePresetConfigSchema.parse(config));
  const updated = JSON.stringify({ ...ContextPreferencesSchema.parse({ ...preferences(db, saveId), ...fields }), windowPolicy: 1 });
  const result = expectedRevision === 0
    ? db.run(`INSERT OR IGNORE INTO context_preferences(save_id,preferences_json,narrative_preset_json)
        SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM heads WHERE is_active=1 AND node_id=?)`, saveId, updated, json, expectedHeadNodeId)
    : db.run(`UPDATE context_preferences SET preferences_json=?,narrative_preset_json=?,revision=revision+1 WHERE save_id=? AND revision=?
        AND EXISTS(SELECT 1 FROM heads WHERE is_active=1 AND node_id=?)`, updated, json, saveId, expectedRevision, expectedHeadNodeId);
  if (!result.changes) return false;
  if (preset) for (const { npcId, note } of preset.changes.patches ?? []) {
    if (note.trim()) db.run(`INSERT INTO npc_patches(save_id,npc_id,note,updated_at) VALUES (?,?,?,?)
      ON CONFLICT(save_id,npc_id) DO UPDATE SET note=excluded.note,updated_at=excluded.updated_at`,
    saveId, npcId, note.trim(), preset.stamp);
    else db.run('DELETE FROM npc_patches WHERE save_id=? AND npc_id=?', saveId, npcId);
  }
  return true;
}

// Always inside the same writer transaction. A failed optimistic update rolls its snapshot back.
export function keepVersion(db: StateDb, current: DailySummary, target = current.id, copyOnly = false) {
  if (current.stale) return;
  if (target !== current.id) db.run(`INSERT INTO daily_summary_versions
    (summary_id,title,summary_text,generation_mode,updated_at,source_node_ids_json)
    SELECT ?,title,summary_text,generation_mode,updated_at,source_node_ids_json
    FROM daily_summary_versions WHERE summary_id=? ORDER BY version_id`,target,current.id);
  if (!copyOnly) db.run(`INSERT INTO daily_summary_versions
    (summary_id,title,summary_text,generation_mode,updated_at,source_node_ids_json) VALUES (?,?,?,?,?,?)`,
  target,current.title,current.summaryText,current.generationMode,current.updatedAt,JSON.stringify(current.sourceNodeIds));
  db.run(`DELETE FROM daily_summary_versions WHERE summary_id=? AND version_id NOT IN
    (SELECT version_id FROM daily_summary_versions WHERE summary_id=? ORDER BY version_id DESC LIMIT 3)`,target,target);
}

export function saveSummary(db: StateDb, summary: DailySummary, priorRevision: number) {
  const s = DailySummarySchema.parse(summary);
  const row = db.get(`INSERT INTO daily_summaries(
    id,save_id,branch_id,real_day_key,game_year,season,title,summary_text,key_events_json,relation_changes_json,
    obsession_shifts_json,crisis_notes_json,source_node_ids_json,source_turn_count,pinned,archived,included_in_context,
    priority,edited_by_user,generation_mode,created_at,updated_at,covered_through_node_id,covered_crisis_seq,
    pending_auto_json,season_known,source_fingerprint,covered_delta_seq)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(real_day_key,game_year,branch_id) DO UPDATE SET
      title=excluded.title,summary_text=excluded.summary_text,season=excluded.season,key_events_json=excluded.key_events_json,
      relation_changes_json=excluded.relation_changes_json,obsession_shifts_json=excluded.obsession_shifts_json,
      crisis_notes_json=excluded.crisis_notes_json,source_node_ids_json=excluded.source_node_ids_json,
      source_turn_count=excluded.source_turn_count,edited_by_user=excluded.edited_by_user,generation_mode=excluded.generation_mode,
      included_in_context=excluded.included_in_context,priority=excluded.priority,pinned=excluded.pinned,archived=excluded.archived,
      pending_auto_json=excluded.pending_auto_json,covered_through_node_id=excluded.covered_through_node_id,
      covered_crisis_seq=excluded.covered_crisis_seq,covered_delta_seq=excluded.covered_delta_seq,source_fingerprint=excluded.source_fingerprint,season_known=excluded.season_known,
      stale=0,stale_reason=NULL,refinement_reason=NULL,deleted=0,revision=revision+1,content_revision=content_revision+1,
      updated_at=excluded.updated_at
    WHERE (daily_summaries.id=excluded.id AND revision=?) OR (deleted=1 AND ?=0) RETURNING *`,
  s.id, s.saveId, s.branchId, s.realDayKey, s.gameYear, s.season, s.title, s.summaryText,
  JSON.stringify(s.keyEvents), JSON.stringify(s.relationChanges), JSON.stringify(s.obsessionShifts),
  JSON.stringify(s.crisisNotes), JSON.stringify(s.sourceNodeIds), s.sourceTurnCount, +s.pinned, +s.archived,
  +s.includedInContext, s.priority, +s.editedByUser, s.generationMode, s.createdAt, s.updatedAt,
  s.coveredThroughNodeId ?? null, s.coveredCrisisSeq ?? 0, s.pendingAuto ? JSON.stringify(s.pendingAuto) : null,
  Number(s.seasonKnown ?? false), s.sourceFingerprint ?? '', s.coveredDeltaSeq ?? 0, priorRevision, priorRevision);
  return row && summaryFromRow(row);
}

export function editSummary(db: StateDb, s: DailySummary, patch: DailySummaryPatch | null, stamp: string, head: string) {
  const { expectedRevision: _rev, expectedHeadNodeId: _head, pendingAction, ...fields }: Partial<DailySummaryPatch> = patch ?? {};
  const merge = pendingAction === 'merge' && s.pendingAuto;
  const manual = fields.title !== undefined || fields.summaryText !== undefined || !!merge;
  if (manual) keepVersion(db, s);
  if (patch === null) db.run('DELETE FROM daily_summary_versions WHERE summary_id=?', s.id);
  const next = DailySummarySchema.parse({ ...s, ...fields,
    ...(merge ? { summaryText: (fields.summaryText ?? s.summaryText) + '\n' + merge.text } : {}) });
  const row = db.get(`UPDATE daily_summaries SET title=?,summary_text=CASE WHEN ? THEN ? ELSE summary_text END,
    pinned=?,archived=?,included_in_context=?,priority=?,edited_by_user=?,generation_mode=?,deleted=?,
    pending_auto_json=CASE WHEN ? THEN NULL ELSE pending_auto_json END,
    stale=CASE WHEN ? THEN 0 ELSE stale END, stale_reason=CASE WHEN ? THEN NULL ELSE stale_reason END,
    refinement_reason=CASE WHEN ? THEN NULL ELSE refinement_reason END,
    revision=revision+1,content_revision=content_revision+?,updated_at=?
    WHERE id=? AND revision=? AND deleted=0 AND EXISTS(SELECT 1 FROM heads WHERE is_active=1 AND node_id=?) RETURNING *`,
  next.title, Number(!!merge || fields.summaryText !== undefined), next.summaryText,
  +next.pinned, +next.archived, +next.includedInContext, next.priority, +(manual || s.editedByUser),
  manual ? 'manual' : s.generationMode, +(patch === null), Number(!!pendingAction),
  Number(fields.summaryText !== undefined), Number(fields.summaryText !== undefined), Number(manual), Number(manual || patch === null),
  stamp, s.id, s.revision, head);
  return row && summaryFromRow(row);
}

export function refineSummary(db: StateDb, id: string, revision: number, fingerprint: string,
  text: string | undefined, reason: string | null, stamp: string): NonNullable<DailySummary['refinementStatus']> {
  if (text) {
    const current = db.get(`SELECT * FROM daily_summaries WHERE id=? AND content_revision=? AND source_fingerprint=?
      AND stale=0 AND deleted=0 AND edited_by_user=0`, id, revision, fingerprint);
    if (current) keepVersion(db, summaryFromRow(current));
  }
  const result = db.run(`UPDATE daily_summaries SET summary_text=coalesce(?,summary_text),
    generation_mode=CASE WHEN ? THEN 'llm' ELSE generation_mode END,refinement_reason=?,
    revision=revision+1,content_revision=content_revision+?,updated_at=?
    WHERE id=? AND content_revision=? AND source_fingerprint=? AND stale=0 AND deleted=0 AND edited_by_user=0`,
  text ?? null, Number(!!text), reason, Number(!!text), stamp, id, revision, fingerprint);
  if (Number(result.changes)) return text ? 'applied' : 'fallback';
  return db.get('SELECT 1 FROM daily_summaries WHERE id=? AND deleted=0', id) ? 'stale' : 'deleted';
}
