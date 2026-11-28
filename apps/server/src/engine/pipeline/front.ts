import { ROLE_SPECS } from '@wuyu/shared';
import type { ContextConfig, FrontPipelineConfigSchema, InspectorSnapshot, Intent, LorePick, NpcIntent, Recall, SceneAmbience,
  Undercurrent, Uncertainty, UnlockSuggestion } from '@wuyu/shared';
import type { z } from 'zod';
import { activate, activePath, currentInput } from '../../context/activate/index.ts';
import { frontScenePrefix, sceneActors } from '../../context/layout/index.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import { schedule } from '../contracts/index.ts';
import type { EngineClock, ModelClient, PreparedContext, VerdictDraft } from '../contracts/index.ts';
import { defaultIntent, npcIntent } from './npc-intent.ts';
import { fallbackLore, probeLore, shardLore } from './probe-lore.ts';
import type { LoreShard } from './probe-lore.ts';
import { emptyRecall, probeMemory } from './probe-memory.ts';
import { staticScene, stewardScene } from './scene.ts';
import { emptyUndercurrent, lockedTerms, probeUndercurrent, readSceneSecrets, replayTerms } from './undercurrent.ts';
import { createLeakGuard } from './leak-guard.ts';
import { PurityViolation } from './purity.ts';
import { recentFloors } from './window.ts';
import type { FrontContext, FrontEvidence, FrontLaneReceipt, LaneCall, LaneRole, WindowReceipt } from './window.ts';

type Config = z.output<typeof FrontPipelineConfigSchema>;
export type FrontLane = { role: LaneRole; id: string; scope: string; label: string };
type PlanLane = FrontLane & { shard?: LoreShard };

/** One topic, location or person per window. Never batch actors to save calls. All roles start in the same turn of the event loop. */
export function planFrontLanes(shards: readonly LoreShard[], actors: readonly string[], sceneId: string,
  userNodeId: string, intent: Intent): PlanLane[] {
  const lane = (role: LaneRole, id: string, suffix = ''): FrontLane => ({ role, id, scope: ROLE_SPECS[role].scopeKind + ':' + id, label: role + suffix });
  return [
    ...shards.map((shard) => ({ ...lane('probe.lore', shard.id, '#' + shard.id), shard })),
    lane('probe.undercurrent', sceneId), lane('probe.memory', sceneId), lane('steward.scene', sceneId),
    ...[...new Set(actors)].sort().map((id) => lane('npc_intent', id, ':' + id)),
    ...(intent === 'daily' || intent === 'ooc' ? [] : [lane('tiandao_judge', userNodeId)]),
  ];
}

export type FrontTaskOutcome = 'ok' | 'error' | 'timeout' | 'aborted';
export interface FrontTaskStore {
  start(plan: FrontLane, lockedLoreIds?: readonly string[]): string;
  settle(id: string, status: FrontTaskOutcome, value?: unknown, lockedLoreIds?: readonly string[]): void;
}

type Value =
  | { role: 'probe.lore'; output: LorePick[] }
  | { role: 'probe.undercurrent'; output: Undercurrent }
  | { role: 'probe.memory'; output: Recall }
  | { role: 'steward.scene'; output: SceneAmbience }
  | { role: 'npc_intent'; output: NpcIntent }
  | { role: 'tiandao_judge'; output: VerdictDraft };
type Slot = {
  plan: PlanLane; taskId: string; controller: AbortController; receipt?: WindowReceipt;
  status?: FrontTaskOutcome; settledMs?: number; result?: Value; lockedLoreIds?: readonly string[];
};
export interface JudgeLane extends LaneCall {
  scope: string;
  secretIds: ReadonlySet<string>;
  unlockSuggest(): readonly UnlockSuggestion[];
  stripLockedSentences(text: string): string;
}
interface FrontInput {
  userNodeId: string; intent: Intent; prepared: PreparedContext; world: ReadonlyDb; context: ContextConfig; config: Config;
  clock: EngineClock; signal: AbortSignal; router: ModelClient; tasks: FrontTaskStore;
  evidence(actors: readonly string[]): FrontEvidence;
  judge(lane: JudgeLane): Promise<VerdictDraft>;
  fallbackJudge(): VerdictDraft;
}

export const replayLeakGuard = (world: ReadonlyDb, ids: readonly string[]) => createLeakGuard(replayTerms(world, ids));

export async function runFront(input: FrontInput) {
  const { prepared, world, context: config, clock, signal, router, tasks } = input;
  const { req, snap, deps } = prepared;
  const actors = sceneActors(snap, deps.lore);
  const ctx: FrontContext = { prepared, config, actors, input: currentInput(req, snap), recent: recentFloors(activePath(snap)), evidence: input.evidence(actors) };
  const notes: Uncertainty[] = [...ctx.evidence.notes ?? []];
  const onViolation = (note: Uncertainty) => { notes.push(note); };
  const prefix = frontScenePrefix(snap, deps, actors, onViolation);
  const activation = await activate(req, snap, deps.lore, { ...(deps.vector ? { vector: deps.vector } : {}) });
  // Legacy gates may cap distant/deceased entries at namecard-only. C4 never turns those into a full excerpt.
  const pool = activation.ranked.filter(({ maxGranularity }) => maxGranularity > 1).slice(0, config.lorePool);
  const records = readSceneSecrets(world, ctx, pool.map(({ id }) => id));
  const terms = lockedTerms(records);
  const lockedLoreIds = [...new Set(terms.map(({ loreId }) => loreId))];
  const guard = createLeakGuard(terms);
  const sceneId = snap.state.scene.locationId ?? snap.state.scene.region;
  const plans = planFrontLanes(shardLore(pool, config.loreShards), actors, sceneId, input.userNodeId, input.intent);

  const begin = clock.now();
  const elapsed = () => Math.max(0, Math.round(clock.now() - begin));
  const hard = input.config.safetyTimeoutMs;
  const soft = Math.min(hard, input.config.softDeadlineMs);
  let softReached = input.config.mode === 'soft_deadline' && soft === 0;
  let released = false;
  let hardReached = false;
  let infrastructureFailed = false;
  let pending = plans.length;
  let ready!: (slots: { plan: PlanLane; value: Value; usage: FrontLaneReceipt }[]) => void;
  let error!: (cause: unknown) => void;
  const waiter = new Promise<Parameters<typeof ready>[0]>((resolve, reject) => { ready = resolve; error = reject; });
  let cancelHard = () => {}, cancelSoft = () => {};
  const slots: Slot[] = plans.map((plan) => {
    const ids = plan.role === 'probe.undercurrent' ? lockedLoreIds : undefined;
    return { plan, controller: new AbortController(), taskId: tasks.start(plan, ids), ...(ids ? { lockedLoreIds: ids } : {}) };
  });

  function fallback({ role, id, shard }: PlanLane): Value {
    switch (role) {
      case 'probe.lore': return { role, output: fallbackLore(shard!, config.minRelevance) };
      case 'probe.undercurrent': return { role, output: emptyUndercurrent() };
      case 'probe.memory': return { role, output: emptyRecall() };
      case 'steward.scene': return { role, output: staticScene(ctx) };
      case 'npc_intent': return { role, output: defaultIntent(ctx, id) };
      case 'tiandao_judge': return { role, output: input.fallbackJudge() };
    }
  }

  function cleanUp() {
    cancelHard(); cancelSoft();
    signal.removeEventListener('abort', abort);
  }
  function failRun(cause: unknown) {
    infrastructureFailed = true;
    cleanUp();
    for (const slot of slots) slot.controller.abort();
    if (!released) { released = true; error(cause); }
  }
  function releaseIfReady() {
    if (released) return;
    const judgePending = slots.some(({ status, plan }) => !status && plan.role === 'tiandao_judge');
    if (pending && !(hardReached || signal.aborted || (softReached && !judgePending))) return;
    const frozen: Parameters<typeof ready>[0] = slots.map(({ plan, status, result, receipt, settledMs }) => ({ plan,
      value: result ?? fallback(plan), usage: { role: plan.role, scope: plan.scope, outcome: status ?? 'soft_deadline',
        settledMs: settledMs ?? elapsed(), ...receipt } }));
    released = true;
    cancelSoft();
    ready(frozen);
  }
  function expire(status: 'timeout' | 'aborted') {
    try {
      for (const slot of slots) if (!slot.status) {
        slot.status = status;
        slot.settledMs = elapsed();
        slot.result = fallback(slot.plan);
        pending--;
        tasks.settle(slot.taskId, status, undefined, slot.lockedLoreIds);
        slot.controller.abort();
      }
      releaseIfReady();
    } catch (cause) { failRun(cause); }
    finally { cleanUp(); }
  }
  function abort() { expire('aborted'); }

  function invoke(slot: Slot): Promise<Value> {
    const { role, id, shard, scope } = slot.plan;
    const lane: LaneCall = { router, signal: slot.controller.signal, taskId: slot.taskId, onViolation,
      onWindow(receipt) { slot.receipt = receipt; } };
    switch (role) {
      case 'probe.lore': return probeLore(ctx, lane, shard!).then((output) => ({ role, output }));
      case 'probe.undercurrent': return probeUndercurrent(ctx, lane, records).then((output) => ({ role, output }));
      case 'probe.memory': return probeMemory(ctx, lane).then((output) => ({ role, output }));
      case 'steward.scene': return stewardScene(ctx, lane).then((output) => ({ role, output }));
      case 'npc_intent': return npcIntent(ctx, lane, world, id).then((output) => ({ role, output }));
      case 'tiandao_judge': return input.judge({ ...lane, scope, secretIds: new Set(records.map(({ id }) => id)), stripLockedSentences: guard.strip, unlockSuggest() {
        const value = slots.find(({ plan }) => plan.role === 'probe.undercurrent')?.result;
        return value?.role === 'probe.undercurrent' ? value.output.unlockSuggest : [];
      } }).then((output) => ({ role, output }));
    }
  }
  function finish(slot: Slot, result?: Value, failure?: unknown) {
    if (slot.status === 'aborted' || signal.aborted || infrastructureFailed) return;
    if (failure instanceof PurityViolation && !released) {
      released = true;
      error(failure);
      expire('aborted');
      return;
    }
    // A late completion is a receipt, never a mutation of the already frozen choices or state.
    if (result) {
      const output = result.role === 'probe.undercurrent' ? { ...result.output, hint: null } : result.output;
      tasks.settle(slot.taskId, 'ok', output, slot.lockedLoreIds);
    } else if (!slot.status) tasks.settle(slot.taskId, 'error', undefined, slot.lockedLoreIds);
    if (slot.status) return;
    slot.status = result ? 'ok' : 'error';
    slot.settledMs = elapsed();
    slot.result = result ?? fallback(slot.plan);
    pending--;
    releaseIfReady();
    if (!pending) cleanUp();
  }
  if (signal.aborted) abort();
  else {
    signal.addEventListener('abort', abort, { once: true });
    cancelHard = schedule(clock, () => { hardReached = true; expire('timeout'); }, hard);
    if (input.config.mode === 'soft_deadline' && soft > 0 && soft < hard) cancelSoft = schedule(clock, () => {
      try { softReached = true; releaseIfReady(); } catch (cause) { failRun(cause); }
    }, soft);
    for (const slot of slots) {
      // Set the handler before any returned Promise can resolve; the tasks do not await one another.
      void Promise.resolve().then(() => slot.status ? undefined : invoke(slot)).then((value) => { if (value) finish(slot, value); },
        (cause) => finish(slot, undefined, cause)).catch(failRun);
    }
    releaseIfReady();
  }

  const results = await waiter;
  const degraded = results.filter(({ usage }) => usage.outcome !== 'ok').map(({ plan, usage }) => plan.label + ':' + usage.outcome);
  const front: NonNullable<InspectorSnapshot['front']> = { sceneEpoch: prefix.sceneEpoch, lanes: results.map(({ usage }) => usage), degraded };
  const choices = { draft: input.fallbackJudge(), lore: [] as LorePick[], cast: [] as NpcIntent[], ambience: null as SceneAmbience | null,
    memory: emptyRecall(), undercurrent: emptyUndercurrent() };
  for (const { value } of results) switch (value.role) {
    case 'tiandao_judge': choices.draft = value.output; break;
    case 'probe.lore': choices.lore.push(...value.output); break;
    case 'npc_intent': choices.cast.push(value.output); break;
    case 'steward.scene': choices.ambience = value.output; break;
    case 'probe.memory': choices.memory = value.output; break;
    case 'probe.undercurrent': choices.undercurrent = value.output; break;
  }
  return {
    ...choices, prefix, activation, guard, front, notes: [...notes], news: ctx.evidence.news, degraded,
  };
}
