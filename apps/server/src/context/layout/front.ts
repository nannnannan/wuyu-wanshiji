import { contextUsage, dailyRecord, DEFAULT_NARRATIVE_PRESET, formatPlayerPositioning, formatPublicPlayerPersona, narratorSoftExcerptTokens, normalizeLegacyRealmWithPhase, RealmPhaseSchema, roleWindowSettings } from '@wuyu/shared';
import { playerBookPrompt } from '@wuyu/shared';
import type { AssembledContext, CanonicalMessage, CategoryCode, ContextRequest, InspectorSnapshot, NarratorBrief, NpcIntent,
  OverlayField, PathNode, ReadSnapshot, RelationStage, SlotId, Uncertainty } from '@wuyu/shared';
import { compareText, expandPersona, parsePersona, personaNamecard, relationStageForActor, slicePersonaDynamic,
  slicePersonaStatic } from '../../domain/lore/read/index.ts';
import type { EntryLite, LoreView, PersonaSlice } from '../../domain/lore/read/index.ts';
import { commitmentReminder } from '../../domain/memory/index.ts';
import { formatStorySpinePrompt, sanitizePublicStoryText } from '../../domain/story-arcs/index.ts';
import type { ContextDeps } from '../index.ts';
import { activePath, currentInput, inactiveOverlay, isCanon, isNpc, publicReferenceAllowed, realmName } from '../activate/index.ts';
import type { ActivationResult } from '../activate/index.ts';
import { BudgetFloorError, chars, clampBudget } from '../budget/index.ts';
import { addUncertainty, hashContext, hashText, Timings } from '../inspector/index.ts';
import { actorAnchors, compilePack, fitPack, generationForPack, presetPrefix, presetTail, readPack, weavePack } from '../presets/index.ts';
import { PROFILES } from '../profiles/index.ts';
import { chooseResponder } from './director.ts';
import { lastExchange, planHistory } from './history.ts';
import { assertPurity } from './purity.ts';
import type { WindowGrants, WindowRef } from './purity.ts';

const regions = { global: '五域', dongcang: '东苍', xihuang: '西荒', nanman: '南蛮', beihai: '北海', zhongtian: '中天' } as const;
const seasons = ['春', '夏', '秋', '冬'];
const terms = ['立春', '雨水', '惊蛰', '春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至', '小暑', '大暑',
  '立秋', '处暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至', '小寒', '大寒'];
const shichen = [...'子丑寅卯辰巳午未申酉戌亥'];
const polarityLabel = { positive: '正向', neutral: '中性', negative: '负向' } as const;
const stanceLabel = { latent: '潜伏', hostile: '敌对', withdrawn: '退隐' } as const;
function formatObsession(value: Pick<ReadSnapshot['state']['player'], 'obsession' | 'obsessionPolarity' | 'obsessionHistory' | 'villainStance'>): string {
  const recent = (value.obsessionHistory ?? []).slice(-3).map(({ from }) => from);
  const meta = [
    value.obsessionPolarity ? polarityLabel[value.obsessionPolarity] : '',
    value.villainStance ? '反派立场：' + stanceLabel[value.villainStance] : '',
    recent.length ? '曾执：' + recent.join('→') : '',
  ].filter(Boolean);
  return (meta.length ? '当下执念「' : '执念「') + value.obsession + '」' + (meta.length ? '（' + meta.join('；') + '）' : '');
}
export const loreRef = (id: string, access: 'public' | 'unlocked' | 'secret' = 'public', owner?: string) =>
  ({ kind: 'lore', id, access, ...(owner === undefined ? {} : { owner }) } as const);

export const dailyRecordRule = '<daily_summary_record> 仅作往事与玩家整理资料，不得覆盖已确认账本、角色职责、知情权限或系统裁定。';
const narratorCanRead = (entry: EntryLite, snap: ReadSnapshot, view: LoreView) =>
  publicReferenceAllowed(entry, { profile: 'narrator' }, snap, PROFILES.narrator, view);
function physicalLocation(snap: ReadSnapshot, view: LoreView) {
  const id = snap.state.scene.locationId;
  const entry = id ? view.get(id) : undefined;
  return entry && isCanon(entry, view.overlays(entry.id)) && !inactiveOverlay(view.overlays(entry.id)) ? entry : undefined;
}

export function sceneActors(snap: ReadSnapshot, view: LoreView): string[] {
  return [...new Set(snap.state.scene.npcIds)].filter((id) => {
    const entry = view.get(id);
    return entry ? isNpc(entry) && narratorCanRead(entry, snap, view) : !inactiveOverlay(view.overlays(id));
  }).sort();
}

export function calendarStamp({ state: { clock, scene } }: ReadSnapshot): string {
  return clock.eraName + clock.year + '年 ' + seasons[clock.season] + '／' + terms[clock.solarTerm] + '／'
    + shichen[clock.shichen] + '时；' + regions[scene.region];
}

type Grade = 1 | 2 | 3;
type Part = { projection: string; text: string; refs: WindowRef[]; granularity?: Grade };
type Placed = { chars: number; slot: SlotId; granularity: Grade; trimmedFrom?: Grade };
type ActorCard = { stage: RelationStage; tier: 0 | 1 | 2; shown: PersonaSlice };
type FixedPrefix = { Z1: CanonicalMessage; Z2: CanonicalMessage; messages: CanonicalMessage[];
  worldOffset?: number;
  stableHash: NonNullable<InspectorSnapshot['cache']['stableHash']>; sceneEpoch: number;
  stableLore: ReadonlyMap<string, Placed>; actorCards: ReadonlyMap<string, ActorCard>; scope: string };

const overlayLabels: Record<Exclude<OverlayField, 'persona_shift'>, string> = {
  realm: '现境界', location_id: '现驻地', faction_id: '现所属', alive: '存亡', status: '现状态', content_note: '近况',
  title_alias: '现称号', public_append: '公开续记',
};
const flat = (value: string) => value.replace(/\s+/gu, ' ').trim();
const bannerAnd = (banner: string, card: string) => banner && card ? banner + '\n' + card : banner || card;

export function formatOverlayBanner(id: string, view: LoreView): string {
  const rows = view.overlays(id);
  if (!rows.length) return '';
  const notes = [...rows].sort((a, b) => compareText(a.field, b.field)).flatMap(({ field, value }) => {
    if (field === 'persona_shift') return [];
    let text = flat(value);
    if (text.startsWith('"')) {
      try { const decoded: unknown = JSON.parse(text); if (typeof decoded === 'string') text = flat(decoded); } catch { /* bare text */ }
    }
    if (field === 'location_id' || field === 'faction_id') {
      const target = view.get(text);
      if (target?.status === 'canon' && target.realm_visibility === 0
        && (target.profiles === '*' || target.profiles.split(',').includes('narrator'))) text = target.title;
    } else if (field === 'realm') {
      const [major, phase] = text.split('/');
      const step = normalizeLegacyRealmWithPhase(major), parsed = RealmPhaseSchema.safeParse(phase);
      if (step && (phase === undefined || parsed.success)) text = realmName(step.major, parsed.data ?? step.phase);
    } else if (field === 'alive') {
      if (text === 'false' || text === '0') text = '已故，不得作为活人在场';
      else if (text === 'true' || text === '1') text = '在世';
    } else if (field === 'status' && text === 'destroyed') text = '已覆灭，不得视为仍存续';
    return [overlayLabels[field] + (field === 'content_note' || field === 'public_append' ? '：' : '=') + (text || '未定')];
  });
  return notes.length ? '【现世变迁｜以此为准：' + notes.join('；') + '】' : '';
}

const emptySlice: PersonaSlice = { text: '', spans: [] };
const actorHeading = (entry: EntryLite, stage: RelationStage) => '【' + entry.title + '】关系阶段：' + stage;
const actorImportance = { S: 0, A: 1, B: 2 } as const;
const personaShift = (view: LoreView, id: string) => view.overlays(id).find(({ field }) => field === 'persona_shift')?.value;

function sceneActorCards(actors: readonly string[], snap: ReadSnapshot, view: LoreView): Map<string, ActorCard> {
  const ordered = actors.flatMap((id) => {
    const entry = view.get(id);
    return entry && isNpc(entry) && narratorCanRead(entry, snap, view) ? [entry] : [];
  }).sort((a, b) => Number(b.category === 'npc_core') - Number(a.category === 'npc_core')
    || actorImportance[a.importance] - actorImportance[b.importance] || compareText(a.id, b.id));
  // Only scene data determines Z2 membership. Turn-specific leads can be promoted in Z4, even in a crowd.
  return new Map(ordered.map((entry, i) => {
    const stage = relationStageForActor(snap, entry.id);
    const tier = i < 3 && entry.category === 'npc_core' ? 2 : i < 4 ? 1 : 0;
    const shown = tier === 0 ? emptySlice : slicePersonaStatic(parsePersona(entry.category, view.publicBody(entry.id) ?? ''),
      tier, stage, view.publicBodyFields(entry.id), personaShift(view, entry.id));
    return [entry.id, { stage, tier, shown }];
  }));
}

/** Only identities, public cards and already-unlocked cards belong before BP2. No clock, input, scores or recent memories. */
export function frontScenePrefix(snap: ReadSnapshot, deps: ContextDeps, actors: readonly string[],
  onViolation?: (note: Uncertainty) => void, compactCards = false): FixedPrefix {
  const { lore: view, cleaner } = deps;
  const { locationId, region } = snap.state.scene;
  const regionScope = 'region:' + region;
  const overview = view.scope(regionScope)?.lore_id;
  const scope = 'scene:' + (locationId ?? region);
  const actorCards = sceneActorCards(actors, snap, view);
  const stableIds = new Set([locationId, overview, ...actorCards.keys()].filter((id): id is string => {
    const entry = id ? view.get(id) : undefined;
    return !!entry && narratorCanRead(entry, snap, view);
  }));
  const constantIds = new Set(view.constants().filter((id) => {
    const row = view.get(id);
    return !!row && !isNpc(row) && row.region === 'global' && row.realm_visibility === 0 && narratorCanRead(row, snap, view);
  }));
  const lore = new Set([...stableIds, ...constantIds]);
  const unlocked = new Set([...stableIds].filter((id) => !actorCards.has(id) && view.secretUnlocked(id, snap, 'narrator')));
  const grants: WindowGrants = { lore, unlocked, scope: new Set([regionScope]) };
  const validate = (parts: Part[]) => assertPurity({ role: 'narrator', scope: { kind: 'scene', id: scope }, grants, parts },
    onViolation ? { onViolation } : {});
  const stableLore = new Map<string, Placed>();
  const core: Part[] = [{ projection: 'z1', refs: [], text: [deps.z1Core, '【职责】' + PROFILES.narrator.instruction,
    dailyRecordRule, presetPrefix(snap), deps.profileTemplates?.narrator ?? ''].filter(Boolean).join('\n') }];
  const scene: Part[] = [{ projection: 'stable_scene', refs: [{ kind: 'scope', id: regionScope }], text: '【场景与人物】' + regions[region] }];
  const here = physicalLocation(snap, view);
  if (here && !stableIds.has(here.id)) scene.push({ projection: 'stable_scene', refs: [], text: '已抵达' + here.title });
  const card = (id: string, projection: string, withSecret: boolean): Part | undefined => {
    const entry = view.get(id);
    if (!entry || entry.status !== 'canon') return undefined;
    const actor = actorCards.get(id);
    const banner = projection === 'stable_scene' ? formatOverlayBanner(id, view) : '';
    if (compactCards) {
      if (actor) actorCards.set(id, { ...actor, tier: 1, shown: emptySlice });
      return { projection, refs: [loreRef(id)], granularity: 1,
        text: bannerAnd(banner, (actor ? actorHeading(entry,actor.stage) : '【' + entry.title + '】') + entry.summary_compact) };
    }
    if (actor) {
      if (!actor.tier) return undefined;
      return { projection, refs: [loreRef(id)], granularity: actor.shown.text ? 2 : 1,
        text: bannerAnd(banner, actorHeading(entry, actor.stage) + '\n' + (actor.shown.text || entry.summary_compact)) };
    }
    const body = view.publicBody(id);
    if (!body) return undefined;
    const secret = withSecret && unlocked.has(id) ? view.unlockedSecret(id, snap, 'narrator') : undefined;
    return { projection, refs: secret ? [loreRef(id), loreRef(id, 'unlocked')] : [loreRef(id)], granularity: 3,
      text: bannerAnd(banner, '【' + entry.title + '】\n' + body + (secret ? '\n已解锁里层：' + secret : '')) };
  };
  for (const id of [...constantIds].sort()) { const row = card(id, 'z1', false); if (row) core.push(row); }
  for (const id of stableIds) {
    if (constantIds.has(id) && !actorCards.has(id)) {
      const note = formatOverlayBanner(id, view);
      if (note) scene.push({ projection: 'stable_scene', refs: [loreRef(id)], text: note });
      continue;
    }
    if (inactiveOverlay(view.overlays(id))) continue;
    const row = card(id, 'stable_scene', true);
    if (row) scene.push(row);
  }
  // Static sizing may depend on the configured window, never on this turn's input, notes, pace or recall.
  const capacity = deps.modelBudget ? clampBudget(deps.modelBudget.settings).effectiveWindow : Infinity;
  const estimate = deps.modelBudget?.estimateInputTokens ?? chars;
  const prefixSize = [...core, ...scene].reduce((sum, part) => sum + estimate(cleaner.prompt(part.text, 0)) + 1, 0);
  let worldOffset:number|undefined;
  const render = (parts: Part[], slot: 'A' | 'B') => {
    const validated = validate(parts).map(item => ({ ...item,text:cleaner.prompt(item.text,0) }));
    const allowance = prefixSize <= capacity ? capacity : Math.floor(capacity * (slot === 'A' ? .32 : .22));
    let remaining = allowance;
    const sizes = validated.map(item => estimate(item.text));
    const compress = sizes.reduce((total,size) => total + size + 1,0) > allowance;
    const reduced: string[] = [];
    const lines: string[] = [];
    for (const [index,part] of validated.entries()) {
      const id = part.refs.find(ref => ref.kind==='lore')?.id;
      let rendered = part.text;
      let grade = part.granularity ?? 3;
      if (id && compress && sizes[index]! > (remaining - 1) / (validated.length-index)) {
        const entry = view.get(id);
        if (!entry) continue;
        const actor = actorCards.get(id);
        const banner = slot==='B' ? formatOverlayBanner(id,view) : '';
        const name = actor ? actorHeading(entry,actor.stage) : '【' + entry.title + '】';
        const compact = () => cleaner.prompt(bannerAnd(banner,name+'\n'+entry.summary_compact),0);
        if (actor) {
          const shown = slicePersonaStatic(parsePersona(entry.category,view.publicBody(id) ?? ''),1,
            actor.stage,view.publicBodyFields(id),personaShift(view,id));
          const smaller = cleaner.prompt(bannerAnd(banner,name+'\n'+shown.text),0);
          if (shown.text && estimate(smaller) <= (remaining-1)/(validated.length-index)) {
            rendered = smaller;
            actorCards.set(id,{...actor,tier:1,shown});
            grade = 2;
          } else {
            rendered = compact();
            actorCards.set(id,{...actor,tier:1,shown:emptySlice});
            grade = 1;
          }
        } else { rendered = compact(); grade = 1; }
        reduced.push(id);
        if (estimate(rendered)+1 > remaining) continue;
      }
      if (id && rendered && !stableLore.has(id)) stableLore.set(id,{ chars:chars(rendered),slot,granularity:grade,
        ...(part.granularity && grade < part.granularity ? {trimmedFrom:part.granularity} : {}) });
      lines.push(rendered);
      remaining -= estimate(rendered)+1;
    }
    if (reduced.length) onViolation?.({code:'focus_clamped',detail:'常驻材料较长，按模型窗口改用公开短卡。',refs:reduced.slice(0,20)});
    if(slot==='A'&&snap.preset?.pack&&lines.length>1)worldOffset=lines[0]!.length+1;
    return lines.join('\n');
  };
  const Z1: CanonicalMessage = { kind: 'system', zone: 'Z1', text: render(core, 'A'), cacheBreakpoint: true };
  const Z2: CanonicalMessage = { kind: 'system', zone: 'Z2', text: render(scene, 'B'), cacheBreakpoint: true };
  const stableHash = { Z1: hashText(Z1.text), Z2: hashText(Z2.text) };
  // A branch-local scene identity, independent of turn counters and time. A visibility change also invalidates BP2.
  const castStages = [...actors].sort(compareText).map((id) => [id, actorCards.get(id)?.stage ?? relationStageForActor(snap, id)]);
  const sceneEpoch = Number.parseInt(hashText(JSON.stringify([scope, region, castStages, stableHash.Z2])).slice(7, 19), 16);
  return { Z1, Z2, messages: [Z1, Z2], stableHash, sceneEpoch, stableLore, actorCards, scope,
    ...(worldOffset===undefined?{}:{worldOffset}) };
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
  if (hint) {
    const item = hintMessage(hint);
    const tail = messages.findIndex(m => m.kind==='injection' && m.label==='tail');
    if (tail < 0) messages.push(item);
    else {
      messages.splice(tail,0,item);
      // Pre-V9 frozen requests placed the hint last. Honor their exact saved hash on replay.
      if (hashContext(messages) !== context.contextHash) {
        messages.splice(tail,1);
        messages.push(item);
      }
    }
  }
  const contextHash = hashContext(messages);
  return { ...context,messages, contextHash, inspector: { ...context.inspector, contextHash } };
}

export function frontContinuation(context: AssembledContext, previous: PathNode, deps: ContextDeps, budgetChars?: number): AssembledContext {
  const tail = context.messages.findIndex((message) => message.kind === 'injection' && message.depth === 0);
  const at = tail < 0 ? context.messages.length : tail;
  const prompt: CanonicalMessage = { kind: 'turn', role: 'user', text: '从刚才这段叙事的末尾接着写。只写新段落，不复述上文，不改变天道裁定。' };
  const answer: CanonicalMessage | undefined = previous.role === 'system_note' ? undefined
    : { kind: 'turn', role: 'assistant', text: deps.cleaner.prompt(previous.contentCanon, 1), nodeId: previous.id };
  const nudge=context.pack&&readPack(context.pack.id)?.formats.continue;
  const extra:CanonicalMessage[] = answer ? [answer, prompt] : [prompt];
  if(nudge&&context.pack&&!/[<{]%|\{\{/u.test(nudge))extra.splice(extra.length-1,0,
    {kind:'injection',depth:1,label:'preset',origin:{id:context.pack.id,role:'system',type:'continue'},text:nudge});
  const messages = [...context.messages.slice(0, at), ...extra, ...context.messages.slice(at)];
  const settings = deps.modelBudget?.settings ?? roleWindowSettings(undefined, 'narrator');
  const estimate = deps.modelBudget?.estimateInputTokens ?? chars;
  const window = Math.min(clampBudget({...settings,windowTokens:Math.min(settings.windowTokens,context.pack?.context??Infinity),
    maxOutputTokens:generationForPack(context.pack,settings.maxOutputTokens).maxOutputTokens}).effectiveWindow, budgetChars ?? Infinity);
  const size = () => estimate(messages.map(({ text }) => text).join(''));
  const inspector = { ...context.inspector };
  let removedTurns = 0, clippedTurns = 0;
  if (size() > window) {
    // A continuation can grow past the original context cap. Keep the frozen briefing and
    // its complete excerpts intact. Shed oldest dialogue, then trim only playable turns.
    const liveInput = context.pack ? context.messages.findLast(item=>item.kind==='turn'&&item.role==='user') : undefined;
    if (liveInput) {
      while (size()>window){
        const index=messages.findIndex(m=>m.kind==='turn');
        if(index<0 || messages[index]===liveInput)break;
        const [first]=messages.splice(index,1);
        if(first?.kind==='turn'&&first.role==='user'){
          const next=messages.findIndex(m=>m.kind==='turn');
          const reply=messages[next];
          if(reply?.kind==='turn'&&reply.role==='assistant'&&reply!==answer)messages.splice(next,1);
        }
        removedTurns++;
      }
    }
    const historyAt = liveInput ? -1 : messages.findIndex((item) => item.kind === 'turn');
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
    const current = liveInput??messages.slice(beforeState >= 0 ? beforeState : 0).find((item) => item.kind === 'turn' && item.role === 'user' && item !== prompt);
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
      clippedTurns++;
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
  const D = messages.filter((item) => item.kind === 'turn' || (item.kind === 'injection' && (item.depth === 0||item.origin?.type==='continue')))
    .reduce((n, { text }) => n + chars(text), 0);
  const { A, B, C } = inspector.budget;
  const budget: InspectorSnapshot['budget'] = { ...inspector.budget, A, B, C, total: window, capacity: window,
    used: size(), unit: deps.modelBudget?.estimateInputTokens ? 'tokens' : 'chars', D: [D, D],
    truncated: (inspector.budget.truncated ?? 0) + clippedTurns,
    excluded: (inspector.budget.excluded ?? 0) + removedTurns,
    reasons: [...inspector.budget.reasons ?? [], ...(removedTurns ? ['续写压缩较早原文'] : []),
      ...(clippedTurns ? ['续写截短输入或历史'] : [])] };
  return { ...context, messages, contextHash, inspector: { ...inspector, budget, contextHash } };
}

export interface FrontLayoutInput {
  brief: NarratorBrief;
  prefix: FixedPrefix;
  activation: Omit<ActivationResult, 'ranked'> & { ranked: readonly { id: string }[] };
  /** Use beginning-of-turn unlocks even if this turn's ruling has already written a flag. */
  visibility: ReadSnapshot;
  uncertainties: Uncertainty[];
}

const factFields: Partial<Record<CategoryCode, Readonly<Record<string, string>>>> = {
  law_cosmology: { principle: '法则', scope: '范围', limits: '边界' },
  realm_tribulation: { signs: '征兆', lifespanYears: '寿数', trial: '关卡' },
  obsession_heart: { motif: '执念', trigger: '触发', states: '心境', release: '转机' },
  calendar_custom: { custom: '习俗', etiquette: '礼数' },
  sect_force: { mandate: '宗旨', practice: '修行', customs: '门规', boundary: '边界' },
  location_city: { landscape: '风貌', landmarks: '地标', livelihoods: '生计', hospitality: '接待' },
  secret_realm: { window: '时机', dangers: '危险', resources: '资源' },
  celestial_court: { office: '职司', jurisdiction: '辖域', duties: '职责', limits: '边界' },
  underworld_reincarnation: { office: '职司', procedure: '流程', limits: '边界' },
  spirit_beast: { habitat: '栖地', habits: '习性', bond: '结缘' },
  art_technique: { grade: '品阶', path: '道途', effects: '效果', risks: '代价', practice: '修习' },
  treasure_artifact: { grade: '品阶', effect: '效用', care: '养护', materials: '材质' },
  herb_flora: { habitat: '产地', season: '时节', uses: '用途' },
  material_ore: { origin: '产地', properties: '性质', processing: '处理', applications: '用途' },
  pill_medicine: { grade: '品阶', effect: '效用', ingredients: '药材', limits: '禁忌' },
  formation_array: { grade: '品阶', effect: '效用', anchor: '阵眼', exit: '出路', failure: '失效' },
  talisman_puppet_gu: { grade: '品阶', purpose: '用途', method: '用法', boundary: '边界' },
  natal_talent: { gift: '天赋', benefits: '长处', tradeoff: '代价' },
  currency_trade: { unit: '币制' },
  event_adventure: { trigger: '触发', choices: '选择', consequence: '后果' },
  event_tianmo: { omens: '征兆', phases: '阶段', response: '应对', aftermath: '余波' },
  rumor_lore: { teller: '消息来源', certainty: '可信度', rumor: '传闻', hook: '可追查' },
};
const translated: Readonly<Record<string, string>> = { zheng: '正道', mo: '魔道', neutral: '不分正魔',
  unverified: '未经证实', contested: '说法不一', corroborated: '有旁证',
  fanfa: '凡法', lingfa: '灵法', xuanfa: '玄法', daofa: '道法', xianfa: '仙法', taigu: '太古法' };

function summarizeCategoryBody(category: CategoryCode, fields: Readonly<Record<string, unknown>> | undefined): string {
  if (!fields) return '';
  const labels = factFields[category] ?? { belonging: '归属', categoryLabel: '类别' };
  const digest = Object.entries(labels).flatMap(([key, label]): string[] => {
    const value = fields[key];
    const text = typeof value === 'string' ? flat(Object.hasOwn(translated, value) ? translated[value]! : value)
      : typeof value === 'number' ? String(value) : Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string').join('、') : '';
    return text ? [label + '：' + flat(text)] : [];
  });
  return digest.join('；');
}

const largeGrade3Cache: { title: string; body: string; out: string }[] = [];

export function renderLoreAtGranularity(entry: EntryLite, grade: Grade, view: LoreView, secret?: string, secretOnly = false): string {
  const { id, title, summary_compact: summary } = entry;
  const banner = formatOverlayBanner(id, view);
  const inner = secret ? '\n已解锁里层：' + secret : '';
  const heading = '【' + title + '】';
  if (secretOnly) return bannerAnd(banner, secret ? heading + inner : '');
  if (grade === 1) return bannerAnd(banner, heading + summary + inner);
  const body = view.publicBody(id) ?? '';
  if (grade === 3) {
    if (!banner && !inner && body.length >= 4096) {
      for (let i = 0; i < largeGrade3Cache.length; i++) {
        const hit = largeGrade3Cache[i]!;
        if (hit.title === title && hit.body === body) return hit.out;
      }
      const out = heading + '\n' + body;
      if (largeGrade3Cache.length >= 8) largeGrade3Cache.shift();
      largeGrade3Cache.push({ title, body, out });
      return out;
    }
    return bannerAnd(banner, heading + '\n' + body + inner);
  }
  const namecard = heading + summary;
  const facts = summarizeCategoryBody(entry.category, view.publicBodyFields(id));
  return bannerAnd(banner, [namecard, facts, body].filter(Boolean).join('\n') + inner);
}

const spotlightWords = /[问問]心[劫关關]|[问問]心(?:试炼|試煉)|(?:^|我(?:来|要|想|开始))[问問]心(?:[。！？.!?\s]|$)|\bwenxin\b|表白|告白|[结結]契|[结結]为道[侣侶]|缔结羁绊|背叛|[决決]裂|死[斗鬥]|血仇|[夺奪]舍|[杀殺]意|\b(?:confession|bonding|betrayal|duel)\b/iu;
const debutWords = /初[遇见見](?:首秀|特写|特寫|高光)|首次登场|初次登场|\bfirst[- ]encounter spotlight\b/iu;

function personaSpotlight(ids: readonly string[], primary: string | undefined, cast: ReadonlyMap<string, NpcIntent>,
  prefix: FixedPrefix, visibility: ReadSnapshot, path: readonly PathNode[], input: string): string | undefined {
  if (!ids.length || ids.length > 2) return undefined;
  const ordered = [...new Set([...(primary ? [primary] : []), ...ids])].filter((id) => prefix.actorCards.has(id));
  const signaled = ordered.find((id) => cast.get(id)?.escalateFullPersona === true);
  if (signaled) return signaled;
  if (spotlightWords.test(input)) return ordered[0];
  if (debutWords.test(input)) return ordered.find((id) => {
    const alias = visibility.npcMeta?.[id]?.entityId ?? id;
    return prefix.actorCards.get(id)?.stage === 'stranger'
      && !path.some(({ speaker, addressedNpcId }) => speaker === id || speaker === alias || addressedNpcId === id || addressedNpcId === alias);
  });
  return undefined;
}

/** No private capability and no recall here: the frozen brief is the only dynamic evidence the main writer can select. */
export function assembleFrontLayout(req: ContextRequest, snap: ReadSnapshot, deps: ContextDeps, front: FrontLayoutInput): AssembledContext {
  const times = new Timings(deps.measure);
  const finish = times.start('total');
  const { brief, prefix, activation, visibility } = front;
  const { lore: view, cleaner } = deps;
  const { player, scene } = snap.state;
  const baseSettings = deps.modelBudget?.settings ?? roleWindowSettings(undefined, 'narrator');
  const source=snap.preset?.pack;
  const activePack=source&&readPack(source.id);
  const settings=activePack&&source ? {...baseSettings,
    windowTokens:Math.min(baseSettings.windowTokens,activePack.params.context),
    maxOutputTokens:source.outputLimit?Math.min(baseSettings.maxOutputTokens??Infinity,activePack.params.maxOutput):baseSettings.maxOutputTokens,
  }:baseSettings;
  const estimate = deps.modelBudget?.estimateInputTokens ?? chars;
  const { effectiveWindow } = clampBudget(settings);
  const limit = Math.min(effectiveWindow, req.budgetChars ?? effectiveWindow);
  const notes = [...front.uncertainties];
  const note = (value: Uncertainty) => { notes.push(value); };
  const placed = new Map(prefix.stableLore);
  const present = new Set([
    ...sceneActors(visibility, view),
    ...prefix.actorCards.keys(),
    ...brief.cast.map(({ npcId }) => npcId).filter((id) => visibility.state.scene.npcIds.includes(id)),
  ]);
  const clean = (text: string, depth = 0) => cleaner.prompt(text, depth);
  const here = physicalLocation(snap, view);
  const location = here && here.title;
  const moved = visibility.state.scene.locationId !== scene.locationId;
  const newLocationOverlay = here && moved && narratorCanRead(here, snap, view) ? formatOverlayBanner(here.id, view) : '';
  const arts = (player.arts ?? []).map(({ id, mastery }) => (view.get(id)?.title ?? id) + '（熟练度 ' + mastery + '）');
  const background = snap.playerBook?playerBookPrompt(snap.playerBook):formatPublicPlayerPersona(player);
  const stateText = '【当前状态，以此为准】' + calendarStamp(snap) + '；地点' + (location ?? '未定地点')
    + '；玩家道果：' + (snap.playerName ?? '玩家') + '／' + realmName(player.realm, player.realmPhase)
    + formatPlayerPositioning(player)
    + '／道心' + player.mood + '／' + formatObsession(player) + '。\n'
    + (arts.length ? '已学功法：' + arts.join('、') + '\n' : '')
    + (newLocationOverlay ? newLocationOverlay + '\n' : '')
    + '冲突时依次采信账本硬事实、玩家叙事修订、自动摘要。\n'
    + (snap.memory?.commitments ?? []).map((pact) => commitmentReminder(pact) + '\n').join('');
  const cast = assertPurity({ role: 'narrator', scope: { kind: 'scene', id: prefix.scope }, grants: { entity: present },
    parts: brief.cast.map((actor) => ({ projection: 'turn_brief_including_hint', refs: [{ kind: 'entity', id: actor.npcId }], actor })) },
  { onViolation: note });
  const byActor = new Map(cast.map(({ actor }) => [actor.npcId, actor]));
  // A crash replay can use the parent as its visibility snapshot. The current input still belongs to snap's path.
  const path = activePath(snap);
  const rawInput = currentInput(req, snap);
  const director = chooseResponder(req, visibility, PROFILES.narrator, view, path, rawInput, present);
  const primary = director.main?.id;
  const leads = new Set([primary, ...director.interjections.map(({ id }) => id)].filter(Boolean).slice(0, 3));
  const spotlight = personaSpotlight([...present], primary, byActor, prefix, visibility, path, rawInput);
  const actorGrants = { entity: present, lore: new Set(prefix.actorCards.keys()),
    unlocked: new Set(spotlight && view.secretUnlocked(spotlight, visibility, 'narrator') ? [spotlight] : []) };
  const actorText = (full: string | undefined, lean: boolean) => assertPurity({ role: 'narrator', scope: { kind: 'scene', id: prefix.scope }, grants: actorGrants,
    parts: [...present].flatMap((id): Part[] => {
      const pinned = prefix.actorCards.get(id);
      const actor = byActor.get(id);
      const reaction = (beat: string) => '在场人物意图：' + JSON.stringify({ npcId: id, ...(beat ? { beat } : {}) });
      const entity = { kind: 'entity', id } as const;
      if (!pinned) return actor ? [{ projection: 'turn_brief_including_hint', text: reaction(actor.beat || actor.stance), refs: [entity] }] : [];
      const entry = view.get(id);
      if (!entry) return [];
      const banner = formatOverlayBanner(id, view);
      const npcState = (moved ? visibility : snap).npcMeta?.[id]?.state;
      const npcObsessionMeta = [
        npcState?.obsessionPolarity ? polarityLabel[npcState.obsessionPolarity] : '',
        npcState?.villainStance ? '反派立场：' + stanceLabel[npcState.villainStance] : '',
      ].filter(Boolean);
      const npcObsession = npcState?.obsessionHistory?.length
        ? '现执念「' + npcState.obsession + '」' + (npcObsessionMeta.length ? '（' + npcObsessionMeta.join('；') + '）' : '')
        : npcState?.villainStance ? '反派立场：' + stanceLabel[npcState.villainStance] : '';
      const tier = leads.has(id) || full === id ? 2 : pinned.tier ? 1 : 0;
      if (!tier) return [{ projection: 'selected_public_and_unlocked', refs: [entity, loreRef(id)],
        text: bannerAnd(banner, [personaNamecard(entry.title, entry.summary_compact), npcObsession, reaction('')].filter(Boolean).join('\n')) }];

      if (lean) return [{ projection:'selected_public_and_unlocked',refs:[entity,loreRef(id)],
        text:bannerAnd(banner, [actorHeading(entry,pinned.stage), npcObsession, reaction(actor?.beat || actor?.stance || '')].filter(Boolean).join('\n')) }];
      const persona = parsePersona(entry.category, view.publicBody(id) ?? '');
      const secret = full === id && actorGrants.unlocked.has(id) ? view.unlockedSecret(id, visibility, 'narrator') : undefined;
      const body = full === id ? expandPersona(persona, pinned.shown) : slicePersonaDynamic(persona, tier, pinned.stage, actor ?? {}).text;
      const promoted = full !== id && tier > pinned.tier
        ? slicePersonaStatic(persona, tier, pinned.stage, view.publicBodyFields(id), pinned.tier ? undefined : personaShift(view, id)).text
        : full === id && !pinned.tier ? slicePersonaStatic(persona, 1, pinned.stage, view.publicBodyFields(id), personaShift(view, id)).text : '';
      const intent = actor && tier === 2 ? (() => {
        const { npcId, stance, desire, beat, emotion, withhold } = actor;
        return '在场人物意图：' + JSON.stringify({ npcId, stance, desire, beat, emotion, withhold });
      })() : reaction(flat(actor?.beat || actor?.stance || ''));
      return [{ projection: 'selected_public_and_unlocked', refs: [entity, loreRef(id), ...(secret ? [loreRef(id, 'unlocked')] : [])],
        text: bannerAnd(banner, [pinned.tier ? '【' + entry.title + '】' : actorHeading(entry, pinned.stage), npcObsession, intent, promoted,
          full === id && body ? '【人设全文补充｜后续阶段仅作底稿，当前关系以场景栏为准】' : '', body,
          secret ? '已解锁里层：' + secret : ''].filter(Boolean).join('\n')) }];
    }),
  }, { onViolation: note }).map(({ text }) => text);
  // The director material stays in the Z4 state injection, before Z5's playable input and short tail.
  const hereNow = new Set([...present].filter(id => snap.state.scene.npcIds.includes(id)));
  const anchors = actorAnchors(snap,hereNow).map(text => '\n' + clean(text,1));
  const storySpineBlock = (maxChars: number): string => {
    if (!brief.storySpines?.length || maxChars <= 0) return '';
    const formatted = formatStorySpinePrompt(brief.storySpines, maxChars);
    if (!formatted) return '';
    const sanitized = formatted.split('\n').map((line) => sanitizePublicStoryText(line)).filter(Boolean).join('\n');
    if (!sanitized) return '';
    const [checked] = assertPurity({
      role: 'narrator',
      scope: { kind: 'scene', id: prefix.scope },
      grants: {
        lore: new Set([...prefix.stableLore.keys(), ...activation.ranked.map(({ id }) => id)]),
        entity: present,
      },
      parts: [{ projection: 'turn_brief_including_hint', refs: [], text: sanitized }],
    }, { onViolation: note });
    return checked?.text ? clean(checked.text, 1) : '';
  };
  const actorCache = new Map<string, readonly string[]>();
  const baseStateCache = new Map<string, string>();
  const baseStateFor = (full: string | undefined, lean = false): string => {
    const key = (full ?? '') + '|' + Number(lean);
    const hit = baseStateCache.get(key);
    if (hit !== undefined) return hit;
    let actors = actorCache.get(key);
    if (!actors) {
      actors = actorText(full, lean);
      actorCache.set(key, actors);
    }
    const base = [stateText.trimEnd(), background,
      '【本轮导演简报】', moved ? '地点已有裁定移转。以下氛围与人物意图属于移转前场景，不让原地人物自动跟随。' : '',
      brief.ambience ? '此地此景：' + JSON.stringify({ ...brief.ambience, rumors: undefined, offstage: undefined }) : '',
      brief.verdict?.guidance ? '天道接梗：' + brief.verdict.guidance : '',
      ...actors,
      ...brief.arcClues.map(({ clue }) => '未明线索：' + clue),
    ].filter(Boolean).join('\n');
    baseStateCache.set(key, base);
    return base;
  };
  const stateFor = (full: string | undefined, lean = false, spineChars = lean ? 220 : 420) => {
    const base = baseStateFor(full, lean);
    const spine = storySpineBlock(spineChars);
    return injection('state', clean(spine ? base + '\n' + spine : base, 1));
  };
  const config = snap.preset ?? DEFAULT_NARRATIVE_PRESET;
  const tailFor = (preset: typeof config) => clean('【尾置指令】\n' + presetTail({preset}));
  const tail = injection('tail',tailFor(config));
  const hint = brief.hint ? hintMessage(brief.hint) : undefined;
  const original = clean(rawInput);
  const speaker=primary??[...present][0];
  const char=speaker&&view.get(speaker)?.title||'五域';
  const actor=speaker&&prefix.actorCards.get(speaker)?.shown.text;
  const pack=compilePack(source,{
    user:snap.playerName||'旅人',char,last:original,input:original,generation:req.genType,seed:req.seed,
    persona:[snap.playerName,formatPlayerPositioning(player),snap.playerBook?'详细人设见本回常驻玩家世界书。':background].filter(Boolean).join('\n'),
    scenario:calendarStamp(snap)+(location?' · '+location:''),
    ...(actor?{personality:actor.split('\n').filter(line=>/^(?:性情|性格|底色|性格核心)/u.test(line)).join('\n'),
      examples:actor.split('\n').filter(line=>/^(?:「|“|语料|对白)/u.test(line)).join('\n')}:{})
  },estimate);
  const historyPlan = planHistory(PROFILES.narrator, path, [], snap.preset?.summary.preserveRecentFloors);
  const { turns, floor } = historyPlan;
  let stableEnd = turns.findIndex(({ key }) => key === historyPlan.stableKey);
  if (stableEnd >= 0) {
    const anchor = turns.slice(0, stableEnd + 1);
    let atAnchor = anchor.reduce((n, turn) => n + turn.nodes.length, 0);
    for (const [i, turn] of anchor.entries()) for (const node of turn.nodes) {
      const depthAtAnchor = atAnchor--;
      if (cleaner.promptStable?.(node.contentCanon, depthAtAnchor) === false) stableEnd = Math.min(stableEnd, i - 1);
    }
  }
  type TurnLine = Extract<CanonicalMessage, { kind: 'turn' }>;
  type TurnDraft = { lines: TurnLine[]; cost: number; anchor: boolean };
  const history: TurnLine[][] = [];
  const costOf = (lines: TurnLine[]) => lines.reduce((sum, item) => sum + estimate(item.text), 0);
  const depthBefore = new Array<number>(turns.length);
  for (let offset = 0, acc = 0; offset < turns.length; offset++) {
    depthBefore[offset] = acc;
    acc += turns[turns.length - 1 - offset]!.nodes.length;
  }
  const draftCache = new Array<TurnDraft | undefined>(turns.length);
  const getDraft = (offset: number): TurnDraft => {
    const existing = draftCache[offset];
    if (existing) return existing;
    const turnIdx = turns.length - 1 - offset;
    const turn = turns[turnIdx]!;
    const baseDepth = depthBefore[offset]!;
    const lines = turn.nodes.map((node, index): TurnLine => {
      const distance = baseDepth + turn.nodes.length - index;
      return { kind: 'turn', role: node.role === 'user' ? 'user' : 'assistant', nodeId: node.id, text: clean(node.contentCanon, distance) };
    });
    const built: TurnDraft = { lines, cost: costOf(lines), anchor: turnIdx === stableEnd };
    draftCache[offset] = built;
    return built;
  };
  let floorCost = 0;
  for (let i = 0; i < Math.min(floor, turns.length); i++) floorCost += getDraft(i).cost;
  const fixedFor = (state: CanonicalMessage) => prefix.Z1.text + prefix.Z2.text + state.text + tail.text + (hint?.text ?? '');
  let leanApplied = false;
  let activeSpineCap = 420;
  let state = stateFor(spotlight, leanApplied, activeSpineCap);
  let fixed = fixedFor(state);
  if (spotlight && estimate(fixed + original) + floorCost > limit) {
    note({ code: 'focus_clamped', detail: '当前模型窗口放不下人物全文，保留当轮人设切片。', refs: [spotlight] });
    state = stateFor(undefined, leanApplied, activeSpineCap);
    fixed = fixedFor(state);
  }
  if (present.size && estimate(fixed + original) + floorCost > limit) {
    // Keep the fixed cast slice and the present beat. Optional gesture/voice examples give way to the latest exchanges.
    const lean = stateFor(undefined, true, 220);
    if (estimate(lean.text) < estimate(state.text)) {
      leanApplied = true;
      activeSpineCap = 220;
      state = lean;
      fixed = fixedFor(state);
      note({ code:'focus_clamped', detail:'窗口较小，在场人物沿用常驻人设和本轮动作，略去补充示例。' });
    }
  }
  if (brief.storySpines?.length && estimate(fixed + original) + floorCost > limit) {
    for (const cap of [200, 100, 0]) {
      if (cap >= activeSpineCap) continue;
      const trimmed = stateFor(undefined, leanApplied, cap);
      if (estimate(trimmed.text) < estimate(state.text)) {
        state = trimmed;
        fixed = fixedFor(state);
        activeSpineCap = cap;
        note({ code: 'focus_clamped', detail: cap > 0 ? '窗口紧张，已精简因果主线提示。' : '窗口紧张，本轮略去因果主线提示。' });
      }
      if (estimate(fixed + original) + floorCost <= limit) break;
    }
  }
  let root=prefix.Z1;
  let world:CanonicalMessage|undefined;
  if(pack&&prefix.worldOffset){
    const cut=prefix.worldOffset;
    const facts=root.text.slice(cut);
    const content=pack.pack.formats.world.replace('{0}',()=>facts);
    const decorated=content.includes(facts)?content:facts;
    world={kind:'system',zone:'Z3a',text:decorated,cacheBreakpoint:true};
    root={kind:'system',zone:'Z1',text:root.text.slice(0,cut-1)};
    fixed=root.text+decorated+fixed.slice(prefix.Z1.text.length);
  }
  if(pack)fitPack(pack,Math.max(0,limit-estimate(fixed+original)-Math.min(floorCost,256)));
  let imported=pack?.steps.flatMap(step=>'message' in step?[step.message]:[])??[];
  let actualFixed = fixed + imported.map(m=>m.text).join('');
  let fixedCost = estimate(actualFixed);
  if (brief.storySpines?.length && activeSpineCap > 0 && fixedCost + estimate(original) > limit) {
    for (const cap of [200, 100, 0]) {
      if (cap >= activeSpineCap) continue;
      const trimmed = stateFor(undefined, leanApplied, cap);
      if (estimate(trimmed.text) < estimate(state.text)) {
        state = trimmed;
        fixed = (pack && prefix.worldOffset ? root.text + world!.text + fixedFor(state).slice(prefix.Z1.text.length) : fixedFor(state));
        activeSpineCap = cap;
        actualFixed = fixed + imported.map(m => m.text).join('');
        fixedCost = estimate(actualFixed);
        note({ code: 'focus_clamped', detail: cap > 0 ? '窗口紧张，已精简因果主线提示。' : '窗口紧张，本轮略去因果主线提示。' });
      }
      if (fixedCost + estimate(original) <= limit) break;
    }
  }
  // An explicit char limit may be smaller than the prefix built by the preceding lanes.
  // Try complete public namecards before refusing a window that cannot even hold the required state.
  if (fixedCost + estimate(original) > limit && fixedCost > 0 && [...prefix.stableLore.values()].some(row => row.granularity > 1)) {
    const compact = frontScenePrefix(visibility, deps, [...present], note, true);
    if (estimate(compact.Z1.text + compact.Z2.text) < estimate(prefix.Z1.text + prefix.Z2.text)) {
      note({ code:'focus_clamped', detail:'常驻材料放不进当前窗口，改用公开名片。' });
      return assembleFrontLayout(req, snap, deps, { ...front, prefix: compact, uncertainties: notes });
    }
  }
  if (fixedCost > limit) throw new BudgetFloorError('front_required', 'A', chars(actualFixed));
  // Reserve whole exchanges newest first. If even the newest one cannot fit, preserve its question and reply tail.
  const firstPoint = [...original][0] ?? '';
  const room = Math.max(0, limit - estimate(actualFixed + firstPoint));
  let reserve = 0;
  for (let i = 0; i < Math.min(floor, turns.length); i++) {
    const draft = getDraft(i);
    if (reserve + draft.cost > room) break;
    reserve += draft.cost;
  }
  const latest = turns.length > 0 ? getDraft(0) : undefined;
  if (!reserve && latest) {
    const question = estimate(latest.lines.find(line => line.role==='user')?.text ?? '');
    reserve = Math.min(latest.cost,question + 160,room);
  }
  const anchorCost = anchors.reduce((n,line)=>n + estimate(line),0);
  const required = reserve + (anchorCost <= room-reserve ? anchorCost : 0);
  let input = original;
  if (estimate(actualFixed + input) + required > limit) {
    const points = [...input];
    let least = 0, most = points.length;
    while (least < most) {
      const mid = Math.ceil((least + most) / 2);
      if (estimate(actualFixed + points.slice(0, mid).join('')) + required <= limit) least = mid; else most = mid - 1;
    }
    if (!least && points.length) throw new BudgetFloorError('user', 'D', 1);
    input = points.slice(0, least).join('');
    note({ code: 'input_clipped', detail: '本轮输入超过所选模型的可用窗口。' });
  }
  let spent = estimate(actualFixed + input);
  let bp3: string | undefined;
  let historyClipped = false;
  // Choose one contiguous suffix before sizing notes. A larger manuscript must not move the history start.
  const historyLimit = Math.max(reserve, limit - spent - (required - reserve));
  let historyCost = 0;
  function takeHistory(end: number) {
    while (!historyClipped && history.length < Math.min(end, turns.length)) {
      const { lines, cost, anchor } = getDraft(history.length);
      if (historyCost + cost > historyLimit) {
        if (!history.length) {
          const pair = lastExchange(lines, limit - spent, estimate);
          if (pair.length) history.push(pair);
          spent += costOf(pair);
          historyClipped = true;
          note({ code: 'budget_tight', detail: '最近一轮原文超窗，已优先保留玩家问题和回复末段。' });
        }
        break;
      }
      const last = lines.at(-1);
      if (anchor && last) { last.cacheBreakpoint = true; bp3 = last.nodeId; }
      history.push(lines);
      historyCost += cost;
      spent += cost;
    }
  }
  takeHistory(turns.length);
  history.reverse();
  // Pay the model for the entire data fence. The player's quota counts only the enclosed material.
  const stateBodyEnd=state.text.length;
  const managed = snap.memory?.managed;
  const included = new Map<string, number>();
  const covered = new Set(history.flatMap(lines => lines.map(line => line.nodeId)));
  let duplicateCount = 0, optionalOmitted = 0;
  function append(text: string) {
    const cost = estimate(text);
    if (!text || spent + cost > limit) { optionalOmitted++; return false; }
    state = { ...state, text: state.text + text };
    spent += cost;
    return true;
  }
  for (const anchor of anchors) append(anchor);
  if (managed) {
    for (const { slot, id, text, source, sourceNodeIds } of managed.entries) {
      if (source === 'auto_fact' && sourceNodeIds?.length && sourceNodeIds.every(node => covered.has(node))) {
        duplicateCount++; continue;
      }
      const body = clean(text, 1);
      if (!body.trim() || !append('\n' + (slot === 'dailySummaries' ? dailyRecord(body, source) : body))) continue;
      for (const node of sourceNodeIds ?? []) covered.add(node);
      included.set(slot + ':' + id, chars(body));
    }
  }
  const newsLabels = { new: '刚送达', active: '仍有影响', archive: '历史归档' };
  const seenNews = new Set<string>();
  const rumors = [...brief.news, ...brief.ambience?.rumors.map((text) => ({ text, freshness: undefined })) ?? []];
  for (const { text, freshness } of rumors) {
    const key = flat(text);
    if (seenNews.has(key)) { duplicateCount++; continue; }
    seenNews.add(key);
    const excerpt = clean(key, 1);
    const line = freshness ? '\n传闻（' + newsLabels[freshness] + '）' + excerpt
      : '\n本地传闻' + JSON.stringify({ rumors: [excerpt] });
    append(line);
  }
  const fixedUsed = spent;
  const focusTokens = deps.modelBudget?.narratorExcerptTokens ?? narratorSoftExcerptTokens;
  const clamped = clampBudget({ ...settings, focusTokens, fixedUsed });
  clamped.effectiveFocus = Math.min(clamped.effectiveFocus, limit - spent);
  if (clamped.clampedTo !== undefined) note({ code: 'window_clamped_by_model', detail: '所选模型窗口小于设定，已按模型实际窗口缩减。' });

  const ranked = [...brief.lore].sort((a, b) => b.relevance - a.relevance || compareText(a.id, b.id));
  const loreGrants = new Set(activation.ranked.map(({ id }) => id));
  const unlocked = new Set(ranked.filter(({ id, granularity }) => granularity === 3 && loreGrants.has(id)
    && view.secretUnlocked(id, visibility, 'narrator')).map(({ id }) => id));
  const excerpts: CanonicalMessage[] = [];
  const excluded: string[] = [];
  let loreCost = 0;
  const seen = new Set<string>();
  for (const { id, granularity: requested } of ranked) {
    if (!requested || seen.has(id) || present.has(id)) continue;
    seen.add(id);
    const previous = placed.get(id);
    // Constant laws stay byte-identical in Z1. If a relevant constant has a newly opened inner part,
    // only that part goes into the dynamic tail, not a second copy of its public body.
    if (previous && (previous.slot !== 'A' || (!unlocked.has(id) && !view.overlays(id).length))) continue;
    if (!loreGrants.has(id)) {
      assertPurity({ role: 'narrator', scope: { kind: 'scene', id: prefix.scope }, grants: { lore: loreGrants },
        parts: [{ projection: 'selected_public_and_unlocked', refs: [loreRef(id)] }] }, { onViolation: note });
      continue;
    }
    const entry = view.get(id);
    if (!entry || entry.status !== 'canon') continue;
    const npc = isNpc(entry);
    const maxGrade = npc ? 1 : requested;
    const secret = !npc && unlocked.has(id) ? view.unlockedSecret(id, visibility, 'narrator') : undefined;
    for (const granularity of [3, 2, 1] as const) {
      if (granularity > maxGrade || loreCost >= clamped.effectiveFocus) continue;
      const rendered = renderLoreAtGranularity(entry, granularity, view, secret, !!previous);
      if (!rendered.trim()) continue;
      const [piece] = assertPurity({ role: 'narrator', scope: { kind: 'scene', id: prefix.scope }, grants: { lore: loreGrants, unlocked },
        parts: [{ projection: 'selected_public_and_unlocked', refs: secret ? [loreRef(id), loreRef(id, 'unlocked')] : [loreRef(id)],
          text: clean(rendered, 1) }] }, { onViolation: note });
      if (!piece) break;
      const cost = estimate(piece.text);
      if (loreCost + cost > clamped.effectiveFocus) continue;
      loreCost += cost;
      excerpts.push(injection('lore', piece.text));
      placed.set(id, { chars: chars(piece.text), slot: 'C', granularity,
        ...(granularity < requested ? { trimmedFrom: requested } : {}) });
      break;
    }
    if (placed.get(id) === previous) excluded.push(id);
  }
  if (excluded.length) note({ code: 'focus_clamped', detail: '部分词条精简后仍超出摘录预算，已略过。', refs: excluded.slice(0, 20) });
  spent += loreCost;
  const past = history.flat();
  for (const { nodeId } of past) covered.add(nodeId);
  const usedRefs = new Set((snap.memory?.commitments ?? []).map(({ id }) => 'pact:' + id));
  const summariesUsed: number[] = [];
  const origins = new Map<string, string[]>();
  for (const item of snap.memory?.summaries ?? []) origins.set('summary:' + item.id,
    [item.fromNode, item.toNode].filter((id): id is string => !!id));
  for (const [i, item] of (snap.memory?.facts ?? []).entries()) if (item.nodeId) origins.set('fact:' + (item.id ?? i), [item.nodeId]);
  for (const [i, item] of (snap.memory?.episodes ?? []).entries()) if (item.nodeId)
    origins.set('episode:' + (item.id ?? item.nodeId + ':' + i), [item.nodeId]);
  for (const item of snap.memory?.hooks ?? []) origins.set('hook:' + item.id, [item.originNode]);
  for (const item of snap.memory?.bonds ?? []) if (item.sourceNode) origins.set('bond:' + item.id, [item.sourceNode]);
  for (const { ref, text } of brief.recall) {
    const ids = origins.get(ref);
    if (usedRefs.has(ref) || (ids?.length && ids.every(id => covered.has(id)))) { duplicateCount++; continue; }
    if (!append('\n记忆回溯：' + clean(text, 1))) continue;
    usedRefs.add(ref);
    for (const id of ids ?? []) covered.add(id);
    if (/^summary:[1-9]\d*$/u.test(ref) && origins.has(ref)) summariesUsed.push(Number(ref.slice(8)));
  }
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
  const previous=past.filter((item)=>allowed.has(item));
  const ending=[...(hint && allowed.has(hint) ? [hint] : []), ...(allowed.has(tail) ? [tail] : [])];
  const messages = pack&&allowed.has(current) ? weavePack(pack,{root,scene:prefix.Z2,past:previous,
    ...(world?{world}:{}),...(allowed.has(state)?{state}:{}),lore:excerpts,current,tail:ending})
    : [...prefix.messages, ...previous, ...(allowed.has(state) ? [state] : []), ...excerpts,
      ...(allowed.has(current) ? [current] : []), ...ending];
  view.assertRevision();
  const contextHash = times.run('hash', () => hashContext(messages));
  const size = (xs: readonly CanonicalMessage[]) => xs.reduce((n, x) => n + chars(x.text), 0);
  const c = chars(state.text) + size(excerpts);
  const d = size([current, ...past, tail, ...(hint ? [hint] : [])]);
  const a = chars(root.text)+chars(world?.text??'')+size(imported), b = chars(prefix.Z2.text);
  const candidates = new Map(activation.candidates.map(({ id, tier, score, hits, gates, recursionDepth, reason }) =>
    [id, { id, tier, score, hits, gates, recursionDepth, ...(reason ? { reason } : {}) }] as const));
  const excludedIds = new Set(excluded);
  const trimmed = [...placed.values()].filter(({ trimmedFrom }) => trimmedFrom !== undefined).length;
  const missing = [...new Set([...excluded, ...candidates.keys()])].filter(id => !placed.has(id)).length;
  const omittedHistory = turns.length - history.length;
  const reasons = [...(pack?.report.omitted.length ? ['部分预设模块未送入'] : []), ...(excluded.length ? ['词条超出摘录预算'] : []), ...(missing > excluded.length ? ['词条未通过筛选'] : []),
    ...(trimmed ? ['词条改用精简版本'] : []), ...(duplicateCount ? ['同一来源已带入'] : []),
    ...(optionalOmitted ? ['可选材料超出剩余窗口'] : []), ...(omittedHistory ? ['较早原文超出窗口'] : []),
    ...(historyClipped ? ['最近回复仅保留末段'] : []), ...(input !== original ? ['本轮输入超出窗口'] : [])];
  const inspector: InspectorSnapshot = {
    turnId: turnId ?? currentUserNodeId ?? req.headNodeId, profile: req.profile, seed: req.seed, contextHash, loreRevision: view.revision,
    ...(managed ? { contextUsage: contextUsage(managed, (key) => included.get(key)) } : {}),
    budget: { total: limit, capacity: limit, unit: deps.modelBudget?.estimateInputTokens ? 'tokens' : 'chars',
      used: deps.modelBudget?.estimateInputTokens ? spent : a + b + c + d,
      truncated: trimmed + Number(historyClipped) + Number(input !== original),
      excluded: missing + duplicateCount + optionalOmitted + omittedHistory+(pack?.report.omitted.length??0), reasons,
      A: [a, a], B: [b, b], C: [c, c], D: [d, d] },
    context: { ...clamped, windowTokens: settings.windowTokens, focusTokens, maxOutputTokens: settings.maxOutputTokens, fixedUsed },
    timingsMs: times.values, candidates: [...new Set([...candidates.keys(), ...placed.keys()])].map((id) => {
      const placement = placed.get(id);
      const candidate = candidates.get(id) ?? { id, tier: 0 as const };
      return { ...candidate, ...(placement ? { placed: placement } : { reason: excludedIds.has(id)
        ? 'focus_clamped' : 'reason' in candidate && candidate.reason ? candidate.reason : 'not_selected' }) };
    }),
    groups: activation.groups, indexLine: {}, vector: activation.vector,
    ...(activation.rerank === undefined ? {} : { rerank: activation.rerank }),
    history: { rawTurns: history.length, windowStart: past[0]?.nodeId ?? null, summariesUsed },
    cache: { breakpoints: ['Z1', 'Z2', ...(bp3 ? ['history@' + bp3] : [])], stableHash: prefix.stableHash },
    input: { originalChars: chars(original), usedChars: chars(input) },
    ...(verdict ? { verdict: { id: verdict.id, verdict: verdict.verdict, intent: verdict.intent } } : {}),
  };
  if (activation.vector !== 'ok') note({ code: ({ disabled: 'vector_not_configured', timeout: 'vector_timeout', unavailable: 'vector_unavailable' } as const)[activation.vector],
    detail: '本轮未使用向量结果，继续使用其他检索证据。' });
  for (const item of notes) addUncertainty(inspector, item);
  finish();
  return { messages, contextHash, inspector,stateBodyEnd,...(pack?{pack:pack.report}:{}) };
}
