import { CodexDetailQuerySchema, CodexQuerySchema, LoreIdSchema, RegionSchema, TAXONOMY, realmVisibility } from '@wuyu/shared';
import type { CategoryCode, CodexCard, CodexDetail, CodexDetailQuery, CodexList, CodexQuery, DynamicLoreList, Region, StateSnapshot } from '@wuyu/shared';
import { inactiveOverlay, isCanon } from '../context/activate/index.ts';
import { compareText, readSaveLore } from '../domain/lore/read/index.ts';
import type { DynamicLore, LoreView } from '../domain/lore/read/index.ts';
import { safeMemoryLine } from '../domain/memory/index.ts';
import { STAGE_SPOILER_HOOK_RE } from '../domain/opening/index.ts';
import { readMaterializedState } from '../domain/state/read/index.ts';
import { activeHead } from '../domain/tree/index.ts';
import { readDatabaseVersion } from '../infra/db/read/index.ts';
import type { ReadonlyDb } from '../infra/db/read/index.ts';
import { EngineError } from './contracts/index.ts';

interface CodexSafety {
  safe(text: string): boolean;
  publicEntries(rows: readonly DynamicLore[], visibility: number): DynamicLoreList['entries'];
}
type PageEntry = Omit<CodexCard, 'seen'> & { titleKey: string; summaryKey: string; visibility: number };
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
const byTitle = new Intl.Collator('zh-Hans-CN', { numeric: true });
const readable = (text: string) => !!text.trim() && safeMemoryLine(text)
  && !/\bsk-[\w-]{8,}|["']why["']\s*:|\u0000|secret_gate|affinity_hidden|persona_shift|【(?:二\s*·\s*性格|三\s*·\s*人物|四\s*·\s*二次解释)/iu.test(text);
const actor = (category: CategoryCode) => category === 'npc_core' || category === 'npc_archetype';
const laterStage = /你|第[二三23]阶段|后续关系|好感度|倾心后|动情后|成婚后|告白后|交心后|结契后|只对游历者|玩家|幕后真身/u;
const privateRole = /暗线|同谋|幕后|情动|不为人知|真身|假借|暗探|告白|真情|情劫|伪装|细作|密探|刺杀|反噬|秘密|殊不知|私下|掉马|夺舍/u;
const privateTitle = /唯(?:为|独对)?你|第[二三23]阶段|好感度|倾心后|成婚后|交心后|幕后真身/u;

// Some nominally public character summaries describe a later romance. Stop
// at the first such clause, including its dependent clauses, before indexing.
function publicLead(text: string, category: CategoryCode) {
  const strict = actor(category) || category === 'obsession_heart' || category === 'event_adventure';
  const spoiler = (s: string) => laterStage.test(s) || (strict && privateRole.test(s))
    || (actor(category) && STAGE_SPOILER_HOOK_RE.test(s));
  if (!spoiler(text)) return text.trim();
  const parts = text.split(/(?<=[，,。！？；;\n])/u);
  const cut = parts.findIndex(spoiler);
  const prefix = parts.slice(0, cut).join('').trim().replace(/[，,；;：:]+$/u, '');
  return !prefix || /[。！？]$/u.test(prefix) ? prefix : prefix + '。';
}

// Links are rendered separately from permission-checked graph edges. No
// internal reference syntax or formatting tokens belong in plain prose.
function plain(text: string) {
  if (!/[\x60*\[\n]|^[-*>] /u.test(text)) return text.trim();
  return text.replace(/\x60?\[\[ref:WY-V\d+-[A-Z]+-\d+\]\]\x60?/gu, '')
    .replace(/（[\s,、，]*）/gu, '').replace(/\*\*|\x60/gu, '')
    .replace(/^\s*>\s?/gmu, '').replace(/^([ \t]*)[-*] /gmu, '$1· ').trim();
}

function cardSummary(id: string, category: CategoryCode, raw: string, view?: LoreView) {
  const lead = publicLead(plain(raw), category);
  if (lead) {
    if (category.startsWith('canon_') && [...raw].length >= 119 && !/[。！？」】）]$/u.test(lead)) {
      const last = lead.lastIndexOf('。');
      return last >= 15 ? lead.slice(0, last + 1) : lead.replace(/[，,；;：:]+$/u, '') + '…';
    }
    return lead;
  }
  // A public occupation can contain a word that is usually an intimate form
  // of address. Use an independent visible detail, never the rest of an arc.
  function excerpt(field: unknown) {
    if (typeof field !== 'string') return '';
    const first = plain(field).split(/[。！？\n]/u, 1)[0] ?? '';
    const start = publicLead(first, category);
    if (start && start.length <= 120) return start.endsWith('。') ? start : start + '。';
    if (laterStage.test(first)) return '';
    const single = first.split('，').find(s => s.length >= 8 && s.length <= 120 && publicLead(s, category) === s);
    return single ? single + '。' : '';
  }
  if (view && actor(category)) {
    const fields = view.publicBodyFields(id);
    for (const key of category === 'npc_core' ? ['appearance'] : ['surface', 'occupation']) {
      const safe = excerpt(fields?.[key]);
      if (safe) return safe;
    }
  } else if (view && (category === 'obsession_heart' || category === 'event_adventure' || category === 'art_technique')) {
    const hook = excerpt(view.publicBody(id));
    if (hook) return hook;
  }
  return '此处只记下了名字。';
}

// Titles and short public descriptions are the only indexed text. In particular,
// private aliases, stage-specific dialogue and editorial notes cannot match q.
function masterIndex(view: LoreView, safety: CodexSafety) {
  const entries: PageEntry[] = [];
  for (let i = 0; i < view.graph.nodeCount; i++) {
    const entry = view.get(view.graph.nodeId(i));
    if (!entry || entry.status !== 'canon' || (entry.profiles !== '*' && !entry.profiles.split(',').includes('narrator'))) continue;
    const { id, title, summary_compact: raw, category, region, realm_visibility: visibility } = entry;
    if (category === 'canon_lex' && /入库前须|校核铁律|附册乙\s*·\s*第一编/u.test(title + raw)) continue;
    if (!readable(title) || privateTitle.test(title) || !readable(raw)) continue;
    const summary = cardSummary(id, category, raw, view);
    if (!readable(summary)) continue;
    entries.push({ id, title, summary, category, region, visibility, source: 'master',
      titleKey: normalize(title), summaryKey: normalize(summary) });
  }
  // Check groups once per world revision, splitting only groups with a match.
  // This avoids a full walk over the locked vocabulary per entry and per query.
  const accepted: PageEntry[] = [];
  function check(rows: PageEntry[]) {
    if (safety.safe(rows.map(r => r.id + '\0' + r.title + '\0' + r.summary).join('\0'))) {
      accepted.push(...rows);
    } else if (rows.length > 1) {
      const at = Math.floor(rows.length / 2);
      check(rows.slice(0, at));
      check(rows.slice(at));
    }
  }
  for (let i = 0; i < entries.length; i += 256) check(entries.slice(i, i + 256));
  accepted.sort((a, b) => byTitle.compare(a.title, b.title) || compareText(a.id, b.id));
  return { graph: view.graph, entries: new Map(accepted.map(row => [row.id, row])) };
}

// Read only IDs from the active branch. A frozen prompt or a background task
// alone is not evidence. Never use raw model output or the deprecated save path.
function discoveries(db: ReadonlyDb, head: string, state: StateSnapshot, version: number) {
  const aliases = new Map(db.all('SELECT id, lore_id FROM entities WHERE lore_id IS NOT NULL')
    .map(row => [String(row.id), String(row.lore_id)]));
  const seen = new Map<string, Set<string>>();
  const add = (id: string, reason: string) => {
    const reasons = seen.get(id) ?? new Set<string>();
    reasons.add(reason);
    seen.set(id, reasons);
  };
  const rememberActor = (id: string, reason: string) => add(aliases.get(id) ?? id, reason);
  if (state.scene.locationId) add(state.scene.locationId, '当前落脚处');
  for (const id of state.scene.npcIds) rememberActor(id, '此刻在场');
  for (const { id } of state.player.items) add(id, '随身物品');
  for (const { id } of state.player.arts ?? []) add(id, '已修习');
  for (const { a, b, stage } of state.relations) {
    if (stage !== 'stranger' && (a === 'player' || b === 'player')) rememberActor(a === 'player' ? b : a, '已有往来');
  }
  const cast = version >= 9 ? 'n.present_npcs_json' : 'NULL';
  const rows = db.all(`WITH RECURSIVE path(id) AS (
    SELECT id FROM nodes WHERE id=?
    UNION SELECT n.parent_id FROM nodes n JOIN path p ON p.id=n.id WHERE n.parent_id IS NOT NULL
  )
  SELECT n.id, n.speaker, ${cast} AS castIds, r.id AS turnId, u.id AS parentId
  FROM path p JOIN nodes n ON n.id=p.id JOIN nodes u ON n.parent_id=u.id
    LEFT JOIN turn_runs r ON r.output_node=n.id
  WHERE n.role='narrator' AND n.hidden=0 AND n.edited=0 AND n.taint IS NULL
    AND u.hidden=0 AND u.edited=0 AND u.taint IS NULL
    AND ((u.role='user' AND r.status='done' AND r.user_node=u.id)
      OR (u.role='system_note' AND u.parent_id IS NULL AND r.id IS NULL))
  ORDER BY n.rowid DESC`, head);
  const validSources = new Set<string>();
  const turns: string[] = [];
  for (const row of rows) {
    validSources.add(String(row.id));
    if (typeof row.turnId === 'string') {
      turns.push(row.turnId);
      validSources.add(String(row.parentId));
    }
    if (typeof row.speaker === 'string') rememberActor(row.speaker, '曾在故事中交谈');
    if (typeof row.castIds === 'string') {
      const ids: unknown = JSON.parse(row.castIds);
      if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') rememberActor(id, '曾经照面');
    }
  }
  if (turns.length) {
    const placed = db.all(`SELECT a.lore_id FROM json_each(?) AS t JOIN turn_activations a ON t.value=a.turn_id
      WHERE a.granularity>0 GROUP BY a.lore_id ORDER BY min(t.key), a.lore_id`, JSON.stringify(turns));
    for (const row of placed) add(String(row.lore_id), '本条故事线曾触发');
  }
  return { seen, add, validSources };
}

// Never expose character authoring chapters, relationship plans, event scripts,
// secret gates or trigger expressions. A short original card remains useful
// when there is no presentable long description for the category.
function description(row: PageEntry, view: LoreView, safety: CodexSafety, short: boolean, dynamic?: string) {
  if (short || row.category === 'event_adventure' || row.category === 'event_tianmo') return row.summary;
  let body: string | undefined;
  if (actor(row.category)) {
    const fields = dynamic === undefined ? view.publicBodyFields(row.id) : undefined;
    const details = row.category === 'npc_core' ? [fields?.appearance] : [fields?.occupation, fields?.surface];
    body = details.filter((field): field is string => typeof field === 'string' && !!field.trim())
      .map(field => publicLead(field, row.category)).filter(Boolean).join('\n');
  } else if (row.category === 'rumor_lore' && dynamic === undefined) {
    const fields = view.publicBodyFields(row.id);
    if (typeof fields?.rumor === 'string') body = fields.rumor;
  } else {
    body = dynamic ?? view.publicBody(row.id);
  }
  if (!body || !readable(body) || !safety.safe(body)) return row.summary;
  const copy = publicLead(plain(body), row.category);
  return copy && readable(copy) && (copy === body || safety.safe(copy)) ? copy : row.summary;
}

// Deliberately omit author-only predicates such as branching, verification,
// future romances, foreshadowing and concealed identities, even on public rows.
const publicLinks = new Set(['located_in', 'member_of', 'belongs_to', 'faction_of', 'produces', 'expands', 'canon_ref']);

function branch(db: ReadonlyDb, saveId: string, view: LoreView, safety: CodexSafety, master: ReturnType<typeof masterIndex>) {
  const version = readDatabaseVersion(db, 'save');
  const head = activeHead(db);
  if (!head || version < 5 || db.get("SELECT value FROM save_meta WHERE key='save_id'")?.value !== saveId) {
    throw new EngineError('save_uninitialized', '请先读取存档。', 422);
  }
  const headNodeId = head;
  const state = readMaterializedState(db, id => view.get(id)?.region);
  const cap = realmVisibility(state.player.realm) + 1;
  const { seen, add, validSources } = discoveries(db, headNodeId, state, version);
  const save = readSaveLore(db);
  const retired = new Set<string>(), inactive = new Set<string>();
  for (const overlay of save.overlays ?? []) {
    const entry = view.get(overlay.loreId);
    if (entry && !isCanon(entry, [overlay])) retired.add(entry.id);
    if (inactiveOverlay([overlay])) inactive.add(overlay.loreId);
  }
  const local = new Map<string, PageEntry>();
  const bodies = new Map<string, string>();
  if (save.dynamic?.length) {
    const origins = new Set(db.all('SELECT id, created_node, updated_node FROM dynamic_lore')
      .filter(row => validSources.has(String(row.created_node))
        && (row.updated_node === null || validSources.has(String(row.updated_node)))).map(row => String(row.id)));
    const entries = safety.publicEntries(save.dynamic.filter(row => origins.has(row.id)), cap);
    for (const { id, title, category, region, summary_compact: raw, content_core } of entries) {
      const summary = cardSummary(id, category, raw);
      if (view.get(id) || !LoreIdSchema.safeParse(id).success || !readable(title) || privateTitle.test(title)
        || !readable(summary) || !safety.safe(summary)) continue;
      const row: PageEntry = { id, title, summary, category, region, visibility: 0, source: 'dynamic',
        titleKey: normalize(title), summaryKey: normalize(summary) };
      local.set(id, row);
      bodies.set(id, description(row, view, safety, inactive.has(id), content_core));
      add(id, '本档新增记载');
    }
  }
  const allowed = (row: PageEntry) => row.visibility <= cap && !retired.has(row.id);
  const lookup = (id: string) => {
    const row = local.get(id) ?? master.entries.get(id);
    return row && allowed(row) ? row : undefined;
  };
  const card = ({ id, title, summary, category, region, source }: PageEntry): CodexCard =>
    ({ id, title, summary, category, region, source, seen: seen.has(id) });
  // Lead with current surroundings and recent encounters. Materialize this
  // ordered view once per save change; an open reader often flips many pages.
  const seenRows = [...seen.keys()].map(lookup).filter((row): row is PageEntry => !!row);
  const publicRows = seenRows.slice();
  for (const row of master.entries.values()) if (allowed(row) && !seen.has(row.id)) publicRows.push(row);

  function list(input: CodexQuery): CodexList {
    const { scope, page, pageSize, q = '', category, region } = CodexQuerySchema.parse(input);
    const key = normalize(q);
    const categories = new Map<CategoryCode, number>(), regions = new Map<Region, number>();
    const matches: PageEntry[][] = [[], [], [], []];
    for (const row of scope === 'seen' ? seenRows : publicRows) {
      const rank = !key || row.titleKey === key ? 0 : row.titleKey.startsWith(key) ? 1
        : row.titleKey.includes(key) ? 2 : row.summaryKey.includes(key) ? 3 : -1;
      if (rank < 0) continue;
      const inRegion = !region || row.region === region, inCategory = !category || row.category === category;
      if (inRegion) categories.set(row.category, (categories.get(row.category) ?? 0) + 1);
      if (inCategory) regions.set(row.region, (regions.get(row.region) ?? 0) + 1);
      if (inRegion && inCategory) matches[rank]!.push(row);
    }
    const results = key ? matches.flat() : matches[0]!;
    const offset = (page - 1) * pageSize;
    return { headNodeId, scope, page, pageSize, total: results.length, seenCount: seenRows.length, publicCount: publicRows.length,
      categories: TAXONOMY.flatMap(({ code }) => categories.has(code) ? [{ category: code, count: categories.get(code)! }] : []),
      regions: RegionSchema.options.flatMap(id => regions.has(id) ? [{ region: id, count: regions.get(id)! }] : []),
      items: results.slice(offset, offset + pageSize).map(card) };
  }

  function detail(id: string, input: CodexDetailQuery): CodexDetail {
    const { scope } = CodexDetailQuerySchema.parse(input);
    const accessible = (target: string) => scope === 'all' || seen.has(target) ? lookup(target) : undefined;
    const row = accessible(id);
    if (!row) throw new EngineError('lore_not_found', '这卷里没有对应的条目。', 404);
    const related = new Map<string, CodexCard>();
    if (row.source === 'master') {
      const links = view.relations(id, ['public']).filter(edge => publicLinks.has(edge.rel))
        .sort((a, b) => Number(seen.has(b.id)) - Number(seen.has(a.id)) || b.weight - a.weight || compareText(a.id, b.id));
      for (const edge of links) {
        const candidate = accessible(edge.id);
        if (candidate && candidate.id !== id) related.set(candidate.id, card(candidate));
        if (related.size === 12) break;
      }
    }
    return { ...card(row), headNodeId, content: bodies.get(id) ?? description(row, view, safety, inactive.has(id)),
      seenReasons: [...seen.get(id) ?? []], related: [...related.values()] };
  }
  return { list, detail };
}

/** Reading the index must not open a writer, advance the clock or enqueue models. */
export function createCodexReader(open: (id: string) => ReadonlyDb, master: () => LoreView, filter: (view: LoreView) => CodexSafety) {
  let cache: ReturnType<typeof masterIndex> | undefined;
  type Book = ReturnType<typeof branch>;
  type Snapshot = { version: number; graph: LoreView['graph']; book: Book };
  // Compare data_version only on this same read-only connection. Every save
  // writer uses a different connection, so any commit invalidates the view,
  // including edits and visibility changes which keep the same head.
  let current: { id: string; db: ReadonlyDb; snapshot?: Snapshot } | undefined;
  function close() {
    current?.db.close();
    current = undefined;
  }
  function read<T>(id: string, run: (reader: Book) => T): T {
    if (current?.id !== id) {
      close();
      current = { id, db: open(id) };
    }
    const db = current.db;
    const version = db.get('PRAGMA data_version')?.data_version;
    if (typeof version !== 'number') throw new EngineError('save_uninitialized', '存档无法读取。', 422);
    const view = master();
    if (current.snapshot?.version !== version || current.snapshot.graph !== view.graph) {
      delete current.snapshot;
      const safety = filter(view);
      if (cache?.graph !== view.graph) cache = masterIndex(view, safety);
      current.snapshot = { version, graph: view.graph, book: branch(db, id, view, safety, cache) };
    }
    const result = run(current.snapshot.book);
    view.assertRevision();
    if (db.get('PRAGMA data_version')?.data_version !== version) {
      delete current.snapshot;
      throw new EngineError('codex_changed', '存档刚刚更新，请重新查看。', 409);
    }
    return result;
  }
  return {
    clear() { close(); cache = undefined; },
    routes: {
      codex: (id: string, query: CodexQuery = {}) => read(id, book => book.list(query)),
      codexDetail: (id: string, loreId: string, query: CodexDetailQuery = {}) => read(id, book => book.detail(loreId, query)),
    },
  };
}
