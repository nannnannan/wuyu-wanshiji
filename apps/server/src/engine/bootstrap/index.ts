import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { seedWorldMaster } from '../../domain/lore/repository.ts';
import { openWorldMasterReadonly } from '../../infra/db/read/index.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import { DEFAULT_SEED_FILE, worldMasterPath } from '../../infra/paths/index.ts';

/** Seed only a missing world master. The caller must close the returned read-only connection. */
export function openOrSeedWorldMaster(dataDirectory: string): ReadonlyDb {
  const file = worldMasterPath(dataDirectory);
  if (!existsSync(file)) {
    mkdirSync(dataDirectory, { recursive: true });
    seedWorldMaster(file, JSON.parse(readFileSync(DEFAULT_SEED_FILE, 'utf8').replace(/^\uFEFF/u, '')) as unknown);
  }
  return openWorldMasterReadonly(file);
}
