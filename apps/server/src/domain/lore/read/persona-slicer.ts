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

function linesOf(text: string): Line[] {
  let offset = 0;
  return text.split('\n').map((raw) => {
    const start = offset;
    offset += raw.length + 1;
    const line = raw.trimEnd();
    return { start, end: start + line.length,
      label: line.trimStart().replace(/^(?:[-*]\s+|#{1,6}\s+)/u, '').replace(/^\*\*(.*)\*\*$/u, '$1') };
  });
}

function markers<T>(lines: readonly Line[], first: number, last: number, match: (label: string) => T | undefined): Marker<T>[] {
  const result: Marker<T>[] = [];
  for (let at = first; at < last; at++) {
    const key = match(lines[at]!.label);
    if (key !== undefined) result.push({ at, key });
  }
  return result;
}

function span(lines: readonly Line[], first: number, last: number): Span {
  const start = lines[first]?.start ?? lines.at(-1)?.end ?? 0;
  return { start, end: last > first ? lines[last - 1]!.end : start };
}

const ordered = (rows: readonly Marker<number>[], count: number) => rows.length === count && rows.every(({ key }, i) => key === i + 1);
const normalizeTopic = (value: string) => value.normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu, '').replace(/^关于/u, '');

function parseCore(whole: string, lines: readonly Line[]): ParsedPersona | undefined {
  const chapters = markers(lines, 0, lines.length, (label) => {
    const number = /^【([一二三四])\s*[·・]\s*[^】]+】$/u.exec(label)?.[1];
    return number ? numbers[number as keyof typeof numbers] : undefined;
  });
  if (!ordered(chapters, 4)) return;
  const [one, two, three, four] = chapters.map(({ at }) => at) as [number, number, number, number];
  const details = markers(lines, one + 1, two, (label) => /^(?:基本信息|外貌特征|特征外貌|背景设定|关系设定)[：:]?$/u.test(label) ? label : undefined);
  const look = details.findIndex(({ key }) => /外貌/u.test(key));
  const stages = markers(lines, two + 1, three, (label) => stageOf(stageHeading.exec(label)?.[1]));
  const faces = markers(lines, three + 1, four, (label) => stageOf(facetHeading.exec(label)?.[1]));
  const supplements = markers(lines, three + 1, four, (label) =>
    /^(?:面与面之间的)?(过渡|渗透)[：:]?$/u.exec(label)?.[1]);
  const topics = markers(lines, four + 1, lines.length, (label) =>
    /^(关于[^：:]+)[：:]/u.exec(label)?.[1] ?? (/^(?:性格调色盘)?总结(?:[：:]|$)/u.test(label) ? '' : undefined));
  if (look < 0 || !ordered(stages, 3) || !ordered(faces, 3) || !supplements.length || !topics.some(({ key }) => key)) return;

  const firstStage = stages[0]!.at;
  const common = markers(lines, two + 1, firstStage, (label) =>
    /^(?:跨阶段[^：:]*|(?:底色|通用)衍生一)(?:[：:]|$)/u.test(label) ? true : undefined)[0]?.at ?? firstStage;
  const facets = faces.map(({ at }, i): Facet => {
    const until = faces[i + 1]?.at ?? supplements[0]!.at;
    const parts = markers(lines, at + 1, until, (label) => /^(触发条件|能量状态|语料|身体行为模式|功能)(?:[（(：:]|$)/u.exec(label)?.[1]);
    const byKey = new Map(parts.map(({ key, at: start }, j) => [key, span(lines, start, parts[j + 1]?.at ?? until)]));
    const speech = parts.findIndex(({ key }) => key === '语料');
    const speechLines = speech < 0 ? [] : lines.slice(parts[speech]!.at + 1, parts[speech + 1]?.at ?? until);
    return { heading: span(lines, at, at + 1), trigger: byKey.get('触发条件'), energy: byKey.get('能量状态'),
      body: byKey.get('身体行为模式'), purpose: byKey.get('功能'), dialogue: speechLines.filter(({ label }) => dialogue.test(label)) };
  });
  const transitions: Bridge[] = [];
  const leakage: Bridge[] = [];
  for (const [i, group] of supplements.entries()) {
    const isTransition = group.key === '过渡';
    const until = supplements[i + 1]?.at ?? four;
    const rows = markers(lines, group.at + 1, until, (label) => (isTransition
      ? /^第([一二三])面(?:\s*→\s*|转向?|到)第([一二三])面/u
      : /^第([一二三])面(?:运行)?中第([一二三])面/u).exec(label) ?? undefined);
    for (const [j, { at, key }] of rows.entries()) {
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
      const index = moduleNames.indexOf(/^【([^】]+)】$/u.exec(label)?.[1] ?? '');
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

function cut(text: string, limit: number): string {
  if (limit <= 0) return '';
  if (text.length <= limit) return text;
  let end = limit;
  if (/[\uD800-\uDBFF]/u.test(text.charAt(end - 1))) end--;
  const head = text.slice(0, end);
  // Choose a close sentence boundary, not an early subsection heading or a one-line color label.
  const stop = Math.max(head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'), head.lastIndexOf('；'), head.lastIndexOf('\n'));
  return (stop >= end * 0.72 ? head.slice(0, stop + 1) : head).trimEnd();
}

function slice(whole: string) {
  const parts: string[] = [];
  const spans: Span[] = [];
  const add = (text: string) => { if (text) parts.push(text); };
  return {
    add,
    take(range: Span | undefined, limit = Infinity) {
      if (!range) return;
      const raw = whole.slice(range.start, range.end);
      const text = cut(raw.trim(), limit);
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

export function personaNamecard(title: string, summary: string, limit = 120): string {
  const head = '【' + cut(title, 40) + '】';
  return head + cut(summary.replace(/\s+/gu, ' ').trim(), limit - head.length);
}

/** Stage-stable P1/P2. Deliberately don't use body_json.arc, tenderness or the mixed-stage voice bank here. */
export function slicePersonaStatic(persona: ParsedPersona, tier: 1 | 2, stage: RelationStage, fields?: PersonaFields, shift?: string): PersonaSlice {
  const { whole } = persona;
  const out = slice(whole);
  const addField = (label: string, key: string, limit: number) => {
    const value = field(fields, key);
    if (value) out.add(label + '：' + cut(value, limit));
    return !!value;
  };
  const currentColor = shift?.replace(/\s+/gu, ' ').trim();
  if (currentColor) out.add('现世性情（以此为准）：' + cut(currentColor, 180));
  if (tier === 2 && persona.kind === 'core') {
    out.take(persona.basics, 130);
    if (!addField('外貌', 'appearance', 120)) out.take(persona.appearance, 120);
    out.take(persona.base, 85);
    out.take(persona.common, 95);
    out.take(persona.stages[personaPaletteStage(stage) - 1], 235);
    const firm = stage === 'estranged' || stage === 'rival';
    addField(firm ? '当前底线（勿越界）' : '底线', 'boundary', 100);
  } else if (persona.kind === 'archetype') {
    if (!addField('身份', 'occupation', 85)) out.take(persona.modules[0], 80);
    if (!addField('外貌', 'surface', 105)) out.take(persona.modules[1], 105);
    if (!addField('行事缘由', 'motive', 95)) out.take(persona.modules[2], 95);
    if (tier === 2) out.take(persona.modules[3], 150);
  } else if (persona.kind === 'core') {
    if (!addField('外貌', 'appearance', 105)) out.take(persona.appearance, 105);
    if (!addField('执念底色', 'obsession', 95)) out.take(persona.base, 95);
    if (!addField('日常习惯', 'habit', 95)) out.take(persona.common, 95);
  } else {
    // An unstructured legacy card is still readable. A malformed *staged* card must not re-open all palettes.
    if (!/(?:^|\n)\s*(?:[-*]\s+)?(?:\*\*)?【?第[二三]阶段/u.test(whole)) {
      out.take({ start: 0, end: whole.length }, tier === 2 ? Infinity : 280);
    }
  }
  return out.finish();
}

export function slicePersonaDynamic(persona: ParsedPersona, tier: 1 | 2, stage: RelationStage, nav: Navigation): PersonaSlice {
  const out = slice(persona.whole);
  if (persona.kind === 'archetype') {
    if (persona.dialogue.length) out.add('口风参考：');
    for (const line of persona.dialogue.slice(0, tier === 1 ? 1 : 5)) out.take(line);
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
    out.take(facet.trigger, 74);
    if (available(facet.energy)) out.take(facet.energy, 48);
    if (available(facet.body)) out.take(facet.body, 108);
    if (available(facet.purpose)) out.take(facet.purpose, 55);
    const dialogue = facet.dialogue.filter(available);
    if (dialogue.length) out.add('纯对话参考：');
    for (const line of dialogue) out.take(line);
    const matches = ({ from, to, span }: Bridge) => from === active && allowsFacet(persona.facets[to - 1]!) && available(span);
    const transition = requested !== facet || nav.transitionTo === undefined ? undefined
      : persona.transitions.find((bridge) => bridge.to === nav.transitionTo && matches(bridge));
    const leak = persona.leakage.find((bridge) => bridge.to === (nav.transitionTo ?? (active === 1 ? 2 : 1)) && matches(bridge))
      ?? persona.leakage.find(matches);
    out.take((transition ?? leak)?.span, 85);
    const topic = nav.guardrailTopic ? normalizeTopic(nav.guardrailTopic) : '';
    if (topic) out.take(persona.guardrails.find(({ key, span }) => key === topic && available(span))?.span, 128);
  }
  return out.finish();
}

/** P3 replaces the regular Z4 slice. Every unshown source character remains, including clipped paragraph tails. */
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
