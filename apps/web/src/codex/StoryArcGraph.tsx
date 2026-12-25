import { useMemo } from 'react';
import { GitBranch } from 'lucide-react';
import type { ActiveStorySpine, PublicCrisisTemplate, StoryArc } from '@wuyu/shared';
import { STORY_ARC_SCOPE_LABELS, storyArcRegionName, type ResolvedLoreRef } from './story-arcs.ts';

interface GraphNode {
  id: string;
  label: string;
  sublabel: string;
  x: number;
  y: number;
  kind: 'crisis' | 'cross' | 'lore';
  clickable?: boolean;
  onClick?: () => void;
}

function truncateText(text: string, maxChars: number): string {
  const chars = [...text];
  return chars.length > maxChars ? chars.slice(0, maxChars - 1).join('') + '…' : text;
}

function fallbackLabel(id: string): string {
  return id.split('.').at(-1)?.replaceAll('_', ' ') || id;
}

function spreadArc(count: number, startAngle: number, endAngle: number, cx: number, cy: number, rx: number, ry: number) {
  if (count <= 0) return [];
  if (count === 1) {
    const mid = (startAngle + endAngle) / 2;
    return [{ x: cx + Math.cos(mid) * rx, y: cy + Math.sin(mid) * ry }];
  }
  return Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1);
    const angle = startAngle + (endAngle - startAngle) * t;
    return { x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry };
  });
}

export function StoryArcGraph({
  arc,
  allArcs,
  activeSpine,
  crises,
  loreTitles,
  onSelectArc,
  onOpenLore,
}: {
  arc: StoryArc;
  allArcs: readonly StoryArc[];
  activeSpine?: ActiveStorySpine | undefined;
  crises: ReadonlyMap<string, PublicCrisisTemplate>;
  loreTitles: ReadonlyMap<string, ResolvedLoreRef>;
  onSelectArc: (arcId: string) => void;
  onOpenLore?: ((loreId: string) => void) | undefined;
}) {
  const { nodes, overflowLore, summaryText } = useMemo(() => {
    const arcById = new Map(allArcs.map((item) => [item.id, item]));
    const crisisIds = arc.relatedCrisisIds.slice(0, 3);
    const crossArcs = (arc.crossArcLinks ?? [])
      .map((id) => arcById.get(id))
      .filter((item): item is StoryArc => !!item)
      .slice(0, 3);
    const rawLore = [
      ...arc.keyNpcIds.map((id) => ({ id, role: '人物' })),
      ...arc.factionIds.map((id) => ({ id, role: '势力' })),
      ...(arc.secretRealmIds ?? []).map((id) => ({ id, role: '秘境' })),
    ];
    const dedupLore: { id: string; role: string }[] = [];
    const seenLore = new Set<string>();
    for (const item of rawLore) {
      if (seenLore.has(item.id)) continue;
      seenLore.add(item.id);
      dedupLore.push(item);
    }
    const loreSlice = dedupLore.slice(0, 5);
    const overflow = Math.max(0, dedupLore.length - loreSlice.length);

    const cx = 320;
    const cy = 148;
    const built: GraphNode[] = [];

    const crisisPts = spreadArc(crisisIds.length, -Math.PI * 0.88, -Math.PI * 0.57, cx, cy, 224, 96);
    crisisIds.forEach((cid, i) => {
      const crisis = crises.get(cid);
      const title = crisis?.title ?? fallbackLabel(cid);
      const sub = crisis ? (crisis.poolType === 'periodic' ? '定期危机' : '不定期危机') : '关联危机';
      built.push({ id: 'crisis:' + cid, label: title, sublabel: sub, ...crisisPts[i]!, kind: 'crisis' });
    });

    const crossPts = spreadArc(crossArcs.length, -Math.PI * 0.43, -Math.PI * 0.12, cx, cy, 224, 96);
    crossArcs.forEach((linked, i) => {
      built.push({
        id: 'arc:' + linked.id,
        label: linked.title,
        sublabel: '跨线 · ' + (linked.regions[0] ? storyArcRegionName(linked.regions[0]) : '五域'),
        ...crossPts[i]!,
        kind: 'cross',
        clickable: true,
        onClick: () => onSelectArc(linked.id),
      });
    });

    const lorePts = spreadArc(loreSlice.length, Math.PI * 0.86, Math.PI * 0.14, cx, cy, 238, 108);
    loreSlice.forEach(({ id, role }, i) => {
      const resolved = loreTitles.get(id);
      const title = resolved?.title ?? fallbackLabel(id);
      const clickable = !!resolved && !!onOpenLore;
      built.push({
        id: 'lore:' + id,
        label: title,
        sublabel: role,
        ...lorePts[i]!,
        kind: 'lore',
        clickable,
        ...(clickable ? { onClick: () => onOpenLore!(resolved.id) } : {}),
      });
    });

    const desc = [
      arc.title,
      crisisIds.length ? '危机 ' + crisisIds.length + ' 项' : '',
      crossArcs.length ? '跨线 ' + crossArcs.length + ' 脉' : '',
      dedupLore.length ? '人物势力秘境 ' + dedupLore.length + ' 项' : '',
    ].filter(Boolean).join('，');

    return { nodes: built, overflowLore: overflow, summaryText: desc };
  }, [arc, allArcs, crises, loreTitles, onSelectArc, onOpenLore]);

  if (!nodes.length) return null;

  const centerSub = activeSpine
    ? `入局 · 第 ${activeSpine.currentStage} 幕`
    : STORY_ARC_SCOPE_LABELS[arc.scope];

  return (
    <details className="arc-graph-panel" open>
      <summary>
        <GitBranch size={16} />
        <strong>区域因果星图</strong>
        <span>共 {nodes.length + 1} 节点{overflowLore > 0 ? `（另有 ${overflowLore} 项锚点）` : ''}</span>
      </summary>
      <div className="arc-graph-wrap">
        <svg viewBox="0 0 640 310" className="arc-graph-svg" role="img" aria-label={summaryText}>
          <ellipse cx="320" cy="148" rx="224" ry="102" className="arc-graph-orbit" />
          {nodes.map((node) => (
            <line
              key={'edge-' + node.id}
              x1="320"
              y1="148"
              x2={node.x}
              y2={node.y}
              className={'arc-graph-edge ' + node.kind}
            />
          ))}
          <g transform="translate(320 148)" className={'arc-graph-hub' + (activeSpine ? ' live' : '')}>
            <title>{arc.title}</title>
            <rect x="-82" y="-31" width="164" height="62" rx="8" />
            <text y="-4" className="arc-graph-title">{truncateText(arc.title, 9)}</text>
            <text y="18" className="arc-graph-sub">{centerSub}</text>
          </g>
          {nodes.map((node) => (
            <g
              key={node.id}
              transform={`translate(${node.x.toFixed(1)} ${node.y.toFixed(1)})`}
              className={`arc-graph-node ${node.kind}${node.clickable ? ' interactive' : ''}`}
              role={node.clickable ? 'button' : undefined}
              tabIndex={node.clickable ? 0 : undefined}
              aria-label={node.clickable ? `${node.label}（${node.sublabel}），点击跳转` : `${node.label}（${node.sublabel}）`}
              onClick={node.onClick}
              onKeyDown={node.clickable ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  node.onClick?.();
                }
              } : undefined}
            >
              <title>{`${node.label} · ${node.sublabel}`}</title>
              <rect x="-66" y="-23" width="132" height="46" rx="5" />
              <text y="-3" className="arc-graph-title">{truncateText(node.label, 8)}</text>
              <text y="14" className="arc-graph-sub">{truncateText(node.sublabel, 10)}</text>
            </g>
          ))}
        </svg>
        <ul className="arc-graph-legend" aria-label="图谱节点文字清单">
          {nodes.map((node) => (
            <li key={'leg-' + node.id}>
              <span>{node.sublabel}</span>
              {node.clickable ? (
                <button type="button" className="quiet" onClick={node.onClick}>{node.label}</button>
              ) : (
                <b>{node.label}</b>
              )}
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
