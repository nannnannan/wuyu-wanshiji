import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareUtf16, LORE_PACK_BATCHES, SeedBundleSchema } from '@wuyu/shared';
import type { BatchSpec, PackMeta, SeedBundle } from '@wuyu/shared';
import { DEFAULT_SEED_FILE, WORKSPACE_ROOT } from '../../../infra/paths/index.ts';
import { readCanonMapping } from '../write/canon-mapping.ts';
import { loadCanonSource, sha256 } from '../write/canon-source.ts';
import { readScopeTree } from '../write/scope-tree.ts';
import type { PackIndexInput } from './index-build.ts';
import { mergeBatch, PackDataError, packSchemaError, parsePackJson } from './merge.ts';
import type { EntryOrigin, MergeInput } from './merge.ts';

export const DEFAULT_PACK_ROOT = join(WORKSPACE_ROOT, 'content', 'lore-packs');

export interface PackSources extends MergeInput {
  directory: string;
  metaSha256: string;
}
export interface LoadedPack {
  batch: BatchSpec;
  directory: string;
  meta: PackMeta;
  metaSha256: string;
  bundle: SeedBundle;
  bundleSha256: string;
  entryOrigins: ReadonlyMap<string, EntryOrigin>;
}

export function readPackSources(batch: BatchSpec, root = DEFAULT_PACK_ROOT): PackSources {
  const directory = join(root, batch.code + '_' + batch.category);
  const metaBytes = readFileSync(join(directory, 'pack-meta.json'));
  const meta = parsePackJson(metaBytes, 'merge.schema', 'pack-meta.json');
  const shardsDir = join(directory, 'shards');
  const shards = readdirSync(shardsDir, { withFileTypes: true })
    .filter(({ name }) => name.endsWith('.bundle.json'))
    .sort((a, b) => compareUtf16(a.name, b.name))
    .map((file) => {
      if (!file.isFile()) throw new PackDataError('merge.invalid_shard_name', 'Expected a regular shard file');
      return { file: file.name, bytes: readFileSync(join(shardsDir, file.name)) };
    });
  return { batch, directory, meta, metaSha256: sha256(metaBytes), shards };
}

/** Read only. A missing top-level pack directory is the zero-pack baseline. */
export function loadPacks(root = DEFAULT_PACK_ROOT, registry: readonly BatchSpec[] = LORE_PACK_BATCHES): LoadedPack[] {
  let children;
  try { children = readdirSync(root, { withFileTypes: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const byDirectory = new Map(registry.map((row) => [row.code + '_' + row.category, row]));
  const packs: LoadedPack[] = [];
  for (const child of children.sort((a, b) => compareUtf16(a.name, b.name))) {
    if (child.name === '_index' || child.name === '_rules') continue;
    if (!child.isDirectory() && !/^B\d/iu.test(child.name)) continue;
    const batch = byDirectory.get(child.name);
    if (!batch || !child.isDirectory()) throw new PackDataError('pack.invalid_directory', 'Unregistered batch directory');
    const sources = readPackSources(batch, root);
    const merged = mergeBatch(sources);
    const bytes = readFileSync(join(sources.directory, 'bundle.json'));
    const bundleSha256 = sha256(bytes);
    if (bundleSha256 !== merged.bundleSha256
      || (merged.meta.bundle_sha256 !== null && merged.meta.bundle_sha256 !== bundleSha256)) {
      throw new PackDataError('pack.stale_bundle', batch.code + ' bundle or its hash is stale. Run lore:merge --batch '
        + batch.code + ' --sync-meta');
    }
    packs.push({
      batch, directory: sources.directory, meta: merged.meta, metaSha256: sources.metaSha256, bundle: merged.bundle,
      bundleSha256, entryOrigins: merged.entryOrigins,
    });
  }
  return packs;
}

export interface PackIndexFiles {
  packRoot?: string;
  canonDirectory?: string;
  mappingFile?: string;
  scopeTreeFile?: string;
  legacySeedFile?: string;
  registry?: readonly BatchSpec[];
}

export function readPackIndexInput(files: PackIndexFiles = {}): PackIndexInput {
  const source = loadCanonSource(files.canonDirectory);
  const mapping = readCanonMapping(files.mappingFile);
  const scopeRules = readScopeTree(files.scopeTreeFile);
  const seed = SeedBundleSchema.safeParse(
    parsePackJson(readFileSync(files.legacySeedFile ?? DEFAULT_SEED_FILE), 'index.schema', 'legacy seed bundle'),
  );
  if (!seed.success) throw packSchemaError('index.schema', 'legacy seed bundle', seed.error.issues);
  return { source, mapping, scopeRules, legacySeeds: seed.data.entries, packs: loadPacks(files.packRoot, files.registry) };
}
