import {
  ContextPreferencesSchema, DailySummarySchema, DEFAULT_CONTEXT_PREFERENCES, DeltaOpSchema, realmLabel, yearAtSeason,
} from '@wuyu/shared';
import type { ContextPreferences, DailySummary, DailySummaryQuery, ManagedContext, SaveCrisis, WorldClock } from '@wuyu/shared';
import type { DbReader, DbRow } from '../../infra/db/read/index.ts';
import type { StoryNode } from '../tree/index.ts';

export function preferences(db: DbReader, saveId: string): ContextPreferences {
  const row = db.get('SELECT preferences_json FROM context_preferences WHERE save_id=?', saveId);
  return row ? ContextPreferencesSchema.parse(JSON.parse(String(row.preferences_json))) : { ...DEFAULT_CONTEXT_PREFERENCES };
}
export function summaryFromRow(r: DbRow): DailySummary {
  return DailySummarySchema.parse({
    id: r.id, saveId: r.save_id, branchId: r.branch_id, realDayKey: r.real_day_key, gameYear: r.game_year, season: r.season,
    title: r.title, summaryText: r.summary_text, keyEvents: JSON.parse(String(r.key_events_json)),
    relationChanges: JSON.parse(String(r.relation_changes_json)), obsessionShifts: JSON.parse(String(r.obsession_shifts_json)),
    crisisNotes: JSON.parse(String(r.crisis_notes_json)), sourceNodeIds: JSON.parse(String(r.source_node_ids_json)),
    sourceTurnCount: r.source_turn_count, pinned: !!r.pinned, archived: !!r.archived, includedInContext: !!r.included_in_context,
    priority: r.priority, editedByUser: !!r.edited_by_user, generationMode: r.generation_mode, revision: r.revision,
    createdAt: r.created_at, updatedAt: r.updated_at,
  });
}

function byBranch(rows: DbRow[], path: readonly StoryNode[]) {
  if (!rows.length) return [];
  const positions = new Map(path.map((node, i) => [node.id, i]));
  const latest = new Map<string, DbRow>();
  for (const r of rows) {
    const index = positions.get(String(r.branch_id));
    if (index === undefined) continue;
    const key = r.real_day_key + '/' + String(r.game_year);
    const old = latest.get(key);
    if (!old || positions.get(String(old.branch_id))! < index) latest.set(key, r);
  }
  return [...latest.values()].filter((r) => !r.deleted);
}

type SummaryLine = Pick<DailySummary, 'id'|'title'|'summaryText'|'priority'|'pinned'|'archived'|'includedInContext'|'realDayKey'|'gameYear'|'updatedAt'>;
export function summaryLines(db: DbReader, saveId: string, path: readonly StoryNode[], prefs: ContextPreferences): SummaryLine[] {
  if (!prefs.dailySummariesEnabled || !prefs.maxDailySummaries || !prefs.dailySummaryBudget) return [];
  // Long evidence arrays never travel through the prompt path. Fetch bodies only after ranking.
  const rows = db.all(`SELECT id,branch_id,real_day_key,game_year,deleted,archived,pinned,included_in_context,priority,updated_at
    FROM daily_summaries WHERE save_id=? ORDER BY pinned DESC, priority DESC, real_day_key DESC, game_year DESC, updated_at DESC`, saveId);
  return byBranch(rows, path).filter((r) => !r.archived && r.included_in_context)
    .sort((a,b) => Number(b.pinned) - Number(a.pinned) || Number(b.priority) - Number(a.priority)
      || String(b.real_day_key).localeCompare(String(a.real_day_key)) || Number(b.game_year) - Number(a.game_year))
    .slice(0, prefs.maxDailySummaries).map((r) => ({
    id: String(r.id), pinned: !!r.pinned, priority: Number(r.priority), realDayKey: String(r.real_day_key),
    gameYear: Number(r.game_year), updatedAt: String(r.updated_at), archived: false, includedInContext: true,
    ...bodyForSummary(db, String(r.id)),
  }));
}

function bodyForSummary(db: DbReader, id: string) {
  const row = db.get('SELECT title,summary_text FROM daily_summaries WHERE id=?', id)!;
  return { title: String(row.title), summaryText: String(row.summary_text) };
}

export const activeSummary = (s: SummaryLine) => !s.archived && s.includedInContext;
export function visibleSummaries(db: DbReader, saveId: string, path: readonly StoryNode[], query: DailySummaryQuery = {}) {
  const rows = db.all('SELECT * FROM daily_summaries WHERE save_id=? ORDER BY real_day_key DESC,game_year DESC', saveId);
  const latest = byBranch(rows, path);
  return latest.map(summaryFromRow).filter((s) =>
    (!query.realDayKey || query.realDayKey === s.realDayKey) && (!query.gameYear || query.gameYear === s.gameYear)
    && (!query.status || query.status === 'all' || (query.status === 'active' ? activeSummary(s)
      : query.status === 'muted' ? !s.includedInContext : s[query.status])));
}

const excerpt = (s: string, cap: number) => {
  const chars = [...s.replace(/\s+/gu, ' ').trim()];
  return chars.length <= cap ? chars.join('') : chars.slice(0, cap - 1).join('') + '…';
};
type DayTarget = { realDayKey: string; gameYear: number };
export function summarizeDay(db: DbReader, path: readonly StoryNode[], clock: WorldClock, target: DayTarget,
  day: (ms: number) => string, accepted: (id: string) => string, label: (id: string) => string) {
  const { realDayKey, gameYear } = target;
  const keyEvents: string[] = [], relationChanges: string[] = [], obsessionShifts: string[] = [], crisisNotes: string[] = [];
  const ids = new Set<string>();
  let sourceTurnCount = 0;
  const matches = (node: StoryNode) => yearAtSeason(node.seasonIndex) === gameYear && day(Date.parse(node.createdAt)) === realDayKey;
  for (const [index, node] of path.entries()) {
    if (node.hidden || !matches(node)) continue;
    if (node.role === 'system_note') { ids.add(node.id); continue; }
    if (node.role !== 'narrator') continue;
    const prior = path[index - 1];
    const user = prior?.role === 'user' && !prior.hidden ? prior : undefined;
    // A reply crossing 04:00 belongs with its question on the completion day.
    const prose = node.taint === 'spoiler_risk' ? accepted(node.id) : node.content;
    if (!prose.trim()) continue;
    if (user) { ids.add(user.id); sourceTurnCount++; }
    ids.add(node.id);
    keyEvents.push((user ? '「' + excerpt(user.content, 55) + '」 ' : '') + excerpt(prose, 110));
  }
  // Project only events perceived by the player. Never copy notes, flags, hidden lore, or private motives.
  for (const row of db.all(`SELECT payload_json FROM state_deltas WHERE node_id IN (SELECT value FROM json_each(?))
      AND op IN ('realm.set','item.add','item.remove','time.advance','obsession.shift','mood.shift','relation.step','bond.add')
      ORDER BY seq`, JSON.stringify([...ids]))) {
    const op = DeltaOpSchema.parse(JSON.parse(String(row.payload_json)));
    if ('target' in op && op.target !== 'player') continue;
    switch (op.op) {
      case 'time.advance': keyEvents.push('经过' + op.shichen + '个时辰。'); break;
      case 'realm.set': keyEvents.push('修为到了' + realmLabel(op.to, op.phase) + '。'); break;
      case 'item.add': keyEvents.push('收下' + label(op.item.id) + '，共' + op.item.count + '件。'); break;
      case 'item.remove': keyEvents.push('交出' + label(op.itemId) + '。'); break;
      case 'obsession.shift': obsessionShifts.push('如今所求是「' + excerpt(op.to, 120) + '」。'); break;
      case 'mood.shift': obsessionShifts.push('心境转为' + op.to + '。'); break;
      case 'relation.step':
        if (op.a === 'player' || op.b === 'player') relationChanges.push('与' + label(op.a === 'player' ? op.b : op.a)
          + (op.dir > 0 ? '亲近了一分。' : '疏远了一分。'));
        break;
      case 'bond.add': if ([op.bond.a, op.bond.b].includes('player')) relationChanges.push(excerpt(op.bond.summary, 150)); break;
    }
  }
  const members = new Set(path.map(({ id }) => id));
  for (const row of db.all(`SELECT node_id,public_text,response,json_extract(s.template_json,'$.title') AS title
      FROM crisis_events e JOIN save_crises s ON s.id=e.crisis_id WHERE real_day_key=? AND game_year=? ORDER BY seq`, realDayKey, gameYear)) {
    if (!members.has(String(row.node_id))) continue;
    ids.add(String(row.node_id));
    crisisNotes.push(String(row.title) + '，' + row.public_text + (row.response ? ' 应对：' + row.response : ''));
  }
  const lines = [...keyEvents.slice(-8), ...relationChanges.slice(-4), ...obsessionShifts.slice(-4), ...crisisNotes.slice(-4)];
  const last = path.findLast((n) => ids.has(n.id));
  const season = gameYear === clock.year ? clock.season : (last?.seasonIndex ?? 0) % 4;
  const title = clock.eraName + gameYear + '年' + '春夏秋冬'[season] + ' · ' + realDayKey;
  return { ...target, season, title, summaryText: lines.length ? lines.map((s) => excerpt(s, 220)).join('\n') : '今日尚无公开记事。',
    keyEvents, relationChanges, obsessionShifts, crisisNotes, sourceNodeIds: [...ids], sourceTurnCount };
}

export function managedEntries(prefs: ContextPreferences, summaries: SummaryLine[], active: (Pick<SaveCrisis, 'id'|'title'|'publicText'> & { response: string | null })[]): ManagedContext {
  const dailySummaryBudget = prefs.dailySummariesEnabled ? prefs.dailySummaryBudget : 0;
  const { crisisBudget } = prefs;
  const entries: ManagedContext['entries'] = [];
  const push = (slot: 'dailySummaries' | 'crises', id: string, text: string, available: number) => {
    if (available < 12) return 0;
    const piece = excerpt(text, available - 1) + '\n';
    entries.push({ slot, id, text: piece });
    return [...piece].length;
  };
  let remaining = dailySummaryBudget;
  const sorted = summaries.filter(activeSummary).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.priority - a.priority
    || b.realDayKey.localeCompare(a.realDayKey) || b.gameYear - a.gameYear || b.updatedAt.localeCompare(a.updatedAt));
  for (const s of sorted.slice(0, prefs.maxDailySummaries)) {
    remaining -= push('dailySummaries', s.id, '【日录·' + s.title + '】' + s.summaryText, remaining);
  }
  remaining = crisisBudget;
  for (const c of active) {
    const { response } = c;
    remaining -= push('crises', c.id, '【危机·' + c.title + '】' + c.publicText + (response ? ' 应对：' + response : ''), remaining);
  }
  return { entries, dailySummaryBudget, crisisBudget };
}
