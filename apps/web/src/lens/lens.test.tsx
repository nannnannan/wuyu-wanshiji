import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { LensView } from '@wuyu/shared';
import { LensBody } from './index.ts';

describe('PromptLens StoryTracePanel linking & hygiene', () => {
  const baseView: LensView = {
    mode: 'recorded',
    kind: 'normal',
    headNodeId: 'n1',
    blocks: [{
      title: '主笔准则',
      role: 'system',
      group: 'rules',
      chars: 24,
      text: '按公开材料行文。',
    }],
    notice: [],
    storyTrace: {
      spines: [
        {
          arcId: 'arc.dongcang.01_test',
          title: '幽月暗峰白旗夺魂与魂绫血路——secretHint:绝密',
          scope: 'regional',
          regions: ['dongcang'],
          currentStage: 3,
          currentPhase: 'climax',
          currentActTitle: '第三幕：借月夺舍——content_secret',
          currentActSummary: '白旗空船连发。',
          stakes: '运河航道封死。',
          matchedBy: ['crisis:p-dongcang-white-flags', 'npc:npc.dongcang.qi_zhuying'],
        },
      ],
      arcSources: [
        { id: 'loc.dongcang.tongzui_stele_embankment', title: '通罪碑堤——affinity_hidden', placed: true, slot: 'B', granularity: 3 },
      ],
    },
  };

  it('renders 查看全貌 jump button when openArc is provided and strips em-dashes & secrets', () => {
    const htmlWithJump = renderToStaticMarkup(<LensBody view={baseView} openArc={vi.fn()} />);
    expect(htmlWithJump).toContain('因果主线与激活追踪');
    expect(htmlWithJump).toContain('幽月暗峰白旗夺魂与魂绫血路');
    expect(htmlWithJump).toContain('第 3 幕 · 劫难高潮');
    expect(htmlWithJump).toContain('查看全貌');
    expect(htmlWithJump).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);

    const htmlNoJump = renderToStaticMarkup(<LensBody view={baseView} />);
    expect(htmlNoJump).not.toContain('查看全貌');
    expect(htmlNoJump).not.toMatch(/——|secretHint|content_secret|affinity_hidden/u);
  });
});
