import { ContextRequestSchema, ReadSnapshotSchema } from '@wuyu/shared';
import type { AssembledContext, ContextRequest, InspectorSnapshot, ReadSnapshot } from '@wuyu/shared';
import type { LoreView, VectorOutcome, VectorRecall } from '../domain/lore/read/index.ts';
import { activate, activePath, currentInput } from './activate/index.ts';
import { allocateBudget, chars, prepareLore, scaleBudget } from './budget/index.ts';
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
  /** For replays that already captured whether the optional vector provider made its deadline. */
  readonly frozenVector?: VectorOutcome;
  /** Optional observational clock for Inspector. Never affects layout, scoring or hash. */
  readonly measure?: () => number;
}

export async function assembleContext(req: ContextRequest, snap: ReadSnapshot, deps: ContextDeps): Promise<AssembledContext> {
  const timings = new Timings(deps.measure);
  const finish = timings.start('total');
  const request = timings.run('normalize', () => ContextRequestSchema.parse(req));
  const profile = getProfile(request.profile, request.subProfile);
  const snapshot = timings.run('snapshot', () => ReadSnapshotSchema.parse(snap));
  const path = activePath(snapshot);
  const input = currentInput(request, snapshot);

  const activation = await activate(request, snapshot, deps.lore, {
    timings, ...(deps.vector ? { vector: deps.vector } : {}), ...(deps.frozenVector ? { frozenVector: deps.frozenVector } : {}),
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
  const plan = scaleBudget(profile.budget, request.budgetChars);
  const sceneBudget = plan.B - layout.blocks.filter(({ slot, mode }) => slot === 'B' && mode === 'floor').reduce((sum, block) => sum + block.chars, 0);
  const lore = prepareLore(activation.ranked, deps.lore, request, snapshot, profile, director.main?.id, director.named, render, sceneBudget);
  const allocation = timings.run('budget', () => allocateBudget(plan, lore.items, layout.blocks));
  const { messages, history, cache } = timings.run('layout', () => placeLayout(layout, allocation));
  deps.lore.assertRevision();

  const contextHash = timings.run('hash', () => hashContext(messages));
  const sent = messages.reduce((sum, message) => sum + chars(message.text), 0);
  const { A, B, C, D, total } = allocation.budget;
  if (sent !== A[0] + B[0] + C[0] + D[0] || sent > total) throw new Error('Context budget and rendered text disagree');
  const placements = new Map(allocation.placements.map(({ id, ...placed }) => [id, placed]));
  const inputUsage = layout.fixed.user === undefined ? undefined
    : { originalChars: chars(layout.fixed.user), usedChars: allocation.blocks.get('user') ?? 0 };
  const uncertainties = deriveUncertainties({ profile, activation, candidates: activation.candidates, allocation,
    layout, snapshot, view: deps.lore, input: inputUsage });
  const inspector: InspectorSnapshot = {
    turnId: snapshot.turnId ?? snapshot.currentUserNodeId ?? request.headNodeId,
    profile: request.profile, seed: request.seed, contextHash, loreRevision: snapshot.loreRevision,
    budget: allocation.budget, timingsMs: timings.values,
    candidates: activation.candidates.map((candidate) => {
      const placed = placements.get(candidate.id);
      const reason = candidate.reason ?? lore.reasons.get(candidate.id)
        ?? (!placed ? 'budget_no_space' : placed.granularity === 0 ? 'budget_index_line' : undefined);
      return { id: candidate.id, tier: candidate.tier, score: candidate.score, hits: candidate.hits, gates: candidate.gates,
        recursionDepth: candidate.recursionDepth, ...(placed ? { placed } : {}), ...(reason ? { reason } : {}) };
    }),
    groups: activation.groups, indexLine: allocation.indexLine, history, cache, vector: activation.vector,
    ...(inputUsage ? { input: inputUsage } : {}),
    ...(snapshot.verdict ? {
      verdict: { id: snapshot.verdict.id, intent: snapshot.verdict.intent, verdict: snapshot.verdict.verdict },
    } : {}),
    ...(uncertainties.length ? { uncertainties } : {}),
  };
  finish();
  return { messages, contextHash, inspector };
}
