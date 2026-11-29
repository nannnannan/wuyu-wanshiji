import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validatePacks } from '../apps/server/src/domain/lore/repository.ts';
import { bundle, codes, jsonBytes, lab, makeEntry, privateFront, shard } from './fixtures/lore-packs/validation.ts';

describe('P2 gate 1: raw JSON, schema and field semantics', () => {
  let f: ReturnType<typeof lab>;
  beforeEach(() => { f = lab(); });
  afterEach(() => f.cleanup());

  it.each([
    ['extra field', { alien: '不应回显的夹具作者正文' }, '(root)'],
    ['nine codepoints', { summary_compact: '甲'.repeat(9) }, 'summary_compact'],
    ['121 codepoints', { summary_compact: '甲'.repeat(121) }, 'summary_compact'],
    ['S without a primary key', { importance: 'S' }, 'keys'],
    ['secret without a gate', { content_secret: '夹具里层正文。' }, 'secret_gate'],
    ['strict top-level number types', { realm_visibility: 13 }, 'realm_visibility'],
  ])('rejects %s', (_name, patch, field) => {
    f.single('B07', makeEntry('B07', 1, patch));
    const report = f.check('B07', [1]);
    const issues = report.issues.filter(({ code }) => code === 'G1.schema');
    expect(issues.length).toBeGreaterThan(0);
    if (field !== '(root)') expect(issues.some((row) => row.field?.endsWith(field))).toBe(true);
    expect(JSON.stringify(report).includes('不应回显的夹具作者正文')).toBe(false);
  });

  it.each([
    ['profiles_legacy', { profiles: 'narrator,season_director' }, 'profiles'],
    ['profiles_legacy', { content_secret: '内部夹具。', secret_gate: { profiles: ['season_director'] } }, 'secret_gate.profiles'],
    ['relation_min_non_person', { content_secret: '内部夹具。', secret_gate: { relationMin: 'confidant' } }, 'secret_gate.relationMin'],
    ['gate_never_unlockable', { content_secret: '内部夹具。', secret_gate: { profiles: ['tiandao_judge', 'probe.undercurrent'] } }, 'secret_gate.profiles'],
    ['flavor_prob', { flavor_prob: 20 }, 'flavor_prob'],
    ['id_prefix', { id: 'city.dongcang.invalid_id' }, 'id'],
    ['id_prefix', { id: 'loc.waihai.no_scope', region: 'global' }, 'id'],
    ['id_prefix', { id: 'loc.beihai.wrong_region' }, 'id'],
    ['batch_id', { batch_id: 'B08_secret_realm' }, 'batch_id'],
    ['status', { status: 'deprecated' }, 'status'],
  ])('returns %s with its field', (code, patch, field) => {
    f.single('B07', makeEntry('B07', 1, patch));
    expect(f.check('B07', [1]).issues).toContainEqual(expect.objectContaining({
      code: 'G1.' + code, batch: 'B07', field: expect.stringMatching(field + '$'),
    }));
  });

  it.each([
    ['B02', 'stage', 'lianqi_3', 'legacy_value'],
    ['B08', 'entryRealm', 'lianqi_3', 'legacy_value'],
    ['B16', 'grade', 'faqi', 'legacy_value'],
    ['B16', 'grade', 'natal', 'legacy_value'],
    ['B16', 'grade', 'zhenjie', 'forbidden_grade'],
  ])('prechecks raw %s %s = %s before Zod normalization', (batch, field, value, code) => {
    const entry = makeEntry(batch, 1);
    entry.body_json = { ...entry.body_json, [field]: value };
    f.single(batch, entry);
    expect(f.check(batch, [1]).issues).toContainEqual(expect.objectContaining({
      code: 'G1.' + code, batch, field: 'entries.0.body_json.' + field,
    }));
  });

  it('enforces both B09/B10 fixed fields and checks the registered category/wave', () => {
    f.single('B09', makeEntry('B09', 1, { region: 'dongcang', alignment: 'difu' }), { wave: 'W1' });
    expect(codes(f.check('B09', [1]))).toEqual(expect.arrayContaining(['G1.fixed_field', 'G1.id_prefix', 'G1.category']));
    f.single('B10', makeEntry('B10', 1, { category: 'location_city' }), { category: 'location_city' });
    expect(f.check('B10', [1]).issues).toContainEqual(expect.objectContaining({ code: 'G1.category', field: 'pack-meta.category' }));
  });

  it('rejects self relations and invalid completions or shard numbering', () => {
    const row = makeEntry('B07', 1);
    const s = shard(1, 'M1', bundle([row], { lore_relations: [{ src: row.id, dst: row.id, rel: '相识' }] }));
    const copy = f.build('B07', [s], { meta: { milestones_completed: ['M2'] } });
    copy.meta.shards[0]!.milestone = 'M2';
    copy.meta.shards.push({ ...copy.meta.shards[0]! });
    writeFileSync(copy.metaPath, jsonBytes(copy.meta), 'utf8');
    const report = f.check('B07', [1]);
    expect(codes(report)).toEqual(expect.arrayContaining(['G1.self_relation', 'G1.meta_shape', 'G1.schema']));
    expect(report.issues.filter(({ code }) => code === 'G1.meta_shape').length).toBeGreaterThanOrEqual(3);
  });

  it('rejects sealing or registering a guard on a row without private content', () => {
    const row = makeEntry('B07', 1);
    f.single('B07', row, {
      sealed_secrets: [row.id], leak_terms_guard: [{ entry_id: row.id, terms: ['空测试词'] }],
    });
    expect(f.check('B07', [1]).issues.filter(({ code }) => code === 'G1.sealed_without_secret')).toHaveLength(2);
  });

  it('allows a sealed private-only gate, front roles, and both valid waihai paths', () => {
    const direct = makeEntry('B07', 1, { id: 'loc.waihai.direct', region: 'global', content_secret: '临时私稿。',
      secret_gate: { profiles: ['tiandao_judge'] } });
    const indirect = makeEntry('B07', 2, { id: 'loc.waihai.indirect', region: 'global', location_id: direct.id,
      content_secret: '另一条临时私稿。', secret_gate: privateFront, profiles: 'narrator,npc_life' });
    f.build('B07', [shard(1, 'M1', bundle([direct, indirect]))], {
      meta: { sealed_secrets: [direct.id], scope_members: [{ scope_id: 'region:waihai', lore_id: direct.id, role: 'landmark' }] },
    });
    expect(f.check('B07', [1])).toMatchObject({ ok: true, issues: [] });
  });

  it('validates malformed raw shard JSON without echoing parser excerpts', () => {
    const where = f.single('B07', makeEntry('B07', 1));
    writeFileSync(where.shardPaths[0]!, '{张三私有测试串', 'utf8');
    const report = validatePacks({ ...f.files, shard: where.shardPaths[0]!, gates: [1] });
    expect(codes(report)).toContain('G1.schema');
    expect(JSON.stringify(report).includes('张三私有测试串')).toBe(false);
  });
});
