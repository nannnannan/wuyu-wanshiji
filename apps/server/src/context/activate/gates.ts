import { REALM_LADDER, realmVisibility } from '@wuyu/shared';
import type { ContextRequest, GateResult, Granularity, ReadSnapshot, Region, RelationStage } from '@wuyu/shared';
import type { EntryLite, LoreOverlay, LoreView } from '../../domain/lore/read/index.ts';
import { createRng } from '../../infra/rng.ts';
import type { ProfileSpec } from '../profiles/index.ts';
import type { activeTiming } from './path.ts';

const relations: readonly RelationStage[] = [
  'stranger', 'acquainted', 'friendly', 'confidant', 'jiaoxin', 'xindong', 'qingxin', 'daolv',
];

export const seedDraw = (seed: number, key: string): number => createRng(JSON.stringify([seed, key])).next();

export function contextRegion(req: ContextRequest, snap: ReadSnapshot, profile: ProfileSpec): Region {
  return profile.binding === 'scene' ? snap.state.scene.region : req.focus?.region ?? snap.state.scene.region;
}

function overlayValue(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed === 'string' || typeof parsed === 'boolean' || typeof parsed === 'number') return String(parsed);
  } catch { /* Bare enum values are also stored by the ledger. */ }
  return value.trim();
}

export function inactiveOverlay(rows: readonly LoreOverlay[]): LoreOverlay | undefined {
  return rows.find(({ field, value }) => (field === 'alive' && ['false', '0'].includes(overlayValue(value)))
    || (field === 'status' && overlayValue(value) === 'destroyed'));
}

function isCanon(entry: EntryLite, rows: readonly LoreOverlay[]): boolean {
  return entry.status === 'canon' && !rows.some(({ field, value }) => field === 'status' && overlayValue(value) === 'deprecated');
}

export function isNpc(entry: EntryLite): boolean {
  return entry.category === 'npc_core' || entry.category === 'npc_archetype';
}

function flagEnabled(snap: ReadSnapshot, key: string): boolean {
  if (!Object.hasOwn(snap.flags, key)) return false;
  const value = snap.flags[key];
  return !!value && value !== 'false' && value !== '0';
}

function isSecretOpen(entry: EntryLite, req: ContextRequest, snap: ReadSnapshot, profile: ProfileSpec): boolean {
  if (profile.secretAccess === 'judge') return true;
  const gate = entry.secret_gate;
  if (profile.secretAccess === 'none' || !gate || !(gate.flags?.length || gate.relationMin || gate.profiles?.length)) return false;
  if (gate.profiles && !gate.profiles.includes(req.profile)) return false;
  if (gate.flags && !gate.flags.every((key) => flagEnabled(snap, key))) return false;
  if (gate.relationMin) {
    const entityId = snap.npcMeta?.[entry.id]?.entityId ?? entry.id;
    const stage = snap.state.relations.find(({ a, b }) =>
      a === 'player' && b === entityId || b === 'player' && a === entityId)?.stage;
    const minimum = relations.indexOf(gate.relationMin);
    if (!stage || (minimum < 0 ? stage !== gate.relationMin : relations.indexOf(stage) < minimum)) return false;
  }
  return true;
}

export function visibilityCap(req: ContextRequest, snap: ReadSnapshot, profile: ProfileSpec): number {
  return profile.secretAccess === 'judge' && req.profile === 'tiandao_judge' ? 12 : realmVisibility(snap.state.player.realm) + 1;
}

export function profileAllows(entry: EntryLite, req: ContextRequest, profile: ProfileSpec): boolean {
  if (entry.profiles !== '*' && !entry.profiles.split(',').includes(req.profile)) return false;
  if (profile.binding === 'solo' && isNpc(entry) && entry.id !== req.focus?.npcId) return false;
  return true;
}

// Used by summaries/facts/state references, which do not carry a main-name keyword hit.
export function publicReferenceAllowed(
  entry: EntryLite, req: ContextRequest, snap: ReadSnapshot, profile: ProfileSpec, view: LoreView,
): boolean {
  const overlays = view.overlays(entry.id);
  return isCanon(entry, overlays) && !inactiveOverlay(overlays)
    && (entry.region === 'global' || entry.region === contextRegion(req, snap, profile))
    && entry.realm_visibility <= visibilityCap(req, snap, profile) && profileAllows(entry, req, profile);
}

export interface GateInput {
  req: ContextRequest;
  snap: ReadSnapshot;
  profile: ProfileSpec;
  view: LoreView;
  timing: ReturnType<typeof activeTiming>;
}

export function stickyActive(entry: EntryLite, input: GateInput): boolean {
  const history = input.timing.records.get(entry.id);
  const turns = entry.timed_json.stickyTurns ?? 0;
  return !!history && turns > 0 && history.latest.turn === input.timing.current - 1
    && input.timing.current - history.streakStart <= turns;
}

export function applyGates(entry: EntryLite, primary: boolean, input: GateInput) {
  const { req, snap, profile, view, timing } = input;
  const gates: GateResult[] = [];
  let maxGranularity: Granularity = 3;
  let allowed = true;
  const gate = (name: string, pass: boolean, reason?: string, hard = true) => {
    gates.push({ gate: name, pass, ...(reason === undefined ? {} : { reason }) });
    if (!pass && hard) allowed = false;
  };
  const overlays = view.overlays(entry.id);
  const inactive = inactiveOverlay(overlays);
  if (!isCanon(entry, overlays)) gate('status', false, 'not_canon');
  else if (inactive) {
    maxGranularity = 1;
    gate('status', true, inactive.field === 'alive' ? 'overlay_deceased_card_only' : 'overlay_destroyed_card_only');
  } else gate('status', true);

  const region = contextRegion(req, snap, profile);
  if (entry.region === 'global' || entry.region === region) gate('region', true);
  else if (primary) {
    maxGranularity = 1;
    gate('region', true, 'cross_region_primary_card_only');
  } else gate('region', false, 'cross_region_requires_primary');

  const limit = visibilityCap(req, snap, profile);
  const visible = entry.realm_visibility <= limit;
  gate('realm_visibility', visible, !visible
    ? 'visibility_' + entry.realm_visibility + '_above_' + limit
    : profile.secretAccess === 'judge' ? 'judge_exempt' : undefined);

  if (entry.has_secret && !isSecretOpen(entry, req, snap, profile)) {
    maxGranularity = Math.min(maxGranularity, 2) as Granularity;
    gate('secret', false, 'secret_gate_locked_public_only', false);
  } else gate('secret', true);

  const { stickyTurns, cooldownTurns, delayTurns, cooldownSeasons } = entry.timed_json;
  const record = timing.records.get(entry.id);
  const sticky = stickyActive(entry, input);
  if (timing.completed < (delayTurns ?? 0)) gate('timed', false, 'delay_turns');
  else if (sticky) gate('timed', true, 'sticky');
  else if (record && timing.current - record.latest.turn <= (cooldownTurns ?? 0)) gate('timed', false, 'cooldown_turns');
  else if (record && snap.state.clock.seasonIndex - record.latest.season < (cooldownSeasons ?? 0)) {
    gate('timed', false, 'cooldown_seasons');
  } else gate('timed', true, stickyTurns ? 'sticky_inactive' : undefined);

  const includesProfile = profileAllows(entry, req, profile);
  gate('profile', includesProfile, !includesProfile ? 'profile_not_allowed' : undefined);
  if (entry.flavor_prob === null) gate('flavor', true);
  else if (entry.category !== 'rumor_lore') gate('flavor', false, 'flavor_requires_rumor_lore');
  else {
    const pass = seedDraw(req.seed, entry.id) < entry.flavor_prob / 100;
    gate('flavor', pass, pass ? 'seeded_flavor_pass' : 'seeded_flavor_miss');
  }
  return { gates, allowed, maxGranularity, sticky };
}

export const realmName = (realm: ReadSnapshot['state']['player']['realm']): string =>
  REALM_LADDER.find(({ id }) => id === realm)?.nameZh ?? realm;
