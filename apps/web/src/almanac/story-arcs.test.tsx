import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SaveStoryArcState } from '@wuyu/shared';
import { archiveApi } from './gateway.ts';
import { StoryArcs } from './StoryArcs.tsx';
import type { Archive } from './useArchive.ts';
import type { EditGuard } from './Workbench.tsx';

describe('StoryArcs Almanac Panel (New-Chinese Yin-Yang UI)', () => {
  it('renders Yin-Yang warmth & edge cards, anchor chips, and spoiler-free unreached-act mask', () => {
    const mockData: SaveStoryArcState = {
      region: 'dongcang',
      realm: 'lianqi',
      active: [{
        id: 'arc.v4.dongcang.qingxi_ink_lantern',
        title: '青溪残墨照夜灯',
        region: 'dongcang',
        realmRange: { min: 'lianqi', max: 'zhuji' },
        theme: '一盏抄书铺热茶与魔门封蜡暗杀之间的守诺之行。',
        warmthCore: '书城旧肆雨夜留灯奉热茶，师友同心护住市井匠人手稿。',
        darkEdge: '幽月魔阁杀手以噬墨毒钉灭口，拒交旧图则满街铺户遭殃。',
        status: 'active',
        stage: 1,
        pinned: true,
        stance: 'warmth',
        note: '先替抄书铺护下旧图。',
        updatedYear: 1,
        linkedCrisisIds: ['p-dongcang-white-flags'],
        anchors: [
          { id: 'loc.dongcang.qingxi_book_city', title: '青溪书城', category: 'location_city' },
          { id: 'npc.dongcang.lu_xingchen', title: '陆星沉', category: 'npc_core' },
        ],
        visibleActs: [{
          stage: 1,
          phase: 'qi',
          title: '雨夜墨窖异兆',
          publicOmen: '急雨打湿青溪书城南巷，老掌柜端出热姜茶，却见抄本墨字正顺砖缝渗走。',
          triggerHints: ['南巷墨窖积水泛黑', '石阶旁遗落半枚铜铃'],
          activeAnchorIds: ['loc.dongcang.qingxi_book_city', 'npc.dongcang.lu_xingchen'],
          stakes: '若任墨字散尽，沿河七家老铺将失地契凭据。',
          branchChoices: [
            { stance: 'warmth', label: '守夜护铺', approach: '留下来帮掌柜烘干残卷并守住巷口。', consequence: '赢得街坊信赖，却引来暗哨盯梢。' },
            { stance: 'pragmatic', label: '寻迹追源', approach: '顺着砖缝墨迹追查铜铃来路。', consequence: '先一步摸清黑手去向，但南巷无人值守。' },
            { stance: 'ruthless', label: '截卷索价', approach: '趁乱扣下半卷关键图谱待价而沽。', consequence: '获利丰厚，与书城正道反目。' },
            { stance: 'drift', label: '饮茶离巷', approach: '喝完热茶便退出是非之地。', consequence: '自身无虞，次日巷中已空了两家书铺。' },
          ],
        }],
        finalEcho: null,
        regionMatch: true,
        realmMatch: true,
        crisisActive: false,
      }],
      noticed: [],
      dormant: [],
      resolved: [],
      totalCatalog: 30,
    };

    const blank = { scope: 'ui', loading: false, reload() {} };
    const archive: Archive = {
      saveId: 'ui', head: 'head', key: 'ui', api: archiveApi('ui'),
      journal: blank, newer: false, comparison: undefined, latest: undefined,
      markDirty() {}, async compare() {}, clearComparison() {},
      crises: blank, storyArcs: { ...blank, data: mockData }, catalog: blank,
      action: '', blocked: false, async refreshBranch() {}, message: undefined, notify() {},
      async run() { return false; }, reload() {},
    };
    const guard: EditGuard = { changed: false, dirty() {}, leave: () => true };

    const html = renderToStaticMarkup(<StoryArcs archive={archive} guard={guard} />);
    expect(html).toContain('青溪残墨照夜灯');
    expect(html).toContain('人间温情底色');
    expect(html).toContain('暗潮代价锋芒');
    expect(html).toContain('青溪书城');
    expect(html).toContain('陆星沉');
    expect(html).toContain('后续 3 幕尚在尘雾之中');
    expect(html).toContain('守夜护铺');
  });
});
