import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UsageError } from '../apps/server/src/cli/index.ts';
import { runLorePacks } from '../apps/server/src/cli/lore-packs.ts';
import { loadPacks, mergeBatch, readPackSources } from '../apps/server/src/domain/lore/repository.ts';
import { canonicalize, SeedBundleSchema } from '../packages/shared/src/index.ts';
import type { PackMetaInput, SeedBundleInput } from '../packages/shared/src/index.ts';
import { copyFixturePacks, readFixtureMeta, writeFixtureJson } from './fixtures/lore-packs/helpers.ts';
import { tempDirectory } from './helpers.ts';

const batchName = 'B01_law_cosmology';
const merge = ['merge', '--batch', 'B01'];
const s1 = 'S01_m1_fixture.bundle.json';
const s2 = 'S02_m2_fixture.bundle.json';
const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

describe('P1 pack merge', () => {
  let temp: ReturnType<typeof tempDirectory>;
  let files: ReturnType<typeof copyFixturePacks>;
  let batchDir: string, metaFile: string, bundleFile: string;
  beforeEach(() => {
    temp = tempDirectory();
    files = copyFixturePacks(temp.path, ['B01']);
    batchDir = join(temp.path, batchName);
    metaFile = join(batchDir, 'pack-meta.json');
    bundleFile = join(batchDir, 'bundle.json');
  });
  afterEach(() => temp.cleanup());

  const sources = () => readPackSources(files.registry[0]!, files.packRoot);
  const changeShard = (file: string, mutate: (shard: SeedBundleInput) => void) => {
    const path = join(batchDir, 'shards', file);
    const shard = JSON.parse(readFileSync(path, 'utf8')) as SeedBundleInput;
    mutate(shard);
    writeFixtureJson(path, shard);
  };

  it('merges byte for byte, orders shards and keys, and folds matching relations/facts without filling defaults', () => {
    const first = runLorePacks([...merge, '--sync-meta'], files);
    const before = readFileSync(bundleFile);
    const metaBefore = readFileSync(metaFile);
    const second = runLorePacks(merge, files);
    expect(second).toEqual(first);
    expect(first).toMatchObject({ ok: true, entries: 3, shards: 2, bundle_sha256: digest(before) });
    expect(readFileSync(bundleFile).equals(before)).toBe(true);
    expect(readFileSync(metaFile).equals(metaBefore)).toBe(true);
    expect(before.toString().endsWith('\n')).toBe(true);
    expect(before.toString().includes('\r')).toBe(false);
    const raw = JSON.parse(before.toString()) as SeedBundleInput;
    expect(Object.keys(raw)).toEqual(['entries', 'lore_relations', 'canon_facts']);
    expect(raw.entries.map(({ id }) => id)).toEqual(['law.global.test_zeta', 'law.global.test_alpha', 'law.global.test_third']);
    expect(Object.keys(raw.entries[0]!)).toEqual([
      'id', 'title', 'region', 'summary_compact', 'content_core', 'group_override', 'keys', 'category', 'body_json',
    ]);
    expect(Object.keys(raw.entries[0]!.body_json as object)).toEqual(['principle', 'scope', 'limits']);
    expect(raw.entries[0]).toMatchObject({ group_override: true, keys: [{ key: '夹具法则甲', kind: 'primary' }] });
    expect(raw.entries[0]).not.toHaveProperty('priority');
    expect(raw.entries[0]!.keys[0]).not.toHaveProperty('weight');
    expect(raw.lore_relations).toHaveLength(2);
    expect(raw.lore_relations.map(({ src }) => src)).toEqual(['law.global.test_third', 'law.global.test_zeta']);
    expect(raw.lore_relations[1]).not.toHaveProperty('weight');
    expect(raw.lore_relations[1]).not.toHaveProperty('note');
    expect(raw.canon_facts.map(({ subject }) => subject)).toEqual(['A', 'law.global.test_alpha']);
    expect(raw.canon_facts[1]).not.toHaveProperty('functional');
    expect(SeedBundleSchema.parse(raw).entries[0]!.group_override).toBe(1);
    expect(mergeBatch({ ...sources(), shards: [...sources().shards].reverse() }).bundleSha256).toBe(digest(before));
    expect(loadPacks(files.packRoot, files.registry)[0]?.entryOrigins.get('law.global.test_third'))
      .toEqual({ file: s2, shard_no: 2, milestone: 'M2' });
    expect(readdirSync(batchDir).some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it('canonicalizes nested fields by declaration even when Zod would reshape their original values', () => {
    const original = { entries: [{
      category: 'realm_tribulation', id: 'realm.global.test_order', title: '夹具境界', region: 'global',
      content_core: 'FIXTURE_CORE_REALM', summary_compact: '这是一条用于测试旧值不被改写的记录。',
      keys: [], body_json: { trial: 'fixture', phase: 'early', lifespanYears: null, signs: [], stage: 'zhenxian' },
    }], lore_relations: [], canon_facts: [] };
    expect(SeedBundleSchema.parse(original).entries[0]!.body_json).not.toHaveProperty('phase');
    const output = JSON.parse(canonicalize(original, SeedBundleSchema));
    expect(output.entries[0].body_json).toEqual(original.entries[0]!.body_json);
    expect(Object.keys(output.entries[0].body_json)).toEqual(['stage', 'phase', 'signs', 'lifespanYears', 'trial']);
  });

  it('rejects a cross-shard duplicate entry ID', () => {
    changeShard(s2, (shard) => { shard.entries[0]!.id = 'law.global.test_alpha'; });
    expect(() => mergeBatch(sources(), { syncMeta: true })).toThrow(/merge\.duplicate_id/u);
  });

  it.each(['weight', 'note', 'functional', 'locked'] as const)('rejects conflicting duplicates in %s', (field) => {
    changeShard(s2, (shard) => {
      if (field === 'weight') shard.lore_relations[0]!.weight = 2;
      if (field === 'note') shard.lore_relations[0]!.note = 'FIXTURE_DIFFERENT_NOTE';
      if (field === 'functional') shard.canon_facts[0]!.functional = false;
      if (field === 'locked') shard.canon_facts[0]!.locked = true;
    });
    expect(() => mergeBatch(sources(), { syncMeta: true })).toThrow(/merge\.conflicting_duplicate/u);
  });

  it('rejects invalid filenames and repeated shard numbers', () => {
    const input = sources();
    const shard = input.shards[0]!;
    for (const file of ['S1_m1_fixture.bundle.json', 'S01_m1_Fixture.bundle.json', 'S00_m1_fixture.bundle.json']) {
      expect(() => mergeBatch({ ...input, shards: [{ ...shard, file }] })).toThrow(/merge\.invalid_shard_name/u);
    }
    expect(() => mergeBatch({ ...input, shards: [...input.shards, { ...shard, file: 'S01_m2_other.bundle.json' }] }))
      .toThrow(/merge\.duplicate_shard_no/u);
  });

  it('rejects any mismatch between metadata and the on-disk shard set even in sync mode', () => {
    const input = sources();
    const meta = readFixtureMeta(metaFile);
    expect(() => mergeBatch({ ...input, shards: input.shards.slice(1) }, { syncMeta: true })).toThrow(/merge\.meta_mismatch/u);
    for (const field of ['milestone', 'shard_no', 'file'] as const) {
      const wrong = { ...meta, shards: meta.shards.map((row) => row.file === s1
        ? { ...row, [field]: { milestone: 'M2', shard_no: 9, file: 'S09_m1_fixture.bundle.json' }[field] } : row) };
      expect(() => mergeBatch({ ...input, meta: wrong }, { syncMeta: true })).toThrow(/merge\.meta_mismatch/u);
    }
    expect(() => mergeBatch({ ...input, meta: { ...meta, shards: [meta.shards[0]!, meta.shards[0]!] } }))
      .toThrow(/merge\.meta_mismatch/u);
  });

  it('checks both the raw file digest and the declared entry count unless asked to sync', () => {
    expect(() => mergeBatch(sources())).toThrow(/merge\.shard_integrity/u);
    runLorePacks([...merge, '--sync-meta'], files);
    const input = sources();
    const meta = readFixtureMeta(metaFile);
    const wrong = { ...meta, shards: meta.shards.map((row) => ({ ...row, entries: row.entries + 1 })) };
    expect(() => mergeBatch({ ...input, meta: wrong })).toThrow(/merge\.shard_integrity/u);
    const withNewline = input.shards.map(({ file, bytes }) => ({ file, bytes: Buffer.concat([bytes, Buffer.from('\n')]) }));
    expect(() => mergeBatch({ ...input, shards: withNewline })).toThrow(/merge\.shard_integrity/u);
  });

  it('reports validation paths rather than shard text and rejects the wrong category', () => {
    const input = sources();
    expect(() => mergeBatch({ ...input, shards: input.shards.map((shard) => shard.file === s2
      ? { ...shard, bytes: Buffer.from('{"FIXTURE_PRIVATE_BAD_JSON"') } : shard) }, { syncMeta: true })).toThrow(
      /^merge\.schema: shard 2 is not valid JSON$/u,
    );
    changeShard(s2, (shard) => {
      Object.assign(shard.entries[0]!, { category: 'sect_force',
        body_json: { mandate: 'fixture', practice: 'fixture', customs: [], boundary: 'fixture' } });
    });
    expect(() => mergeBatch(sources(), { syncMeta: true })).toThrow(/merge\.category/u);
  });

  it('--sync-meta only replaces measured fields and --check never writes', () => {
    const original = readFixtureMeta(metaFile);
    const annotated = {
      ...original, shards: original.shards.map((row) => ({ ...row, entries: row.entries + 1 })),
      scope_members: [{ scope_id: 'heaven', lore_id: 'law.global.test_alpha', role: 'history' }],
      lint_allow: [{ rule: 'ascii_abbrev', term: 'FIXTURE', reason: '保留人工批注。' }],
    } satisfies PackMetaInput;
    writeFixtureJson(metaFile, annotated);
    const before = readFileSync(metaFile);
    expect(() => runLorePacks([...merge, '--sync-meta', '--check'], files)).toThrow(/merge\.drift/u);
    expect(readFileSync(metaFile).equals(before)).toBe(true);
    expect(readdirSync(batchDir)).not.toContain('bundle.json');
    runLorePacks([...merge, '--sync-meta'], files);
    const synced = readFixtureMeta(metaFile);
    expect(synced).toEqual({
      ...annotated, bundle_sha256: digest(readFileSync(bundleFile)),
      shards: annotated.shards.map((row) => ({ ...row,
        entries: row.file === s1 ? 2 : 1, sha256: digest(readFileSync(join(batchDir, 'shards', row.file))),
      })),
    });
    const info = statSync(bundleFile);
    const metaBytes = readFileSync(metaFile);
    expect(runLorePacks([...merge, '--sync-meta', '--check'], files)).toMatchObject({ check: true });
    expect(statSync(bundleFile).mtimeMs).toBe(info.mtimeMs);
    expect(readFileSync(metaFile).equals(metaBytes)).toBe(true);
    writeFileSync(bundleFile, '{}\n');
    expect(() => runLorePacks([...merge, '--check'], files)).toThrow(/merge\.drift/u);
    expect(readFileSync(bundleFile, 'utf8')).toBe('{}\n');
    expect(() => loadPacks(files.packRoot, files.registry)).toThrow(/pack\.stale_bundle/u);
  });

  it('distinguishes command misuse and missing input IO from invalid pack data', () => {
    expect(() => runLorePacks(['merge', '--batch', 'B25'], files)).toThrow(UsageError);
    expect(() => runLorePacks([...merge, '--check', '--check'], files)).toThrow(UsageError);
    expect(() => runLorePacks(merge, { ...files, packRoot: join(temp.path, 'nonexistent') })).toThrow(/Local file IO failed \(ENOENT\)/u);
  });
});
