import { type ApiError, ApiErrorSchema, TreeSliceSchema } from '@wuyu/shared';
import { browserIssue } from './diagnostics.ts';
export { browserIssue, browserIssues, clearBrowserIssues } from './diagnostics.ts';

// Only a single empty starting node proves another opening is needed.
export function needsOpening(tree:unknown) {
  const parsed=TreeSliceSchema.safeParse(tree);
  if(!parsed.success || parsed.data.truncated || parsed.data.nodes.length!==1)return false;
  const first=parsed.data.nodes[0]!;
  return first.role==='system_note' && first.parentId===null && !first.content.trim() && !first.sealed &&
    first.id===parsed.data.activeHead;
}

export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly latest: ApiError['latest'];

  constructor(message: string, code: string, status: number, retryable = false, latest?: ApiError['latest']) {
    super(message);
    this.name = 'ApiFailure';
    this.status = status;
    this.latest = latest;
    this.code = code;
    this.retryable = retryable;
  }
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal | undefined;
};

const offline = '连不上本地服务。请确认服务已启动，再重试。';

/** The local server validates responses with API_CONTRACTS. Do not echo proxy pages or upstream errors. */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (!path.startsWith('/api/') || /[\\\r\n]/u.test(path)) {
    throw new ApiFailure('接口地址无效。', 'INVALID_PATH', 0);
  }
  const { method = 'GET', body, signal } = options;
  const timeout = AbortSignal.timeout(method === 'GET' ? 35_000 : 180_000);
  let reply: Response;
  let data: unknown;
  try {
    reply = await fetch(path, {
      method,
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    data = await reply.json().catch(() => undefined);
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timeout.aborted) {
      browserIssue('TIMEOUT');
      throw new ApiFailure('等待时间过长，请先刷新查看结果。', 'TIMEOUT', 0, true);
    }
    browserIssue('NETWORK');
    throw new ApiFailure(offline, 'NETWORK', 0, true);
  }
  if (!reply.ok || data === undefined) {
    const result = ApiErrorSchema.safeParse(data);
    if (result.success) {
      const { message, code, retryable } = result.data;
      throw new ApiFailure(message, code, reply.status, retryable, result.data.latest);
    }
    browserIssue('NO_RESPONSE');
    throw new ApiFailure(offline, 'NO_RESPONSE', reply.status, true);
  }
  return data as T;
}
