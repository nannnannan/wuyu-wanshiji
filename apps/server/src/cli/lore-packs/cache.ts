import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { WORKSPACE_ROOT } from '../../infra/paths/index.ts';

const directory = join(WORKSPACE_ROOT, 'node_modules', '.cache', 'wuyu-lore');
const marker = 'passed\n';

// Only successful upstream receipt digests are stored, not text, diagnostics or DB files.
export const upstreamCache = {
  has(key: string) {
    try { return readFileSync(join(directory, key), 'utf8') === marker; }
    catch { return false; }
  },
  remember(key: string) {
    try {
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, key), marker, { flag: 'wx' });
    } catch { /* A missing or unwritable cache never blocks validation. */ }
  },
};
