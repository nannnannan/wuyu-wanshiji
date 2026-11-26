import { setTimeout as delay } from 'node:timers/promises';
import { ModelCapsSchema } from '@wuyu/shared';
import type { ChannelProbeResponse, ChannelWrite, ProfileId, PublicConfig, ProviderKind } from '@wuyu/shared';
import { z } from 'zod';
import { createTokenEstimator } from '../index.ts';
import { anthropic } from './adapters/anthropic.ts';
import { gemini } from './adapters/gemini.ts';
import { openaiCompat } from './adapters/openai-compat.ts';
import { observeScopedAttempt } from './attempt-scope.ts';
import { CapsStore, requestUsed } from './caps.ts';
import { createCassetteFetch } from './cassette.ts';
import { PriorityQueue } from './queue.ts';
import { makeStructure, StructureFailure, structureModes, validateStructured } from './structured.ts';
import { abortable, checkAbort, emptyUsage, RouterError } from './types.ts';
import type {
  FinalResult, ModelCall, ModelFetch, ModelSpec, ModelTarget, Priority, ProviderAdapter, StopReason, StreamEvent,
  StructuredMode, ToolOutput, Usage, WireRequest, WireStructure,
} from './types.ts';

const adapters: Record<ProviderKind, ProviderAdapter> = { openai_compat: openaiCompat, gemini, anthropic };
const isRefused = (reason: StopReason): reason is 'refusal' | 'safety' => reason === 'refusal' || reason === 'safety';
const publicTarget = ({ channel, kind, model }: ModelSpec): ModelTarget => ({ channel, kind, model });
const targetKey = (target: ModelTarget) => JSON.stringify([target.channel, target.kind, target.model]);
type EventSink = (event: StreamEvent) => void;
type RetryBudget = { transient: number; parameter: boolean };
type BindingTarget = Pick<ModelSpec, 'channel' | 'model'>;
type RouterSettings = { channels: ReadonlyMap<string, ChannelWrite>; bindings: PublicConfig['bindings'] };
const newBudget = (): RetryBudget => ({ transient: 0, parameter: false });

export interface AttemptRecord extends ModelTarget {
  profile: ProfileId;
  usage: Usage;
  ttftMs?: number;
  totalMs: number;
  status: 'ok' | 'refused' | 'aborted' | 'error:retryable' | 'error:param' | 'error:auth' | 'error:quota' | 'error:parse';
}
export interface RefusalStats { total: number; refused: number; rate: number; alert: boolean }
export interface RouterOptions {
  channels?: readonly ChannelWrite[];
  bindings?: PublicConfig['bindings'];
  fetch?: ModelFetch;
  caps?: CapsStore;
  concurrency?: number;
  firstTokenMs?: number;
  totalMs?: number;
  now?: () => number;
  random?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** The caller that owns the save can persist this record to llm_calls. */
  onAttempt?: (record: AttemptRecord) => void | Promise<void>;
  onWarning?: (warning: { profile: ProfileId } & RefusalStats) => void | Promise<void>;
}
export interface RouteOptions { chain?: readonly ModelSpec[]; onEvent?: EventSink }
export interface ProbeOptions { model?: string; cache?: boolean; signal?: AbortSignal }
export interface EmbedOptions { priority?: Priority; signal?: AbortSignal }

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
  return Number.isFinite(ms) ? Math.max(0, Math.min(60_000, ms)) : undefined;
}

export class ModelRouter {
  #settings: RouterSettings = { channels: new Map(), bindings: {} };
  readonly #caps: CapsStore;
  readonly #queue: PriorityQueue;
  readonly #fetch: ModelFetch;
  readonly #firstTokenMs: number;
  readonly #totalMs: number;
  readonly #now: () => number;
  readonly #random: () => number;
  readonly #sleep: NonNullable<RouterOptions['sleep']>;
  readonly #onAttempt: RouterOptions['onAttempt'];
  readonly #onWarning: RouterOptions['onWarning'];
  readonly #stats = new Map<ProfileId, RefusalStats>();
  readonly #estimator = createTokenEstimator();

  constructor(options: RouterOptions = {}) {
    this.updateSettings(options);
    this.#caps = options.caps ?? new CapsStore();
    this.#queue = new PriorityQueue(options.concurrency);
    this.#fetch = options.fetch ?? createCassetteFetch();
    this.#firstTokenMs = options.firstTokenMs ?? 8000;
    this.#totalMs = options.totalMs ?? 60_000;
    if ([this.#firstTokenMs, this.#totalMs].some((ms) => !Number.isFinite(ms) || ms < 1 || ms > 2_147_483_647)) throw new RouterError('param');
    this.#now = options.now ?? (() => performance.now());
    this.#random = options.random ?? Math.random;
    this.#sleep = options.sleep ?? (async (ms, signal) => { await delay(ms, undefined, signal ? { signal } : {}); });
    this.#onAttempt = options.onAttempt;
    this.#onWarning = options.onWarning;
  }

  /** Apply persisted settings to future calls without draining or replacing the shared queue. */
  updateSettings({ channels = [], bindings = {} }: Pick<RouterOptions, 'channels' | 'bindings'>): void {
    this.#settings = { channels: new Map(channels.map((channel) => [channel.id, structuredClone(channel)])),
      bindings: structuredClone(bindings) };
  }

  /** Resolve only an explicitly configured, embedding-capable channel for this exact model. */
  embeddingTarget(model: string): ModelSpec | undefined {
    const settings = this.#settings;
    const bound = Object.values(settings.bindings).flatMap((binding) => binding ? [binding, ...binding.fallback] : []);
    for (const channel of settings.channels.values()) {
      if (!adapters[channel.kind].embedding || !(channel.models?.includes(model)
        || bound.some((target) => target.channel === channel.id && target.model === model))) continue;
      try {
        const spec = this.#spec(channel.id, model, settings);
        // Explicit compatible endpoints can be local and require no key.
        if (spec.apiKey || (spec.kind === 'openai_compat' && spec.baseUrl)) return spec;
      } catch (error) {
        if (!(error instanceof RouterError) || error.kind !== 'auth') throw error;
      }
    }
    return undefined;
  }

  refusalStats(profile: ProfileId): RefusalStats {
    return { ...(this.#stats.get(profile) ?? { total: 0, refused: 0, rate: 0, alert: false }) };
  }

  estimateInputTokens(target: ModelTarget, text: string): number {
    return this.#estimator.estimate(targetKey(target), text);
  }

  async call<T>(call: ModelCall<T>, options: RouteOptions = {}): Promise<FinalResult<T>> {
    if (call.signal?.aborted) return this.#deliver(call, resultFor('aborted'), options.onEvent, false);
    if (!Number.isSafeInteger(call.maxOutputTokens) || call.maxOutputTokens < 1) throw new RouterError('param');
    let chain: readonly (ModelSpec | BindingTarget)[];
    const settings = this.#settings;
    try { chain = options.chain ?? this.#chain(call.profile, settings); }
    catch (error) {
      const failure = safeError(error, 'parse');
      if (call.profile === 'tiandao_judge') return this.#conservative(failure, options.onEvent);
      throw failure;
    }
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
        if (call.profile === 'tiandao_judge') break;
        return this.#deliver(call, published ? result : { ...result, text: '' }, options.onEvent, published);
      } catch (error) {
        last = safeError(error);
        if (call.signal?.aborted || last.kind === 'aborted') {
          const { json: _json, toolCalls: _tools, ...partial } = last.details.partial ?? resultFor('aborted') as FinalResult;
          return this.#deliver(call, { ...partial, stopReason: 'aborted' }, options.onEvent, published);
        }
        if (published && call.profile !== 'tiandao_judge') throw last;
        if (published) break;
      }
    }
    if (call.profile === 'tiandao_judge') return this.#conservative(last, options.onEvent);
    throw last;
  }

  /** For callers that prefer iteration to callbacks. Returning early cancels the underlying request. */
  async *stream<T>(call: ModelCall<T>, options: Omit<RouteOptions, 'onEvent'> = {}): AsyncGenerator<StreamEvent, FinalResult<T>> {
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

  async embed(text: string, target: ModelSpec, { signal, priority = 2 }: EmbedOptions = {}): Promise<number[]> {
    const adapter = adapters[target.kind];
    const embedding = adapter.embedding;
    if (!embedding) throw new RouterError('param');
    return this.#retry(target, priority, signal, newBudget(), async (queueSignal) => this.#timed(priority, queueSignal, async (attemptSignal, firstToken) => {
      const res = await this.#send(embedding.build(text, target, attemptSignal), adapter, attemptSignal);
      const vector = embedding.final(await this.#readJson(res, attemptSignal));
      firstToken();
      return vector;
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
    const ping: ModelCall = { profile: 'narrator', messages: [{ kind: 'turn', role: 'user', text: '请只回复“通道就绪”。' }],
      stream: true, maxOutputTokens: 32, priority: 1, output: { type: 'text' },
      sampling: { temperature: 0.3, topP: 0.8, topK: 16 }, ...(options.signal ? { signal: options.signal } : {}) };
    const started = this.#now();
    const basic = await this.#execute(ping, spec, newBudget(), undefined, undefined, undefined, false);
    if (isRefused(basic.stopReason)) throw new RouterError('refusal');
    if (!basic.text.trim()) throw new RouterError('parse');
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
        if (!result.text.trim()) throw new RouterError('parse');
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
    const bound = Object.values(settings.bindings).filter((binding) => binding !== undefined)
      .flatMap((binding) => [binding, ...binding.fallback]).find((target) => target.channel === channelId)?.model;
    const selected = model ?? channel?.models?.[0] ?? bound;
    if (!channel || !selected) throw new RouterError('param');
    const keyRef = channel.apiKeyRef?.match(/^env:([A-Za-z_][A-Za-z0-9_]*)$/u)?.[1];
    const apiKey = channel.apiKey ?? (keyRef ? process.env[keyRef] : undefined);
    if (channel.apiKeyRef && !apiKey) throw new RouterError('auth');
    return { channel: channelId, model: selected, kind: channel.kind,
      ...(channel.baseUrl ? { baseUrl: channel.baseUrl } : {}), ...(apiKey ? { apiKey } : {}) };
  }

  #chain(profile: ProfileId, settings: RouterSettings): BindingTarget[] {
    const binding = settings.bindings[profile];
    if (!binding) throw new RouterError('param');
    return [binding, ...binding.fallback];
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
    if (call.priority === 0) return this.#runModes(call, spec, publish, hasPublished);
    // Background work gets one total budget per target, including delays and structured-output fallback attempts.
    const deadline = new AbortController();
    const signal = call.signal ? AbortSignal.any([call.signal, deadline.signal]) : deadline.signal;
    const timer = setTimeout(() => deadline.abort(), this.#totalMs);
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
    const budget = newBudget();
    if (call.output.type === 'text') {
      const result = await this.#execute(call, spec, budget, undefined, publish, hasPublished);
      if (!isRefused(result.stopReason) && !result.text && result.stopReason !== 'length') throw new RouterError('parse');
      return result as FinalResult<T>;
    }
    const output = call.output;
    const modes = structureModes(spec.kind, this.#caps.resolve(spec));
    let feedback: string | undefined;
    for (const mode of modes) {
      for (let pass = 0; pass < (mode === 'prompt' ? 2 : 1); pass++) {
        const wire = makeStructure(output, mode, pass > 0 ? feedback : undefined);
        try {
          const result = await this.#execute(call, spec, budget, wire);
          if (isRefused(result.stopReason)) return result as FinalResult<T>;
          checkAbort(call.signal);
          const json = await abortable(validateStructured(result, output, mode), call.signal);
          const { toolCalls: _tools, ...safe } = result;
          return { ...safe, json, structuredMode: mode };
        } catch (error) {
          const failure = safeError(error, 'parse');
          if (failure.kind !== 'parse' && failure.kind !== 'param') throw failure;
          // A prompt retry is for a bad output, not a rejected request.
          if (mode === 'prompt' && (failure.kind === 'param' || pass > 0)) throw failure;
          feedback = failure instanceof StructureFailure ? failure.feedback : '未收到完整且合法的 JSON。';
        }
      }
    }
    throw new RouterError('parse');
  }

  async #execute(
    call: ModelCall, spec: ModelSpec, budget: RetryBudget, wire?: WireStructure, publish?: EventSink,
    hasPublished?: () => boolean, observe = true,
  ): Promise<FinalResult> {
    return this.#retry(spec, call.priority, call.signal, budget, async (queueSignal) => {
      const adapter = adapters[spec.kind];
      const started = this.#now();
      let ttftMs: number | undefined;
      const partial: FinalResult = { ...resultFor('end'), target: publicTarget(spec) };
      let request: WireRequest | undefined;
      try {
        await this.#timed(call.priority, queueSignal, async (signal, firstToken) => {
          const mark = () => { ttftMs ??= Math.max(0, this.#now() - started); firstToken(); };
          request = adapter.build({ ...call, signal }, spec, this.#caps.resolve(spec), wire);
          const response = await this.#send(request, adapter, signal);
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
            else { partial.stopReason = event.reason; stopped = true; }
          }
          if (!stopped) throw new RouterError('parse');
          if (tools.length) partial.toolCalls = tools;
        });
        if (observe) this.#observe(call, spec, partial.usage, isRefused(partial.stopReason) ? 'refused' : 'ok', started, ttftMs);
        return partial;
      } catch (error) {
        const failure = safeError(error);
        const { parameter, ...details } = failure.details;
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
          ...(failure.kind === 'aborted' || partial.text ? { partial: { ...partial, stopReason: 'aborted' } } : {}),
        });
      }
    }, wire?.mode, hasPublished);
  }

  #observe(call: ModelCall, spec: ModelSpec, usage: Usage, status: AttemptRecord['status'], started: number, ttftMs?: number): void {
    if (status === 'ok' && usage.inputTokens) {
      this.#estimator.observe(targetKey(spec), call.messages.map((message) => message.text).join('\n\n'), usage.inputTokens);
    }
    if (status === 'ok' || status === 'refused') {
      const previous = this.refusalStats(call.profile);
      const total = previous.total + 1;
      const refused = previous.refused + (status === 'refused' ? 1 : 0);
      const rate = refused / total;
      const next = { total, refused, rate, alert: rate > 0.02 };
      this.#stats.set(call.profile, next);
      if (next.alert && !previous.alert) notify(this.#onWarning, { profile: call.profile, ...next });
    }
    const attempt: AttemptRecord = { ...publicTarget(spec), profile: call.profile, usage: { ...usage }, status,
      totalMs: Math.max(0, this.#now() - started), ...(ttftMs === undefined ? {} : { ttftMs }) };
    observeScopedAttempt(attempt);
    notify(this.#onAttempt, attempt);
  }

  async #retry<T>(
    spec: ModelSpec, priority: Priority, signal: AbortSignal | undefined, budget: RetryBudget,
    task: (signal: AbortSignal) => Promise<T>, mode?: StructuredMode, hasPublished?: () => boolean,
  ): Promise<T> {
    for (;;) {
      checkAbort(signal);
      try { return await this.#queue.run(spec.channel, priority, task, signal); }
      catch (error) {
        const failure = safeError(error);
        if (signal?.aborted) throw failure;
        const { parameter } = failure.details;
        if (failure.kind === 'param' && parameter) {
          this.#caps.reject(spec, parameter);
          const rejectedMode = (mode === 'schema' && parameter === 'response_format') || (mode === 'tools' && parameter === 'tools');
          if (!rejectedMode && !budget.parameter && !hasPublished?.()) { budget.parameter = true; continue; }
        }
        if (failure.kind === 'retryable' && !failure.details.timeout && !hasPublished?.() && budget.transient < 2) {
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
    const deadline = new AbortController();
    const timeout = new RouterError('retryable', { timeout: priority === 0 ? 'first-token' : 'total' });
    const signal = AbortSignal.any([queueSignal, deadline.signal]);
    const timer = setTimeout(() => deadline.abort(timeout), priority === 0 ? this.#firstTokenMs : this.#totalMs);
    try {
      checkAbort(signal);
      return await task(signal, () => { if (priority === 0) clearTimeout(timer); });
    } catch (error) {
      if (queueSignal.aborted) throw new RouterError('aborted');
      if (deadline.signal.aborted) throw timeout;
      throw safeError(error);
    } finally { clearTimeout(timer); }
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
    const after = error.kind === 'retryable' ? retryAfter(response) : undefined;
    throw after === undefined ? error : new RouterError(error.kind, { ...error.details, retryAfterMs: after });
  }

  async #readJson(response: Response, signal: AbortSignal): Promise<unknown> {
    try { return await abortable(response.json(), signal); }
    catch { checkAbort(signal); throw new RouterError('parse'); }
  }
}

export const createModelRouter = (options?: RouterOptions): ModelRouter => new ModelRouter(options);
