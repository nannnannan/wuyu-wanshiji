import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { REALM_LADDER } from '@wuyu/shared';
import type { ContextRequest, PathNode, ProfileId, ReadSnapshot } from '@wuyu/shared';
import { BudgetFloorError } from '../../context/budget/index.ts';
import type { ContextDeps } from '../../context/index.ts';
import { compileCleaning } from '../../context/render/index.ts';
import { LoreIndex } from '../../domain/lore/read/index.ts';
import { openWorldMasterReadonly } from '../../infra/db/read/index.ts';
import { WORKSPACE_ROOT, worldMasterPath } from '../../infra/paths/index.ts';

const location = 'loc.dongcang.yunmeng';
const su = 'npc.dongcang.su_wanqing';
const gu = 'npc.dongcang.gu_changyuan';
const date = '2026-11-27T00:00:00.000Z';
const demoPill = {
  id: 'dyn.demo.qi_gathering', category: 'pill_medicine', title: '聚气丹', region: 'dongcang',
  summary_compact: '示例存档词条。外院丹课上供初学者辨认的基础丹样。',
  content_core: '这是示例存档的丹课笔记，不是母库正典。初学者先向师姐请教辨药和温炉，未被裁定学成之前不宣称能独立炼丹。',
  keys: ['丹课', '聚气'],
} as const;
const path: PathNode[] = [
  { id: 'demo.user.1', role: 'user', speaker: 'player', contentCanon: '师姐，我来旁听今日的丹课。', summary: null, seasonIndex: 4 },
  { id: 'demo.head', role: 'narrator', speaker: su, contentCanon: '@npc.dongcang.su_wanqing「先把袖口收了，在这边坐。」',
    summary: null, seasonIndex: 4 },
];

function content(name: string): string {
  return readFileSync(join(WORKSPACE_ROOT, 'content', name), 'utf8').replace(/^\uFEFF/u, '');
}
const jsonContent = (name: string): unknown => JSON.parse(content(name)) as unknown;

function judgeTables(): string {
  const pace = jsonContent('pace-table.json') as {
    maxShichenPerTurn: number; stages: { stage: string; maxItemGrade: string; gate: string }[];
  };
  const price = jsonContent('price-table.json') as {
    unit: string; rates: { middle: number; upper: number }; anchors: { item: string; min: number; max: number }[];
  };
  const groups = new Map<string, string[]>();
  for (const stage of pace.stages) {
    const key = stage.gate + '（物品上限 ' + stage.maxItemGrade + '）';
    groups.set(key, [...(groups.get(key) ?? []), REALM_LADDER.find(({ id }) => id === stage.stage)?.nameZh ?? stage.stage]);
  }
  return '节奏：每轮最多推进 ' + pace.maxShichenPerTurn + ' 时辰，只能逐境。\n'
    + [...groups].map(([rule, stages]) => stages.join('、') + '：' + rule).join('\n')
    + '\n物价（' + price.unit + '）：' + price.anchors.map(({ item, min, max }) => item + ' ' + min + '–' + max).join('、')
    + '；中品 ' + price.rates.middle + '，上品 ' + price.rates.upper + '。';
}

export async function withDemo<T>(
  profile: ProfileId, input: string, subProfile: string | undefined,
  use: (req: ContextRequest, snap: ReadSnapshot, deps: ContextDeps) => Promise<T>,
): Promise<T> {
  const file = worldMasterPath();
  if (!existsSync(file)) throw new Error('Run pnpm seed to initialize the example world master');
  const db = openWorldMasterReadonly(file);
  try {
    const index = new LoreIndex(db);
    const lore = index.view({ dynamic: [{ ...demoPill, keys: [...demoPill.keys] }] });
    const req: ContextRequest = { profile, input, saveId: 'demo', headNodeId: 'demo.head', genType: 'normal', seed: 1938475,
      ...(subProfile ? { subProfile } : {}), ...(profile === 'npc_companion' ? { focus: { npcId: su } } : {}) };
    const snap: ReadSnapshot = {
      headNodeId: 'demo.head', turnId: 'demo.turn', loreRevision: index.revision, messages: [], path,
      state: {
        clock: { eraName: '天衍', year: 3, season: 0, seasonIndex: 4, dayInSeason: 15, shichen: 5, solarTerm: 1,
          lastAdvanceLocalDay: null, updatedAt: date },
        player: { realm: 'lianqi_3', obsession: '把欠师门的一封信写完', mood: '澄明', lifespanYears: 80, items: [], locationId: location },
        scene: { region: 'dongcang', locationId: location, npcIds: [su, gu] },
        relations: [{ a: su, b: 'player', stage: 'friendly' }],
      },
      playerName: '归舟', playerFactionId: 'sect.dongcang.xuanxiao', flags: {},
      npcMeta: { [su]: { title: '玄霄宗师姐', initiative: 80 }, [gu]: { initiative: 30 } },
      sceneSummary: '云梦泽临水廊下，师姐带新人旁听丹课。',
      memory: {
        bonds: [{ id: 1, a: su, b: 'player', summary: '初遇时一同收过渡头的旧伞。', sealed: true, sourceNode: 'demo.head' }],
        ...(profile === 'narrator' ? { summaries: [{
          id: 12, level: 2, owner: 'world', fromNode: null, toNode: null, seasonIndex: 1, supersededBy: null,
          text: '去年夏天山路雨急，师姐借你一柄竹伞，说下回路过渡头时再还也不迟。',
        }] } : {}),
      },
    };
    return await use(req, snap, {
      lore, z1Core: content('z1-core.md'), cleaner: compileCleaning(jsonContent('cleaning-rules.json'), jsonContent('banned-words.json')),
      ...(profile === 'tiandao_judge' ? { profileTemplates: { tiandao_judge: judgeTables() } } : {}),
      measure: () => performance.now(),
    });
  } finally {
    db.close();
  }
}

export function describeDemoError(error: unknown): string | undefined {
  if (error instanceof BudgetFloorError) return error.message;
  if (error instanceof Error && /^(?:Run pnpm seed|Unknown context Profile|Unknown season_director)/u.test(error.message)) return error.message;
  return undefined;
}
