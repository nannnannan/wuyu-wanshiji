import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LORE_PACK_BATCHES } from '@wuyu/shared';
import { migrateWorldMaster, openWritableDb } from '../../../infra/db/index.ts';
import type { Db } from '../../../infra/db/index.ts';
import { openReadonlyDb, readDatabaseVersion, readLoreRevision } from '../../../infra/db/read/index.ts';
import type { DbReader } from '../../../infra/db/read/index.ts';
import { DEFAULT_SEED_FILE } from '../../../infra/paths/index.ts';
import { DEFAULT_PACK_ROOT } from '../packs/load.ts';
import { validatePacks } from '../packs/validate.ts';
import type { PackValidationReady, ValidateFiles } from '../packs/validate.ts';
import { discoverValidationPacks } from '../packs/validation-input.ts';
import { draftCanon, readCanonMapping } from './canon-mapping.ts';
import { CanonImportError, loadCanonSource, sha256 } from './canon-source.ts';
import { previewCanon, publishCanonSource } from './canon-stages.ts';
import type { CanonImportReport } from './canon-stages.ts';
import { composeWorld } from './compose-world.ts';
import type { ComposeInput, ComposeReport } from './compose-world.ts';
import { archiveWorldEmbeddingsToCache, readCachedEmbeddingMeta, rehydrateWorldEmbeddings } from './embed-world.ts';
import type { PriorEmbeddingMeta } from './embed-world.ts';
import { parseSeedBundle } from './publish-seed.ts';
import { readScopeTree } from './scope-tree.ts';

export { CanonImportError } from './canon-source.ts';
export { applyCanon, planCanon, publishCanonSource } from './canon-stages.ts';
export type { CanonImportReport, CanonPlanOptions } from './canon-stages.ts';

export interface CanonImportOptions extends Omit<ValidateFiles, 'canonDirectory' | 'upstreamIndexFile'> {
  directory?: string;
  mappingFile?: string;
  scopeTreeFile?: string;
  dryRun?: boolean;
  rebuild?: boolean;
  /** Only used when a database is rebuilt or created. Never reseed an incremental import. */
  seeds?: 'legacy' | 'none';
  packs?: 'none' | 'all';
  /** Compare disk manifests to stored pack hashes, without importing packs. */
  reportPackStatus?: boolean;
}
type ImportReport = CanonImportReport & { packs_stale?: boolean };

function assembleInput(options: CanonImportOptions): ComposeInput {
  const withSeeds = options.seeds !== 'none';
  if (options.packs === 'all') {
    let input: PackValidationReady | undefined;
    const report = validatePacks({ ...options, ...(options.directory === undefined ? {} : { canonDirectory: options.directory }),
      gates: [1, 2, 3, 4, 5],
      onReady: (value) => { input = value; } });
    if (!report.ok || !input) {
      const codes = [...new Set(report.issues.filter(({ severity }) => severity === 'error').map(({ code }) => code))];
      throw new CanonImportError('Pack validation failed at gates 1–5 (' + codes.join(', ') + '). World database was not changed.');
    }
    return { canon: input.canon, mapping: input.mapping, rules: input.rules,
      legacySeeds: withSeeds ? input.legacySeeds : null, packs: input.packs() };
  }
  return { canon: loadCanonSource(options.directory), mapping: readCanonMapping(options.mappingFile),
    rules: readScopeTree(options.scopeTreeFile), packs: [], legacySeeds: withSeeds ? parseSeedBundle(JSON.parse(
      readFileSync(options.legacySeedFile ?? DEFAULT_SEED_FILE, 'utf8').replace(/^\uFEFF/u, ''),
    )) : null };
}

function withImportLock<T>(file: string, action: () => T): T {
  mkdirSync(dirname(file), { recursive: true });
  const lock = file + '.canon-import.lock';
  let fd: number;
  try { fd = openSync(lock, 'wx'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new CanonImportError('Another world import/build is running');
    throw error;
  }
  try { return action(); }
  finally { closeSync(fd); rmSync(lock); }
}

const sidecars = (file: string) => ['-wal', '-shm'].some((suffix) => existsSync(file + suffix));
// A read-only SQLite connection can still create WAL/SHM files on Windows. Immutable is for closed, checkpointed files only.
const readCheckpointed = (file: string) => openReadonlyDb(pathToFileURL(resolve(file)).href + '?mode=ro&immutable=1');
const revisionOf = (db: DbReader | undefined) => db && readDatabaseVersion(db, 'world') > 0 ? readLoreRevision(db) : 0;

function stageBuild(db: Db, input: ComposeInput, at: string, prior: number) {
  migrateWorldMaster(db);
  // The candidate inherits the previous revision but is never visible to readers until rename.
  if (prior) db.run("UPDATE meta SET value = ? WHERE key = 'lore_revision'", String(prior));
  return composeWorld(db, input, at);
}

function rebuild(file: string, input: ComposeInput, at: string) {
  if (sidecars(file)) throw new CanonImportError('World database is in use or has an uncheckpointed WAL; close the server before rebuilding');
  const old = existsSync(file) ? readCheckpointed(file) : undefined;
  const cacheFile = join(dirname(file), 'cache', 'embeddings.sqlite');
  let revision: number;
  let prior: PriorEmbeddingMeta | undefined;
  try {
    if (old && readDatabaseVersion(old, 'world') > 0) {
      revision = readLoreRevision(old);
      prior = archiveWorldEmbeddingsToCache(old, cacheFile, at);
    } else {
      revision = 0;
      prior = readCachedEmbeddingMeta(cacheFile);
    }
  } finally { old?.close(); }
  const dir = mkdtempSync(join(dirname(file), '.world-build-'));
  const candidate = join(dir, 'world_master.db');
  try {
    const db = openWritableDb(candidate);
    let report;
    try {
      report = stageBuild(db, input, at, revision);
      if (prior) rehydrateWorldEmbeddings(db, cacheFile, prior);
      if (db.get('PRAGMA foreign_key_check') || db.get('PRAGMA quick_check')?.quick_check !== 'ok'
        || db.get('PRAGMA wal_checkpoint(TRUNCATE)')?.busy !== 0) {
        throw new CanonImportError('Staged world database failed its integrity/checkpoint check');
      }
    } finally { db.close(); }
    if (sidecars(file) || sidecars(candidate)) throw new CanonImportError('World files are busy; original database was not replaced');
    renameSync(candidate, file);
    return { ...report, rebuilt: true };
  } finally {
    for (const suffix of ['', '-wal', '-shm']) rmSync(candidate + suffix, { force: true });
    rmdirSync(dir);
  }
}

function packStatus(db: DbReader | undefined, options: CanonImportOptions): { packs_stale?: boolean } {
  if (!options.reportPackStatus && options.packs !== 'all') return {};
  const stored = db && readDatabaseVersion(db, 'world') >= 3
    ? db.all('SELECT batch_code, bundle_sha256, meta_sha256 FROM lore_packs ORDER BY batch_code') : [];
  try {
    const disk = discoverValidationPacks(options.packRoot ?? DEFAULT_PACK_ROOT, options.registry ?? LORE_PACK_BATCHES);
    const packs_stale = disk.length !== stored.length || disk.some(({ batch, directory }, i) => {
      const row = stored[i];
      return row?.batch_code !== batch.code || row.bundle_sha256 !== sha256(readFileSync(join(directory, 'bundle.json')))
        || row.meta_sha256 !== sha256(readFileSync(join(directory, 'pack-meta.json')));
    });
    return { packs_stale };
  } catch { return { packs_stale: true }; } // A missing or unreadable manifest does not block canon-only publication.
}

export function runCanonImport(file: string, options: CanonImportOptions & { rebuild: true }): ComposeReport;
export function runCanonImport(file: string, options?: CanonImportOptions): ImportReport;
export function runCanonImport(file: string, options: CanonImportOptions = {}): ImportReport {
  const fresh = options.rebuild === true || !existsSync(file);
  const at = new Date().toISOString();
  if (options.dryRun) {
    const hasWal = existsSync(file + '-wal');
    if (hasWal && !existsSync(file + '-shm')) {
      throw new CanonImportError('The world WAL has no shared index; checkpoint or close the world before previewing');
    }
    const db = existsSync(file) ? hasWal ? openReadonlyDb(file) : readCheckpointed(file) : undefined;
    try {
      if (fresh || !db) {
        const input = assembleInput(options);
        const candidate = openWritableDb(':memory:');
        try {
          const report = stageBuild(candidate, input, at, revisionOf(db));
          return { ...report, dryRun: true, batchId: null, ...(!options.rebuild ? packStatus(db, options) : {}) };
        } finally { candidate.close(); }
      }
      const source = loadCanonSource(options.directory);
      const draft = draftCanon(source, readCanonMapping(options.mappingFile));
      return { ...previewCanon(db, source, draft, readScopeTree(options.scopeTreeFile)), dryRun: true, ...packStatus(db, options) };
    } finally { db?.close(); }
  }
  // The formal pack build validates all its inputs before even taking the world lock.
  const compose = fresh ? assembleInput(options) : undefined;
  const source = compose?.canon ?? loadCanonSource(options.directory);
  const mapping = compose?.mapping ?? readCanonMapping(options.mappingFile);
  const rules = compose?.rules ?? readScopeTree(options.scopeTreeFile);
  return withImportLock(file, () => {
    if (options.rebuild || !existsSync(file)) {
      const input = compose ?? assembleInput(options);
      return { ...rebuild(file, input, at), ...(!options.rebuild && options.packs !== 'all' ? packStatus(undefined, options) : {}) };
    }
    const db = openWritableDb(file);
    try {
      migrateWorldMaster(db);
      return { ...publishCanonSource(db, source, mapping, rules, at), ...packStatus(db, options) };
    } finally { db.close(); }
  });
}

export function runWorldBuild(file: string, options: Omit<CanonImportOptions, 'rebuild' | 'packs' | 'reportPackStatus'> = {}) {
  return runCanonImport(file, { ...options, rebuild: true, packs: 'all', seeds: options.seeds ?? 'none' });
}
