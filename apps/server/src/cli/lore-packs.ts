import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { ParseArgsConfig } from 'node:util';
import { BatchCodeSchema, LORE_PACK_BATCHES, MilestoneSchema } from '@wuyu/shared';
import {
  buildPackIndex, DEFAULT_PACK_ROOT, mergeBatch, PackDataError, PackValidationInputError, readPackIndexInput,
  readPackSources, validatePacks,
} from '../domain/lore/repository.ts';
import type { BatchAudit, Gate, PackValidationReady, ValidateFiles, ValidateReport } from '../domain/lore/repository.ts';
import { print, runCommand, UsageError } from './index.ts';
import { appendAudits, formatValidationReport, smokePacks, upstreamCache, validationExitCode } from './lore-packs/index.ts';

const mergeUsage = 'Usage: pnpm lore:merge --batch Bxx [--check] [--sync-meta]';
const indexUsage = 'Usage: pnpm lore:index [--check]';
const validateUsage = 'Usage: pnpm lore:validate (--shard <path> | --batch Bxx | --all)'
  + ' [--milestone M1..M4] [--gates 1-6] [--write-audit] [--json]';
const checkFlag = { check: { type: 'boolean' } } as const;

function flags<T extends NonNullable<ParseArgsConfig['options']>>(args: string[], options: T, usage: string) {
  try {
    const { values, tokens } = parseArgs({ args, options, tokens: true, allowPositionals: false });
    const names = tokens.flatMap((token) => token.kind === 'option' ? [token.name] : []);
    if (new Set(names).size !== names.length) throw new UsageError(usage);
    return values;
  } catch { throw new UsageError(usage); }
}

function writeAtomic(file: string, contents: string) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  const handle = openSync(tmp, 'wx');
  try {
    try {
      writeFileSync(handle, contents, 'utf8');
      fsyncSync(handle);
    } finally { closeSync(handle); }
    renameSync(tmp, file);
  } finally { rmSync(tmp, { force: true }); }
}

function fileMatches(file: string, contents: string): boolean {
  try { return readFileSync(file).equals(Buffer.from(contents, 'utf8')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

function parseGates(value: string | undefined): Gate[] | undefined {
  if (value === undefined) return;
  if (!/^[1-6](?:-[1-6])?(?:,[1-6](?:-[1-6])?)*$/u.test(value)) throw new UsageError(validateUsage);
  const selected = new Set<Gate>();
  for (const range of value.split(',')) {
    const [from, to = from] = range.split('-').map(Number);
    if (from === undefined || to === undefined || from > to) throw new UsageError(validateUsage);
    for (let gate = from; gate <= to; gate++) selected.add(gate as Gate);
  }
  return [...selected].sort((a, b) => a - b);
}

type FinishValidation = (report: ValidateReport, ready: PackValidationReady | undefined, appendAudit: () => void) => void;
function loreCommand([command, ...tail]: string[], files: ValidateFiles, finish?: FinishValidation) {
  const args = tail[0] === '--' ? tail.slice(1) : tail;
  const packRoot = files.packRoot ?? DEFAULT_PACK_ROOT;
  try {
    if (command === 'merge') {
      const options = flags(args, { ...checkFlag, batch: { type: 'string' }, 'sync-meta': { type: 'boolean' } } as const, mergeUsage);
      if (!BatchCodeSchema.safeParse(options.batch).success) throw new UsageError(mergeUsage);
      const batch = (files.registry ?? LORE_PACK_BATCHES).find(({ code }) => code === options.batch);
      if (!batch) throw new UsageError('Batch is not in the registry. ' + mergeUsage);
      const sources = readPackSources(batch, packRoot);
      const merged = mergeBatch(sources, { syncMeta: options['sync-meta'] === true });
      const bundleFile = join(sources.directory, 'bundle.json');
      if (options.check) {
        if (!fileMatches(bundleFile, merged.bundleJson) || merged.syncedMetaJson !== null) {
          throw new PackDataError('merge.drift', batch.code + ' bundle or requested machine fields need to be refreshed');
        }
      } else {
        writeAtomic(bundleFile, merged.bundleJson);
        if (merged.syncedMetaJson !== null) writeAtomic(join(sources.directory, 'pack-meta.json'), merged.syncedMetaJson);
      }
      return { ok: true, check: options.check === true, batch: batch.code, entries: merged.bundle.entries.length,
        shards: sources.shards.length, bundle_sha256: merged.bundleSha256 };
    }
    if (command === 'index') {
      const options = flags(args, checkFlag, indexUsage);
      const index = buildPackIndex(readPackIndexInput(files));
      const directory = join(packRoot, '_index');
      const outputs = Object.entries(index.files);
      if (options.check) {
        const stale = outputs.filter(([name, contents]) => !fileMatches(join(directory, name), contents)).map(([name]) => name);
        if (stale.length) throw new PackDataError('index.drift', 'Run lore:index to refresh ' + stale.join(', '));
      } else {
        mkdirSync(directory, { recursive: true });
        for (const [name, contents] of outputs) writeAtomic(join(directory, name), contents);
      }
      return { ok: true, check: options.check === true, entries: index.upstreamIds.entries.length,
        batches: index.upstreamIds.batches.length, slots: index.slotProgress.total, bound: index.slotProgress.bound,
        masked_directions: index.slotProgress.slots.filter(({ direction_masked }) => direction_masked).length };
    }
    if (command === 'validate') {
      const options = flags(args, {
        shard: { type: 'string' }, batch: { type: 'string' }, all: { type: 'boolean' },
        milestone: { type: 'string' }, gates: { type: 'string' }, 'write-audit': { type: 'boolean' }, json: { type: 'boolean' },
      } as const, validateUsage);
      const milestone = MilestoneSchema.safeParse(options.milestone);
      if ([options.shard, options.batch, options.all].filter((value) => value !== undefined).length !== 1
        || options.shard === '' || (options.batch !== undefined && !BatchCodeSchema.safeParse(options.batch).success)
        || options.milestone !== undefined && !milestone.success) {
        throw new UsageError(validateUsage);
      }
      let audits: readonly BatchAudit[] = [];
      let ready: PackValidationReady | undefined;
      const gates = parseGates(options.gates);
      const report = validatePacks({
        ...files, shard: options.shard, batch: options.batch, gates,
        milestone: milestone.success ? milestone.data : undefined,
        ...(finish && options.shard && files.packRoot === undefined ? { upstreamCache } : {}),
        ...(options['write-audit'] ? { onAudit: (sections: readonly BatchAudit[]) => { audits = sections; } } : {}),
        ...(finish && (gates === undefined || gates.includes(6)) ? { onReady: (input: PackValidationReady) => { ready = input; } } : {}),
      });
      const audit = () => { if (options['write-audit']) appendAudits(report, audits); };
      if (finish) finish(report, ready, audit);
      else audit();
      return report;
    }
    throw new UsageError([mergeUsage, indexUsage, validateUsage].join('\n'));
  } catch (error) {
    if (error instanceof PackValidationInputError) throw new UsageError(error.message);
    const io = error as NodeJS.ErrnoException;
    if (io.syscall && io.code) throw new UsageError('Local file IO failed (' + io.code + '). Check the pack or canon paths.');
    throw error;
  }
}

/** Keep the synchronous merge/index and gate 1–5 entry used by existing callers. */
export function runLorePacks(args: string[], files: ValidateFiles = {}) {
  return loreCommand(args, files);
}

/** Public command path. Gate 6 uses the same asynchronous context assembly as the game. */
export async function runLorePacksCli(args: string[], files: ValidateFiles = {}) {
  let completion: Promise<void> | undefined;
  const result = loreCommand(args, files, (report, ready, audit) => {
    completion = (async () => {
      const row = report.gates.find(({ gate }) => gate === 6);
      if (row) {
        if (ready) {
          const start = performance.now();
          const result = await smokePacks(ready, report.mode, files);
          row.ms = Number((performance.now() - start).toFixed(3));
          row.ok = !result.issues.some(({ severity }) => severity === 'error');
          delete row.skipped;
          report.ok &&= row.ok;
          report.issues.push(...result.issues);
          if (result.fts_p95_ms !== undefined) report.stats.fts_p95_ms = result.fts_p95_ms;
        } else {
          row.skipped = report.issues.some(({ code }) => code === 'upstream_invalid') ? 'upstream_invalid' : 'prerequisites_failed';
        }
      }
      audit();
    })();
  });
  try { await completion; }
  catch (error) {
    const io = error as NodeJS.ErrnoException;
    if (io.syscall && io.code) throw new UsageError('Local file IO failed (' + io.code + '). Check the sandbox or audit paths.');
    throw error;
  }
  return result;
}

if (import.meta.main) {
  runCommand(async (args) => {
    const result = await runLorePacksCli(args);
    if ('gates' in result) {
      if (args.includes('--json')) print(result);
      else process.stdout.write(formatValidationReport(result));
      process.exitCode = validationExitCode(result);
    } else print(result);
  }, (error) => error instanceof PackDataError ? error.message : 'Lore pack command failed. Check the local input files.');
}
