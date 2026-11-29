import { configDefaults, defineConfig } from 'vitest/config';

const loreScale = 'tests/lp-bench.test.ts';
// The test script uses Node's native loader so the Windows sandbox need not bundle a root config.

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'regression', exclude: [...configDefaults.exclude, loreScale] } },
      // Measure the pipeline itself without concurrent test processes competing for the disk and SQLite.
      { test: { name: 'lore-scale', include: [loreScale], fileParallelism: false, sequence: { groupOrder: 1 } } },
    ],
  },
});
