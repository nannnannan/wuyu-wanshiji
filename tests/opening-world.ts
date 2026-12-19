import { join } from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import { runWorldBuild } from '../apps/server/src/domain/lore/repository.ts';
import { tempDirectory } from './helpers.ts';

// Exercise the full opening catalog even on a clean machine. The installed game DB is never a test fixture.
const fixture = tempDirectory();
export const openingWorld = join(fixture.path, 'world_master.db');
beforeAll(() => { runWorldBuild(openingWorld); }, 180_000);
afterAll(() => fixture.cleanup());
