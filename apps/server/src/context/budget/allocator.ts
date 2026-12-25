import type { Granularity, InspectorSnapshot, Placement, SlotId } from '@wuyu/shared';
import { compareText } from '../../domain/lore/read/index.ts';

const slots = ['A', 'B', 'C', 'D'] as const;
export type SlotSizes = Record<SlotId, number>;
type PositiveGranularity = Exclude<Granularity, 0>;
export type BudgetPlan = Readonly<SlotSizes & { total: number }>;

export interface BudgetItem {
  id: string;
  slot: SlotId;
  title: string;
  order: number;
  max: PositiveGranularity;
  allowIndex?: boolean;
  floor?: PositiveGranularity;
  render(granularity: PositiveGranularity): string;
}
export interface BudgetBlock {
  key: string;
  slot: SlotId;
  chars: number;
  mode?: 'floor' | 'clip' | 'optional';
  queue?: string;
}
export interface BudgetResult {
  placements: Placement[];
  lore: Record<SlotId, string>;
  blocks: ReadonlyMap<string, number>;
  indexLine: InspectorSnapshot['indexLine'];
  budget: InspectorSnapshot['budget'];
}

export class BudgetFloorError extends Error {
  readonly item: string;
  readonly slot: SlotId;
  readonly minimum: number;
  constructor(item: string, slot: SlotId, minimum: number) {
    super('Mandatory context does not fit slot ' + slot + ': ' + item + ' (' + minimum + ' chars)');
    this.name = 'BudgetFloorError';
    this.item = item;
    this.slot = slot;
    this.minimum = minimum;
  }
}

const largeCharsCache: [string, number][] = [];
export const chars = (text: string): number => {
  if (text.length >= 4096) {
    for (let i = 0; i < largeCharsCache.length; i++) {
      if (largeCharsCache[i]![0] === text) return largeCharsCache[i]![1];
    }
  }
  let count: number;
  if (!/[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(text)) count = text.length;
  else {
    count = 0;
    for (const _char of text) count++;
  }
  if (text.length >= 4096) {
    if (largeCharsCache.length >= 8) largeCharsCache.shift();
    largeCharsCache.push([text, count]);
  }
  return count;
};

export function clipText(text: string, limit: number): string {
  if (limit <= 0) return '';
  if (text.length <= limit) return text;
  const prefix: string[] = [];
  for (const char of text) {
    if (prefix.length === limit) return prefix.slice(0, -1).join('') + '…';
    prefix.push(char);
  }
  return text;
}

export function cutPublic(text: string, limit: number): string {
  const clipped = clipText(text, limit);
  if (clipped === text) return text;
  const last = Math.max(...['。', '！', '？', '；', '!', '?', '.', '\n'].map((char) => clipped.lastIndexOf(char)));
  return last >= 0 ? clipped.slice(0, last + 1).trimEnd() : clipped;
}

export function scaleBudget(base: BudgetPlan, total = base.total): BudgetPlan {
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(base.total) || base.total <= 0
    || slots.some((slot) => !Number.isSafeInteger(base[slot]) || base[slot] < 0)
    || slots.reduce((sum, slot) => sum + base[slot], 0) !== base.total) throw new Error('Invalid context budget');
  const values = slots.map((slot) => ({ slot, raw: base[slot] * total / base.total }));
  const caps = Object.fromEntries(values.map(({ slot, raw }) => [slot, Math.floor(raw)])) as SlotSizes;
  let remaining = total - slots.reduce((sum, slot) => sum + caps[slot], 0);
  for (const { slot } of values.sort((a, b) => (b.raw % 1) - (a.raw % 1) || compareText(a.slot, b.slot))) {
    if (remaining === 0) break;
    caps[slot]++;
    remaining--;
  }
  return { total, ...caps };
}

type Loans = { BtoC: number; DtoC: number; CtoD: number };
const sizes = (): SlotSizes => ({ A: 0, B: 0, C: 0, D: 0 });

export function allocateBudget(plan: BudgetPlan, items: readonly BudgetItem[], blocks: readonly BudgetBlock[] = [], sharedWindow = false): BudgetResult {
  const capacity = { ...scaleBudget(plan) };
  const ceiling: SlotSizes = { A: plan.A, B: Math.floor(plan.B * 5_500 / 4_000),
    C: Math.floor(plan.C * 6_500 / 4_500), D: Math.floor(plan.D * 6_500 / 4_500) };
  const used = sizes();
  const grants = new Map<string, number>();
  const selected = new Map<string, { placement: Placement; text: string; item: BudgetItem }>();

  function loans(u: SlotSizes): Loans | undefined {
    // In model contexts the four zones share one window. Explicit standalone slot plans retain their accounting.
    if (sharedWindow) return u.A + u.B + u.C + u.D <= plan.total ? { BtoC: 0, DtoC: 0, CtoD: 0 } : undefined;
    if (slots.some((slot) => u[slot] < 0 || u[slot] > ceiling[slot]) || u.B > capacity.B) return undefined;
    const Cneed = Math.max(0, u.C - capacity.C);
    const Dneed = Math.max(0, u.D - capacity.D);
    const BtoC = Math.min(Cneed, capacity.B - u.B);
    const DtoC = Cneed - BtoC;
    if (DtoC > Math.max(0, capacity.D - u.D) || Dneed > Math.max(0, capacity.C - u.C)) return undefined;
    return { BtoC, DtoC, CtoD: Dneed };
  }

  function take(slot: SlotId, amount: number): boolean {
    if (!loans({ ...used, [slot]: used[slot] + amount })) return false;
    used[slot] += amount;
    return true;
  }

  function place(item: BudgetItem, granularity: PositiveGranularity): boolean {
    const text = item.render(granularity);
    const size = chars(text);
    if (!size || !take(item.slot, size - (selected.get(item.id)?.placement.chars ?? 0))) return false;
    selected.set(item.id, { placement: { id: item.id, slot: item.slot, granularity, chars: size,
      ...(granularity < item.max ? { trimmedFrom: item.max } : {}) }, text, item });
    return true;
  }

  for (const block of blocks) {
    if (block.mode !== 'floor') continue;
    if (!take(block.slot, block.chars)) throw new BudgetFloorError(block.key, block.slot, block.chars);
    grants.set(block.key, block.chars);
  }
  for (const item of items) {
    if (item.floor === undefined) continue;
    if (item.floor > item.max || !place(item, item.floor)) throw new BudgetFloorError(item.id, item.slot, chars(item.render(item.floor)));
  }
  for (const block of blocks) {
    if (block.mode !== 'clip') continue;
    let low = 0;
    let high = Math.min(block.chars, (sharedWindow ? plan.total : ceiling[block.slot]) - used[block.slot]);
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (loans({ ...used, [block.slot]: used[block.slot] + mid })) low = mid;
      else high = mid - 1;
    }
    if (block.chars > 0 && low === 0) throw new BudgetFloorError(block.key, block.slot, 1);
    take(block.slot, low);
    grants.set(block.key, low);
  }

  function upgrade(slot: SlotId) {
    const list = items.filter((item) => item.slot === slot);
    if (slot === 'A' || slot === 'B') list.sort((a, b) => a.order - b.order);
    for (const item of list) {
      const current = selected.get(item.id)?.placement.granularity ?? 0;
      for (const grade of [3, 2, 1] as const) {
        if (grade <= item.max && grade > current && place(item, grade)) break;
      }
    }
  }

  upgrade('A');
  upgrade('B');
  const exhausted = new Set<string>();
  for (const block of blocks) {
    if (block.mode === 'floor' || block.mode === 'clip' || (block.queue && exhausted.has(block.queue))) continue;
    if (take(block.slot, block.chars)) grants.set(block.key, block.chars);
    else if (block.queue) exhausted.add(block.queue);
  }
  upgrade('C');
  upgrade('D');

  const indexLine: InspectorSnapshot['indexLine'] = {};
  const lines: Record<SlotId, string> = { A: '', B: '', C: '', D: '' };
  let count = 0;
  for (const item of items) {
    if (!sharedWindow && count === 20) break;
    if (selected.has(item.id) || item.slot === 'A' || item.allowIndex === false) continue;
    const names = indexLine[item.slot] ?? [];
    const name = item.title.replace(/\s+/gu, ' ').trim();
    if (!name || names.includes(name)) continue;
    const add = names.length === 0 ? '另有相关：' + name + '\n' : '、' + name;
    const size = chars(add);
    if (!take(item.slot, size)) continue;
    indexLine[item.slot] = [...names, name];
    lines[item.slot] = '另有相关：' + indexLine[item.slot]!.join('、') + '\n';
    selected.set(item.id, { placement: { id: item.id, slot: item.slot, granularity: 0, chars: size, trimmedFrom: item.max }, text: '', item });
    count++;
  }

  const order = [...selected.values()].sort((a, b) => a.item.order - b.item.order);
  const lore: Record<SlotId, string> = { A: '', B: '', C: '', D: '' };
  for (const { item, text } of order) lore[item.slot] += text;
  for (const slot of slots) lore[slot] += lines[slot];
  const { BtoC, DtoC, CtoD } = loans(used)!;
  if (sharedWindow) {
    // Shift unused space to zones which actually used it. The receipt still sums to the real window.
    let free = plan.total - used.A - used.B - used.C - used.D;
    for (const slot of slots) {
      const extra = Math.min(free, Math.max(0, capacity[slot] - used[slot]));
      capacity[slot] = used[slot] + extra;
      free -= extra;
    }
  }
  const borrowC = [BtoC ? 'B→C ' + BtoC : '', DtoC ? 'D→C ' + DtoC : ''].filter(Boolean);
  const budget: InspectorSnapshot['budget'] = {
    total: plan.total,
    A: [used.A, capacity.A], B: [used.B, capacity.B],
    C: borrowC.length ? [used.C, capacity.C, borrowC.join(', ')] : [used.C, capacity.C],
    D: CtoD ? [used.D, capacity.D, 'C→D ' + CtoD] : [used.D, capacity.D],
  };
  return { placements: order.map(({ placement }) => placement), lore, indexLine, budget, blocks: grants };
}
