import { roleWindowSettings } from '@wuyu/shared';
import type { AssembledContext, CanonicalMessage, ContextRequest, InspectorSnapshot, NarratorBrief, PathNode, ReadSnapshot, SlotId, Uncertainty } from '@wuyu/shared';
import type { LoreView } from '../../domain/lore/read/index.ts';
import type { ContextDeps } from '../index.ts';
import { activePath, currentInput, inactiveOverlay, isNpc, realmName } from '../activate/index.ts';
import type { ActivationResult } from '../activate/index.ts';
import { BudgetFloorError, chars, clampBudget } from '../budget/index.ts';
import { addUncertainty, hashContext, hashText, Timings } from '../inspector/index.ts';
import { PROFILES } from '../profiles/index.ts';
import { planHistory } from './history.ts';
import { assertPurity } from './purity.ts';
import type { WindowGrants, WindowRef } from './purity.ts';

const regions = { global: '五域', dongcang: '东苍', xihuang: '西荒', nanman: '南蛮', beihai: '北海', zhongtian: '中天' } as const;
const seasons = ['春', '夏', '秋', '冬'];
const terms = ['立春', '雨水', '惊蛰', '春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至', '小暑', '大暑',
  '立秋', '处暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至', '小寒', '大寒'];
const shichen = [...'子丑寅卯辰巳午未申酉戌亥'];
export const loreRef = (id: string, access: 'public' | 'unlocked' | 'secret' = 'public', owner?: string) =>
  ({ kind: 'lore', id, access, ...(owner === undefined ? {} : { owner }) } as const);

export function sceneActors(snap: ReadSnapshot, view: LoreView): string[] {
  return [...new Set(snap.state.scene.npcIds)].filter((id) => {
    const entry = view.get(id);
    return (!entry || (entry.status === 'canon' && isNpc(entry))) && !inactiveOverlay(view.overlays(id));
  }).sort();
}

export function calendarStamp({ state: { clock, scene } }: ReadSnapshot): string {
  return clock.eraName + clock.year + '年 ' + seasons[clock.season] + '／' + terms[clock.solarTerm] + '／'
    + shichen[clock.shichen] + '时；' + regions[scene.region];
}

type Part = { projection: string; text: string; refs: WindowRef[] };
type FixedPrefix = { Z1: CanonicalMessage; Z2: CanonicalMessage; messages: CanonicalMessage[];
  stableHash: NonNullable<InspectorSnapshot['cache']['stableHash']>; sceneEpoch: number;
  stableLore: ReadonlyMap<string, { chars: number; slot: 'A' | 'B' }>; scope: string };

/** Only identities, public cards and already-unlocked cards belong before BP2. No clock, input, scores or recent memories. */
export function frontScenePrefix(snap: ReadSnapshot, deps: ContextDeps, actors: readonly string[], onViolation?: (note: Uncertainty) => void): FixedPrefix {
  const { lore: view, cleaner } = deps;
  const { locationId, region } = snap.state.scene;
  const regionScope = 'region:' + region;
  const overview = view.scope(regionScope)?.lore_id;
  const scope = 'scene:' + (locationId ?? region);
  const stableIds = new Set([locationId, overview, ...actors].filter((id): id is string => !!id));
  const constantIds = new Set(view.constants().filter((id) => {
    const row = view.get(id);
    return row?.status === 'canon' && row.region === 'global' && row.realm_visibility === 0
      && (row.profiles === '*' || row.profiles.split(',').includes('narrator'));
  }));
  const lore = new Set([...stableIds, ...constantIds]);
  const unlocked = new Set([...stableIds].filter((id) => view.secretUnlocked(id, snap, 'narrator')));
  const grants: WindowGrants = { lore, unlocked, scope: new Set([regionScope]) };
  const validate = (parts: Part[]) => assertPurity({ role: 'narrator', scope: { kind: 'scene', id: scope }, grants, parts },
    onViolation ? { onViolation } : {});
  const stableLore = new Map<string, { chars: number; slot: 'A' | 'B' }>();
  const core: Part[] = [{ projection: 'z1', refs: [], text: [deps.z1Core, '【职责】' + PROFILES.narrator.instruction,
    deps.profileTemplates?.narrator ?? ''].filter(Boolean).join('\n') }];
  const scene: Part[] = [{ projection: 'stable_scene', refs: [{ kind: 'scope', id: regionScope }], text: '【场景与人物】' + regions[region] }];
  const card = (id: string, projection: string, withSecret: boolean): Part | undefined => {
    const entry = view.get(id);
    if (!entry || entry.status !== 'canon') return undefined;
    const body = view.publicBody(id);
    if (!body) return undefined;
    const secret = withSecret ? view.unlockedSecret(id, snap, 'narrator') : undefined;
    return { projection, refs: secret ? [loreRef(id), loreRef(id, 'unlocked')] : [loreRef(id)],
      text: '【' + entry.title + '】\n' + body + (secret ? '\n已解锁里层：' + secret : '') };
  };
  for (const id of [...constantIds].sort()) { const row = card(id, 'z1', false); if (row) core.push(row); }
  for (const id of stableIds) {
    if (constantIds.has(id) || inactiveOverlay(view.overlays(id))) continue;
    const row = card(id, 'stable_scene', true);
    if (row) scene.push(row);
  }
  const render = (parts: Part[], slot: 'A' | 'B') => validate(parts).map(({ refs, text }) => {
    const rendered = cleaner.prompt(text, 0);
    const id = refs.find((ref) => ref.kind === 'lore')?.id;
    if (id && rendered) stableLore.set(id, { chars: chars(rendered), slot });
    return rendered;
  }).join('\n');
  const Z1: CanonicalMessage = { kind: 'system', zone: 'Z1', text: render(core, 'A'), cacheBreakpoint: true };
  const Z2: CanonicalMessage = { kind: 'system', zone: 'Z2', text: render(scene, 'B'), cacheBreakpoint: true };
  const stableHash = { Z1: hashText(Z1.text), Z2: hashText(Z2.text) };
  // A branch-local scene identity, independent of turn counters and time. A visibility change also invalidates BP2.
  const sceneEpoch = Number.parseInt(hashText(JSON.stringify([scope, region, actors, stableHash.Z2])).slice(7, 19), 16);
  return { Z1, Z2, messages: [Z1, Z2], stableHash, sceneEpoch, stableLore, scope };
}

const injection = (label: Extract<CanonicalMessage, { kind: 'injection' }>['label'], text: string): CanonicalMessage =>
  ({ kind: 'injection', depth: label === 'state' || label === 'lore' ? 1 : 0, label, text });
const hintMessage = (hint: string): CanonicalMessage => injection('hint', '【本回合暗线引导｜不要直接复述】\n' + hint);
const isHint = (message: CanonicalMessage) => message.kind === 'injection' && message.label === 'hint';

// The replay snapshot is persisted without the single-use text. turn_briefs is its only durable home.
export function withoutFrontHint(context: AssembledContext): AssembledContext {
  return { ...context, messages: context.messages.filter((message) => !isHint(message)) };
}

export function withFrontHint(context: AssembledContext, hint: string | null): AssembledContext {
  const messages = context.messages.filter((message) => !isHint(message));
  if (hint) messages.push(hintMessage(hint));
  const contextHash = hashContext(messages);
  return { messages, contextHash, inspector: { ...context.inspector, contextHash } };
}

export function frontContinuation(context: AssembledContext, previous: PathNode, deps: ContextDeps, budgetChars?: number): AssembledContext {
  const tail = context.messages.findIndex((message) => message.kind === 'injection' && message.depth === 0);
  const at = tail < 0 ? context.messages.length : tail;
  const prompt: CanonicalMessage = { kind: 'turn', role: 'user', text: '从刚才这段叙事的末尾接着写。只写新段落，不复述上文，不改变天道裁定。' };
  const answer: CanonicalMessage | undefined = previous.role === 'system_note' ? undefined
    : { kind: 'turn', role: 'assistant', text: deps.cleaner.prompt(previous.contentCanon, 1), nodeId: previous.id };
  const extra = answer ? [answer, prompt] : [prompt];
  const messages = [...context.messages.slice(0, at), ...extra, ...context.messages.slice(at)];
  const settings = deps.modelBudget?.settings ?? roleWindowSettings(undefined, 'narrator');
  const estimate = deps.modelBudget?.estimateInputTokens ?? chars;
  const window = Math.min(clampBudget(settings).effectiveWindow, budgetChars ?? Infinity);
  const size = () => estimate(messages.map(({ text }) => text).join(''));
  const inspector = { ...context.inspector };
  let removedTurns = 0;
  if (size() > window) {
    // A continuation can grow past the original context cap. Keep the frozen briefing and
    // its complete excerpts intact. Shed oldest dialogue, then trim only playable turns.
    const historyAt = messages.findIndex((item) => item.kind === 'turn');
    let beforeState = messages.findIndex((item) => item.kind === 'injection' && item.label === 'state');
    while (historyAt >= 0 && beforeState > historyAt && size() > window) {
      let n = 1;
      while (historyAt + n < beforeState) {
        const item = messages[historyAt + n];
        if (item?.kind === 'turn' && item.role === 'user') break;
        n++;
      }
      messages.splice(historyAt, n);
      beforeState -= n;
      removedTurns++;
    }
    const current = messages.slice(beforeState >= 0 ? beforeState : 0).find((item) => item.kind === 'turn' && item.role === 'user' && item !== prompt);
    for (const item of [current, answer]) {
      if (!item || size() <= window) continue;
      const index = messages.indexOf(item);
      const points = [...item.text];
      let low = 0, high = points.length;
      const take = (n: number) => (item === answer ? points.slice(points.length - n) : points.slice(0, n)).join('');
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        messages[index] = { ...item, text: take(mid) };
        if (size() <= window) low = mid; else high = mid - 1;
      }
      messages[index] = { ...item, text: take(low) };
    }
    if (size() > window) throw new BudgetFloorError('frozen_continuation', 'D', size());
    addUncertainty(inspector, { code: 'input_clipped', detail: '为在所选模型窗口内续写，缩减了原输入或历史用量，冻结简报保持不变。' });
  }
  if (removedTurns) {
    for (const [index, item] of messages.entries()) if (item.kind === 'turn' && item.cacheBreakpoint) {
      messages[index] = { kind: 'turn', role: item.role, text: item.text, ...(item.nodeId ? { nodeId: item.nodeId } : {}) };
    }
    const first = messages.find((item): item is Extract<CanonicalMessage, { kind: 'turn' }> => item.kind === 'turn');
    const rawTurns = Math.max(0, inspector.history.rawTurns - removedTurns);
    inspector.history = { ...inspector.history, rawTurns, windowStart: rawTurns ? first?.nodeId ?? null : null };
    inspector.cache = { ...inspector.cache, breakpoints: inspector.cache.breakpoints.filter((key) => !key.startsWith('history@')) };
  }
  const contextHash = hashContext(messages);
  const D = messages.filter((item) => item.kind === 'turn' || (item.kind === 'injection' && item.depth === 0))
    .reduce((n, { text }) => n + chars(text), 0);
  const { A, B, C } = inspector.budget;
  const budget: InspectorSnapshot['budget'] = { A, B, C, total: A[0] + B[0] + C[0] + D, D: [D, D] };
  return { messages, contextHash, inspector: { ...inspector, budget, contextHash } };
}

export interface FrontLayoutInput {
  brief: NarratorBrief;
  prefix: FixedPrefix;
  activation: Omit<ActivationResult, 'ranked'> & { ranked: readonly { id: string }[] };
  /** Use beginning-of-turn unlocks even if this turn's ruling has already written a flag. */
  visibility: ReadSnapshot;
  uncertainties: Uncertainty[];
}

/** No private capability and no recall here: the frozen brief is the only dynamic evidence the main writer can select. */
export function assembleFrontLayout(req: ContextRequest, snap: ReadSnapshot, deps: ContextDeps, front: FrontLayoutInput): AssembledContext {
  const times = new Timings(deps.measure);
  const finish = times.start('total');
  const { brief, prefix, activation, visibility } = front;
  const { lore: view, cleaner } = deps;
  const { player, scene } = snap.state;
  const settings = deps.modelBudget?.settings ?? roleWindowSettings(undefined, 'narrator');
  const estimate = deps.modelBudget?.estimateInputTokens ?? chars;
  const { effectiveWindow } = clampBudget(settings);
  const limit = Math.min(effectiveWindow, req.budgetChars ?? effectiveWindow);
  const notes = [...front.uncertainties];
  const note = (value: Uncertainty) => { notes.push(value); };
  const placed = new Map<string, { chars: number; slot: SlotId }>(prefix.stableLore);
  const present = new Set(sceneActors(visibility, view));
  const clean = (text: string, depth = 0) => cleaner.prompt(text, depth);
  const location = scene.locationId ? view.get(scene.locationId)?.title : undefined;
  const state = injection('state', clean('【当前状态，以此为准】' + calendarStamp(snap) + '；地点' + (location ?? '未定地点')
    + '；玩家道果：' + (snap.playerName ?? '玩家') + '／' + realmName(player.realm, player.realmPhase)
    + '／道心' + player.mood + '／执念「' + player.obsession + '」。\n'
    + brief.news.map(({ text }) => '已到达传闻：' + text + '\n').join('')
    + brief.recall.map(({ text }) => '记忆回溯：' + text + '\n').join(''), 1));
  const cast = assertPurity({ role: 'narrator', scope: { kind: 'scene', id: prefix.scope }, grants: { entity: present },
    parts: brief.cast.map((actor) => ({ projection: 'turn_brief_including_hint', refs: [{ kind: 'entity', id: actor.npcId }], actor })) },
  { onViolation: note });
  const tail = injection('tail', clean(['【尾置指令】',
    brief.verdict?.guidance ? '天道接梗：' + brief.verdict.guidance : '',
    visibility.state.scene.locationId !== scene.locationId ? '地点已有裁定移转。以下氛围与人物意图属于移转前场景，不让原地人物自动跟随。' : '',
    brief.ambience ? '此地此景：' + JSON.stringify(brief.ambience) : '',
    ...cast.map(({ actor }) => '在场人物意图：' + JSON.stringify(actor)),
    ...brief.arcClues.map(({ clue }) => '未明线索：' + clue), PROFILES.narrator.instruction,
  ].filter(Boolean).join('\n')));
  const hint = brief.hint ? hintMessage(brief.hint) : undefined;
  const fixed = prefix.Z1.text + prefix.Z2.text + state.text + tail.text + (hint?.text ?? '');
  const fixedCost = estimate(fixed);
  if (fixedCost > limit) throw new BudgetFloorError('front_required', 'A', chars(fixed));
  const original = clean(currentInput(req, snap));
  let input = original;
  if (estimate(fixed + input) > limit) {
    const points = [...input];
    let least = 0, most = points.length;
    while (least < most) {
      const mid = Math.ceil((least + most) / 2);
      if (estimate(fixed + points.slice(0, mid).join('')) <= limit) least = mid; else most = mid - 1;
    }
    if (!least && points.length) throw new BudgetFloorError('user', 'D', 1);
    input = points.slice(0, least).join('');
    note({ code: 'input_clipped', detail: '本轮输入超过所选模型的可用窗口。' });
  }
  const fixedUsed = estimate(fixed + input);
  const clamped = clampBudget({ ...settings, fixedUsed });
  if (clamped.clampedTo !== undefined) note({ code: 'window_clamped_by_model', detail: '所选模型窗口小于设定，已按模型实际窗口缩减。' });

  const ranked = [...brief.lore].sort((a, b) => b.relevance - a.relevance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const loreGrants = new Set(activation.ranked.map(({ id }) => id));
  const unlocked = new Set(ranked.filter(({ id }) => loreGrants.has(id) && view.secretUnlocked(id, visibility, 'narrator')).map(({ id }) => id));
  const excerpts: CanonicalMessage[] = [];
  const excluded: string[] = [];
  let loreCost = 0;
  for (const { id } of ranked) {
    const previous = placed.get(id);
    // Constant laws stay byte-identical in Z1. If a relevant constant has a newly opened inner part,
    // only that part goes into the dynamic tail, not a second copy of its public body.
    if (previous && (previous.slot !== 'A' || !unlocked.has(id))) continue;
    if (!loreGrants.has(id)) {
      assertPurity({ role: 'narrator', scope: { kind: 'scene', id: prefix.scope }, grants: { lore: loreGrants },
        parts: [{ projection: 'selected_public_and_unlocked', refs: [loreRef(id)] }] }, { onViolation: note });
      continue;
    }
    if (excluded.length) { excluded.push(id); continue; }
    const entry = view.get(id);
    const body = previous ? '' : view.publicBody(id);
    if (!entry || body === undefined) continue;
    const secret = unlocked.has(id) ? view.unlockedSecret(id, visibility, 'narrator') : undefined;
    if (previous && !secret) continue;
    const [piece] = assertPurity({ role: 'narrator', scope: { kind: 'scene', id: prefix.scope }, grants: { lore: loreGrants, unlocked },
      parts: [{ projection: 'selected_public_and_unlocked', refs: previous ? [loreRef(id, 'unlocked')]
        : secret ? [loreRef(id), loreRef(id, 'unlocked')] : [loreRef(id)],
        text: clean('【' + entry.title + '】\n' + body + (secret ? '\n已解锁里层：' + secret : ''), 1) }] }, { onViolation: note });
    if (!piece) continue;
    const cost = estimate(piece.text);
    if (loreCost + cost > Math.min(clamped.effectiveFocus, limit - fixedUsed)) { excluded.push(id); continue; }
    loreCost += cost;
    excerpts.push(injection('lore', piece.text));
    placed.set(id, { chars: chars(piece.text), slot: 'C' });
  }
  if (excluded.length) note({ code: 'focus_clamped', detail: '选中的词条超出聚焦预算，余下词条未发送。', refs: excluded.slice(0, 20) });

  const historyPlan = planHistory(PROFILES.narrator, activePath(snap));
  let stableEnd = historyPlan.turns.findIndex(({ key }) => key === historyPlan.stableKey);
  if (stableEnd >= 0) {
    const anchor = historyPlan.turns.slice(0, stableEnd + 1);
    let atAnchor = anchor.reduce((n, turn) => n + turn.nodes.length, 0);
    for (const [i, turn] of anchor.entries()) for (const node of turn.nodes) {
      const depthAtAnchor = atAnchor--;
      const mightSummarize = node.summary !== null && (i >= anchor.length - historyPlan.floor || depthAtAnchor <= 12);
      const text = node.summary && !mightSummarize ? '（楼层摘要）' + node.summary : node.contentCanon;
      if (mightSummarize || cleaner.promptStable?.(text, depthAtAnchor) === false) stableEnd = Math.min(stableEnd, i - 1);
    }
  }
  const history: CanonicalMessage[][] = [];
  let historyCost = 0;
  let depth = 0;
  let bp3: string | undefined;
  for (let i = historyPlan.turns.length - 1; i >= 0; i--) {
    const turn = historyPlan.turns[i]!;
    const lines = turn.nodes.map((node, index): CanonicalMessage => {
      const distance = depth + turn.nodes.length - index;
      const summarize = i < historyPlan.turns.length - historyPlan.floor && distance > 12 && !!node.summary;
      const text = summarize ? '（楼层摘要）' + node.summary : node.contentCanon;
      return { kind: 'turn', role: node.role === 'user' ? 'user' : 'assistant', nodeId: node.id, text: clean(text, distance) };
    });
    const cost = lines.reduce((sum, item) => sum + estimate(item.text), 0);
    if (fixedUsed + loreCost + historyCost + cost > limit) break;
    if (i === stableEnd) {
      const last = lines.at(-1) as Extract<CanonicalMessage, { kind: 'turn' }> | undefined;
      if (last) { last.cacheBreakpoint = true; bp3 = last.nodeId; }
    }
    history.unshift(lines);
    historyCost += cost;
    depth += lines.length;
  }
  const past = history.flat();
  const current: CanonicalMessage = { kind: 'turn', role: 'user', text: input,
    ...(snap.currentUserNodeId ? { nodeId: snap.currentUserNodeId } : {}) };
  const { turnId, currentUserNodeId, verdict } = snap;
  const dynamic = assertPurity({ role: 'narrator', scope: { kind: 'scene', id: prefix.scope },
    grants: {}, parts: [
      { projection: 'history', refs: [], messages: past },
      { projection: 'turn_brief_including_hint', refs: [], messages: [state, tail, ...(hint ? [hint] : [])] },
      { projection: 'input', refs: [], messages: [current] },
    ] }, { onViolation: note });
  const allowed = new Set(dynamic.flatMap(({ messages }) => messages));
  const messages = [...prefix.messages, ...past.filter((item) => allowed.has(item)), ...(allowed.has(state) ? [state] : []), ...excerpts,
    ...(allowed.has(current) ? [current] : []), ...(allowed.has(tail) ? [tail] : []), ...(hint && allowed.has(hint) ? [hint] : [])];
  view.assertRevision();
  const contextHash = times.run('hash', () => hashContext(messages));
  const size = (xs: readonly CanonicalMessage[]) => xs.reduce((n, x) => n + chars(x.text), 0);
  const c = chars(state.text) + size(excerpts);
  const d = size([current, ...past, tail, ...(hint ? [hint] : [])]);
  const a = chars(prefix.Z1.text), b = chars(prefix.Z2.text);
  const candidates = new Map(activation.candidates.map(({ id, tier, score, hits, gates, recursionDepth, reason }) =>
    [id, { id, tier, score, hits, gates, recursionDepth, ...(reason ? { reason } : {}) }] as const));
  const excludedIds = new Set(excluded);
  const inspector: InspectorSnapshot = {
    turnId: turnId ?? currentUserNodeId ?? req.headNodeId, profile: req.profile, seed: req.seed, contextHash, loreRevision: view.revision,
    budget: { total: a + b + c + d, A: [a, a], B: [b, b], C: [c, c], D: [d, d] },
    context: { ...clamped, windowTokens: settings.windowTokens, focusTokens: settings.focusTokens, maxOutputTokens: settings.maxOutputTokens, fixedUsed },
    timingsMs: times.values, candidates: [...new Set([...candidates.keys(), ...placed.keys()])].map((id) => {
      const placement = placed.get(id);
      const candidate = candidates.get(id) ?? { id, tier: 0 as const };
      return { ...candidate, ...(placement ? { placed: { ...placement, granularity: 3 } } : { reason: excludedIds.has(id)
        ? 'focus_clamped' : 'reason' in candidate && candidate.reason ? candidate.reason : 'not_selected' }) };
    }),
    groups: activation.groups, indexLine: {}, vector: activation.vector,
    history: { rawTurns: history.length, windowStart: (past[0] as Extract<CanonicalMessage, { kind: 'turn' }> | undefined)?.nodeId ?? null, summariesUsed: [] },
    cache: { breakpoints: ['Z1', 'Z2', ...(bp3 ? ['history@' + bp3] : [])], stableHash: prefix.stableHash },
    input: { originalChars: chars(original), usedChars: chars(input) },
    ...(verdict ? { verdict: { id: verdict.id, verdict: verdict.verdict, intent: verdict.intent } } : {}),
  };
  if (activation.vector !== 'ok') note({ code: ({ disabled: 'vector_not_configured', timeout: 'vector_timeout', unavailable: 'vector_unavailable' } as const)[activation.vector],
    detail: '本轮未使用向量结果，继续使用其他检索证据。' });
  for (const item of notes) addUncertainty(inspector, item);
  finish();
  return { messages, contextHash, inspector };
}
