import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { CANON_CATEGORY_CODES, LoreCategorySchema, ScopeIdSchema, ScopeKindSchema, SeedBundleSchema,
  TAXONOMY, categoryBodyJsonSchema } from '../packages/shared/src/index.ts';
import type { CanonRefSection, SeedBundleInput } from '../packages/shared/src/index.ts';
import { activate } from '../apps/server/src/context/activate/index.ts';
import { assembleContext } from '../apps/server/src/context/index.ts';
import { getPublicLore, LoreIndex, searchPublicLore } from '../apps/server/src/domain/lore/read/index.ts';
import { FullSecretCapability, RegionSecretCapability, SelfSecretCapability } from '../apps/server/src/domain/lore/read/secret.ts';
import { publishCanonSource, runCanonImport } from '../apps/server/src/domain/lore/write/canon-import.ts';
import type { CanonImportReport } from '../apps/server/src/domain/lore/write/canon-import.ts';
import { CanonMappingSchema, draftCanon, readCanonMapping } from '../apps/server/src/domain/lore/write/canon-mapping.ts';
import { CANON_HEADINGS, DEFAULT_CANON_DIRECTORY, canonRefsIn, loadCanonSource, parseCanonSource, sha256 } from '../apps/server/src/domain/lore/write/canon-source.ts';
import type { CanonSource, CanonSourceEntry } from '../apps/server/src/domain/lore/write/canon-source.ts';
import { publishSeedBundle } from '../apps/server/src/domain/lore/write/publish-seed.ts';
import { readScopeTree } from '../apps/server/src/domain/lore/write/scope-tree.ts';
import { migrateWorldMaster, openWritableDb } from '../apps/server/src/infra/db/index.ts';
import type { Db, DbValue } from '../apps/server/src/infra/db/index.ts';
import { applyV1 } from '../apps/server/src/infra/db/migrations/v1.ts';
import { openWorldMasterReadonly, readLoreRevision } from '../apps/server/src/infra/db/read/index.ts';
import type { ReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import { DEFAULT_SEED_FILE, WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import { defaultCleaner, makeReq, makeSnap } from './context-fixture.ts';
import { later, makeBundle, npcId, stamp, tempDirectory } from './helpers.ts';

const mapping = readCanonMapping();
const scopeTree = readScopeTree();
const expectedFamilies = ['cos', 'rel', 'cul', 'pat', 'era', 'imm', 'art', 'rlm', 'geo', 'cal', 'fac', 'fig', 'prv', 'lex'];
const expectedHeadings = [137, 25, 44, 44, 115, 25, 20, 2, 44, 22, 13, 12, 9, 218, 44];
let source: CanonSource, report: CanonImportReport, db: ReadonlyDb, index: LoreIndex, view: ReturnType<LoreIndex['view']>;
let full: ReturnType<typeof tempDirectory>;
beforeAll(() => {
  source = loadCanonSource();
  full = tempDirectory();
  const file = join(full.path, 'world_master.db');
  report = runCanonImport(file, { rebuild: true });
  db = openWorldMasterReadonly(file);
  index = new LoreIndex(db);
  view = index.view();
});
afterAll(() => { try { db?.close(); } finally { full?.cleanup(); } });

function writable<T>(operation: (db: Db, file: string, temp: string) => T): T {
  const temp = tempDirectory();
  try {
    const file = join(temp.path, 'world_master.db');
    const db = openWritableDb(file);
    try { return operation(db, file, temp.path); } finally { db.close(); }
  } finally { temp.cleanup(); }
}
const literal = (term: string) => '"' + term.replaceAll('"', '""') + '"';
const ftsRows = (term: string) => db.all('SELECT rowid FROM lore_fts WHERE lore_fts MATCH ?', literal(term));
const l12 = (i: number) => 'wy-v12-lex-' + String(i).padStart(3, '0');
const joinMessages = (ctx: Awaited<ReturnType<typeof assembleContext>>) => ctx.messages.map(({ text }) => text).join('\n');

it('imports all 262 real entries and slots into 14 canon categories with stable canonical IDs', () => {
  const rows = db.all("SELECT id, canon_id, category, content_hash, public_tokens FROM lore_entries WHERE source = 'canon' ORDER BY id");
  expect(report).toMatchObject({ added: 262, changed: 0, removed: 0, unchanged: 0, entries: 262, slots: 262, rebuilt: true });
  expect(CANON_CATEGORY_CODES).toEqual(expectedFamilies.map((name) => 'canon_' + name));
  expect(LoreCategorySchema.options).toHaveLength(38);
  expect(rows).toHaveLength(262);
  expect(new Set(rows.map(({ category }) => category))).toEqual(new Set(CANON_CATEGORY_CODES));
  expect(rows.every(({ id, canon_id, public_tokens }) => id === String(canon_id).toLowerCase() && Number(public_tokens) > 0)).toBe(true);
  const byCanon = new Map(rows.map((row) => [row.canon_id, row]));
  for (const { index: e } of source.entries) {
    expect(byCanon.get(e.id)?.content_hash).toBe(e.entry_sha256);
    expect(getPublicLore(db, e.id.toLowerCase())?.body_json).toMatchObject({ volume: e.volume, belonging: e.belonging });
  }
  expect(db.all("SELECT * FROM canon_slots WHERE status = 'open' AND filled_by IS NULL")).toHaveLength(262);
  const slots = new Map(db.all('SELECT slot_id, entry_id, kind, direction FROM canon_slots').map((row) => [row.slot_id, row]));
  for (const { index, slots: expected } of source.entries) {
    for (const slot of expected) expect(slots.get(slot.slot_id)).toEqual({ entry_id: index.id.toLowerCase(), ...slot });
  }
  expect(db.get('SELECT added, lore_revision_after, index_sha256, plan_sha256 FROM canon_imports')).toEqual({
    added: 262, lore_revision_after: report.loreRevisionAfter, index_sha256: report.indexSha256, plan_sha256: report.planSha256,
  });
  expect(db.get('SELECT realm_visibility FROM lore_entries WHERE id = ?', 'wy-v02-rel-003')).toEqual({ realm_visibility: 9 });
  expect(db.get('SELECT realm_visibility FROM lore_entries WHERE id = ?', 'wy-v07-geo-007')).toEqual({ realm_visibility: 0 });
  expect(searchPublicLore(db, '扶风学宫')[0]?.id).toBe('wy-v09-fac-004');
  expect(searchPublicLore(db, '熄火赤原')[0]?.id).toBe('wy-v07-geo-013');
  expect(searchPublicLore(db, '熄火古原')[0]?.id).toBe('wy-v06-rlm-004');
});

function copyCanon(target: string) {
  const directory = join(target, 'canon-fixture');
  cpSync(DEFAULT_CANON_DIRECTORY, directory, { recursive: true });
  return directory;
}
function validator(args: string[], directory: string) {
  const run = spawnSync(process.execPath, [join(DEFAULT_CANON_DIRECTORY, 'validate_canon.mjs'), '--json', '--root', directory, ...args],
    { encoding: 'utf8', cwd: WORKSPACE_ROOT, timeout: 15_000 });
  expect(run.error).toBeUndefined();
  return { exit: run.status, json: JSON.parse(run.stdout) as { ok: boolean; summary: { index_written: boolean } } };
}

it('recognizes exactly the 15 real headings and refuses an otherwise valid index with an unknown heading before opening a DB', () => {
  expect(Object.keys(report.headings)).toEqual(Object.keys(CANON_HEADINGS));
  expect(Object.values(report.headings)).toEqual(expectedHeadings);
  const temp = tempDirectory();
  try {
    const dir = copyCanon(temp.path);
    const file = join(dir, source.entries[0]!.index.file);
    const text = readFileSync(file, 'utf8');
    writeFileSync(file, text.replace('#### 【表 · 公开传闻 / 当代流传】', '#### 【未收录小节】\n只用于局部测试。\n\n#### 【表 · 公开传闻 / 当代流传】'));
    const built = validator(['--build-index'], dir);
    expect(built).toMatchObject({ exit: 0, json: { ok: true, summary: { index_written: true } } });
    const target = join(temp.path, 'untouched', 'world_master.db');
    expect(() => runCanonImport(target, { directory: dir })).toThrow(/unknown chapter heading .*未收录小节/u);
    expect(existsSync(join(temp.path, 'untouched'))).toBe(false);
  } finally { temp.cleanup(); }
});

it('keeps LEX-001..005 inner with one public title/belonging line and LEX-006..010 public; a single-entry override changes just that row', () => {
  for (let i = 1; i <= 10; i++) {
    const id = l12(i);
    const row = getPublicLore(db, id);
    const orig = source.entries.find(({ index }) => index.id.toLowerCase() === id)!.index;
    expect(row?.normative).toBe(1);
    if (i <= 5) {
      expect(row?.content_core).toBe(orig.title + ' · ' + orig.belonging);
      expect(FullSecretCapability().read(db, id)?.body.length).toBeGreaterThan(30);
    } else {
      expect(row?.content_core.length).toBeGreaterThan(30);
      expect(FullSecretCapability().read(db, id)).toBeUndefined();
    }
  }
  writable((db) => {
    migrateWorldMaster(db);
    publishCanonSource(db, source, mapping, scopeTree, stamp);
    const id = 'WY-V12-LEX-006';
    const override = CanonMappingSchema.parse({ ...mapping, entries: { ...mapping.entries, [id]: {
      detailSection: 'secret', region: 'zhongtian', importance: 'S', activation: 'manual', realm_visibility: 10,
    } } });
    const revised = publishCanonSource(db, source, override, scopeTree, later);
    expect(revised).toMatchObject({ added: 0, changed: 1, unchanged: 261 });
    expect(db.get('SELECT has_secret, version, region, realm_visibility, importance, activation FROM lore_entries WHERE id = ?', id.toLowerCase()))
      .toEqual({ has_secret: 1, version: 2, region: 'zhongtian', realm_visibility: 10, importance: 'S', activation: 'manual' });
  });
});

it('puts every declared ref in the graph with exact occurrences and hides any nonpublic inline or index-only edges', () => {
  const stored = db.all('SELECT * FROM canon_refs ORDER BY src, dst, section');
  const refs = new Map(stored.map((r) => [JSON.stringify([r.src, r.dst, r.section]), r.occurrences]));
  expect(new Set(stored.map(({ src, dst }) => src + '/' + dst)).size).toBe(1804);
  for (const { index: entry, indexRefs, sections } of source.entries) {
    const id = entry.id.toLowerCase();
    const counters = new Map<string, Map<CanonRefSection, number>>();
    const touch = (dst: string, section: CanonRefSection) => {
      const dstId = dst.toLowerCase();
      const counts = counters.get(dstId) ?? new Map<CanonRefSection, number>();
      counts.set(section, (counts.get(section) ?? 0) + 1);
      counters.set(dstId, counts);
    };
    for (const { text, heading } of sections) {
      const native = CANON_HEADINGS[heading as keyof typeof CANON_HEADINGS];
      const inferred = native !== 'mapped' ? native : mapping.entries[entry.id]?.detailSection
        ?? (/^正文实录|^规范词条$/u.test(entry.layer_mode) ? 'public' : 'secret');
      for (const target of canonRefsIn(text)) touch(target, inferred);
    }
    for (const dst of indexRefs) touch(dst, counters.get(dst.toLowerCase())?.has('public') ? 'index' : 'secret');
    expect([...counters.keys()].sort()).toEqual(entry.refs.map((id) => id.toLowerCase()).sort());
    for (const [dst, counts] of counters) {
      for (const section of ['index', 'public', 'secret', 'meta'] as const) {
        expect(refs.get(JSON.stringify([id, dst, section]))).toBe(counts.get(section));
      }
    }
    expect(view.relations(id, ['secret', 'meta'])).toEqual([]);
    expect(view.relations(id).every(({ section }) => section === 'index' || section === 'public')).toBe(true);
  }
  const downgrade = report.downgradedIndexRefs[0]!;
  expect(downgrade).toBeDefined();
  expect(view.relations(downgrade.src).some(({ id, direction }) => id === downgrade.dst && direction === 'out')).toBe(false);
  expect(FullSecretCapability().relations(db, downgrade.src, ['secret']).some(({ id, direction }) =>
    id === downgrade.dst && direction === 'out')).toBe(true);
});

it('indexes only content_core and feeds an actual narrator window inner prose only after the full branch flag', async () => {
  expect(db.get("SELECT sql FROM sqlite_schema WHERE name = 'lore_fts_public_documents'")?.sql)
    .toMatch(/SELECT rowid, content_core FROM lore_entries WHERE status = 'canon'/u);
  expect(db.get("SELECT sql FROM sqlite_schema WHERE name = 'lore_fts'")?.sql)
    .toMatch(/using fts5\(content_core, content = ''/iu);
  const secretTerms = [...new Set(report.leakTerms.flatMap(({ terms }) => terms))];
  expect(secretTerms.length).toBeGreaterThan(0);
  for (const term of secretTerms) expect(ftsRows(term), term).toEqual([]);
  const id = 'wy-v01-cos-001';
  const hidden = '鸿蒙本源并未生出温情悲悯，唯迸出一股赤裸蛮横的求存冲动';
  const bare = makeSnap(index.revision);
  expect(view).not.toHaveProperty('body');
  expect(view.get(id)).not.toHaveProperty('secret_gate');
  expect(view.publicBody(id)).not.toContain(hidden);
  expect(view.unlockedSecret(id, bare, 'tiandao_judge')).toBeUndefined();
  const req = makeReq(bare, '', { focus: { entryIds: [id] } });
  const deps = { lore: view, cleaner: defaultCleaner(), z1Core: '校验表里隔离。' };
  const partial = { ...bare, flags: { ['secret.' + id]: 'partial' } };
  const opened = { ...bare, flags: { ['secret.' + id]: 'full' } };
  for (const closed of [bare, partial]) {
    expect(view.unlockedSecret(id, closed, 'narrator')).toBeUndefined();
    const ctx = await assembleContext(req, closed, deps);
    expect(joinMessages(ctx)).not.toContain(hidden);
    expect(JSON.stringify(ctx.inspector)).not.toContain(hidden);
  }
  expect(view.unlockedSecret(id, opened, 'narrator')).toContain(hidden);
  expect(joinMessages(await assembleContext(req, opened, deps))).toContain(hidden);
  expect(joinMessages(await assembleContext(req, bare, deps))).not.toContain(hidden);
});

it('gives the full reader all layers, a region reader only its own and global bodies, and a self reader only its own body', () => {
  const east = 'wy-v07-geo-007', west = 'wy-v07-geo-013', global = l12(3);
  for (const id of [east, west, global]) expect(FullSecretCapability().read(db, id)?.body.length).toBeGreaterThan(0);
  const regional = RegionSecretCapability('dongcang');
  expect(regional.read(db, east)).toBeDefined();
  expect(regional.read(db, global)).toBeDefined();
  expect(regional.read(db, west)).toBeUndefined();
  expect(regional.relations(db, west)).toEqual([]);
  const self = SelfSecretCapability(east);
  expect(self.read(db, east)).toBeDefined();
  expect(self.read(db, global)).toBeUndefined();
  expect(self.read(db, west)).toBeUndefined();
  expect(self.relations(db, east, ['secret', 'meta']).every(({ direction }) => direction === 'out')).toBe(true);
  expect(self.relations(db, global)).toEqual([]);
});

it('forms the 8 regional nodes and derived L2 tree, including both cross-region powers and every S/A figure', () => {
  expect(report.scopeCounts).toMatchObject({ L0: 1, L1: 8, L2: expect.any(Number) });
  expect(view.scopeChildren(null)).toEqual([expect.objectContaining({ id: 'heaven', kind: 'heaven', level: 0 })]);
  expect(view.scopeChildren('region:zhongtian').filter(({ level }) => level === 1).map(({ id }) => id))
    .toEqual(['subregion:difu', 'subregion:tianting']);
  expect(view.scope('faction:wy-v09-fac-023')).toMatchObject({ parent: 'region:nanman', cross_region: 1 });
  expect(view.scope('faction:wy-v09-fac-024')).toMatchObject({ parent: 'region:waihai', region: 'global', cross_region: 1 });
  expect(view.scope('location:loc.dongcang.yunmeng')).toMatchObject({ level: 2, parent: 'region:dongcang' });
  expect(view.scopeMembers('faction:wy-v09-fac-003', ['member']).some(({ lore_id }) => lore_id === 'wy-v10-fig-008')).toBe(true);
  expect(view.scopeMembers('location:wy-v07-geo-007', ['resident']).some(({ lore_id }) => lore_id === 'wy-v10-fig-008')).toBe(true);
  const missing = db.all(`SELECT id FROM lore_entries AS e WHERE e.category IN ('canon_fig','npc_core','npc_archetype')
    AND e.status = 'canon' AND e.importance IN ('A','S') AND NOT EXISTS (
      SELECT 1 FROM scope_members AS m JOIN scopes AS s ON s.id = m.scope_id
      WHERE m.lore_id = e.id AND s.level = 2 AND m.role IN ('member','resident'))`);
  expect(missing).toEqual([]);
  expect(report.unassigned).toContain('wy-v10-fig-028');
  const expectedUnassigned = db.all(`SELECT id FROM lore_entries AS e WHERE e.source = 'canon' AND e.status = 'canon'
    AND NOT EXISTS (SELECT 1 FROM scope_members m WHERE m.lore_id = e.id AND m.role <> 'secret_lore') ORDER BY id`);
  expect(report.unassigned).toEqual(expectedUnassigned.map(({ id }) => id));
  expect(ScopeIdSchema.safeParse('actor:npc.demo').success).toBe(false);
  expect(ScopeKindSchema.options).toEqual(['heaven', 'region', 'subregion', 'location', 'faction']);
  expect(view.scopeMembers('region:dongcang', ['secret_lore'])).toEqual([]);
  const graph = JSON.parse(readFileSync(join(WORKSPACE_ROOT, 'content', 'region-graph.json'), 'utf8')) as { neighbors: Record<string, string[]> };
  expect(graph.neighbors).toEqual({
    dongcang: ['beihai', 'nanman', 'waihai'], xihuang: ['beihai', 'nanman', 'waihai'],
    nanman: ['dongcang', 'xihuang', 'waihai'], beihai: ['dongcang', 'xihuang', 'waihai'],
    zhongtian: [], waihai: ['dongcang', 'xihuang', 'nanman', 'beihai'],
  });
});

function syntheticEntry(n: number, publicText: string, secret: string, family: 'COS' | 'GEO' | 'FIG' = 'COS', refs: string[] = []): CanonSourceEntry {
  const id = 'WY-V01-' + family + '-' + String(n).padStart(5, '0');
  const title = '雾灯谱签' + n;
  return {
    index: { ...source.entries[0]!.index, id, title, category: family, category_label: '东苍合成夹具',
      refs, slots: [], entry_sha256: sha256([id, publicText, secret, refs.join(',')].join('\n')) },
    indexRefs: refs, slots: [],
    sections: [{ heading: '【表 · 公开传闻 / 当代流传】', text: publicText },
      { heading: '【里 · 真史密档 / 大道本相】', text: secret },
      { heading: '【脉络与扩写留白】', text: '编者测试用说明。' }],
  };
}
const synthetic = (entries: CanonSource['entries']): CanonSource => ({
  ...source, entries, indexSha256: sha256(entries.map(({ index }) => index.entry_sha256).join('\n')),
});

it('keeps only rare marked names, respects allow/deny without bypassing public/frequency filters, and caps terms at 12', () => {
  const rawDrafts = draftCanon(source, mapping).entries;
  const canonPublic = [
    ...rawDrafts.map(({ content_core, title, keys, summary_compact }) => [content_core, title, summary_compact, ...keys.map(({ key }) => key)].join('\n')),
    ...rawDrafts.filter(({ category }) => category === 'canon_prv').map(({ content_core }) => content_core),
  ].map((text) => text.replace(/[*`「」《》]/gu, '').normalize('NFKC').toLowerCase());
  for (const { terms } of report.leakTerms) {
    expect(terms.length).toBeLessThanOrEqual(12);
    expect(terms.every((term) => [...term].length >= 3)).toBe(true);
    for (const term of terms) expect(canonPublic.some((text) => text.includes(term.normalize('NFKC').toLowerCase())), term).toBe(false);
  }
  writable((db) => {
    migrateWorldMaster(db);
    publishSeedBundle(db, makeBundle(), stamp);
    const secret = '「风灯旧徽」 《私藏行卷》 **独家暗代号** **共用章印** **玲珑塔** **公开古谚原句** **微火** **严禁干预凡人** 禁词试签 明准白签 不准越频';
    const rest = [
      syntheticEntry(2, '公开古谚原句在另一条，亦不可加入。', '共用章印。'),
      syntheticEntry(3, '普通表层资料，专用于验证频次。', '不准越频。'),
      ...Array.from({ length: 25 }, (_, i) => syntheticEntry(i + 4, '局部表层。', '')),
      syntheticEntry(29, '超过十二种独立密词的测试表层。', Array.from({ length: 15 }, (_, i) => '「稀有签记' + i + '」').join('')),
    ];
    const start = syntheticEntry(1, '这句表层有风灯旧徽。', secret);
    const tuned = CanonMappingSchema.parse({ ...mapping, entries: { ...mapping.entries, [start.index.id]: {
      leakTerms: { allow: ['明准白签', '禁词试签', '不准越频', '玲珑塔'], deny: ['禁词试签', '私藏行卷'] },
    } } });
    const r = publishCanonSource(db, synthetic([start, ...rest]), tuned, scopeTree, stamp);
    expect(r.leakTerms.find(({ id }) => id === start.index.id.toLowerCase())?.terms).toEqual(['明准白签', '独家暗代号']);
    expect(r.leakTerms.find(({ id }) => id === rest.at(-1)!.index.id.toLowerCase())?.terms).toHaveLength(12);
  });
});

it('skips unchanged rows, archives and increments only changed entries, retires removed scopes and brings a changed graph along', () => {
  writable((db) => {
    migrateWorldMaster(db);
    const g = syntheticEntry(1, '雾川旧渡口的公开景色。', '风下有旧事。', 'GEO');
    const f = syntheticEntry(2, '松崖北麓公开风物。', '', 'GEO');
    const h = syntheticEntry(3, '云边公开名字。', '', 'FIG');
    const gid = g.index.id.toLowerCase(), fid = f.index.id.toLowerCase(), hid = h.index.id.toLowerCase();
    const applied = CanonMappingSchema.parse({ ...mapping, entries: { ...mapping.entries, [h.index.id]: { location_id: gid } } });
    const before = synthetic([g, f, h]);
    expect(publishCanonSource(db, before, applied, scopeTree, stamp)).toMatchObject({ added: 3, loreRevisionAfter: 1 });
    expect(db.get('SELECT role FROM scope_members WHERE scope_id = ? AND lore_id = ? AND role = ?', 'location:' + gid, hid, 'resident'))
      .toEqual({ role: 'resident' });
    expect(publishCanonSource(db, before, applied, scopeTree, later)).toMatchObject({
      added: 0, changed: 0, removed: 0, unchanged: 3, loreRevisionAfter: 1, batchId: null,
      derivedChanges: { references: 0, slots: 0, scopes: 0, leakTerms: 0 },
    });
    const g2 = syntheticEntry(1, '雾川渡市已迁，新增落霞桥。[[ref:' + h.index.id + ']]', '本条换了里层。', 'GEO', [h.index.id]);
    expect(publishCanonSource(db, synthetic([g2, h]), applied, scopeTree, later)).toMatchObject({
      added: 0, changed: 1, removed: 1, unchanged: 1, loreRevisionAfter: 2,
    });
    expect(db.all('SELECT id, status, version FROM lore_entries ORDER BY id')).toEqual([
      { id: hid, status: 'canon', version: 1 }, { id: gid, status: 'canon', version: 2 }, { id: fid, status: 'deprecated', version: 2 },
    ]);
    expect(db.get("SELECT json_extract(snapshot, '$.entry.content_core') AS core FROM lore_history WHERE entry_id = ? AND version = 1", gid))
      .toEqual({ core: g.sections[0]!.text });
    expect(db.get('SELECT id FROM scopes WHERE lore_id = ?', fid)).toBeUndefined();
    expect(db.get("SELECT occurrences FROM canon_refs WHERE src = ? AND dst = ? AND section = 'index'", gid, hid)).toEqual({ occurrences: 1 });
    expect(publishCanonSource(db, synthetic([g2, h]), applied, scopeTree, later).loreRevisionAfter).toBe(2);
  });
});

it('fails the actual validator and the independent volume SHA gate without modifying the source or target', () => {
  const temp = tempDirectory();
  try {
    const fixture = copyCanon(temp.path);
    const file = join(fixture, source.entries[0]!.index.file);
    const target = join(temp.path, 'world_master.db');
    const writer = openWritableDb(target);
    try { migrateWorldMaster(writer); } finally { writer.close(); }
    const old = sha256(readFileSync(target));
    const indexFile = join(fixture, 'canon_index.json');
    const beforeIndex = sha256(readFileSync(indexFile));
    writeFileSync(file, readFileSync(file, 'utf8') + '\n\n只在临时样本改动，索引仍是旧版。\n');
    expect(validator([], fixture)).toMatchObject({ exit: 1, json: { ok: false, summary: { index_written: false } } });
    expect(() => runCanonImport(target, { directory: fixture, rebuild: true })).toThrow(/validate_canon.mjs refused import/u);
    expect(() => parseCanonSource(fixture)).toThrow('volume sha256 mismatch');
    expect(sha256(readFileSync(target))).toBe(old);
    expect(sha256(readFileSync(indexFile))).toBe(beforeIndex);
    expect(readdirSync(temp.path).sort()).toEqual(['canon-fixture', 'world_master.db']);
  } finally { temp.cleanup(); }
});

function writeLegacySeeds(db: Db, input: SeedBundleInput) {
  const bundle = SeedBundleSchema.parse(input);
  db.transaction(() => {
    db.exec('PRAGMA defer_foreign_keys = ON');
    applyV1(db, 'world', stamp, { lore_revision: '7', taxonomy_version: '1', embedding_model: '', embedding_dim: '0' });
    for (const row of TAXONOMY.filter(({ division }) => division !== 'canon')) {
      db.run('INSERT INTO lore_categories VALUES (?, ?, ?, ?, ?, ?)', row.code, row.ord, row.division, row.nameZh, row.defaultSlot,
        JSON.stringify(categoryBodyJsonSchema(row.code)));
    }
    for (const { keys, ...entry } of bundle.entries) {
      const row = { ...entry, body_json: JSON.stringify(entry.body_json), bind_json: JSON.stringify(entry.bind_json),
        match_json: JSON.stringify(entry.match_json), timed_json: JSON.stringify(entry.timed_json),
        secret_gate: entry.secret_gate ? JSON.stringify(entry.secret_gate) : null, updated_at: entry.updated_at ?? stamp };
      const cols = Object.keys(row);
      db.run('INSERT INTO lore_entries (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')',
        ...Object.values(row) as DbValue[]);
      for (const { key, kind, weight } of keys) db.run('INSERT INTO lore_keys VALUES (?, ?, ?, ?)', entry.id, key, kind, weight);
    }
    for (const r of bundle.lore_relations) db.run('INSERT INTO lore_relations VALUES (?, ?, ?, ?, ?)', r.src, r.dst, r.rel, r.weight, r.note);
    for (const f of bundle.canon_facts) db.run('INSERT INTO canon_facts(subject,predicate,object,entry_id,functional,locked) VALUES (?, ?, ?, ?, ?, ?)',
      f.subject, f.predicate, f.object, f.entry_id, Number(f.functional), Number(f.locked));
  });
}

it('migrates real v1 seed bodies, gates, rowids, keys, facts, embeddings and body-only FTS in one FK-verified rebuild', () => {
  writable((db, file) => {
    const realSeeds = JSON.parse(readFileSync(DEFAULT_SEED_FILE, 'utf8')) as SeedBundleInput;
    const extra = makeBundle();
    const bundle = { entries: [...realSeeds.entries, ...extra.entries], lore_relations: [...realSeeds.lore_relations, ...extra.lore_relations],
      canon_facts: [...realSeeds.canon_facts, ...extra.canon_facts] };
    writeLegacySeeds(db, bundle);
    db.run('INSERT INTO lore_embeddings VALUES (?, ?, ?, ?, ?)', npcId, 'old', 1, 'old-hash', new Uint8Array(4));
    const legacy = db.all('SELECT id AS entry_id, content_secret AS body, secret_gate AS gate_json FROM lore_entries WHERE content_secret IS NOT NULL ORDER BY id');
    expect(legacy.length).toBeGreaterThan(1);
    const oldFts = db.all('SELECT rowid FROM lore_fts WHERE lore_fts MATCH ?', literal('玲珑塔'));
    const kept = Object.fromEntries(['lore_keys', 'lore_relations', 'canon_facts', 'lore_embeddings']
      .map((table) => [table, db.all('SELECT * FROM ' + table)]));
    expect(migrateWorldMaster(db)).toEqual({ schemaVersion: 3, loreRevision: 7 });
    expect(db.all('SELECT entry_id, body, gate_json FROM lore_secrets ORDER BY entry_id')).toEqual(legacy);
    expect(db.all('SELECT rowid FROM lore_fts WHERE lore_fts MATCH ?', literal('玲珑塔'))).toEqual(oldFts);
    for (const [table, old] of Object.entries(kept)) expect(db.all('SELECT * FROM ' + table)).toEqual(old);
    expect(db.get(`SELECT count(*) AS n FROM lore_entries WHERE public_tokens > 0 AND
      length(content_hash) = 64 AND source = 'seed' AND canon_id IS NULL`)?.n).toBe(bundle.entries.length);
    expect(db.all('PRAGMA foreign_key_check')).toEqual([]);
    expect(db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 });
    expect(publishSeedBundle(db, bundle, later)).toMatchObject({ changed: false, loreRevision: 7 });
    const cols = db.all("SELECT name FROM pragma_table_xinfo('lore_entries')").map(({ name }) => name);
    expect(cols).not.toEqual(expect.arrayContaining(['content_secret']));
    expect(cols).not.toEqual(expect.arrayContaining(['secret_gate']));
    expect(cols).not.toEqual(expect.arrayContaining(['secret_len']));
    const read = openWorldMasterReadonly(file);
    try {
      const view = new LoreIndex(read).view();
      const snap = makeSnap(view.revision);
      expect(view.unlockedSecret(npcId, snap, 'narrator')).toBeUndefined();
      expect(view.unlockedSecret(npcId, { ...snap, state: { ...snap.state, relations: [{ a: npcId, b: 'player', stage: 'jiaoxin' }] } }, 'narrator'))
        .toBe(legacy.find(({ entry_id }) => entry_id === npcId)?.body);
    } finally { read.close(); }
    expect(() => db.run('UPDATE lore_entries SET has_secret = 0 WHERE id = ?', npcId)).toThrow('has_secret is derived');
    db.run('DELETE FROM lore_secrets WHERE entry_id = ?', npcId);
    expect(db.get('SELECT has_secret FROM lore_entries WHERE id = ?', npcId)).toEqual({ has_secret: 0 });
  });
});

it('previews read-only and atomically replaces a closed world on rebuild, while an open WAL retains the original', () => {
  const temp = tempDirectory();
  try {
    const file = join(temp.path, 'world_master.db');
    expect(runCanonImport(file, { dryRun: true })).toMatchObject({ added: 262, batchId: null, dryRun: true });
    expect(readdirSync(temp.path)).toEqual([]);
    const first = runCanonImport(file, { rebuild: true });
    const base = sha256(readFileSync(file));
    expect(runCanonImport(file, { dryRun: true })).toMatchObject({ added: 0, unchanged: 262, dryRun: true });
    expect(sha256(readFileSync(file))).toBe(base);
    expect(readdirSync(temp.path)).toEqual(['world_master.db']);
    const reader = openWorldMasterReadonly(file);
    try {
      expect(() => runCanonImport(file, { rebuild: true })).toThrow(/database is in use|original database was not replaced/u);
      expect(readLoreRevision(reader)).toBe(first.loreRevisionAfter);
    } finally { reader.close(); }
    // Checkpoint and close the old SQLite connection to release its WAL files on Windows.
    const old = openWritableDb(file);
    try { expect(old.get('PRAGMA wal_checkpoint(TRUNCATE)')?.busy).toBe(0); } finally { old.close(); }
    const second = runCanonImport(file, { rebuild: true });
    expect(second).toMatchObject({ entries: 262, rebuilt: true, loreRevisionAfter: first.loreRevisionAfter + 1 });
    expect(sha256(readFileSync(file))).not.toBe(base);
    expect(readdirSync(temp.path)).toEqual(['world_master.db']);
  } finally { temp.cleanup(); }
});

it('does not partially publish a failed transaction', () => {
  writable((db) => {
    migrateWorldMaster(db);
    const bad = syntheticEntry(2, '这句指向不存在的目标。[[ref:WY-V01-COS-11111]]', '', 'COS', ['WY-V01-COS-11111']);
    expect(() => publishCanonSource(db, synthetic([syntheticEntry(1, '正常词条的表层段落。', ''), bad]), mapping, scopeTree, stamp))
      .toThrow(/FOREIGN KEY/u);
    expect(readLoreRevision(db)).toBe(0);
    for (const table of ['lore_entries', 'lore_secrets', 'lore_fts', 'scopes', 'canon_imports', 'canon_refs']) {
      expect(db.get('SELECT count(*) AS n FROM ' + table)?.n).toBe(0);
    }
  });
});

function syntheticVolume(dir: string, size: number) {
  const file = '01_benchmark.md';
  const chunks: string[] = ['# 合成卷册'];
  const entries: CanonSourceEntry['index'][] = [];
  let line = 2;
  for (let i = 0; i < size; i++) {
    const e = syntheticEntry(i + 1, '合成公开词条第' + (i + 1) + '号。每份语料都可以以名查阅。'
      + (i % 10 === 0 ? '潮汐索引珠。' : ''), '全库共用识别名和「独立暗签' + (i + 1) + '」。');
    const raw = [
      '### ' + e.index.title + ' {#' + e.index.id + '}',
      '> **词条元数据** | `ID`: `' + e.index.id + '` | `归属`: `' + e.index.belonging
        + '` | `类别`: `' + e.index.category_label + '` | `表里结构`: `双层对照`',
      ...e.sections.flatMap(({ text, heading }) => ['#### ' + heading, text]),
    ];
    chunks.push(raw.join('\n'));
    entries.push({ ...e.index, file, line_start: line, line_end: line + raw.length - 1, entry_sha256: sha256(raw.join('\n')) });
    line += raw.length;
  }
  const raw = chunks.join('\n');
  writeFileSync(join(dir, file), raw, 'utf8');
  writeFileSync(join(dir, 'canon_index.json'), JSON.stringify({
    schema_version: '1.0.0', mode: 'full', complete: true, canon_plan_sha256: source.planSha256, entries,
    volume_stats: [{ volume: 1, file, sha256: sha256(raw), present: true }], slot_registry: {},
  }));
}

it('parses and imports 10,000 synthetic canon entries in under 60s and recalls at p95 under 20ms', { timeout: 90_000 }, async () => {
  const temp = tempDirectory();
  try {
    const dir = join(temp.path, 'synthetic');
    mkdirSync(dir);
    const size = 10_000;
    syntheticVolume(dir, size);
    const file = join(temp.path, 'world_master.db');
    const start = performance.now();
    const writer = openWritableDb(file);
    try {
      migrateWorldMaster(writer);
      const parsed = parseCanonSource(dir);
      const r = publishCanonSource(writer, parsed, mapping, scopeTree, stamp);
      expect(r).toMatchObject({ entries: size, added: size, secretEntries: size, loreRevisionAfter: 1 });
    } finally { writer.close(); }
    const elapsed = performance.now() - start;
    const reader = openWorldMasterReadonly(file);
    try {
      const index = new LoreIndex(reader);
      const view = index.view();
      const snap = makeSnap(index.revision);
      const requests = ['雾灯谱签1723', '潮汐索引珠', '雾灯谱签9987', '合成公开词条第7303号'].map((text) => makeReq(snap, text));
      for (const req of requests) expect((await activate(req, snap, view)).ranked.length).toBeGreaterThan(0);
      for (let i = 0; i < 30; i++) await activate(requests[i % requests.length]!, snap, view);
      const samples: number[] = [];
      for (let i = 0; i < 240; i++) {
        const then = performance.now();
        await activate(requests[i % requests.length]!, snap, view);
        samples.push(performance.now() - then);
      }
      samples.sort((a, b) => a - b);
      const p95 = samples[Math.ceil(samples.length * 0.95) - 1]!;
      console.info('[C2 canon benchmark] %d rows, parse+import=%sms, recall p95=%sms (no vectors)', size, elapsed.toFixed(1), p95.toFixed(3));
      expect(elapsed).toBeLessThan(60_000);
      expect(p95).toBeLessThan(20);
    } finally { reader.close(); }
  } finally { temp.cleanup(); }
});
