import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { SeedBundleInput } from '../packages/shared/src/index.ts';

export function tempDirectory() {
  const root = resolve(tmpdir());
  const path = mkdtempSync(join(root, 'wuyu-s1-'));
  return {
    path,
    cleanup() {
      if (dirname(resolve(path)) !== root) throw new Error('Unexpected temp directory');
      rmSync(path, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

export const stamp = '2026-11-27T12:00:00.000Z';
export const later = '2026-11-28T12:00:00.000Z';
export const npcId = 'npc.testing.lan';
export const privateText = '雪匣未开旧事';
export const fixtureBundle = {
  entries: [
    {
      id: npcId, category: 'npc_core', title: '兰舟', region: 'dongcang',
      summary_compact: '常在旧渡口看潮，为过客留一壶热茶。',
      content_core: '借来的玲珑塔总放在窗旁。门前能听见青绿竹叶落水。',
      content_secret: privateText, secret_gate: { relationMin: 'jiaoxin', profiles: ['narrator'] },
      body_json: {
        appearance: '青衣', obsession: '等一位故人', habit: '温茶', tenderness: '给来客留灯',
        boundary: '不问过客旧事', voice: ['坐吧。', '茶还温着。', '过渡了再说。'], arc: '问清一桩故人心愿',
      },
      keys: [{ key: '兰舟', kind: 'primary' }, { key: '青渡', kind: 'alias' }, { key: '灵火', kind: 'regex' }],
      importance: 'A', location_id: 'loc.testing.ferry',
    },
    {
      id: 'loc.testing.ferry', category: 'location_city', title: '旧渡', region: 'dongcang',
      summary_compact: '河风常拂旧渡的石阶，舟人清晨收网。',
      content_core: '浅水处有停车的石桥。',
      body_json: { landscape: '溪水', landmarks: ['旧石桥'], livelihoods: ['摆渡'], hospitality: '借伞' },
      keys: [{ key: '旧渡', kind: 'primary' }],
    },
  ],
  lore_relations: [{ src: npcId, dst: 'loc.testing.ferry', rel: 'located_in' }],
  canon_facts: [{ subject: npcId, predicate: 'stationed_at', object: 'loc.testing.ferry', entry_id: npcId, locked: true }],
} satisfies SeedBundleInput;

export function makeBundle(): SeedBundleInput {
  return structuredClone(fixtureBundle);
}
