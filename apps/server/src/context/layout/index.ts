import { dailyRecord, formatPlayerPositioning, formatPublicPlayerPersona, playerBookPrompt } from '@wuyu/shared';
import type { CanonicalMessage, ContextRequest, InspectorSnapshot, PathNode, ReadSnapshot } from '@wuyu/shared';
import { compareText } from '../../domain/lore/read/index.ts';
import type { LoreView } from '../../domain/lore/read/index.ts';
import { formatActiveStoryArcPrompt, readDefaultStoryArcCatalog } from '../../domain/story-arcs/index.ts';
import { contextRegion, publicReferenceAllowed, realmName } from '../activate/index.ts';
import type { ActivationCandidate } from '../activate/index.ts';
import { chars, clipText } from '../budget/index.ts';
import type { BudgetBlock, BudgetResult } from '../budget/index.ts';
import { presetPrefix, presetTail } from '../presets/index.ts';
import type { ProfileSpec, Zone } from '../profiles/index.ts';
import type { MacroValues } from '../render/index.ts';
import type { SceneDirector } from './director.ts';
import { planHistory } from './history.ts';
import { dailyRecordRule } from './front.ts';
import { planMemory } from './memory.ts';
import type { MemoryLine, MemoryNote } from './memory.ts';

export { chooseResponder } from './director.ts';
export type { SceneDirector } from './director.ts';
export { groupTurns, planHistory, staircaseStart } from './history.ts';
export type { MemoryNote } from './memory.ts';
export { assertPurity, PurityViolation } from './purity.ts';
export type { ScopedPart, ScopedWindow, WindowGrants, WindowRef } from './purity.ts';
export { assembleFrontLayout, calendarStamp, formatOverlayBanner, frontContinuation, frontScenePrefix, loreRef,
  renderLoreAtGranularity, sceneActors, withFrontHint, withoutFrontHint } from './front.ts';
export type { FrontLayoutInput } from './front.ts';

const regions = { global: '五域', dongcang: '东苍', xihuang: '西荒', nanman: '南蛮', beihai: '北海', zhongtian: '中天' } as const;
const seasons = ['春', '夏', '秋', '冬'];
const terms = ['立春', '雨水', '惊蛰', '春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至', '小暑', '大暑',
  '立秋', '处暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至', '小寒', '大寒'];
const shichen = [...'子丑寅卯辰巳午未申酉戌亥'];
type TurnMessage = Extract<CanonicalMessage, { kind: 'turn' }>;
type Render = (text: string, id: string, depth: number, template?: boolean) => string;

export function macroValues(
  req: ContextRequest, snap: ReadSnapshot, profile: ProfileSpec, view: LoreView, director: SceneDirector,
): MacroValues {
  const { clock, player, scene } = snap.state;
  const location = scene.locationId ? view.get(scene.locationId) : undefined;
  return {
    player: snap.playerName ?? '玩家',
    'player.realm': realmName(player.realm, player.realmPhase ?? 'early'),
    'player.region': regions[scene.region],
    npc: director.main ? director.main.title : '',
    'npc.title': director.main ? (snap.npcMeta?.[director.main.id]?.title ?? director.main.title) : '',
    season: seasons[clock.season]!, solar_term: terms[clock.solarTerm]!, shichen: shichen[clock.shichen]! + '时',
    era_year: clock.eraName + clock.year + '年',
    location: location && publicReferenceAllowed(location, req, snap, profile, view) ? location.title : '未定地点',
  };
}

interface HistoryBlock { key: string; messages: TurnMessage[] }
interface LayoutPlan {
  profile: ProfileSpec;
  blocks: BudgetBlock[];
  fixed: Partial<Record<Zone, string>>;
  memory: MemoryLine[];
  notes: MemoryNote[];
  history: HistoryBlock[];
  historyStable?: string;
  inputNode?: string;
}

export function prepareLayout(
  req: ContextRequest, snap: ReadSnapshot, view: LoreView, profile: ProfileSpec,
  path: readonly PathNode[], input: string, director: SceneDirector, values: MacroValues,
  ranked: readonly ActivationCandidate[], z1Core: string, profileTemplate: string, render: Render,
  promptStable?: (text: string, depth: number) => boolean,
): LayoutPlan {
  const fixed: LayoutPlan['fixed'] = {};
  const blocks: BudgetBlock[] = [];
  const { player, scene, clock } = snap.state;
  const has = (zone: Zone) => profile.zones.includes(zone);
  const put = (zone: Zone, slot: BudgetBlock['slot'], text: string, mode: BudgetBlock['mode'] = 'floor') => {
    if (!has(zone)) return;
    fixed[zone] = text;
    blocks.push({ key: zone, slot, chars: chars(text), mode });
  };
  const tidy = (text: string) => render(text, 'state', 0).replace(/\s+/gu, ' ');
  put('Z1', 'A', [
    !profile.lite && z1Core ? render(z1Core, 'z1-core', 0, true).trim() : '',
    '【职责】' + render(profile.instruction, profile.key, 0, true),
    profile.id === 'narrator' && snap.memory?.managed ? dailyRecordRule : '',
    profile.id === 'narrator' && snap.preset ? presetPrefix(snap) : '',
    profileTemplate ? render(profileTemplate, profile.key + ':static', 0, true).trim() : '',
  ].filter(Boolean).join('\n') + '\n');

  const sceneOn = profile.binding === 'scene' || profile.binding === 'none' && profile.id === 'season_director';
  let sceneText = '【场景与人物】\n';
  if (sceneOn) {
    sceneText += '玩家道果：' + tidy(values.player) + '／' + tidy(values['player.realm'])
      + tidy(formatPlayerPositioning(player))
      + '／道心' + player.mood + '／执念「' + tidy(player.obsession) + '」。\n';
  }
  if (profile.id === 'tiandao_judge') {
    // Self-reported background must not enter the authoritative ledger JSON.
    const { persona, talents, pastLifeRefs, ...ledger } = player;
    sceneText += '玩家完整状态：' + render(JSON.stringify(ledger), 'judge-player-state', 0) + '\n';
    const relevant = new Set([...scene.npcIds, req.focus?.npcId].filter((id): id is string => !!id));
    for (const id of [...relevant].sort()) {
      const entry = view.get(id);
      const npc = snap.npcMeta?.[id]?.state;
      if (npc && entry && publicReferenceAllowed(entry, req, snap, profile, view)) {
        sceneText += tidy(entry.title) + '状态：' + render(JSON.stringify(npc), 'judge-npc-state', 0) + '\n';
      }
    }
  }
  put('Z2', 'B', sceneText);
  put('Z3a', 'D', '【长期记忆】\n');
  const stateTitle = profile.binding === 'scene'
    ? '；地点' + tidy(values.location) + '；玩家境界' + values['player.realm'] : '';
  const background = profile.id==='narrator'&&snap.playerBook ? playerBookPrompt(snap.playerBook)
    :profile.id === 'narrator' || profile.id === 'tiandao_judge' ? formatPublicPlayerPersona(player) : '';
  const arcHint = profile.id === 'narrator' ? formatActiveStoryArcPrompt(readDefaultStoryArcCatalog(), snap.flags, view) : '';
  put('inj_state_lore', 'C', '【当前状态，以此为准】' + tidy(values.era_year) + ' ' + values.season + '／' + values.solar_term
    + '／' + values.shichen + '；' + regions[contextRegion(req, snap, profile)] + stateTitle + '。\n'
    + (background ? render(background, 'player-background', 1) + '\n' : '')
    + (arcHint ? render(arcHint, 'story-arcs', 1) : ''));
  if (input !== '') put('user', 'D', render(input, 'user-input', 0), 'clip');
  const companion = director.interjections.length ? '；可插话：' + director.interjections.map(({ title }) => tidy(title)).join('、') : '';
  const directorText = profile.id === 'narrator' && director.main
    ? '本轮主回应者：' + tidy(director.main.title) + companion + '；其余在场者仅作背景，不抢戏。\n' : '';
  const verdict = profile.id === 'narrator' && snap.verdict?.guidance
    ? '天道接梗：' + tidy(snap.verdict.guidance) + '\n' : '';
  let rule: string;
  switch (profile.output) {
    case 'quote_speaker': rule = snap.preset ? presetTail(snap) : '以人设和裁定优先于百科。用 @人物ID「对白」，留出玩家回应的位置。'; break;
    case 'json': rule = '按职责输出 JSON，不在 JSON 外追加解释。'; break;
    case 'text_or_json': rule = '按传音约定输出正文或结构化回执。'; break;
    case 'text': rule = '输出正文，保持已确认事实。'; break;
  }
  put('inj_tail', 'D', '【尾置指令】\n' + verdict + directorText + rule);

  const planned = planHistory(profile, path, snap.memory?.thread, snap.preset?.summary.preserveRecentFloors);
  const history: HistoryBlock[] = [];
  let depth = 0;
  let stableEnd = planned.turns.findIndex((turn) => turn.key === planned.stableKey);
  if (profile.history.mode === 'staircase' && stableEnd >= 0) {
    // Test stability as of the fixed cache anchor, not as of this turn. If a reply may
    // cross a cleaning boundary later in the same window, keep it after BP3.
    const prefix = planned.turns.slice(0, stableEnd + 1);
    let atAnchor = prefix.reduce((sum, turn) => sum + turn.nodes.length, 0);
    for (const [i, turn] of prefix.entries()) {
      for (const node of turn.nodes) {
        const depthAtAnchor = atAnchor--;
        if (promptStable?.(node.contentCanon, depthAtAnchor) === false) stableEnd = Math.min(stableEnd, i - 1);
      }
    }
  }
  for (let i = planned.turns.length - 1; i >= 0; i--) {
    if (!has('history')) break;
    const turn = planned.turns[i]!;
    const required = i >= planned.turns.length - planned.floor;
    const messages: TurnMessage[] = [];
    for (let j = turn.nodes.length - 1; j >= 0; j--) {
      const node = turn.nodes[j]!;
      const currentDepth = ++depth;
      const text = render(node.contentCanon, 'history:' + node.id, currentDepth);
      messages.unshift({ kind: 'turn', role: node.role === 'user' ? 'user' : 'assistant', text, nodeId: node.id });
    }
    const key = 'history:' + turn.key;
    history.push({ key, messages });
    blocks.push({ key, slot: 'D', chars: messages.reduce((sum, message) => sum + chars(message.text), 0),
      mode: required ? 'floor' : 'optional', queue: 'raw' });
  }
  history.reverse();
  const { lines, notes } = planMemory(req, snap, profile, view, path, planned.before, ranked);
  const memory = lines.filter((line) => has(line.zone));
  const memoryDraft = memory.map((line) => {
    const text = render(line.text, line.key, 0);
    if (line.key.startsWith('dailySummaries:')) {
      const entry = snap.memory?.managed?.entries.find(({ slot, id }) => slot + ':' + id === line.key);
      return { ...line, text: dailyRecord(text, entry?.source) + '\n' };
    }
    return { ...line, text };
  });
  for (const line of memoryDraft) blocks.push({ key: line.key, slot: 'D', chars: chars(line.text),
    mode: line.required ? 'floor' : 'optional', ...(line.queue === undefined ? {} : { queue: line.queue }) });
  if (profile.id === 'workshop_writer') {
    for (const id of [...new Set(req.focus?.entryIds)].sort(compareText)) {
      const entry = view.get(id);
      if (!entry || !publicReferenceAllowed(entry, req, snap, profile, view)) continue;
      const key = 'parent-entry:' + id;
      const body = view.publicBody(id);
      if (!body) continue;
      const text = '父条目【' + tidy(entry.title) + '】'
        + render(body, key, 0, entry.source === 'master') + '\n';
      memoryDraft.push({ key, zone: 'Z2', text });
      blocks.push({ key, slot: 'B', chars: chars(text) });
    }
  }
  const stable = planned.turns[stableEnd];
  const stableKey = stable ? 'history:' + stable.key : undefined;
  return { profile, fixed, blocks, memory: memoryDraft, notes, history, ...(stableKey ? { historyStable: stableKey } : {}),
    ...(snap.currentUserNodeId ? { inputNode: snap.currentUserNodeId } : {}) };
}

export function placeLayout(plan: LayoutPlan, allocation: BudgetResult): {
  messages: CanonicalMessage[];
  history: InspectorSnapshot['history'];
  cache: InspectorSnapshot['cache'];
} {
  const { fixed, profile } = plan;
  const messages: CanonicalMessage[] = [];
  const breakpoints: string[] = [];
  const memory = plan.memory.filter(({ key }) => allocation.blocks.has(key));
  const memoryFor = (zone: 'Z2' | 'Z3a') => memory.filter((line) => line.zone === zone).map(({ text }) => text).join('');
  for (const [zone, slot, cache] of [['Z1', 'A', 'BP1'], ['Z2', 'B', 'BP2'], ['Z3a', 'D', undefined]] as const) {
    const text = fixed[zone];
    if (text === undefined) continue;
    const marker = cache !== undefined && profile.cache.includes(cache);
    if (marker) breakpoints.push(zone);
    messages.push({ kind: 'system', zone, text: text + allocation.lore[slot] + (zone === 'Z1' ? '' : memoryFor(zone)),
      ...(marker ? { cacheBreakpoint: true } : {}) });
  }
  const raw = plan.history.filter(({ key }) => allocation.blocks.has(key));
  const stable = profile.cache.includes('BP3') ? raw.find(({ key }) => key === plan.historyStable) : undefined;
  for (const turn of raw) {
    for (const [i, message] of turn.messages.entries()) {
      if (turn === stable && i === turn.messages.length - 1) {
        messages.push({ ...message, cacheBreakpoint: true });
        breakpoints.push('history@' + message.nodeId);
      } else messages.push(message);
    }
  }
  if (fixed.inj_state_lore !== undefined) {
    messages.push({ kind: 'injection', depth: 1, label: 'state', text: fixed.inj_state_lore });
    if (allocation.lore.C) messages.push({ kind: 'injection', depth: 1, label: 'lore', text: allocation.lore.C });
  }
  if (fixed.user !== undefined) {
    messages.push({ kind: 'turn', role: 'user', text: clipText(fixed.user, allocation.blocks.get('user') ?? 0),
      ...(plan.inputNode ? { nodeId: plan.inputNode } : {}) });
  }
  if (fixed.inj_tail !== undefined) messages.push({ kind: 'injection', depth: 0, label: 'tail', text: fixed.inj_tail });
  return {
    messages, cache: { breakpoints },
    history: { rawTurns: raw.length, windowStart: raw[0]?.messages[0]?.nodeId ?? null,
      summariesUsed: memory.flatMap(({ summaryId }) => summaryId === undefined ? [] : [summaryId]) },
  };
}
export { backgroundPart, backgroundWindow } from './background.ts';
