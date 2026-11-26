import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { expect, it } from 'vitest';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import { InspectorDiffSchema, InspectorSnapshotSchema, LoreGetResponseSchema } from '../packages/shared/src/index.ts';
import { makeBundle, npcId, privateText, tempDirectory } from './helpers.ts';

function pnpmCommand(): [string, ...string[]] {
  const provided = process.env.npm_execpath;
  if (provided && /\.(?:[cm]?js)$/iu.test(provided) && existsSync(provided)) return [process.execPath, provided];
  if (provided && /[\\/]pnpm\.exe$/iu.test(provided) && existsSync(provided)) return [provided];
  if (process.platform !== 'win32') return ['pnpm'];
  // Do not send Windows .cmd files, user input, or Chinese paths through cmd.exe string quoting.
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (!directory) continue;
    const standalone = join(directory, 'pnpm.exe');
    if (existsSync(standalone)) return [standalone];
    for (const name of ['pnpm.mjs', 'pnpm.cjs']) {
      const js = join(directory, 'node_modules', 'pnpm', 'bin', name);
      if (existsSync(js)) return [process.execPath, js];
    }
  }
  throw new Error('Could not locate the installed pnpm CLI entry on Windows');
}

function runPnpm(data: string, command: string, ...args: string[]) {
  const [file, ...prefix] = pnpmCommand();
  const result = spawnSync(file, [...prefix, '--silent', 'run', command, ...args], {
    cwd: WORKSPACE_ROOT, shell: false, timeout: 20_000, encoding: 'utf8',
    env: { ...process.env, WUYU_DATA_DIR: data },
  });
  expect(result.error).toBeUndefined();
  return result;
}

it('seeds, reseeds and reads the actual root pnpm commands in an isolated database', { timeout: 60_000 }, () => {
  const temp = tempDirectory();
  try {
    const fixture = join(temp.path, '测试母库.json');
    const data = join(temp.path, '离线测试 数据');
    writeFileSync(fixture, JSON.stringify(makeBundle()), 'utf8');
    const seeded = runPnpm(data, 'seed', fixture);
    expect(seeded.status, seeded.stderr).toBe(0);
    expect(JSON.parse(seeded.stdout)).toEqual({ loreRevision: 1, entries: 2, changed: true });
    expect(existsSync(join(data, 'world_master.db'))).toBe(true);
    const again = runPnpm(data, 'seed', fixture);
    expect(again.status, again.stderr).toBe(0);
    expect(JSON.parse(again.stdout)).toEqual({ loreRevision: 1, entries: 2, changed: false });
    const fetched = runPnpm(data, 'lore:get', npcId);
    expect(fetched.status, fetched.stderr).toBe(0);
    const publicEntry = LoreGetResponseSchema.parse(JSON.parse(fetched.stdout));
    expect(publicEntry.id).toBe(npcId);
    expect(fetched.stdout).not.toContain(privateText);
    for (const phrase of ['玲珑塔', '青渡', '雪匣未']) {
      const search = runPnpm(data, 'lore:get', '--query', phrase);
      expect(search.status, search.stderr).toBe(0);
      expect(JSON.parse(search.stdout)).toEqual(phrase === '雪匣未' ? [] : [publicEntry]);
      expect(search.stdout).not.toContain(privateText);
    }
    const missing = runPnpm(join(temp.path, 'missing'), 'lore:get', npcId);
    expect(missing.status).toBe(1);
    expect(existsSync(join(temp.path, 'missing'))).toBe(false);
    const usage = runPnpm(data, 'lore:get');
    expect(usage.status).toBe(2);
    expect(usage.stderr).toContain('Usage: pnpm lore:get <id> or pnpm lore:get --query <phrase>');
    writeFileSync(fixture, 'malformed JSON with private marker: ' + privateText, 'utf8');
    const invalid = runPnpm(data, 'seed', fixture);
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain('Invalid seed bundle JSON');
    expect(invalid.stdout + invalid.stderr).not.toContain(privateText);
  } finally {
    temp.cleanup();
  }
});

it('runs recall, context assembly, and Inspector JSON/gzip diff through the root CLI scripts', { timeout: 60_000 }, () => {
  const temp = tempDirectory();
  try {
    const fixture = join(temp.path, 'lore.json');
    writeFileSync(fixture, JSON.stringify(makeBundle()), 'utf8');
    const seeded = runPnpm(temp.path, 'seed', fixture);
    expect(seeded.status, seeded.stderr).toBe(0);
    const probe = runPnpm(temp.path, 'lore:probe', '师姐，聚气丹怎么炼？');
    expect(probe.status, probe.stderr).toBe(0);
    expect(JSON.parse(probe.stdout).matches).toContainEqual(expect.objectContaining({
      id: 'dyn.demo.qi_gathering', source: 'dynamic', tier: 1,
    }));
    const gzip = join(temp.path, '当前.gz');
    const json = join(temp.path, '上一轮.json');
    const context = runPnpm(temp.path, 'ctx:build', '--profile', 'narrator', '--input', '师姐，聚气丹怎么炼？', '--snapshot', gzip);
    expect(context.status, context.stderr).toBe(0);
    const payload = JSON.parse(context.stdout);
    expect(payload.contextHash).toMatch(/^sha256:[0-9a-f]{64}$/u);
    const inspector = InspectorSnapshotSchema.parse(payload.inspector);
    const full = runPnpm(temp.path, 'inspect', gzip);
    expect(full.status, full.stderr).toBe(0);
    expect(InspectorSnapshotSchema.parse(JSON.parse(full.stdout))).toEqual(inspector);
    writeFileSync(json, JSON.stringify({ ...inspector, turnId: 'previous', candidates: [] }), 'utf8');
    const diff = runPnpm(temp.path, 'inspect', gzip, '--diff', json);
    expect(diff.status, diff.stderr).toBe(0);
    expect(InspectorDiffSchema.parse(JSON.parse(diff.stdout)).added.map(({ id }) => id)).toContain('dyn.demo.qi_gathering');
    expect(context.stdout).not.toContain(privateText);
  } finally {
    temp.cleanup();
  }
});
