import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runLorePacks } from '../../../apps/server/src/cli/lore-packs.ts';
import { WORKSPACE_ROOT } from '../../../apps/server/src/infra/paths/index.ts';
import { LORE_PACK_BATCHES } from '../../../packages/shared/src/index.ts';
import type { PackMetaInput } from '../../../packages/shared/src/index.ts';

export const fixtureRoot = join(WORKSPACE_ROOT, 'tests', 'fixtures', 'lore-packs');
export function copyFixturePacks(packRoot: string, codes: readonly string[] = ['B01', 'B07', 'B11']) {
  const registry = LORE_PACK_BATCHES.filter(({ code }) => codes.includes(code))
    .map((row) => ({ ...row, shardSize: { min: 1, max: 50 } }));
  for (const { code, category } of registry) {
    const name = code + '_' + category;
    cpSync(join(fixtureRoot, name), join(packRoot, name), { recursive: true });
  }
  return { packRoot, registry };
}
export function mergeFixturePacks(files: ReturnType<typeof copyFixturePacks>) {
  for (const { code } of files.registry) runLorePacks(['merge', '--batch', code, '--sync-meta'], files);
}

export const readFixtureMeta = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as PackMetaInput;
export const writeFixtureJson = (file: string, data: unknown) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
