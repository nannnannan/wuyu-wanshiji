import { z } from 'zod';
import { ActorPlanSchema, ClusterRulingSchema, DeltaOpSchema, IntentSchema, NewsDraftSchema, RegionDigestSchema, ScopeDirectiveSchema,
  ScopeIdSchema, ScopeReportSchema, UncertaintySchema, WorldDigestSchema } from '@wuyu/shared';
import type { AssembledContext, ContextRequest, InspectorSnapshot, ReadSnapshot, TurnStreamEvent, Uncertainty } from '@wuyu/shared';
import type { ContextDeps } from '../../context/index.ts';
import type { Segment } from '../../context/render/index.ts';
import type { SaveLore } from '../../domain/lore/read/index.ts';
import type { AttemptGate, FrozenDice, FrozenVerdict, Ruling } from '../../domain/ledger/index.ts';
import { ChronicleDraftSchema, JadeDraftSchema, MemoryDraftSchema } from '../../domain/memory/index.ts';
import { ClaimArbitrationSchema } from '../../domain/world/index.ts';
import type { FortuneArc, readNews } from '../../domain/world/index.ts';
import type { ReplayState, StoredDelta } from '../../domain/state/read/index.ts';
import type { FinalResult, ModelCall, ModelRouter, RouteOptions, Usage } from '../../infra/router/index.ts';

export class EngineError extends Error {
  override readonly name = 'EngineError';
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;
  constructor(code: string, message: string, status = 409, retryable = false) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}
export interface EngineClock {
  now(): number;
  schedule?(callback: () => void, delayMs: number): () => void;
}
export const realClock: EngineClock = { now: Date.now };
export function schedule(clock: EngineClock, callback: () => void, delayMs: number): () => void {
  const delay = Math.min(2_147_483_647, Math.max(0, delayMs));
  if (clock.schedule) return clock.schedule(callback, delay);
  const timer = setTimeout(callback, delay);
  timer.unref();
  return () => clearTimeout(timer);
}
export interface ModelClient {
  call<T>(call: ModelCall<T>, options?: RouteOptions): Promise<FinalResult<T>>;
  budgetFor?: ModelRouter['budgetFor'];
}
export type RunKind = 'normal' | 'swipe' | 'continue' | 'after_edit';
export type RunStatus = 'streaming' | 'done' | 'aborted' | 'failed';
export interface Run {
  id: string; userNodeId: string; outputNodeId: string | null; kind: RunKind; seed: number; status: RunStatus;
}
export interface ReservedRun extends Run { fromHead: string; continuationOf?: string; replayOf?: string; rebuildContext?: boolean }
export type StreamPayload<T = TurnStreamEvent> = T extends { id: string } ? Omit<T, 'id'> : never;
export type DurableEvent = Extract<TurnStreamEvent, { id: string }>;
export type StateWrite = NonNullable<InspectorSnapshot['stateWrites']>[number];
export type OutputNotes = NonNullable<InspectorSnapshot['output']>;
export interface ProseLeakGuard {
  hits(text: string): string[];
  strip(text: string): string;
  stream(): { push(delta: string): void; refs(): string[] };
}
export interface CompletedProse {
  raw: string; canon: string; segments: Segment[]; notes: OutputNotes;
  extractionText?: string; taint?: string; truncated?: boolean;
  status: 'done' | 'aborted'; ttftMs?: number; totalMs: number; usage?: Usage;
}
export interface VerdictDraft {
  intent: FrozenVerdict['intent']; ruling: Ruling; dice: FrozenDice | null; model: string | null; gate: AttemptGate | null;
}
export interface PreparedContext { req: ContextRequest; snap: ReadSnapshot; deps: ContextDeps }
export { RulingProposalSchema } from '../../domain/ledger/index.ts';
export type { FrozenVerdict } from '../../domain/ledger/index.ts';
export type { JadeDraft, JadeMessage } from '../../domain/memory/index.ts';
export type { StoryNode } from '../../domain/tree/index.ts';

export const IntentProposalSchema = z.strictObject({
  intent: IntentSchema, confidence: z.number().min(0).max(1), spans: z.array(z.string().min(1)).max(12),
});
const beatText = (max: number, min = 1) => z.string().trim().refine(t => [...t].length >= min && [...t].length <= max);
export const SceneBeatSchema = z.strictObject({
  headline:beatText(25), summary:beatText(160,80), keyQuote:beatText(160).optional(), witnesses:z.array(beatText(160)).max(64),
  unsettled:beatText(160).optional(), userActionDigest:beatText(120).optional(),
});
export type SceneBeat = z.infer<typeof SceneBeatSchema>;
export const ExtractionSchema = z.strictObject({
  deltas: z.array(DeltaOpSchema).max(32).default([]), memory: MemoryDraftSchema.prefault({}),
  // Internal receipts may also hold the normalized legacy (short, unstructured) beat.
  sceneBeat: SceneBeatSchema.extend({ summary:beatText(300), witnesses:z.array(z.string().min(1)) }).optional(),
  userActionDigest: beatText(120).optional(),
  // Present for V2 model drafts. Legacy injected extractors retain all-or-nothing batch validation.
  review: z.strictObject({ droppedItems: z.array(z.string().min(1).max(160)).max(128) }).optional(),
});
export type ExtractionDraft = z.input<typeof ExtractionSchema>;
export type ExtractionContext = {
  saveId: string; userNodeId: string; nodeId: string; input: string; answer: string; verdict: FrozenVerdict; snapshot: ReadSnapshot;
};
export type Extractor = (input: ExtractionContext, signal: AbortSignal) => ExtractionDraft | Promise<ExtractionDraft>;

const extractionConfidence = z.number().min(0).max(1);
const extractionRef = z.string().trim().min(1).max(160);
const extractionText = (limit: number) => z.string().trim().min(1).max(limit);
// A malformed item becomes a marker for the sanitizer, not a router-level failure of neighboring items.
const extractionList = <T extends z.ZodType>(item: T, max: number) =>
  z.array(item.nullable().catch(null)).max(max).nullable().catch(null);
export const RawExtractionProposalSchema = z.object({
  scene: z.object({
    changed: z.boolean(),
    movedToLocationId: extractionRef.nullable().optional(),
    subLocation: extractionText(60).nullable().optional(),
    enteredNpcIds: extractionList(extractionRef, 8).default([]), departedNpcIds: extractionList(extractionRef, 12).default([]),
    companionNpcIds: extractionList(extractionRef, 6).optional(),
    confidence: extractionConfidence, evidenceQuote: extractionText(160).optional(),
  }).nullable().catch(null).optional(),
  timeAdvanceShichen: z.int().min(0).nullable().catch(null).default(0),
  stateProposals: extractionList(z.object({
    op: DeltaOpSchema, confidence: extractionConfidence, evidenceQuote: extractionText(160).optional(),
  }), 16).default([]),
  memory: z.object({
    sceneBeat: z.union([SceneBeatSchema,beatText(300)]).nullable().catch(null).optional(),
    userActionDigest: beatText(120).catch('').optional(),
    episodes: extractionList(z.object({
      owner: extractionRef, text: extractionText(400), importance: z.int().min(1).max(10), relatedIds: extractionList(extractionRef, 8).default([]),
    }), 8).default([]),
    facts: extractionList(z.object({
      subject: extractionRef, predicate: extractionRef, object: extractionText(400),
      supersedesFactId: z.int().positive().optional(), confidence: extractionConfidence,
    }), 8).default([]),
    hooks: extractionList(z.object({
      action: z.enum(['open', 'progress', 'resolve']), hookId: extractionRef.optional(),
      title: extractionText(80), summary: extractionText(300), relatedIds: extractionList(extractionRef, 8).default([]),
    }), 4).default([]),
  }).nullable().catch(null).prefault({}),
});
export type RawExtractionProposal = z.output<typeof RawExtractionProposalSchema>;

export { ActorPlanSchema, ClaimSchema, ClusterRulingSchema, RegionDigestSchema, ScopeDirectiveSchema, ScopeReportSchema, WorldDigestSchema } from '@wuyu/shared';

export const SeasonNewsSchema = NewsDraftSchema.extend({ id: z.string().min(1), originScope: ScopeIdSchema, originRegion: z.string().min(1) });
export type SeasonNews = z.infer<typeof SeasonNewsSchema>;
const ScopedRegionDigestSchema = RegionDigestSchema.extend({
  scope: ScopeIdSchema,
  confirmationRequests: z.array(z.strictObject({ claimId: z.string().min(1), subject: z.string(), text: z.string() })).default([]),
});
export const SeasonFinalSchema = z.strictObject({
  ops: z.array(DeltaOpSchema), news: z.array(SeasonNewsSchema),
  seeds: ScopeReportSchema.shape.jadeSeeds,
  events: z.array(z.strictObject({ scope: ScopeIdSchema, subject: z.string(), text: z.string() })),
});
export type SeasonFinal = z.infer<typeof SeasonFinalSchema>;
const seasonWarning = z.strictObject({
  source: z.enum(['天道总管', '域级总管', '地点总管', '势力总管', '人物本年行动', '冲突仲裁', '域级合议', '天机录史官', '岁末传音', '年度推演']),
  reason: z.enum(['输入超窗', '角色停用', '未能取得有效回复', '回复未通过公开检查']),
});
// This is the only public projection of degradation records. No raw error, step or scope IDs.
export function seasonWarnings(rows: readonly unknown[]): string[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!row) continue;
    const warning = seasonWarning.safeParse(row);
    if (!warning.success) continue;
    const title = warning.data.source + '（' + warning.data.reason + '）';
    counts.set(title, (counts.get(title) ?? 0) + 1);
  }
  return [...counts].map(([title, count]) => title + '有 ' + count + ' 项改用了保底结果。');
}
export const SeasonProposalSchema = z.strictObject({
  warning: seasonWarning.optional(),
  deltas: z.array(DeltaOpSchema).max(32).default([]), memory: MemoryDraftSchema.prefault({}),
  chronicle: z.array(ChronicleDraftSchema).max(32).default([]), jade: z.array(JadeDraftSchema).max(48).default([]),
  report: z.union([ActorPlanSchema, ScopeReportSchema]).optional(),
  quietReports: z.array(ActorPlanSchema).optional(), directives: z.array(ScopeDirectiveSchema).optional(),
  arbitration: ClaimArbitrationSchema.optional(),
  collected: z.array(ScopeReportSchema.omit({ claims: true })).optional(),
  arbitrationDirectives: z.array(ScopeDirectiveSchema).optional(),
  cluster: z.strictObject({ id: z.string().min(1), resolution: z.enum(['deterministic', 'council']), ruling: ClusterRulingSchema }).optional(),
  regionDigest: ScopedRegionDigestSchema.optional(), worldDigest: WorldDigestSchema.optional(),
  finalized: SeasonFinalSchema.optional(), carryNews: z.array(z.string().min(1)).optional(),
  notes: z.array(UncertaintySchema).optional(),
});
export type SeasonProposal = z.input<typeof SeasonProposalSchema>;
export type SeasonResult = z.output<typeof SeasonProposalSchema>;
export interface SeasonPlanContext {
  saveId: string; jobId: string; headNodeId: string; fromSeason: number; snapshot: ReadSnapshot;
  signal: AbortSignal;
}
export interface SeasonStepContext extends SeasonPlanContext {
  priorSteps: Readonly<Record<string, SeasonResult>>;
  note?: (note: Uncertainty) => void;
}
export const SeasonStepSpecSchema = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/u), dependsOn: z.array(z.string()).optional(),
  layer: z.int().min(0).max(99).optional(), retries: z.int().min(0).max(3).optional(),
  data: z.json().optional(),
});
export const ActivityScoreSchema = z.strictObject({
  id: z.string().min(1), kind: z.enum(['actor', 'location', 'faction']), score: z.number(), tier: z.enum(['S', 'A', 'B', 'C']),
});
export type ActivityScore = z.infer<typeof ActivityScoreSchema>;
export const SeasonGraphSchema = z.strictObject({
  version: z.literal(1), steps: z.array(SeasonStepSpecSchema), data: z.json().optional(), activity: z.array(ActivityScoreSchema).optional(),
});
export type SeasonGraph = z.infer<typeof SeasonGraphSchema>;
export type SeasonStepSpec = z.infer<typeof SeasonStepSpecSchema>;
export interface SeasonBasis {
  crisisActors: ReadonlySet<string>; crisisFactions: ReadonlySet<string>;
  crises: { templateId: string; title: string; publicText: string; regions: readonly string[]; factionIds: readonly string[] }[];
  annual: { public: string[]; byActor: ReadonlyMap<string, string[]>; byLocation: ReadonlyMap<string, string[]> };
  actorMemory(id: string, loreId: string | null): NonNullable<ReadSnapshot['memory']>;
  state: ReplayState; lore: SaveLore; deltas: readonly StoredDelta[];
  activity: readonly ActivityScore[]; reports: ReadonlyMap<string, SeasonResult['report']>;
  locationReports: ReadonlyMap<string, string>;
  news: ReturnType<typeof readNews>; arcs: readonly FortuneArc[];
}
export interface SeasonStep {
  id: string;
  /** Static plugins keep the original transitive-input and layer behavior. */
  layer?: number; dependsOn?: readonly string[]; retries?: number;
  run(input: SeasonStepContext): SeasonProposal | Promise<SeasonProposal>;
}
export interface SeasonPlugin {
  steps?: readonly SeasonStep[];
  /** Persisted dynamic plans bind executable steps by descriptor; no function goes into SQLite. */
  plan?(input: SeasonPlanContext): SeasonGraph | null | Promise<SeasonGraph | null>;
  run?(step: SeasonStepSpec, input: SeasonStepContext, graph: SeasonGraph): SeasonProposal | Promise<SeasonProposal>;
  expand?(step: SeasonStepSpec, result: SeasonResult, graph: SeasonGraph): SeasonGraph | undefined;
  fallback?(step: SeasonStepSpec, input: SeasonStepContext, graph: SeasonGraph): SeasonProposal | undefined;
  closeJob?(jobId: string): void;
  /** Maximum number of simultaneously running steps, from one to 1024. */
  maxConcurrency?: number;
}
export type SeasonJobStatus = 'pending' | 'running' | 'awaiting_commit' | 'committed' | 'failed' | 'abandoned';
export interface SeasonJob { id: string; head: string; fromSeason: number; status: SeasonJobStatus }
export interface SelectedResponse { nodeId: string; userNodeId: string; answer: string; dueMs: number; ticket: number }
export type ContextAssembler = (input: PreparedContext) => Promise<AssembledContext>;
