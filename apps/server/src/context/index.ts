import { contextUsage } from '@wuyu/shared';
import { ContextRequestSchema, ReadSnapshotSchema, roleForProfile, roleWindowSettings } from '@wuyu/shared';
import type { AssembledContext, ContextRequest, InspectorSnapshot, ReadSnapshot, RoleWindowSettings } from '@wuyu/shared';
import type { LoreReranker, LoreView, RerankOutcome, VectorOutcome, VectorRecall } from '../domain/lore/read/index.ts';
import { activate, activePath, currentInput } from './activate/index.ts';
import type { ActivationTuning } from './activate/index.ts';
import { allocateBudget, BudgetFloorError, chars, clampBudget, clipText, prepareLore, scaleBudget } from './budget/index.ts';
import type { BudgetItem, BudgetPlan, SlotSizes } from './budget/index.ts';
import { deriveUncertainties, hashContext, Timings } from './inspector/index.ts';
import { chooseResponder, macroValues, placeLayout, prepareLayout } from './layout/index.ts';
import { getProfile } from './profiles/index.ts';
import { renderMacros } from './render/index.ts';
import type { Cleaner } from './render/index.ts';

export interface ContextDeps {
  readonly lore: LoreView;
  readonly cleaner: Cleaner;
  readonly z1Core: string;
  readonly profileTemplates?: Readonly<Record<string, string>>;
  readonly vector?: VectorRecall;
  readonly reranker?: LoreReranker;
  readonly activation?: Readonly<ActivationTuning>;
  /** For replays that already captured whether the optional vector provider made its deadline. */
  readonly frozenVector?: VectorOutcome;
  readonly frozenRerank?: RerankOutcome;
  /** Selected model and per-role overrides. Without a model, count one token per Unicode character. */
  readonly modelBudget?: {
    settings: RoleWindowSettings & { modelWindowTokens?: number };
    estimateInputTokens?: (text: string) => number;
    narratorExcerptTokens?: number;
  };
  /** Optional observational clock for Inspector. Never affects layout, scoring or hash. */
  readonly measure?: () => number;
  /** Internal fast-path when snapshot was already materialized & typed in-process on the same turn. */
  readonly trustedSnapshot?: boolean;
}

function allocateFocusedContext(
  base: BudgetPlan, layout: ReturnType<typeof prepareLayout>, lore: readonly BudgetItem[],
  settings: NonNullable<ContextDeps['modelBudget']>['settings'], estimate: (text: string) => number, timings: Timings,
) {
  const { effectiveWindow } = clampBudget(settings);
  const required: SlotSizes = { A: 0, B: 0, C: 0, D: 0 };
  const pieces = new Map<string, string>([
    ...Object.entries(layout.fixed),
    ...layout.history.map(({ key, messages }) => [key, messages.map(({ text }) => text).join('')] as const),
    ...layout.memory.map(({ key, text }) => [key, text] as const),
  ]);
  const fixed: string[] = [];
  for (const block of layout.blocks) {
    if (block.mode !== 'floor') continue;
    required[block.slot] += block.chars;
    fixed.push(pieces.get(block.key)!);
  }
  for (const item of lore) {
    if (item.floor === undefined) continue;
    const text = item.render(item.floor);
    required[item.slot] += chars(text);
    fixed.push(text);
  }
  const fixedText = fixed.join('');
  if (estimate(fixedText) > effectiveWindow) throw new BudgetFloorError('model_window', 'A', chars(fixedText));
  const input = layout.blocks.find(({ key }) => key === 'user');
  const user = layout.fixed.user;
  if (input && user !== undefined) {
    let used = input.chars;
    if (estimate(fixedText + user) > effectiveWindow) {
      let low = 0;
      let high = used;
      while (low < high) {
        const middle = Math.floor((low + high + 1) / 2);
        if (estimate(fixedText + clipText(user, middle)) <= effectiveWindow) low = middle;
        else high = middle - 1;
      }
      used = low;
    }
    if (!used && input.chars) throw new BudgetFloorError('user', 'D', 1);
    layout.fixed.user = clipText(user, used);
    Object.assign(input, { chars: used, mode: 'floor' });
    required[input.slot] += used;
  }

  const fixedUsed = estimate(fixedText + (layout.fixed.user ?? ''));
  const clamped = clampBudget({ ...settings, fixedUsed });
  const totalCap = fixedUsed + clamped.effectiveFocus;
  const fixedChars = required.A + required.B + required.C + required.D;
  const charactersPerToken = fixedChars === 0 || fixedUsed === 0 ? 1 : fixedChars / fixedUsed;
  let focusChars = Math.floor(clamped.effectiveFocus * charactersPerToken);
  function allocate(extra: number) {
    const plan = scaleBudget(base, extra);
    const allocation = allocateBudget({ total: fixedChars + extra,
      A: plan.A + required.A, B: plan.B + required.B, C: plan.C + required.C, D: plan.D + required.D }, lore, layout.blocks, true);
    return { allocation, placed: timings.run('layout', () => placeLayout(layout, allocation)) };
  }
  // A changed mix of ASCII and Han can move the estimate. Never send a window beyond its measured cap.
  for (let tries = 0; ; tries++) {
    const result = allocate(focusChars);
    const used = estimate(result.placed.messages.map(({ text }) => text).join(''));
    if (used <= totalCap) return { ...result, context: { windowTokens: settings.windowTokens,
      focusTokens: settings.focusTokens, maxOutputTokens: settings.maxOutputTokens, fixedUsed, ...clamped } };
    if (!focusChars) throw new BudgetFloorError('model_window', 'A', fixedChars);
    focusChars = tries >= 2 ? 0 : Math.min(focusChars - 1, Math.floor(focusChars * clamped.effectiveFocus / (used - fixedUsed)));
  }
}

export async function assembleContext(req: ContextRequest, snap: ReadSnapshot, deps: ContextDeps): Promise<AssembledContext> {
  const timings = new Timings(deps.measure);
  const finish = timings.start('total');
  const request = timings.run('normalize', () => ContextRequestSchema.parse(req));
  const profile = getProfile(request.profile, request.subProfile);
  const snapshot = timings.run('snapshot', () => deps.trustedSnapshot ? snap : ReadSnapshotSchema.parse(snap));
  const path = activePath(snapshot);
  const input = currentInput(request, snapshot);

  const activation = await activate(request, snapshot, deps.lore, {
    ...deps.activation, timings, ...(deps.vector ? { vector: deps.vector } : {}),
    ...(deps.frozenVector ? { frozenVector: deps.frozenVector } : {}),
    ...(deps.reranker ? { reranker: deps.reranker } : {}),
    ...(deps.frozenRerank ? { frozenRerank: deps.frozenRerank } : {}),
  });
  const activeIds = new Set(activation.ranked.map(({ id }) => id));
  const director = timings.run('director', () => chooseResponder(request, snapshot, profile, deps.lore, path, input, activeIds));
  const values = macroValues(request, snapshot, profile, deps.lore, director);
  const render = (text: string, templateId: string, depth: number, template = false) => {
    // Rendered lengths, not raw template lengths, are what count against the hard cap.
    const filled = template ? timings.run('macros', () => renderMacros(text, values, {
      saveId: request.saveId, templateId, seasonIndex: snapshot.state.clock.seasonIndex,
    })) : text;
    return timings.run('prompt_clean', () => deps.cleaner.prompt(filled, depth));
  };
  const layout = timings.run('memory_history', () => prepareLayout(request, snapshot, deps.lore, profile, path, input, director,
    values, activation.ranked, deps.z1Core, deps.profileTemplates?.[profile.key] ?? '', render, deps.cleaner.promptStable));
  const originalUser = layout.fixed.user;
  const role = roleForProfile(request.profile, request.subProfile);
  // Explicit old char budgets keep their existing standalone replay contract.
  const configured: ContextDeps['modelBudget'] = request.budgetChars === undefined && role
    ? deps.modelBudget ?? { settings: roleWindowSettings(undefined, role) } : undefined;
  const plan = scaleBudget(profile.budget, request.budgetChars);
  const sceneCapacity = configured ? clampBudget(configured.settings).effectiveWindow : plan.total;
  const sceneBudget = sceneCapacity - layout.blocks.filter(({ mode }) => mode === 'floor')
    .reduce((sum, block) => sum + block.chars, 0);
  const lore = prepareLore(activation.ranked, deps.lore, request, snapshot, profile, director.main?.id, director.named, render, sceneBudget);
  const focused = configured && timings.run('budget', () =>
    allocateFocusedContext(profile.budget, layout, lore.items, configured.settings, configured.estimateInputTokens ?? chars, timings));
  const allocation = focused?.allocation ?? timings.run('budget', () => allocateBudget(plan, lore.items, layout.blocks, true));
  const { messages, history, cache } = focused?.placed ?? timings.run('layout', () => placeLayout(layout, allocation));
  const missingIndex = layout.memory.filter(line => line.queue === 'memory_index' && !allocation.blocks.has(line.key));
  if (missingIndex.length) layout.notes.push({ code: 'memory_index_truncated',
    refs: missingIndex.map(line => line.key.replace('summary-index:', 'summary:')) });
  deps.lore.assertRevision();

  const contextHash = timings.run('hash', () => hashContext(messages));
  const sent = messages.reduce((sum, message) => sum + chars(message.text), 0);
  const { A, B, C, D, total } = allocation.budget;
  if (sent !== A[0] + B[0] + C[0] + D[0] || sent > total) throw new Error('Context budget and rendered text disagree');
  const placements = new Map(allocation.placements.map(({ id, ...placed }) => [id, placed]));
  const inputUsage = originalUser === undefined ? undefined
    : { originalChars: chars(originalUser), usedChars: allocation.blocks.get('user') ?? 0 };
  const uncertainties = deriveUncertainties({ profile, activation, candidates: activation.candidates, allocation,
    layout, snapshot, view: deps.lore, input: inputUsage,
    ...(focused?.context.clampedTo === undefined ? {} : { clampedTo: focused.context.clampedTo }) });
  const inspector: InspectorSnapshot = {
    turnId: snapshot.turnId ?? snapshot.currentUserNodeId ?? request.headNodeId,
    profile: request.profile, seed: request.seed, contextHash, loreRevision: snapshot.loreRevision,
    ...(snapshot.memory?.managed && request.profile === 'narrator'
      ? { contextUsage: contextUsage(snapshot.memory.managed, (key) => allocation.blocks.has(key)
        ? chars(snapshot.memory!.managed!.entries.find(({ slot, id }) => slot + ':' + id === key)!.text) : undefined) } : {}),
    budget: allocation.budget, timingsMs: timings.values,
    ...(focused ? { context: focused.context } : {}),
    candidates: activation.candidates.map((candidate) => {
      const placed = placements.get(candidate.id);
      const reason = candidate.reason ?? lore.reasons.get(candidate.id)
        ?? (!placed ? 'budget_no_space' : placed.granularity === 0 ? 'budget_index_line' : undefined);
      return { id: candidate.id, tier: candidate.tier, score: candidate.score, hits: candidate.hits, gates: candidate.gates,
        recursionDepth: candidate.recursionDepth, ...(placed ? { placed } : {}), ...(reason ? { reason } : {}) };
    }),
    groups: activation.groups, indexLine: allocation.indexLine, history, cache, vector: activation.vector,
    ...(activation.rerank === undefined ? {} : { rerank: activation.rerank }),
    ...(inputUsage ? { input: inputUsage } : {}),
    ...(snapshot.verdict ? {
      verdict: { id: snapshot.verdict.id, intent: snapshot.verdict.intent, verdict: snapshot.verdict.verdict },
    } : {}),
    ...(uncertainties.length ? { uncertainties } : {}),
  };
  const missing = inspector.candidates.filter((candidate) => !candidate.placed).length;
  const omitted = layout.blocks.filter(({ key }) => !allocation.blocks.has(key)).length;
  const shortened = allocation.placements.filter(({ trimmedFrom }) => trimmedFrom !== undefined).length;
  const clipped = !!inputUsage && inputUsage.usedChars < inputUsage.originalChars;
  inspector.budget = { ...allocation.budget, capacity: total, used: sent, unit: 'chars',
    truncated: shortened + Number(clipped), excluded: missing + omitted,
    reasons: [...(missing ? ['词条未通过筛选或超出预算'] : []), ...(omitted ? ['可选材料空间不足'] : []),
      ...(shortened ? ['词条改用精简版本'] : []), ...(clipped ? ['本轮输入超出窗口'] : [])] };
  finish();
  return { messages, contextHash, inspector };
}
