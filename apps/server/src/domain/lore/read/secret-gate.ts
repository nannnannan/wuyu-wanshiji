import type { ProfileId, ReadSnapshot, RelationStage, SecretGate } from '@wuyu/shared';

const relations: readonly RelationStage[] = ['stranger', 'acquainted', 'friendly', 'confidant', 'jiaoxin', 'xindong', 'qingxin', 'daolv'];

export function secretGateOpens(id: string, gate: SecretGate, snap: ReadSnapshot, profile: ProfileId): boolean {
  if (profile === 'intent_gate' || (gate.profiles && !gate.profiles.includes(profile))) return false;
  // A judge's explicit grant is replayed with the branch, not written into the canonical gate.
  if (Object.hasOwn(snap.flags, 'secret.' + id) && snap.flags['secret.' + id] === 'full') return true;
  if (!(gate.flags?.length || gate.relationMin || gate.profiles?.length)) return false;
  if (gate.flags?.some((key) => {
    if (!Object.hasOwn(snap.flags, key)) return true;
    const value = snap.flags[key];
    return key === 'secret.' + id ? value !== 'full' : !value || value === 'false' || value === '0';
  })) return false;
  if (gate.relationMin) {
    const entityId = snap.npcMeta?.[id]?.entityId ?? id;
    const stage = snap.state.relations.find(({ a, b }) =>
      (a === 'player' && b === entityId) || (b === 'player' && a === entityId))?.stage;
    const minimum = relations.indexOf(gate.relationMin);
    if (!stage || (minimum < 0 ? stage !== gate.relationMin : relations.indexOf(stage) < minimum)) return false;
  }
  return true;
}
