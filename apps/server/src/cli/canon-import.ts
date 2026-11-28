import { CanonImportError, runCanonImport } from '../domain/lore/repository.ts';
import { worldMasterPath } from '../infra/paths/index.ts';
import { print, runCommand, UsageError } from './index.ts';

runCommand((raw) => {
  const [command, ...tail] = raw;
  const args = tail[0] === '--' ? tail.slice(1) : tail;
  if (command === 'build' && args.length === 0) {
    print(runCanonImport(worldMasterPath(), { rebuild: true }));
  } else if (command === 'import' && new Set(args).size === args.length
    && args.every((arg) => arg === '--dry-run' || arg === '--rebuild')) {
    print(runCanonImport(worldMasterPath(), { dryRun: args.includes('--dry-run'), rebuild: args.includes('--rebuild') }));
  } else throw new UsageError(command === 'build' ? 'Usage: pnpm world:build' : 'Usage: pnpm canon:import [--dry-run] [--rebuild]');
}, (error) => error instanceof CanonImportError ? error.message : undefined);
