import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { composeWorld, runCanonImport, runWorldBuild, validatePacks } from '../apps/server/src/domain/lore/repository.ts';
import type { ComposeInput } from '../apps/server/src/domain/lore/repository.ts';
import { applyCanon, planCanon } from '../apps/server/src/domain/lore/write/canon-import.ts';
import { draftCanon, extractLeakTerms } from '../apps/server/src/domain/lore/write/canon-mapping.ts';
import { stagePackSideEffects } from '../apps/server/src/domain/lore/write/compose-world.ts';
import { stageSeedBundle } from '../apps/server/src/domain/lore/write/publish-seed.ts';
import { migrateWorldMaster, openWritableDb } from '../apps/server/src/infra/db/index.ts';
import { openReadonlyDb, readLoreRevision } from '../apps/server/src/infra/db/read/index.ts';
import type { ReadonlyDb } from '../apps/server/src/infra/db/read/index.ts';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import { bundle, lab, makeEntry, privateFront, readCanonSlots, shard } from './fixtures/lore-packs/validation.ts';
import { later, stamp, tempDirectory } from './helpers.ts';

const assemblies = (f: ReturnType<typeof lab>): ComposeInput => {
  let input: ComposeInput | undefined;
  const report = validatePacks({ ...f.files, gates: [1, 2, 3, 4, 5], onReady: ({ canon, mapping, rules, packs }) => {
    input = { canon, mapping, rules, packs: packs(), legacySeeds: null };
  } });
  expect(report.issues.filter(({ severity }) => severity === 'error')).toEqual([]);
  expect(input).toBeDefined();
  return input!;
};
const read = <T>(file: string, run: (db: ReadonlyDb) => T) => {
  // These checks inspect only closed, checkpointed files and must not leave WAL sidecars before rebuild.
  const db = openReadonlyDb(pathToFileURL(file).href + '?mode=ro&immutable=1');
  try { return run(db); } finally { db.close(); }
};
const n = (db: ReadonlyDb, from: string) => db.get('SELECT count(*) AS n FROM ' + from)?.n;
const b07Slot = Object.entries(readCanonSlots()).find(([, ref]) => ref === 'WY-V07-GEO-003')!;

it('builds only 262 canon entries with no packs and preserves the legacy-default library contract', () => {
  const temp = tempDirectory();
  try {
    const file = join(temp.path, 'world.db');
    const options = { packRoot: join(temp.path, 'empty-packs') };
    mkdirSync(options.packRoot);
    expect(runWorldBuild(file, options)).toMatchObject({ entries: 262, packs: 0, pack_entries: 0,
      loreRevisionBefore: 0, loreRevisionAfter: 1, location_city_entries: 0, warnings: ['no_location_city_entries'] });
    read(file, (db) => {
      expect(n(db, 'lore_entries')).toBe(262);
      expect(n(db, 'lore_pack_entries')).toBe(0);
    });
    expect(runCanonImport(file, { ...options, rebuild: true })).toMatchObject({ entries: 262,
      loreRevisionBefore: 1, loreRevisionAfter: 2, warnings: [] });
    read(file, (db) => expect(n(db, "lore_entries WHERE source = 'seed'")).toBe(37));
    expect(runCanonImport(file, { rebuild: true, seeds: 'none' }).location_city_entries).toBe(0);
  } finally { temp.cleanup(); }
});

it('publishes pack provenance, public scopes, slot bindings and pack-only leak terms in a single revision', () => {
  const f = lab();
  try {
    const file = join(f.path, 'world.db');
    const loc = makeEntry('B07', 1, { location_id: 'wy-v07-geo-002', content_secret: '独享夹具密签只在私稿，**隐蔽压测玉简**。', secret_gate: privateFront });
    const sect = makeEntry('B11', 1, { region: 'dongcang', id: 'sect.dongcang.sample_1', location_id: loc.id });
    const member = { scope_id: 'location:' + loc.id, lore_id: sect.id, role: 'history' as const };
    f.single('B07', loc, {
      leak_terms_guard: [{ entry_id: loc.id, terms: ['独享夹具密签'] }],
      slot_bindings: [{ entry_id: loc.id, fills_slot: b07Slot[0], canon_ref: b07Slot[1] }],
    });
    const sidecar = f.single('B11', sect, { scope_members: [member] });
    expect(runWorldBuild(file, f.files)).toMatchObject({ loreRevisionBefore: 0, loreRevisionAfter: 1,
      packs: 2, pack_entries: 2, location_city_entries: 1, warnings: [] });
    const check = (db: ReadonlyDb) => {
      expect(n(db, 'lore_entries')).toBe(264);
      expect(db.all('SELECT entry_id, batch_code, shard_no, milestone FROM lore_pack_entries ORDER BY batch_code')).toEqual([
        { entry_id: loc.id, batch_code: 'B07', shard_no: 1, milestone: 'M1' },
        { entry_id: sect.id, batch_code: 'B11', shard_no: 1, milestone: 'M1' },
      ]);
      expect(db.get('SELECT * FROM pack_scope_members')).toEqual({ ...member, batch_code: 'B11' });
      expect(db.get('SELECT * FROM scope_members WHERE scope_id = ? AND lore_id = ? AND role = ?', member.scope_id, sect.id, member.role))
        .toEqual(member);
      expect(db.get('SELECT level, parent FROM scopes WHERE id = ?', 'faction:' + sect.id)).toEqual({ level: 2, parent: 'region:dongcang' });
      expect(db.get('SELECT status, filled_by FROM canon_slots WHERE slot_id = ?', b07Slot[0])).toEqual({ status: 'filled', filled_by: loc.id });
      expect(n(db, "canon_slots WHERE status = 'open' AND filled_by IS NULL")).toBe(261);
      expect(db.get('SELECT leak_terms FROM lore_secrets WHERE entry_id = ?', loc.id)?.leak_terms)
        .toBe(JSON.stringify(['独享夹具密签', '隐蔽压测玉简']));
    };
    read(file, check);
    expect(runCanonImport(file, { ...f.files, reportPackStatus: true })).toMatchObject({ packs_stale: false, loreRevisionAfter: 1 });
    // Change a disk sidecar after the build, but do not modify or delete its published member in an incremental import.
    f.single('B11', sect);
    expect(readFileSync(sidecar.metaPath, 'utf8')).not.toContain('"scope_members"');
    expect(runCanonImport(file, { ...f.files, reportPackStatus: true })).toMatchObject({ packs_stale: true, loreRevisionAfter: 1 });
    read(file, check);
    expect(runWorldBuild(file, { ...f.files, seeds: 'legacy' })).toMatchObject({ packs: 2, pack_entries: 2, loreRevisionAfter: 2 });
    read(file, (db) => expect(n(db, "lore_entries WHERE source = 'seed'")).toBe(39));
  } finally { f.cleanup(); }
});

it('keeps canon leak words even when pack public prose repeats them, and clears removed slot bindings', () => {
  const f = lab();
  const db = openWritableDb(':memory:');
  try {
    const entry = makeEntry('B07', 4);
    const binding = { entry_id: entry.id, fills_slot: b07Slot[0], canon_ref: b07Slot[1] };
    f.single('B01', makeEntry('B01', 4));
    f.single('B07', entry, { slot_bindings: [binding] });
    const input = assemblies(f);
    const [id, [term]] = [...extractLeakTerms(draftCanon(input.canon, input.mapping).entries, [])][0]!;
    // Deliberately bypass Gate 4 to exercise the separate canon corpus defense in the transaction itself.
    const otherPack = input.packs[0]!;
    const locPack = input.packs[1]!;
    const publicTerm = '另一批公开的测试签';
    const deny = input.mapping.leakTerms.deny[0]!;
    const guards = Array.from({ length: 12 }, (_, i) => '夹具守词' + (101 + i));
    otherPack.bundle.entries[0]!.content_core += publicTerm;
    const local = locPack.bundle.entries[0]!;
    local.content_core += '\n' + term;
    local.content_secret = [publicTerm, deny, ...guards, '**夹具自动密签**'].join('、');
    local.secret_gate = { flags: ['test.private'], profiles: ['narrator'] };
    locPack.meta.leak_terms_guard = [{ entry_id: local.id, terms: ['样本中没有的词', publicTerm, deny, ...guards] }];
    migrateWorldMaster(db);
    expect(composeWorld(db, input, stamp)).toMatchObject({ loreRevisionBefore: 0, loreRevisionAfter: 1 });
    const leakTerms = () => JSON.parse(String(db.get('SELECT leak_terms FROM lore_secrets WHERE entry_id = ?', id)?.leak_terms));
    expect(leakTerms().includes(term)).toBe(true);
    expect(db.get('SELECT leak_terms FROM lore_secrets WHERE entry_id = ?', local.id)?.leak_terms).toBe(JSON.stringify(guards));
    expect(composeWorld(db, input, later)).toMatchObject({ loreRevisionBefore: 1, loreRevisionAfter: 1, batchId: null });
    locPack.meta.slot_bindings = [];
    expect(composeWorld(db, input, later)).toMatchObject({ loreRevisionBefore: 1, loreRevisionAfter: 2 });
    expect(db.get('SELECT status, filled_by FROM canon_slots WHERE slot_id = ?', binding.fills_slot)).toEqual({ status: 'open', filled_by: null });
    expect(leakTerms().includes(term)).toBe(true);
  } finally { db.close(); f.cleanup(); }
});

it('requires an active transaction for the stage API and rolls back everything on a deferred FK failure', () => {
  const f = lab();
  const db = openWritableDb(':memory:');
  try {
    f.single('B07', makeEntry('B07', 4));
    const input = assemblies(f);
    const draft = draftCanon(input.canon, input.mapping);
    migrateWorldMaster(db);
    expect(() => stageSeedBundle(db, input.packs[0]!.bundle, stamp)).toThrow(/active transaction/u);
    expect(() => stagePackSideEffects(db, input.packs, stamp)).toThrow(/active transaction/u);
    expect(() => planCanon(db, input.canon, draft, input.rules)).toThrow(/active transaction/u);
    const plan = db.transaction(() => planCanon(db, input.canon, draft, input.rules));
    expect(() => applyCanon(db, plan, stamp)).toThrow(/active transaction/u);
    input.packs[0]!.bundle.entries[0]!.location_id = 'loc.dongcang.missing';
    expect(() => composeWorld(db, input, stamp)).toThrow(/FOREIGN KEY/u);
    expect(readLoreRevision(db)).toBe(0);
    for (const table of ['lore_entries', 'lore_secrets', 'lore_packs', 'lore_pack_entries', 'pack_scope_members', 'canon_slots', 'scopes', 'canon_imports']) {
      expect(db.get('SELECT count(*) AS n FROM ' + table)?.n).toBe(0);
    }
  } finally { db.close(); f.cleanup(); }
});

it('refuses a failing pack before opening the target world and leaves its bytes unchanged', () => {
  const f = lab();
  try {
    const file = join(f.path, 'world.db');
    runWorldBuild(file, f.files);
    const bytes = readFileSync(file);
    f.build('B07', [shard(1, 'M1', bundle([makeEntry('B07', 1, { location_id: 'loc.dongcang.missing' })]))]);
    expect(() => runWorldBuild(file, f.files)).toThrow(/G2.dangling/u);
    expect(readFileSync(file).equals(bytes)).toBe(true);
    expect(readdirSync(f.path).sort()).toEqual(['B07_location_city', 'world.db']);
  } finally { f.cleanup(); }
});

it('connects the real CLI flags and keeps a dry-run rebuild off disk', () => {
  const temp = tempDirectory();
  try {
    const cli = join(WORKSPACE_ROOT, 'apps/server/src/cli/canon-import.ts');
    const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: WORKSPACE_ROOT,
      env: { ...process.env, WUYU_DATA_DIR: temp.path }, encoding: 'utf8', windowsHide: true, timeout: 120_000 });
    const build = run('build');
    expect(build.status, build.stderr).toBe(0);
    const file = join(temp.path, 'world_master.db');
    const cityCount = read(file, (db) => n(db, "lore_entries WHERE category = 'location_city' AND status = 'canon'"));
    const warnings = cityCount === 0 ? ['no_location_city_entries'] : [];
    expect(JSON.parse(build.stdout)).toMatchObject({ location_city_entries: cityCount, warnings });
    const bytes = readFileSync(file);
    const preview = run('import', '--dry-run', '--rebuild', '--legacy-seeds');
    expect(preview.status, preview.stderr).toBe(0);
    expect(JSON.parse(preview.stdout)).toMatchObject({ dryRun: true, rebuilt: false, warnings: [] });
    expect(readFileSync(file).equals(bytes)).toBe(true);
    expect(readdirSync(temp.path)).toEqual(['world_master.db']);
    expect(run('build', '--dry-run').status).toBe(2);
    expect(run('import', '--legacy-seeds', '--legacy-seeds').status).toBe(2);
  } finally { temp.cleanup(); }
}, 240_000); // Both build and dry-run compose the real workspace packs.
