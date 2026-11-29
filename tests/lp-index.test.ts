import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runLorePacks } from '../apps/server/src/cli/lore-packs.ts';
import { buildPackIndex, loadPacks, readPackIndexInput } from '../apps/server/src/domain/lore/repository.ts';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import { compareUtf16, SlotProgressSchema, TitleRegistrySchema, UpstreamIdsSchema } from '../packages/shared/src/index.ts';
import { copyFixturePacks, mergeFixturePacks, readFixtureMeta, writeFixtureJson } from './fixtures/lore-packs/helpers.ts';
import { tempDirectory } from './helpers.ts';

const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const filesToSchemas = {
  'upstream-ids.json': UpstreamIdsSchema, 'title-registry.json': TitleRegistrySchema, 'slot-progress.json': SlotProgressSchema,
} as const;

describe('P1 public pack index', () => {
  let temp: ReturnType<typeof tempDirectory>;
  let packRoot: string;
  beforeEach(() => {
    temp = tempDirectory();
    packRoot = join(temp.path, 'lore-packs');
  });
  afterEach(() => temp.cleanup());

  it('creates three legal baseline files even when no pack directory exists', () => {
    expect(loadPacks(packRoot)).toEqual([]);
    expect(runLorePacks(['index'], { packRoot })).toEqual({
      ok: true, check: false, entries: 262, batches: 0, slots: 262, bound: 0,
      masked_directions: expect.any(Number),
    });
    const dir = join(packRoot, '_index');
    expect(readdirSync(dir).sort()).toEqual(Object.keys(filesToSchemas).sort());
    const actualCanonHash = digest(readFileSync(join(WORKSPACE_ROOT, '世界观正典', 'canon_index.json')));
    for (const [name, schema] of Object.entries(filesToSchemas)) {
      const raw = readFileSync(join(dir, name), 'utf8');
      const parsed = schema.parse(JSON.parse(raw));
      expect(parsed).toMatchObject({ schema_version: 1, canon_index_sha256: actualCanonHash, packs_digest: digest('') });
      expect(raw.endsWith('\n')).toBe(true);
      expect(raw.includes('\r')).toBe(false);
      expect(Object.keys(parsed).slice(0, 3)).toEqual(['schema_version', 'canon_index_sha256', 'packs_digest']);
    }
    const upstream = UpstreamIdsSchema.parse(JSON.parse(readFileSync(join(dir, 'upstream-ids.json'), 'utf8')));
    expect(upstream.batches).toEqual([]);
    expect(upstream.entries).toHaveLength(262);
    expect(upstream.entries.every(({ source, batch_code, milestone }) =>
      source === 'canon' && batch_code === null && milestone === null)).toBe(true);
    expect(upstream.entries.map(({ id }) => id)).toEqual(upstream.entries.map(({ id }) => id).sort(compareUtf16));
    const titles = TitleRegistrySchema.parse(JSON.parse(readFileSync(join(dir, 'title-registry.json'), 'utf8')));
    expect(titles.ids).toHaveLength(262);
    expect(titles.titles).toHaveLength(262);
    expect(titles.person_names).toHaveLength(29);
    expect(titles.reserved).toHaveLength(37);
    expect(titles.reserved.every(({ reason }) => reason === 'legacy_seed')).toBe(true);
    const slots = SlotProgressSchema.parse(JSON.parse(readFileSync(join(dir, 'slot-progress.json'), 'utf8')));
    expect(slots).toMatchObject({ total: 262, bound: 0 });
    expect(slots.slots).toHaveLength(262);
    expect(slots.slots.every(({ status, entry_id }) => status === 'open' && entry_id === null)).toBe(true);
    expect(slots.slots.map(({ slot_id }) => slot_id)).toEqual(slots.slots.map(({ slot_id }) => slot_id).sort(compareUtf16));
  });

  it('projects only active public lookup fields, real derived scopes and the exact digest of sorted packs', () => {
    const fixture = copyFixturePacks(packRoot);
    const baseline = readPackIndexInput(fixtureWithNoPacks());
    const canon_ref = 'WY-V07-GEO-002';
    const fills_slot = baseline.source.entries.find(({ index }) => index.id === canon_ref)!.slots[0]!.slot_id;
    const metaFile = join(packRoot, 'B07_location_city', 'pack-meta.json');
    writeFixtureJson(metaFile, { ...readFixtureMeta(metaFile),
      slot_bindings: [{ fills_slot, canon_ref, entry_id: 'loc.dongcang.test_port' }] });
    mergeFixturePacks(fixture);
    const input = readPackIndexInput(fixture);
    const built = buildPackIndex(input);
    const digests = input.packs.flatMap(({ directory }) =>
      ['bundle.json', 'pack-meta.json'].map((name) => digest(readFileSync(join(directory, name)))));
    expect(built.upstreamIds.packs_digest).toBe(digest(digests.join('')));
    expect(built.upstreamIds.batches.map(({ batch_code }) => batch_code)).toEqual(['B01', 'B07', 'B11']);
    expect(built.upstreamIds.entries).toHaveLength(267);
    expect(built.upstreamIds.entries.find(({ id }) => id === 'loc.dongcang.test_port')).toMatchObject({
      source: 'pack', batch_code: 'B07', milestone: 'M1', scope_id: 'location:loc.dongcang.test_port',
    });
    expect(built.upstreamIds.entries.find(({ id }) => id === 'sect.dongcang.test_hall')).toMatchObject({
      source: 'pack', batch_code: 'B11', milestone: 'M1', scope_id: 'faction:sect.dongcang.test_hall',
      alignment: 'zheng', location_id: 'loc.dongcang.test_port',
    });
    expect(built.upstreamIds.entries.find(({ id }) => id === 'law.global.test_third')?.milestone).toBe('M2');
    expect(built.titleRegistry.primary_keys).toContainEqual({
      norm: 'abc夹具', key: 'ＡＢＣ・夹具', id: 'loc.dongcang.test_port',
    });
    expect(built.slotProgress.bound).toBe(1);
    expect(built.slotProgress.slots.find(({ slot_id }) => slot_id === fills_slot)).toMatchObject({
      canon_ref, owner_batch: 'B07', status: 'bound', entry_id: 'loc.dongcang.test_port',
    });
    const all = Object.values(built.files).join('\n');
    for (const marker of ['content_core', 'content_secret', 'body_json', 'secret_gate', 'leak_terms_guard', 'FIXTURE_CORE_',
      '夹具私稿正文青签只用于测试', '包内暗记乙', '候选测试密签', '夹具非主键', '夹具退役地点', 'loc.dongcang.test_old']) {
      expect(all.includes(marker), marker).toBe(false);
    }
    expect(buildPackIndex({ ...input, packs: [...input.packs].reverse() }).files).toEqual(built.files);
  });

  function fixtureWithNoPacks() {
    return { packRoot: join(temp.path, 'missing-packs') };
  }

  it('masks canon, guard and automatically extracted pack terms without leaking their text', () => {
    const fixture = copyFixturePacks(packRoot, ['B07']);
    mergeFixturePacks(fixture);
    const input = readPackIndexInput(fixture);
    const directions = ['寻访「ＡＢＣ逆纹测试密签」', '寻访包内暗记乙', '寻访候选测试密签', '兄弟袍泽'];
    const slotIds = input.source.entries.slice(0, directions.length).map(({ slots }) => slots[0]!.slot_id);
    // Give the fixture a canon term and repeat it in pack public prose. It must stay private for canon masking.
    input.packs[0]!.bundle.entries[0]!.content_core += ' abc逆纹测试密签';
    const entries = input.source.entries.map((entry, i) => {
      const direction = directions[i];
      if (direction === undefined) return entry;
      const sections = i === 0 ? [...entry.sections, {
        heading: '【里 · 真史密档 / 大道本相】', text: '**ABC逆纹测试密签** 与 **兄弟袍泽**',
      }] : entry.sections;
      return { ...entry, sections, slots: entry.slots.map((slot) => ({ ...slot, direction })) };
    });
    const output = buildPackIndex({ ...input, source: { ...input.source, entries } });
    for (const slotId of slotIds.slice(0, 3)) {
      expect(output.slotProgress.slots.find(({ slot_id }) => slot_id === slotId)).toMatchObject({
        direction: '（方向含未解锁密辛，向批次编审索取）', direction_masked: true,
      });
    }
    expect(output.slotProgress.slots.find(({ slot_id }) => slot_id === slotIds[3])).toMatchObject({
      direction: '兄弟袍泽', direction_masked: false,
    });
    const file = output.files['slot-progress.json'];
    expect(/逆纹测试密签|包内暗记乙|候选测试密签/u.test(file)).toBe(false);
  });

  it('repeats deterministically, has no timestamps, and --check detects drift or absence without writing', () => {
    const dir = join(packRoot, '_index');
    expect(() => runLorePacks(['index', '--check'], { packRoot })).toThrow(/index\.drift/u);
    expect(existsSync(packRoot)).toBe(false);
    runLorePacks(['index'], { packRoot });
    const load = () => Object.keys(filesToSchemas).map((name) => readFileSync(join(dir, name), 'utf8'));
    const first = load();
    runLorePacks(['index'], { packRoot });
    expect(load()).toEqual(first);
    expect(/"[^"]*(?:timestamp|updated_at|created_at|generated_at|imported_at)"/u.test(first.join('\n'))).toBe(false);
    const changed = join(dir, 'title-registry.json');
    const before = statSync(changed).mtimeMs;
    expect(runLorePacks(['index', '--check'], { packRoot })).toMatchObject({ check: true, ok: true });
    expect(statSync(changed).mtimeMs).toBe(before);
    writeFileSync(changed, '{}\n');
    expect(() => runLorePacks(['index', '--check'], { packRoot })).toThrow(/index\.drift.*title-registry\.json/u);
    expect(readFileSync(changed, 'utf8')).toBe('{}\n');
    expect(readdirSync(dir).some((name) => name.endsWith('.tmp'))).toBe(false);
  });
});
