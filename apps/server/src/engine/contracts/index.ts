import { z } from 'zod';
import { DeltaOpSchema, IntentSchema } from '@wuyu/shared';
import type { AssembledContext, ContextRequest, InspectorSnapshot, ReadSnapshot, TurnStreamEvent } from '@wuyu/shared';
import type { ContextDeps } from '../../context/index.ts';
import type { Segment } from '../../context/render/index.ts';
import type { AttemptGate, FrozenDice, FrozenVerdict, Ruling } from '../../domain/ledger/index.ts';
import { ChronicleDraftSchema, JadeDraftSchema, MemoryDraftSchema } from '../../domain/memory/index.ts';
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
export interface ReservedRun extends Run { fromHead: string; continuationOf?: string }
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
  extractionText?: string; taint?: string;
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
export const ExtractionSchema = z.strictObject({
  deltas: z.array(DeltaOpSchema).max(32).default([]), memory: MemoryDraftSchema.prefault({}),
});
export type ExtractionDraft = z.input<typeof ExtractionSchema>;
export type ExtractionContext = {
  saveId: string; userNodeId: string; nodeId: string; input: string; answer: string; verdict: FrozenVerdict; snapshot: ReadSnapshot;
};
export type Extractor = (input: ExtractionContext, signal: AbortSignal) => ExtractionDraft | Promise<ExtractionDraft>;

export const SeasonProposalSchema = z.strictObject({
  deltas: z.array(DeltaOpSchema).max(32).default([]), memory: MemoryDraftSchema.prefault({}),
  chronicle: z.array(ChronicleDraftSchema).max(32).default([]), jade: z.array(JadeDraftSchema).max(48).default([]),
});
export type SeasonProposal = z.input<typeof SeasonProposalSchema>;
export type SeasonResult = z.output<typeof SeasonProposalSchema>;
export interface SeasonStepContext {
  saveId: string; jobId: string; headNodeId: string; fromSeason: number; snapshot: ReadSnapshot;
  priorSteps: Readonly<Record<string, SeasonResult>>; signal: AbortSignal;
}
export interface SeasonStep {
  id: string;
  /** Steps in higher layers wait for all steps in lower layers. */
  layer?: number;
  dependsOn?: readonly string[];
  /** Extra attempts after a failed proposal, from zero to three. Defaults to one. */
  retries?: number;
  run(input: SeasonStepContext): SeasonProposal | Promise<SeasonProposal>;
}
export interface SeasonPlugin {
  steps: readonly SeasonStep[];
  /** Maximum number of simultaneously running steps, from one to eight. Defaults to four. */
  maxConcurrency?: number;
}
export type SeasonJobStatus = 'pending' | 'running' | 'awaiting_commit' | 'committed' | 'failed' | 'abandoned';
export interface SeasonJob { id: string; head: string; fromSeason: number; status: SeasonJobStatus }
export interface SelectedResponse { nodeId: string; userNodeId: string; answer: string; dueMs: number; ticket: number }
export type ContextAssembler = (input: PreparedContext) => Promise<AssembledContext>;
