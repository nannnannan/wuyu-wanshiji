import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_PACK_ROOT, validatePacks } from '../../../apps/server/src/domain/lore/repository.ts';
import type { Gate, ValidateOptions, ValidateReport } from '../../../apps/server/src/domain/lore/repository.ts';
import { WORKSPACE_ROOT } from '../../../apps/server/src/infra/paths/index.ts';
import { LORE_PACK_BATCHES } from '../../../packages/shared/src/index.ts';
import type { BatchSpec, Milestone, PackMetaInput, SeedBundleInput } from '../../../packages/shared/src/index.ts';
import { tempDirectory } from '../../helpers.ts';

const prose = '这段正文仅供检查程序使用。';
const bodyByCategory: Record<BatchSpec['category'], object> = {
  law_cosmology: { principle: prose, scope: [], limits: [] },
  realm_tribulation: { stage: 'lianqi', signs: [], lifespanYears: null, trial: prose },
  obsession_heart: { motif: prose, trigger: prose, states: [], release: prose },
  calendar_custom: { season: 0, solarTerm: 0, custom: prose, etiquette: prose },
  currency_trade: { unit: prose, rates: { middle: 1, upper: 2 }, anchors: [] },
  natal_talent: { gift: prose, benefits: [], tradeoff: prose, tell: prose },
  location_city: { landscape: prose, landmarks: [], livelihoods: [], hospitality: prose },
  secret_realm: { entryRealm: 'lianqi', window: prose, dangers: [], resources: [] },
  celestial_court: { office: prose, jurisdiction: [], duties: [], limits: [] },
  underworld_reincarnation: { office: prose, procedure: [], legacy: prose, limits: [] },
  sect_force: { mandate: prose, practice: prose, customs: [], boundary: prose },
  herb_flora: { habitat: prose, season: prose, nature: prose, uses: [] },
  spirit_beast: { habitat: prose, habits: [], intelligence: prose, yields: [], bond: prose },
  material_ore: { origin: prose, properties: [], processing: prose, applications: [] },
  art_technique: { path: 'zheng', entryRealm: 'lianqi', practice: prose, effects: [], risks: [] },
  treasure_artifact: { grade: 'fanqi', materials: [], care: prose, effect: prose },
  pill_medicine: { entryRealm: 'lianqi', ingredients: [], preparation: prose, sensation: prose, limits: [] },
  formation_array: { materials: [], anchor: prose, exit: prose, effect: prose, failure: prose },
  talisman_puppet_gu: { art: 'gu', materials: [], method: prose, purpose: prose, boundary: prose },
  npc_core: { appearance: prose, obsession: prose, habit: prose, tenderness: prose, boundary: prose, voice: [prose, prose, prose], arc: prose },
  npc_archetype: { occupation: prose, surface: prose, motive: prose, contradiction: prose, voice: prose },
  event_adventure: { trigger: prose, beats: [], choices: [], consequence: prose },
  event_tianmo: { omens: [], phases: [], response: [], aftermath: prose },
  rumor_lore: { teller: prose, rumor: prose, certainty: 'unverified', hook: prose },
};
const fixtureSpec = (code: string) => LORE_PACK_BATCHES.find((row) => row.code === code)!;
const directoryName = (spec: BatchSpec) => spec.code + '_' + spec.category;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
export const jsonBytes = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
export const loadJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
export const readCanonSlots = () => loadJson<{ slot_registry: Record<string, string> }>(
  join(WORKSPACE_ROOT, '世界观正典', 'canon_index.json')).slot_registry;
export const privateFront = { flags: ['test.private'], profiles: ['narrator'] };
export const entries = (length: number, make: (index: number) => TestEntry) => Array.from({ length }, (_, i) => make(i));
export const codes = (report: ValidateReport) => report.issues.map(({ code }) => code);
type TestEntry = { id: string; title: string; body_json: object } & Record<string, unknown>;
type TestBundle = { entries: TestEntry[]; lore_relations: SeedBundleInput['lore_relations']; canon_facts: SeedBundleInput['canon_facts'] };

export function makeEntry(code: string, i: number, override: Record<string, unknown> = {}): TestEntry {
  const spec = fixtureSpec(code);
  const region = spec.fixed?.region ?? (code === 'B07' ? 'dongcang' : 'global');
  const title = '程序测试专用条目' + code.slice(1) + '号' + i;
  return {
    id: spec.idPrefix + '.' + region + '.sample_' + i,
    title, region, category: spec.category, alignment: spec.fixed?.alignment ?? 'none', batch_id: directoryName(spec),
    summary_compact: '这是用来检查词条工具的测试记录。', content_core: prose,
    body_json: structuredClone(bodyByCategory[spec.category]), keys: [], ...override,
  };
}
export const bundle = (entries: TestEntry[], extras: Partial<Omit<TestBundle, 'entries'>> = {}): TestBundle => ({
  entries, lore_relations: [], canon_facts: [], ...extras,
});
export const shard = (no: number, milestone: Milestone, bundle: TestBundle) =>
  ({ no, milestone, bundle, file: 'S' + String(no).padStart(2, '0') + '_m' + milestone[1] + '_validation.bundle.json' });

export function lab() {
  const temp = tempDirectory();
  const packRoot = temp.path;
  const registry = LORE_PACK_BATCHES.map((spec) => ({ ...spec, shardSize: { min: 1, max: 50 } }));
  const files = { packRoot, registry, upstreamIndexFile: join(DEFAULT_PACK_ROOT, '_index', 'upstream-ids.json') };
  const tune = (code: string, options: Partial<BatchSpec>) => {
    const i = registry.findIndex((row) => row.code === code);
    registry[i] = { ...registry[i]!, ...options };
  };
  const build = (code: string, parts: readonly ReturnType<typeof shard>[], opts: {
    meta?: Partial<PackMetaInput>; merged?: TestBundle | false;
  } = {}) => {
    const spec = fixtureSpec(code);
    const dir = join(packRoot, directoryName(spec));
    const shardsDir = join(dir, 'shards');
    mkdirSync(shardsDir, { recursive: true });
    const shards = parts.map(({ file, no, milestone, bundle }) => {
      const data = jsonBytes(bundle);
      writeFileSync(join(shardsDir, file), data, 'utf8');
      return { file, shard_no: no, milestone, entries: bundle.entries.length, sha256: sha(data) };
    });
    const bundlePath = join(dir, 'bundle.json');
    const data = opts.merged === false ? null : jsonBytes(opts.merged ?? bundle(parts.flatMap(({ bundle }) => bundle.entries), {
      lore_relations: parts.flatMap(({ bundle }) => bundle.lore_relations), canon_facts: parts.flatMap(({ bundle }) => bundle.canon_facts),
    }));
    if (data !== null) writeFileSync(bundlePath, data, 'utf8');
    const meta: PackMetaInput = {
      schema_version: 1, batch_code: code, category: spec.category, wave: spec.wave, milestones_completed: [],
      shards, bundle_sha256: data === null ? null : sha(data), ...opts.meta,
    };
    const metaPath = join(dir, 'pack-meta.json');
    writeFileSync(metaPath, jsonBytes(meta), 'utf8');
    return { dir, meta, metaPath, bundlePath, auditPath: join(dir, 'review', code + '_audit.md'),
      shardPaths: parts.map(({ file }) => join(shardsDir, file)) };
  };
  const single = (code: string, row: TestEntry, meta: Partial<PackMetaInput> = {}) =>
    build(code, [shard(1, 'M1', bundle([row]))], { meta });
  const check = (batch: string, gates: readonly Gate[], options: Partial<ValidateOptions> = {}) =>
    validatePacks({ ...files, batch, gates, ...options });
  const staged = (m1: number, m4 = 0): BatchSpec['milestones'] => ({
    M1: { entries: m1, shards: m1 ? 1 : 0 }, M2: { entries: 0, shards: 0 },
    M3: { entries: 0, shards: 0 }, M4: { entries: m4, shards: m4 ? 1 : 0 },
  });
  return { ...temp, files, build, single, check, tune, staged };
}
