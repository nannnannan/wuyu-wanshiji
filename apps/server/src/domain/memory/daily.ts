import {
  OFFSTAGE_LABEL, activeSummary, previewEntries, rankDays, ContextPreferencesSchema, DailySummarySchema, DEFAULT_CONTEXT_PREFERENCES, DeltaOpSchema, realmLabel, yearAtSeason,
} from '@wuyu/shared';
import type { SummaryGranularity, ContextPreferences, DailySummary, DailySummaryQuery, ManagedContext, SaveCrisis, SummaryLine, WorldClock } from '@wuyu/shared';
import type { DbReader, DbRow, ReadonlyStatement } from '../../infra/db/read/index.ts';
import type { StoryNode } from '../tree/index.ts';

import { safeMemoryLine } from './archive.ts';
import { ineligibleMemoryNodes, isMemoryEligibleNode } from './eligibility.ts';
export { activeSummary };

const dailyStmts = new WeakMap<DbReader, Map<string, ReadonlyStatement>>();
function dailyStmt(db: DbReader, sql: string): ReadonlyStatement {
  let cache = dailyStmts.get(db);
  if (!cache) { cache = new Map(); dailyStmts.set(db, cache); }
  let s = cache.get(sql);
  if (!s) { s = db.prepare(sql); cache.set(sql, s); }
  return s;
}

const prefCache = new WeakMap<DbReader, Map<string, { raw: string; value: ContextPreferences }>>();

export function preferences(db: DbReader, saveId: string): ContextPreferences {
  const row = dailyStmt(db, 'SELECT preferences_json FROM context_preferences WHERE save_id=?').get(saveId);
  if (!row) return { ...DEFAULT_CONTEXT_PREFERENCES };
  const raw = String(row.preferences_json);
  let bySave = prefCache.get(db);
  if (!bySave) { bySave = new Map(); prefCache.set(db, bySave); }
  const cached = bySave.get(saveId);
  if (cached && cached.raw === raw) return { ...cached.value };
  const { windowPolicy, ...stored } = JSON.parse(raw);
  const parsed = ContextPreferencesSchema.parse(stored);
  // Old saves serialized these defaults along with unrelated preset changes. Keep explicit choices on subsequent writes.
  const prefs = windowPolicy === undefined && parsed.dailySummaryBudget === 1200 && parsed.maxDailySummaries === 4
    && [400, 480].includes(parsed.crisisBudget)
    ? { ...DEFAULT_CONTEXT_PREFERENCES, dailySummariesEnabled: parsed.dailySummariesEnabled, autoSummaries: parsed.autoSummaries, summaryMode: parsed.summaryMode }
    : parsed;
  bySave.set(saveId, { raw, value: prefs });
  return { ...prefs };
}
export function summaryFromRow(r: DbRow): DailySummary {
  return DailySummarySchema.parse({
    id: r.id, saveId: r.save_id, branchId: r.branch_id, realDayKey: r.real_day_key, gameYear: r.game_year, season: r.season,
    title: r.title, summaryText: r.summary_text, keyEvents: JSON.parse(String(r.key_events_json)),
    relationChanges: JSON.parse(String(r.relation_changes_json)), obsessionShifts: JSON.parse(String(r.obsession_shifts_json)),
    crisisNotes: JSON.parse(String(r.crisis_notes_json)), sourceNodeIds: JSON.parse(String(r.source_node_ids_json)),
    sourceTurnCount: r.source_turn_count, pinned: !!r.pinned, archived: !!r.archived, includedInContext: !!r.included_in_context,
    priority: r.priority, editedByUser: !!r.edited_by_user, generationMode: r.generation_mode, revision: r.revision,
    contentRevision: r.content_revision, seasonKnown: !!r.season_known, sourceFingerprint: r.source_fingerprint,
    coveredThroughNodeId: r.covered_through_node_id, coveredCrisisSeq: r.covered_crisis_seq, coveredDeltaSeq: r.covered_delta_seq,
    pendingAuto: r.pending_auto_json ? JSON.parse(String(r.pending_auto_json)) : null,
    stale: !!r.stale, staleReason: r.stale_reason, refinementReason: r.refinement_reason,
    createdAt: r.created_at, updatedAt: r.updated_at,
  });
}

function byBranch(rows: DbRow[], path: readonly StoryNode[], existingPositions?: ReadonlyMap<string, number>) {
  if (!rows.length) return [];
  const positions = existingPositions ?? new Map(path.map((node, i) => [node.id, i]));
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

export function summaryLines(db: DbReader, saveId: string, path: readonly StoryNode[], prefs: ContextPreferences,
  positions?: ReadonlyMap<string, number>): SummaryLine[] {
  if (!prefs.dailySummariesEnabled || !prefs.maxDailySummaries || !prefs.dailySummaryBudget) return [];
  // Resolve branch tombstones before applying visibility or ranking. Only load the selected bodies.
  const rows = dailyStmt(db, `SELECT id,branch_id,real_day_key,game_year,deleted,archived,pinned,included_in_context,priority,updated_at,stale
    FROM daily_summaries WHERE save_id=?`).all(saveId);
  if (!rows.length) return [];
  const ranked = byBranch(rows, path, positions).filter(r => !r.archived && r.included_in_context && !r.stale)
    .map(r => ({ id: String(r.id), pinned: !!r.pinned, priority: Number(r.priority), realDayKey: String(r.real_day_key),
      gameYear: Number(r.game_year), updatedAt: String(r.updated_at) })).sort(rankDays);
  if (!ranked.length) return [];
  const selected: SummaryLine[] = [];
  const hidden = new Set(path.filter(n => n.hidden).map(n => n.id));
  const detailStmt = dailyStmt(db, `SELECT title,summary_text,content_revision,source_fingerprint,edited_by_user,source_node_ids_json
    FROM daily_summaries WHERE id=?`);
  for (const candidate of ranked) {
    // Large evidence and pending manuscripts belong in the archive, not the prompt hot path.
    const row = detailStmt.get(candidate.id)!;
    const day: SummaryLine = { ...candidate, archived: false, includedInContext: true,
      title: String(row.title), summaryText: String(row.summary_text), editedByUser: !!row.edited_by_user,
      contentRevision: Number(row.content_revision), sourceFingerprint: String(row.source_fingerprint),
      sourceNodeIds: JSON.parse(String(row.source_node_ids_json)) as string[] };
    if (activeSummary(day) && !day.sourceNodeIds.some(n => hidden.has(n))) selected.push(day);
    if (selected.length === prefs.maxDailySummaries) break;
  }
  return selected;
}

export function visibleSummaries(db: DbReader, saveId: string, path: readonly StoryNode[], query: DailySummaryQuery = {}) {
  const rows = db.all(`SELECT * FROM daily_summaries WHERE save_id=?1 AND (?2 IS NULL OR real_day_key=?2)
    AND (?3 IS NULL OR game_year=?3) ORDER BY real_day_key DESC,game_year DESC`, saveId, query.realDayKey ?? null, query.gameYear ?? null);
  const latest = byBranch(rows, path);
  const hidden = new Set(path.filter(n => n.hidden).map(n => n.id));
  return latest.map(summaryFromRow).map(s => {
    if (!s.stale && !s.sourceNodeIds.some(n => hidden.has(n))) return s;
    return { ...s, stale: true, staleReason: s.staleReason ?? '来源已隐藏，请重新整理。', pendingAuto: null,
      keyEvents: [], relationChanges: [], obsessionShifts: [], crisisNotes: [],
      summaryText: s.editedByUser ? s.summaryText : '来源已变更，请重新整理日录。' };
  }).filter((s) =>
    (!query.realDayKey || query.realDayKey === s.realDayKey) && (!query.gameYear || query.gameYear === s.gameYear)
    && (!query.status || query.status === 'all' || (query.status === 'active' ? activeSummary(s)
      : query.status === 'muted' ? !s.includedInContext : s[query.status])));
}

const inline = (s: string) => s.replace(/\s+/gu, ' ').trim();
export type DayTarget = { realDayKey: string; gameYear: number };
export type DailyEvidence = {
  granularity: SummaryGranularity; jade: string[]; offstage: string[]; witnesses:string[]; unsettled:string[];
  names: string[]; decisions: string[]; promises: string[]; relations: string[]; obsessions: string[];
  possessions: string[]; crises: string[]; dialogue: string[]; elapsed: string[];
  sources: string[]; items: { name: string; count: number | null; direction: '获得'|'交出' }[];
};
const critical = /身亡|殒命|陨落|生死|救命|结契|契约|背叛|许诺|答应|约定|立誓|承诺|誓约|决意|抉择|决定|放弃|诀别|未了|仍欠/u;
const unique = (rows: string[]) => [...new Set(rows)];

export function deliveredLetters(db: DbReader, path: readonly StoryNode[], gameYear: number,
  day: (ms: number) => string, now: number) {
  const members = new Map(path.map((n,i) => [n.id, n.hidden ? -1 : i]));
  const stopped = ineligibleMemoryNodes(db);
  return db.all(`SELECT id, sender, content, delivered_at, created_at,origin_node_id,delivered_node_id FROM jade_messages
    WHERE status IN ('delivered','read') AND delivered_at IS NOT NULL AND delivered_node_id IS NOT NULL
    AND season_index BETWEEN ? AND ? ORDER BY delivered_at, rowid`, (gameYear-1)*4, gameYear*4-1)
    .flatMap(row => {
      const origin = String(row.origin_node_id), nodeId = String(row.delivered_node_id);
      const when = Date.parse(String(row.delivered_at));
      const sentAt = members.get(origin) ?? -1, receivedAt = members.get(nodeId) ?? -1;
      if (!Number.isFinite(when) || when > now || !(when >= Date.parse(String(row.created_at))) || sentAt < 0 || receivedAt < sentAt
        || stopped.has(nodeId) || stopped.has(origin)) return [];
      return [{ id:String(row.id),origin,nodeId,day:day(when),sender:String(row.sender),content:String(row.content) }];
    });
}

export interface DayExtras {
  granularity: SummaryGranularity;
  letters: ReturnType<typeof deliveredLetters>;
  structuredSceneBeat:boolean;
  longInputDigest:boolean;
  offstage?: (node: StoryNode) => readonly string[];
  safe: (text:string, speaker:string) => string;
}

/** Keep complete public evidence for refinement. The offline edition groups it without chopping sentences. */
function offlineDay(facts: DailyEvidence, turns: number) {
  const dialogue = facts.dialogue;
  const span = turns ? turns + ' 回' : '当日记事';
  const hard = unique([...facts.possessions, ...facts.elapsed, ...facts.obsessions, ...facts.crises]);
  const settled = unique([...facts.promises,...facts.decisions]);
  if (![...hard,...dialogue,...facts.relations,...settled,...facts.jade,...facts.offstage].length) return '今日尚无公开记事。';
  const last = dialogue.at(-1);
  const lead = dialogue.slice(0,-1);
  const opening = facts.granularity === 'detailed' ? lead : lead.filter((line, i) => i === 0 || critical.test(line));
  const sections = [
    ['1. 覆盖与缺口', [span + (dialogue.length > opening.length+1 ? '，中段节录。' : '，仅据可核记录。')]],
    ['2. 脉络与因果', [...hard, ...opening]],
    ['3. 人物与知情边界', [...facts.relations, ...facts.jade, ...facts.witnesses]],
    ['4. 未结线索与约定', [...settled,...facts.unsettled]],
    ['5. 定格现场与延续约定', last ? [last] : []],
  ] as const;
  const parts = sections.map(([title,lines]) => ({title, text:lines.join(' ') || '未载'}));
  return [...parts.map(p => p.title + '　' + p.text), ...facts.offstage].join('\n');
}

export function summarizeDay(db: DbReader, path: readonly StoryNode[], clock: WorldClock, target: DayTarget,
  day: (ms: number) => string, safeProse: (node: StoryNode) => string, label: (id: string) => string,
  extras: DayExtras, after?: { ids: Set<string>; crisisSeq: number; deltaSeq: number; jadeIds: Set<string> }) {
  const { realDayKey, gameYear } = target;
  const facts: DailyEvidence = { granularity:extras.granularity, jade:[],offstage:[],witnesses:[],unsettled:[], names: [], decisions: [], promises: [], relations: [], obsessions: [],
    possessions: [], crises: [], dialogue: [], elapsed: [], sources: [], items: [] };
  const ids = new Set<string>(), names = new Set<string>();
  const stopped = ineligibleMemoryNodes(db);
  const person = (id: string) => { const name = label(id); names.add(name); return name; };
  let sourceTurnCount = 0, coveredCrisisSeq = after?.crisisSeq ?? 0;
  const matches = (node: StoryNode) => yearAtSeason(node.seasonIndex) === gameYear
    && (node.businessDay ?? day(Date.parse(node.createdAt))) === realDayKey;
  // Use the accepted extraction receipt only. A rejected, superseded or edited floor has no usable beat.
  const beats = new Map<string,{witnesses?:string[];headline?:string;unsettled?:string;digest?:string}>();
  if (extras.structuredSceneBeat || extras.longInputDigest) {
    const targets = path.filter(n => n.role==='narrator' && !n.hidden && !n.edited && matches(n) && !after?.ids.has(n.id)).map(n=>n.id);
    if (targets.length) for (const row of db.all(`SELECT t.base_head,
        json_extract(t.output_json,'$.sceneBeat.headline') AS headline,
        json_extract(t.output_json,'$.sceneBeat.witnesses') AS witnesses,
        json_extract(t.output_json,'$.sceneBeat.unsettled') AS unsettled,
        coalesce(json_extract(t.output_json,'$.sceneBeat.userActionDigest'),json_extract(t.output_json,'$.userActionDigest')) AS digest
      FROM agent_tasks t JOIN proposal_queue q ON q.task_id=t.id JOIN response_effects e ON e.node_id=t.base_head
      WHERE t.kind='background' AND t.role='extractor' AND t.status='done' AND q.status IN ('applied','rebased')
      AND e.status='applied' AND e.ticket=json_extract(t.input_json,'$.ticket')
      AND t.base_head IN (SELECT value FROM json_each(?)) ORDER BY t.rowid`,JSON.stringify(targets))) {
      beats.set(String(row.base_head),{
        ...(row.digest && extras.longInputDigest ? {digest:String(row.digest)} : {}),
        ...(row.headline && extras.structuredSceneBeat ? {headline:String(row.headline),
          witnesses:JSON.parse(String(row.witnesses ?? '[]')) as string[],...(row.unsettled?{unsettled:String(row.unsettled)}:{})} : {}),
      });
    }
  }
  for (const [index, node] of path.entries()) {
    if (node.hidden || !matches(node) || after?.ids.has(node.id)) continue;
    // The empty root and new-year baselines are topology, not evidence that a reply was omitted.
    if (node.role === 'system_note') {
      if (node.parentId && db.get('SELECT 1 FROM state_deltas WHERE node_id=? LIMIT 1',node.id)) ids.add(node.id);
      continue;
    }
    if (node.role !== 'narrator' || !isMemoryEligibleNode(node, stopped)) continue;
    const prior = path[index - 1];
    const user = prior?.role === 'user' && !prior.hidden ? prior : undefined;
    // A reply crossing 04:00 belongs with its question on the completion day.
    const prose = safeProse(node);
    if (!prose.trim()) continue;
    if (user) { ids.add(user.id); sourceTurnCount++; }
    ids.add(node.id);
    const beat = user ? beats.get(node.id) : undefined;
    const safeBeat = (text?:string) => text && safeMemoryLine(text) ? extras.safe(text,node.speaker ?? 'player') : '';
    const digest = safeBeat(beat?.digest);
    const headline = safeBeat(beat?.headline);
    if (headline && beat?.witnesses?.length) facts.witnesses.push(headline + '，亲见者有' + beat.witnesses.map(label).join('、') + '。');
    const unsettled = safeBeat(beat?.unsettled);
    if (unsettled) facts.unsettled.push(unsettled);
    const playerInput = safeBeat(user?.content);
    const question = (digest ? '来意摘要：' + digest + '。' : '') + (playerInput ? '「' + inline(playerInput) + '」 ' : '');
    const line = question + inline(prose);
    facts.dialogue.push(line);
    if (!node.edited && extras.offstage) for (const value of extras.offstage(node)) {
      const raw = value.replaceAll(OFFSTAGE_LABEL,'').trim();
      const safe = safeMemoryLine(raw) && extras.safe(raw,node.speaker ?? 'player');
      if (safe) facts.offstage.push(OFFSTAGE_LABEL + inline(safe));
    }
    for (const part of [playerInput, prose]) {
      const important = part.match(/[^。！？\n]+[。！？]?/gu)?.filter(s => critical.test(s)) ?? [];
      for (const sentence of important) facts.decisions.push(inline(sentence));
    }
  }
  let duration = 0;
  const outcomes = { fulfilled: '已履行', broken: '已违约', expired: '已过期' };
  let coveredDeltaSeq = after?.deltaSeq ?? 0;
  const changes = db.all(`SELECT node_id,seq,payload_json FROM state_deltas WHERE node_id IN (SELECT value FROM json_each(?)) AND seq>?
      AND op IN ('life.end','realm.set','item.add','item.remove','time.advance','obsession.shift','mood.shift',
        'relation.step','bond.add','pact.open','pact.settle') ORDER BY seq`, JSON.stringify([...ids, ...after?.ids ?? []]), coveredDeltaSeq);
  const agreements = new Map<string,string>();
  for (const row of changes) {
    coveredDeltaSeq = Number(row.seq);
    const op = DeltaOpSchema.parse(JSON.parse(String(row.payload_json)));
    if (op.op === 'life.end' && op.target && op.target !== 'player') {
      ids.add(String(row.node_id));
      facts.decisions.push(person(op.target) + '殒命。');
      continue;
    }
    if ('target' in op && op.target && op.target !== 'player') continue;
    ids.add(String(row.node_id));
    switch (op.op) {
      case 'time.advance': duration += op.shichen; break;
      case 'life.end': facts.decisions.push('此世终了。'); break;
      case 'realm.set': facts.possessions.push('修为到了' + realmLabel(op.to, op.phase) + '。'); break;
      case 'item.add': {
        const name = label(op.item.id);
        facts.items.push({ name, count: op.item.count, direction: '获得' });
        facts.possessions.push(name + '，本次获得' + op.item.count + '件。');
        break;
      }
      case 'item.remove': {
        const name = label(op.itemId);
        facts.items.push({ name, count: null, direction: '交出' });
        facts.possessions.push('交出' + name + '。');
        break;
      }
      case 'obsession.shift': facts.obsessions.push('如今所求是「' + inline(op.to) + '」。'); break;
      case 'mood.shift': facts.obsessions.push('心境转为' + op.to + '。'); break;
      case 'relation.step':
        if (op.a === 'player' || op.b === 'player') facts.relations.push('与' + person(op.a === 'player' ? op.b : op.a)
          + (op.dir > 0 ? '亲近了一分。' : op.rupture ? '决裂成敌。' : '疏远了一分。'));
        break;
      case 'bond.add':
        if ([op.bond.a, op.bond.b].includes('player')) facts.relations.push(inline(op.bond.summary));
        break;
      case 'pact.open': agreements.set(op.id, '与' + person(op.counterparty) + '的承诺（未结）' + op.summary); break;
      case 'pact.settle': {
        const prior = agreements.get(op.id) ?? String(db.get('SELECT summary FROM commitments WHERE id=?', op.id)?.summary ?? '旧约');
        agreements.set(op.id, prior.replace('（未结）', '') + '（' + outcomes[op.status] + '）');
        break;
      }
    }
  }
  facts.promises = [...agreements.values()];
  if (duration) facts.elapsed.push('期间历时' + (duration >= 12 ? Math.floor(duration / 12) + '日' : '')
    + (duration % 12 ? (duration % 12) + '个时辰' : '') + '。');
  const members = new Set(path.filter(n => !n.hidden).map(n => n.id));
  for (const row of db.all(`SELECT e.seq,node_id,public_text,response,json_extract(s.template_json,'$.title') AS title
      FROM crisis_events e JOIN save_crises s ON s.id=e.crisis_id WHERE real_day_key=? AND game_year=? AND e.seq>? ORDER BY e.seq`,
  realDayKey, gameYear, coveredCrisisSeq)) {
    if (!members.has(String(row.node_id))) continue;
    ids.add(String(row.node_id));
    coveredCrisisSeq = Number(row.seq);
    facts.crises.push(String(row.title) + '，' + row.public_text + (row.response ? ' 应对：' + row.response : ''));
  }
  const jadeIds: string[] = [];
  for (const letter of extras.letters) {
    if (letter.day !== realDayKey || after?.jadeIds.has(letter.id) || !safeMemoryLine(letter.content)) continue;
    const safe = extras.safe(letter.content,letter.sender);
    if (!safe) continue;
    facts.jade.push('玉简·' + label(letter.sender) + '：' + inline(safe));
    jadeIds.push(letter.id);
    ids.add(letter.origin);
    ids.add(letter.nodeId);
  }
  facts.offstage = unique(facts.offstage);
  facts.witnesses = unique(facts.witnesses);
  const sources = path.filter(n => ids.has(n.id));
  const last = sources.at(-1);
  facts.sources = sources.map(n => n.id);
  const narrative = facts.dialogue.join('\n');
  for (const row of db.all('SELECT name FROM entities')) {
    if (String(row.name).length >= 2 && narrative.includes(String(row.name))) names.add(String(row.name));
  }
  facts.names = [...names];
  facts.decisions = unique(facts.decisions);
  const seasonKnown = last?.sceneSeason != null;
  const season = (last?.sceneSeason ?? 0) as WorldClock['season'];
  const title = clock.eraName + gameYear + '年' + (seasonKnown ? '春夏秋冬'[season] : '（季节未记）') + ' · ' + realDayKey;
  const keyEvents = [...facts.dialogue, ...facts.promises, ...facts.possessions, ...facts.elapsed,...facts.jade,...facts.offstage];
  const summaryText = offlineDay(facts,sourceTurnCount);
  return { ...target, jadeIds, season, seasonKnown, title, summaryText, facts, coveredCrisisSeq, coveredDeltaSeq, coveredThroughNodeId: last?.id ?? null,
    keyEvents, relationChanges: facts.relations, obsessionShifts: facts.obsessions, crisisNotes: facts.crises,
    sourceNodeIds: facts.sources, sourceTurnCount };
}

export function managedEntries(prefs: ContextPreferences, summaries: SummaryLine[],
  active: (Pick<SaveCrisis, 'id'|'title'|'publicText'> & { response: string | null })[]): ManagedContext {
  const preview = previewEntries(prefs, summaries, active);
  const entries: ManagedContext['entries'] = [];
  for (const slot of ['dailySummaries', 'crises'] as const) {
    for (const [index, { id, text }] of preview[slot].pieces.entries()) {
      const source = slot === 'dailySummaries' && summaries.find(s => s.id === id);
      entries.push({ slot, id, text, ...(source ? { source: source.editedByUser ? 'user_edited_note' : 'auto_fact',
        version: preview[slot].versions?.[index], sourceNodeIds: source.sourceNodeIds } : {}) });
    }
  }
  return { entries, dailySummaryBudget: preview.dailySummaries.budgetChars, crisisBudget: prefs.crisisBudget };
}
