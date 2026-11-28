import { ROLE_SPECS } from '@wuyu/shared';
import type { AgentRole, CanonicalMessage, Uncertainty } from '@wuyu/shared';
import type { Cleaner } from '../render/index.ts';
import { assertPurity } from './purity.ts';
import type { WindowGrants, WindowRef } from './purity.ts';

export function backgroundPart(projection: string, text: string, refs: WindowRef[] = [], stable = false) {
  return { projection, text, refs, stable };
}

export function backgroundWindow(role: AgentRole, id: string, instruction: string, grants: WindowGrants,
  parts: ReturnType<typeof backgroundPart>[], cleaner: Cleaner, onViolation?: (note: Uncertainty) => void): CanonicalMessage[] {
  const spec = ROLE_SPECS[role];
  const safe = assertPurity({ role, scope: { kind: spec.purity.kind, id }, parts, grants }, onViolation ? { onViolation } : {});
  const join = (stable: boolean) => cleaner.prompt(safe.filter((item) => item.stable === stable).map(({ text }) => text).join('\n'), 0);
  const stable = join(true);
  return [{ kind: 'system', zone: 'Z1', text: instruction, cacheBreakpoint: spec.cachePlan.includes('BP1') },
    ...(stable ? [{ kind: 'system' as const, zone: 'Z2' as const, text: stable, cacheBreakpoint: spec.cachePlan.includes('BP2') }] : []),
    { kind: 'turn', role: 'user', text: join(false) || '按给定资料完成本次工作。' }];
}
