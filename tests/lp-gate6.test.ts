import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runLorePacksCli } from '../apps/server/src/cli/lore-packs.ts';
import { validationExitCode } from '../apps/server/src/cli/lore-packs/index.ts';
import { validatePacks } from '../apps/server/src/domain/lore/repository.ts';
import type { ValidateReport } from '../apps/server/src/domain/lore/repository.ts';
import { bundle, lab, makeEntry, privateFront, shard } from './fixtures/lore-packs/validation.ts';

const sandboxes = vi.hoisted(() => [] as string[]);
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, mkdtempSync(prefix: string) {
    const dir = fs.mkdtempSync(prefix);
    if (prefix.endsWith('wuyu-lore-smoke-')) sandboxes.push(dir);
    return dir;
  } };
});

let f: ReturnType<typeof lab>;
beforeEach(() => { f = lab(); sandboxes.length = 0; });
afterEach(() => { f.cleanup(); });

async function check(...args: string[]): Promise<ValidateReport> {
  const report = await runLorePacksCli(['validate', ...args], f.files);
  if (!('gates' in report)) throw new Error('Expected validation output');
  return report;
}

function cleaned() {
  expect(sandboxes).toHaveLength(1);
  expect(dirname(resolve(sandboxes[0]!))).toBe(resolve(tmpdir()));
  expect(existsSync(sandboxes[0]!)).toBe(false);
}

it('runs all six gates by default, derives both L2 scopes and checks the explicit member in the no-legacy sandbox', async () => {
  const city = makeEntry('B07', 1, { id: 'loc.waihai.sample_1', region: 'global',
    content_secret: '雪函旧纸只存于这份样本背页', secret_gate: privateFront });
  const sect = makeEntry('B11', 1, { location_id: city.id });
  f.single('B07', city, { scope_members: [{ scope_id: 'region:waihai', lore_id: city.id, role: 'history' }] });
  const where = f.single('B11', sect, { scope_members: [{ scope_id: 'location:' + city.id, lore_id: sect.id, role: 'history' }] });
  const report = await check('--all', '--json', '--write-audit');
  expect(validationExitCode(report)).toBe(0);
  expect(report.gates.map(({ gate, ok }) => [gate, ok])).toEqual([1, 2, 3, 4, 5, 6].map((gate) => [gate, true]));
  expect(report.stats).toMatchObject({ entries: 2, batches: 2, fts_p95_ms: expect.any(Number) });
  expect(readFileSync(where.auditPath, 'utf8')).not.toContain('第 6 关待 P3');
  cleaned();
});

it.each(['content_core', 'title'])('detects an eight-character window from the private source copied into %s', async (field) => {
  const secret = '冷瓷荷匣暗藏霜符碎片，需要另行保管。';
  const row = makeEntry('B07', 2, { [field]: secret.slice(1, 9), content_secret: secret, secret_gate: privateFront });
  f.single('B07', row);
  const report = await check('--batch', 'B07', '--gates', '6');
  expect(validationExitCode(report)).toBe(1);
  expect(report.issues).toContainEqual(expect.objectContaining({ code: 'G6.secret_visible', entry_id: row.id,
    masked: { len: 8, sha8: expect.stringMatching(/^[\da-f]{8}$/u) } }));
  expect(JSON.stringify(report)).not.toContain(secret.slice(1, 9));
  cleaned();
});

it('flags only the unreachable unsealed secret when narrator is not in the gate profile list', async () => {
  const unsealed = makeEntry('B07', 3, { content_secret: '闭馆样纸没有允许旁白取阅。', secret_gate: { profiles: ['tiandao_judge'] } });
  const sealed = makeEntry('B07', 4, { content_secret: '试阅底稿留存为一份永封资料。', secret_gate: { profiles: ['tiandao_judge'] } });
  f.build('B07', [shard(1, 'M1', bundle([unsealed, sealed]))], { meta: { sealed_secrets: [sealed.id] } });
  const report = await check('--batch', 'B07', '--gates', '6');
  expect(report.issues).toEqual([expect.objectContaining({ code: 'G6.unlock_unreachable', entry_id: unsealed.id })]);
  cleaned();
});

it('rolls back a missing FK with the reference gate disabled and always removes the sandbox', async () => {
  f.single('B07', makeEntry('B07', 5, { location_id: 'loc.dongcang.absent' }));
  const report = await check('--batch', 'B07', '--gates', '6');
  expect(report.issues).toEqual([expect.objectContaining({ code: 'G6.import_failed' })]);
  expect(existsSync(resolve(f.path, 'world_master.db'))).toBe(false);
  cleaned();
});

it('checks an explicit scope even when Gate 2 is disabled', async () => {
  const entry = makeEntry('B07', 6);
  f.single('B07', entry, { scope_members: [{ scope_id: 'location:loc.dongcang.absent', lore_id: entry.id, role: 'history' }] });
  const report = await check('--batch', 'B07', '--gates', '6');
  expect(report.issues).toEqual([expect.objectContaining({ code: 'G6.scope_missing', entry_id: entry.id })]);
  cleaned();
});

it('previews a selected unmerged shard plus the merged batch and a referenced earlier milestone from a peer', async () => {
  const existing = makeEntry('B07', 7);
  const peer = makeEntry('B08', 1);
  const focus = makeEntry('B07', 8, { location_id: existing.id });
  f.single('B08', peer);
  const old = shard(1, 'M1', bundle([existing]));
  const preview = shard(2, 'M2', bundle([focus], { lore_relations: [{ src: focus.id, dst: peer.id, rel: 'located_in' }] }));
  const where = f.build('B07', [old, preview], { merged: old.bundle });
  const report = await check('--shard', where.shardPaths[1]!, '--gates', '2,6');
  expect(report).toMatchObject({ ok: true, stats: { entries: 1, fts_p95_ms: expect.any(Number) }, issues: [] });
  cleaned();
});

it('does not start a sandbox when an enabled earlier gate has failed', async () => {
  f.single('B07', makeEntry('B07', 5, { location_id: 'loc.dongcang.absent' }));
  const report = await check('--batch', 'B07');
  expect(report.gates.at(-1)).toEqual({ gate: 6, ok: false, skipped: 'prerequisites_failed', ms: 0 });
  expect(sandboxes).toEqual([]);
});

it('reuses only a successful upstream receipt and invalidates it when a source shard drifts', () => {
  const upstream = f.single('B01', makeEntry('B01', 1));
  const downstream = f.single('B07', makeEntry('B07', 2));
  const receipts = new Set<string>();
  const upstreamCache = { has: vi.fn((key: string) => receipts.has(key)), remember: vi.fn((key: string) => { receipts.add(key); }) };
  const options = { ...f.files, shard: downstream.shardPaths[0]!, gates: [2] as const, upstreamCache };
  expect(validatePacks(options).ok).toBe(true);
  expect(validatePacks(options).ok).toBe(true);
  expect(upstreamCache.remember).toHaveBeenCalledTimes(1);
  expect(upstreamCache.has.mock.results.map(({ value }) => value)).toEqual([false, true]);
  appendFileSync(upstream.shardPaths[0]!, ' ');
  expect(validatePacks(options).issues.map(({ code }) => code)).toContain('upstream_invalid');
  expect(upstreamCache.has.mock.results.map(({ value }) => value)).toEqual([false, true, false]);
  expect(upstreamCache.remember).toHaveBeenCalledTimes(1);
});
