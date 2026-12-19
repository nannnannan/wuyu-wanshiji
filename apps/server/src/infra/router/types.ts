import type { AgentPriority, AgentRole, CanonicalMessage, ModelCaps as SharedModelCaps, ProfileId, ProviderKind, StructuredModePreference } from '@wuyu/shared';
import type { ZodType } from 'zod';

export type Priority = AgentPriority;
export type ModelOutput<T = unknown> = { type: 'text' } | { type: 'json'; schema: ZodType<T>; name: string };

export interface ModelCall<T = unknown> {
  role: AgentRole;
  scope?: string;
  taskId?: string;
  structuredModePreference?: StructuredModePreference;
  retryMaxAttempts?: number;
  /** Front structured lanes own one deadline, covering queueing, retries and the entire response. */
  deadlineOwner?: 'front';
  /** A front lane can allow an in-flight response to finish without authorizing another network attempt. */
  attemptLifecycle?: { canStart(): boolean; active(inFlight: boolean): void };
  /** Legacy telemetry label. Routing and fallback always use role. */
  profile?: ProfileId;
  messages: readonly CanonicalMessage[];
  output: ModelOutput<T>;
  stream: boolean;
  maxOutputTokens?: number | undefined;
  sampling?: { temperature?: number; topP?: number; topK?: number };
  thinking?: 'off' | 'low' | 'medium' | 'high';
  priority: Priority;
  signal?: AbortSignal;
}

/** Compatibility for pre-C3 caller objects. New code supplies ModelCall.role. */
export type LegacyModelCall<T = unknown> = Omit<ModelCall<T>, 'role'> & { role?: never; profile: ProfileId };
export interface ModelTarget { channel: string; kind: ProviderKind; model: string }
/** Resolved, server-side target. Never include this object in public results. */
export interface ModelSpec extends ModelTarget {
  baseUrl?: string; apiKey?: string; contextWindowTokens?: number; embeddingDimensions?: number;
}

export const rejectedParameters = [
  'temperature', 'top_p', 'top_k', 'max_completion_tokens', 'max_tokens', 'maxOutputTokens', 'max_output_tokens',
  'reasoning_effort', 'thinking', 'output_config', 'stream_options', 'response_format', 'tools',
  'cache_control', 'mid_system', 'dimensions', 'instruction', 'parallel_tool_calls',
] as const;
export type RejectedParameter = typeof rejectedParameters[number];
export type ModelCaps = { [K in keyof SharedModelCaps]-?: NonNullable<SharedModelCaps[K]> } & {
  tools?: boolean;
  disabled?: readonly RejectedParameter[];
};

export interface Usage {
  /** Total prompt tokens, including cached reads/writes, across all providers. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}
export const emptyUsage = (): Usage => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });

export type StopReason = 'end' | 'length' | 'refusal' | 'safety' | 'aborted';
export type StreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'usage'; usage: Usage }
  | { type: 'stop'; reason: StopReason };

export interface ToolOutput { name: string; input: unknown }
export type ProviderEvent = StreamEvent | { type: 'tool'; tool: ToolOutput } | { type: 'tool_delta' } | { type: 'reasoning' };
export type StructuredMode = 'schema' | 'tools' | 'prompt';
export interface WireStructure { mode: StructuredMode; name: string; schema: Record<string, unknown>; feedback?: string }

export interface FinalResult<T = unknown> {
  text: string;
  usage: Usage;
  stopReason: StopReason;
  toolCalls?: readonly ToolOutput[];
  json?: T;
  target?: ModelTarget;
  structuredMode?: StructuredMode;
  degradation?: { kind: 'conservative'; applyStateChanges: false; replyStyle: 'gentle'; reason: RouterErrorKind };
}

const errors = {
  retryable: 'Temporary model transport failure',
  param: 'Model rejected request parameters',
  auth: 'Model channel authentication failed',
  refusal: 'Model declined to answer',
  quota: 'Model channel quota exhausted',
  aborted: 'Model call cancelled',
  parse: 'Model returned an invalid or incomplete response',
} as const;
export type RouterErrorKind = keyof typeof errors;
export interface RouterErrorDetails {
  hint?: 'no_model_for_role' | 'context_window_exceeded';
  status?: number;
  parameter?: RejectedParameter;
  retryAfterMs?: number;
  timeout?: 'first-token' | 'total';
  partial?: FinalResult;
  stopReason?: 'refusal' | 'safety';
}
export class RouterError extends Error {
  override readonly name = 'RouterError';
  readonly kind: RouterErrorKind;
  readonly details: Readonly<RouterErrorDetails>;

  constructor(kind: RouterErrorKind, details: RouterErrorDetails = {}) {
    super(errors[kind]);
    this.kind = kind;
    this.details = details;
  }
}

export type ModelFetch = (url: string, init: RequestInit) => Promise<Response>;
export interface WireRequest { url: string; init: RequestInit }
export interface RerankHit { index: number; relevanceScore: number }
export interface ProviderAdapter<K extends ProviderKind = ProviderKind> {
  readonly kind: K;
  build(call: ModelCall, spec: ModelSpec, caps: ModelCaps, structure?: WireStructure): WireRequest;
  stream(res: Response, signal?: AbortSignal): AsyncIterable<ProviderEvent>;
  final(json: unknown): FinalResult;
  classify(status: number, body: unknown): RouterError;
  embedding?: {
    build(input: string | readonly string[], spec: ModelSpec, signal?: AbortSignal,
      options?: { dimensions?: number; caps?: ModelCaps }): WireRequest;
    final(json: unknown): number[];
    finalBatch?(json: unknown, expectedCount: number): number[][];
  };
  rerank?: {
    build(query: string, documents: readonly string[], spec: ModelSpec, signal?: AbortSignal,
      options?: { topN?: number; instruction?: string; caps?: ModelCaps }): WireRequest;
    final(json: unknown, expectedCount: number): RerankHit[];
  };
}

/** An SSE adapter consumed a protocol terminator even if the socket is still open. */
export const responseComplete = Symbol('router.responseComplete');

export function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new RouterError('aborted');
}

/** Also stop on transports/mocks that fail to reject their pending read on abort. */
export function abortable<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort);
      reject(new RouterError('aborted'));
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void pending.then((value) => {
      signal.removeEventListener('abort', abort);
      if (!signal.aborted) resolve(value);
    }, (error: unknown) => {
      signal.removeEventListener('abort', abort);
      if (!signal.aborted) reject(error);
    });
  });
}
