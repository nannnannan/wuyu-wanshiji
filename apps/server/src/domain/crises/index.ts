import { z } from 'zod';
import {
  CATEGORY_BODY_SCHEMAS, CrisisConfigSchema, CrisisTemplateSchema, DEFAULT_CRISIS_CONFIG,
  PublicCrisisTemplateSchema, REALM_MAJORS, realmRank, SaveCrisisSchema,
} from '@wuyu/shared';
import type {
  CrisisCatalogQuery, CrisisConfig, CrisisDraw, CrisisState, PublicCrisisTemplate, SaveCrisis, StateSnapshot,
} from '@wuyu/shared';
import { createRng } from '../../infra/index.ts';
import type { DbReader } from '../../infra/db/read/index.ts';

export function matches(item: PublicCrisisTemplate, query: CrisisCatalogQuery) {
  return (!query.poolType || query.poolType === item.poolType)
    && (!query.region || item.regions.includes('global') || item.regions.includes(query.region))
    && (!query.realm || (realmRank(item.minRealm) <= realmRank(query.realm) && realmRank(query.realm) <= realmRank(item.maxRealm)));
}

// Never hydrate a complete lore record here. Both catalog sources cross the same strict public boundary.
export function loadCatalog(world: DbReader, files: { periodic: unknown; irregular: unknown }): PublicCrisisTemplate[] {
  const templates = new Map<string, PublicCrisisTemplate>();
  for (const pool of ['periodic', 'irregular'] as const) {
    for (const { secretHint: _private, ...entry } of z.array(CrisisTemplateSchema).parse(files[pool])) {
      if (entry.poolType !== pool || templates.has(entry.id)) throw new Error('Invalid pool or duplicate crisis id: ' + entry.id);
      templates.set(entry.id, PublicCrisisTemplateSchema.parse(entry));
    }
  }
  const rows = world.all(`SELECT id,title,region,faction_id,realm_visibility,group_weight,group_key,body_json,
      json_extract(bind_json,'$.events') AS tags FROM lore_entries
    WHERE category='event_tianmo' AND status='canon' AND (
      group_key IN ('crisis:periodic','crisis:irregular') OR EXISTS (
        SELECT 1 FROM json_each(bind_json,'$.events') WHERE value IN ('crisis:periodic','crisis:irregular')))
    ORDER BY id`);
  for (const row of rows) {
    const id = String(row.id);
    const tags = new Set([row.group_key, ...JSON.parse(String(row.tags ?? '[]'))]);
    const irregular = tags.has('crisis:irregular');
    if (tags.has('crisis:periodic') === irregular || templates.has(id)) continue;
    const body = CATEGORY_BODY_SCHEMAS.event_tianmo.safeParse(JSON.parse(String(row.body_json)));
    if (!body.success) continue;
    const { omens, phases, response, aftermath } = body.data;
    const result = PublicCrisisTemplateSchema.safeParse({
      id, title: row.title, category: '五域大事', regions: [row.region],
      minRealm: REALM_MAJORS[Number(row.realm_visibility)], maxRealm: 'zhenxian',
      weight: row.group_weight, cooldownYears: 3, villainNpcIds: [], factionIds: row.faction_id ? [row.faction_id] : [],
      omen: omens[0], eruption: phases[0], escalation: phases[1], resolutionHooks: [response[0], aftermath],
      ...(irregular ? { poolType: 'irregular', baseProbability: 0.1 } : { poolType: 'periodic' }),
    });
    if (result.success) templates.set(id, result.data);
  }
  return [...templates.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export const isTerminal = (stage: SaveCrisis['stage']) => stage === 'resolved' || stage === 'subsided';
export function readCrisisConfig(db: DbReader, saveId: string): CrisisConfig {
  const row = db.get('SELECT config_json FROM crisis_config WHERE save_id = ?', saveId);
  return row ? CrisisConfigSchema.parse(JSON.parse(String(row.config_json))) : { ...DEFAULT_CRISIS_CONFIG };
}

export function readCrises(db: DbReader, saveId: string, path: readonly string[], year: number): CrisisState {
  const grouped = new Map<string, SaveCrisis>();
  const cooldowns = new Map<string, number>();
  for (const row of db.all(`SELECT s.id,s.template_id,s.pool_type,s.start_year,
      json_extract(s.template_json,'$.title') AS title, json_extract(s.template_json,'$.category') AS category,
      json_extract(s.template_json,'$.regions') AS regions, e.stage,e.game_year,e.real_day_key,e.public_text,e.response,e.created_at,c.until_year
    FROM crisis_events e JOIN save_crises s ON e.crisis_id=s.id
    LEFT JOIN crisis_cooldowns c ON c.event_seq=e.seq
    WHERE s.save_id=? AND e.node_id IN (SELECT value FROM json_each(?)) ORDER BY e.seq`, saveId, JSON.stringify(path))) {
    const id = String(row.id);
    const item = grouped.get(id) ?? SaveCrisisSchema.parse({
      id, templateId: row.template_id, poolType: row.pool_type, title: row.title, category: row.category,
      regions: JSON.parse(String(row.regions)), startYear: row.start_year, stage: row.stage, publicText: row.public_text, events: [],
    });
    item.stage = row.stage as SaveCrisis['stage'];
    item.publicText = String(row.public_text);
    item.events.push({ stage: item.stage, text: item.publicText, gameYear: Number(row.game_year),
      realDayKey: String(row.real_day_key), response: row.response as string | null, createdAt: String(row.created_at) });
    grouped.set(id, item);
    if (Number(row.until_year) > year) cooldowns.set(item.templateId, Number(row.until_year));
  }
  const items = [...grouped.values()].reverse();
  return { active: items.filter((item) => !isTerminal(item.stage)), history: items.filter((item) => isTerminal(item.stage)),
    cooldowns: [...cooldowns].map(([templateId, untilYear]) => ({ templateId, untilYear })), config: readCrisisConfig(db, saveId) };
}

export function chooseCrisis(catalog: readonly PublicCrisisTemplate[], state: CrisisState, game: StateSnapshot,
  draw: CrisisDraw, seed: string) {
  const { poolType, randomCheck } = draw;
  const { config } = state;
  const random = poolType === 'irregular';
  if (!(random ? config.irregularEnabled : config.periodicEnabled)) return 'disabled';
  const count = state.active.filter((item) => item.poolType === poolType).length;
  if (count >= (random ? config.maxActiveIrregular : config.maxActivePeriodic)) return 'at_capacity';
  const rng = createRng(seed);
  if (randomCheck && rng.next() >= config.irregularProbability) return 'quiet';
  const blocked = new Set([...state.active, ...state.cooldowns].map((item) => item.templateId));
  const { player, scene: { region } } = game;
  const effectivePath = player.pathTendency === 'zheng' || player.pathTendency === 'mo'
    ? player.pathTendency
    : player.path && player.path !== 'undecided' ? player.path : 'undecided';
  const effectivePolarity = player.obsessionPolarity ?? 'neutral';
  const candidates = catalog.filter((item) => !blocked.has(item.id) && matches(item, { poolType, region, realm: player.realm }))
    .map((item) => {
      const t = item.triggers;
      const pathMatch = !t?.path || t.path === effectivePath || (t.path === 'yuanrong' && effectivePath === 'undecided');
      const polarityMatch = !t?.polarity || t.polarity === effectivePolarity;
      const boost = t && (!t.region || t.region === region) && pathMatch && polarityMatch
        && (!t.minRealm || realmRank(player.realm) >= realmRank(t.minRealm));
      const weight = item.weight * (item.regions.includes(region) ? 2 : 1) * (boost ? t.multiplier : 1)
        * (item.poolType === 'irregular' ? item.baseProbability : 1);
      return { item, weight };
    }).filter(({ weight }) => weight > 0);
  if (!candidates.length) return 'no_candidate';
  let pick = rng.next() * candidates.reduce((n, row) => n + row.weight, 0);
  for (const { item, weight } of candidates) if ((pick -= weight) < 0) return item;
  return candidates.at(-1)!.item;
}

function jsonStrings(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

const crisisCheckStmt = new WeakMap<DbReader, ReturnType<DbReader['prepare']>>();

// Context only needs the last on-path signal and response, not template stages or closed histories.
export function activeSignals(db: DbReader, path: readonly { id: string }[]) {
  let check = crisisCheckStmt.get(db);
  if (!check) { check = db.prepare('SELECT 1 FROM crisis_events LIMIT 1'); crisisCheckStmt.set(db, check); }
  if (!check.get()) return [];
  const rows = db.all(`WITH visible AS (
      SELECT seq,crisis_id,stage,public_text,response FROM crisis_events
      WHERE node_id IN (SELECT value FROM json_each(?))
    ), latest AS (SELECT crisis_id,max(seq) AS last,max(seq) FILTER(WHERE response IS NOT NULL) AS reply
      FROM visible GROUP BY crisis_id)
    SELECT s.id,s.template_id,json_extract(s.template_json,'$.title') AS title,
      json_extract(s.template_json,'$.regions') AS regions,
      json_extract(s.template_json,'$.villainNpcIds') AS villainNpcIds,
      json_extract(s.template_json,'$.factionIds') AS factionIds,
      e.public_text,r.response
      FROM latest JOIN save_crises s ON s.id=latest.crisis_id JOIN crisis_events e ON e.seq=latest.last
      LEFT JOIN crisis_events r ON r.seq=latest.reply
      WHERE e.stage NOT IN ('resolved','subsided') ORDER BY s.rowid DESC`, JSON.stringify(path.map((n) => n.id)));
  return rows.map((r) => ({
    id: String(r.id), templateId: String(r.template_id), title: String(r.title),
    regions: jsonStrings(r.regions), villainNpcIds: jsonStrings(r.villainNpcIds), factionIds: jsonStrings(r.factionNpcIds),
    publicText: String(r.public_text), response: r.response as string | null,
  }));
}
