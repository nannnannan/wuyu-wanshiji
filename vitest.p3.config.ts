import { configDefaults, defineConfig } from 'vitest/config';

const loreScale = 'tests/lp-bench.test.ts';
const memoryScale = 'tests/v2-s4-long-memory-v5.test.ts';
// The test script uses Node's native loader so the Windows sandbox need not bundle a root config.

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'regression', exclude: [...configDefaults.exclude, loreScale, memoryScale] } },
      // Measure the pipeline itself without concurrent test processes competing for the disk and SQLite.
      { test: { name: 'lore-scale', include: [loreScale], fileParallelism: false, sequence: { groupOrder: 1 } } },
      { test: { name: 'memory-scale', include: [memoryScale], fileParallelism: false, sequence: { groupOrder: 2 } } },
    ],
  },
});
