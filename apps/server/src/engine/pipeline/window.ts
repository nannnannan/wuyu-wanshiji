import type { z } from 'zod';
import { ROLE_SPECS, roleWindowSettings } from '@wuyu/shared';
import type { CanonicalMessage, ContextConfig, InspectorSnapshot, PathNode, SceneNews, Uncertainty } from '@wuyu/shared';
import { chars, clampBudget } from '../../context/budget/index.ts';
import { hashText } from '../../context/inspector/index.ts';
import { FRONT_INSTRUCTIONS } from '../../context/profiles/index.ts';
import { RouterError } from '../../infra/router/index.ts';
import type { ModelCall } from '../../infra/router/index.ts';
import type { ModelClient, PreparedContext } from '../contracts/index.ts';
import type { FortuneArc } from '../../domain/world/index.ts';
import { assertPurity } from './purity.ts';
import type { WindowGrants, WindowRef } from './purity.ts';

export type ProbeRole = keyof typeof FRONT_INSTRUCTIONS;
export type LaneRole = ProbeRole | 'tiandao_judge';
export type FrontLaneReceipt = NonNullable<InspectorSnapshot['front']>['lanes'][number];
export type WindowReceipt = Pick<FrontLaneReceipt, 'stableHash' | 'cacheReadRatio'>;
export interface FrontEvidence {
  news: SceneNews[];
  localNews: SceneNews[];
  localCrises?: string[];
  activeCrises?: readonly {
    templateId: string;
    regions: readonly string[];
    villainNpcIds: readonly string[];
    factionIds: readonly string[];
  }[];
  jade: { ref: string; sender: string; text: string }[];
  report?: { text: string; offstage: string[] };
  actorPlans: ReadonlyMap<string, string>;
  sceneEntered?: boolean;
  fortune?: readonly FortuneArc[];
  notes?: readonly Uncertainty[];
}
export interface FrontContext {
  prepared: PreparedContext;
  config: ContextConfig;
  actors: readonly string[];
  input: string;
  recent: readonly PathNode[];
  evidence: FrontEvidence;
}
export interface LaneCall {
  router: ModelClient;
  signal: AbortSignal;
  taskId: string;
  attemptLifecycle?: ModelCall['attemptLifecycle'];
  onWindow(receipt: WindowReceipt): void;
  onViolation(note: Uncertainty): void;
}
type Part = { projection: string; text: string; refs: WindowRef[]; stable: boolean };
export const part = (projection: string, text: string, refs: WindowRef[] = [], stable = false): Part => ({ projection, text, refs, stable });

export async function scopedJson<S extends z.ZodType>(
  ctx: FrontContext, lane: LaneCall, role: ProbeRole, id: string, grants: WindowGrants, parts: Part[], name: string, schema: S,
  instruction: string = FRONT_INSTRUCTIONS[role],
): Promise<z.output<S>> {
  const spec = ROLE_SPECS[role];
  const safe = assertPurity({ role, scope: { kind: spec.purity.kind, id }, grants, parts }, { onViolation: lane.onViolation });
  const { cleaner } = ctx.prepared.deps;
  const join = (stable: boolean) => cleaner.prompt(safe.filter((item) => item.stable === stable).map(({ text }) => text).join('\n'), 0);
  const Z1 = '【职责】' + instruction;
  const Z2 = join(true);
  const tail = join(false);
  const messages: CanonicalMessage[] = [{ kind: 'system', zone: 'Z1', text: Z1, cacheBreakpoint: spec.cachePlan.includes('BP1') }];
  if (Z2) messages.push({ kind: 'system', zone: 'Z2', text: Z2, cacheBreakpoint: spec.cachePlan.includes('BP2') });
  messages.push({ kind: 'turn', role: 'user', text: tail || '按已给出的资料和职责输出。' });
  const stableHash = { Z1: hashText(Z1), ...(Z2 ? { Z2: hashText(Z2) } : {}) };
  lane.onWindow({ stableHash });
  const budget = lane.router.budgetFor?.(role);
  const settings = budget?.settings ?? roleWindowSettings(ctx.config, role);
  const { effectiveWindow } = clampBudget(settings);
  if ((budget?.estimateInputTokens ?? chars)(messages.map(({ text }) => text).join('')) > effectiveWindow) {
    throw new RouterError('param', { hint: 'context_window_exceeded' });
  }
  const result = await lane.router.call({ role, priority: spec.priority, scope: spec.purity.kind + ':' + id, taskId: lane.taskId,
    messages, signal: lane.signal, deadlineOwner: 'front', maxOutputTokens: settings.maxOutputTokens, stream: false,
    ...(lane.attemptLifecycle ? { attemptLifecycle: lane.attemptLifecycle } : {}),
    output: { type: 'json', name, schema } });
  const { inputTokens, cacheReadTokens } = result.usage;
  lane.onWindow({ stableHash, ...(inputTokens > 0 ? { cacheReadRatio: Math.min(1, cacheReadTokens / inputTokens) } : {}) });
  if (result.stopReason !== 'end' || result.degradation) throw new RouterError(result.stopReason === 'aborted' ? 'aborted' : 'parse');
  const parsed = schema.safeParse(result.json);
  if (!parsed.success) throw new RouterError('parse');
  return parsed.data;
}

export const recentFloors = (path: readonly PathNode[]) => path.filter(({ role }) => role !== 'system_note').slice(-6);
export const floorText = (recent: readonly PathNode[]) => recent.map(({ role, speaker, contentCanon }) =>
  (role === 'user' ? '玩家' : speaker ?? '叙事') + '：' + contentCanon).join('\n');
