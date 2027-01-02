import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import {
  BatchCodeSchema, CanonSlotIdSchema, compareUtf16, expandSlotOwnership, LintRuleIdSchema, LORE_PACK_BATCHES,
  MilestoneSchema, normTitle, PackMetaSchema, SEED_CATEGORY_CODES, ShardFileSchema, SLOT_OWNERSHIP, TAXONOMY, WaveSchema,
} from '../packages/shared/src/index.ts';

// Neon §4.2, with prefixes checked against Opus §3.5. Pairs are entries,shards.
const expected = `B01 law_cosmology law W1 law 24,1 36,1 40,1 40,1 140,4 10
B02 realm_tribulation law W1 realm 30,1 50,1 60,2 70,2 210,6 16
B03 obsession_heart law W1 heart 35,1 65,2 80,2 184,5 364,10 5
B04 calendar_custom law W1 custom 48,2 96,2 126,3 150,3 420,10 4
B05 currency_trade arts_items W1 economy 25,1 45,1 50,1 50,1 170,4 2
B06 natal_talent arts_items W1 talent 42,2 68,2 80,2 90,2 280,8 3
B07 location_city realm_force W2-A loc 140,5 320,8 480,11 660,14 1600,38 27
B08 secret_realm realm_force W2-B secret 54,2 106,3 160,4 220,5 540,14 11
B09 celestial_court realm_force W2-B court 30,1 60,2 80,2 110,3 280,8 8
B10 underworld_reincarnation realm_force W2-B underworld 30,1 60,2 80,2 110,3 280,8 5
B11 sect_force realm_force W3-A sect 112,4 224,6 336,8 472,11 1144,29 27
B12 herb_flora arts_items W3-A herb 90,3 210,5 310,7 430,9 1040,24 1
B13 spirit_beast beings W3-A beast 85,3 196,5 294,7 405,9 980,24 3
B14 material_ore arts_items W3-B ore 80,2 190,5 300,7 390,9 960,23 1
B15 art_technique arts_items W4 art 168,6 336,8 504,11 672,14 1680,39 6
B16 treasure_artifact arts_items W4 treasure 126,4 252,6 378,9 504,11 1260,30 14
B17 pill_medicine arts_items W4 pill 95,3 205,5 312,7 408,9 1020,24 2
B18 formation_array arts_items W4 formation 75,2 165,4 255,6 345,8 840,20 2
B19 talisman_puppet_gu arts_items W4 craft 92,3 200,5 300,7 408,9 1000,24 3
B20 npc_core beings W5-A npc 84,4 126,5 140,5 314,11 664,25 26
B21 npc_archetype beings W5-B archetype 245,7 490,12 735,16 1020,22 2490,57 3
B22 event_adventure events W6 event 180,6 360,9 600,14 750,17 1890,46 7
B23 event_tianmo events W6 macro 45,2 85,2 120,3 150,4 400,11 7
B24 rumor_lore events W6 rumor 165,5 255,6 480,11 700,16 1600,38 69`.split('\n').map((line) => line.split(' '));
const alignmentBatches = ['B11', 'B15', 'B16', 'B20', 'B21'];
const forcedRegions = ['B11', 'B16', 'B20', 'B21'];
const batchByCode = new Map(LORE_PACK_BATCHES.map((row) => [row.code, row]));

describe('P1 pack data contract', () => {
  it('exports strict schemas and accepts only a prefix of completed milestones', () => {
    const header = {
      schema_version: 1, batch_code: 'B01', category: 'law_cosmology', wave: 'W1', shards: [], bundle_sha256: null,
    };
    for (const milestones_completed of [[], ['M1'], ['M1', 'M2'], ['M1', 'M2', 'M3'], ['M1', 'M2', 'M3', 'M4']]) {
      const result = PackMetaSchema.parse({ ...header, milestones_completed });
      expect(result).toMatchObject({ scope_members: [], slot_bindings: [], leak_terms_guard: [], canon_counterparts: [],
        sealed_secrets: [], lint_allow: [] });
    }
    for (const milestones_completed of [['M2'], ['M2', 'M1'], ['M1', 'M1'], ['M1', 'M3']]) {
      expect(PackMetaSchema.safeParse({ ...header, milestones_completed }).success).toBe(false);
    }
    expect(PackMetaSchema.safeParse({ ...header, milestones_completed: [], extra: true }).success).toBe(false);
    expect(PackMetaSchema.safeParse({ ...header, milestones_completed: [], bundle_sha256: '0'.repeat(63) }).success).toBe(false);
    expect(BatchCodeSchema.safeParse('B25').success).toBe(false);
    expect(WaveSchema.safeParse('W2').success).toBe(false);
    expect(ShardFileSchema.safeParse('S01_m4_name_01.bundle.json').success).toBe(true);
    expect(ShardFileSchema.safeParse('S1_m1_Name.bundle.json').success).toBe(false);
    expect(LintRuleIdSchema.options).toHaveLength(13);
    expect(normTitle('ＡＢ　Ｃ\u200b，「法·则」! ')).toBe('abc法则');
    expect(['\uE000', '𠀀', 'a', 'Z'].sort(compareUtf16)).toEqual(['Z', 'a', '𠀀', '\uE000']);
  });
});

describe('P1 pack registry', () => {
  it('matches all 24 categories, divisions, waves, ID prefixes and milestone increments and totals', () => {
    expect(LORE_PACK_BATCHES).toHaveLength(24);
    expect(new Set(LORE_PACK_BATCHES.map(({ category }) => category))).toEqual(new Set(SEED_CATEGORY_CODES));
    expect(LORE_PACK_BATCHES.map(({ code }) => code)).toEqual(expected.map(([code]) => code));
    const totalsByMilestone = MilestoneSchema.options.map(() => ({ entries: 0, shards: 0 }));
    for (const [code, category, division, wave, prefix, ...pairs] of expected) {
      const batch = batchByCode.get(code!)!;
      expect(BatchCodeSchema.parse(code)).toBe(batch.code);
      expect(batch).toMatchObject({ category, division, wave, idPrefix: prefix });
      expect(batch.division).toBe(TAXONOMY.find((row) => row.code === batch.category)?.division);
      const { entries, shards } = MilestoneSchema.options.reduce((total, milestone, i) => {
        const stage = batch.milestones[milestone];
        expect([stage.entries, stage.shards].join(',')).toBe(pairs[i]);
        expect(stage.entries).toBeGreaterThanOrEqual(stage.shards * batch.shardSize.min);
        expect(stage.entries).toBeLessThanOrEqual(stage.shards * batch.shardSize.max);
        totalsByMilestone[i]!.entries += stage.entries;
        totalsByMilestone[i]!.shards += stage.shards;
        return { entries: total.entries + stage.entries, shards: total.shards + stage.shards };
      }, { entries: 0, shards: 0 });
      expect([entries, shards].join(',')).toBe(pairs[4]);
    }
    expect(totalsByMilestone).toEqual([
      { entries: 2100, shards: 71 }, { entries: 4200, shards: 107 },
      { entries: 6300, shards: 148 }, { entries: 8652, shards: 198 },
    ]);
    expect(totalsByMilestone.reduce(([e, s], t) => [e! + t.entries, s! + t.shards], [0, 0])).toEqual([21252, 524]);
  });

  it('uses a complete acyclic upstream closure with only the planned same-wave precedences', () => {
    const before: Record<string, string[]> = {
      'W2-B': ['B07'], 'W3-B': ['B11', 'B12', 'B13'], 'W5-B': ['B20'],
    };
    // V2.1 §3.4: W6 is the chain B22 -> B23 -> B24.
    const sameWave: Record<string, string[]> = { B23: ['B22'], B24: ['B22', 'B23'] };
    for (const batch of LORE_PACK_BATCHES) {
      const expectedClosure = LORE_PACK_BATCHES.filter((row) => row.wave[1]! < batch.wave[1]!
        || before[batch.wave]?.includes(row.code) || sameWave[batch.code]?.includes(row.code)).map(({ code }) => code);
      expect(batch.dependsOn).toEqual(expectedClosure);
      for (const upstream of batch.dependsOn) {
        const earlier = batchByCode.get(upstream)!;
        if (earlier.wave === batch.wave) expect(earlier.code < batch.code).toBe(true);
        else expect(WaveSchema.options.indexOf(earlier.wave)).toBeLessThan(WaveSchema.options.indexOf(batch.wave));
        expect(earlier.dependsOn.every((ancestor) => batch.dependsOn.includes(ancestor))).toBe(true);
      }
    }
    expect(batchByCode.get('B22')?.dependsOn).toHaveLength(21);
    expect(batchByCode.get('B23')?.dependsOn.at(-1)).toBe('B22');
    expect(batchByCode.get('B24')?.dependsOn.slice(-2)).toEqual(['B22', 'B23']);
  });

  it('locks shard-size exceptions, fixed regions, the forbidden grade and the sole flavor-probability batch', () => {
    expect(batchByCode.get('B09')).toMatchObject({ idRegionSegment: 'zhongtian_only', fixed: { region: 'zhongtian', alignment: 'tianting' } });
    expect(batchByCode.get('B10')).toMatchObject({ idRegionSegment: 'zhongtian_only', fixed: { region: 'zhongtian', alignment: 'difu' } });
    expect(LORE_PACK_BATCHES.filter(({ idRegionSegment }) => idRegionSegment !== 'region').map(({ code }) => code))
      .toEqual(['B09', 'B10']);
    expect(batchByCode.get('B16')?.forbidTreasureGrades).toEqual(['zhenjie']);
    expect(LORE_PACK_BATCHES.filter(({ flavorProb }) => flavorProb).map(({ code }) => code)).toEqual(['B24']);
    expect(LORE_PACK_BATCHES.filter(({ shardSize: { min, max } }) => min !== 20 || max !== 50)
      .map(({ code, shardSize: { min, max } }) => [code, min, max])).toEqual([
      ['B07', 22, 48], ['B20', 19, 30], ['B21', 35, 47], ['B22', 30, 45],
    ]);
  });

  it('locks exact alignment quotas (base 4:1:2 + V3.0 demonic expansion + V4.0 M16 faction-alignment sync)', () => {
    const targets: readonly (readonly [number, number, number])[] = [
      [509, 128, 283], [960, 240, 480], [557, 140, 282], [308, 77, 178], [1000, 250, 540],
    ];
    const milestoneOverrides: Partial<Record<string, Partial<Record<string, readonly [number, number, number]>>>> = {
      B11: { M3: [337, 85, 173] },
      B16: { M3: [373, 94, 190] },
    };
    expect(LORE_PACK_BATCHES.filter(({ alignmentQuota }) => alignmentQuota).map(({ code }) => code)).toEqual(alignmentBatches);
    alignmentBatches.forEach((code, index) => {
      const quota = batchByCode.get(code)!.alignmentQuota!;
      const isPath = code === 'B15';
      const expected = {
        field: isPath ? 'body.path' : 'alignment',
        buckets: ['zheng', isPath ? 'neutral' : 'zhongli', 'mo'],
        ratio: [4, 1, 2],
        targetM4: targets[index],
        ...(milestoneOverrides[code] ? { milestones: milestoneOverrides[code] } : {}),
      };
      expect(quota).toEqual(expected);
      const [zheng, neutral, mo] = quota.targetM4;
      expect(zheng).toBeLessThanOrEqual(4 * neutral);
      expect(zheng).toBeGreaterThanOrEqual(4 * neutral - 3);
      expect(mo).toBeGreaterThanOrEqual(2 * neutral);
    });
  });

  it('enforces only the four R5′ batches and keeps the original combined buckets', () => {
    expect(LORE_PACK_BATCHES.filter(({ regionQuotaEnforced }) => regionQuotaEnforced).map(({ code }) => code)).toEqual(forcedRegions);
    expect(LORE_PACK_BATCHES.filter(({ regionQuotaEnforced, regionQuotaM4 }) => regionQuotaEnforced && regionQuotaM4)
      .map(({ code }) => code)).toEqual(forcedRegions);
    const quotas = (code: string) => batchByCode.get(code)?.regionQuotaM4?.map(({ buckets, count }) => [buckets.join('+'), count]);
    expect(quotas('B11')).toEqual([['dongcang', 265], ['xihuang', 260], ['nanman', 265], ['beihai', 240], ['global+waihai', 114]]);
    expect(quotas('B16')).toEqual([['dongcang', 240], ['xihuang', 240], ['nanman', 240], ['beihai', 240], ['waihai', 140], ['zhongtian+global', 160]]);
    expect(quotas('B20')).toEqual([['dongcang', 145], ['xihuang', 145], ['nanman', 137], ['beihai', 128], ['zhongtian', 74], ['waihai+global', 35]]);
    expect(batchByCode.get('B20')?.regionQuotaMilestones?.M1?.map(({ count }) => count)).toEqual([19, 19, 19, 17, 5, 5]);
    expect(batchByCode.get('B20')?.regionQuotaMilestones?.M2?.map(({ count }) => count)).toEqual([51, 49, 49, 41, 11, 9]);
    expect(quotas('B21')).toEqual([['dongcang', 548], ['xihuang', 548], ['nanman', 548], ['beihai', 488], ['zhongtian', 174], ['waihai+global', 184]]);
    expect(quotas('B15')).toBeUndefined();
  });

  it('sums each transcribed disjoint bucket group to its batch total', () => {
    for (const { code, milestones, regionQuotaM4, regionQuotaMilestones } of LORE_PACK_BATCHES) {
      if (!regionQuotaM4) continue;
      const counts = regionQuotaM4.map(({ count }) => count);
      const buckets = regionQuotaM4.flatMap((group) => group.buckets);
      const bucketKeys = regionQuotaM4.map((group) => group.buckets.join('+'));
      expect(regionQuotaM4.every((group) => group.buckets.length > 0), code).toBe(true);
      expect(new Set(buckets).size, code).toBe(buckets.length);
      expect(counts.every((n) => Number.isInteger(n) && n >= 0), code).toBe(true);
      expect(counts.reduce((a, b) => a + b, 0), code).toBe(Object.values(milestones).reduce((sum, stage) => sum + stage.entries, 0));
      let cumulative = 0;
      for (const m of MilestoneSchema.options) {
        cumulative += milestones[m].entries;
        const stageQuota = regionQuotaMilestones?.[m];
        if (!stageQuota) continue;
        expect(stageQuota.map((group) => group.buckets.join('+')), `${code} ${m}`).toEqual(bucketKeys);
        expect(stageQuota.reduce((sum, group) => sum + group.count, 0), `${code} ${m}`).toBe(cumulative);
      }
    }
  });

  it('assigns all and only the 262 real canon slots, one per entry, in the exact per-batch counts', () => {
    const index = JSON.parse(readFileSync(join(WORKSPACE_ROOT, '世界观正典', 'canon_index.json'), 'utf8')) as {
      slot_registry: Record<string, string>; entries: { id: string; slots: string[] }[];
    };
    const ownership = expandSlotOwnership();
    expect(ownership.size).toBe(262);
    expect(Object.keys(SLOT_OWNERSHIP)).toEqual(expected.map(([code]) => code));
    expect(new Set(ownership.keys())).toEqual(new Set(Object.values(index.slot_registry)));
    expect(index.entries).toHaveLength(262);
    for (const { id, slots } of index.entries) {
      expect(slots).toHaveLength(1);
      expect(index.slot_registry[CanonSlotIdSchema.parse(slots[0])]).toBe(id);
    }
    const counts = Map.groupBy(ownership, ([, code]) => code);
    for (const [code, ...rest] of expected) expect(counts.get(code!)?.length, code).toBe(Number(rest.at(-1)));
    expect(ownership.get('WY-V07-GEO-026')).toBe('B14');
    expect(ownership.get('WY-V09-FAC-022')).toBe('B22');
    expect(ownership.get('WY-V10-FIG-018')).toBe('B21');
    expect(ownership.get('WY-V11-PRV-044')).toBe('B24');
  });
});
