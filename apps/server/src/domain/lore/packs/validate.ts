import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareUtf16, expandSlotOwnership, isCrisisTag, LORE_PACK_BATCHES, MilestoneSchema, SeedBundleSchema } from '@wuyu/shared';
import type { BatchSpec, Milestone, SeedBundle } from '@wuyu/shared';
import { DEFAULT_SEED_FILE } from '../../../infra/paths/index.ts';
import { draftCanon, readCanonMapping } from '../write/canon-mapping.ts';
import type { CanonMapping } from '../write/canon-mapping.ts';
import { loadCanonSource, sha256 } from '../write/canon-source.ts';
import type { CanonSource } from '../write/canon-source.ts';
import { readScopeTree } from '../write/scope-tree.ts';
import type { ScopeTreeRules } from '../write/scope-tree.ts';
import { gate1 } from './gates/g1-schema.ts';
import { gate2, locationKinds } from './gates/g2-refs.ts';
import { countBoundSlots, gate3 } from './gates/g3-slots.ts';
import { compileGate4, lintVocabulary, redactionTerms } from './gates/g4-lint.ts';
import type { AuditAllowance } from './gates/g4-lint.ts';
import { auditQuota, gate5 } from './gates/g5-registry.ts';
import { makeRedactor } from './leak.ts';
import { readLintRules } from './lint-rules.ts';
import type { LintFiles } from './lint-rules.ts';
import { DEFAULT_PACK_ROOT } from './load.ts';
import type { LoadedPack, PackIndexFiles } from './load.ts';
import {
  discoverValidationPacks, packForComposition, PackValidationInputError, prepareValidationPack, readValidationUpstream,
  selectShard, validationView,
} from './validation-input.ts';
import type { PreparedPack } from './validation-input.ts';
import { issue } from './validation-types.ts';
import type { ActiveGate, BatchAudit, Gate, GateContext, Issue, PackMode, PackView, RefRow, ValidateReport } from './validation-types.ts';

export const P2_GATES = [1, 2, 3, 4, 5] as const satisfies readonly ActiveGate[];
export interface ValidateFiles extends PackIndexFiles, LintFiles { upstreamIndexFile?: string }
interface UpstreamCache { has(key: string): boolean; remember(key: string): void }
export interface ValidateOptions extends ValidateFiles {
  mode?: PackMode;
  batch?: string | undefined;
  shard?: string | undefined;
  milestone?: Milestone | undefined;
  gates?: readonly Gate[] | undefined;
  onAudit?: (sections: readonly BatchAudit[]) => void;
  onReady?: (input: PackValidationReady) => void;
  upstreamCache?: UpstreamCache;
}

/** The CLI owns Gate 6 because it is the only pack layer allowed to call context assembly. */
export interface PackValidationReady {
  canon: CanonSource;
  mapping: CanonMapping;
  rules: ScopeTreeRules;
  legacySeeds: SeedBundle;
  targetIds: ReadonlySet<string>;
  packs(): LoadedPack[];
  redactIssue(problem: Issue): Issue;
}

function readLocal<T>(what: string, load: () => T): T {
  try { return load(); }
  catch (error) {
    if (error instanceof PackValidationInputError) throw error;
    // File names, parser messages and diagnostics from source material might themselves contain a spoiler.
    throw new PackValidationInputError('不能读取或校验' + what + '，请检查本地文件');
  }
}
function closure(registry: readonly BatchSpec[]) {
  const rows = new Map(registry.map(({ code, dependsOn }) => [code, dependsOn]));
  const result = new Map<string, ReadonlySet<string>>();
  const walking = new Set<string>();
  const find = (code: string): ReadonlySet<string> => {
    const previous = result.get(code);
    if (previous) return previous;
    if (walking.has(code)) throw new PackValidationInputError('批次注册表的依赖成环');
    walking.add(code);
    const ancestors = new Set(rows.get(code));
    for (const parent of ancestors) for (const ancestor of find(parent)) ancestors.add(ancestor);
    walking.delete(code);
    result.set(code, ancestors);
    return ancestors;
  };
  for (const code of rows.keys()) find(code);
  return result;
}
function elapsed(start: number) {
  return Number((performance.now() - start).toFixed(3));
}

function *references(view: PackView) {
  for (const { entry } of view.catalog.entries) {
    if (entry.location_id) yield entry.location_id;
    if (entry.faction_id) yield entry.faction_id;
    for (const key of ['locations', 'npcs', 'factions', 'events'] as const) for (const id of entry.bind_json[key] ?? []) {
      if (entry.category !== 'event_tianmo' || key !== 'events' || !isCrisisTag(id)) yield id;
    }
  }
  for (const { value } of view.catalog.relations) { yield value.src; yield value.dst; }
  for (const { value } of view.catalog.facts) yield value.entry_id;
  for (const { scope_id } of view.meta?.scope_members ?? []) {
    if (scope_id.startsWith('location:') || scope_id.startsWith('faction:')) yield scope_id.split(':')[1]!;
  }
}

/** Offline validation only. Auditable receipts are opt-in, and filesystem writes stay in the CLI. */
export function validatePacks(options: ValidateOptions = {}): ValidateReport {
  const mode = options.mode ?? (options.shard !== undefined ? 'shard' : options.batch !== undefined ? 'batch' : 'all');
  const milestone = options.milestone ?? null;
  const requested = [...new Set<Gate>(options.gates ?? [...P2_GATES, 6])].sort((a, b) => a - b);
  if (!requested.length || requested.some((n) => !Number.isInteger(n) || n < 1 || n > 6)
    || milestone !== null && !MilestoneSchema.safeParse(milestone).success
    || (mode === 'shard') !== Boolean(options.shard) || (mode === 'batch') !== Boolean(options.batch)) {
    throw new PackValidationInputError('校验范围、里程碑或关号无效');
  }
  const root = options.packRoot ?? DEFAULT_PACK_ROOT;
  const registry = options.registry ?? LORE_PACK_BATCHES;
  const directories = readLocal('词条包目录', () => discoverValidationPacks(root, registry));
  const shard = options.shard ? selectShard(options.shard, directories, root) : null;
  const targetCode = shard?.code ?? options.batch;
  if (targetCode && !directories.some(({ batch }) => batch.code === targetCode)) {
    throw new PackValidationInputError('找不到指定批次目录');
  }
  const targets = new Set(targetCode ? [targetCode] : directories.map(({ batch }) => batch.code));
  const dependencies = closure(registry);
  const upstream = new Set<string>();
  for (const batch of targets) for (const dep of dependencies.get(batch) ?? []) upstream.add(dep);

  const source = readLocal('正典基线', () => loadCanonSource(options.canonDirectory));
  const mapping = readLocal('正典映射', () => readCanonMapping(options.mappingFile));
  const canon = readLocal('正典词条', () => draftCanon(source, mapping).entries);
  const scope = readLocal('作用域配置', () => readScopeTree(options.scopeTreeFile));
  const legacySeeds = readLocal('旧种子基线', () => SeedBundleSchema.parse(JSON.parse(
    readFileSync(options.legacySeedFile ?? DEFAULT_SEED_FILE, 'utf8').replace(/^\uFEFF/u, ''),
  )));
  const legacy = legacySeeds.entries;
  const indexed = mode === 'shard' ? readLocal('上游索引', () => readValidationUpstream(
    options.upstreamIndexFile ?? join(root, '_index', 'upstream-ids.json'), source.indexSha256,
  )) : null;

  const prepared = new Map<string, PreparedPack>();
  const failed = new Set<string>();
  for (const directory of directories) {
    try { prepared.set(directory.batch.code, prepareValidationPack(directory)); }
    catch { failed.add(directory.batch.code); }
  }
  const byCode = new Map<string, PackView>();
  const selected: PackView[] = [];
  for (const [code, pack] of prepared) {
    const view = validationView(pack, null, shard?.code === code ? shard.file : undefined);
    byCode.set(code, view);
    if (targets.has(code)) selected.push(milestone === null ? view
      : validationView(pack, milestone, shard?.code === code ? shard.file : undefined));
  }
  const refs = new Map<string, RefRow>(canon.map(({ id, category, region }) => [id, { category, region, batch: null, milestone: null }]));
  const onDisk = new Set(directories.map(({ batch }) => batch.code));
  for (const row of indexed?.entries ?? []) {
    // The index is a snapshot. For on-disk packs, authoritative bundle/shard data overrides it,
    // including removals. The index can also describe a published upstream not in this checkout.
    if (row.source === 'pack' && row.batch_code !== null && !onDisk.has(row.batch_code)) {
      refs.set(row.id, { category: row.category, region: row.region, batch: row.batch_code, milestone: row.milestone });
    }
  }
  for (const [code, pack] of byCode) for (const { entry, origin } of pack.catalog.entries) {
    if (entry.status === 'canon' && !refs.has(entry.id)) {
      refs.set(entry.id, { category: entry.category, region: entry.region, batch: code, milestone: origin?.milestone ?? null });
    }
  }
  const waihaiEntries = new Set<string>();
  const waihaiLocations = new Set<string>(scope.nodes.filter(({ id }) => id === 'region:waihai')
    .flatMap(({ lore_id }) => lore_id === null ? [] : [lore_id]));
  for (const [id, parent] of Object.entries(scope.derive.parentOverrides)) {
    const ref = refs.get(id);
    if (parent === 'region:waihai' && ref && locationKinds.has(ref.category)) waihaiLocations.add(id);
  }
  for (const pack of byCode.values()) for (const { scope_id, lore_id } of pack.meta?.scope_members ?? []) {
    if (scope_id !== 'region:waihai') continue;
    const row = pack.members.get(lore_id);
    if (!row) continue;
    // Only a member owned by this sidecar can grant the waihai exception.
    waihaiEntries.add(lore_id);
    if (locationKinds.has(row.entry.category)) waihaiLocations.add(lore_id);
  }
  // parseCanonSource verifies these reverse links against canon_index.json's slot_registry.
  const slots = new Map(source.entries.flatMap(({ index, slots }) => slots.map(({ slot_id }) => [slot_id, index.id] as const)));
  const ctx: GateContext = {
    mode, milestone, packs: selected, allPacks: [...byCode.values()], canon, legacy, scope, refs, dependencies,
    slots, slotOwners: expandSlotOwnership(), waihaiEntries, waihaiLocations,
  };
  const used = new Map<string, Map<string, AuditAllowance>>();
  const sections: ValidateReport['gates'] = [];
  const issues: Issue[] = [];
  const report: ValidateReport = {
    ok: false, mode, milestone, gates: sections, issues,
    stats: {
      entries: selected.reduce((count, pack) => count + pack.entries.length, 0),
      batches: selected.length, slotsBound: countBoundSlots(ctx),
    },
  };
  let inputRules: ReturnType<typeof readLintRules> | undefined;
  const lintRules = () => inputRules ??= readLocal('反污染规则', () => readLintRules(join(DEFAULT_PACK_ROOT, '_rules'), options));
  let vocabulary: ReturnType<typeof lintVocabulary> | undefined;
  // An earlier milestone may legitimately be referenced even outside the wave's declared dependency closure.
  const forSmoke = requested.includes(6) && options.onReady !== undefined;
  if (forSmoke && mode !== 'all') {
    const visited = new Set<string>();
    const addDependencies = (code: string) => {
      if (visited.has(code)) return;
      visited.add(code);
      const pack = byCode.get(code);
      if (!pack) return;
      for (const id of references(pack)) {
        const ref = refs.get(id);
        if (!ref?.batch || targets.has(ref.batch)) continue;
        if (!onDisk.has(ref.batch)) {
          issues.push(issue(2, 'upstream_invalid', '沙盒缺少实际引用的上游批次文件，请补齐上游后再试', { batch: ref.batch }));
          continue;
        }
        upstream.add(ref.batch);
        for (const ancestor of dependencies.get(ref.batch) ?? []) upstream.add(ancestor);
        addDependencies(ref.batch);
      }
    };
    for (const code of targets) addDependencies(code);
    for (const code of upstream) addDependencies(code);
  }
  const run = (gate: ActiveGate, current: GateContext, main: boolean) => {
    if (gate !== 4) return ({ 1: gate1, 2: gate2, 3: gate3, 5: gate5 })[gate](current);
    const rules = lintRules();
    const lexicon = lintVocabulary(current, mapping.leakTerms.deny);
    if (main) vocabulary = lexicon;
    const lint = readLocal('反污染正则', () => compileGate4(current, rules, lexicon));
    return lint(current, main ? used : new Map());
  };
  for (const { batch } of directories) {
    if (upstream.has(batch.code) && (failed.has(batch.code) || !prepared.get(batch.code)?.merged)) {
      issues.push(issue(1, 'upstream_invalid', '上游批次缺少可读取的合并稿、侧车或分片，请先完成合并', { batch: batch.code }));
    }
  }
  if (!issues.length && upstream.size) {
    const upstreamPacks = ctx.allPacks.filter(({ batch }) => upstream.has(batch.code));
    if (upstreamPacks.length) {
      const before = { ...ctx, mode: 'batch' as const, milestone: null, packs: upstreamPacks, allPacks: upstreamPacks };
      const cache = mode === 'shard' ? options.upstreamCache : undefined;
      // Bump this namespace if a gate changes. A shard edited without updating pack-meta also invalidates the receipt.
      const key = cache && sha256(JSON.stringify(['wuyu-upstream-v1',
        upstreamPacks.map(({ batch }) => {
          const pack = prepared.get(batch.code)!;
          return [batch.code, pack.merged?.sha256, pack.metaSha256, pack.shardDocs.map(({ origin, sha256 }) => [origin?.file, sha256])];
        }), sha256(JSON.stringify(registry)), source.indexSha256, source.planSha256, mapping, scope, legacySeeds,
        lintRules().digest, [...refs], [...waihaiEntries], [...waihaiLocations],
      ]));
      if (!key || !cache?.has(key)) {
        const upstreamIssues = P2_GATES.flatMap((gate) => run(gate, before, false));
        const first = upstreamIssues.find(({ severity }) => severity === 'error');
        if (first) {
          issues.push({ ...first, code: 'upstream_invalid', field: null, entry_id: null, shard: null,
            message: '已存在的上游批次未通过 1–5 关，请先校验并修复上游' });
          issues.push(...upstreamIssues);
        } else if (key) cache?.remember(key);
      }
    }
  }
  if (issues.length) {
    for (const gate of requested) sections.push({ gate, ok: false, ms: 0, skipped: gate === 6 ? 'pending_p3' : 'upstream_invalid' });
  } else {
    for (const code of targets) {
      if (failed.has(code) || mode !== 'shard' && !prepared.get(code)?.merged) {
        throw new PackValidationInputError('批次 ' + code + ' 的合并稿、侧车或分片不可读，请检查或先运行 lore:merge');
      }
    }
    for (const gate of requested) {
      if (gate === 6) { sections.push({ gate, ok: false, ms: 0, skipped: 'pending_p3' }); continue; }
      const start = performance.now();
      const found = run(gate, ctx, true);
      issues.push(...found);
      sections.push({ gate, ok: !found.some(({ severity }) => severity === 'error'), ms: elapsed(start) });
    }
  }
  report.ok = !issues.some(({ severity }) => severity === 'error');
  const redactor = () => {
    vocabulary ??= lintVocabulary(ctx, mapping.leakTerms.deny);
    return makeRedactor(redactionTerms(vocabulary));
  };
  const applyRedaction = (redact: (input: string) => string, problem: Issue): Issue => ({ ...problem,
    entry_id: problem.entry_id === null ? null : redact(problem.entry_id),
    shard: problem.shard === null ? null : redact(problem.shard), field: problem.field === null ? null : redact(problem.field),
  });
  if (issues.length || options.onAudit) {
    const redact = redactor();
    for (let i = 0; i < issues.length; i++) issues[i] = applyRedaction(redact, issues[i]!);
    options.onAudit?.(selected.map((pack): BatchAudit => ({
      batch: pack.batch.code, directory: pack.directory, quotas: auditQuota(ctx, pack),
      allowances: [...used.get(pack.batch.code)?.values() ?? []].map(({ source, rule, term, reason, entry_id }) => ({
        source, rule, term: redact(term), reason: redact(reason), entry_id: entry_id === undefined ? null : redact(entry_id),
      })),
    })));
  }
  if (report.ok && options.onReady) {
    let redact: ReturnType<typeof makeRedactor> | undefined;
    options.onReady({ canon: source, mapping, rules: scope, legacySeeds,
      targetIds: new Set(selected.flatMap(({ entries }) => entries.map(({ entry }) => entry.id))),
      redactIssue: (problem) => applyRedaction(redact ??= redactor(), problem),
      packs: () => {
        const included = new Set([...upstream, ...targets]);
        const result: LoadedPack[] = [];
        const seen = new Set<string>();
        const visit = (code: string) => {
          if (seen.has(code) || !included.has(code) || !onDisk.has(code)) return;
          seen.add(code);
          for (const parent of dependencies.get(code) ?? []) visit(parent);
          result.push(packForComposition(prepared.get(code)!, byCode.get(code)!, shard?.code === code ? shard.file : undefined));
        };
        for (const code of [...included].sort(compareUtf16)) visit(code);
        return result;
      },
    });
  }
  return report;
}
