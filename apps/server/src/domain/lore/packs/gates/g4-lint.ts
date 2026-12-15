import { ART_GRADES, isCrisisTag, REALM_MAJORS, REALM_PHASES, TREASURE_GRADES } from '@wuyu/shared';
import type { LintRuleId } from '@wuyu/shared';
import { collectLeakCandidates, normalizeLeakText } from '../../write/canon-mapping.ts';
import { canonLeakTerms, fingerprint, maskLabel, originalSpans, publicFields } from '../leak.ts';
import { allowanceLookup, compileLint } from '../lint-rules.ts';
import type { LiteralRegistration, UsedAllowance, readLintRules } from '../lint-rules.ts';
import { issue, place } from '../validation-types.ts';
import type { GateContext, Issue, IssuePlace, PackView } from '../validation-types.ts';
import { object, rows } from './g1-schema.ts';

const machineValues = new Map<string, ReadonlySet<string>>([
  ['body_json.stage', new Set(REALM_MAJORS)], ['body_json.entryRealm', new Set(REALM_MAJORS)],
  ['body_json.phase', new Set(REALM_PHASES)], ['body_json.entryPhase', new Set(REALM_PHASES)],
  ['body_json.grade', new Set([...ART_GRADES, ...TREASURE_GRADES])],
  ['body_json.path', new Set(['zheng', 'neutral', 'mo'])], ['body_json.sectTag', new Set(['hehuan', 'gu'])],
  ['body_json.art', new Set(['talisman', 'puppet', 'gu', 'music_incense'])],
  ['body_json.certainty', new Set(['unverified', 'contested', 'corroborated'])],
  ['body_json.gender', new Set(['male', 'female', 'spirit'])],
  ['body_json.tierRole', new Set(['living_legend', 'sect_pillar', 'mid_backbone', 'rising_star', 'wandering_hero'])],
]);
// V2.1 §3.4: B22 adventures sharing one location are mutually exclusive through this machine key.
const ADV_SLOT_GROUP_KEY = /^adv_slot:[a-z0-9_.-]+$/u;

const spoilerRules = new Set<LintRuleId>(['leak_term', 'guard_term']);
const messages: Record<LintRuleId, string> = {
  leak_term: '公开字段命中正典剧透词', guard_term: '公开字段命中词条包里层词',
  banned_hard: '命中硬禁词规则', banned_soft: '命中套话词表',
  cleaning_artifact: '含输出或展示清洗残留', admin_division: '疑似州郡省县的行政区划命名',
  numeric_grade: '使用旧数字品阶', xuanhuang_grade: '使用旧天地玄黄品阶',
  legacy_prototype: '沿用了旧种子原型名', forbidden_theme: '触及创作红线或正典封顶数量',
  modern_slang: '含现代网络用语或表情符号', ascii_abbrev: '含未登记的英文缩写或词汇',
  disambiguation: '专名定名或搭配与正典不符',
};

interface Guard {
  batch: string; entryId: string | undefined; term: string; key: string; field: string; hidden: string | null;
}
export function lintVocabulary(ctx: GateContext, deny: readonly string[]) {
  const denied = new Map(deny.map((term) => [normalizeLeakText(term), term]));
  const canon = [...canonLeakTerms(ctx.canon, ctx.legacy).values()].flat();
  const guards: Guard[] = [];
  const auto = new Map<string, string>();
  const privateForRedaction = new Set<string>();
  const candidates = new Map<string, ReadonlyMap<string, string>>();
  const classify = (text: string) => {
    let result = candidates.get(text);
    if (!result) candidates.set(text, result = collectLeakCandidates(text, { allow: [], deny }));
    return result;
  };
  for (const pack of ctx.allPacks) {
    // Keep raw registrations for redaction even when another sidecar field makes the Schema fail.
    for (const [i, item] of rows(object(pack.rawMeta).leak_terms_guard).entries()) {
      const row = object(item);
      const id = typeof row.entry_id === 'string' ? row.entry_id : undefined;
      const entry = id === undefined ? undefined : pack.members.get(id) ?? pack.unmerged.get(id);
      for (const [j, term] of rows(row.terms).entries()) if (typeof term === 'string') {
        guards.push({ batch: pack.batch.code, entryId: id, term, key: normalizeLeakText(term.trim()),
          field: 'pack-meta.leak_terms_guard.' + i + '.terms.' + j, hidden: entry?.entry.content_secret ?? null });
      }
    }
    for (const text of pack.rawSecrets) for (const term of classify(text).values()) privateForRedaction.add(term);
    for (const { entry } of pack.catalog.entries) if (entry.content_secret) {
      for (const [key, term] of classify(entry.content_secret)) {
        if (!auto.has(key)) auto.set(key, term);
      }
    }
  }
  return { denied, canon, guards, auto, privateForRedaction };
}

type Vocabulary = ReturnType<typeof lintVocabulary>;
export function compileGate4(ctx: GateContext, rules: ReturnType<typeof readLintRules>, vocab: Vocabulary) {
  const declared = new Map<string, string>();
  for (const { key, term } of vocab.guards) if (!declared.has(key)) declared.set(key, term);
  const literals: LiteralRegistration[] = [
    ...vocab.canon.map((term): LiteralRegistration => ({ rule: 'leak_term', term })),
    ...[...declared.values(), ...vocab.auto.values()].map((term): LiteralRegistration => ({ rule: 'guard_term', term })),
    ...ctx.legacy.map(({ title: term }): LiteralRegistration => ({ rule: 'legacy_prototype', term })),
  ];
  const lint = compileLint(rules, literals);
  const publicSeen = new Set<string>();
  const baselineSeen = new Set<string>();
  const mark = (text: string, into: Set<string>) => {
    for (const { id } of lint.literals(text).matches) if (declared.has(id) || vocab.auto.has(id)) into.add(id);
  };
  for (const entry of [...ctx.canon, ...ctx.legacy]) for (const { text } of publicFields(entry)) mark(text, baselineSeen);
  for (const id of baselineSeen) publicSeen.add(id);
  const globalAllowance = allowanceLookup(rules.allowances, 'global');
  const hiddenMatches = new Map<string, Set<string>>();

  return (current: GateContext, used: Map<string, Map<string, UsedAllowance | CanonAllowance>>): Issue[] => {
    const result: Issue[] = [];
    const selected = new Map(current.packs.map((pack) => [pack.batch.code, pack]));
    const inspectedPublic = new Set<string>(publicSeen);

    for (const full of current.allPacks) {
      const wanted = selected.get(full.batch.code);
      const batch = full.batch.code;
      const wantedEntries = new Set(wanted?.entries.map(({ entry }) => entry));
      const wantedRelations = new Set(wanted?.relations.map(({ value }) => value));
      const wantedFacts = new Set(wanted?.facts.map(({ value }) => value));
      const local = allowanceLookup(full.meta?.lint_allow ?? [], 'batch');
      const record = (row: UsedAllowance | CanonAllowance) => {
        let tracked = used.get(batch);
        if (!tracked) used.set(batch, tracked = new Map());
        const key = JSON.stringify([row.source, row.rule, row.term, row.entry_id, row.reason]);
        tracked.set(key, row);
      };
      type Density = { chars: number; hits: Issue[] };
      const density = (): Density => ({ chars: 0, hits: [] });
      const finish = ({ chars, hits }: Density) => {
        const severe = hits.length * 1000 > 2 * Math.max(1000, chars);
        for (const hit of hits) result.push(severe ? {
          ...hit, severity: 'error', message: hit.message + '，每千字超过 2 次',
        } : hit);
      };
      const scan = (text: string, level: 'public' | 'secret' | 'meta', at: IssuePlace | undefined, tally: Density) => {
        const literals = lint.literals(text);
        if (!at) {
          if (level === 'public') for (const { id } of literals.matches) {
            if (declared.has(id) || vocab.auto.has(id)) inspectedPublic.add(id);
          }
          return;
        }
        tally.chars += [...text].length;
        const match = (rule: LintRuleId, term: string, key?: string, offset?: number, length?: number) => {
          const isSpoiler = spoilerRules.has(rule);
          if (!isSpoiler) {
            const waiver = local(rule, term, at.entry_id) ?? globalAllowance(rule, term, at.entry_id);
            if (waiver) { record(waiver); return; }
            const hit = issue(4, 'G4.' + rule, messages[rule], at, rule === 'banned_soft' ? 'warn' : 'error');
            if (rule === 'banned_soft') tally.hits.push(hit);
            else result.push(hit);
            return;
          }
          if (level !== 'public') return;
          const denied = key && vocab.denied.get(key);
          if (denied) {
            record({ rule, term: denied, reason: '正典映射登记为公开短语', source: 'canon_mapping' });
            return;
          }
          // Legacy/canon public terms are not private automatic candidates. A draft pack cannot
          // declassify a private candidate simply by putting it into another public field.
          if (rule === 'guard_term' && key && !declared.has(key) && baselineSeen.has(key)) return;
          const start = offset ?? 0;
          const end = start + (length ?? 0);
          if (spans === undefined) spans = originalSpans(text, literals.normalized);
          const [a, b] = spans ? spans(start, end) : [start, end];
          const masked = fingerprint(term);
          result.push({ ...issue(4, 'G4.' + rule, messages[rule] + ' ' + maskLabel(masked)
            + '，' + (spans ? '原字段' : '归一化后') + ' UTF-16 [' + a + ', ' + b + ')', at), masked });
        };
        let spans: ReturnType<typeof originalSpans> | undefined;
        for (const { id, offset, length } of literals.matches) {
          if (level === 'public' && (declared.has(id) || vocab.auto.has(id))) inspectedPublic.add(id);
          for (const [rule, term] of literals.table.get(id) ?? []) {
            if (level === 'meta' && rule !== 'banned_hard' && rule !== 'modern_slang') continue;
            match(rule, term, id, offset, length);
          }
        }
        const field = at.field ?? '';
        const machine = lint.asciiAllowed(field, text) || (machineValues.get(field)?.has(text) ?? false)
          || field === 'group_key' && (ADV_SLOT_GROUP_KEY.test(text) || (batch === 'B23' && isCrisisTag(text)))
          || field.startsWith('canon_facts.') && current.refs.has(text);
        for (const { rule, term } of lint.patterns(text, level, machine)) match(rule, term);
        if (level !== 'meta' && lint.cleaningChanged(text)) match('cleaning_artifact', '清洗残留');
      };
      for (const row of full.catalog.entries) {
        const tally = density();
        const active = wantedEntries.has(row.entry);
        for (const { text, field } of publicFields(row.entry)) scan(text, 'public', active ? place(full, row, field) : undefined, tally);
        if (active && row.entry.content_secret) scan(row.entry.content_secret, 'secret', place(full, row, 'content_secret'), tally);
        finish(tally);
      }
      for (const { value, origin, field } of full.catalog.relations) if (value.note !== null) {
        const tally = density();
        scan(value.note, 'public', wantedRelations.has(value) ? { batch, shard: origin?.file, entry_id: value.src, field: field + '.note' } : undefined, tally);
        finish(tally);
      }
      for (const { value, origin, field } of full.catalog.facts) {
        const tally = density();
        for (const key of ['subject', 'predicate', 'object'] as const) scan(value[key], 'public', wantedFacts.has(value)
          ? { batch, shard: origin?.file, entry_id: value.entry_id, field: field + '.' + key } : undefined, tally);
        finish(tally);
      }
      if (wanted) {
        for (const [i, row] of rows(object(full.rawMeta).lint_allow).entries()) {
          const { reason, entry_id } = object(row);
          if (typeof reason === 'string') {
            const entryId = typeof entry_id === 'string' ? entry_id : undefined;
            scan(reason, 'meta', { batch, entry_id: entryId, field: 'pack-meta.lint_allow.' + i + '.reason' }, density());
          }
        }
      }
    }
    for (const { batch, term, key, entryId, field, hidden } of vocab.guards) {
      if (!selected.has(batch)) continue;
      let found = hidden === null ? undefined : hiddenMatches.get(hidden);
      if (!found && hidden !== null) {
        found = new Set(lint.literals(hidden).matches.map(({ id }) => id));
        hiddenMatches.set(hidden, found);
      }
      if (!key || !found?.has(key) || inspectedPublic.has(key)) {
        const masked = fingerprint(term);
        const lead = found?.has(key) ? '登记的里层词已出现在公开语料中' : '登记的里层词未出现在本条里层正文中';
        result.push({
          ...issue(4, 'G4.guard_invalid', lead + ' ' + maskLabel(masked), {
            batch, entry_id: entryId, field, shard: entryId ? selected.get(batch)?.members.get(entryId)?.origin?.file : undefined,
          }), masked,
        });
      }
    }
    return result;
  };
}

type CanonAllowance = { source: 'canon_mapping'; rule: LintRuleId; term: string; entry_id?: undefined; reason: string };
export type AuditAllowance = UsedAllowance | CanonAllowance;

export const redactionTerms = (vocab: Vocabulary) => [
  ...vocab.canon, ...vocab.guards.map(({ term }) => term), ...vocab.privateForRedaction,
];
