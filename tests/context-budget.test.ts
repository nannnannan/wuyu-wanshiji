import fc from 'fast-check';
import { expect, it } from 'vitest';
import { allocateBudget, BudgetFloorError, chars, cutPublic, scaleBudget } from '../apps/server/src/context/budget/index.ts';
import type { BudgetBlock, BudgetItem } from '../apps/server/src/context/budget/index.ts';
import type { SlotId } from '../packages/shared/src/index.ts';

const base = { total: 15_000, A: 2_000, B: 4_000, C: 4_500, D: 4_500 };
const blocks: BudgetBlock[] = [
  { key: 'prefix', slot: 'A', chars: 180, mode: 'floor' },
  { key: 'player', slot: 'B', chars: 70, mode: 'floor' },
  { key: 'current', slot: 'C', chars: 75, mode: 'floor' },
  { key: 'bonds_and_recent_four', slot: 'D', chars: 1_200, mode: 'floor' },
];
const make = (i: number, slot: SlotId, sizes: [number, number, number], floor?: BudgetItem['floor']): BudgetItem => ({
  id: 'row-' + i, title: '条' + i, slot, order: i, max: 3, ...(floor ? { floor } : {}),
  render: (grade) => '𠮷'.repeat(sizes[grade - 1]!),
});

it('keeps all feasible floors and never exceeds the actual hard total in 1,000 randomized allocations', () => {
  const list = fc.array(fc.record({
    slot: fc.constantFrom('A', 'B', 'C', 'D'), mini: fc.integer({ min: 16, max: 130 }),
    medium: fc.integer({ min: 130, max: 750 }), full: fc.integer({ min: 750, max: 2_800 }),
  }), { minLength: 1, maxLength: 48 });
  fc.assert(fc.property(fc.integer({ min: 8_000, max: 32_000 }), fc.integer({ min: 0, max: 12_000 }), list, (total, inputSize, rows) => {
    const plan = scaleBudget(base, total);
    const required = [
      make(-6, 'A', [20, 60, 140], 3), make(-5, 'B', [20, 200, 850], 2),
      make(-4, 'B', [20, 200, 750], 2), make(-3, 'B', [20, 120, 950], 1),
      make(-2, 'C', [40, 180, 2_000], 1), make(-1, 'C', [100, 890, 2_500], 1),
    ];
    const others = rows.map(({ slot, mini, medium, full }, i) =>
      make(i, slot, [mini, medium, full], slot === 'C' && i < 8 ? 1 : undefined));
    const extra = [...blocks, { key: 'big_input', slot: 'D', chars: inputSize, mode: 'clip' } as const];
    const out = allocateBudget(plan, [...required, ...others], extra);
    const usage = ['A', 'B', 'C', 'D'] as const;
    const actual = usage.reduce((sum, slot) => sum + chars(out.lore[slot]), 0)
      + [...out.blocks.values()].reduce((sum, n) => sum + n, 0);
    expect(actual).toBe(usage.reduce((sum, slot) => sum + out.budget[slot][0], 0));
    expect(actual).toBeLessThanOrEqual(total);
    for (const row of [...required, ...others.filter(({ floor }) => floor)]) {
      expect(out.placements.find(({ id }) => id === row.id)?.granularity).toBeGreaterThanOrEqual(row.floor!);
    }
    expect(blocks.every((block) => out.blocks.get(block.key) === block.chars)).toBe(true);
    expect(Object.values(out.indexLine).flat().length).toBeLessThanOrEqual(20);
  }), { numRuns: 1_000, seed: 20261127 });
});

it('uses only the permitted B→C and C↔D loans and never lends from A', () => {
  const fixed = (slot: SlotId, chars: number): BudgetBlock => ({ key: slot, slot, chars, mode: 'floor' });
  expect(allocateBudget(base, [], [fixed('B', 3_900), fixed('C', 5_100), fixed('D', 4_000)]).budget.C)
    .toEqual([5_100, 4_500, 'B→C 100, D→C 500']);
  expect(allocateBudget(base, [], [fixed('D', 5_200), fixed('C', 3_800)]).budget.D)
    .toEqual([5_200, 4_500, 'C→D 700']);
  expect(() => allocateBudget(base, [], [fixed('A', 2_001)])).toThrow(BudgetFloorError);
  expect(() => allocateBudget(base, [], [fixed('B', 4_001)])).toThrow(BudgetFloorError);
  expect(() => allocateBudget(base, [], [fixed('C', 6_501)])).toThrow(BudgetFloorError);
});

it('tries four granularities, accounts the whole index line, and caps it at twenty names', () => {
  const rows = [make(0, 'C', [40, 200, 9_000]), make(1, 'C', [100, 9_000, 10_000]),
    ...Array.from({ length: 25 }, (_, i) => make(i + 2, 'C', [7_000, 8_000, 9_000]))];
  const out = allocateBudget(base, rows);
  expect(out.placements[0]).toMatchObject({ id: 'row-0', granularity: 2, trimmedFrom: 3 });
  expect(out.placements[1]).toMatchObject({ id: 'row-1', granularity: 1, trimmedFrom: 3 });
  expect(out.placements[2]).toMatchObject({ id: 'row-2', granularity: 0, trimmedFrom: 3 });
  expect(out.indexLine.C).toHaveLength(20);
  expect(out.lore.C.match(/另有相关：/gu)).toHaveLength(1);
  expect(out.budget.C[0]).toBe(chars(out.lore.C));
  expect(cutPublic('一盏灯。再看另一座桥。', 9)).toBe('一盏灯。');
});

it('fails explicitly if even the required grade cannot fit', () => {
  expect(() => allocateBudget(scaleBudget(base, 8_000), [make(0, 'C', [3_980, 4_010, 10_000], 1)]))
    .toThrow(BudgetFloorError);
});
