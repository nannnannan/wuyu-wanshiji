import { Hono } from 'hono';
import { AGENT_ROLES, ChannelProbeResponseSchema } from '@wuyu/shared';
import { ROLE_PROMPTS } from '../../context/profiles/index.ts';
import type { Candidate, LoreSearchRequest } from '@wuyu/shared';
import { getPublicLore, searchPublicLore } from '../../domain/lore/read/index.ts';
import { buildOpeningOptions } from '../../domain/opening/index.ts';
import { availablePacks, readPack } from '../../context/presets/index.ts';
import {
  InvalidLocalConfig, readLocalConfig, readPublicConfig, resetRoleRouting, validateRoleRoutingPatch, writeBinding,
  writeChannelSettings, writeConcurrencySettings, writeContextSettings, writeProfileBinding, writeRoleRouting,
  writeRoleRoutingTarget,
} from '../../infra/config.ts';
import type { RouterSettings } from '../../infra/config.ts';
import { readLoreRevision } from '../../infra/db/read/index.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import { RouterError } from '../../infra/router/index.ts';
import type { ModelRouter } from '../../infra/router/index.ts';
import { ApiFault, jsonRoute, roleRoutingCatalog, roleSettingsCatalog } from '../http/index.ts';

interface LocalRouteOptions {
  readonly world: ReadonlyDb;
  readonly dataDirectory: string;
  readonly router: Pick<ModelRouter, 'probeChannel' | 'updateSettings'>;
  readonly signal: AbortSignal;
}

function search(db: ReadonlyDb, { query, filters }: LoreSearchRequest): Candidate[] {
  const channel = [...query.trim()].length === 2 ? 'keyword' : 'fts';
  return searchPublicLore(db, query, 100).filter((entry) =>
    (!filters.categories || filters.categories.includes(entry.category))
    && (!filters.regions || filters.regions.includes(entry.region))
    && (filters.realmVisibilityMax === undefined || entry.realm_visibility <= filters.realmVisibilityMax),
  ).slice(0, 20).map((entry, index) => {
    // Preserve the underlying search order. These are public search hits, not in-turn activations.
    const score = 1 / (1 + index);
    return { id: entry.id, source: 'master', category: entry.category, tier: 3, score,
      hits: [{ channel, detail: channel, raw: score }], gates: [], recursionDepth: 0 };
  });
}

export function createLocalRoutes({ world, dataDirectory, router, signal }: LocalRouteOptions) {
  function update<T extends { routerSettings: RouterSettings }>(persist: () => T): T {
    try {
      const result = persist();
      router.updateSettings(result.routerSettings);
      return result;
    } catch (error) {
      if (error instanceof InvalidLocalConfig) throw new ApiFault('INVALID_SETTINGS');
      throw error;
    }
  }

  return new Hono()
    .get('/api/prompt-roles',jsonRoute('GET /api/prompt-roles',()=>AGENT_ROLES.map(role=>({role,text:ROLE_PROMPTS[role]}))))
    .get('/api/preset-packs',jsonRoute('GET /api/preset-packs',()=>availablePacks()))
    .get('/api/preset-packs/:packId',jsonRoute('GET /api/preset-packs/:packId',({params})=>{
      const pack=readPack(params.packId);
      if(!pack)throw new ApiFault('NOT_FOUND');
      return pack;
    }))
    .get('/api/health', jsonRoute('GET /api/health', () => ({
      ok: true, loreRevision: readLoreRevision(world), node: process.version, sqlite: process.versions.sqlite ?? 'unknown',
    })))
    .get('/api/settings/channels', jsonRoute('GET /api/settings/channels', () => readPublicConfig(dataDirectory).channels))
    .put('/api/settings/channels', jsonRoute('PUT /api/settings/channels', ({ body }) =>
      update(() => writeChannelSettings(body, dataDirectory)).publicConfig.channels))
    .get('/api/settings/roles', jsonRoute('GET /api/settings/roles', () => roleSettingsCatalog(readLocalConfig(dataDirectory))))
    .put('/api/settings/defaults', jsonRoute('PUT /api/settings/defaults', ({ body }) => {
      update(() => writeBinding('default', null, body, dataDirectory));
      return body;
    }))
    .put('/api/settings/families/:family', jsonRoute('PUT /api/settings/families/:family', ({ params, body }) => {
      update(() => writeBinding('family', params.family, body, dataDirectory));
      return body;
    }))
    .put('/api/settings/roles/:role', jsonRoute('PUT /api/settings/roles/:role', ({ params, body }) => {
      update(() => writeBinding('role', params.role, body, dataDirectory));
      return body;
    }))
    .get('/api/settings/role-routing', jsonRoute('GET /api/settings/role-routing', () =>
      roleRoutingCatalog(readLocalConfig(dataDirectory))))
    .put('/api/settings/role-routing', jsonRoute('PUT /api/settings/role-routing', ({ body }) =>
      roleRoutingCatalog(update(() => writeRoleRouting(body, dataDirectory, 'put')).config)))
    .patch('/api/settings/role-routing', jsonRoute('PATCH /api/settings/role-routing', ({ body }) =>
      roleRoutingCatalog(update(() => writeRoleRouting(body, dataDirectory, 'patch')).config)))
    .post('/api/settings/role-routing/validate', jsonRoute('POST /api/settings/role-routing/validate', ({ body }) => {
      try {
        const preview = validateRoleRoutingPatch(body, dataDirectory, 'patch');
        return { valid: true as const, routing: roleRoutingCatalog(preview) };
      } catch (error) {
        if (error instanceof InvalidLocalConfig) throw new ApiFault('INVALID_SETTINGS');
        throw error;
      }
    }))
    .post('/api/settings/role-routing/reset', jsonRoute('POST /api/settings/role-routing/reset', ({ body }) =>
      roleRoutingCatalog(update(() => resetRoleRouting(body.targets, dataDirectory)).config)))
    .patch('/api/settings/role-routing/:target', jsonRoute('PATCH /api/settings/role-routing/:target', ({ params, body }) =>
      roleRoutingCatalog(update(() => writeRoleRoutingTarget(params.target, body, dataDirectory)).config)))
    .put('/api/settings/context', jsonRoute('PUT /api/settings/context', ({ body }) => {
      const { context, frontPipeline } = update(() => writeContextSettings(body, dataDirectory)).config;
      return { context, frontPipeline };
    }))
    .put('/api/settings/concurrency', jsonRoute('PUT /api/settings/concurrency', ({ body }) => {
      const { concurrency, scribe, npcLife, ambient, world } = update(() => writeConcurrencySettings(body, dataDirectory)).config;
      return { concurrency, scribe, npcLife, ambient, world };
    }))
    .post('/api/channels/:id/probe', jsonRoute('POST /api/channels/:id/probe', async ({ params }, c) => {
      if (!readPublicConfig(dataDirectory).channels.some((channel) => channel.id === params.id)) throw new ApiFault('NOT_FOUND');
      try {
        const probe = await router.probeChannel(params.id, { signal: AbortSignal.any([signal, c.req.raw.signal]) });
        return ChannelProbeResponseSchema.parse(probe);
      } catch (error) {
        if (error instanceof RouterError) {
          if (error.kind === 'auth') throw new ApiFault('UPSTREAM_AUTH',error.details.status);
          if (error.kind === 'quota') throw new ApiFault('UPSTREAM_QUOTA',error.details.status);
          if (error.kind === 'retryable') throw new ApiFault('UPSTREAM_RETRYABLE',error.details.status);
          throw new ApiFault('UPSTREAM_UNAVAILABLE',error.details.status);
        }
        throw new ApiFault('UPSTREAM_UNAVAILABLE');
      }
    }))
    .get('/api/profiles/:id/binding', jsonRoute('GET /api/profiles/:id/binding', ({ params }) => {
      const binding = readPublicConfig(dataDirectory).bindings[params.id];
      if (!binding) throw new ApiFault('NOT_FOUND');
      return binding;
    }))
    .put('/api/profiles/:id/binding', jsonRoute('PUT /api/profiles/:id/binding', ({ params, body }) => {
      update(() => writeProfileBinding(params.id, body, dataDirectory));
      return body;
    }))
    .get('/api/opening/options', jsonRoute('GET /api/opening/options', () => buildOpeningOptions(world)))
    .post('/api/lore/search', jsonRoute('POST /api/lore/search', ({ body }) => search(world, body)))
    .get('/api/lore/:id', jsonRoute('GET /api/lore/:id', ({ params }) => {
      const lore = getPublicLore(world, params.id);
      if (!lore) throw new ApiFault('NOT_FOUND');
      return lore;
    }));
}
