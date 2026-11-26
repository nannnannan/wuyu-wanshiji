import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { seedWorldMaster, SeedError } from '../domain/lore/repository.ts';
import { DEFAULT_SEED_FILE, WORKSPACE_ROOT, resolveDataDirectory, worldMasterPath } from '../infra/paths/index.ts';
import { print, runCommand, UsageError } from './index.ts';

function seed(args: string[]): void {
  if (args.length > 1) throw new UsageError('Usage: pnpm seed [bundle.json]');
  const source = args[0] === undefined ? DEFAULT_SEED_FILE : resolve(WORKSPACE_ROOT, args[0]);
  let text: string;
  try {
    text = readFileSync(source, 'utf8');
  } catch {
    throw new SeedError('Could not read the seed bundle');
  }
  let input: unknown;
  try {
    input = JSON.parse(text.replace(/^\uFEFF/u, '')) as unknown;
  } catch {
    throw new SeedError('Invalid seed bundle JSON');
  }
  const dataDirectory = resolveDataDirectory();
  mkdirSync(dataDirectory, { recursive: true });
  print(seedWorldMaster(worldMasterPath(dataDirectory), input));
}

runCommand(seed, (error) => {
  if (error instanceof SeedError) return error.message;
  if (error instanceof Error) {
    if (error.message === 'canonical functional fact conflict') return 'Canonical functional fact conflict';
    if (error.message === 'FOREIGN KEY constraint failed') return 'Seed contains an unresolved reference';
  }
  return undefined;
});
