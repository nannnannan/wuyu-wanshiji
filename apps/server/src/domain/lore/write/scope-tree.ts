import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CategoryCodeSchema, LoreIdSchema, ScopeIdSchema, ScopeMemberRoleSchema, ScopeSchema } from '@wuyu/shared';
import type { CategoryCode, Region, Scope, ScopeId, ScopeMember, ScopeMemberRole } from '@wuyu/shared';
import { z } from 'zod';
import { WORKSPACE_ROOT } from '../../../infra/paths/index.ts';
import type { CanonRef } from './canon-mapping.ts';
import { CanonImportError } from './canon-source.ts';

const ScopeTreeSchema = z.strictObject({
  nodes: z.array(ScopeSchema.extend({
    lore_id: ScopeSchema.shape.lore_id.default(null), cross_region: ScopeSchema.shape.cross_region.default(0),
  })),
  derive: z.strictObject({
    locationCategories: z.array(CategoryCodeSchema), factionCategories: z.array(CategoryCodeSchema),
    excludeLocations: z.array(LoreIdSchema), excludeFactions: z.array(LoreIdSchema),
    parentOverrides: z.record(LoreIdSchema, ScopeIdSchema), crossRegion: z.array(LoreIdSchema),
  }),
  worldCategories: z.array(CategoryCodeSchema),
  memberships: z.record(LoreIdSchema, z.array(z.strictObject({ scope_id: ScopeIdSchema, role: ScopeMemberRoleSchema }))),
});
export type ScopeTreeRules = z.infer<typeof ScopeTreeSchema>;
export const DEFAULT_SCOPE_TREE = join(WORKSPACE_ROOT, 'content', 'scope-tree.json');

export function readScopeTree(file = DEFAULT_SCOPE_TREE): ScopeTreeRules {
  const tree = ScopeTreeSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  const nodes = new Map(tree.nodes.map((node) => [node.id, node]));
  if (nodes.size !== tree.nodes.length || nodes.get('heaven')?.level !== 0) throw new CanonImportError('Invalid scope tree root');
  for (const node of nodes.values()) {
    const parent = node.parent === null ? undefined : nodes.get(node.parent);
    const valid = node.kind === 'heaven' ? node.id === 'heaven' && node.level === 0 && node.parent === null
      : node.kind === 'region' ? node.level === 1 && node.id.startsWith('region:') && parent?.kind === 'heaven'
        : node.kind === 'subregion' && node.level === 1 && node.id.startsWith('subregion:') && parent?.kind === 'region';
    if (!valid) throw new CanonImportError('Invalid fixed scope node ' + node.id);
  }
  for (const parent of Object.values(tree.derive.parentOverrides)) {
    if (nodes.get(parent)?.level !== 1) throw new CanonImportError('L2 scope parent is not a configured L1 node: ' + parent);
  }
  return tree;
}

export interface ScopeLore {
  id: string; category: CategoryCode; region: Region; location_id: string | null; faction_id: string | null;
  fromPack?: boolean;
}
export interface ScopePlan {
  nodes: readonly Scope[];
  members: readonly ScopeMember[];
  unassigned: readonly string[];
}
export const memberKey = ({ scope_id, lore_id, role }: ScopeMember): string => JSON.stringify([scope_id, lore_id, role]);
const isPerson = (category: CategoryCode) => category === 'canon_fig' || category === 'npc_core' || category === 'npc_archetype';
const contextRole = (entry: ScopeLore): ScopeMemberRole => entry.category === 'canon_era' ? 'history' : 'landmark';

export function deriveScopes(entries: readonly ScopeLore[], refs: readonly CanonRef[], tree: ScopeTreeRules,
  extraMembers: readonly ScopeMember[] = []): ScopePlan {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const nodes = new Map<ScopeId, Scope>();
  const owningScopes = new Map<string, Scope[]>();
  const addScope = (scope: Scope) => {
    nodes.set(scope.id, scope);
    if (scope.lore_id) {
      const own = owningScopes.get(scope.lore_id) ?? [];
      if (!own.length) owningScopes.set(scope.lore_id, own);
      own.push(scope);
    }
  };
  for (const node of tree.nodes) addScope({ ...node, lore_id: node.lore_id && byId.has(node.lore_id) ? node.lore_id : null });
  const { locationCategories, factionCategories, excludeLocations, excludeFactions, parentOverrides, crossRegion } = tree.derive;
  const noLocation = new Set(excludeLocations);
  const noFaction = new Set(excludeFactions);
  const crossRegionIds = new Set(crossRegion);
  const waihai = new Set(extraMembers.filter(({ scope_id }) => scope_id === 'region:waihai').map(({ lore_id }) => lore_id));
  const regionalParent = (entry: ScopeLore) => entry.region === 'global' ? undefined : nodes.get('region:' + entry.region)?.id;
  for (const entry of entries) {
    const kind = locationCategories.includes(entry.category) && !noLocation.has(entry.id) ? 'location'
      : factionCategories.includes(entry.category) && !noFaction.has(entry.id) ? 'faction' : undefined;
    if (!kind) continue;
    let parent = parentOverrides[entry.id] ?? regionalParent(entry);
    if (!parent && entry.fromPack && entry.region === 'global') {
      const offshore = waihai.has(entry.id) || (entry.location_id !== null && waihai.has(entry.location_id));
      parent = offshore && nodes.has('region:waihai') ? 'region:waihai' : 'region:global';
      // Keep a genuine global pack scope in the L0 → L1 → L2 hierarchy without assigning it a homeland.
      if (!nodes.has(parent)) addScope({ id: parent, kind: 'region', level: 1, parent: 'heaven',
        region: 'global', lore_id: null, cross_region: 0 });
    }
    if (!parent) continue; // No invented homeland for a genuinely global entry. Report it if it has no affiliation.
    const id = ScopeIdSchema.parse(kind + ':' + entry.id);
    addScope({ id, level: 2, kind, parent, lore_id: entry.id, region: entry.region, cross_region: crossRegionIds.has(entry.id) ? 1 : 0 });
  }
  const members = new Map<string, ScopeMember>();
  const assigned = new Set<string>();
  const add = (scope_id: ScopeId, lore_id: string, role: ScopeMemberRole) => {
    const member = { scope_id, lore_id, role };
    members.set(memberKey(member), member);
    if (role !== 'secret_lore') assigned.add(lore_id);
  };
  const permitted = (scope: Scope, entry: ScopeLore) =>
    scope.region === entry.region || scope.region === 'global' || entry.region === 'global' || scope.cross_region === 1;
  for (const entry of entries) {
    const { id } = entry;
    for (const scope of owningScopes.get(id) ?? []) add(scope.id, id, 'self');
    const parent = regionalParent(entry);
    if (parent && nodes.get(parent)?.lore_id !== id) add(parent, id, contextRole(entry));
    if (!parent && tree.worldCategories.includes(entry.category)) add('heaven', id, 'history');
    if (entry.location_id && nodes.has('location:' + entry.location_id)) {
      add('location:' + entry.location_id, id, isPerson(entry.category) ? 'resident' : contextRole(entry));
    }
    if (entry.faction_id && nodes.has('faction:' + entry.faction_id)) {
      add('faction:' + entry.faction_id, id, isPerson(entry.category) ? 'member' : contextRole(entry));
    }
    for (const { scope_id, role } of tree.memberships[id] ?? []) {
      if (nodes.has(scope_id)) add(scope_id, id, role);
    }
  }
  const publicPairs = new Set(refs.filter(({ section }) => section === 'public' || section === 'index')
    .map(({ src, dst }) => src + '\0' + dst));
  for (const { src, dst, section } of refs) {
    const author = byId.get(src);
    const other = byId.get(dst);
    if (!author || !other || src === dst) continue;
    if (section === 'secret' || section === 'meta') {
      if (publicPairs.has(src + '\0' + dst)) continue;
      for (const scope of owningScopes.get(dst) ?? []) {
        if (permitted(scope, author)) add(scope.id, src, 'secret_lore');
      }
      continue;
    }
    for (const scope of owningScopes.get(dst) ?? []) {
      if (!permitted(scope, author)) continue;
      // A citation is context for a scope, not proof of residence or faction membership.
      add(scope.id, src, contextRole(author));
    }
    for (const scope of owningScopes.get(src) ?? []) {
      if (permitted(scope, other)) add(scope.id, dst, contextRole(other));
    }
  }
  for (const { scope_id, lore_id, role } of extraMembers) {
    if (nodes.has(scope_id) && byId.has(lore_id)) add(scope_id, lore_id, role);
  }
  return {
    nodes: [...nodes.values()], members: [...members.values()],
    unassigned: entries.filter(({ id }) => !assigned.has(id)).map(({ id }) => id).sort(),
  };
}
