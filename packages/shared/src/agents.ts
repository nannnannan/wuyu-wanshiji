import { z } from 'zod';

export const AGENT_ROLES = [
  'intent_gate', 'probe.lore', 'probe.undercurrent', 'probe.memory', 'steward.scene', 'npc_intent', 'tiandao_judge', 'narrator',
  'extractor', 'memory_compactor',
  'npc_companion', 'npc_life',
  'macro.tiandao', 'macro.region', 'macro.location', 'macro.faction', 'actor.npc',
  'council.cluster', 'council.region', 'council.world', 'chronicle.historian',
] as const;
export const AgentRoleSchema = z.enum(AGENT_ROLES);
export type AgentRole = z.infer<typeof AgentRoleSchema>;

export const AGENT_FAMILIES = {
  front: ['intent_gate', 'probe.lore', 'probe.undercurrent', 'probe.memory', 'steward.scene', 'npc_intent', 'tiandao_judge', 'narrator'],
  memory: ['extractor', 'memory_compactor'],
  companion: ['npc_companion', 'npc_life'],
  world: ['macro.tiandao', 'macro.region', 'macro.location', 'macro.faction', 'actor.npc',
    'council.cluster', 'council.region', 'council.world', 'chronicle.historian'],
} as const satisfies Record<string, readonly AgentRole[]>;
export const AgentFamilySchema = z.enum(['front', 'memory', 'companion', 'world'] satisfies (keyof typeof AGENT_FAMILIES)[]);
export type AgentFamily = z.infer<typeof AgentFamilySchema>;
export const FAMILY_NAME_ZH = { front: '前台', memory: '记忆', companion: '陪伴', world: '世界推演' } as const;
const families = new Map<AgentRole, AgentFamily>(AgentFamilySchema.options.flatMap((family) =>
  AGENT_FAMILIES[family].map((role) => [role, family] as const)));
export const familyOf = (role: AgentRole): AgentFamily => families.get(role)!;

export const LEGACY_ROLE_ALIAS = {
  season_director: 'family:world',
  'season_director.region': 'macro.region',
  'season_director.npc_batch': 'actor.npc',
  'season_director.chief': 'council.world',
  'season_director.historian': 'chronicle.historian',
  /** @deprecated Kept in ProfileId for old saves and clients, never a routable role. */
  workshop_writer: null,
  /** @deprecated Kept in ProfileId for old saves and clients, never a routable role. */
  workshop_critic: null,
} as const satisfies Record<string, AgentRole | 'family:world' | null>;
export type LegacyProfileId = keyof typeof LEGACY_ROLE_ALIAS;
export const LEGACY_PROFILE_IDS = Object.keys(LEGACY_ROLE_ALIAS) as LegacyProfileId[];

/** Map legacy context/call labels, without granting access to any secret capability. */
export function roleForProfile(profile: AgentRole | LegacyProfileId, subProfile?: string): AgentRole | undefined {
  if (profile === 'season_director') {
    const key = subProfile?.replace(/^season_director\./u, '') ?? 'region';
    const alias = `season_director.${key}`;
    return Object.hasOwn(LEGACY_ROLE_ALIAS, alias)
      ? LEGACY_ROLE_ALIAS[alias as Exclude<LegacyProfileId, 'season_director' | 'workshop_writer' | 'workshop_critic'>]
      : undefined;
  }
  if (subProfile !== undefined) return undefined;
  if (AgentRoleSchema.safeParse(profile).success) return profile as AgentRole;
  return LEGACY_ROLE_ALIAS[profile as Exclude<LegacyProfileId, 'season_director'>] ?? undefined;
}

export const AgentScopeKindSchema = z.enum(['turn', 'lore_shard', 'scene', 'actor', 'memory_segment',
  'heaven', 'region', 'location', 'faction', 'cluster', 'world', 'scope']);
export const RoleSecretSchema = z.enum(['none', 'unlocked', 'self', 'region', 'full']);
export const RoleLaneSchema = z.enum(['gate', 'wait', 'none']);
export type AgentPriority = 0 | 1 | 2 | 3;
export interface ScopeRule {
  /** One subject per window. References to other subjects must use the listed projections. */
  readonly kind: z.infer<typeof AgentScopeKindSchema>;
  readonly allow: readonly string[];
}
export interface RoleSpec {
  readonly role: AgentRole;
  readonly family: AgentFamily;
  readonly nameZh: string;
  readonly scopeKind: ScopeRule['kind'];
  readonly secret: z.infer<typeof RoleSecretSchema>;
  readonly lane: z.infer<typeof RoleLaneSchema>;
  readonly priority: AgentPriority;
  readonly defaults: { readonly focusTokens: number; readonly maxOutputTokens: number };
  readonly output: string;
  readonly cachePlan: readonly ('BP1' | 'BP2' | 'BP3')[];
  readonly purity: ScopeRule;
  readonly fallback: 'daily' | 'ranked' | 'null_hint' | 'empty_recall' | 'static_scene' | 'default_intent' | 'conservative'
    | 'retry_stream' | 'rule_extraction' | 'keep_raw_retry' | 'skip_retry' | 'noop' | 'steady_season'
    | 'empty_report' | 'empty_plan' | 'deterministic' | 'concat_digest' | 'fail_resume' | 'structured_list';
}

type RoleTable = { readonly [R in AgentRole]: RoleSpec & { readonly role: R } };
const bp1 = ['BP1'] as const;
const scoped = ['BP1', 'BP2'] as const;
const spec = <R extends AgentRole>(role: R, nameZh: string, scopeKind: RoleSpec['scopeKind'], secret: RoleSpec['secret'],
  lane: RoleSpec['lane'], priority: AgentPriority, focusTokens: number, maxOutputTokens: number,
  output: string, cachePlan: RoleSpec['cachePlan'], fallback: RoleSpec['fallback'], allow: readonly string[],
): RoleSpec & { role: R } => ({
  role, family: familyOf(role), nameZh, scopeKind, secret, lane, priority, defaults: { focusTokens, maxOutputTokens },
  output, cachePlan, purity: { kind: scopeKind, allow }, fallback,
});

/** r3 §3.2. Each window gets one scope; related subjects get only the named projection. */
export const ROLE_SPECS: RoleTable = {
  intent_gate: spec('intent_gate', '意图分诊', 'turn', 'none', 'gate', 0, 20_000, 320, 'IntentProposal', bp1, 'daily',
    ['z1_lite', 'recent_2_floors', 'input']),
  'probe.lore': spec('probe.lore', '世界观探针', 'lore_shard', 'unlocked', 'wait', 0, 300_000, 8_000, 'LorePicks', scoped, 'ranked',
    ['shard_public_and_unlocked', 'scene_stamp', 'input', 'recent_6_floors']),
  'probe.undercurrent': spec('probe.undercurrent', '暗线探针', 'scene', 'full', 'wait', 0, 300_000, 8_000, 'Undercurrent', scoped, 'null_hint',
    ['candidate_secrets', 'scene_secret_refs', 'fortune_arcs', 'unlock_flags', 'input']),
  'probe.memory': spec('probe.memory', '记忆伏笔探针', 'scene', 'none', 'wait', 0, 300_000, 8_000, 'Recall', scoped, 'empty_recall',
    ['summaries_l1_l3', 'player_and_present_actor_bonds_facts_episodes', 'open_arc_clues', 'relevant_jade_history', 'input']),
  'steward.scene': spec('steward.scene', '地点氛围总管', 'location', 'unlocked', 'wait', 0, 150_000, 4_000, 'SceneAmbience', scoped, 'static_scene',
    ['location_public_and_unlocked', 'location_latest_reports', 'calendar_and_sky', 'location_received_news', 'location_drawn_rumors', 'offstage_events']),
  npc_intent: spec('npc_intent', '在场人物意图', 'actor', 'self', 'wait', 0, 150_000, 2_000, 'NpcIntent', scoped, 'default_intent',
    ['actor_full_card', 'related_public_namecards_and_stages', 'actor_episodes', 'actor_previous_plan', 'recent_6_floors', 'input']),
  tiandao_judge: spec('tiandao_judge', '因果记录官', 'turn', 'full', 'wait', 0, 300_000, 4_000, 'RulingProposal + unlock?', bp1, 'conservative',
    ['ruling_state_and_ledger', 'ruling_relevant_secrets', 'unlock_suggestions']),
  narrator: spec('narrator', '叙事主笔', 'scene', 'unlocked', 'none', 0, 200_000, 8_000, 'quote_speaker', ['BP1', 'BP2', 'BP3'], 'retry_stream',
    ['z1', 'stable_scene', 'history', 'selected_public_and_unlocked', 'turn_brief_including_hint', 'input']),
  extractor: spec('extractor', '增量抽取', 'turn', 'none', 'none', 1, 100_000, 4_000, 'RawExtractionProposal', bp1, 'rule_extraction',
    ['input', 'selected_reply', 'frozen_ruling', 'state_snapshot', 'public_entity_place_menu']),
  memory_compactor: spec('memory_compactor', '记忆压实', 'memory_segment', 'none', 'none', 2, 300_000, 8_000, 'MemoryDraft', scoped, 'keep_raw_retry',
    ['segment_raw_floors', 'existing_summaries', 'related_public_cards']),
  npc_companion: spec('npc_companion', '道友传音', 'actor', 'self', 'none', 2, 150_000, 2_000, 'text', scoped, 'skip_retry',
    ['actor_full_card', 'shared_experiences', 'actor_location_received_news']),
  npc_life: spec('npc_life', '人物在线日常', 'actor', 'self', 'none', 3, 150_000, 2_000, 'LifeTick', scoped, 'noop',
    ['actor_full_card', 'actor_memory', 'actor_previous_plan', 'actor_location_received_news', 'actor_location_latest_reports', 'scene_lock']),
  'macro.tiandao': spec('macro.tiandao', '天道总管', 'heaven', 'full', 'none', 1, 500_000, 16_000, 'ScopeReport + directives', scoped, 'steady_season',
    ['last_world_chronicle', 'last_heaven_report', 'global_flags', 'fortune_arcs', 'outer_demon_events', 'fact_ledger', 'relevant_canon_secrets']),
  'macro.region': spec('macro.region', '域级总管', 'region', 'region', 'none', 1, 400_000, 16_000, 'ScopeReport + directives', scoped, 'empty_report',
    ['heaven_directive', 'region_canon_and_history', 'last_region_report', 'region_received_news', 'region_overlays']),
  'macro.location': spec('macro.location', '地点总管', 'location', 'region', 'none', 1, 150_000, 8_000, 'ScopeReport + directives', scoped, 'empty_report',
    ['region_directive', 'location_full_card', 'neighbor_names', 'last_location_report', 'resident_public_namecards', 'location_received_news']),
  'macro.faction': spec('macro.faction', '势力总管', 'faction', 'region', 'none', 1, 200_000, 8_000, 'ScopeReport + directives', scoped, 'empty_report',
    ['region_directive', 'faction_full_card', 'last_faction_report', 'member_public_namecards_and_offices', 'faction_relationships']),
  'actor.npc': spec('actor.npc', '人物本年行动', 'actor', 'self', 'none', 1, 150_000, 8_000, 'ActorPlan', scoped, 'empty_plan',
    ['actor_full_card', 'actor_memory', 'actor_previous_plan', 'location_and_faction_directives', 'actor_location_received_news', 'related_public_namecards_and_stages']),
  'council.cluster': spec('council.cluster', '冲突簇仲裁', 'cluster', 'full', 'none', 1, 150_000, 8_000, 'ClusterRuling', bp1, 'deterministic',
    ['cluster_claims_and_reasons', 'cluster_subject_data_within_scope', 'relevant_directives', 'relevant_fact_ledger']),
  'council.region': spec('council.region', '域级合议', 'region', 'region', 'none', 1, 300_000, 16_000, 'RegionDigest', scoped, 'concat_digest',
    ['region_accepted_claim_summaries', 'region_cluster_rulings', 'region_l1_l3_digests']),
  'council.world': spec('council.world', '总合议', 'world', 'full', 'none', 1, 400_000, 16_000, 'WorldDigest', bp1, 'fail_resume',
    ['region_digests', 'cross_region_cluster_rulings', 'fact_ledger']),
  'chronicle.historian': spec('chronicle.historian', '天机录史官', 'scope', 'unlocked', 'none', 1, 200_000, 16_000, 'text', scoped, 'structured_list',
    ['scope_final_events_public_projection', 'player_visible_scope']),
};
