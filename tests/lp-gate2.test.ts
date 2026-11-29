import { rmSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validationExitCode } from '../apps/server/src/cli/lore-packs/report.ts';
import { validatePacks } from '../apps/server/src/domain/lore/repository.ts';
import type { PackMetaInput } from '../packages/shared/src/index.ts';
import { bundle, codes, lab, makeEntry, shard } from './fixtures/lore-packs/validation.ts';

describe('P2 gate 2: references and dependency order', () => {
  let f: ReturnType<typeof lab>;
  beforeEach(() => { f = lab(); });
  afterEach(() => f.cleanup());

  it('locates dangling direct, bind, relation and fact references in the original shard', () => {
    const missing = 'loc.global.absent_test';
    const entry = makeEntry('B07', 1, {
      location_id: missing, faction_id: missing,
      bind_json: { locations: [missing], npcs: [missing], factions: [missing], events: [missing] },
    });
    f.build('B07', [shard(1, 'M1', bundle([entry], {
      lore_relations: [{ src: entry.id, dst: missing, rel: '相识' }],
      canon_facts: [{ entry_id: missing, subject: '夹具', predicate: '来处', object: '另一夹具' }],
    }))]);
    const errors = f.check('B07', [2]).issues;
    expect(errors.map(({ field }) => field)).toEqual([
      'location_id', 'faction_id', 'bind_json.locations.0', 'bind_json.npcs.0', 'bind_json.factions.0', 'bind_json.events.0',
      'lore_relations.0.dst', 'canon_facts.0.entry_id',
    ]);
    expect(errors.every(({ code, shard, batch }) => code === 'G2.dangling' && shard?.startsWith('S01_') && batch === 'B07')).toBe(true);
    expect(errors[0]?.entry_id).toBe(entry.id);
  });

  it('rejects a B07 reference to B11 in the same milestone but allows an earlier milestone', () => {
    const force = makeEntry('B11', 2);
    const location = makeEntry('B07', 1, { faction_id: force.id });
    f.single('B11', force);
    f.single('B07', location);
    expect(codes(f.check('B07', [2]))).toEqual(['G2.topology']);
    f.build('B07', [shard(1, 'M1', bundle([makeEntry('B07', 3)])), shard(2, 'M2', bundle([location]))]);
    expect(f.check('B07', [2])).toMatchObject({ ok: true, issues: [] });
  });

  it('locates same-batch future IDs but allows ordering and cycles within the same milestone', () => {
    const peer = makeEntry('B07', 2);
    const location = makeEntry('B07', 1, { location_id: peer.id });
    f.build('B07', [shard(1, 'M1', bundle([location])), shard(2, 'M2', bundle([peer]))]);
    expect(codes(f.check('B07', [2], { milestone: 'M1' }))).toEqual(['G2.milestone_order']);
    peer.location_id = location.id;
    f.build('B07', [shard(1, 'M1', bundle([location])), shard(2, 'M1', bundle([peer]))]);
    // Replace the earlier fixture's stale M2 file to make the example mirror a real merge.
    rmSync(f.files.packRoot + '/B07_location_city/shards/S02_m2_validation.bundle.json');
    expect(f.check('B07', [2]).ok).toBe(true);
  });

  it('rejects a future upstream reference even when that batch is otherwise valid', () => {
    const first = makeEntry('B07', 1);
    const future = makeEntry('B07', 2);
    f.build('B07', [shard(1, 'M1', bundle([first])), shard(2, 'M2', bundle([future]))]);
    f.single('B11', makeEntry('B11', 1, { location_id: future.id }));
    expect(codes(f.check('B11', [2]))).toEqual(['G2.milestone_order']);
  });

  it('distinguishes an unmerged sibling from a dangling ID and accepts it after merge', () => {
    const peer = makeEntry('B07', 2);
    const location = makeEntry('B07', 1, { location_id: peer.id });
    const parts = [shard(1, 'M1', bundle([location])), shard(2, 'M1', bundle([peer]))];
    const where = f.build('B07', parts, { merged: bundle([location]) });
    const opts = { ...f.files, shard: where.shardPaths[0]!, gates: [2] as const };
    expect(codes(validatePacks(opts))).toEqual(['G2.unmerged_sibling']);
    f.build('B07', parts);
    expect(validatePacks(opts)).toMatchObject({ ok: true, issues: [] });
  });

  it('enforces location and faction target kinds independently', () => {
    const row = makeEntry('B07', 1, { location_id: 'wy-v04-pat-001', faction_id: 'wy-v07-geo-002' });
    f.single('B07', row);
    expect(f.check('B07', [2]).issues).toEqual([
      expect.objectContaining({ code: 'G2.target_kind', field: 'location_id' }),
      expect.objectContaining({ code: 'G2.target_kind', field: 'faction_id' }),
    ]);
  });

  it.each([
    ['region:unknown', 'landmark', false, 'G2.scope_unknown'],
    ['region:dongcang', 'self', false, 'G2.scope_member_foreign'],
    ['region:dongcang', 'resident', false, 'G2.scope_member_foreign'],
    ['region:dongcang', 'member', false, 'G2.scope_member_foreign'],
    ['region:dongcang', 'secret_lore', false, 'G2.scope_member_foreign'],
    ['region:dongcang', 'landmark', true, 'G2.scope_member_foreign'],
    ['location:wy-v04-pat-001', 'landmark', false, 'G2.scope_unknown'],
    ['location:wy-v07-geo-003', 'landmark', false, 'G2.scope_unknown'],
  ] as const)('flags %s %s (foreign=%s)', (scope_id, role, foreign, expected) => {
    const row = makeEntry('B07', 1);
    f.single('B07', row, { scope_members: [{ scope_id, lore_id: foreign ? 'loc.global.not_ours' : row.id, role }] });
    expect(codes(f.check('B07', [2]))).toContain(expected);
  });

  it('accepts a fixed scope, an own derived L2 and an eligible canon L2', () => {
    const row = makeEntry('B07', 1);
    const scope_members = ['region:dongcang', 'location:' + row.id, 'location:wy-v07-geo-002'].map((scope_id) =>
      ({ scope_id, lore_id: row.id, role: 'landmark' as const }));
    f.single('B07', row, { scope_members });
    expect(f.check('B07', [2])).toMatchObject({ ok: true, issues: [] });
  });

  it('requires compatible counterpart family, existing canon ID and a local row', () => {
    const row = makeEntry('B20', 1);
    const invalid: PackMetaInput['canon_counterparts'] = [
      { entry_id: row.id, canon_ref: 'WY-V07-GEO-002' },
      { entry_id: row.id, canon_ref: 'WY-V10-FIG-999' },
      { entry_id: 'npc.global.not_ours', canon_ref: 'WY-V10-FIG-002' },
    ];
    f.single('B20', row, { canon_counterparts: [...invalid, { entry_id: row.id, canon_ref: 'WY-V10-FIG-002' }] });
    expect(codes(f.check('B20', [2]))).toEqual(Array(3).fill('G2.counterpart'));
  });

  it('runs all upstream gates before a selected subset and stops with exit code 2', () => {
    f.single('B01', makeEntry('B01', 1, { content_core: '程序用短句：天阶功法。' }));
    f.single('B07', makeEntry('B07', 1));
    const report = f.check('B07', [2]);
    expect(report.gates).toEqual([{ gate: 2, ok: false, ms: 0, skipped: 'upstream_invalid' }]);
    expect(report.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'upstream_invalid', batch: 'B01' }),
      expect.objectContaining({ code: 'G4.xuanhuang_grade', batch: 'B01' }),
    ]));
    expect(validationExitCode(report)).toBe(2);
  });

  it('reports a missing upstream merge as an input failure', () => {
    f.build('B01', [shard(1, 'M1', bundle([makeEntry('B01', 1)]))], { merged: false });
    f.single('B07', makeEntry('B07', 1));
    const report = f.check('B07', [2]);
    expect(codes(report)).toEqual(['upstream_invalid']);
    expect(validationExitCode(report)).toBe(2);
  });
});
