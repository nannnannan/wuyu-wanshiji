import type { CanonicalMessage } from '@wuyu/shared';
import { rejectedParameter } from '../caps.ts';
import { RouterError } from '../types.ts';
import type { ModelSpec, WireRequest } from '../types.ts';
import { parseSse } from './sse.ts';
import type { SseFrame } from './sse.ts';

export type Obj = Record<string, unknown>;
export const obj = (value: unknown): Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Obj : {};
export const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
export const str = (value: unknown): string => typeof value === 'string' ? value : '';
export const count = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
export const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
export const first = (items: unknown): Obj => obj(list(items)[0]);

interface Block { text: string; breakpoint?: true }
export interface Turn { role: 'system' | 'user' | 'assistant'; blocks: Block[] }
export function conversation(messages: readonly CanonicalMessage[], midSystem: boolean, firstUser: boolean): { system: Block[]; turns: Turn[] } {
  const system: Block[] = [];
  const turns: Turn[] = [];
  const ordered = messages.some(m => m.kind==='injection' && m.label==='preset');
  for (const message of messages) {
    const sourceRole = message.kind==='injection' ? message.origin?.role : undefined;
    const prefix = message.kind==='system' && (!ordered || !turns.length)
      || sourceRole==='system' && !turns.length;
    const block: Block = {
      text: !prefix && message.kind !== 'turn' && !midSystem && (!sourceRole || sourceRole==='system')
        ? '【天道】' + message.text + '【/天道】' : message.text,
      ...(message.kind !== 'injection' && message.cacheBreakpoint ? { breakpoint: true } : {}),
    };
    if (prefix) {
      if (block.text) system.push(block);
      continue;
    }
    if (!block.text) continue;
    const role = message.kind === 'turn' ? message.role :
      sourceRole && sourceRole!=='system' ? sourceRole : midSystem ? 'system' : 'user';
    const last = turns.at(-1);
    if (last?.role === role) last.blocks.push(block);
    else turns.push({ role, blocks: [block] });
  }
  if (firstUser && turns[0]?.role !== 'user') {
    turns.unshift({ role: 'user', blocks: [{ text: '（会话开始）' }] });
  }
  return { system, turns };
}

export function endpoint(spec: ModelSpec, base: string, route: string): string {
  try {
    const url = new URL(spec.baseUrl ?? base);
    if (!/^https?:$/u.test(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    return url.href.replace(/\/+$/u, '') + route;
  } catch { throw new RouterError('param'); }
}

export function post(url: string, body: Obj, headers: Record<string, string>, signal?: AbortSignal): WireRequest {
  return {
    url,
    init: {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
      // Never forward a channel credential to a redirect target.
      redirect: 'error', ...(signal ? { signal } : {}),
    },
  };
}

export function classifyHttp(status: number, body: unknown): RouterError {
  const error = obj(obj(body).error ?? body);
  const code = str(error.code) + ' ' + str(error.type) + ' ' + str(error.status);
  const details = { status };
  if (status === 401 || status === 403) return new RouterError('auth', details);
  if (status === 451 || /\b(?:content_filter|content_policy_violation|safety_block|refusal)\b/iu.test(code)) {
    return new RouterError('refusal', { ...details, stopReason: /content_|safety/iu.test(code) || status === 451 ? 'safety' : 'refusal' });
  }
  if (status === 402 || /\b(?:insufficient_quota|quota_exceeded|billing_hard_limit_reached)\b/iu.test(code)) {
    return new RouterError('quota', details);
  }
  if (status === 429 || status === 408 || status >= 500) return new RouterError('retryable', details);
  if (status === 400 || status === 422) {
    if (/\b(?:context_length_exceeded|context_window_exceeded|input_too_long)\b/iu.test(code)) {
      return new RouterError('param',{...details,hint:'context_window_exceeded'});
    }
    const parameter = status === 400 ? rejectedParameter(body) : undefined;
    return new RouterError('param', { ...details, ...(parameter ? { parameter } : {}) });
  }
  return new RouterError('param', details);
}

export function inBandError(body: Obj, event?: string): RouterError | undefined {
  if (body.error == null && event !== 'error' && body.type !== 'error') return undefined;
  const error = obj(body.error ?? body);
  const code = str(error.code) + ' ' + str(error.type) + ' ' + str(error.status);
  const explicit = Number(error.code ?? error.status);
  const status = Number.isInteger(explicit) && explicit >= 400 && explicit <= 599 ? explicit
    : /\b(?:overloaded_error|model_overloaded)\b/iu.test(code) ? 529
      : /\b(?:rate_limit_error|RATE_LIMIT_EXCEEDED|RESOURCE_EXHAUSTED|insufficient_quota)\b/iu.test(code) ? 429
        : /\b(?:api_error|server_error|INTERNAL|UNAVAILABLE|service_unavailable|timeout|request_timeout)\b/iu.test(code) ? 500
          : /\b(?:authentication_error|UNAUTHENTICATED|invalid_api_key)\b/iu.test(code) ? 401
            : 400;
  return classifyHttp(status, body);
}

export async function* frames(
  response: Response, signal?: AbortSignal, terminal?: (frame: SseFrame) => boolean,
): AsyncGenerator<{ event: string; json: Obj } | { event: 'done'; json: undefined }> {
  if (!response.body) throw new RouterError('parse');
  for await (const frame of parseSse(response.body, signal, (frame) =>
    frame.event === 'error' || frame.data.trim() === '[DONE]' || terminal?.(frame) === true)) {
    const data = frame.data.trim();
    if (data === '[DONE]') { yield { event: 'done', json: undefined }; return; }
    if (!data || frame.event === 'ping') continue;
    let json: unknown;
    try { json = JSON.parse(data) as unknown; }
    catch { throw new RouterError('parse'); }
    if (!isObject(json)) throw new RouterError('parse');
    const failure = inBandError(json, frame.event);
    if (failure) throw failure;
    yield { event: frame.event, json };
  }
}

export function embeddingVector(value: unknown): number[] {
  if (!Array.isArray(value) || !value.length || !value.every((part: unknown) => typeof part === 'number' && Number.isFinite(part))) {
    throw new RouterError('parse');
  }
  return value as number[];
}
