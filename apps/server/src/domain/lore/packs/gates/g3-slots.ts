import { issue } from '../validation-types.ts';
import type { GateContext, Issue, PackView } from '../validation-types.ts';

type Binding = NonNullable<PackView['meta']>['slot_bindings'][number];
function claims(ctx: GateContext): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { meta } of ctx.allPacks) for (const { fills_slot } of meta?.slot_bindings ?? []) {
    counts.set(fills_slot, (counts.get(fills_slot) ?? 0) + 1);
  }
  return counts;
}

function bindingEntry(ctx: GateContext, pack: PackView, binding: Binding) {
  return pack.members.get(binding.entry_id) ?? (ctx.mode === 'shard' ? pack.unmerged.get(binding.entry_id) : undefined);
}
function validBinding(ctx: GateContext, pack: PackView, binding: Binding, counts: ReadonlyMap<string, number>) {
  return ctx.slots.get(binding.fills_slot) === binding.canon_ref && ctx.slotOwners.get(binding.canon_ref) === pack.batch.code
    && counts.get(binding.fills_slot) === 1 && bindingEntry(ctx, pack, binding)?.entry.status === 'canon';
}

export function countBoundSlots(ctx: GateContext, packs: readonly PackView[] = ctx.packs) {
  const counts = claims(ctx);
  const bound = new Set<string>();
  for (const pack of packs) {
    const inView = new Set(pack.entries.map(({ entry }) => entry.id));
    for (const binding of pack.meta?.slot_bindings ?? []) {
      if (inView.has(binding.entry_id) && validBinding(ctx, pack, binding, counts)) bound.add(binding.fills_slot);
    }
  }
  return bound.size;
}

export function gate3(ctx: GateContext): Issue[] {
  const result: Issue[] = [];
  const counts = claims(ctx);
  const slotsByBatch = new Map<string, number>();
  for (const canonRef of ctx.slots.values()) {
    const owner = ctx.slotOwners.get(canonRef);
    if (owner) slotsByBatch.set(owner, (slotsByBatch.get(owner) ?? 0) + 1);
  }
  for (const pack of ctx.packs) {
    if (!pack.meta) continue;
    const batch = pack.batch.code;
    let valid = 0;
    for (const [i, binding] of pack.meta.slot_bindings.entries()) {
      const { fills_slot, canon_ref, entry_id } = binding;
      const from = bindingEntry(ctx, pack, binding);
      const at = { batch, shard: from?.origin?.file, entry_id, field: 'pack-meta.slot_bindings.' + i };
      const expected = ctx.slots.get(fills_slot);
      if (!expected) result.push(issue(3, 'G3.slot_unknown', '槽位不在正典索引中', at));
      else if (expected !== canon_ref) result.push(issue(3, 'G3.canon_ref', '槽位与正典条目不对应', at));
      if (ctx.slotOwners.get(canon_ref) !== batch) result.push(issue(3, 'G3.owner', '正典槽位不归本批核销', at));
      if ((counts.get(fills_slot) ?? 0) > 1) result.push(issue(3, 'G3.duplicate', '同一槽位被绑定多次', at));
      if (!from) result.push(issue(3, 'G3.entry', '槽位绑定的条目不是本批条目', at));
      if (validBinding(ctx, pack, binding, counts)) valid++;
    }
    const target = slotsByBatch.get(batch) ?? 0;
    if (pack.meta.milestones_completed.includes('M1') && valid !== target) result.push(issue(3, 'G3.batch_m1_incomplete',
      '已宣布 M1 完成，但本批只核销 ' + valid + '/' + target + ' 个归口槽位', { batch, field: 'pack-meta.slot_bindings' }));
  }
  if (ctx.mode === 'all' && ctx.milestone !== null) {
    const bound = countBoundSlots(ctx);
    if (bound !== 262) result.push(issue(3, 'G3.global_incomplete', '全库累计只核销 ' + bound + '/262 个正典槽位'));
  }
  return result;
}
