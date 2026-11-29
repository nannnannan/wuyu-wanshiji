import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validatePacks } from '../apps/server/src/domain/lore/repository.ts';
import { expandSlotOwnership, LORE_PACK_BATCHES } from '../packages/shared/src/index.ts';
import { codes, lab, makeEntry, readCanonSlots } from './fixtures/lore-packs/validation.ts';

const slotRegistry = readCanonSlots();
const owner = expandSlotOwnership();
const slots = Object.entries(slotRegistry);
const ownSlot = (batch: string) => slots.find(([, id]) => owner.get(id) === batch)!;

describe('P2 gate 3: slot registry', () => {
  let f: ReturnType<typeof lab>;
  beforeEach(() => { f = lab(); });
  afterEach(() => f.cleanup());

  it('accepts a real matching partial binding and counts it once', () => {
    const entry = makeEntry('B07', 1);
    const [fills_slot, canon_ref] = ownSlot('B07');
    f.single('B07', entry, { slot_bindings: [{ entry_id: entry.id, fills_slot, canon_ref }] });
    expect(f.check('B07', [3])).toMatchObject({ ok: true, issues: [], stats: { slotsBound: 1 } });
  });

  it.each(['slot_unknown', 'canon_ref', 'owner', 'entry', 'batch_m1_incomplete'] as const)('reports G3.%s', (code) => {
    const entry = makeEntry('B07', 1);
    const [slot, ref] = ownSlot('B07');
    const [foreign, other] = ownSlot('B11');
    const binding = {
      entry_id: code === 'entry' ? 'loc.global.foreign_record' : entry.id,
      fills_slot: code === 'slot_unknown' ? 'SLOT:WY-V07-GEO-999-TEST' : code === 'owner' ? foreign : slot,
      canon_ref: code === 'canon_ref' || code === 'owner' ? other : ref,
    };
    f.single('B07', entry, { slot_bindings: [binding], milestones_completed: code === 'batch_m1_incomplete' ? ['M1'] : [] });
    const report = f.check('B07', [3]);
    expect(codes(report)).toContain('G3.' + code);
  });

  it('detects a duplicate binding across batches even when the other pack is out of current scope', () => {
    const [fills_slot, canon_ref] = ownSlot('B07');
    const a = makeEntry('B07', 1);
    const b = makeEntry('B11', 1);
    f.single('B07', a, { slot_bindings: [{ entry_id: a.id, fills_slot, canon_ref }] });
    f.single('B11', b, { slot_bindings: [{ entry_id: b.id, fills_slot, canon_ref }] });
    expect(f.check('B07', [3])).toMatchObject({ ok: false, stats: { slotsBound: 0 },
      issues: [expect.objectContaining({ code: 'G3.duplicate', batch: 'B07' })] });
  });

  it('fails the real 262-slot all-M1 threshold at 261 and passes on the last real binding', () => {
    const missing = slots.at(-1)!;
    for (const { code } of LORE_PACK_BATCHES) {
      const entry = makeEntry(code, 1);
      const slot_bindings = slots.filter((pair) => pair !== missing && owner.get(pair[1]) === code)
        .map(([fills_slot, canon_ref]) => ({ entry_id: entry.id, fills_slot, canon_ref }));
      f.single(code, entry, { slot_bindings });
    }
    const opts = { ...f.files, mode: 'all', milestone: 'M1', gates: [3] } as const;
    expect(validatePacks(opts)).toMatchObject({
      ok: false, stats: { slotsBound: 261 }, issues: [expect.objectContaining({ code: 'G3.global_incomplete' })],
    });
    const batch = owner.get(missing[1])!;
    const entry = makeEntry(batch, 1);
    f.single(batch, entry, { slot_bindings: slots.filter(([, ref]) => owner.get(ref) === batch)
      .map(([fills_slot, canon_ref]) => ({ entry_id: entry.id, fills_slot, canon_ref })) });
    expect(validatePacks(opts)).toMatchObject({ ok: true, issues: [], stats: { slotsBound: 262 } });
  });
});
