import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { activate, relationFactor } from '../apps/server/src/context/activate/index.ts';
import { CATEGORY_BODY_SCHEMAS, STANDARD_RELATION_PREDICATES, isStandardRelationPredicate } from '../packages/shared/src/index.ts';
import type { SeedBundleInput } from '../packages/shared/src/index.ts';
import { makeReq, makeSnap, openFixture, rumor } from './context-fixture.ts';
import { codes, lab, makeEntry } from './fixtures/lore-packs/validation.ts';
import { tempDirectory } from './helpers.ts';

// V2.1 backend enhancement (M1 rebuild framework §3.2, §3.4, §6.3). Lives under tests/ because
// dependency-cruiser forbids context/ from reaching the write-side fixtures this suite seeds with.

const event = (id: string, title: string, extra: Partial<ReturnType<typeof rumor>> = {}): SeedBundleInput['entries'][number] => ({
  ...rumor(id, title, extra), category: 'event_adventure',
  body_json: { trigger: '入夜', beats: ['点灯'], choices: ['留下'], consequence: '茶凉', drift: '换季后改走水路', portals: ['渡口'] },
});

const place = 'v21.loc';
const bundle: SeedBundleInput = {
  entries: [
    { ...rumor(place, '水驿'), category: 'location_city', body_json: { landscape: '水面', landmarks: ['桥头'], livelihoods: ['摆渡'], hospitality: '送茶' } },
    rumor('v21.rumor', '渡口夜谈', { flavor_prob: 100, priority: 100 }),
    rumor('v21.locked_rumor', '封存夜谈', { flavor_prob: 100, priority: 100, content_secret: '仅供测试的里层底稿',
      secret_gate: { flags: ['never_unlocked'] } }),
    event('v21.event', '芦花灯会'),
    { ...rumor('v21.tianmo', '星坠远兆'), category: 'event_tianmo', body_json: { omens: ['星暗'], phases: ['初兆'], response: ['闭关'], aftermath: '复明' } },
    event('v21.veiled', '旧碑覆名'),
    event('v21.expanded', '支流补述'),
    event('v21.manual', '手动残卷', { activation: 'manual' }),
    event('v21.foreign', '异域秋集', { region: 'xihuang' }),
    event('v21.locked_event', '封存灯会'),
  ],
  lore_relations: [
    { src: 'v21.rumor', dst: 'v21.event', rel: 'seeds_event' },
    { src: 'v21.rumor', dst: 'v21.tianmo', rel: 'rumor_of' },
    { src: 'v21.rumor', dst: 'v21.veiled', rel: 'veils_canon' },
    { src: 'v21.rumor', dst: 'v21.expanded', rel: 'expands' },
    { src: 'v21.rumor', dst: 'v21.manual', rel: 'seeds_event' },
    { src: 'v21.rumor', dst: 'v21.foreign', rel: 'rumor_of' },
    { src: 'v21.locked_rumor', dst: 'v21.locked_event', rel: 'seeds_event' },
  ],
  canon_facts: [],
};

describe('V2.1 closed predicates and relation gradient', () => {
  it('exports exactly the 22 standard predicates', () => {
    expect(STANDARD_RELATION_PREDICATES).toHaveLength(22);
    expect(new Set(STANDARD_RELATION_PREDICATES).size).toBe(22);
    expect(isStandardRelationPredicate('seeds_event')).toBe(true);
    expect(isStandardRelationPredicate('resides_at')).toBe(false);
  });

  it('orders relationFactor by the locked gradient with a 0.6 fallback', () => {
    const tiers: [number, string[]][] = [
      [1, ['master_of', 'disciple_of', 'sworn', 'rival', 'daolv']],
      [0.95, ['obsession_anchor']],
      [0.9, ['seeds_event']],
      [0.85, ['involves_actor', 'branches_to', 'verifies']],
      [0.8, ['seasonal_echo', 'rumor_of', 'omen_of', 'ripples_to']],
      [0.75, ['produces', 'hinges_on']],
      [0.7, ['located_in', 'member_of', 'belongs_to', 'faction_of']],
      [0.6, ['expands', 'veils_canon']],
    ];
    const covered = tiers.flatMap(([, rels]) => rels);
    expect([...covered].sort()).toEqual([...STANDARD_RELATION_PREDICATES].sort());
    for (const [factor, rels] of tiers) for (const rel of rels) expect(relationFactor(rel)).toBe(factor);
    const ordered = tiers.map(([factor]) => factor);
    expect(ordered).toEqual([...ordered].sort((a, b) => b - a));
    expect(relationFactor('leads_to')).toBe(0.6);
    expect(relationFactor('')).toBe(0.6);
  });
});

describe('V2.1 rumor_draw one-hop diffusion', () => {
  it('reaches seeds_event and rumor_of targets only, never veils_canon, other verbs, locked rumors or ineligible targets', async () => {
    const fixture = openFixture(bundle);
    try {
      const base = makeSnap(fixture.index.revision);
      const snap = { ...base, state: { ...base.state, scene: { region: 'dongcang' as const, locationId: place, npcIds: [] } } };
      const result = await activate(makeReq(snap, '随便走走'), snap, fixture.view, { sceneEntered: true });
      const hits = (id: string) => result.candidates.find((row) => row.id === id)?.hits ?? [];
      expect(hits('v21.rumor')).toContainEqual(expect.objectContaining({ channel: 'bound', detail: 'rumor_draw' }));
      expect(hits('v21.locked_rumor')).toEqual([]);

      const seeded = hits('v21.event').find(({ detail }) => detail.startsWith('rumor_draw:seeds_event'));
      expect(seeded).toMatchObject({ channel: 'relation' });
      expect(seeded?.detail).toContain('v21.rumor');
      expect(seeded?.raw).toBeCloseTo(0.9 * 0.9, 10);
      const rumored = hits('v21.tianmo').find(({ detail }) => detail.startsWith('rumor_draw:rumor_of'));
      expect(rumored?.raw).toBeCloseTo(0.9 * 0.8, 10);

      for (const id of ['v21.veiled', 'v21.expanded', 'v21.manual', 'v21.foreign', 'v21.locked_event']) {
        expect(hits(id).filter(({ detail }) => detail.startsWith('rumor_draw'))).toEqual([]);
      }
      // A reached entry is passive: it is not a relation seed, so its own edges are not followed.
      expect(result.candidates.find((row) => row.id === 'v21.event')?.tier).not.toBe(1);
    } finally { fixture.close(); }
  });

  it('does not diffuse when no rumor is drawn this turn', async () => {
    const fixture = openFixture(bundle);
    try {
      const base = makeSnap(fixture.index.revision);
      const snap = { ...base, state: { ...base.state, scene: { region: 'dongcang' as const, locationId: null, npcIds: [] } } };
      const result = await activate(makeReq(snap, '随便走走'), snap, fixture.view, { sceneEntered: true });
      expect(result.candidates.flatMap(({ hits }) => hits).filter(({ detail }) => detail.startsWith('rumor_draw'))).toEqual([]);
    } finally { fixture.close(); }
  });
});

describe('V2.1 optional body fields', () => {
  const core = { appearance: '青衣', obsession: '候船', habit: '掌灯', tenderness: '热水', boundary: '不替答应',
    voice: ['坐。', '等一等。', '慢慢说。'], arc: '照看渡口' };
  it('accepts legacy bodies and the new optional npc and adventure fields', () => {
    expect(CATEGORY_BODY_SCHEMAS.npc_core.safeParse(core).success).toBe(true);
    expect(CATEGORY_BODY_SCHEMAS.npc_core.safeParse({ ...core, gender: 'female', tierRole: 'rising_star', uniquenessTag: '雨夜借伞' }).success).toBe(true);
    expect(CATEGORY_BODY_SCHEMAS.npc_core.safeParse({ ...core, gender: 'other' }).success).toBe(false);
    expect(CATEGORY_BODY_SCHEMAS.npc_core.safeParse({ ...core, tierRole: 'emperor' }).success).toBe(false);
    expect(CATEGORY_BODY_SCHEMAS.npc_core.safeParse({ ...core, uniquenessTag: '' }).success).toBe(false);
    const archetype = { occupation: '渡工', surface: '寡言', motive: '还债', contradiction: '怕水', voice: '慢些。' };
    expect(CATEGORY_BODY_SCHEMAS.npc_archetype.safeParse(archetype).success).toBe(true);
    expect(CATEGORY_BODY_SCHEMAS.npc_archetype.safeParse({ ...archetype, gender: 'spirit' }).success).toBe(true);
    expect(CATEGORY_BODY_SCHEMAS.npc_archetype.safeParse({ ...archetype, tierRole: 'sect_pillar' }).success).toBe(false);
    const adventure = { trigger: '入夜', beats: ['点灯'], choices: ['留下'], consequence: '茶凉' };
    expect(CATEGORY_BODY_SCHEMAS.event_adventure.safeParse(adventure).success).toBe(true);
    expect(CATEGORY_BODY_SCHEMAS.event_adventure.safeParse({ ...adventure, drift: '改走水路', portals: ['渡口'] }).success).toBe(true);
    expect(CATEGORY_BODY_SCHEMAS.event_adventure.safeParse({ ...adventure, portals: [''] }).success).toBe(false);
  });
});

describe('V2.1 gate 4 machine values', () => {
  it('accepts gender, tierRole and adv_slot group keys without ascii findings, but still flags other ascii keys', () => {
    const f = lab();
    try {
      const npc = makeEntry('B20', 1);
      f.single('B20', { ...npc, body_json: { ...npc.body_json as object, gender: 'female', tierRole: 'mid_backbone' } });
      expect(f.check('B20', [4]).issues).toEqual([]);
      const archetype = makeEntry('B21', 1);
      f.single('B21', { ...archetype, body_json: { ...archetype.body_json as object, gender: 'spirit' } });
      expect(f.check('B21', [4]).issues).toEqual([]);
      f.single('B22', makeEntry('B22', 1, { group_key: 'adv_slot:loc.dongcang.baihong_city', timed_json: { cooldownTurns: 6 } }));
      expect(f.check('B22', [4]).issues).toEqual([]);
      f.single('B22', makeEntry('B22', 1, { group_key: 'ADV_SLOT:NPC' }));
      expect(codes(f.check('B22', [4]))).toContain('G4.ascii_abbrev');
    } finally { f.cleanup(); }
  });
});

describe('V2.1 G7 graph validator script', () => {
  const script = join(import.meta.dirname, '..', 'scripts', 'validate_m1_graph_g7.mjs');
  type Row = Record<string, unknown> & { id: string };
  function writePacks(root: string, packs: Record<string, { entries: Row[]; lore_relations: { src: string; dst: string; rel: string }[] }>) {
    for (const [dir, pack] of Object.entries(packs)) {
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, dir, 'bundle.json'), JSON.stringify({ ...pack, canon_facts: [] }));
    }
  }
  function healthy() {
    const regions = ['dongcang', 'xihuang', 'nanman', 'beihai'];
    const people = (prefix: string) => regions.flatMap((region) => [
      ...Array.from({ length: 4 }, (_, i) => ({ id: prefix + '.' + region + '.m' + i, region, body_json: { gender: 'male' } })),
      ...Array.from({ length: 5 }, (_, i) => ({ id: prefix + '.' + region + '.f' + i, region,
        body_json: { gender: 'female', uniquenessTag: prefix + region + i } })),
    ]);
    const ring = (rows: Row[], rel: string) => rows.flatMap((row, i) => [1, 2].map((step) => ({ src: row.id, dst: rows[(i + step) % rows.length]!.id, rel })));
    const b20 = people('npc');
    const b21 = people('arch');
    const b22: Row[] = Array.from({ length: 10 }, (_, i) => ({ id: 'event.' + i, region: 'dongcang', activation: 'keyword',
      location_id: i < 2 ? 'loc.a' : null, group_key: i < 2 ? 'adv_slot:loc.a' : null, timed_json: i < 2 ? { cooldownTurns: 3 } : {} }));
    const b24: Row[] = Array.from({ length: 10 }, (_, i) => ({ id: 'rumor.' + i, region: 'dongcang' }));
    const females = b20.filter(({ body_json }) => (body_json as { gender: string }).gender === 'female');
    return {
      B20_npc_core: { entries: b20, lore_relations: [...ring(b20, 'sworn'),
        ...females.map((row, i) => ({ src: row.id, dst: b21[i]!.id, rel: 'obsession_anchor' }))] },
      B21_npc_archetype: { entries: b21, lore_relations: ring(b21, 'member_of') },
      B22_event_adventure: { entries: b22, lore_relations: b22.map((row, i) => ({ src: row.id, dst: b22[(i + 1) % 10]!.id, rel: 'branches_to' })) },
      B24_rumor_lore: { entries: b24, lore_relations: b24.map((row, i) => ({ src: row.id, dst: b22[i]!.id, rel: 'seeds_event' })) },
    };
  }
  const run = (root: string, strict = true) => {
    try {
      return { code: 0, report: JSON.parse(execFileSync(process.execPath, [script, '--all', '--json', ...(strict ? ['--strict'] : []), '--pack-root', root], { encoding: 'utf8' })) };
    } catch (error) {
      const failed = error as { status: number; stdout: string };
      return { code: failed.status, report: JSON.parse(failed.stdout) };
    }
  };

  it('passes a balanced, connected graph and fails wild verbs and unslotted adventures under --strict', () => {
    const temp = tempDirectory();
    try {
      const good = join(temp.path, 'good');
      writePacks(good, healthy());
      const pass = run(good);
      expect(pass.report.gates.filter(({ ok }: { ok: boolean }) => !ok)).toEqual([]);
      expect(pass).toMatchObject({ code: 0, report: { ok: true } });
      expect(pass.report.gates.map(({ id }: { id: string }) => id)).toEqual(['G7.1', 'G7.2', 'G7.3', 'G7.4', 'G7.5', 'G7.6']);

      const bad = join(temp.path, 'bad');
      const packs = healthy();
      packs.B21_npc_archetype.lore_relations.push({ src: 'arch.dongcang.m0', dst: 'arch.dongcang.m1', rel: 'resides_at' });
      packs.B22_event_adventure.entries[1]!.group_key = null;
      writePacks(bad, packs);
      const fail = run(bad);
      expect(fail.code).toBe(1);
      expect(fail.report.ok).toBe(false);
      const failed = fail.report.gates.filter(({ ok }: { ok: boolean }) => !ok).map(({ id }: { id: string }) => id);
      expect(failed).toEqual(['G7.1', 'G7.4']);
      expect(run(bad, false).code).toBe(0);
    } finally { temp.cleanup(); }
  });
});
