import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { PublicConfigSchema } from '../packages/shared/src/index.ts';
import { readPublicConfig, writeLocalConfig } from '../apps/server/src/infra/config.ts';
import { resolveDataDirectory, WORKSPACE_ROOT, worldMasterPath } from '../apps/server/src/infra/paths/index.ts';
import { createRng, seedRngState } from '../apps/server/src/infra/rng.ts';
import type { RngState } from '../apps/server/src/infra/rng.ts';
import { countText, createTokenEstimator, estimateTokens } from '../apps/server/src/infra/tokens.ts';
import { tempDirectory } from './helpers.ts';

const mask = 0xffff_ffffn;
function referenceStep(state: RngState): [number, RngState] {
  let a = BigInt(state[0]);
  let b = BigInt(state[1]);
  let c = BigInt(state[2]);
  let d = BigInt(state[3]);
  const rotate = (x: bigint, width: bigint) => (((x & mask) << width) | ((x & mask) >> (32n - width))) & mask;
  const result = rotate(b * 5n, 7n) * 9n & mask;
  const pushed = (b << 9n) & mask;
  c ^= a;
  d ^= b;
  b ^= c;
  a ^= d;
  c ^= pushed;
  return [Number(result), [Number(a), Number(b), Number(c), Number(rotate(d, 11n))]];
}

describe('deterministic infrastructure', () => {
  it('makes a stable four-word unsigned xoshiro128** stream from a string and can resume it', () => {
    const a = createRng('五域|存档|节点');
    const b = createRng('五域|存档|节点');
    expect(seedRngState('五域|存档|节点')).not.toEqual(seedRngState('五域|存档|另一节点'));
    expect(createRng([1, 2, 3, 4]).nextUint32()).toBe(11520);
    for (let i = 0; i < 100; i++) expect(a.nextUint32()).toBe(b.nextUint32());
    const resumed = createRng(a.snapshot());
    expect(resumed.nextUint32()).toBe(a.nextUint32());
    expect(a.next()).toBeGreaterThanOrEqual(0);
    expect(a.next()).toBeLessThan(1);
    expect(() => createRng([0, 0, 0, 0])).toThrow('nonzero state');
    expect(() => createRng([0, 1, 2, 2 ** 32])).toThrow('unsigned words');
  });

  it('fast-checks unsigned wraparound against independent BigInt arithmetic', () => {
    const uint32 = fc.integer({ min: 0, max: 0xffff_ffff });
    fc.assert(fc.property(fc.tuple(uint32, uint32, uint32, uint32), (initial) => {
      fc.pre(initial.some((word) => word !== 0));
      let state: RngState = initial;
      const rng = createRng(state);
      for (let n = 0; n < 16; n++) {
        const [expected, after] = referenceStep(state);
        expect(rng.nextUint32()).toBe(expected);
        expect(rng.snapshot()).toEqual(after);
        state = after;
      }
    }), { numRuns: 150 });
  });

  it('counts Han code points and Latin characters and calibrates observed tokens independently by model', () => {
    expect(countText('山𠮷 abc9🌧')).toEqual({ han: 2, latin: 4, whitespace: 1, other: 1 });
    expect(estimateTokens('一二三四五')).toBe(5);
    expect(estimateTokens('abcdefgh')).toBe(2);
    expect(estimateTokens('')).toBe(0);
    const estimator = createTokenEstimator(0.5);
    expect(estimator.estimate('model-a', '天地')).toBe(2);
    expect(estimator.observe('model-a', '天地', 8)).toBe(2.5);
    expect(estimator.estimate('model-a', '天地')).toBe(5);
    expect(estimator.estimate('model-b', '天地')).toBe(2);
    expect(estimator.observe('model-a', '天地', 0)).toBe(2.5);
    expect(estimator.observe('model-a', '', 1)).toBe(2.5);
    expect(() => estimator.observe('model-a', '天地', Number.NaN)).toThrow('Invalid observed token count');
  });
});

describe('local config and workspace paths', () => {
  it('resolves default and relative data paths from the workspace', () => {
    expect(resolveDataDirectory('')).toBe(join(WORKSPACE_ROOT, 'data'));
    expect(worldMasterPath(resolveDataDirectory(''))).toBe(join(WORKSPACE_ROOT, 'data', 'world_master.db'));
    expect(resolveDataDirectory('data/cache/t')).toBe(join(WORKSPACE_ROOT, 'data/cache/t'));
  });

  it('writes and atomically replaces a valid config while returning a strict public projection', () => {
    const temp = tempDirectory();
    const ref = 'env:FIXTURE_REFERENCE_ONLY';
    const key = 'FIXTURE_PLAINTEXT_NOT_A_REAL_KEY';
    try {
      expect(readPublicConfig(temp.path)).toEqual({ channels: [], bindings: {}, budgetChars: 1_000_000 });
      const local = {
        channels: [
          { id: 'local', kind: 'openai_compat', baseUrl: 'https://example.test/api', apiKeyRef: ref },
          { id: 'other', kind: 'gemini', apiKey: key },
        ],
        bindings: { narrator: { channel: 'local', model: 'fixture-model', fallback: [] } },
        budgetChars: 12_500,
      };
      const response = writeLocalConfig(local, temp.path);
      expect(PublicConfigSchema.parse(response)).toEqual(response);
      for (const channel of response.channels) {
        expect(channel).not.toHaveProperty('apiKeyRef');
        expect(channel).not.toHaveProperty('apiKey');
      }
      expect(JSON.stringify(response)).not.toContain(ref);
      expect(JSON.stringify(response)).not.toContain(key);
      const saved = readFileSync(join(temp.path, 'config.json'), 'utf8');
      expect(saved).toContain(ref);
      expect(saved).toContain(key);
      expect(readPublicConfig(temp.path)).toEqual(response);
      expect(writeLocalConfig({ ...local, budgetChars: 20_000 }, temp.path).budgetChars).toBe(20_000);
      expect(readPublicConfig(temp.path).budgetChars).toBe(20_000);
      expect(readdirSync(temp.path)).toEqual(['config.json']);
    } finally {
      temp.cleanup();
    }
  });

  it('does not echo invalid values, secrets in URLs or malformed file contents and preserves the prior config', () => {
    const temp = tempDirectory();
    const sensitive = 'TEST_CONFIG_SENTINEL_DO_NOT_RETURN';
    try {
      writeLocalConfig({}, temp.path);
      const target = join(temp.path, 'config.json');
      const before = readFileSync(target, 'utf8');
      const inputs = [
        { channels: [{ id: 'a', kind: 'gemini', apiKey: sensitive, apiKeyRef: 'env:FIXTURE' }] },
        { channels: [{ id: 'a', kind: 'gemini', baseUrl: 'https://user:' + sensitive + '@example.test' }] },
        { channels: [{ id: 'a', kind: 'gemini', baseUrl: 'https://example.test/?key=' + sensitive }] },
        { bindings: { narrator: { channel: sensitive, model: 'missing' } } },
      ];
      for (const input of inputs) {
        expect(() => writeLocalConfig(input, temp.path)).toThrow(/^Invalid local config$/u);
        expect(readFileSync(target, 'utf8')).toBe(before);
      }
      writeFileSync(target, JSON.stringify(inputs[0]), 'utf8');
      expect(() => readPublicConfig(temp.path)).toThrow(/^Invalid local config$/u);
      writeFileSync(target, '{' + sensitive, 'utf8');
      expect(() => readPublicConfig(temp.path)).toThrow(/^Invalid local config JSON$/u);
      writeFileSync(target, JSON.stringify({ [sensitive]: 1 }), 'utf8');
      expect(() => readPublicConfig(temp.path)).toThrow(/^Invalid local config$/u);
    } finally {
      temp.cleanup();
    }
  });
});
