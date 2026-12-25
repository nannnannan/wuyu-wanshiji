import { frontTimeouts, ROLE_SPECS } from '@wuyu/shared';
import type { ContextConfig, FrontPipelineConfigSchema, InspectorSnapshot, Intent, LorePick, NpcIntent, PublicCrisisTemplate, Recall, SceneAmbience,
  Undercurrent, Uncertainty, UnlockSuggestion } from '@wuyu/shared';
import type { z } from 'zod';
import { activate, activationTuning, activePath, currentInput, publicReferenceAllowed } from '../../context/activate/index.ts';
import { chooseResponder, frontScenePrefix, sceneActors } from '../../context/layout/index.ts';
import { getProfile } from '../../context/profiles/index.ts';
import { buildStoryArcIndex, resolveActiveStorySpines } from '../../domain/story-arcs/index.ts';
import type { StoryArcIndex } from '../../domain/story-arcs/index.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import { schedule } from '../contracts/index.ts';
import type { EngineClock, ModelClient, PreparedContext, VerdictDraft } from '../contracts/index.ts';
import { defaultIntent, npcIntent } from './npc-intent.ts';
import { sanitizeBriefSpines } from './brief.ts';
import { fallbackLore, probeLore, sceneLorePool, shardLore } from './probe-lore.ts';
import type { LoreShard } from './probe-lore.ts';
import { emptyRecall, fallbackRecall, probeMemory } from './probe-memory.ts';
import { drawnSceneRumors, staticScene, stewardScene } from './scene.ts';
import { emptyUndercurrent, lockedTerms, probeUndercurrent, readSceneSecrets, replayTerms } from './undercurrent.ts';
import { createLeakGuard } from './leak-guard.ts';
import { PurityViolation } from './purity.ts';
import { recentFloors } from './window.ts';
import type { FrontContext, FrontEvidence, FrontLaneReceipt, LaneCall, LaneRole, WindowReceipt } from './window.ts';

type Config = z.output<typeof FrontPipelineConfigSchema>;
export type FrontLane = { role: LaneRole; id: string; scope: string; label: string };
type PlanLane = FrontLane & { shard?: LoreShard };
const EMPTY_STORY_ARC_INDEX = buildStoryArcIndex({ schemaVersion: 1, updatedAt: '', arcs: [] });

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

export type FrontTaskOutcome = 'ok' | 'error' | 'timeout' | 'aborted' | 'straggler_cutoff';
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
  inFlight?: boolean; late?: boolean;
};
type AdaptiveGroup = 'critical' | 'scene' | 'lore';
type AdaptiveLane = { group: AdaptiveGroup; settledMs?: number | undefined };
type AdaptiveConfig = Pick<Config, 'safetyTimeoutMs' | 'castTimeoutMs' | 'disableTimeout' | 'loreMinFloorMs' | 'loreStragglerGraceMs'>;
const groupOf = (plan: PlanLane, main?: string): AdaptiveGroup => plan.role === 'probe.lore' ? 'lore'
  : plan.role === 'tiandao_judge' || (plan.role === 'npc_intent' && plan.id === main) ? 'critical' : 'scene';

/** All times are relative to the front start. Infinity means no configured deadline. */
export function adaptiveRelease(config: AdaptiveConfig, elapsedMs: number, lanes: readonly AdaptiveLane[]) {
  const timeout = frontTimeouts(config);
  const safety = timeout.safety || Infinity;
  const cast = timeout.cast || Infinity;
  const lore = lanes.filter(({ group }) => group === 'lore');
  const settled = lore.flatMap(({ settledMs }) => settledMs === undefined ? [] : [settledMs]).sort((a, b) => a - b);
  const quorumAt = settled[Math.ceil(2 * lore.length / 3) - 1];
  const cutoffAt = quorumAt === undefined ? Infinity : Math.max(config.loreMinFloorMs, quorumAt + config.loreStragglerGraceMs);
  const deadlines = { critical: safety, scene: cast, lore: Math.min(cast, cutoffAt) };
  const nextAt = lanes.reduce((next, lane) => lane.settledMs === undefined && deadlines[lane.group] > elapsedMs
    ? Math.min(next, deadlines[lane.group]) : next, Infinity);
  return { ready: lanes.every(({ group, settledMs }) => settledMs !== undefined || elapsedMs >= deadlines[group]),
    deadlines, loreOutcome: cutoffAt < cast ? 'straggler_cutoff' as const : 'timeout' as const, cast, nextAt };
}
export interface JudgeLane extends LaneCall {
  scope: string;
  secretIds: ReadonlySet<string>;
  unlockSuggest(): readonly UnlockSuggestion[];
  stripLockedSentences(text: string): string;
}
interface FrontInput {
  userNodeId: string; intent: Intent; prepared: PreparedContext; world: ReadonlyDb; context: ContextConfig; config: Config;
  clock: EngineClock; signal: AbortSignal; router: ModelClient; tasks: FrontTaskStore;
  storyArcIndex?: StoryArcIndex;
  crisisCatalog?: readonly PublicCrisisTemplate[];
  evidence(actors: readonly string[]): FrontEvidence;
  reuseVerdict?: boolean;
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

  const storyIndex = input.storyArcIndex ?? EMPTY_STORY_ARC_INDEX;
  const activeFortuneRefs = (ctx.evidence.fortune ?? [])
    .filter(({ status }) => status === 'active')
    .map(({ sourceRef }) => sourceRef);
  const activeCrisisItems = ctx.evidence.activeCrises ?? [];
  const activeCrisisIds = [...new Set([
    ...(snap.activeEventIds ?? []),
    ...activeCrisisItems.map(({ templateId }) => templateId),
  ])];
  const catalogById = new Map((input.crisisCatalog ?? []).map((item) => [item.id, item]));
  const activeCrisisRefs = [
    ...activeCrisisItems.flatMap(({ villainNpcIds, factionIds }) => [...villainNpcIds, ...factionIds]),
    ...activeCrisisIds.flatMap((id) => {
      const template = catalogById.get(id);
      return template ? [...template.villainNpcIds, ...template.factionIds] : [];
    }),
  ];
  const narratorProfile = getProfile('narrator');
  const scanAllowed = (text: string) => text.trim()
    ? deps.lore.scan(text).flatMap(({ id }) => {
        const entry = deps.lore.get(id);
        return entry && publicReferenceAllowed(entry, { profile: 'narrator' }, snap, narratorProfile, deps.lore) ? [id] : [];
      })
    : [];
  const inputMatchedIds = scanAllowed(ctx.input);
  const pathUserMatchedIds = activePath(snap)
    .filter((node) => node.role === 'user' && node.id !== snap.currentUserNodeId && node.contentCanon)
    .slice(-16)
    .flatMap((node) => scanAllowed(node.contentCanon));
  const actSignalIds = [...new Set([
    ...(snap.state.scene.locationId ? [snap.state.scene.locationId] : []),
    ...(snap.playerFactionId ? [snap.playerFactionId] : []),
    ...(snap.memory?.hooks ?? []).flatMap(({ relatedIds }) => relatedIds),
    ...(snap.memory?.commitments ?? []).filter(({ status }) => status === 'open')
      .flatMap(({ counterparty, locationId }) => locationId ? [counterparty, locationId] : [counterparty]),
    ...(req.focus?.entryIds ?? []),
    ...pathUserMatchedIds,
    ...inputMatchedIds,
  ])];
  const recentLoreIds = [...new Set([
    ...actSignalIds,
    ...(snap.turnActivations ?? []).slice(-24).map(({ loreId }) => loreId),
  ])];
  const storyActorIds = [...new Set([
    ...actors,
    ...actors.map((id) => snap.npcMeta?.[id]?.entityId ?? id),
    ...snap.state.scene.npcIds,
  ])];
  const storyResolution = resolveActiveStorySpines(storyIndex, {
    region: snap.state.scene.region,
    activeCrisisIds,
    activeFortuneRefs,
    actorIds: storyActorIds,
    recentLoreIds,
    actSignalIds,
  });
  const activeArcSourceRefs = [...new Set([
    ...activeFortuneRefs,
    ...activeCrisisRefs,
    ...storyResolution.boostEntryIds,
  ])];

  const activation = await activate(req, snap, deps.lore, {
    ...activationTuning(config), ...deps.activation,
    ...(deps.vector ? { vector: deps.vector } : {}),
    ...(deps.reranker ? { reranker: deps.reranker } : {}),
    ...(deps.frozenRerank ? { frozenRerank: deps.frozenRerank } : {}),
    activeArcSourceRefs,
    sceneEntered: ctx.evidence.sceneEntered ?? false,
  });
  const rumors = drawnSceneRumors(ctx, activation);
  const pinned = new Set([...prefix.stableLore.keys(), ...actors]);
  const pool = activation.ranked.filter(({ id, maxGranularity }) => maxGranularity > 0 && !pinned.has(id)).slice(0, config.lorePool);
  const sceneLore = sceneLorePool(ctx, pinned);
  const records = readSceneSecrets(world, ctx, [...pinned, ...pool.map(({ id }) => id)]);
  const terms = lockedTerms(records);
  const lockedLoreIds = [...new Set(terms.map(({ loreId }) => loreId))];
  const guard = createLeakGuard(terms);
  const spineRefIds = storyResolution.spines.length
    ? [...new Set([
        ...pinned,
        ...pool.map(({ id }) => id),
        ...storyResolution.boostEntryIds,
        ...storyResolution.spines.flatMap(({ arcId }) => {
          const arc = storyIndex.byId.get(arcId);
          return arc ? [...arc.keyNpcIds, ...arc.factionIds, ...(arc.secretRealmIds ?? []), ...arc.acts.flatMap((act) => act.entryIds)] : [];
        }),
      ])]
    : [];
  const spineGuard = spineRefIds.length
    ? createLeakGuard([...terms, ...lockedTerms(readSceneSecrets(world, ctx, spineRefIds))])
    : guard;
  const sceneId = snap.state.scene.locationId ?? snap.state.scene.region;
  const plans = planFrontLanes(shardLore(pool, config.loreShards), actors, sceneId, input.userNodeId, input.intent)
    .filter(lane => !input.reuseVerdict || lane.role !== 'tiandao_judge');
  const main = chooseResponder(req, snap, getProfile('narrator'), deps.lore, activePath(snap), ctx.input, new Set(actors)).main?.id;

  const begin = clock.now();
  const elapsed = () => Math.max(0, Math.floor(clock.now() - begin));
  const { mode, softDeadlineMs } = input.config;
  const waitMs = frontTimeouts(input.config);
  const hard = waitMs.safety;
  const soft = hard > 0 ? Math.min(hard, softDeadlineMs) : softDeadlineMs;
  let softReached = mode === 'soft_deadline' && soft === 0;
  let released = false;
  let infrastructureFailed = false;
  let pending = plans.length;
  let ready!: (slots: { plan: PlanLane; value: Value; usage: FrontLaneReceipt }[]) => void;
  let error!: (cause: unknown) => void;
  const waiter = new Promise<Parameters<typeof ready>[0]>((resolve, reject) => { ready = resolve; error = reject; });
  let cancelHard = () => {}, cancelSoft = () => {}, cancelAdaptive = () => {};
  const slots: Slot[] = plans.map((plan) => {
    const ids = plan.role === 'probe.undercurrent' ? lockedLoreIds : undefined;
    return { plan, controller: new AbortController(), taskId: tasks.start(plan, ids), ...(ids ? { lockedLoreIds: ids } : {}) };
  });

  function fallback({ role, id, shard }: PlanLane): Value {
    switch (role) {
      case 'probe.lore': return { role, output: fallbackLore(shard!, config.minRelevance) };
      case 'probe.undercurrent': return { role, output: emptyUndercurrent() };
      case 'probe.memory': return { role, output: fallbackRecall(ctx) };
      case 'steward.scene': return { role, output: staticScene(ctx, rumors) };
      case 'npc_intent': return { role, output: defaultIntent(ctx, id) };
      case 'tiandao_judge': return { role, output: input.fallbackJudge() };
    }
  }

  function cleanUp() {
    cancelHard(); cancelSoft(); cancelAdaptive();
    signal.removeEventListener('abort', abort);
  }
  function failRun(cause: unknown) {
    infrastructureFailed = true;
    cleanUp();
    for (const slot of slots) slot.controller.abort();
    if (!released) { released = true; error(cause); }
  }
  function releaseIfReady(adaptiveReady = false) {
    if (released) return;
    const judgePending = slots.some(({ status, plan }) => !status && plan.role === 'tiandao_judge');
    if (pending && !(adaptiveReady || (softReached && !judgePending))) return;
    const frozen: Parameters<typeof ready>[0] = slots.map(({ plan, status, result, receipt, settledMs }) => ({ plan,
      value: result ?? fallback(plan), usage: { role: plan.role, scope: plan.scope, outcome: status ?? 'soft_deadline',
        settledMs: settledMs ?? elapsed(), ...receipt } }));
    released = true;
    cancelSoft();
    ready(frozen);
  }
  function settleFallback(slot: Slot, status: Exclude<FrontTaskOutcome, 'ok' | 'error'>, at: number) {
    slot.status = status;
    slot.settledMs = at;
    slot.result = fallback(slot.plan);
    pending--;
    tasks.settle(slot.taskId, status, undefined, slot.lockedLoreIds);
    slot.late = status === 'straggler_cutoff' && slot.inFlight === true;
    if (!slot.late) slot.controller.abort();
  }
  function checkAdaptive() {
    cancelAdaptive();
    const at = elapsed();
    const state = adaptiveRelease(input.config, at, slots.map(({ plan, settledMs }) => ({ group: groupOf(plan, main), settledMs })));
    for (const slot of slots) {
      const group = groupOf(slot.plan, main);
      if (!slot.status && at >= state.deadlines[group]) settleFallback(slot, group === 'lore' ? state.loreOutcome : 'timeout', at);
      if (slot.late && at >= state.cast) { slot.late = false; slot.controller.abort(); }
    }
    releaseIfReady(state.ready);
    const late = slots.some((slot) => slot.late);
    if (!pending && !late) { cleanUp(); return; }
    const nextAt = Math.min(state.nextAt, late ? state.cast : Infinity);
    if (nextAt < Infinity) cancelAdaptive = schedule(clock, () => {
      try { checkAdaptive(); } catch (cause) { failRun(cause); }
    }, nextAt - at);
  }
  function expire(status: 'timeout' | 'aborted') {
    try {
      for (const slot of slots) {
        if (!slot.status) settleFallback(slot, status, elapsed());
        if (slot.late) { slot.late = false; slot.controller.abort(); }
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
    if (mode === 'adaptive' && role === 'probe.lore') lane.attemptLifecycle = {
      canStart: () => !slot.status,
      active(inFlight) { slot.inFlight = inFlight; },
    };
    switch (role) {
      case 'probe.lore': return probeLore(ctx, lane, shard!, sceneLore).then((output) => ({ role, output }));
      case 'probe.undercurrent': return probeUndercurrent(ctx, lane, records).then((output) => ({ role, output }));
      case 'probe.memory': return probeMemory(ctx, lane).then((output) => ({ role, output }));
      case 'steward.scene': return stewardScene(ctx, lane, rumors).then((output) => ({ role, output }));
      case 'npc_intent': return npcIntent(ctx, lane, world, id).then((output) => ({ role, output }));
      case 'tiandao_judge': return input.judge({ ...lane, scope, secretIds: new Set(records.map(({ id }) => id)), stripLockedSentences: guard.strip, unlockSuggest() {
        const value = slots.find(({ plan }) => plan.role === 'probe.undercurrent')?.result;
        return value?.role === 'probe.undercurrent' ? value.output.unlockSuggest : [];
      } }).then((output) => ({ role, output }));
    }
  }
  function finish(slot: Slot, result?: Value, failure?: unknown) {
    if (slot.status === 'aborted' || (slot.status === 'straggler_cutoff' && !slot.late) || signal.aborted || infrastructureFailed) return;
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
    if (slot.status) {
      if (slot.late) { slot.late = false; checkAdaptive(); }
      return;
    }
    slot.status = result ? 'ok' : 'error';
    slot.settledMs = elapsed();
    slot.result = result ?? fallback(slot.plan);
    pending--;
    if (mode === 'adaptive') checkAdaptive();
    else {
      releaseIfReady();
      if (!pending) cleanUp();
    }
  }
  if (signal.aborted) abort();
  else {
    signal.addEventListener('abort', abort, { once: true });
    if (mode !== 'adaptive' && hard > 0) cancelHard = schedule(clock, () => expire('timeout'), hard);
    if (mode === 'soft_deadline' && soft > 0 && (hard === 0 || soft < hard)) cancelSoft = schedule(clock, () => {
      try { softReached = true; releaseIfReady(); } catch (cause) { failRun(cause); }
    }, soft);
    // Launch the judge and main responder before slots of the same public priority are occupied.
    const dispatchOrder = ({ plan }: Slot) => plan.role === 'tiandao_judge' ? 0
      : plan.role === 'npc_intent' ? (plan.id === main ? 1 : 2) : plan.role === 'steward.scene' ? 3 : plan.role === 'probe.lore' ? 5 : 4;
    for (const slot of [...slots].sort((a, b) => dispatchOrder(a) - dispatchOrder(b))) {
      // Set the handler before any returned Promise can resolve; the tasks do not await one another.
      void Promise.resolve().then(() => slot.status ? undefined : invoke(slot)).then((value) => { if (value) finish(slot, value); },
        (cause) => finish(slot, undefined, cause)).catch(failRun);
    }
    if (mode === 'adaptive') checkAdaptive();
    else releaseIfReady();
  }

  const results = await waiter;
  const degraded = results.filter(({ usage }) => usage.outcome !== 'ok').map(({ plan, usage }) => plan.label + ':' + usage.outcome);
  const front: NonNullable<InspectorSnapshot['front']> = { sceneEpoch: prefix.sceneEpoch, waitMs, lanes: results.map(({ usage }) => usage), degraded };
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
  const safeStorySpines = storyResolution.spines.length
    ? sanitizeBriefSpines(storyResolution.spines, spineGuard.strip)
    : [];
  return {
    ...choices, prefix, activation, guard, spineGuard, storySpines: safeStorySpines,
    front, notes: [...notes], news: ctx.evidence.news, degraded,
  };
}
