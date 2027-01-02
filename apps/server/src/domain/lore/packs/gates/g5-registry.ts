import { MilestoneSchema, normTitle, RegionSchema } from '@wuyu/shared';
import type { CategoryCode, LoreKey, Milestone, QuotaBucket, RegionQuota } from '@wuyu/shared';
import { atMilestone, issue, place, quotaBucket } from '../validation-types.ts';
import type { AuditQuota, EntryRow, GateContext, Issue, PackView } from '../validation-types.ts';
import { counterpartFits } from './g2-refs.ts';

const people = new Set<CategoryCode>(['npc_core', 'npc_archetype', 'canon_fig']);
const regions: readonly QuotaBucket[] = [...RegionSchema.options, 'waihai'];
type Named = { id: string; title: string; category: CategoryCode; keys: readonly LoreKey[] };
type NameOwner = { data: Named; kind: 'canon' | 'pack' | 'legacy'; canonId?: string };
const primary = (entry: Named) => entry.keys.filter(({ kind }) => kind === 'primary');
function nameTables(ctx: GateContext) {
  const ids = new Map<string, NameOwner[]>();
  const titles = new Map<string, NameOwner[]>();
  const keys = new Map<string, NameOwner[]>();
  const peopleNames = new Map<string, NameOwner[]>();
  const add = (map: Map<string, NameOwner[]>, key: string, row: NameOwner) => {
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  };
  const register = (row: NameOwner) => {
    const { id, title, category } = row.data;
    add(ids, id, row);
    if (row.kind !== 'legacy') {
      add(titles, normTitle(title), row);
      for (const { key } of primary(row.data)) add(keys, normTitle(key), row);
    }
    if (row.kind === 'legacy' || people.has(category)) add(peopleNames, normTitle(title), row);
  };
  for (const data of ctx.canon) register({ kind: 'canon', data, canonId: data.canon_id });
  for (const data of ctx.legacy) register({ kind: 'legacy', data });
  for (const { catalog } of ctx.allPacks) for (const { entry: data } of catalog.entries) register({ kind: 'pack', data });
  return { ids, titles, keys, peopleNames };
}

function stageDistribution(ctx: GateContext, pack: PackView, entries: readonly EntryRow[]) {
  const alignment = new Map<string, number>();
  const region = new Map<QuotaBucket, number>();
  for (const row of entries) {
    const entry = row.entry;
    const side = pack.batch.alignmentQuota?.field === 'body.path' && entry.category === 'art_technique'
      ? entry.body_json.path : entry.alignment;
    const bucket = quotaBucket(ctx, row);
    alignment.set(side, (alignment.get(side) ?? 0) + 1);
    region.set(bucket, (region.get(bucket) ?? 0) + 1);
  }
  return { alignment, region };
}
const entriesTotal = (pack: PackView) => MilestoneSchema.options.reduce((n, m) => n + pack.batch.milestones[m].entries, 0);
export function auditQuota(ctx: GateContext, pack: PackView): AuditQuota[] {
  const result: AuditQuota[] = [];
  let targetEntries = 0;
  let targetShards = 0;
  for (const milestone of MilestoneSchema.options) {
    if (ctx.milestone && milestone > ctx.milestone) break;
    const catalog = pack.catalog;
    const entries = catalog.entries.filter(({ origin }) => atMilestone(origin, milestone));
    const shards = catalog.shards.filter((origin) => atMilestone(origin, milestone));
    const targets = pack.batch.milestones[milestone];
    targetEntries += targets.entries;
    targetShards += targets.shards;
    const { alignment, region } = stageDistribution(ctx, pack, entries);
    const distributions: AuditQuota['distributions'][number][] = [];
    const q = pack.batch.alignmentQuota;
    const sideBuckets: readonly string[] = q?.buckets ?? [...alignment.keys()];
    const n = sideBuckets.reduce((sum, key) => sum + (alignment.get(key) ?? 0), 0);
    sideBuckets.forEach((key, i) => distributions.push({
      kind: '阵营', bucket: key, actual: alignment.get(key) ?? 0,
      target: q
        ? milestone === 'M4'
          ? q.targetM4[i]!
          : q.milestones?.[milestone]?.[i] ?? (n * q.ratio[i]! / 7)
        : null,
    }));
    const groups = pack.batch.regionQuotaM4;
    let baseEntries = 0;
    let baseGroups: readonly RegionQuota[] | undefined;
    let cum = 0;
    for (const m of MilestoneSchema.options) {
      if (m > milestone) break;
      cum += pack.batch.milestones[m].entries;
      const stageGroups = pack.batch.regionQuotaMilestones?.[m];
      if (stageGroups) {
        baseEntries = cum;
        baseGroups = stageGroups;
      }
    }
    const baseByBucket = new Map(baseGroups?.map(({ buckets, count }) => [buckets.join(' + '), count]));
    const total = entriesTotal(pack);
    const grouped = new Set(groups?.flatMap(({ buckets }) => [...buckets]));
    for (const { buckets, count } of groups ?? []) {
      const bucket = buckets.join(' + ');
      const hasBase = baseByBucket.has(bucket);
      const base = baseByBucket.get(bucket) ?? 0;
      const anchor = hasBase ? baseEntries : 0;
      const span = total - anchor;
      const target = milestone === 'M4' ? count : hasBase && anchor === cum ? base
        : base + (span > 0 ? Math.round((count - base) * (entries.length - anchor) / span) : 0);
      distributions.push({
        kind: '地域', bucket, actual: buckets.reduce((sum, key) => sum + (region.get(key) ?? 0), 0), target,
      });
    }
    for (const key of regions) if (!grouped.has(key) && region.has(key)) distributions.push({
      kind: '地域', bucket: key, actual: region.get(key)!, target: groups ? 0 : null,
    });
    result.push({
      milestone, completed: pack.meta?.milestones_completed.includes(milestone) ?? false,
      entries: entries.length, shards: shards.length, targetEntries, targetShards, distributions,
    });
  }
  return result;
}

export function gate5(ctx: GateContext): Issue[] {
  const result: Issue[] = [];
  const names = nameTables(ctx);
  for (const pack of ctx.packs) {
    const batch = pack.batch.code;
    const counterparts = new Map<string, Set<string>>();
    for (const { entry_id, canon_ref } of pack.meta?.canon_counterparts ?? []) {
      const ref = ctx.refs.get(canon_ref.toLowerCase());
      if (ref?.batch !== null || !counterpartFits(pack.batch.category, ref.category)) continue;
      const set = counterparts.get(entry_id);
      if (set) set.add(canon_ref);
      else counterparts.set(entry_id, new Set([canon_ref]));
    }
    for (const row of pack.entries) {
      const { entry } = row;
      const distinct = (owner: NameOwner) => owner.data !== entry;
      const differentSubject = (owner: NameOwner) => distinct(owner)
        && !(owner.canonId && counterparts.get(entry.id)?.has(owner.canonId));
      const collides = (map: ReadonlyMap<string, NameOwner[]>, key: string, other = distinct) =>
        map.get(key)?.some(other) ?? false;
      const add = (code: string, field: string, text: string) =>
        result.push(issue(5, 'G5.' + code, text, place(pack, row, field)));
      const title = normTitle(entry.title);
      if (collides(names.ids, entry.id)) add('dup_id', 'id', 'ID 与另一条词条或旧种子冲突');
      if (collides(names.titles, title, differentSubject)) add('dup_title', 'title', '归一化后的标题与另一条词条冲突');
      if (people.has(entry.category) && collides(names.peopleNames, title, differentSubject)) {
        add('dup_person_name', 'title', '人物名与另一人物或旧种子的保留名称冲突');
      }
      if (collides(names.keys, title, differentSubject)) add('dup_primary_key', 'title', '标题与他条的主关键词冲突');
      for (const [i, key] of entry.keys.entries()) {
        if (key.kind !== 'primary') continue;
        const norm = normTitle(key.key);
        if (collides(names.keys, norm) || collides(names.titles, norm)) {
          add('dup_primary_key', 'keys.' + i + '.key', '主关键词与他条的标题或主关键词冲突');
        }
      }
    }
    const { min, max } = pack.batch.shardSize;
    for (const shard of pack.shards) if (shard.entries < min || shard.entries > max) {
      result.push(issue(5, 'G5.shard_size', '分片条数为 ' + shard.entries + '，要求 ' + min + '–' + max,
        { batch, shard: shard.file, field: 'entries' }));
    }
    const info = stageDistribution(ctx, pack, pack.entries);
    if (ctx.mode === 'shard' || !pack.batch.regionQuotaEnforced && pack.batch.regionQuotaM4) {
      const describe = (counts: ReadonlyMap<string, number>) => [...counts].map(([key, count]) => key + '=' + count).join('，') || '无';
      result.push(issue(5, 'G5.distribution_info', '阵营 ' + describe(info.alignment) + '；地域 ' + describe(info.region),
        { batch, shard: ctx.mode === 'shard' ? pack.shards[0]?.file : undefined }, 'info'));
    }
    if (ctx.mode === 'shard') continue;

    const completed = new Set(pack.meta?.milestones_completed);
    const covered = new Set(pack.batch.regionQuotaM4?.flatMap(({ buckets }) => [...buckets]));
    if (pack.batch.regionQuotaEnforced) {
      for (const row of pack.entries) if (!covered.has(quotaBucket(ctx, row))) {
        result.push(issue(5, 'G5.region_bucket_uncovered', '该条目落入零配额地域桶', place(pack, row, 'region')));
      }
    }
    for (const stage of auditQuota(ctx, pack)) {
      const m = stage.milestone;
      const required = pack.batch.milestones[m];
      const shards = pack.shards.filter((shard) => shard.milestone === m);
      const entries = shards.reduce((sum, shard) => sum + shard.entries, 0);
      if (completed.has(m) ? entries !== required.entries || shards.length !== required.shards : entries > required.entries) {
        result.push(issue(5, 'G5.milestone_quota', m + ' 实际 ' + entries + ' 条 / ' + shards.length + ' 片，目标 '
          + required.entries + ' 条 / ' + required.shards + ' 片', { batch, field: 'pack-meta.shards' }));
      }
      if (!completed.has(m)) continue;
      for (const { kind, bucket, actual, target } of stage.distributions) {
        if (target === null || kind === '地域' && (!pack.batch.regionQuotaEnforced
          || !pack.batch.regionQuotaM4?.some(({ buckets }) => buckets.join(' + ') === bucket))) continue;
        const alignment = kind === '阵营';
        // Integer arithmetic for the 4:1:2 fraction avoids roundoff at the ±1 boundary.
        const q = pack.batch.alignmentQuota;
        const n = alignment ? stage.distributions.filter((row) => row.kind === '阵营').reduce((sum, row) => sum + row.actual, 0) : 0;
        const ratio = q?.ratio[q.buckets.indexOf(bucket)];
        const exactStageAlignment = alignment && q?.milestones?.[m] !== undefined;
        const bad = m === 'M4' || exactStageAlignment
          ? actual !== target
          : alignment && ratio !== undefined
            ? Math.abs(actual * 7 - n * ratio) > 7
            : Math.abs(actual - target) > 1;
        if (bad) result.push(issue(5, alignment ? 'G5.alignment_ratio' : 'G5.region_quota',
          m + ' 累计 ' + bucket + ' 实际 ' + actual + '，目标 ' + Number(target.toFixed(2)),
          { batch, field: alignment ? q?.field === 'body.path' ? 'body_json.path' : 'alignment' : 'region' }));
      }
    }
  }
  return result;
}
