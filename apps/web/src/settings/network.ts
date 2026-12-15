import { RoleRoutingResponseSchema, RoleRoutingValidationResponseSchema } from '@wuyu/shared';
import { request } from '../net/index.ts';
import { checkPatch } from './logic.ts';
import type { Catalog, RoutePatch } from './logic.ts';

const routes = '/api/settings/role-routing';
const invalid = '设置内容与当前版本不符，请确认本机服务版本。';

export async function loadCatalog(signal?: AbortSignal): Promise<Catalog> {
  const response = await request<unknown>(routes, signal ? { signal } : {});
  const parsed = RoleRoutingResponseSchema.safeParse(response);
  if (!parsed.success) throw new Error(invalid);
  return parsed.data;
}

export async function previewRouting(patch: RoutePatch,signal?:AbortSignal): Promise<Catalog> {
  const response = await request<unknown>(routes + '/validate', { method: 'POST', body: checkPatch(patch), signal });
  const parsed = RoleRoutingValidationResponseSchema.safeParse(response);
  if (!parsed.success) throw new Error(invalid);
  return parsed.data.routing;
}

export async function saveRouting(patch: RoutePatch,signal?:AbortSignal): Promise<Catalog> {
  const body = checkPatch(patch);
  await previewRouting(body,signal);
  signal?.throwIfAborted();
  const response = await request<unknown>(routes, { method: 'PATCH', body, signal });
  const parsed = RoleRoutingResponseSchema.safeParse(response);
  if (!parsed.success) throw new Error(invalid);
  return parsed.data;
}
