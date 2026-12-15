import {
  CrisisConfigSchema, PublicCrisisTemplateSchema,
} from '@wuyu/shared';
import type {
  CrisisConfigPatch, CrisisDraw, CrisisDrawResult, CrisisPatch, CrisisStage, PublicCrisisTemplate, SaveCrisis, StateSnapshot,
} from '@wuyu/shared';
import { chooseCrisis, isTerminal, readCrisisConfig, readCrises } from '../../crises/index.ts';
import type { StateDb } from './index.ts';

const nextStage = { latent: 'erupted', erupted: 'escalating', escalating: 'subsided' } as const;
const stageTitle = { latent: '初兆', erupted: '事发', escalating: '蔓延', resolved: '事了', subsided: '余波' };
function description(t: PublicCrisisTemplate, stage: CrisisStage) {
  return { latent: t.omen, erupted: t.eruption, escalating: t.escalation, resolved: t.resolutionHooks[0]!,
    subsided: t.resolutionHooks[1]! }[stage];
}

export function configureCrises(db: StateDb, saveId: string, patch: CrisisConfigPatch) {
  const config = CrisisConfigSchema.parse({ ...readCrisisConfig(db, saveId), ...patch });
  db.run(`INSERT INTO crisis_config(save_id,config_json) VALUES (?,?)
    ON CONFLICT(save_id) DO UPDATE SET config_json=excluded.config_json`, saveId, JSON.stringify(config));
  return config;
}

// Invoked only inside the owning turn, year or manual ledger transaction.
export function crisisActions(db: StateDb, saveId: string, path: readonly string[], game: StateSnapshot,
  stamp: string, day: string, newId: () => string, catalog: () => readonly PublicCrisisTemplate[]) {
  const { year, seasonIndex } = game.clock;
  const nodeId = path.at(-1)!;
  const current = () => readCrises(db, saveId, path, year);
  function record(id: string, t: PublicCrisisTemplate, stage: CrisisStage, response?: string) {
    const text = description(t, stage);
    const entry = db.run(`INSERT INTO chronicle(season_index,scope,title,text,created_at) VALUES (?,?,?,?,?)`,
      seasonIndex, t.regions.includes('global') ? 'world' : t.regions[0]!, t.title + '·' + stageTitle[stage],
      text + (response ? '\n应对：' + response : ''), stamp);
    const event = db.run(`INSERT INTO crisis_events(crisis_id,node_id,game_year,real_day_key,stage,public_text,response,chronicle_id,created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`, id, nodeId, year, day, stage, text, response ?? null, entry.lastInsertRowid, stamp);
    if (isTerminal(stage)) db.run('INSERT INTO crisis_cooldowns(event_seq,crisis_id,template_id,until_year) VALUES (?,?,?,?)',
      event.lastInsertRowid, id, t.id, year + t.cooldownYears);
  }
  function change(item: SaveCrisis, patch: CrisisPatch) {
    const { id, stage } = item;
    if (stage === 'resolved' || stage === 'subsided') return false;
    const target = patch.stage ?? stage;
    if (target === stage ? !patch.response : target !== nextStage[stage] && !isTerminal(target)) return false;
    const stored = db.get('SELECT template_json FROM save_crises WHERE id = ? AND save_id = ?', id, saveId);
    record(id, PublicCrisisTemplateSchema.parse(JSON.parse(String(stored?.template_json))), target, patch.response);
    return true;
  }
  function draw(request: CrisisDraw, automaticSeed?: string): CrisisDrawResult {
    const state = current();
    let seed = request.seed ?? automaticSeed;
    if (seed === undefined) {
      const row = db.get(`INSERT INTO crisis_config(save_id,config_json,draw_seq) VALUES (?,?,1)
        ON CONFLICT(save_id) DO UPDATE SET draw_seq=draw_seq+1 RETURNING draw_seq`, saveId, JSON.stringify(state.config));
      seed = JSON.stringify([saveId, year, request.poolType, row!.draw_seq]);
    }
    const result = chooseCrisis(catalog(), state, game, request, seed);
    if (typeof result === 'string') return { crisis: null, reason: result };
    const id = newId();
    db.run(`INSERT INTO save_crises(id,save_id,branch_id,template_id,pool_type,template_json,start_year,seed,created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`, id, saveId, nodeId, result.id, result.poolType, JSON.stringify(result), year, seed, stamp);
    record(id, result, result.poolType === 'periodic' ? 'latent' : 'erupted');
    return { crisis: current().active.find((item) => item.id === id)!, reason: 'drawn' };
  }
  function advanceYear() {
    for (const item of current().active) {
      const stage = item.stage;
      if (stage !== 'resolved' && stage !== 'subsided') change(item, { stage: nextStage[stage] });
    }
    draw({ poolType: 'periodic' }, JSON.stringify([saveId, year, 'annual']));
    draw({ poolType: 'irregular', randomCheck: true }, JSON.stringify([saveId, year, 'annual-random']));
  }
  return { current, change, draw, advanceYear };
}
