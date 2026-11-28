import { LorePicksSchema, TAXONOMY } from '@wuyu/shared';
import type { CategoryCode, LorePick } from '@wuyu/shared';
import type { ActivationCandidate } from '../../context/activate/index.ts';
import { calendarStamp, loreRef } from '../../context/layout/index.ts';
import { compareText } from '../../domain/lore/read/index.ts';
import { floorText, part, scopedJson } from './window.ts';
import type { FrontContext, LaneCall } from './window.ts';

const taxonomy = new Map(TAXONOMY.map(({ code, division }) => [code, division]));
export const loreShardKey = (category: CategoryCode) => taxonomy.get(category) === 'canon' ? category : taxonomy.get(category)!;
export interface LoreShard { id: string; candidates: readonly ActivationCandidate[] }

/** Partition by taxonomy first. An optional shard count splits large topics, never mixes two topics. */
export function shardLore(candidates: readonly ActivationCandidate[], target: number | 'auto' = 'auto'): LoreShard[] {
  const groups = new Map<string, ActivationCandidate[]>();
  for (const candidate of candidates) {
    const key = loreShardKey(candidate.category);
    const existing = groups.get(key);
    if (existing) existing.push(candidate); else groups.set(key, [candidate]);
  }
  const width = target === 'auto' ? Infinity : Math.max(1, Math.ceil(candidates.length / target));
  return [...groups].sort(([a], [b]) => compareText(a, b)).flatMap(([id, rows]) => {
    if (rows.length <= width) return [{ id, candidates: rows }];
    const splits: LoreShard[] = [];
    for (let i = 0; i < rows.length; i += width) splits.push({ id: id + '#' + (i / width + 1), candidates: rows.slice(i, i + width) });
    return splits;
  });
}

/** RRF is a ranking score, not a probability. Convert independent evidence to a stable relevance scale. */
function relevance(row: ActivationCandidate): number {
  const strength = { constant: 0.15, bound: row.sceneBound ? 0.85 : 0.26, keyword: 0.78,
    fts: 0.37, relation: 0.29, recursion: 0.32, vector: 1 } as const;
  return Math.max(row.sticky ? 0.5 : 0, ...row.hits.map(({ channel, raw }) =>
    channel === 'vector' ? raw : channel === 'keyword' ? Math.min(1, raw * strength.keyword) : strength[channel]));
}

export const rankPicks = (picks: LorePick[]): LorePick[] => picks.sort((a, b) => b.relevance - a.relevance || compareText(a.id, b.id));
export function fallbackLore(shard: LoreShard, min: number): LorePick[] {
  return rankPicks(shard.candidates.map((row) => ({ id: row.id, granularity: 3 as const, relevance: relevance(row) }))
    .filter((row) => row.relevance >= min));
}

export async function probeLore(ctx: FrontContext, lane: LaneCall, shard: LoreShard): Promise<LorePick[]> {
  const { snap, deps: { lore: view } } = ctx.prepared;
  const allowed = new Set(shard.candidates.filter(({ category }) => loreShardKey(category) === shard.id.split('#')[0]).map(({ id }) => id));
  const unlocked = new Set([...allowed].filter((id) => view.secretUnlocked(id, snap, 'narrator') && view.secretUnlocked(id, snap, 'probe.lore')));
  const cards = shard.candidates.map(({ id, entry }) => {
    const secret = unlocked.has(id) ? view.unlockedSecret(id, snap, 'probe.lore') : undefined;
    return part('shard_public_and_unlocked', '词条 ' + id + '【' + entry.title + '】\n' + (view.publicBody(id) ?? '')
      + (secret ? '\n已解锁里层：' + secret : ''), secret ? [loreRef(id), loreRef(id, 'unlocked')] : [loreRef(id)]);
  });
  const sceneScope = 'location:' + (snap.state.scene.locationId ?? snap.state.scene.region);
  const { picks } = await scopedJson(ctx, lane, 'probe.lore', shard.id,
    { lore: allowed, unlocked, scope: new Set([sceneScope]), entity: new Set(ctx.actors) }, [
    part('scene_stamp', '知识分片：' + shard.id + '\n' + calendarStamp(snap) + '；地点：' + (snap.state.scene.locationId ?? '未定')
      + '\n在场编号：' + ctx.actors.join('、'), [{ kind: 'scope', id: sceneScope }, ...ctx.actors.map((id) => ({ kind: 'entity' as const, id }))]),
    part('input', '本轮输入：' + ctx.input), part('recent_6_floors', '近六楼：\n' + floorText(ctx.recent)), ...cards,
  ], 'lore_picks', LorePicksSchema);
  const dedupe = new Map<string, LorePick>();
  for (const { id, relevance } of picks) {
    if (!allowed.has(id) || relevance < ctx.config.minRelevance || relevance <= (dedupe.get(id)?.relevance ?? -1)) continue;
    dedupe.set(id, { id, granularity: 3, relevance });
  }
  return rankPicks([...dedupe.values()]);
}
