import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

const loreScale = 'tests/lp-bench.test.ts';
const memoryScale = 'tests/v2-s4-long-memory-v5.test.ts';
const personaScale = 'tests/v2-s2-persona-context.test.ts';
const hybridScale = 'tests/v22-hybrid-graph-vector.test.ts';
// The test script uses Node's native loader so the Windows sandbox need not bundle a root config.

export default defineConfig({
  test: {
    projects: [
      // The optional place paintings are never test fixtures. Use the atlas fallback.
      { resolve: { alias: { '@place-art': fileURLToPath(new URL('./tests/fixtures/empty-places', import.meta.url)).replaceAll('\\', '/') } },
        test: { name: 'regression', exclude: [...configDefaults.exclude, loreScale, memoryScale, personaScale, hybridScale] } },
      // Measure the pipelines themselves without concurrent test processes competing for CPU or SQLite.
      { test: { name: 'lore-scale', include: [loreScale], fileParallelism: false, sequence: { groupOrder: 1 } } },
      { test: { name: 'memory-scale', include: [memoryScale], fileParallelism: false, sequence: { groupOrder: 2 } } },
      { test: { name: 'persona-scale', include: [personaScale], fileParallelism: false, sequence: { groupOrder: 3 } } },
      { test: { name: 'hybrid-scale', include: [hybridScale], fileParallelism: false, sequence: { groupOrder: 4 } } },
    ],
  },
});
