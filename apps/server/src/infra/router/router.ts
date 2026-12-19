import { setTimeout as delay } from 'node:timers/promises';
import {
  DEFAULT_CHANNEL_CONCURRENCY, ChannelRatePolicySchema, ModelCapsSchema, modelEmbeddingDimensions, modelId, modelWindowTokens, ParallelLimitSchema, resolveRoleBinding,
  ScribeConfigSchema, DEFAULT_SAFETY_TIMEOUT_MS, frontTimeouts, narratorExcerpt, roleForProfile, ROLE_SPECS, roleWindowSettings, upgradeLegacyBindings, usableInputWindow,
} from '@wuyu/shared';
import type {
  AgentRole, BindingSource, BindingTarget, ChannelProbeResponse, ChannelWrite, ConcurrencyConfig, ContextConfig,
  ProfileBinding, ProfileId, ProviderKind, PublicConfig, RoleBindings, RoleTunings, RoleWindowSettings, ServiceRoleConfigs,
} from '@wuyu/shared';
import { z } from 'zod';
import { createTokenEstimator } from '../index.ts';
import { anthropic } from './adapters/anthropic.ts';
import { gemini } from './adapters/gemini.ts';
import { openaiCompat } from './adapters/openai-compat.ts';
import { openaiResponses } from './adapters/openai-responses.ts';
import { observeScopedAttempt } from './attempt-scope.ts';
import { CapsStore, requestUsed } from './caps.ts';
import { createCassetteFetch } from './cassette.ts';
import { isRateLimited, PriorityQueue } from './queue.ts';
import { makeStructure, StructureFailure, structureModes, validateStructured } from './structured.ts';
import { abortable, checkAbort, emptyUsage, RouterError } from './types.ts';
import type {
  FinalResult, LegacyModelCall, ModelCall, ModelCaps, ModelFetch, ModelSpec, ModelTarget, Priority, ProviderAdapter,
  RerankHit, StopReason, StreamEvent, StructuredMode, ToolOutput, Usage, WireRequest, WireStructure,
} from './types.ts';

const adapters: Record<ProviderKind, ProviderAdapter> = { openai_compat: openaiCompat, openai_responses: openaiResponses, gemini, anthropic };
const isRefused = (reason: StopReason): reason is 'refusal' | 'safety' => reason === 'refusal' || reason === 'safety';
const publicTarget = ({ channel, kind, model }: ModelSpec): ModelTarget => ({ channel, kind, model });
const targetKey = (target: ModelTarget) => JSON.stringify([target.channel, target.kind, target.model]);
type EventSink = (event: StreamEvent) => void;
type RetryBudget = { transient: number; parameters: Set<string>; max: number };
type AttemptOptions = { role?: AgentRole; mode?: StructuredMode | undefined; hasPublished?: (() => boolean) | undefined;
  lifecycle?: ModelCall['attemptLifecycle'] };
type RouterSettings = RoleBindings & {
  channels: ReadonlyMap<string, ChannelWrite>;
  services: ServiceRoleConfigs;
  context: ContextConfig | undefined;
  roleTuning: RoleTunings;
  perChannelDefault: number;
  scribeParallel: number;
  frontTimeout: number;
};
const bindingChain = ({ channel, model, fallback }: ProfileBinding): BindingTarget[] => [{ channel, model }, ...fallback];
const newBudget = (max = 2): RetryBudget => ({ transient: 0, parameters: new Set(), max });
const laneTiers: Partial<Record<AgentRole, number>> = {
  intent_gate: 0, tiandao_judge: 0, narrator: 0, npc_intent: 1, 'steward.scene': 1,
  'probe.undercurrent': 2, 'probe.memory': 2, 'probe.lore': 3,
};
const embeddingModelPatterns = [/^Qwen\/Qwen3-(?:VL-)?Embedding-/iu, /(?:^|[\/_-])embed(?:ding)?(?:[\/_-]|$)/iu];
const rerankModelPatterns = [/^Qwen\/Qwen3-(?:VL-)?Reranker-/iu, /(?:^|[\/_-])rerank(?:er)?(?:[\/_-]|$)/iu];

export interface AttemptRecord extends ModelTarget {
  profile: ProfileId;
  role: AgentRole;
  scope?: string;
  taskId?: string;
  usage: Usage;
  ttftMs?: number;
  totalMs: number;
  status: 'ok' | 'refused' | 'aborted' | 'error:retryable' | 'error:param' | 'error:auth' | 'error:quota' | 'error:parse';
}
export interface RefusalStats { total: number; refused: number; rate: number; alert: boolean }
export interface RouterOptions {
  channels?: readonly ChannelWrite[];
  defaults?: RoleBindings['defaults'];
  families?: RoleBindings['families'];
  roles?: RoleBindings['roles'];
  services?: ServiceRoleConfigs;
  context?: ContextConfig;
  frontPipeline?: Parameters<typeof frontTimeouts>[0];
  roleTuning?: RoleTunings;
  /** @deprecated Pass the V2 role/family/default settings. */
  bindings?: PublicConfig['bindings'];
  fetch?: ModelFetch;
  caps?: CapsStore;
  concurrency?: number | Partial<ConcurrencyConfig>;
  scribe?: { maxParallel?: number };
  /** Optional foreground deadline for the start of provider output. */
  firstTokenMs?: number | undefined;
  /** Optional background deadline, including queue time and retries for a target. */
  totalMs?: number | undefined;
  now?: () => number;
  random?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** The caller that owns the save can persist this record to llm_calls. */
  onAttempt?: (record: AttemptRecord) => void | Promise<void>;
  onWarning?: (warning: { profile: ProfileId } & RefusalStats) => void | Promise<void>;
}
export interface RouteOptions { chain?: readonly ModelSpec[]; onEvent?: EventSink }
export interface ProbeOptions { model?: string; cache?: boolean; signal?: AbortSignal }
export interface EmbedOptions { priority?: Priority; signal?: AbortSignal; dimensions?: number }
export interface RerankOptions { priority?: Priority; signal?: AbortSignal; topN?: number; instruction?: string }
export interface ModelBudget {
  settings: RoleWindowSettings & { modelWindowTokens?: number };
  estimateInputTokens?: (text: string) => number;
  narratorExcerptTokens?: number;
  windowAssumed?: boolean;
}
type SettingsUpdate = Pick<
  RouterOptions,
  'channels' | 'defaults' | 'families' | 'roles' | 'services' | 'bindings' | 'context' | 'frontPipeline' | 'roleTuning' | 'concurrency' | 'scribe'
>;

function notify<T>(handler: ((value: T) => void | Promise<void>) | undefined, value: T): void {
  try { void Promise.resolve(handler?.(value)).catch(() => {}); } catch { /* Observers cannot change routing. */ }
}

function safeError(error: unknown, fallback: 'parse' | 'retryable' = 'retryable'): RouterError {
  return error instanceof RouterError ? error : new RouterError(fallback);
}

const resultFor = (stopReason: StopReason): Pick<FinalResult, 'text' | 'usage' | 'stopReason'> =>
  ({ text: '', usage: emptyUsage(), stopReason });

function retryAfter(res: Response): number | undefined {
  const raw = res.headers.get('retry-after')?.trim();
  if (!raw) return undefined;
  const ms = /^\d+(?:\.\d+)?$/u.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, ms)) : undefined;
}

export class ModelRouter {
  #settings: RouterSettings = { channels: new Map(), defaults: null, families: {}, roles: {}, services: {}, context: undefined,
    roleTuning: {}, scribeParallel: ScribeConfigSchema.parse({}).maxParallel, perChannelDefault: DEFAULT_CHANNEL_CONCURRENCY, frontTimeout: DEFAULT_SAFETY_TIMEOUT_MS };
  readonly #caps: CapsStore;
  readonly #queue: PriorityQueue;
  readonly #scribeQueue: PriorityQueue;
  readonly #fetch: ModelFetch;
  readonly #firstTokenMs: number | undefined;
  readonly #totalMs: number | undefined;
  readonly #now: () => number;
  readonly #random: () => number;
  readonly #sleep: NonNullable<RouterOptions['sleep']>;
  readonly #onAttempt: RouterOptions['onAttempt'];
  readonly #onWarning: RouterOptions['onWarning'];
  readonly #stats = new Map<AgentRole, RefusalStats>();
  readonly #estimator = createTokenEstimator();

  constructor(options: RouterOptions = {}) {
    this.#now = options.now ?? (() => performance.now());
    this.#random = options.random ?? Math.random;
    this.#queue = new PriorityQueue((id) => {
      const channel = this.#settings.channels.get(id);
      return { ...channel, maxConcurrent: channel?.maxConcurrent ?? this.#settings.perChannelDefault };
    }, { now: this.#now, random: this.#random });
    // Scribes cannot occupy a foreground slot, even when the ordinary channel has only one.
    this.#scribeQueue = new PriorityQueue((id) => ({ ...this.#settings.channels.get(id),
      maxConcurrent: this.#settings.scribeParallel, initialConcurrent: this.#settings.scribeParallel,
    }), { now: this.#now, random: this.#random });
    this.updateSettings(options);
    this.#caps = options.caps ?? new CapsStore();
    this.#fetch = options.fetch ?? createCassetteFetch();
    this.#firstTokenMs = options.firstTokenMs;
    this.#totalMs = options.totalMs;
    if ([this.#firstTokenMs, this.#totalMs].some((ms) => ms !== undefined
      && (!Number.isInteger(ms) || ms < 1 || ms > 2_147_483_647))) throw new RouterError('param');
    this.#sleep = options.sleep ?? (async (ms, signal) => { await delay(ms, undefined, signal ? { signal } : {}); });
    this.#onAttempt = options.onAttempt;
    this.#onWarning = options.onWarning;
  }

  /** Apply persisted settings to future calls without draining or replacing the shared queue. */
  updateSettings({ channels, defaults, families, roles, services, bindings, context, frontPipeline, roleTuning, concurrency, scribe }: SettingsUpdate): void {
    const previous = this.#settings;
    const legacy = bindings && upgradeLegacyBindings(bindings);
    const perChannelDefault = (typeof concurrency === 'number' ? concurrency : concurrency?.perChannelDefault) ?? previous.perChannelDefault;
    if (!ParallelLimitSchema.safeParse(perChannelDefault).success
      || channels?.some(({ maxConcurrent, minConcurrent, initialConcurrent, rpmLimit, minDispatchGapMs }) =>
        !ChannelRatePolicySchema.safeParse({ maxConcurrent, minConcurrent, initialConcurrent, rpmLimit, minDispatchGapMs }).success)) {
      throw new RouterError('param');
    }
    this.#settings = {
      channels: channels ? new Map(channels.map((channel) => [channel.id, structuredClone(channel)])) : previous.channels,
      defaults: structuredClone(defaults !== undefined ? defaults : legacy ? legacy.defaults : previous.defaults),
      families: structuredClone(families ?? legacy?.families ?? previous.families),
      roles: structuredClone(roles ?? legacy?.roles ?? previous.roles),
      services: services ? structuredClone(services) : previous.services,
      context: context ? structuredClone(context) : previous.context,
      frontTimeout: frontPipeline ? frontTimeouts(frontPipeline).safety : previous.frontTimeout,
      roleTuning: roleTuning ? structuredClone(roleTuning) : previous.roleTuning,
      perChannelDefault, scribeParallel: scribe?.maxParallel ?? previous.scribeParallel,
    };
    this.#queue.refresh();
    this.#scribeQueue.refresh();
  }

  #orderedServiceChannels(
    settings: RouterSettings,
    capable: (channel: ChannelWrite) => boolean,
    channelId?: string,
    preferredId?: string,
  ): ChannelWrite[] {
    if (channelId !== undefined) {
      const exact = settings.channels.get(channelId);
      return exact && capable(exact) ? [exact] : [];
    }
    const ordered: ChannelWrite[] = [];
    const seen = new Set<string>();
    const push = (id: string | undefined) => {
      if (!id || seen.has(id)) return;
      const channel = settings.channels.get(id);
      if (channel && capable(channel)) {
        seen.add(id);
        ordered.push(channel);
      }
    };
    push(preferredId);
    push(settings.defaults?.channel);
    for (const channel of settings.channels.values()) {
      if (!seen.has(channel.id) && capable(channel)) {
        seen.add(channel.id);
        ordered.push(channel);
      }
    }
    return ordered;
  }

  /** Resolve an explicitly configured or auto-discovered embedding-capable channel. */
  embeddingTarget(model?: string, channelId?: string): ModelSpec | undefined {
    const settings = this.#settings;
    const explicit = model?.trim() || undefined;
    const svc = settings.services.embedding?.binding ?? undefined;
    if (channelId === undefined && svc && (!explicit || svc.model === explicit)) {
      const ch = settings.channels.get(svc.channel);
      if (ch && adapters[ch.kind].embedding) {
        const spec = this.#serviceTarget(ch.id, svc.model, settings);
        if (spec) return spec;
      }
      if (!explicit) return undefined;
    }
    const channels = this.#orderedServiceChannels(settings, (ch) => Boolean(adapters[ch.kind].embedding), channelId, svc?.channel);
    if (explicit) {
      const bound = this.#configuredTargets(settings);
      for (const channel of channels) {
        if (channelId === undefined
          && !channel.models?.some((entry) => modelId(entry) === explicit)
          && !bound.some((target) => target.channel === channel.id && target.model === explicit)) continue;
        const spec = this.#serviceTarget(channel.id, explicit, settings);
        if (spec) return spec;
      }
      if (channelId === undefined && !svc && settings.defaults) {
        const defCh = settings.channels.get(settings.defaults.channel);
        if (defCh && adapters[defCh.kind].embedding && !defCh.models?.length) {
          const spec = this.#serviceTarget(defCh.id, explicit, settings);
          if (spec) return spec;
        }
      }
      return undefined;
    }
    for (const channel of channels) {
      for (const entry of channel.models ?? []) {
        const candidate = modelId(entry);
        const hasDim = typeof entry === 'object' && entry.dimensions !== undefined;
        if (!hasDim && !embeddingModelPatterns.some((pattern) => pattern.test(candidate))) continue;
        const spec = this.#serviceTarget(channel.id, candidate, settings);
        if (spec) return spec;
      }
    }
    if (channelId === undefined && settings.defaults) {
      const defCh = settings.channels.get(settings.defaults.channel);
      if (defCh && adapters[defCh.kind].embedding && embeddingModelPatterns.some((pattern) => pattern.test(settings.defaults!.model))) {
        return this.#serviceTarget(defCh.id, settings.defaults.model, settings);
      }
    }
    return undefined;
  }

  rerankTarget(model?: string, channelId?: string): ModelSpec | undefined {
    const settings = this.#settings;
    const svc = settings.services.reranker?.binding ?? undefined;
    if (channelId === undefined && !model?.trim() && svc) {
      const ch = settings.channels.get(svc.channel);
      if (!ch || !adapters[ch.kind].rerank) return undefined;
      return this.#serviceTarget(ch.id, svc.model, settings);
    }
    const explicit = model?.trim() || svc?.model || settings.context?.rerankModel?.trim();
    const channels = this.#orderedServiceChannels(settings, (ch) => Boolean(adapters[ch.kind].rerank), channelId, svc?.channel);
    if (explicit) {
      const bound = this.#configuredTargets(settings);
      for (const channel of channels) {
        if (channelId === undefined && !channel.models?.some((entry) => modelId(entry) === explicit)
          && !bound.some((target) => target.channel === channel.id && target.model === explicit)) continue;
        const spec = this.#serviceTarget(channel.id, explicit, settings);
        if (spec) return spec;
      }
      if (channelId === undefined && !svc && settings.defaults) {
        const defCh = settings.channels.get(settings.defaults.channel);
        if (defCh && adapters[defCh.kind].rerank && !defCh.models?.length) {
          const spec = this.#serviceTarget(defCh.id, explicit, settings);
          if (spec) return spec;
        }
      }
      return undefined;
    }
    for (const pattern of rerankModelPatterns) {
      for (const channel of channels) {
        for (const entry of channel.models ?? []) {
          const candidate = modelId(entry);
          if (!pattern.test(candidate)) continue;
          const spec = this.#serviceTarget(channel.id, candidate, settings);
          if (spec) return spec;
        }
      }
      if (channelId === undefined && settings.defaults && pattern.test(settings.defaults.model)) {
        const defCh = settings.channels.get(settings.defaults.channel);
        if (defCh && adapters[defCh.kind].rerank) {
          const spec = this.#serviceTarget(defCh.id, settings.defaults.model, settings);
          if (spec) return spec;
        }
      }
    }
    return undefined;
  }

  serviceSettings(): ServiceRoleConfigs {
    return structuredClone(this.#settings.services);
  }

  contextSettings(): ContextConfig | undefined {
    const context = this.#settings.context;
    return context ? structuredClone(context) : undefined;
  }

  refusalStats(profile: ProfileId): RefusalStats {
    const role = roleForProfile(profile);
    return { ...((role && this.#stats.get(role)) || { total: 0, refused: 0, rate: 0, alert: false }) };
  }

  estimateInputTokens(target: ModelTarget, text: string): number {
    const key = targetKey(target);
    if (this.#estimator.hasObservation(key)) return this.#estimator.estimate(key, text);
    let chars = 0;
    for (const _char of text) chars++;
    return chars;
  }

  /** Binding targets only, with no resolved credentials. */
  resolveRole(role: AgentRole): { chain: BindingTarget[]; source: BindingSource } {
    return this.#resolve(role);
  }

  budgetFor(role: AgentRole): ModelBudget {
    const { context, channels } = this.#settings;
    const settings = roleWindowSettings(context, role);
    const excerpt = role === 'narrator' ? { narratorExcerptTokens: narratorExcerpt(context).tokens } : {};
    const binding = resolveRoleBinding(role, this.#settings)?.binding;
    const channel = binding && channels.get(binding.channel);
    if (!binding || !channel) return { settings, ...excerpt };
    const modelWindow = modelWindowTokens(channel, binding.model);
    const target = { channel: binding.channel, kind: channel.kind, model: binding.model };
    return { ...excerpt, windowAssumed: modelWindow === undefined,
      // Channel metadata describes the provider, not an explicit input limit.
      settings,
      estimateInputTokens: (text) => this.estimateInputTokens(target, text) };
  }

  async call<T>(request: ModelCall<T> | LegacyModelCall<T>, options: RouteOptions = {}): Promise<FinalResult<T>> {
    const role = request.role ?? roleForProfile(request.profile!);
    if (!role) throw new RouterError('param', { hint: 'no_model_for_role' });
    if (request.deadlineOwner === 'front' && (!request.signal || request.priority !== 0 || request.stream
      || request.output.type !== 'json' || ROLE_SPECS[role].lane !== 'wait')) throw new RouterError('param');
    if (request.retryMaxAttempts !== undefined && (!Number.isInteger(request.retryMaxAttempts)
      || request.retryMaxAttempts < 0 || request.retryMaxAttempts > 3)) throw new RouterError('param');
    const settings = this.#settings;
    const tuning = settings.roleTuning[role];
    const roleBudget = roleWindowSettings(settings.context, role);
    if (request.maxOutputTokens !== undefined && (!Number.isSafeInteger(request.maxOutputTokens) || request.maxOutputTokens < 1)) throw new RouterError('param');
    const hasSamplingTuning = tuning?.temperature !== undefined || tuning?.topP !== undefined || tuning?.topK !== undefined;
    const call: ModelCall<T> = {
      ...request,
      role,
      maxOutputTokens: request.maxOutputTokens !== undefined && roleBudget.maxOutputTokens !== undefined
        ? Math.min(request.maxOutputTokens, roleBudget.maxOutputTokens) : request.maxOutputTokens ?? roleBudget.maxOutputTokens,
      ...(hasSamplingTuning
        ? {
            sampling: {
              ...request.sampling,
              ...(tuning?.temperature === undefined ? {} : { temperature: tuning.temperature }),
              ...(tuning?.topP === undefined ? {} : { topP: tuning.topP }),
              ...(tuning?.topK === undefined ? {} : { topK: tuning.topK }),
            },
          }
        : {}),
      ...(tuning?.thinking ? { thinking: tuning.thinking } : {}),
    };
    if (call.signal?.aborted) return this.#deliver(call, resultFor('aborted'), options.onEvent, false);
    const chain = options.chain ?? this.#resolve(role, settings).chain;
    const conservative = ROLE_SPECS[role].fallback === 'conservative';
    const prompt = call.messages.map(({ text }) => text).join('');
    let last = new RouterError('param');
    let switchedRefusal = false;
    for (let i = 0; i < chain.length; i++) {
      const target = chain[i]!;
      let published = false;
      const publish = call.stream && call.priority !== 3 && call.output.type === 'text' && options.onEvent
        ? (event: StreamEvent) => { published = true; notify(options.onEvent, event); }
        : undefined;
      try {
        checkAbort(call.signal);
        const spec = 'kind' in target ? target : this.#spec(target.channel, target.model, settings);
        if (this.estimateInputTokens(spec, prompt) > usableInputWindow(roleBudget.windowTokens, call.maxOutputTokens)) {
          throw new RouterError('param', { hint: 'context_window_exceeded' });
        }
        const result = await this.#runTarget(call, spec, publish, () => published);
        if (!isRefused(result.stopReason)) return this.#deliver(call, result, options.onEvent, published);
        last = new RouterError('refusal', { stopReason: result.stopReason, partial: result });
        const next = chain.findIndex((target, index) => index > i && target.channel !== spec.channel);
        // A different model cannot safely continue prose already shown to the player.
        if (!published && !switchedRefusal && next >= 0) {
          switchedRefusal = true;
          i = next - 1;
          continue;
        }
        if (conservative) break;
        return this.#deliver(call, published ? result : { ...result, text: '' }, options.onEvent, published);
      } catch (error) {
        last = safeError(error);
        if (call.signal?.aborted || last.kind === 'aborted') {
          const { json: _json, toolCalls: _tools, ...partial } = last.details.partial ?? resultFor('aborted') as FinalResult;
          return this.#deliver(call, { ...partial, stopReason: 'aborted' }, options.onEvent, published);
        }
        if (published && !conservative) throw last;
        if (published) break;
      }
    }
    if (conservative) return this.#conservative(last, options.onEvent);
    throw last;
  }

  /** For callers that prefer iteration to callbacks. Returning early cancels the underlying request. */
  async *stream<T>(call: ModelCall<T> | LegacyModelCall<T>, options: Omit<RouteOptions, 'onEvent'> = {}): AsyncGenerator<StreamEvent, FinalResult<T>> {
    const cancelled = new AbortController();
    const signal = call.signal ? AbortSignal.any([call.signal, cancelled.signal]) : cancelled.signal;
    const events: StreamEvent[] = [];
    let settle: { result: FinalResult<T> } | { error: unknown } | undefined;
    let wake: (() => void) | undefined;
    void this.call({ ...call, stream: true, signal }, { ...options, onEvent: (event) => {
      events.push(event);
      wake?.();
    } }).then((result) => { settle = { result }; wake?.(); }, (error: unknown) => { settle = { error }; wake?.(); });
    try {
      for (;;) {
        const event = events.shift();
        if (event) yield event;
        else if (settle) {
          if ('error' in settle) throw settle.error;
          return settle.result;
        } else await new Promise<void>((resolve) => { wake = resolve; });
      }
    } finally { if (!settle) cancelled.abort(); }
  }

  async embed(text: string, target: ModelSpec, options: EmbedOptions = {}): Promise<number[]> {
    const final = adapters[target.kind].embedding?.final;
    if (!final) throw new RouterError('param');
    return this.#embedRequest(text, target, options, 2, final);
  }

  async embedBatch(inputs: readonly string[], target: ModelSpec, options: EmbedOptions = {}): Promise<number[][]> {
    if (!inputs.length) return [];
    const embedding = adapters[target.kind].embedding;
    if (!embedding) throw new RouterError('param');
    const final = embedding.finalBatch;
    if (final) return this.#embedRequest(inputs, target, options, 3, (json) => final(json, inputs.length));
    const vectors: number[][] = [];
    for (const text of inputs) vectors.push(await this.embed(text, target, { priority: 3, ...options }));
    return vectors;
  }

  #embedRequest<T>(input: string | readonly string[], target: ModelSpec, options: EmbedOptions, defaultPriority: Priority,
    final: (json: unknown) => T): Promise<T> {
    const embedding = adapters[target.kind].embedding;
    if (!embedding) throw new RouterError('param');
    const { signal, priority = defaultPriority, dimensions } = options;
    return this.#requestJson(target, priority, signal, (attemptSignal, caps) => embedding.build(input, target, attemptSignal, {
      caps, ...(dimensions === undefined ? {} : { dimensions }),
    }), final);
  }

  async rerank(query: string, documents: readonly string[], target: ModelSpec, options: RerankOptions = {}): Promise<RerankHit[]> {
    if (!documents.length) return [];
    const rerank = adapters[target.kind].rerank;
    if (!rerank || !query.trim()) throw new RouterError('param');
    const { signal, priority = 2, topN, instruction } = options;
    return this.#requestJson(target, priority, signal, (attemptSignal, caps) => rerank.build(query, documents, target, attemptSignal, {
      caps, ...(topN === undefined ? {} : { topN }), ...(instruction === undefined ? {} : { instruction }),
    }), (json) => rerank.final(json, documents.length));
  }

  #requestJson<T>(target: ModelSpec, priority: Priority, signal: AbortSignal | undefined,
    build: (signal: AbortSignal, caps: ModelCaps) => WireRequest, final: (json: unknown) => T): Promise<T> {
    const adapter = adapters[target.kind];
    return this.#retry(target, priority, signal, newBudget(), async (queueSignal) => this.#timed(priority, queueSignal, async (attemptSignal, firstToken) => {
      const request = build(attemptSignal, this.#caps.resolve(target));
      try {
        const res = await this.#send(request, adapter, attemptSignal);
        const result = final(await this.#readJson(res, attemptSignal));
        firstToken();
        return result;
      } catch (error) {
        const failure = safeError(error);
        const { parameter, ...details } = failure.details;
        if (parameter && !requestUsed(request.init.body, parameter)) throw new RouterError(failure.kind, details);
        throw failure;
      }
    }));
  }

  async probeChannel(target: ModelSpec | string, options: ProbeOptions = {}): Promise<ChannelProbeResponse> {
    try { return await this.#probe(target, options); }
    catch (error) {
      const failure = safeError(error, 'parse');
      // Even a proxy that reflects a credential as partial reply text must not expose it through health checks.
      const { status, timeout, stopReason } = failure.details;
      throw new RouterError(failure.kind, {
        ...(status === undefined ? {} : { status }), ...(timeout ? { timeout } : {}), ...(stopReason ? { stopReason } : {}),
      });
    }
  }

  async #probe(target: ModelSpec | string, options: ProbeOptions): Promise<ChannelProbeResponse> {
    const spec = typeof target === 'string' ? this.#spec(target, options.model) : target;
    const caps = this.#caps.resolve(spec);
    const ping: ModelCall = { role: 'narrator', messages: [{ kind: 'turn', role: 'user', text: '请只回复“通道就绪”。' }],
      stream: true, priority: 1, output: { type: 'text' },
      sampling: { temperature: 0.3, topP: 0.8, topK: 16 }, ...(options.signal ? { signal: options.signal } : {}) };
    const started = this.#now();
    const basic = await this.#execute(ping, spec, newBudget(), undefined, undefined, undefined, false);
    if (isRefused(basic.stopReason)) throw new RouterError('refusal');
    if (!basic.text.trim() || (spec.kind === 'openai_responses' && basic.stopReason !== 'end')) throw new RouterError('parse');
    const latencyMs = Math.max(0, this.#now() - started);

    const output = { type: 'json', name: 'probe_result', schema: z.object({ ok: z.boolean() }) } as const;
    const jsonCall: ModelCall = { ...ping, stream: false, messages: [{ kind: 'turn', role: 'user', text: '请返回 {"ok":true}。' }], output };
    delete jsonCall.sampling;
    const testStructure = async (mode: 'schema' | 'tools'): Promise<boolean> => {
      const disabled = this.#caps.resolve(spec).disabled;
      if (disabled?.includes(mode === 'schema' ? 'response_format' : 'tools')) return false;
      try {
        const result = await this.#execute(jsonCall, spec, newBudget(), makeStructure(output, mode), undefined, undefined, false);
        if (isRefused(result.stopReason)) throw new RouterError('refusal');
        return (await abortable(validateStructured(result, output, mode), options.signal)).ok;
      } catch (error) {
        const failure = safeError(error);
        if (failure.kind === 'param' || failure.kind === 'parse') return false;
        throw failure;
      }
    };
    const schema = spec.kind !== 'anthropic' && await testStructure('schema');
    const tools = await testStructure('tools');
    this.#caps.observeStructure(spec, schema ? 'schema' : tools ? 'tools' : 'prompt', tools);

    let readTokens = basic.usage.cacheReadTokens;
    let writeTokens = basic.usage.cacheWriteTokens;
    if (options.cache) {
      if (caps.minCacheTokens > 24_000) throw new RouterError('param');
      const prefix = '东苍山川、北海星潮、五域风物旧录。';
      const cacheCall: ModelCall = { ...ping, messages: [
        { kind: 'system', zone: 'Z1', cacheBreakpoint: true, text: prefix.repeat(Math.ceil((2 * caps.minCacheTokens + 256) / prefix.length)) },
        ...ping.messages,
      ] };
      for (let i = 0; i < 2; i++) {
        const result = await this.#execute(cacheCall, spec, newBudget(), undefined, undefined, undefined, false);
        if (isRefused(result.stopReason)) throw new RouterError('refusal');
        if (!result.text.trim() || (spec.kind === 'openai_responses' && result.stopReason !== 'end')) throw new RouterError('parse');
        readTokens = result.usage.cacheReadTokens;
        writeTokens = Math.max(writeTokens, result.usage.cacheWriteTokens);
      }
    }
    const { disabled: _disabled, tools: _tools, ...detected } = this.#caps.resolve(spec);
    return { caps: ModelCapsSchema.parse(detected), latencyMs,
      cacheProbe: { supported: readTokens > 0 || writeTokens > 0, readTokens, writeTokens } };
  }

  #spec(channelId: string, model?: string, settings = this.#settings): ModelSpec {
    const channel = settings.channels.get(channelId);
    const first = channel?.models?.[0];
    const selected = model ?? (first === undefined ? undefined : modelId(first))
      ?? this.#configuredTargets(settings).find((target) => target.channel === channelId)?.model;
    if (!channel || !selected) throw new RouterError('param');
    const keyRef = channel.apiKeyRef?.match(/^env:([A-Za-z_][A-Za-z0-9_]*)$/u)?.[1];
    const apiKey = channel.apiKey ?? (keyRef ? process.env[keyRef] : undefined);
    if (channel.apiKeyRef && !apiKey) throw new RouterError('auth');
    const window = modelWindowTokens(channel, selected);
    const dimensions = modelEmbeddingDimensions(channel, selected);
    return { channel: channelId, model: selected, kind: channel.kind,
      ...(channel.baseUrl ? { baseUrl: channel.baseUrl } : {}), ...(apiKey ? { apiKey } : {}),
      ...(window === undefined ? {} : { contextWindowTokens: window }),
      ...(dimensions === undefined ? {} : { embeddingDimensions: dimensions }) };
  }

  #serviceTarget(channelId: string, model: string, settings: RouterSettings): ModelSpec | undefined {
    try {
      const spec = this.#spec(channelId, model, settings);
      // Explicit compatible endpoints can be local and require no key.
      if (spec.apiKey || (spec.kind === 'openai_compat' && spec.baseUrl)) return spec;
    } catch (error) {
      if (!(error instanceof RouterError) || error.kind !== 'auth') throw error;
    }
    return undefined;
  }

  #configuredTargets(settings: RouterSettings): BindingTarget[] {
    const roleTargets = [settings.defaults, ...Object.values(settings.families), ...Object.values(settings.roles)]
      .flatMap((binding) => binding ? bindingChain(binding) : []);
    const serviceTargets = [settings.services.embedding?.binding, settings.services.reranker?.binding]
      .filter((target): target is BindingTarget => Boolean(target));
    return [...roleTargets, ...serviceTargets];
  }

  #resolve(role: AgentRole, settings = this.#settings): { chain: BindingTarget[]; source: BindingSource } {
    const resolved = resolveRoleBinding(role, settings);
    if (!resolved) throw new RouterError('param', { hint: 'no_model_for_role' });
    return { chain: bindingChain(resolved.binding).map((target) => ({ ...target })), source: resolved.source };
  }

  #deliver<T>(call: ModelCall<T>, result: FinalResult<T>, onEvent: EventSink | undefined, published: boolean): FinalResult<T> {
    if (call.output.type === 'text' && !published && result.text) notify(onEvent, { type: 'text', delta: result.text });
    notify(onEvent, { type: 'usage', usage: { ...result.usage } });
    notify(onEvent, { type: 'stop', reason: result.stopReason });
    return result;
  }

  #conservative<T>(error: RouterError, onEvent?: EventSink): FinalResult<T> {
    const result: FinalResult<T> = {
      ...resultFor(error.details.stopReason ?? 'end'),
      degradation: { kind: 'conservative', applyStateChanges: false, replyStyle: 'gentle', reason: error.kind },
    };
    notify(onEvent, { type: 'stop', reason: result.stopReason });
    return result;
  }

  async #runTarget<T>(call: ModelCall<T>, spec: ModelSpec, publish?: EventSink, hasPublished?: () => boolean): Promise<FinalResult<T>> {
    // The front owns its concurrent lanes. Bound independent preflight calls (including intent_gate)
    // over the entire target attempt, even if a retry or the dispatch queue has not started yet.
    const preflight = call.deadlineOwner !== 'front' && !call.stream && ROLE_SPECS[call.role].lane !== 'none';
    const total = call.priority === 0 ? (preflight ? this.#settings.frontTimeout : 0) : this.#totalMs;
    if (!total) return this.#runModes(call, spec, publish, hasPublished);
    const deadline = new AbortController();
    const signal = call.signal ? AbortSignal.any([call.signal, deadline.signal]) : deadline.signal;
    const timer = setTimeout(() => deadline.abort(), total);
    try { return await this.#runModes({ ...call, signal }, spec, publish, hasPublished); }
    catch (error) {
      if (!call.signal?.aborted && deadline.signal.aborted) {
        const partial = safeError(error).details.partial;
        throw new RouterError('retryable', { timeout: 'total', ...(partial ? { partial } : {}) });
      }
      throw error;
    } finally { clearTimeout(timer); }
  }

  async #runModes<T>(call: ModelCall<T>, spec: ModelSpec, publish?: EventSink, hasPublished?: () => boolean): Promise<FinalResult<T>> {
    const budget = newBudget(call.retryMaxAttempts);
    if (call.output.type === 'text') {
      const result = await this.#execute(call, spec, budget, undefined, publish, hasPublished, true, (partial) => {
        if (!partial.text && partial.stopReason !== 'length') throw new RouterError('parse');
      });
      return result as FinalResult<T>;
    }
    const output = call.output;
    const modes = structureModes(spec.kind, this.#caps.resolve(spec), call.structuredModePreference);
    let feedback: string | undefined;
    for (const mode of modes) {
      for (let pass = 0; pass < (mode === 'prompt' ? 1 + (call.retryMaxAttempts ?? 1) : 1); pass++) {
        const wire = makeStructure(output, mode, pass > 0 ? feedback : undefined);
        try {
          let json!: T;
          const result = await this.#execute(call, spec, budget, wire, undefined, undefined, true, async (partial) => {
            json = await validateStructured(partial, output, mode);
          });
          if (isRefused(result.stopReason)) return result as FinalResult<T>;
          const { toolCalls: _tools, ...safe } = result;
          return { ...safe, json, structuredMode: mode };
        } catch (error) {
          const failure = safeError(error, 'parse');
          if (failure.kind !== 'parse' && failure.kind !== 'param') throw failure;
          // A prompt retry is for a bad output, not a rejected request.
          if (mode === 'prompt' && (failure.kind === 'param' || pass >= (call.retryMaxAttempts ?? 1))) throw failure;
          if (mode === 'prompt' && call.retryMaxAttempts !== undefined) {
            if (budget.transient >= budget.max) throw failure;
            budget.transient++;
          }
          feedback = failure instanceof StructureFailure ? failure.feedback : '未收到完整且合法的 JSON。';
        }
      }
    }
    throw new RouterError('parse');
  }

  async #execute(
    call: ModelCall, spec: ModelSpec, budget: RetryBudget, wire?: WireStructure, publish?: EventSink,
    hasPublished?: () => boolean, observe = true, verify?: (result: FinalResult) => Promise<void> | void,
  ): Promise<FinalResult> {
    return this.#retry(spec, call.priority, call.signal, budget, async (queueSignal) => {
      const adapter = adapters[spec.kind];
      const started = this.#now();
      let ttftMs: number | undefined;
      const partial: FinalResult = { ...resultFor('end'), target: publicTarget(spec) };
      let request: WireRequest | undefined;
      let onWire = false;
      let rateAfter: number | undefined;
      try {
        const execute = async (signal: AbortSignal, firstToken: () => void) => {
          const mark = () => { ttftMs ??= Math.max(0, this.#now() - started); firstToken(); };
          request = adapter.build({ ...call, signal }, spec, this.#caps.resolve(spec), wire);
          if (call.attemptLifecycle?.canStart() === false) throw new RouterError('aborted');
          call.attemptLifecycle?.active(true);
          onWire = true;
          const response = await this.#send(request, adapter, signal);
          rateAfter = retryAfter(response);
          if (!call.stream) {
            const result = adapter.final(await this.#readJson(response, signal));
            if (result.text || result.toolCalls?.length) mark();
            Object.assign(partial, result);
            return;
          }
          let stopped = false;
          const tools: ToolOutput[] = [];
          for await (const event of adapter.stream(response, signal)) {
            checkAbort(signal);
            if (event.type === 'text') {
              mark();
              partial.text += event.delta;
              publish?.(event);
            } else if (event.type === 'usage') partial.usage = event.usage;
            else if (event.type === 'tool') { mark(); tools.push(event.tool); }
            else if (event.type === 'tool_delta') mark();
            else if (event.type === 'reasoning') firstToken();
            else { partial.stopReason = event.reason; stopped = true; }
          }
          if (!stopped) throw new RouterError('parse');
          if (tools.length) partial.toolCalls = tools;
        };
        // C4 owns the deadline for its non-streaming lanes, which have no first token before the full JSON.
        if (call.deadlineOwner === 'front') await execute(queueSignal, () => {});
        else await this.#timed(call.priority, queueSignal, execute);
        if (partial.stopReason === 'aborted') throw new RouterError('aborted');
        if (spec.kind === 'openai_responses' && call.output.type === 'text') delete partial.toolCalls;
        if (verify && !isRefused(partial.stopReason)) {
          checkAbort(queueSignal);
          const verification = verify(partial);
          if (verification) await abortable(verification, queueSignal);
        }
        if (observe) this.#observe(call, spec, partial.usage, isRefused(partial.stopReason) ? 'refused' : 'ok', started, ttftMs);
        return partial;
      } catch (error) {
        const failure = safeError(error);
        const { parameter, ...details } = failure.details;
        if (spec.kind === 'openai_responses') delete partial.toolCalls;
        if (failure.kind === 'refusal') {
          partial.stopReason = details.stopReason ?? 'refusal';
          if (observe) this.#observe(call, spec, partial.usage, 'refused', started, ttftMs);
          return partial;
        }
        const status: AttemptRecord['status'] = failure.kind === 'aborted' ? 'aborted' : `error:${failure.kind}`;
        if (observe) this.#observe(call, spec, partial.usage, status, started, ttftMs);
        const learn = parameter && !(spec.kind === 'anthropic' && parameter === 'max_tokens') && requestUsed(request?.init.body, parameter);
        if (failure instanceof StructureFailure) throw failure;
        throw new RouterError(failure.kind, {
          ...details, ...(learn ? { parameter } : {}),
          ...(isRateLimited(failure) && rateAfter !== undefined ? { retryAfterMs: rateAfter } : {}),
          ...(failure.kind === 'aborted' || partial.text ? { partial: { ...partial, stopReason: 'aborted' } } : {}),
        });
      } finally { if (onWire) call.attemptLifecycle?.active(false); }
    }, { role: call.role, mode: wire?.mode, hasPublished, lifecycle: call.attemptLifecycle });
  }

  #observe(call: ModelCall, spec: ModelSpec, usage: Usage, status: AttemptRecord['status'], started: number, ttftMs?: number): void {
    const { role, scope, taskId } = call;
    const profile = call.profile ?? role;
    if (status === 'ok' && usage.inputTokens) {
      this.#estimator.observe(targetKey(spec), call.messages.map((message) => message.text).join('\n\n'), usage.inputTokens);
    }
    if (status === 'ok' || status === 'refused') {
      const previous = this.refusalStats(role);
      const total = previous.total + 1;
      const refused = previous.refused + (status === 'refused' ? 1 : 0);
      const rate = refused / total;
      const next = { total, refused, rate, alert: rate > 0.02 };
      this.#stats.set(role, next);
      if (next.alert && !previous.alert) notify(this.#onWarning, { profile, ...next });
    }
    const attempt: AttemptRecord = { ...publicTarget(spec), profile, role, ...(scope === undefined ? {} : { scope }),
      ...(taskId === undefined ? {} : { taskId }), usage: { ...usage }, status,
      totalMs: Math.max(0, this.#now() - started), ...(ttftMs === undefined ? {} : { ttftMs }) };
    observeScopedAttempt(attempt);
    notify(this.#onAttempt, attempt);
  }

  async #retry<T>(
    spec: ModelSpec, priority: Priority, signal: AbortSignal | undefined, budget: RetryBudget,
    task: (signal: AbortSignal) => Promise<T>, { role, mode, hasPublished, lifecycle }: AttemptOptions = {},
  ): Promise<T> {
    for (;;) {
      checkAbort(signal);
      if (lifecycle?.canStart() === false) throw new RouterError('aborted');
      try {
        const queue = role === 'extractor' || role === 'lore_scribe' ? this.#scribeQueue : this.#queue;
        return await queue.run(spec.channel, priority, task, signal, {
          subPriority: role ? laneTiers[role] ?? 0 : 0,
          retryRateLimit: (failure) => {
            if (failure.kind !== 'retryable' || hasPublished?.() || budget.transient >= budget.max || lifecycle?.canStart() === false) return false;
            budget.transient++;
            return true;
          },
        });
      }
      catch (error) {
        const failure = safeError(error);
        if (signal?.aborted) throw failure;
        const { parameter } = failure.details;
        if (failure.kind === 'param' && parameter) {
          this.#caps.reject(spec, parameter);
          const rejectedMode = (mode === 'schema' && parameter === 'response_format') || (mode === 'tools' && parameter === 'tools');
          // Responses gateways may report temperature and top_p in separate 400s.
          // Only retry a field that was actually present and never replay published prose.
          const limit=spec.kind==='openai_responses'?Math.max(1,budget.max):1;
          if (!rejectedMode && budget.parameters.size<limit && !budget.parameters.has(parameter) && !hasPublished?.()) {
            budget.parameters.add(parameter);
            continue;
          }
        }
        if (failure.kind === 'retryable' && !isRateLimited(failure) && !failure.details.timeout && !hasPublished?.()
          && budget.transient < budget.max && lifecycle?.canStart() !== false) {
          const backoff = 250 * 2 ** budget.transient++ * (0.75 + 0.5 * this.#random());
          try { await abortable(this.#sleep(Math.max(backoff, failure.details.retryAfterMs ?? 0), signal), signal); }
          catch (error) { throw signal?.aborted ? new RouterError('aborted') : safeError(error); }
          continue;
        }
        throw failure;
      }
    }
  }

  async #timed<T>(priority: Priority, queueSignal: AbortSignal, task: (signal: AbortSignal, firstToken: () => void) => Promise<T>): Promise<T> {
    const ms = priority === 0 ? this.#firstTokenMs : this.#totalMs;
    const deadline = ms === undefined ? undefined : new AbortController();
    const signal = deadline ? AbortSignal.any([queueSignal, deadline.signal]) : queueSignal;
    const timer = deadline && setTimeout(() => deadline.abort(
      new RouterError('retryable', { timeout: priority === 0 ? 'first-token' : 'total' })), ms);
    try {
      checkAbort(signal);
      return await task(signal, () => { if (priority === 0 && timer !== undefined) clearTimeout(timer); });
    } catch (error) {
      if (queueSignal.aborted) throw new RouterError('aborted');
      if (deadline?.signal.aborted) throw deadline.signal.reason;
      throw safeError(error);
    } finally { if (timer !== undefined) clearTimeout(timer); }
  }

  async #send(request: WireRequest, adapter: ProviderAdapter, signal: AbortSignal): Promise<Response> {
    checkAbort(signal);
    const pending = this.#fetch(request.url, request.init);
    void pending.then((res) => {
      if (signal.aborted) void res.body?.cancel().catch(() => {});
    }, () => {});
    const response = await abortable(pending, signal);
    if (response.ok) return response;
    const raw = await abortable(response.text(), signal);
    let body: unknown = raw;
    try { body = JSON.parse(raw) as unknown; } catch { /* Some compatible gateways return plain errors. */ }
    const error = adapter.classify(response.status, body);
    const after = error.kind === 'retryable' || isRateLimited(error) ? retryAfter(response) : undefined;
    throw after === undefined ? error : new RouterError(error.kind, { ...error.details, retryAfterMs: after });
  }

  async #readJson(response: Response, signal: AbortSignal): Promise<unknown> {
    try { return await abortable(response.json(), signal); }
    catch { checkAbort(signal); throw new RouterError('parse'); }
  }
}

export const createModelRouter = (options?: RouterOptions): ModelRouter => new ModelRouter(options);
