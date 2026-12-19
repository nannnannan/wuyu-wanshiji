import { API_CONTRACTS, ApiErrorSchema, ArchiveConflictSchema } from '@wuyu/shared';
import type { ApiEndpoint, ApiError, ApiResponse } from '@wuyu/shared';
import type { Context, MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ZodType, output } from 'zod';

export { roleRoutingCatalog, roleSettingsCatalog } from './settings.ts';

const failures = {
  INVALID_REQUEST: [400, '请求格式不正确。'],
  INVALID_CURSOR: [400, '无法从该事件继续读。'],
  INVALID_SETTINGS: [400, '设置无效，请检查通道和模型绑定。'],
  FORBIDDEN: [403, '此操作不被允许。'],
  FORMAL_NO_DIAL: [403, '正式档不能拨钟。'],
  CROSS_ORIGIN: [403, '只接受本机页面的同源请求。'],
  NOT_FOUND: [404, '找不到对应的记录。'],
  CONFLICT: [409, '当前状态已变化，请刷新后再试。'],
  SEALED: [409, '这段记录已经封存，不能改动。'],
  SAVE_UNINITIALIZED: [422, '该存档缺少可读取的起点。'],
  UPSTREAM_AUTH: [502, '模型通道验证失败，请检查通道设置。'],
  UPSTREAM_QUOTA: [502, '模型通道额度不足。'],
  UPSTREAM_UNAVAILABLE: [502, '模型通道未能完成请求。'],
  UPSTREAM_RETRYABLE: [503, '模型通道暂时不可用。', true],
  TURN_INTERRUPTED: [503, '生成中断，可以重试。', true],
  UNAVAILABLE: [503, '服务暂时不可用。', true],
  INTERNAL_ERROR: [500, '服务未能完成请求。'],
} as const satisfies Record<string, readonly [ContentfulStatusCode, string, true?]>;

export type ErrorCode = keyof typeof failures;

/** No exception messages, validation details, upstream bodies or Error causes cross this boundary. */
export class ApiFault extends Error {
  readonly upstreamStatus:number|undefined;
  constructor(code: ErrorCode, upstreamStatus?:number) {
    super(code);
    this.code = code;
    this.upstreamStatus=upstreamStatus;
  }

  readonly code: ErrorCode;
}

export function apiError(code: ErrorCode): { status: ContentfulStatusCode; body: ApiError } {
  const [status, message, retryable] = failures[code];
  return { status, body: ApiErrorSchema.parse({ code, message, ...(retryable ? { retryable } : {}) }) };
}

export function errorResponse(c: Context, code: ErrorCode, latest?: unknown) {
  const { status, body } = apiError(code);
  if (code === 'CONFLICT' && latest) {
    const current = ArchiveConflictSchema.safeParse(latest);
    if (current.success) {
      body.latest = current.data;
      body.message = '该卷或当前分支已有更新，本次未写入。请对照最新版本。';
    }
  }
  return c.json(body, status, { 'Cache-Control': 'no-store' });
}

// Origin is checked against the request's actual local authority, not forwarded headers.
const loopbackAuthority = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/iu;
export const localOnly: MiddlewareHandler = async (c, next) => {
  const url = new URL(c.req.url);
  const host = c.req.header('host') ?? url.host;
  const origin = c.req.header('origin');
  const site = c.req.header('sec-fetch-site');
  const referer = c.req.header('referer');
  if (!loopbackAuthority.test(host) || !loopbackAuthority.test(url.host) || url.username || url.password
    || (url.protocol !== 'http:' && url.protocol !== 'https:')
    || (site !== undefined && site !== 'same-origin' && site !== 'none')
    || (origin !== undefined && origin !== url.origin)
    || (referer !== undefined && originOf(referer) !== url.origin)
    || originOf(url.protocol + '//' + host) !== url.origin) {
    const blocked = errorResponse(c, 'CROSS_ORIGIN');
    secureHeaders(blocked);
    return blocked;
  }
  await next();
  secureHeaders(c.res);
};

function secureHeaders(response: Response): void {
  if (!response.headers.has('Cache-Control')) response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  response.headers.set('X-Content-Type-Options', 'nosniff');
}

function originOf(value: string): string | undefined {
  try { return new URL(value).origin; } catch { return undefined; }
}

const parts = ['params', 'query', 'headers', 'body'] as const;
type Part = typeof parts[number];
type Contract<E extends ApiEndpoint> = (typeof API_CONTRACTS)[E];
type Inputs<E extends ApiEndpoint> = {
  [K in keyof Contract<E> & Part]: Contract<E>[K] extends ZodType ? output<Contract<E>[K]> : never;
};

function query(c: Context): Record<string, string> {
  const params = new URL(c.req.url).searchParams;
  const fields = Object.fromEntries(params);
  if ([...params].length !== Object.keys(fields).length) throw new ApiFault('INVALID_REQUEST');
  return fields;
}

async function jsonBody(c: Context): Promise<unknown> {
  const type = c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') throw new ApiFault('INVALID_REQUEST');
  try { return await c.req.json<unknown>(); } catch { throw new ApiFault('INVALID_REQUEST'); }
}

export async function readInputs<E extends ApiEndpoint>(c: Context, endpoint: E): Promise<Inputs<E>> {
  const contract = API_CONTRACTS[endpoint] as Partial<Record<Part, ZodType>>;
  const result: Partial<Record<Part, unknown>> = {};
  for (const part of parts) {
    const schema = contract[part];
    if (!schema) continue;
    const optionalBody = endpoint === 'POST /api/saves/:id/lore-scribe/run' || endpoint === 'POST /api/nodes/:nodeId/swipe' || endpoint === 'POST /api/saves/:id/daily-summaries' || endpoint === 'POST /api/saves/:id/daily-summaries/generate';
    const raw = part === 'body' ? (optionalBody && !c.req.raw.body ? {} : await jsonBody(c))
      : part === 'params' ? c.req.param()
        : part === 'query' ? query(c)
          : c.req.header('last-event-id') === undefined ? {} : { 'last-event-id': c.req.header('last-event-id') };
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new ApiFault('INVALID_REQUEST');
    result[part] = parsed.data;
  }
  return result as Inputs<E>;
}

export function jsonRoute<E extends ApiEndpoint, S extends ContentfulStatusCode = 200>(endpoint: E,
  use: (input: Inputs<E>, c: Context) => ApiResponse<E> | Promise<ApiResponse<E>>, status?: S) {
  return async (c: Context) => {
    const data = await use(await readInputs(c, endpoint), c);
    const parsed = API_CONTRACTS[endpoint].response.parse(data) as ApiResponse<E>;
    return status === undefined ? c.json(parsed) : c.json(parsed, status);
  };
}
