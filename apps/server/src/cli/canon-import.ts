import { CanonImportError, PackValidationInputError, runCanonImport, runWorldBuild } from '../domain/lore/repository.ts';
import { worldMasterPath } from '../infra/paths/index.ts';
import { print, runCommand, UsageError } from './index.ts';

export function runCanonCommand([command, ...tail]: string[], file = worldMasterPath()) {
  const args = tail[0] === '--' ? tail.slice(1) : tail;
  const usage = command === 'build' ? 'Usage: pnpm world:build [--legacy-seeds]'
    : 'Usage: pnpm canon:import [--dry-run] [--rebuild] [--legacy-seeds]';
  const allowed = command === 'build' ? ['--legacy-seeds'] : ['--dry-run', '--rebuild', '--legacy-seeds'];
  if (command !== 'build' && command !== 'import' || new Set(args).size !== args.length || args.some((arg) => !allowed.includes(arg))) {
    throw new UsageError(usage);
  }
  const seeds = args.includes('--legacy-seeds') ? 'legacy' : 'none';
  try {
    if (command === 'build' || args.includes('--rebuild')) return runWorldBuild(file, { seeds, dryRun: args.includes('--dry-run') });
    return runCanonImport(file, { dryRun: args.includes('--dry-run'), seeds, packs: 'none', reportPackStatus: true });
  } catch (error) {
    if (error instanceof PackValidationInputError) throw new UsageError(error.message);
    const io = error as NodeJS.ErrnoException;
    if (io.syscall && io.code) throw new UsageError('Local file IO failed (' + io.code + '). Check the world and input paths.');
    throw error;
  }
}

if (import.meta.main) runCommand((args) => {
  const report = runCanonCommand(args);
  print(report);
  if ('packs_stale' in report && report.packs_stale) process.stderr.write('词条包已有变化，请运行 pnpm world:build 刷新世界库。\n');
}, (error) => error instanceof CanonImportError ? error.message : undefined);
