import { ROLE_SPECS } from '@wuyu/shared';
import type { AgentRole, ScopeRule, Uncertainty } from '@wuyu/shared';

type PublicRef = { kind: 'entity' | 'scope' | 'memory'; id: string };
type LoreRef = { kind: 'lore'; id: string; access: 'public' | 'unlocked' | 'secret'; owner?: string };
type EpisodeRef = { kind: 'episode'; id: string; owner: string };
export type WindowRef = PublicRef | LoreRef | EpisodeRef;
export interface ScopedPart {
  projection: string;
  refs: readonly WindowRef[];
}
export interface WindowGrants {
  lore?: ReadonlySet<string>;
  entity?: ReadonlySet<string>;
  scope?: ReadonlySet<string>;
  memory?: ReadonlySet<string>;
  unlocked?: ReadonlySet<string>;
  secret?: ReadonlySet<string>;
  episodeOwners?: ReadonlySet<string>;
  actorLoreId?: string;
}
export interface ScopedWindow<T extends ScopedPart> {
  role: AgentRole;
  scope: { kind: ScopeRule['kind']; id: string };
  grants: WindowGrants;
  parts: readonly T[];
}

export class PurityViolation extends Error {
  readonly role: AgentRole;
  readonly scopeId: string;
  readonly refs: readonly string[];
  constructor(role: AgentRole, scopeId: string, refs: readonly string[]) {
    super('purity_violation: ' + role + ':' + scopeId + ' ' + refs.join(', '));
    this.role = role;
    this.scopeId = scopeId;
    this.refs = refs;
  }
}

/** Check labeled material before concatenating any prompt. The grants come from branch/scope data, not from the model. */
export function assertPurity<T extends ScopedPart>(window: ScopedWindow<T>, options: {
  production?: boolean; onViolation?: (note: Uncertainty) => void;
} = {}): T[] {
  const { role, scope, grants, parts } = window;
  const spec = ROLE_SPECS[role];
  const projections = new Set(spec.purity.allow);
  const wrongScope = scope.kind !== spec.purity.kind || !scope.id;
  const rejected = new Set<string>();
  const valid = (part: T, ref: WindowRef): boolean => {
    if (ref.kind === 'episode') {
      // An actor window cannot share another actor's episodes even if a caller gives it broader grants.
      return grants.episodeOwners?.has(ref.owner) === true && (scope.kind !== 'actor' || ref.owner === scope.id)
        && (role !== 'npc_intent' || part.projection === 'actor_episodes');
    }
    if (!grants[ref.kind]?.has(ref.id)) return false;
    if (role === 'npc_intent' && (part.projection === 'actor_full_card' || part.projection === 'actor_previous_plan')
      && (ref.kind === 'lore' || ref.kind === 'entity') && ref.id !== scope.id) return false;
    if ((role === 'npc_life' || role === 'npc_companion') && (part.projection === 'actor_full_card'
      || part.projection === 'actor_previous_plan' || part.projection === 'scene_lock')) {
      if (ref.kind === 'entity' && ref.id !== scope.id) return false;
      if (ref.kind === 'lore' && ref.id !== scope.id && ref.owner !== scope.id) return false;
    }
    if (role === 'macro.location') {
      if (ref.kind === 'scope' && ref.id !== 'location:' + scope.id && !(part.projection === 'region_directive'
        && /^(?:region|subregion):/u.test(ref.id))) return false;
      if (ref.kind === 'lore' && ref.access !== 'public' && (part.projection !== 'location_full_card' || ref.owner !== scope.id)) return false;
    }
    if (role === 'macro.faction' && ref.kind === 'lore' && ref.access !== 'public'
      && (part.projection !== 'faction_full_card' || ref.owner !== scope.id)) return false;
    if (role === 'actor.npc') {
      if (part.projection === 'actor_full_card' && ref.kind === 'entity' && ref.id !== scope.id) return false;
      if (ref.kind === 'lore' && ref.access !== 'public' && (part.projection !== 'actor_full_card'
        || ref.owner !== scope.id || ref.id !== grants.actorLoreId)) return false;
    }
    if (role === 'steward.scene' && ref.kind === 'scope' && ref.id !== 'location:' + scope.id) return false;
    if (ref.kind !== 'lore') return true;
    if (role === 'steward.scene' && ref.id !== scope.id) return false;
    if (role === 'npc_intent' && part.projection === 'related_public_namecards_and_stages') return ref.access === 'public';
    if (ref.access === 'public') return true;
    if (ref.access === 'unlocked') return spec.secret !== 'none' && grants.unlocked?.has(ref.id) === true
      && (spec.secret !== 'self' || ref.owner === scope.id);
    return grants.secret?.has(ref.id) === true && (spec.secret === 'full' || spec.secret === 'region'
      || (spec.secret === 'self' && ref.owner === scope.id));
  };
  const safe = parts.filter((part) => {
    if (wrongScope || !projections.has(part.projection)) {
      rejected.add(wrongScope ? 'scope:' + scope.id : 'projection:' + part.projection);
      return false;
    }
    let ok = true;
    for (const ref of part.refs) if (!valid(part, ref)) { rejected.add(ref.kind + ':' + ref.id); ok = false; }
    return ok;
  });
  if (rejected.size || wrongScope) {
    const refs = [...rejected].slice(0, 20);
    if (!(options.production ?? process.env.NODE_ENV === 'production')) throw new PurityViolation(role, scope.id, refs);
    options.onViolation?.({ code: 'purity_violation', detail: '已剔除不属于该职责或该作用域的资料。', refs });
  }
  return safe;
}
