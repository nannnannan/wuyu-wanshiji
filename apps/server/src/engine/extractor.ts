import { DEFAULT_NARRATIVE_PRESET, DELTA_POLICY, isPlaceCategory } from '@wuyu/shared';
import type { CanonicalMessage, CategoryCode, ContextConfig, DeltaOp, Source } from '@wuyu/shared';
import { MEMORY_PROMPTS } from '../context/profiles/index.ts';
import { safeMemoryLine } from '../domain/memory/index.ts';
import { normalizeKey } from '../domain/lore/read/index.ts';
import type { LoreView } from '../domain/lore/read/index.ts';
import { RawExtractionProposalSchema } from './contracts/index.ts';
import type { SceneBeat, ExtractionContext, ExtractionDraft, Extractor, ModelClient, RawExtractionProposal } from './contracts/index.ts';
import { callTask } from './tasks/index.ts';
import type { Task } from './tasks/index.ts';

const chineseDuration = '([1-9][0-9]*|[一二两兩三四五六七八九十百千零]+)[ \\t]*(?:[个個][ \\t]*)?[时時]辰';
const englishDuration = '([1-9][0-9]*|one|two|three|four|five|six)[ \\t]+shichen';
const waiting = '(?:等(?:待|候)?|静候|静坐|打坐|休息)';
const playerWait = new RegExp('^(?:我)?(?:想|要|打算|决定)?(?:在这里|在此|原地)?(?:再)?' + waiting
  + '(?:了|上)?[ \\t]*' + chineseDuration + '[。.]?$', 'u');
const playerWaitEn = new RegExp('^i (?:will )?wait (?:for )?' + englishDuration + '\\.?$', 'iu');
const endOfClause = '(?=$|[。,]|\\.(?![.?!]))';
const elapsed = new RegExp('^(?:已经(?:过了|过去了)' + chineseDuration + '|你(?:已经)?' + waiting + '了' + chineseDuration
  + '|' + chineseDuration + '(?:已经)?(?:过去了|已过))' + endOfClause, 'u');
const elapsedEn = new RegExp('^(?:you (?:have )?waited (?:for )?' + englishDuration + '|'
  + englishDuration + ' (?:has |have )?passed)' + endOfClause, 'iu');
const numbers: Record<string, number> = { 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
function count(word: string) {
  if (/^[0-9]+$/u.test(word)) return Number(word);
  if (numbers[word.toLowerCase()]) return numbers[word.toLowerCase()]!;
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
  let total = 0, digit = 0;
  for (const c of word) {
    if (units[c]) { total += (digit || 1) * units[c]!; digit = 0; }
    else digit = numbers[c] ?? 0;
  }
  return total + digit;
}
const qualified = /^[。.,]\s*(?:[?!]|但|不过|其实|实际|然而|只是|并非|或许|也许|好像|仿佛|\b(?:but|however|actually|perhaps|maybe|only)\b)/iu;
const ambiguous = /[时時]辰|梦中|梦境|只是.{0,4}梦|幻觉|假设|想[象像]|设想|并没有|并未|其实没|\b(?:shichen|dream|imagined|hypothetical|did not)\b/iu;

// Only recognize an explicit wait and an agreeing, completed opening clause in the accepted prose.
// Ambiguous language, multiple durations and machine-shaped replies are not evidence.
export const defaultExtractor: Extractor = ({ input, answer, verdict }, signal) => {
  if (signal.aborted || verdict.ruling.deltas.some(({ op }) => op === 'time.advance')) return {};
  const request = input.normalize('NFKC').trim();
  const asked = (playerWait.exec(request) ?? playerWaitEn.exec(request))?.[1];
  if (!asked || !Number.isSafeInteger(count(asked)) || !count(asked)) return {};
  const prose = answer.normalize('NFKC').trim();
  if (/[{}\[\]`<>]/u.test(prose)) return {};
  const match = elapsed.exec(prose) ?? elapsedEn.exec(prose);
  const confirmed = match?.slice(1).find(Boolean);
  if (!match || !confirmed || count(asked) !== count(confirmed)) return {};
  const rest = prose.slice(match[0].length);
  if (qualified.test(rest) || ambiguous.test(rest)) return {};
  return { deltas: [{ op: 'time.advance', shichen: count(asked) }] };
};

type MenuKind = 'actor' | 'place' | 'item' | 'lore';
type MenuEntry = { kind: MenuKind; id: string; title: string; aliases: string[]; category?: CategoryCode;
  region?: string; locationId?: string | null };
type PublicLoreMenu = Pick<LoreView, 'get' | 'keys' | 'scan'>;
const itemCategories: ReadonlySet<CategoryCode> = new Set(['treasure_artifact', 'herb_flora', 'material_ore',
  'pill_medicine', 'currency_trade', 'talisman_puppet_gu']);
const categoryKind = (category: CategoryCode): MenuKind => isPlaceCategory(category) ? 'place'
  : category === 'npc_core' || category === 'npc_archetype' ? 'actor' : itemCategories.has(category) ? 'item' : 'lore';

/** No database reads or bodies here. Scan the accepted floor once, then join only bounded public metadata. */
export function buildExtractionMenu(job: ExtractionContext, lore: PublicLoreMenu, regionalPlaces: readonly string[]) {
  const rows = new Map<string, MenuEntry>();
  const { state, npcMeta, playerName } = job.snapshot;
  const { scene, player } = state;
  const add = (row: MenuEntry) => {
    const key = row.kind + ':' + row.id;
    if (!rows.has(key)) rows.set(key, row);
  };
  const addLore = (lookupId: string, asActor = false) => {
    const entry = lore.get(lookupId);
    if (entry?.status === 'deprecated') return;
    const meta = npcMeta?.[lookupId];
    if (!entry && !meta) return;
    const kind = entry && isPlaceCategory(entry.category) ? 'place' : asActor && meta ? 'actor'
      : entry ? categoryKind(entry.category) : 'actor';
    const id = kind === 'actor' ? meta?.entityId ?? lookupId : lookupId;
    const aliases = lore.keys(lookupId).filter(({ kind }) => kind !== 'regex').map(({ key }) => key);
    if (id !== lookupId) aliases.push(lookupId);
    add({ kind, id, title: entry?.title ?? meta?.title ?? id, aliases,
      ...(entry ? { category: entry.category, region: entry.region, locationId: meta?.state?.locationId ?? entry.location_id } : {}) });
  };
  add({ kind: 'actor', id: 'player', title: playerName ?? '玩家', aliases: ['玩家'], locationId: player.locationId });
  if (scene.locationId) addLore(scene.locationId);
  for (const id of [...scene.npcIds, ...scene.companions ?? []]) addLore(id, true);
  const hits = new Set<string>();
  for (const { id } of lore.scan(job.input + '\n' + job.answer)) {
    if (hits.has(id)) continue;
    hits.add(id);
    addLore(id, !!npcMeta?.[id]);
    const entry = lore.get(id);
    // E.g. the angler is registered in a tea roastery whose parent is the lake's canon geography.
    const anchor = entry?.location_id ? lore.get(entry.location_id) : undefined;
    if (anchor && isPlaceCategory(anchor.category)) {
      addLore(anchor.id);
      if (anchor.location_id && anchor.location_id !== anchor.id) addLore(anchor.location_id);
    }
    if (hits.size === 32) break;
  }
  for (const id of regionalPlaces.slice(0, 24)) addLore(id);
  for (const { id } of player.items) {
    addLore(id);
    add({ kind: 'item', id, title: lore.get(id)?.title ?? id, aliases: [] });
  }

  const names = new Map<string, MenuEntry | null>();
  for (const row of rows.values()) for (const name of [row.id, row.title, ...row.aliases]) {
    const key = row.kind + ':' + normalizeKey(name);
    const prior = names.get(key);
    names.set(key, prior === undefined || prior === row ? row : null);
  }
  return { rows: [...rows.values()], find(ref: string, kinds: readonly MenuKind[]) {
    const exact = kinds.flatMap((kind) => rows.get(kind + ':' + ref.trim()) ?? []);
    if (exact.length) return exact.length === 1 ? exact[0] : undefined;
    const matched = kinds.map((kind) => names.get(kind + ':' + normalizeKey(ref.trim()))).filter((row) => row !== undefined);
    return matched.length === 1 ? matched[0] ?? undefined : undefined;
  } };
}
type ExtractionMenu = ReturnType<typeof buildExtractionMenu>;
type SceneShift = Extract<DeltaOp, { op: 'scene.shift' }>;
const minimumConfidence = 0.72;
const byKind: MenuKind[] = ['actor', 'place', 'item', 'lore'];
const scalarNumber = chineseDuration;
const completedTime = new RegExp('(?:^|[。！？，!,?\n])[ \t]*(?:(?:(?:已经|转眼)?(?:过了|过去了)|你' + waiting + '了)'
  + scalarNumber + '|' + scalarNumber + '(?:已经)?(?:过去了|已过))' + endOfClause, 'gu');
function elapsedInProse(answer: string, amount: number) {
  const prose = answer.normalize('NFKC').trim();
  // The scalar has no quote field. Only accept a completed, explicit duration in the narrator's text.
  for (const match of prose.matchAll(completedTime)) {
    const value = match[1] ?? match[2]!;
    if (count(value) === amount && !qualified.test(prose.slice(match.index + match[0].length))) return true;
  }
  const english = elapsedEn.exec(prose);
  return !!english && english.slice(1).some((word) => word && count(word) === amount) && !qualified.test(prose.slice(english[0].length));
}

const takePoints = (text: string, count: number) => [...text].slice(0,count).join('');
const wantsDigest = (job: ExtractionContext) =>
  (job.snapshot.preset ?? DEFAULT_NARRATIVE_PRESET).summary.longInputDigest && [...job.input].length > 120;
export function sceneBeatInstruction(job: ExtractionContext) {
  const active = (job.snapshot.preset ?? DEFAULT_NARRATIVE_PRESET).summary.structuredSceneBeat;
  const digest = wantsDigest(job);
  return [
    active ? '有推进才交 memory.sceneBeat 对象。headline 至多25字，summary 用80至160字记因果。keyQuote 可摘正文一句原话。witnesses 只列亲见者编号，未到场者不列。unsettled 写当下尚未落定的一步，无则省略。'
      : '本轮省略 memory.sceneBeat，照常核对其余事实。',
    digest ? '从玩家输入原文提炼不超过120字的 userActionDigest，保留否定、顺序和条件，不添结果。'
      + (active ? '填在小记里，无小记时填在 memory。' : '填在 memory。') : '本轮省略行动摘要。',
  ].join('\n');
}

export function sanitizeExtraction(raw: RawExtractionProposal, job: ExtractionContext, menu: ExtractionMenu): ExtractionDraft {
  const deltas: DeltaOp[] = [];
  const memory: NonNullable<ExtractionDraft['memory']> = {};
  const droppedItems: string[] = [];
  const drop = (item: string, reason: string) => { droppedItems.push(item + ':' + reason); };
  const address = (ref: string, kind: MenuKind) => menu.find(ref, [kind])?.id;
  const answer = job.answer.normalize('NFC');
  const namedAnswer = normalizeKey(answer);
  const state = job.snapshot.state;
  const present = new Set(state.scene.npcIds.map((id) => address(id, 'actor') ?? id));
  const dead = new Set(Object.entries(job.snapshot.npcMeta ?? {}).filter(([, meta]) => meta.state?.alive === false)
    .map(([id, meta]) => meta.entityId ?? id));
  const { ruling } = job.verdict;
  const proof = (label: string, confidence: number, quote?: string) => {
    const reason = confidence < minimumConfidence ? 'low_confidence' : !quote ? 'missing_evidence'
      : !answer.includes(quote.normalize('NFC')) ? 'unmatched_evidence' : undefined;
    if (reason) drop(label, reason);
    return !reason;
  };
  const acceptedOps = new Set<string>();
  let shift: SceneShift | undefined;
  const accept = (label: string, op: DeltaOp) => {
    let reason: string | undefined;
    if (!(DELTA_POLICY[op.op] as readonly Source[]).includes('extractor')) reason = 'source_forbidden:' + op.op;
    else if ((op.op === 'location.move' || op.op === 'item.remove') && op.target !== 'player') reason = 'extractor_target_forbidden';
    else if (op.op === 'relation.step' && op.a !== 'player' && op.b !== 'player') reason = 'extractor_relation_requires_player';
    if (reason) { drop(label, reason); return; }
    if (ruling.deltas.some((prior) => {
      if (op.op === 'time.advance') return prior.op === op.op;
      if (op.op === 'item.add' && prior.op === op.op) return prior.target === op.target && prior.item.id === op.item.id;
      return JSON.stringify(prior) === JSON.stringify(op);
    })) return;
    const key = JSON.stringify(op);
    if (acceptedOps.has(key)) return;
    if (op.op === 'scene.shift') {
      if (shift) {
        const prior = shift;
        // Enter/leave are additive, but a companion list replaces the whole party.
        const subset = (op.locationId === undefined || op.locationId === prior.locationId)
          && (op.subLocation === undefined || op.subLocation === prior.subLocation)
          && (op.enter ?? []).every((id) => prior.enter?.includes(id))
          && (op.leave ?? []).every((id) => prior.leave?.includes(id))
          && (op.companions === undefined || (op.companions.length === prior.companions?.length
            && op.companions.every((id) => prior.companions?.includes(id))));
        if (!subset) drop(label, 'duplicate_scene_shift');
        return;
      }
      shift = op;
    }
    if (op.op === 'location.move' && op.target === 'player' && op.to === shift?.locationId) return;
    acceptedOps.add(key);
    deltas.push(op);
  };
  const sceneOp = (label: string, location: string | null | undefined, subLocation: string | null | undefined,
    enter: readonly (string | null)[] | null | undefined, leave: readonly (string | null)[] | null | undefined,
    companions: readonly (string | null)[] | null | undefined) => {
    const locationId = location ? address(location, 'place') : undefined;
    if (location && !locationId) { drop(label + '.locationId', 'unknown_location'); return; }
    const moved = locationId !== undefined && locationId !== state.scene.locationId;
    const actors = (field: string, refs: readonly (string | null)[] | null | undefined,
      denial: (row: MenuEntry) => string | undefined) => {
      if (refs === null) drop(label + '.' + field, 'invalid_shape');
      const valid = new Set<string>();
      for (const [index, ref] of (refs ?? []).entries()) {
        const row = ref === null ? undefined : menu.find(ref, ['actor']);
        const reason = !row || row.id === 'player' ? 'unknown_scene_actor' : dead.has(row.id) ? 'inactive_scene_actor' : denial(row);
        if (reason) drop(label + '.' + field + '[' + index + ']', reason);
        else valid.add(row!.id);
      }
      return [...valid];
    };
    const departed = actors('leave', leave, (row) => present.has(row.id) ? undefined : 'actor_not_in_scene');
    const entered = actors('enter', enter, (row) => {
      if (departed.includes(row.id)) return 'actor_also_leaves';
      return (!moved && present.has(row.id)) || [row.id, row.title, ...row.aliases].some((name) => name.length >= 2 && namedAnswer.includes(normalizeKey(name)))
        ? undefined : 'actor_not_named_in_reply';
    });
    const party = actors('companions', companions, (row) => !departed.includes(row.id) && (present.has(row.id) || entered.includes(row.id))
      ? undefined : 'companion_not_in_scene');
    const setParty = !!party.length || companions?.length === 0;
    if (locationId === undefined && subLocation === undefined && !entered.length && !departed.length && !setParty) return;
    const op: SceneShift = { op: 'scene.shift', ...(locationId === undefined ? {} : { locationId }),
      ...(subLocation === undefined ? {} : { subLocation }), ...(entered.length ? { enter: entered } : {}),
      ...(departed.length ? { leave: departed } : {}), ...(setParty ? { companions: party } : {}) };
    accept(label, op);
  };
  if (raw.scene === null) drop('scene', 'invalid_shape');
  else if (raw.scene?.changed && proof('scene', raw.scene.confidence, raw.scene.evidenceQuote)) {
    const s = raw.scene;
    sceneOp('scene', s.movedToLocationId, s.subLocation, s.enteredNpcIds, s.departedNpcIds, s.companionNpcIds);
  }
  if (raw.stateProposals === null) drop('stateProposals', 'invalid_shape');
  for (const [index, proposal] of (raw.stateProposals ?? []).entries()) {
    const label = 'stateProposals[' + index + ']' + (proposal ? '.' + proposal.op.op : '');
    if (!proposal) { drop(label, 'invalid_shape'); continue; }
    if (!proof(label, proposal.confidence, proposal.evidenceQuote)) continue;
    let op = proposal.op;
    switch (op.op) {
      case 'scene.shift':
        sceneOp(label, op.locationId, op.subLocation, op.enter, op.leave, op.companions);
        continue;
      case 'location.move': {
        const to = address(op.to, 'place');
        if (!to) { drop(label, 'unknown_location'); continue; }
        op = { ...op, to };
        break;
      }
      case 'relation.step': {
        const a = address(op.a, 'actor'), b = address(op.b, 'actor');
        if (!a || !b) { drop(label, 'unknown_entity'); continue; }
        op = { ...op, a, b };
        break;
      }
      case 'pact.open': {
        const counterparty = address(op.counterparty, 'actor');
        const locationId = op.locationId ? address(op.locationId, 'place') : op.locationId;
        if (!counterparty || counterparty === 'player' || (op.locationId && !locationId)) {
          drop(label, 'unknown_commitment_reference'); continue;
        }
        op = { ...op, counterparty, ...(locationId === undefined ? {} : { locationId }) };
        break;
      }
      case 'overlay.set': {
        const loreId = menu.find(op.loreId, byKind)?.id;
        if (!loreId) { drop(label, 'unknown_overlay_lore'); continue; }
        op = { ...op, loreId };
        break;
      }
      case 'item.add': case 'item.remove': {
        const item = address(op.op === 'item.add' ? op.item.id : op.itemId, 'item');
        if (!item) { drop(label, 'unknown_item'); continue; }
        op = op.op === 'item.add' ? { ...op, item: { ...op.item, id: item } } : { ...op, itemId: item };
        break;
      }
    }
    if ('target' in op && op.target !== undefined) {
      const target = address(op.target, 'actor');
      if (!target) { drop(label, 'unknown_entity'); continue; }
      op = { ...op, target };
    }
    accept(label, op);
  }
  const amount = raw.timeAdvanceShichen;
  if (amount === null) drop('timeAdvanceShichen', 'invalid_shape');
  else if (amount && !deltas.some(({ op }) => op === 'time.advance')) {
    if (!elapsedInProse(answer, amount)) drop('timeAdvanceShichen', 'missing_time_evidence');
    else accept('timeAdvanceShichen', { op: 'time.advance', shichen: amount });
  }

  const owner = (name: string) => ['world', 'global', state.scene.region].includes(name) ? name : menu.find(name, byKind)?.id;
  const related = (refs: readonly (string | null)[] | null) => [...new Set((refs ?? []).flatMap((id) => {
    const row = id && menu.find(id, byKind);
    return row ? [row.id] : [];
  }))];
  const draft = raw.memory;
  let sceneBeat: SceneBeat | undefined;
  const proposedDigest = (typeof draft?.sceneBeat === 'object' ? draft.sceneBeat?.userActionDigest : undefined) ?? draft?.userActionDigest;
  const digest = wantsDigest(job) ? proposedDigest || takePoints(job.input.trim(),100) : undefined;
  const userActionDigest = digest && safeMemoryLine(digest) ? digest : undefined;
  if (!draft) drop('memory', 'invalid_shape');
  else {
    if (draft.sceneBeat === null) drop('memory.sceneBeat', 'invalid_shape');
    else if (draft.sceneBeat && (job.snapshot.preset ?? DEFAULT_NARRATIVE_PRESET).summary.structuredSceneBeat) {
      const beat = draft.sceneBeat;
      const witnessed = new Set([...present, ...shift?.enter ?? [], 'player']);
      const normalized = typeof beat === 'string'
        ? { headline:takePoints(beat,25),summary:beat,witnesses:[...state.scene.npcIds] }
        : { headline:beat.headline,summary:beat.summary,
          witnesses:[...new Set(beat.witnesses.map(id => address(id,'actor') ?? id).filter(id => witnessed.has(id)))],
          ...(beat.keyQuote && answer.includes(beat.keyQuote.normalize('NFC')) ? {keyQuote:beat.keyQuote} : {}),
          ...(beat.unsettled ? {unsettled:beat.unsettled} : {}) };
      if (safeMemoryLine(JSON.stringify(normalized))) {
        sceneBeat = { ...normalized, ...(userActionDigest ? {userActionDigest} : {}) };
        const text = typeof beat === 'string' ? beat : ['【' + sceneBeat.headline + '】' + sceneBeat.summary,
          sceneBeat.keyQuote && '原话：' + sceneBeat.keyQuote, '亲见者：' + (sceneBeat.witnesses.join('、') || '未载'),
          sceneBeat.unsettled && '未结：' + sceneBeat.unsettled, userActionDigest && '玩家来意：' + userActionDigest].filter(Boolean).join('\n');
        // Do not let a very large witness list invalidate unrelated, independently verified operations.
        memory.summaries = [{ level:1,owner:'world',text }];
      } else drop('memory.sceneBeat','invalid_content');
    }
    for (const list of ['episodes', 'facts', 'hooks'] as const) if (draft[list] === null) drop('memory.' + list, 'invalid_shape');
    for (const [index, episode] of (draft.episodes ?? []).entries()) {
      const id = episode && owner(episode.owner);
      if (episode && id) (memory.episodes ??= []).push({ owner: id, text: episode.text, importance: episode.importance,
        relatedIds: related(episode.relatedIds) });
      else drop('memory.episodes[' + index + ']', episode ? 'unknown_owner' : 'invalid_shape');
    }
    for (const [index, fact] of (draft.facts ?? []).entries()) {
      const label = 'memory.facts[' + index + ']';
      if (!fact) { drop(label, 'invalid_shape'); continue; }
      if (fact.confidence < minimumConfidence) { drop(label, 'low_confidence'); continue; }
      const subject = owner(fact.subject);
      if (!subject) { drop(label, 'unknown_subject'); continue; }
      (memory.facts ??= []).push({ subject, predicate: fact.predicate, object: menu.find(fact.object, byKind)?.id ?? fact.object,
        confidence: fact.confidence, ...(fact.supersedesFactId === undefined ? {} : { supersedesFactId: fact.supersedesFactId }) });
    }
    for (const [index, hook] of (draft.hooks ?? []).entries()) {
      if (!hook || (hook.action !== 'open' && !hook.hookId)) {
        drop('memory.hooks[' + index + ']', hook ? 'missing_hook_id' : 'invalid_shape');
        continue;
      }
      (memory.hooks ??= []).push({ action: hook.action, title: hook.title, summary: hook.summary, relatedIds: related(hook.relatedIds),
        ...(hook.action !== 'open' && hook.hookId ? { hookId: hook.hookId } : {}) });
    }
  }
  return { deltas, memory, review: { droppedItems }, ...(sceneBeat ? {sceneBeat} : {}),
    ...(userActionDigest && !sceneBeat ? {userActionDigest} : {}) };
}

export function createLlmExtractor(options: { router: ModelClient; context: ContextConfig; task: Pick<Task, 'id' | 'scope'>;
  lore: PublicLoreMenu; regionalPlaces: readonly string[] }): Extractor {
  return async (job, signal) => {
    if (signal.aborted) return {};
    const menu = buildExtractionMenu(job, options.lore, options.regionalPlaces);
    const { scene, player } = job.snapshot.state;
    const { intent, ruling, dice } = job.verdict;
    const messages: CanonicalMessage[] = [{ kind: 'system', zone: 'Z1', text:
      MEMORY_PROMPTS.extractor + '\n'
      + '场景变化只填 scene，不在 stateProposals 重复填 scene.shift 或玩家移动。\n'
      + '不同地点填 movedToLocationId。地标没有独立 ID 时，确有依据才选上级地点，并用 subLocation 保留地标名。'
      + 'enter/leave 只记录实际到场或离开的人。'
      + '同行未变化时省略 companionNpcIds，确认独行时填 []。旧地点未同行的人不随行。\n'
      + 'ID 只用菜单，不造拼音。照实记录境界、所得物品与执念变化。已记的事不要重复。死亡与密辛解锁另有记录。'
      + '只报告明确已过去的时辰。双方当真立约才用 pact.open，完成、违背或过期才用 pact.settle，结清只用已列出的编号。'
      + '伏笔新开用 open 并省略 hookId，推进或收束用菜单中的同一 hookId。确证同一事实被推翻才填 supersedesFactId，不能猜编号。\n'
      + sceneBeatInstruction(job) },
    { kind: 'turn', role: 'user', text: '【标准实体／地点 ID 菜单 · Standard Entity/Place ID Menu】\n' + JSON.stringify(menu.rows)
      + '\n' + JSON.stringify({ scene, inventory: player.items.map(({ id, count }) => ({ id, count })),
        frozenRuling: { intent, verdict: ruling.verdict, won: dice?.won, applied: ruling.deltas.map(({ op }) => op) },
        openCommitments: job.snapshot.memory?.commitments?.map(({ id, counterparty, summary }) => ({ id, counterparty, summary })),
        knownFacts: job.snapshot.memory?.facts?.map(({ id, subject, predicate, object }) => ({ id, subject, predicate, object })),
        openHooks: job.snapshot.memory?.hooks?.map(({ id, title, summary }) => ({ id, title, summary })),
        input: job.input, acceptedAnswer: job.answer }) }];
    let json: unknown;
    try {
      const reply = await callTask(options.router, { ...options.task, role: 'extractor' }, messages,
        { type: 'json', schema: RawExtractionProposalSchema, name: 'raw_extraction_proposal' }, options.context, signal);
      json = reply.json;
    } catch (error) {
      if (signal.aborted) throw error;
      // Missing binding, absent fixture reply, or an unavailable provider can still use the conservative local rule.
    }
    const raw = RawExtractionProposalSchema.safeParse(json);
    return raw.success && !signal.aborted ? sanitizeExtraction(raw.data, job, menu) : defaultExtractor(job, signal);
  };
}
