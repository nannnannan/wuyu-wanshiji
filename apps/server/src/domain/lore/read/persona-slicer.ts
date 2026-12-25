import type { CategoryCode, NpcIntent, ReadSnapshot, RelationStage } from '@wuyu/shared';

type Tier = 1 | 2 | 3;
type Span = Readonly<{ start: number; end: number }>;
type Line = Span & { label: string };
type Marker<T> = { at: number; key: T };
type Facet = Readonly<{
  heading: Span; trigger: Span | undefined; energy: Span | undefined; body: Span | undefined;
  purpose: Span | undefined; dialogue: readonly Span[];
}>;
type Bridge = Readonly<{ from: Tier; to: Tier; span: Span }>;
type Topic = Readonly<{ key: string; span: Span }>;
type PersonaFields = Readonly<Record<string, unknown>> | undefined;

export type ParsedPersona = Readonly<{ whole: string }> & (
  | Readonly<{ kind: 'fallbackWhole' }>
  | Readonly<{ kind: 'archetype'; modules: readonly Span[]; dialogue: readonly Span[] }>
  | Readonly<{ kind: 'core'; chapters: readonly Span[]; basics: Span; appearance: Span; base: Span; common: Span;
    stages: readonly Span[]; facets: readonly Facet[]; transitions: readonly Bridge[]; leakage: readonly Bridge[]; guardrails: readonly Topic[] }>
);

export type PersonaSlice = Readonly<{ text: string; spans: readonly Span[] }>;
type Navigation = Pick<NpcIntent, 'activeFacet' | 'transitionTo' | 'guardrailTopic'>;

const numbers = { 一: 1, 二: 2, 三: 3, 四: 4 } as const;
const moduleNames = ['功能定位', '基础信息与外貌特征', '性格核心与行为模式', '与游历者的互动画面', '语言特征与参考语料'];
const stageHeading = /^第([一二三])阶段(?:\s|[：:·（(]|$)/u;
const facetHeading = /^第([一二三])面(?:\s|[：:·（(]|$)/u;
const laterPalette = /第三阶段|(?:倾心|心悦)之人|心上人|倾心人|倾心托付.{0,4}(?:后|阶段)|已(?:经)?结为道侣/u;
const middlePalette = /第二阶段|(?:已经|早已)熟稔|熟稔之[后後]/u;
const stageOf = (word: string | undefined) => numbers[word as keyof typeof numbers] as Tier | undefined;
const dialogue = /^[「『“].+[」』”]$/u;
const chapterHeadingRe = /^【([一二三四])\s*[·・]\s*[^】]+】$/u;
const detailHeadingRe = /^(?:基本信息|外貌特征|特征外貌|背景设定|关系设定)[：:]?$/u;
const supplementHeadingRe = /^(?:面与面之间的)?(过渡|渗透)[：:]?$/u;
const topicAboutRe = /^(关于[^：:]+)[：:]/u;
const topicSummaryRe = /^(?:性格调色盘)?总结(?:[：:]|$)/u;
const commonHeadingRe = /^(?:跨阶段[^：:]*|(?:底色|通用)衍生一)(?:[：:]|$)/u;
const facetPartRe = /^(触发条件|能量状态|语料|身体行为模式|功能)(?:[（(：:]|$)/u;
const transitionRowRe = /^第([一二三])面(?:\s*→\s*|转向?|到)第([一二三])面/u;
const leakageRowRe = /^第([一二三])面(?:运行)?中第([一二三])面/u;
const archetypeHeadingRe = /^【([^】]+)】$/u;
const leadingPrefixRe = /^(?:[-*]\s+|#{1,6}\s+)/u;
const topicPunctRe = /[\p{P}\p{Z}\s]/gu;

function cleanLabel(trimmedStart: string): string {
  if (!trimmedStart) return '';
  let s = trimmedStart;
  const c0 = s.charCodeAt(0);
  if (c0 === 45 || c0 === 42 || c0 === 35) { // '-', '*', '#'
    if (c0 === 35 || (s.length > 1 && (s.charCodeAt(1) === 32 || s.charCodeAt(1) === 9))) {
      s = s.replace(leadingPrefixRe, '');
    }
    if (s.length >= 4 && s.charCodeAt(0) === 42 && s.charCodeAt(1) === 42
      && s.charCodeAt(s.length - 1) === 42 && s.charCodeAt(s.length - 2) === 42) {
      s = s.slice(2, -2);
    }
  }
  return s;
}

function isSpace(c: number): boolean {
  return c <= 32 || c === 0x3000 || c === 0x00a0 || c === 0xfeff;
}

function linesOf(text: string): Line[] {
  const result: Line[] = [];
  const len = text.length;
  let start = 0;
  while (start <= len) {
    const nl = text.indexOf('\n', start);
    const rawEnd = nl < 0 ? len : nl;
    let end = rawEnd;
    while (end > start && isSpace(text.charCodeAt(end - 1))) end--;
    let lead = start;
    while (lead < end && isSpace(text.charCodeAt(lead))) lead++;
    const trimmed = lead === end ? '' : text.slice(lead, end);
    result.push({ start, end, label: cleanLabel(trimmed) });
    if (nl < 0) break;
    start = nl + 1;
  }
  return result;
}

function markers<T>(lines: readonly Line[], first: number, last: number, match: (label: string) => T | undefined): Marker<T>[] {
  const result: Marker<T>[] = [];
  for (let at = first; at < last; at++) {
    const label = lines[at]!.label;
    if (!label) continue;
    const key = match(label);
    if (key !== undefined) result.push({ at, key });
  }
  return result;
}

function span(lines: readonly Line[], first: number, last: number): Span {
  const start = lines[first]?.start ?? lines.at(-1)?.end ?? 0;
  return { start, end: last > first ? lines[last - 1]!.end : start };
}

const ordered = (rows: readonly Marker<number>[], count: number) => rows.length === count && rows.every(({ key }, i) => key === i + 1);
const normalizeTopic = (value: string) => {
  const cleaned = value.normalize('NFKC').replace(topicPunctRe, '');
  return cleaned.startsWith('关于') ? cleaned.slice(2) : cleaned;
};

function parseCore(whole: string, lines: readonly Line[]): ParsedPersona | undefined {
  const chapters = markers(lines, 0, lines.length, (label) => {
    if (label.charCodeAt(0) !== 0x3010) return undefined; // '【'
    const number = chapterHeadingRe.exec(label)?.[1];
    return number ? numbers[number as keyof typeof numbers] : undefined;
  });
  if (!ordered(chapters, 4)) return;
  const one = chapters[0]!.at, two = chapters[1]!.at, three = chapters[2]!.at, four = chapters[3]!.at;
  const details = markers(lines, one + 1, two, (label) =>
    label.length <= 6 && detailHeadingRe.test(label) ? label : undefined);
  const look = details.findIndex(({ key }) => key.includes('外貌'));
  const stages = markers(lines, two + 1, three, (label) =>
    label.charCodeAt(0) === 0x7b2c ? stageOf(stageHeading.exec(label)?.[1]) : undefined); // '第'
  const faces = markers(lines, three + 1, four, (label) =>
    label.charCodeAt(0) === 0x7b2c ? stageOf(facetHeading.exec(label)?.[1]) : undefined);
  const supplements = markers(lines, three + 1, four, (label) =>
    label.length <= 10 ? supplementHeadingRe.exec(label)?.[1] : undefined);
  const topics = markers(lines, four + 1, lines.length, (label) => {
    const c0 = label.charCodeAt(0);
    if (c0 === 0x5173) return topicAboutRe.exec(label)?.[1]; // '关'
    if (c0 === 0x603b || c0 === 0x6027) return topicSummaryRe.test(label) ? '' : undefined; // '总', '性'
    return undefined;
  });
  if (look < 0 || !ordered(stages, 3) || !ordered(faces, 3) || !supplements.length || !topics.some(({ key }) => key)) return;

  const firstStage = stages[0]!.at;
  const common = markers(lines, two + 1, firstStage, (label) =>
    commonHeadingRe.test(label) ? true : undefined)[0]?.at ?? firstStage;
  const facets = faces.map(({ at }, i): Facet => {
    const until = faces[i + 1]?.at ?? supplements[0]!.at;
    const parts = markers(lines, at + 1, until, (label) => facetPartRe.exec(label)?.[1]);
    const byKey = new Map(parts.map(({ key, at: start }, j) => [key, span(lines, start, parts[j + 1]?.at ?? until)]));
    const speech = parts.findIndex(({ key }) => key === '语料');
    const speechDialogue: Span[] = [];
    if (speech >= 0) {
      const sStart = parts[speech]!.at + 1;
      const sEnd = parts[speech + 1]?.at ?? until;
      for (let k = sStart; k < sEnd; k++) {
        const line = lines[k]!;
        const c0 = line.label.charCodeAt(0);
        if ((c0 === 0x300c || c0 === 0x300e || c0 === 0x201c) && dialogue.test(line.label)) {
          speechDialogue.push(line);
        }
      }
    }
    return { heading: span(lines, at, at + 1), trigger: byKey.get('触发条件'), energy: byKey.get('能量状态'),
      body: byKey.get('身体行为模式'), purpose: byKey.get('功能'), dialogue: speechDialogue };
  });
  const transitions: Bridge[] = [];
  const leakage: Bridge[] = [];
  for (let i = 0; i < supplements.length; i++) {
    const group = supplements[i]!;
    const isTransition = group.key === '过渡';
    const until = supplements[i + 1]?.at ?? four;
    const rowRe = isTransition ? transitionRowRe : leakageRowRe;
    const rows = markers(lines, group.at + 1, until, (label) =>
      label.charCodeAt(0) === 0x7b2c ? (rowRe.exec(label) ?? undefined) : undefined);
    for (let j = 0; j < rows.length; j++) {
      const { at, key } = rows[j]!;
      const from = stageOf(key[1]), to = stageOf(key[2]);
      if (from && to) (isTransition ? transitions : leakage).push({ from, to, span: span(lines, at, rows[j + 1]?.at ?? until) });
    }
  }
  return { kind: 'core', whole, chapters: chapters.map(({ at }, i) => span(lines, at, chapters[i + 1]?.at ?? lines.length)),
    basics: span(lines, one + 1, details[look]!.at), appearance: span(lines, details[look]!.at, details[look + 1]?.at ?? two),
    base: span(lines, two + 1, common), common: span(lines, common, firstStage),
    stages: stages.map(({ at }, i) => span(lines, at, stages[i + 1]?.at ?? three)), facets, transitions, leakage,
    guardrails: topics.flatMap(({ key, at }, i) => key ? [{ key: normalizeTopic(key), span: span(lines, at, topics[i + 1]?.at ?? lines.length) }] : []),
  };
}

const cache = new Map<string, ParsedPersona>();
const CACHE_SIZE = 384;

/** Key by category and actual public source, not ID. Same-ID save edits and lore revisions cannot reuse stale ranges. */
export function parsePersona(category: CategoryCode, whole: string): ParsedPersona {
  const key = category + '\0' + whole;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  let parsed: ParsedPersona | undefined;
  if (category === 'npc_core') parsed = parseCore(whole, linesOf(whole));
  if (category === 'npc_archetype') {
    const lines = linesOf(whole);
    const modules = markers(lines, 0, lines.length, (label) => {
      if (label.charCodeAt(0) !== 0x3010) return undefined;
      const index = moduleNames.indexOf(archetypeHeadingRe.exec(label)?.[1] ?? '');
      return index < 0 ? undefined : index + 1;
    });
    if (ordered(modules, 5)) parsed = { kind: 'archetype', whole,
      modules: modules.map(({ at }, i) => span(lines, at, modules[i + 1]?.at ?? lines.length)),
      dialogue: lines.slice(modules[4]!.at + 1).filter(({ label }) => dialogue.test(label)),
    };
  }
  const result = Object.freeze(parsed ?? { kind: 'fallbackWhole', whole } as const);
  cache.set(key, result);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return result;
}

export function personaPaletteStage(stage: RelationStage): Tier {
  if (stage === 'xindong' || stage === 'qingxin' || stage === 'daolv') return 3;
  return stage === 'friendly' || stage === 'confidant' || stage === 'jiaoxin' ? 2 : 1;
}

export function relationStageForActor(snap: ReadSnapshot, id: string): RelationStage {
  const entity = snap.npcMeta?.[id]?.entityId ?? id;
  const stage = (other: string) => snap.state.relations.find(({ a, b }) =>
    (a === 'player' && b === other) || (b === 'player' && a === other))?.stage;
  return stage(entity) ?? (entity === id ? undefined : stage(id)) ?? 'stranger';
}

function slice(whole: string) {
  const parts: string[] = [];
  const spans: Span[] = [];
  const add = (text: string) => { if (text) parts.push(text); };
  return {
    add,
    take(range: Span | undefined) {
      if (!range) return;
      const raw = whole.slice(range.start, range.end);
      const text = raw.trim();
      if (!text) return;
      const start = range.start + raw.length - raw.trimStart().length;
      spans.push({ start, end: start + text.length });
      add(text);
    },
    finish(): PersonaSlice { return { text: parts.join('\n'), spans }; },
  };
}

function field(data: PersonaFields, key: string): string {
  const value = data?.[key];
  return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
}

export function personaNamecard(title: string, summary: string): string {
  const head = '【' + title + '】';
  return head + summary.replace(/\s+/gu, ' ').trim();
}

/** Stage-stable P1/P2. Deliberately don't use body_json.arc, tenderness or the mixed-stage voice bank here. */
export function slicePersonaStatic(persona: ParsedPersona, tier: 1 | 2, stage: RelationStage, fields?: PersonaFields, shift?: string): PersonaSlice {
  const { whole } = persona;
  const out = slice(whole);
  const addField = (label: string, key: string) => {
    const value = field(fields, key);
    if (value) out.add(label + '：' + value);
    return !!value;
  };
  const currentColor = shift?.replace(/\s+/gu, ' ').trim();
  if (currentColor) out.add('现世性情（以此为准）：' + currentColor);
  if (tier === 2 && persona.kind === 'core') {
    out.take(persona.basics);
    if (!addField('外貌', 'appearance')) out.take(persona.appearance);
    out.take(persona.base);
    out.take(persona.common);
    out.take(persona.stages[personaPaletteStage(stage) - 1]);
    const firm = stage === 'estranged' || stage === 'rival' || stage === 'nemesis';
    addField(firm ? '当前底线（勿越界）' : '底线', 'boundary');
  } else if (persona.kind === 'archetype') {
    if (!addField('身份', 'occupation')) out.take(persona.modules[0]);
    if (!addField('外貌', 'surface')) out.take(persona.modules[1]);
    if (!addField('行事缘由', 'motive')) out.take(persona.modules[2]);
    if (tier === 2) out.take(persona.modules[3]);
  } else if (persona.kind === 'core') {
    if (!addField('外貌', 'appearance')) out.take(persona.appearance);
    if (!addField('执念底色', 'obsession')) out.take(persona.base);
    if (!addField('日常习惯', 'habit')) out.take(persona.common);
  } else {
    // An unstructured legacy card is still readable. A malformed *staged* card must not re-open all palettes.
    if (!/(?:^|\n)\s*(?:[-*]\s+)?(?:\*\*)?【?第[二三]阶段/u.test(whole)) {
      out.take({ start: 0, end: whole.length });
    }
  }
  return out.finish();
}

export function slicePersonaDynamic(persona: ParsedPersona, tier: 1 | 2, stage: RelationStage, nav: Navigation): PersonaSlice {
  const out = slice(persona.whole);
  if (persona.kind === 'archetype') {
    if (persona.dialogue.length) out.add('口风参考：');
    for (const line of persona.dialogue) out.take(line);
  } else if (persona.kind === 'core') {
    const palette = personaPaletteStage(stage);
    const available = (range: Span | undefined) => {
      if (!range || palette === 3) return true;
      const text = persona.whole.slice(range.start, range.end);
      return !laterPalette.test(text) && (palette === 2 || !middlePalette.test(text));
    };
    if (tier === 1) {
      const sample = persona.facets[0]?.dialogue.find(available);
      if (sample) { out.add('口风参考：'); out.take(sample); }
      return out.finish();
    }
    // Facet number is not a relation tier. Only authored prerequisites can veto a facet signal.
    const allowsFacet = (facet: Facet) => available(facet.heading) && available(facet.trigger);
    const requested = persona.facets[(nav.activeFacet ?? 1) - 1];
    const facet = requested && allowsFacet(requested) ? requested : persona.facets.find(allowsFacet);
    if (!facet) return out.finish();
    const active = persona.facets.indexOf(facet) + 1;
    out.take(facet.heading);
    out.take(facet.trigger);
    if (available(facet.energy)) out.take(facet.energy);
    if (available(facet.body)) out.take(facet.body);
    if (available(facet.purpose)) out.take(facet.purpose);
    const dialogue = facet.dialogue.filter(available);
    if (dialogue.length) out.add('纯对话参考：');
    for (const line of dialogue) out.take(line);
    const matches = ({ from, to, span }: Bridge) => from === active && allowsFacet(persona.facets[to - 1]!) && available(span);
    const transition = requested !== facet || nav.transitionTo === undefined ? undefined
      : persona.transitions.find((bridge) => bridge.to === nav.transitionTo && matches(bridge));
    const leak = persona.leakage.find((bridge) => bridge.to === (nav.transitionTo ?? (active === 1 ? 2 : 1)) && matches(bridge))
      ?? persona.leakage.find(matches);
    out.take((transition ?? leak)?.span);
    const topic = nav.guardrailTopic ? normalizeTopic(nav.guardrailTopic) : '';
    if (topic) out.take(persona.guardrails.find(({ key, span }) => key === topic && available(span))?.span);
  }
  return out.finish();
}

/** P3 replaces the regular Z4 slice. Every unshown source section remains. */
export function expandPersona(persona: ParsedPersona, shown: PersonaSlice): string {
  const pieces: string[] = [];
  let from = 0;
  for (const { start, end } of [...shown.spans].sort((a, b) => a.start - b.start)) {
    if (start > from) pieces.push(persona.whole.slice(from, start));
    from = Math.max(from, end);
  }
  pieces.push(persona.whole.slice(from));
  return pieces.map((piece) => piece.trim()).filter(Boolean).join('\n');
}
