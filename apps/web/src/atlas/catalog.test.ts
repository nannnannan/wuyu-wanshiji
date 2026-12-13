import { afterEach, describe, expect, it, vi } from 'vitest';
import { CURATED_STARTER_LOCATIONS, MORTAL_REGIONS, OPENING_REGIONS_META, LoreSearchRequestSchema } from '@wuyu/shared';
import { atlasCatalog, atlasVisibility, readEntry, searchEntries } from './catalog.ts';

const signal = new AbortController().signal;
const hit = (id: string, category = 'location_city') => ({ id, category, source: 'master' });
const city = (id: string) => ({
  id, title: '白虹城', region: 'dongcang', category: 'location_city',
  realm_visibility: 0, status: 'canon', profiles: '*', summary_compact: '青冥剑域铸剑名城',
  body_json: { landmarks: ['东街百炼坊'], hospitality: '十里落剑' },
  content_core: 'not-for-this-UI', keys: ['index-only'],
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('五域舆图', () => {
  it('keeps the four opening regions unchanged, adding the Kunlun foothills only to the map', () => {
    const regions = MORTAL_REGIONS.map(id => ({
      id, ...OPENING_REGIONS_META[id],
      defaultLocationId: CURATED_STARTER_LOCATIONS[id][0]!.id,
      locations: CURATED_STARTER_LOCATIONS[id].map(place => ({
        ...place, recommendedFor: [...place.recommendedFor], featuredNpcs: [...place.fallbackNpcs], verifiedInWorld: true,
      })),
    }));
    const person = {
      id: 'npc.dongcang.gu_yanran', title: '顾烟岚', region: 'dongcang', alignment: 'zheng',
      locationId: 'loc.dongcang.baihong_city', locationTitle: '白虹城', epithet: '慢剑庐主',
      publicHook: '观云剑庐女剑师', firstLine: '莫急，水还没滚第二沸。', featured: true,
      body_json: { arc: 'private-arc' },
    } as const;
    const catalog = atlasCatalog({ regions, heroines: [person] });
    expect(regions).toHaveLength(4);
    expect(catalog.regions.map(r => r.id)).toEqual([...MORTAL_REGIONS, 'zhongtian']);
    expect(new Set(catalog.places.map(p => p.id)).size).toBe(20);
    expect(catalog.people[0]).toMatchObject({ title: person.title, quote: person.firstLine, summary: person.publicHook });
    expect(JSON.stringify(catalog)).not.toContain('private-arc');
  });

  it('uses the engine visibility window without exceeding the highest realm', () => {
    expect(atlasVisibility('lianqi')).toBe(1);
    expect(atlasVisibility('jindan')).toBe(3);
    expect(atlasVisibility('zhenxian')).toBe(12);
  });

  it('does not fetch character dossiers, event chains, duplicate opening cards or invalid ids', async () => {
    const fetch = vi.fn(async (path: string, init: RequestInit) => {
      if (path === '/api/lore/search') {
        const { filters } = LoreSearchRequestSchema.parse(JSON.parse(String(init.body)));
        expect(filters.realmVisibilityMax).toBe(1);
        expect(filters.categories).toContain('location_city');
        expect(filters.categories).not.toContain('npc_core');
        return Response.json([
          hit('npc.dongcang.gu_yanran', 'npc_core'), hit('act.one', 'event_adventure'),
          hit('duplicate'), hit('a/../../b'), hit('town'), hit('high'), hit('private'), hit('mismatch'),
        ]);
      }
      const id = path.split('/').at(-1)!;
      if (id === 'high') return Response.json({ ...city(id), realm_visibility: 9 });
      if (id === 'private') return Response.json({ ...city(id), profiles: 'tiandao_judge' });
      if (id === 'mismatch') return Response.json({ ...city(id), category: 'npc_core' });
      return Response.json(city(id));
    });
    vi.stubGlobal('fetch', fetch);
    const result = await searchEntries('白虹', 1, signal, new Set(['duplicate']));
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/lore/search', '/api/lore/town', '/api/lore/high', '/api/lore/private', '/api/lore/mismatch',
    ]);
    expect(result.entries.map(x => x.id)).toEqual(['town']);
    expect(JSON.stringify(result.entries)).not.toContain('not-for-this-UI');
    expect(result.entries[0]).not.toHaveProperty('keys');
  });

  it('requires direct scene lookups to return the requested, visible location', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json(city('different')))
      .mockResolvedValueOnce(Response.json({ ...city('same'), category: 'canon_fac' }))
      .mockResolvedValueOnce(Response.json({ ...city('same'), status: 'deprecated' }))
      .mockResolvedValueOnce(Response.json(city('same'))));
    for (let i = 0; i < 3; i++) expect(await readEntry('same', 1, signal)).toBeUndefined();
    expect(await readEntry('same', 1, signal)).toMatchObject({ title: '白虹城', landmarks: ['东街百炼坊'] });
  });

  it('bounds parallel lookups, preserves rankings and shows usable results after a partial failure', async () => {
    const hits = Array.from({ length: 11 }, (_, i) => hit('city' + i));
    let active = 0;
    let peak = 0;
    vi.stubGlobal('fetch', async (path: string) => {
      if (path === '/api/lore/search') return Response.json(hits);
      const id = path.split('/').at(-1)!;
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return id === 'city3' ? new Response(null, { status: 404 }) : Response.json(city(id));
    });
    const result = await searchEntries('白虹', 1, signal, new Set());
    expect(peak).toBe(4);
    expect(result.partial).toBe(true);
    expect(result.entries.map(x => x.id)).toEqual(hits.filter(hit => hit.id !== 'city3').map(x => x.id));
  });

  it('does not keep paging a superseded search', async () => {
    const controller = new AbortController();
    const fetch = vi.fn(async () => {
      controller.abort();
      return Response.json([hit('city')]);
    });
    vi.stubGlobal('fetch', fetch);
    await expect(searchEntries('白虹', 1, controller.signal, new Set())).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
