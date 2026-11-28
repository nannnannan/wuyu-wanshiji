import { describe, expect, it } from 'vitest';
import type { DeltaOp, Scope } from '../packages/shared/src/index.ts';
import { readPace } from '../apps/server/src/domain/state/read/index.ts';
import type { StoredEntity } from '../apps/server/src/domain/state/read/index.ts';
import { approvedClaims, deterministicRuling, foldClaims, planClaims, resourceKeys, resolvedClaims, validateRuling } from '../apps/server/src/domain/world/index.ts';
import type { ClaimEnvironment } from '../apps/server/src/domain/world/index.ts';
import { readFileSync } from 'node:fs';
import { proposal, stackableItem, uniqueItem } from './c6-fixture.ts';

const item: ClaimEnvironment['item'] = (id) => id === stackableItem ? { grade: 'fanqi', stackable: true } : { grade: 'lingqi', stackable: false };
const spawn = { op: 'entity.spawn', draft: { category: 'npc_archetype', region: 'dongcang', title: '新人',
  summary_compact: '一位往来的修士。', content_core: '常往集市。', keys: [] } } as const satisfies DeltaOp;
const east: Scope = { id: 'region:dongcang', kind: 'region', level: 1, region: 'dongcang', parent: 'heaven', lore_id: null, cross_region: 0 };
const west: Scope = { ...east, id: 'region:xihuang', region: 'xihuang' };
const spirit = (id: string): StoredEntity => ({ id, loreId: id, name: id, kind: 'core_npc', activeCircle: true,
  state: { realm: 'lianqi', realmPhase: 'early', mood: '澄明', obsession: '种茶', lifespanYears: 100, items: [], locationId: 'loc.pier' },
  updatedSeq: null, updatedAt: '2026-11-28T00:00:00Z' });
const pace = readPace(JSON.parse(readFileSync(new URL('../content/pace-table.json', import.meta.url), 'utf8')));
const env = (patch: Partial<ClaimEnvironment> = {}): ClaimEnvironment => ({
  scopes: new Map([[east.id, east], [west.id, west]]), area: (id) => id === 'actor:z' ? west.id
    : id.startsWith('actor:') || id === 'location:loc.pier' ? east.id : id,
  actor: (id) => ['a', 'b', 'c', 'z', 'player'].includes(id) ? spirit(id) : undefined,
  lore: (id) => id === 'loc.pier' ? { scope: 'location:loc.pier', region: 'dongcang' } : undefined,
  canMoveTo: (id) => id === 'loc.pier', item, pace, cooldown: () => false,
  members: () => new Set(), land: () => new Set(), owners: () => [], frozen: new Set(), prohibitions: new Set(), playerLifeEnded: false,
  ...patch,
});
const give = (to: string, id = uniqueItem): DeltaOp => ({ op: 'item.add', target: to, item: { id, count: 1 }, provenance: '旧匣' });

describe('C6 pure claim rules', () => {
  it('derives every resource key including both the legacy and targeted life ending', () => {
    const rows: [DeltaOp, string[]][] = [
      [{ op: 'location.move', target: 'a', to: 'loc.pier' }, ['ent:a:loc']],
      [{ op: 'realm.set', target: 'a', to: 'lianqi', phase: 'middle' }, ['ent:a:realm']],
      [{ op: 'life.end', target: 'a', cause: 'battle' }, ['ent:a:alive']],
      [{ op: 'life.end', cause: 'lifespan' }, ['ent:player:alive']],
      [{ op: 'mood.shift', target: 'a', to: '微澜', why: '邀茶' }, ['ent:a:mood']],
      [give('a'), ['item:' + uniqueItem + ':owner']],
      [{ op: 'item.remove', target: 'a', itemId: uniqueItem, why: '辞别' }, ['item:' + uniqueItem + ':owner']],
      [give('a', stackableItem), ['inv:a:' + stackableItem]],
      [{ op: 'overlay.set', loreId: 'loc.pier', field: 'content_note', value: '修桥' }, ['lore:loc.pier:content_note']],
      [{ op: 'flag.set', key: 'weather', value: true }, ['flag:weather']],
      [{ op: 'relation.step', a: 'b', b: 'a', dir: 1, why: '修桥' }, ['rel:a|b']],
      [{ op: 'bond.add', bond: { a: 'b', b: 'a', kind: 'first_meet', summary: '渡口相遇。' } }, ['bond:a|b|first_meet']],
      [{ ...spawn, draft: { ...spawn.draft, keys: [] } }, []],
    ];
    for (const [op, keys] of rows) expect(resourceKeys(op, item), op.op).toEqual(keys);
  });

  it('takes the transitive union of exclusive keys without splitting atomic groups or accepting model amendments to ownership', () => {
    const second = 'treasure.c6.second';
    const environment = env();
    const plan = planClaims([
      { scope: 'actor:a', claims: [proposal('left', give('a'), { atomicGroup: 'both' }), proposal('right', give('a', second), { atomicGroup: 'both' })] },
      { scope: 'actor:b', claims: [proposal('left', give('b'))] },
      { scope: 'actor:c', claims: [proposal('right', give('c', second))] },
    ], environment);
    expect(plan.clusters).toHaveLength(1);
    const cluster = plan.clusters[0]!;
    expect(cluster.scope).toBe(east.id);
    expect(cluster.claims.map(({ id }) => id)).toEqual(['actor:a/left', 'actor:a/right', 'actor:b/left', 'actor:c/right']);
    expect(() => validateRuling(cluster, { accepted: ['actor:a/left'], amended: [], rejected:
      cluster.choices.filter((id) => id !== 'actor:a/left').map((id) => ({ id, reason: 'no' })) }, environment)).toThrow('invalid_cluster_ruling');
    expect(() => validateRuling(cluster, { accepted: [], amended: [proposal('actor:b/left', give('c'))], rejected:
      cluster.choices.filter((id) => id !== 'actor:b/left').map((id) => ({ id, reason: 'no' })) }, environment)).toThrow('invalid_cluster_ruling');
    const fallback = deterministicRuling(cluster);
    expect(fallback.accepted).toEqual(['actor:a/left', 'actor:a/right']);
    expect(approvedClaims(resolvedClaims(plan, new Map([[cluster.id, { ruling: fallback, confirmed: false }]])),
      new Set(['actor:a/left']), new Set())).toEqual([]);
  });

  it('gives frozen front facts priority and resolves tiered mood choices without an AI token', () => {
    const state = env({ frozen: new Set(['ent:a:loc', 'rel:a|b']) });
    const mood = (to: '微澜' | '偏执' | '圆融') => ({ op: 'mood.shift' as const, target: 'a', to, why: '季节不同' });
    const adjudication = planClaims([
      { scope: 'heaven', claims: [proposal('mood', mood('圆融'))] },
      { scope: east.id, claims: [proposal('mood', mood('偏执'))] },
      { scope: 'actor:a', claims: [proposal('mood', mood('微澜')), proposal('move', { op: 'location.move', target: 'a', to: 'loc.pier' }),
        proposal('relation', { op: 'relation.step', a: 'a', b: 'b', dir: 1, why: '再度相助' })] },
    ], state);
    expect(adjudication.rejected).toContainEqual({ id: 'actor:a/move', reason: 'frozen_front_ruling' });
    expect(adjudication.accepted.map(({ id }) => id)).toEqual(['actor:a/relation']);
    expect(adjudication.clusters[0]?.ruling?.accepted).toEqual(['heaven/mood']);
    const selfWins = planClaims([{ scope: east.id, claims: [proposal('mood', mood('偏执'))] },
      { scope: 'actor:a', claims: [proposal('mood', mood('微澜'))] }], state);
    expect(selfWins.clusters[0]?.ruling?.accepted).toEqual(['actor:a/mood']);
  });

  it('nets opposing relations, caps the negative side at minus two, and deduplicates a bond by unordered endpoints and kind', () => {
    const bond = (a: string, b: string): DeltaOp =>
      ({ op: 'bond.add', bond: { a, b, kind: 'first_meet', summary: '渡口相遇。' } });
    const relations = Array.from({ length: 5 }, (_, i) => proposal('step-' + i, {
      op: 'relation.step', a: i % 2 ? 'a' : 'b', b: i % 2 ? 'b' : 'a', dir: i === 0 ? 1 : -1, why: '近况',
    }));
    const plan = planClaims([{ scope: 'actor:a', claims: relations },
      { scope: 'heaven', claims: [proposal('b1', bond('a', 'b')), proposal('b2', bond('b', 'a'))] }], env());
    expect(plan.clusters).toEqual([]);
    const deltas = foldClaims(plan.accepted);
    expect(deltas.filter(({ op }) => op === 'bond.add')).toHaveLength(1);
    expect(deltas.flatMap((op) => op.op === 'relation.step' ? [op.dir] : [])).toEqual([-1, -1]);
  });
});
