import { isCrisisTag } from '@wuyu/shared';
import type { CanonFamily, CategoryCode, Milestone, SeedCategoryCode } from '@wuyu/shared';
import { issue, place } from '../validation-types.ts';
import type { GateContext, Issue, IssuePlace, PackView, RefRow } from '../validation-types.ts';

export const locationKinds = new Set<CategoryCode>(['location_city', 'secret_realm', 'canon_geo', 'canon_rlm']);
const factionKinds = new Set<CategoryCode>(['sect_force', 'canon_fac']);
export const counterpartFamilies: Partial<Record<SeedCategoryCode, readonly CanonFamily[]>> = {
  law_cosmology: ['COS', 'REL'], realm_tribulation: ['CUL'], obsession_heart: ['COS'], calendar_custom: ['CAL'],
  currency_trade: ['CAL'], natal_talent: ['CUL'], location_city: ['GEO'], secret_realm: ['RLM'],
  celestial_court: ['REL'], underworld_reincarnation: ['REL'], sect_force: ['FAC'], herb_flora: ['ERA'],
  spirit_beast: ['CAL'], material_ore: ['GEO'], art_technique: ['PAT'], treasure_artifact: ['ART'],
  pill_medicine: ['PAT'], formation_array: ['PAT'], talisman_puppet_gu: ['PAT'], npc_core: ['FIG'],
  npc_archetype: ['FIG'], event_adventure: ['ERA', 'CAL'], event_tianmo: ['ERA'], rumor_lore: ['PRV', 'LEX', 'IMM', 'ERA'],
};
export const counterpartFits = (category: SeedCategoryCode, canonCategory: CategoryCode): boolean =>
  counterpartFamilies[category]?.some((family) => canonCategory === 'canon_' + family.toLowerCase()) ?? false;

function referenceOrder(ctx: GateContext, batch: string, from: Milestone | null, target: RefRow) {
  if (target.batch === null) return null;
  const admittedBatch = target.batch === batch || ctx.dependencies.get(batch)?.has(target.batch);
  if (from === null) return admittedBatch ? null : 'topology';
  if (target.milestone !== null && target.milestone < from) return null;
  if (!admittedBatch) return 'topology';
  return target.milestone === null || target.milestone > from ? 'milestone_order' : null;
}

export function gate2(ctx: GateContext): Issue[] {
  const result: Issue[] = [];
  const fixedScopes = new Set(ctx.scope.nodes.map(({ id }) => id));
  const locationCategories = new Set(ctx.scope.derive.locationCategories);
  const factionCategories = new Set(ctx.scope.derive.factionCategories);
  const excludeLocations = new Set(ctx.scope.derive.excludeLocations);
  const excludeFactions = new Set(ctx.scope.derive.excludeFactions);

  for (const pack of ctx.packs) {
    const code = pack.batch.code;
    const fromEntry = (id: string) => pack.members.get(id) ?? (ctx.mode === 'shard' ? pack.unmerged.get(id) : undefined);
    const check = (id: string, from: Milestone | null, at: IssuePlace, kinds?: ReadonlySet<CategoryCode>) => {
      const target = ctx.refs.get(id);
      if (!target) {
        if (ctx.mode === 'shard' && pack.unmerged.has(id)) result.push(issue(2, 'G2.unmerged_sibling',
          '引用了未合并的兄弟分片，请先运行 lore:merge', at));
        else result.push(issue(2, 'G2.dangling', '引用的 ID 不存在于可用批次或正典', at));
        return;
      }
      const order = referenceOrder(ctx, code, from, target);
      if (order) result.push(issue(2, 'G2.' + order, order === 'topology'
        ? '不能引用当前里程碑的并行或下游批次' : '不能引用同批或上游的更晚里程碑', at));
      if (kinds && !kinds.has(target.category)) result.push(issue(2, 'G2.target_kind', '被引用条目的品类不符合此字段', at));
    };

    for (const row of pack.entries) {
      const { entry, origin } = row;
      const from = origin?.milestone ?? null;
      if (entry.location_id) check(entry.location_id, from, place(pack, row, 'location_id'), locationKinds);
      if (entry.faction_id) check(entry.faction_id, from, place(pack, row, 'faction_id'), factionKinds);
      for (const field of ['locations', 'npcs', 'factions', 'events'] as const) {
        for (const [i, id] of (entry.bind_json[field] ?? []).entries()) {
          if (entry.category === 'event_tianmo' && field === 'events' && isCrisisTag(id)) continue;
          check(id, from, place(pack, row, 'bind_json.' + field + '.' + i));
        }
      }
    }
    for (const { value, origin, field } of pack.relations) {
      const at = { batch: code, shard: origin?.file, entry_id: value.src };
      const from = origin?.milestone ?? fromEntry(value.src)?.origin?.milestone ?? null;
      check(value.src, from, { ...at, field: field + '.src' });
      check(value.dst, from, { ...at, field: field + '.dst' });
    }
    for (const { value, origin, field } of pack.facts) {
      check(value.entry_id, origin?.milestone ?? fromEntry(value.entry_id)?.origin?.milestone ?? null,
        { batch: code, shard: origin?.file, entry_id: value.entry_id, field: field + '.entry_id' });
    }
    checkSidecar(ctx, pack, fromEntry, fixedScopes, locationCategories, factionCategories, excludeLocations, excludeFactions, result);
  }
  return result;
}

function checkSidecar(ctx: GateContext, pack: PackView, local: (id: string) => ReturnType<PackView['members']['get']>,
  fixed: ReadonlySet<string>, locations: ReadonlySet<CategoryCode>, factions: ReadonlySet<CategoryCode>,
  noLocation: ReadonlySet<string>, noFaction: ReadonlySet<string>, result: Issue[]) {
  if (!pack.meta) return;
  const batch = pack.batch.code;
  for (const [i, { scope_id, lore_id, role }] of pack.meta.scope_members.entries()) {
    const entry = local(lore_id);
    const at = { batch, shard: entry?.origin?.file, entry_id: lore_id, field: 'pack-meta.scope_members.' + i };
    if (!entry || role === 'self' || (role === 'resident' || role === 'member')
      && entry.entry.category !== 'npc_core' && entry.entry.category !== 'npc_archetype'
      || role === 'secret_lore' && !entry.entry.content_secret) {
      result.push(issue(2, 'G2.scope_member_foreign', '成员必须属于本批，且身份要符合品类和表里规则', at));
    }
    if (fixed.has(scope_id)) continue;
    const [kind, id] = scope_id.split(':', 2);
    const own = id && local(id);
    const peer = id && ctx.refs.get(id);
    const category = own ? own.entry.category : peer ? peer.category : undefined;
    const region = own ? own.entry.region : peer ? peer.region : undefined;
    const eligibleKind = id && category && (kind === 'location' ? locations.has(category) && !noLocation.has(id)
      : kind === 'faction' && factions.has(category) && !noFaction.has(id));
    const globalPack = region === 'global' && (!!own || !!peer && peer.batch !== null);
    const parent = id && (ctx.scope.derive.parentOverrides[id]
      ?? (region && region !== 'global' ? 'region:' + region : ctx.waihaiEntries.has(id) ? 'region:waihai'
        : globalPack ? 'region:global' : undefined));
    if (!eligibleKind || !parent || (!fixed.has(parent) && !(parent === 'region:global' && globalPack))
      || (!own && (!peer || referenceOrder(ctx, batch, entry?.origin?.milestone ?? null, peer)))) {
      result.push(issue(2, 'G2.scope_unknown', '作用域不在固定清单内，也不能从可引用条目推导', { ...at, field: at.field + '.scope_id' }));
    }
  }
  for (const [i, { entry_id, canon_ref }] of pack.meta.canon_counterparts.entries()) {
    const entry = local(entry_id);
    const ref = ctx.refs.get(canon_ref.toLowerCase());
    if (!entry || ref?.batch !== null || !counterpartFits(pack.batch.category, ref.category)) {
      result.push(issue(2, 'G2.counterpart', '正典同一主体登记必须指向本批条目和相容的正典家族',
        { batch, shard: entry?.origin?.file, entry_id, field: 'pack-meta.canon_counterparts.' + i }));
    }
  }
}
