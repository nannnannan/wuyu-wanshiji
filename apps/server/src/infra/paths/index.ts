import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKSPACE_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
export const DEFAULT_SEED_FILE = join(WORKSPACE_ROOT, 'content', 'seeds', 'seed-entries.json');

export function resolveDataDirectory(override = process.env.WUYU_DATA_DIR): string {
  return resolve(WORKSPACE_ROOT, override?.trim() || 'data');
}

export function worldMasterPath(dataDirectory = resolveDataDirectory()): string {
  return join(dataDirectory, 'world_master.db');
}
