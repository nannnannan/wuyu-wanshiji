import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import { tempDirectory } from './helpers.ts';

const server = 'apps/server/src/';
const shared = 'packages/shared/src/index.ts';
const web = 'apps/web/src/';
const config = join(WORKSPACE_ROOT, '.dependency-cruiser.cjs');
const cruiser = join(WORKSPACE_ROOT, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs');
const writerCheck = join(WORKSPACE_ROOT, 'scripts/check-writer-exports.ts');
const secretCheck = join(WORKSPACE_ROOT, 'scripts/check-secret-imports.ts');
const allowed: Record<string, string> = {
  'package.json': '{"type":"module"}',
  'tsconfig.json': '{"compilerOptions":{"module":"NodeNext","moduleResolution":"NodeNext","allowImportingTsExtensions":true,"noEmit":true}}',
  [shared]: 'export const contract = 1;',
  [server + 'infra/db/transaction.ts']: 'export function transaction<T>(operation: () => T) { return operation(); }',
  [server + 'infra/db/node-sqlite.ts']: "import { transaction } from './transaction.ts'; export const openRead = 1; export function openWritableDb() { return { run(sql: string) { return transaction(() => sql); } }; }",
  [server + 'infra/db/read/index.ts']: "export { openRead } from '../node-sqlite.ts';",
  [server + 'infra/db/index.ts']: "export { openWritableDb } from './node-sqlite.ts'; export type WritableDb = { write(): void };",
  [server + 'domain/lore/internal.ts']: "import { contract } from '../../../../../packages/shared/src/index.ts'; export const lore = contract;",
  [server + 'domain/lore/read/index.ts']: "export { lore } from '../internal.ts';",
  [server + 'domain/lore/write/publish-seed.ts']: "import { openWritableDb } from '../../../infra/db/index.ts'; export function seed() { return openWritableDb().run('seed lore'); }",
  [server + 'domain/lore/repository.ts']: "export { lore } from './read/index.ts'; export { seed } from './write/publish-seed.ts';",
  [server + 'domain/lore/index.ts']: "export { lore, seed } from './repository.ts';",
  [server + 'domain/tree/index.ts']: "export { lore } from '../lore/read/index.ts';",
  [server + 'domain/state/read/index.ts']: "export { openRead } from '../../../infra/db/read/index.ts';",
  [server + 'domain/state/write/private.ts']: 'export function raw(value: number) { return value; }',
  [server + 'domain/state/write/index.ts']: "export { raw } from './private.ts';",
  [server + 'context/assembler/index.ts']: "export { openRead } from '../../domain/state/read/index.ts'; export { lore } from '../../domain/lore/read/index.ts';",
  [server + 'engine/ledger-writer.ts']: "import { raw } from '../domain/state/write/index.ts'; export function apply(value: number) { return raw(value); }",
  [server + 'engine/index.ts']: "export { apply } from './ledger-writer.ts';",
  [server + 'engine/turn.ts']: "export { apply } from './index.ts';",
  [server + 'engine/narrator/index.ts']: "export { openRead, lore } from '../../context/assembler/index.ts';",
  [server + 'api/index.ts']: "export { apply } from '../engine/index.ts';",
  [server + 'api/private.ts']: 'export const secret = 3;',
  [server + 'cli/index.ts']: "export { lore } from '../domain/lore/read/index.ts';",
  [server + 'cli/seed.ts']: "import { seed } from '../domain/lore/repository.ts'; export function runSeed() { return seed(); }",
  [web + 'index.ts']: "import { apply } from '../../server/src/api/index.ts'; export function submit() { return apply(1); }",
  [web + 'view/private.ts']: 'export const view = 1;',
  [web + 'view/index.ts']: "export { view } from './private.ts';",
  [web + 'view/other.ts']: "export { view } from './private.ts';",
};

function fixture(overrides: Record<string, string> = {}) {
  const temp = tempDirectory();
  try {
    for (const [name, code] of Object.entries({ ...allowed, ...overrides })) {
      const destination = join(temp.path, name);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, code, 'utf8');
    }
    return temp;
  } catch (error) {
    temp.cleanup();
    throw error;
  }
}

type Violation = { from: string; to: string; rule: { name: string } };
function inspect(root: string) {
  const result = spawnSync(process.execPath,
    [cruiser, '--config', config, '--output-type', 'json', 'apps', 'packages'],
    { cwd: root, encoding: 'utf8', timeout: 15_000 });
  expect(result.error).toBeUndefined();
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  const report = JSON.parse(result.stdout) as { summary: { violations: Violation[] } };
  // The JSON reporter deliberately exits 0 even when it reports violations.
  // Check the error reporter too, exactly as the production lint gate invokes it.
  const gate = spawnSync(process.execPath, [cruiser, '--config', config, 'apps', 'packages'],
    { cwd: root, encoding: 'utf8', timeout: 15_000 });
  expect(gate.error).toBeUndefined();
  return { status: gate.status, issues: report.summary.violations };
}

function checkForwarding(root: string) {
  return spawnSync(process.execPath, [writerCheck, root], { encoding: 'utf8', timeout: 15_000 });
}

it('accepts downward edges, public indexes, private intra-module edges and a mediated ledger export', { timeout: 30_000 }, () => {
  const temp = fixture();
  try {
    expect(inspect(temp.path)).toEqual({ status: 0, issues: [] });
    expect(checkForwarding(temp.path).status).toBe(0);
  } finally {
    temp.cleanup();
  }
});

it('rejects upward edges in every layer, bad same-layer edges, writer re-exports and indirect write reachability', { timeout: 30_000 }, () => {
  const rawCallers = {
    [server + 'api/raw.ts']: '../',
    [server + 'cli/raw.ts']: '../',
    [web + 'raw.ts']: '../../server/src/',
  };
  const temp = fixture({
    [shared]: [
      'export const contract = 1;',
      "export { apply } from '../../../apps/server/src/api/index.ts';",
      "export { lore } from '../../../apps/server/src/cli/index.ts';",
      "export { view } from '../../../apps/web/src/view/index.ts';",
    ].join('\n'),
    [server + 'infra/illegal.ts']: "export { lore } from '../domain/lore/index.ts';",
    [server + 'domain/illegal.ts']: "export { openRead } from '../context/assembler/index.ts';",
    [server + 'context/illegal.ts']: "export { apply } from '../engine/index.ts';",
    [server + 'engine/illegal.ts']: "export { apply } from '../api/index.ts';",
    [server + 'domain/tree/index.ts']: "export { lore } from '../lore/internal.ts';",
    [server + 'domain/state/index.ts']: "export { raw } from './write/index.ts';",
    [server + 'domain/relay/index.ts']: "export { openWritableDb } from '../../infra/db/index.ts';",
    [server + 'context/with-writes/index.ts']: [
      "export { raw } from '../../domain/state/index.ts';",
      "export { openWritableDb } from '../../domain/relay/index.ts';",
    ].join('\n'),
    [server + 'context/direct/index.ts']: "export { openWritableDb } from '../../infra/db/index.ts';",
    [server + 'context/type-only/index.ts']: "import type { WritableDb } from '../../infra/db/index.ts'; export type Invalid = WritableDb;",
    [server + 'context/native/index.ts']: "export { DatabaseSync } from 'node:sqlite';",
    [server + 'context/private-db/index.ts']: "export { openWritableDb } from '../../infra/db/node-sqlite.ts';",
    [server + 'context/private-transaction/index.ts']: "export { transaction } from '../../infra/db/transaction.ts';",
    [server + 'domain/lore/mutate.ts']: 'export const mutate = 1;',
    [server + 'context/domain-write/index.ts']: "export { mutate } from '../../domain/lore/mutate.ts';",
    [server + 'context/lore/index.ts']: "export { lore } from '../../domain/lore/repository.ts';",
    [server + 'engine/narrator/index.ts']: "export { apply } from '../index.ts';",
    [server + 'engine/narrator/direct.ts']: "export { raw } from '../../domain/state/write/index.ts';",
    [server + 'engine/narrator/db.ts']: "export { openWritableDb } from '../../infra/db/index.ts';",
    [server + 'engine/narrator/indirect-db.ts']: "export { openWritableDb } from '../../domain/relay/index.ts';",
    [server + 'engine/narrator/lore.ts']: "export { seed } from '../../domain/lore/index.ts';",
    [server + 'engine/ledger-writer.ts']: [
      "export { raw } from '../domain/state/write/index.ts';", 'export function apply(value: number) { return value; }',
    ].join('\n'),
    [server + 'cli/unapproved.ts']: "export { secret } from '../api/private.ts';",
    ...Object.fromEntries(Object.entries(rawCallers).map(([file, prefix]) => [file, [
      `import { raw } from '${prefix}domain/state/write/index.ts';`,
      `import { openWritableDb } from '${prefix}infra/db/index.ts';`,
      "export function bypass() { return [raw(1), openWritableDb().run('DELETE FROM state_deltas')]; }",
    ].join('\n')])),
  });
  try {
    const { status, issues } = inspect(temp.path);
    expect(status).not.toBe(0);
    const has = (rule: string, from: string, to: string) => expect(issues).toContainEqual(expect.objectContaining({
      from, to, rule: expect.objectContaining({ name: rule }),
    }));
    for (const target of [server + 'api/index.ts', server + 'cli/index.ts', web + 'view/index.ts']) has('no-upward', shared, target);
    has('no-upward-l1', server + 'infra/illegal.ts', server + 'domain/lore/index.ts');
    has('no-upward-l2', server + 'domain/illegal.ts', server + 'context/assembler/index.ts');
    has('no-upward-l3', server + 'context/illegal.ts', server + 'engine/index.ts');
    has('no-upward-l4', server + 'engine/illegal.ts', server + 'api/index.ts');
    has('same-layer-index-domain', server + 'domain/tree/index.ts', server + 'domain/lore/internal.ts');
    has('same-layer-l5-index', server + 'cli/unapproved.ts', server + 'api/private.ts');
    has('single-ledger-writer', server + 'domain/state/index.ts', server + 'domain/state/write/index.ts');
    for (const path of Object.keys(rawCallers)) {
      has('single-ledger-writer', path, server + 'domain/state/write/index.ts');
      has('single-ledger-writer-raw-db', path, server + 'infra/db/index.ts');
    }
    has('single-ledger-writer-no-reexport', server + 'engine/ledger-writer.ts', server + 'domain/state/write/index.ts');
    has('context-readonly', server + 'context/with-writes/index.ts', server + 'domain/state/write/index.ts');
    has('context-readonly', server + 'context/with-writes/index.ts', server + 'infra/db/index.ts');
    has('context-readonly', server + 'context/direct/index.ts', server + 'infra/db/index.ts');
    has('context-readonly', server + 'context/type-only/index.ts', server + 'infra/db/index.ts');
    has('context-readonly', server + 'context/domain-write/index.ts', server + 'domain/lore/mutate.ts');
    has('context-readonly', server + 'context/lore/index.ts', server + 'domain/lore/write/publish-seed.ts');
    has('native-sqlite-only-adapter', server + 'context/native/index.ts', 'node:sqlite');
    has('private-db-adapter', server + 'context/private-db/index.ts', server + 'infra/db/node-sqlite.ts');
    has('private-db-adapter', server + 'context/private-transaction/index.ts', server + 'infra/db/transaction.ts');
    has('narrator-no-write', server + 'engine/narrator/index.ts', server + 'engine/ledger-writer.ts');
    has('narrator-no-write', server + 'engine/narrator/direct.ts', server + 'domain/state/write/index.ts');
    has('narrator-no-write', server + 'engine/narrator/db.ts', server + 'infra/db/index.ts');
    has('narrator-no-write', server + 'engine/narrator/indirect-db.ts', server + 'infra/db/index.ts');
    has('narrator-no-write', server + 'engine/narrator/lore.ts', server + 'domain/lore/write/publish-seed.ts');
  } finally {
    temp.cleanup();
  }
});

it('also rejects the local-name and object-alias forms of forwarding an imported writer', { timeout: 30_000 }, () => {
  const temp = fixture({
    [server + 'engine/ledger-writer.ts']: [
      "import { raw } from '../domain/state/write/index.ts';",
      "import { openWritableDb } from '../infra/db/index.ts';",
      'export { raw as unguarded };',
      'const alias = raw;',
      'export const forwarded = { alias };',
      'export const rebound = raw.bind(undefined);',
      'export const unguardedDb = openWritableDb;',
      'export default alias;',
      'export function apply(value: number) { return raw(value); }',
    ].join('\n'),
  });
  try {
    const result = checkForwarding(temp.path);
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/single-ledger-writer-no-reexport/u);
    for (const name of ['unguarded', 'forwarded', 'default', 'rebound', 'unguardedDb']) expect(result.stderr).toContain(name);
    expect(result.stderr).not.toContain('apply');
  } finally {
    temp.cleanup();
  }
});

const secretModule = server + 'domain/lore/read/secret.ts';

it('keeps pack commands and pack-domain modules transitively isolated from the private lore capability', { timeout: 30_000 }, () => {
  const result = spawnSync(process.execPath, [cruiser, '--config', config, '--output-type', 'json', 'apps', 'packages'],
    { cwd: WORKSPACE_ROOT, encoding: 'utf8', timeout: 15_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  const report = JSON.parse(result.stdout) as { modules: { source: string; dependencies: { resolved: string }[] }[] };
  const graph = new Map(report.modules.map(({ source, dependencies }) => [source, dependencies.map(({ resolved }) => resolved)]));
  const roots = [...graph.keys()].filter((file) => file === server + 'cli/lore-packs.ts'
    || file.startsWith(server + 'cli/lore-packs/') || file.startsWith(server + 'domain/lore/packs/'));
  expect(roots).toContain(server + 'cli/lore-packs.ts');
  expect(roots).toContain(server + 'cli/lore-packs/smoke.ts');
  expect(roots).toContain(server + 'domain/lore/packs/index-build.ts');
  const smokeEdges = graph.get(server + 'cli/lore-packs/smoke.ts') ?? [];
  expect(smokeEdges).toContain(server + 'domain/lore/repository.ts');
  expect(smokeEdges.filter((to) => to.startsWith('tests/') || to === server + 'infra/db/index.ts')).toEqual([]);
  const seen = new Set<string>();
  while (roots.length) {
    const file = roots.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    roots.push(...graph.get(file) ?? []);
  }
  expect(seen.has(secretModule)).toBe(false);
});

const secretFixture = {
  [secretModule]: 'export const FullSecretCapability = 1, RegionSecretCapability = 2, SelfSecretCapability = 3;',
  [server + 'engine/judge.ts']: "import { FullSecretCapability } from '../domain/lore/read/secret.ts'; export const judge = FullSecretCapability;",
  [server + 'engine/world/index.ts']: "import { RegionSecretCapability } from '../../domain/lore/read/secret.ts'; export const world = RegionSecretCapability;",
  [server + 'engine/pipeline/undercurrent.ts']: "import { FullSecretCapability } from '../../domain/lore/read/secret.ts'; export const current = FullSecretCapability;",
  [server + 'engine/pipeline/npc-intent.ts']: "import { SelfSecretCapability as own } from '../../domain/lore/read/secret.ts'; const focus = own;",
  [server + 'engine/life/index.ts']: "import { SelfSecretCapability } from '../../domain/lore/read/secret.ts'; const self = SelfSecretCapability;",
  [server + 'engine/companion/index.ts']: "import { SelfSecretCapability } from '../../domain/lore/read/secret.ts'; const self = SelfSecretCapability;",
};
const checkSelfCapabilities = (root: string) =>
  spawnSync(process.execPath, [secretCheck, root], { encoding: 'utf8', timeout: 15_000 });

it('authorizes the specified private windows and only the self constructor for NPC roles', { timeout: 30_000 }, () => {
  const allowed = fixture(secretFixture);
  const bad = fixture({
    ...secretFixture,
    [server + 'engine/life/index.ts']: "import { FullSecretCapability as SelfSecretCapability } from '../../domain/lore/read/secret.ts';",
    [server + 'engine/companion/index.ts']: "import * as privateLore from '../../domain/lore/read/secret.ts';",
    [server + 'engine/pipeline/npc-intent.ts']: "const secret = import('../../domain/lore/read/secret.ts');",
  });
  try {
    expect(inspect(allowed.path)).toEqual({ status: 0, issues: [] });
    expect(checkSelfCapabilities(allowed.path).status).toBe(0);
    const badResult = checkSelfCapabilities(bad.path);
    expect(badResult.status).toBe(1);
    for (const name of ['life', 'companion', 'npc-intent.ts']) expect(badResult.stderr).toContain(name);
  } finally { allowed.cleanup(); bad.cleanup(); }
});

it('blocks direct capability imports and indirect narrator access even through an allowed world role', { timeout: 30_000 }, () => {
  const banned = [
    'context/layout/index.ts', 'engine/pipeline/probe-lore.ts', 'engine/pipeline/probe-memory.ts', 'engine/pipeline/scene.ts',
  ];
  const bad = fixture({
    ...secretFixture,
    ...Object.fromEntries(banned.map((file) => [server + file, "import { FullSecretCapability } from '../../domain/lore/read/secret.ts';"])),
    [server + 'engine/narrator/index.ts']: "export { world } from '../world/index.ts';",
  });
  try {
    const { status, issues } = inspect(bad.path);
    expect(status).not.toBe(0);
    for (const file of banned) {
      for (const name of ['secret-capability-allowlist', 'public-context-no-secret-capability']) {
        expect(issues).toContainEqual(expect.objectContaining({ from: server + file, to: secretModule, rule: expect.objectContaining({ name }) }));
      }
    }
    expect(issues).toContainEqual(expect.objectContaining({
      from: server + 'engine/narrator/index.ts', to: secretModule,
      rule: expect.objectContaining({ name: 'public-context-no-secret-capability' }),
    }));
  } finally { bad.cleanup(); }
});
