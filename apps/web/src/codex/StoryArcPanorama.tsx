import { useMemo, useState, type ReactNode } from 'react';
import { Compass, ListFilter } from 'lucide-react';
import type { ActiveStorySpine, StoryArc, StoryArcPhase } from '@wuyu/shared';
import { storyArcRegionName, type StoryArcCatalogProgress } from './story-arcs.ts';

type ClusterKey = 'beihai' | 'dongcang' | 'xihuang' | 'nanman' | 'zhongtian' | 'cross';

interface ClusterSpec {
  key: ClusterKey;
  label: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  labelX: number;
  labelY: number;
  slots: readonly [number, number][];
}

const CLUSTERS: readonly ClusterSpec[] = [
  {
    key: 'beihai',
    label: '北海寒靛',
    cx: 450,
    cy: 84,
    rx: 170,
    ry: 56,
    labelX: 450,
    labelY: 22,
    slots: [
      [318, 86],
      [382, 58],
      [450, 48],
      [518, 58],
      [582, 86],
    ],
  },
  {
    key: 'zhongtian',
    label: '中天玄玉',
    cx: 450,
    cy: 266,
    rx: 108,
    ry: 72,
    labelX: 450,
    labelY: 184,
    slots: [
      [450, 218],
      [518, 256],
      [492, 316],
      [408, 316],
      [382, 256],
    ],
  },
  {
    key: 'xihuang',
    label: '西荒炽金',
    cx: 198,
    cy: 266,
    rx: 102,
    ry: 82,
    labelX: 198,
    labelY: 176,
    slots: [
      [134, 224],
      [212, 212],
      [262, 266],
      [212, 322],
      [134, 310],
    ],
  },
  {
    key: 'dongcang',
    label: '东苍青碧',
    cx: 702,
    cy: 266,
    rx: 102,
    ry: 82,
    labelX: 702,
    labelY: 176,
    slots: [
      [766, 224],
      [688, 212],
      [638, 266],
      [688, 322],
      [766, 310],
    ],
  },
  {
    key: 'nanman',
    label: '南蛮丹朱',
    cx: 450,
    cy: 422,
    rx: 170,
    ry: 52,
    labelX: 450,
    labelY: 368,
    slots: [
      [318, 412],
      [382, 434],
      [450, 444],
      [518, 434],
      [582, 412],
    ],
  },
  {
    key: 'cross',
    label: '跨疆星环',
    cx: 450,
    cy: 282,
    rx: 398,
    ry: 248,
    labelX: 450,
    labelY: 564,
    slots: [
      [140, 104],
      [760, 104],
      [140, 456],
      [760, 456],
      [450, 524],
    ],
  },
];

const CLUSTER_BY_KEY = new Map(CLUSTERS.map((c) => [c.key, c]));

const PHASE_NAMES: Record<StoryArcPhase, string> = {
  rumor: '风起初兆',
  escalation: '局势激化',
  climax: '劫难高潮',
  aftermath: '余波清算',
};

function clusterForArc(arc: StoryArc): ClusterKey {
  if (arc.scope === 'cross_domain') return 'cross';
  const primary = arc.regions[0];
  if (primary === 'beihai' || primary === 'dongcang' || primary === 'xihuang' || primary === 'nanman' || primary === 'zhongtian') {
    return primary;
  }
  return 'cross';
}

function shortStarTitle(title: string): string {
  const chars = [...title.trim()];
  if (chars.length <= 6) return title.trim();
  return chars.slice(0, 5).join('') + '…';
}

interface PositionedArc {
  arc: StoryArc;
  cluster: ClusterKey;
  x: number;
  y: number;
  spine?: ActiveStorySpine | undefined;
}

interface PanoramaEdge {
  key: string;
  from: PositionedArc;
  to: PositionedArc;
  d: string;
}

function buildCurve(from: PositionedArc, to: PositionedArc): string {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const cx = mx + (450 - mx) * 0.24;
  const cy = my + (282 - my) * 0.24;
  return `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
}

export function StoryArcPanorama({
  arcs,
  activeSpines,
  progress,
  headerSwitch,
  onSwitchToList,
  onSelectArc,
}: {
  arcs: readonly StoryArc[];
  activeSpines: readonly ActiveStorySpine[];
  progress?: StoryArcCatalogProgress | undefined;
  headerSwitch: ReactNode;
  onSwitchToList: () => void;
  onSelectArc: (arcId: string) => void;
}) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [clusterFilter, setClusterFilter] = useState<ClusterKey | 'all'>('all');

  const activeMap = useMemo(
    () => new Map(activeSpines.map((s) => [s.arcId, s])),
    [activeSpines],
  );

  const { nodes, nodeMap, edges, neighborMap } = useMemo(() => {
    const grouped = new Map<ClusterKey, StoryArc[]>(CLUSTERS.map((c) => [c.key, []]));
    for (const arc of arcs) {
      grouped.get(clusterForArc(arc))!.push(arc);
    }

    const builtNodes: PositionedArc[] = [];
    for (const cluster of CLUSTERS) {
      const list = grouped.get(cluster.key) ?? [];
      list.forEach((arc, index) => {
        const slot = cluster.slots[index % cluster.slots.length]!;
        const ringShift = Math.floor(index / cluster.slots.length) * 18;
        const dx = slot[0] - cluster.cx;
        const dy = slot[1] - cluster.cy;
        const len = Math.hypot(dx, dy) || 1;
        const x = ringShift ? slot[0] + (dx / len) * ringShift : slot[0];
        const y = ringShift ? slot[1] + (dy / len) * ringShift : slot[1];
        builtNodes.push({ arc, cluster: cluster.key, x, y, spine: activeMap.get(arc.id) });
      });
    }

    const map = new Map(builtNodes.map((n) => [n.arc.id, n]));
    const edgeSeen = new Set<string>();
    const builtEdges: PanoramaEdge[] = [];
    const neighbors = new Map<string, Set<string>>();
    const linkNeighbor = (a: string, b: string) => {
      let set = neighbors.get(a);
      if (!set) neighbors.set(a, set = new Set());
      set.add(b);
    };

    for (const node of builtNodes) {
      for (const targetId of node.arc.crossArcLinks ?? []) {
        const target = map.get(targetId);
        if (!target || target.arc.id === node.arc.id) continue;
        const pair = node.arc.id < target.arc.id
          ? node.arc.id + '|' + target.arc.id
          : target.arc.id + '|' + node.arc.id;
        linkNeighbor(node.arc.id, target.arc.id);
        linkNeighbor(target.arc.id, node.arc.id);
        if (edgeSeen.has(pair)) continue;
        edgeSeen.add(pair);
        builtEdges.push({ key: pair, from: node, to: target, d: buildCurve(node, target) });
      }
    }

    return { nodes: builtNodes, nodeMap: map, edges: builtEdges, neighborMap: neighbors };
  }, [activeMap, arcs]);

  const activeNode = focusedId ? nodeMap.get(focusedId) : undefined;
  const activeNeighbors = focusedId ? neighborMap.get(focusedId) : undefined;

  function isNodeHighlighted(node: PositionedArc): boolean {
    if (focusedId) {
      return node.arc.id === focusedId || !!activeNeighbors?.has(node.arc.id);
    }
    if (clusterFilter !== 'all') return node.cluster === clusterFilter;
    return true;
  }

  function isEdgeHighlighted(edge: PanoramaEdge): boolean {
    if (focusedId) {
      return edge.from.arc.id === focusedId || edge.to.arc.id === focusedId;
    }
    if (clusterFilter !== 'all') {
      return edge.from.cluster === clusterFilter || edge.to.cluster === clusterFilter;
    }
    return true;
  }

  return (
    <div className="world-book arc-panorama-shell" data-panorama="true">
      <div className="arc-panorama-header">
        {headerSwitch}
        <div className="arc-view-switch" role="group" aria-label="因果主线视图">
          <button type="button" aria-pressed="false" onClick={onSwitchToList}>
            <ListFilter size={15} />清单详情
          </button>
          <button type="button" aria-pressed="true">
            <Compass size={15} />五域星图总览
          </button>
        </div>
        <div className="arc-cluster-pills" role="group" aria-label="星簇聚焦">
          <button
            type="button"
            aria-pressed={clusterFilter === 'all'}
            onClick={() => setClusterFilter('all')}
          >
            全盘 ({arcs.length})
          </button>
          {CLUSTERS.map((c) => {
            const count = nodes.filter((n) => n.cluster === c.key).length;
            if (!count) return null;
            return (
              <button
                key={c.key}
                type="button"
                aria-pressed={clusterFilter === c.key}
                onClick={() => setClusterFilter((prev) => (prev === c.key ? 'all' : c.key))}
              >
                {c.label} ({count})
              </button>
            );
          })}
        </div>
      </div>

      <div className="arc-panorama-stage">
        {progress && (
          <div className="arc-progress-bar panorama" aria-label="全档因果进度总览">
            <div className="arc-progress-metrics">
              <span>入局 <b>{progress.activeArcCount}</b>/{progress.totalArcs}</span>
              <span>推演 <b>{progress.advancedStages}</b> 幕{progress.maxStage > 0 ? `（最高第${progress.maxStage}幕）` : ''}</span>
              <span>危机 <b>{progress.activeCrisisCount}</b>/{progress.totalCrisisCount}</span>
            </div>
            {progress.hottestArcId && (
              <button
                type="button"
                className="quiet arc-hot-jump"
                onClick={() => onSelectArc(progress.hottestArcId!)}
              >
                聚焦最热 · {progress.hottestArcTitle}
              </button>
            )}
          </div>
        )}
        <div className="arc-panorama-readout" aria-live="polite">
          {activeNode ? (
            <>
              <strong>{activeNode.arc.title}</strong>
              <span>
                {activeNode.arc.regions.map(storyArcRegionName).join(' · ')} · {activeNode.arc.tone} · {activeNode.arc.relatedCrisisIds.length} 场危机 · {activeNode.arc.crossArcLinks?.length ?? 0} 条跨线
                {activeNode.spine ? ` · 当前入局 第 ${activeNode.spine.currentStage} 幕（${PHASE_NAMES[activeNode.spine.currentPhase]}）` : ''}
              </span>
            </>
          ) : (
            <span>五域三十线因果星盘：共 {arcs.length} 条主线 · {edges.length} 道跨线呼应。点击或回车任意星点即可展开四幕脉络。</span>
          )}
        </div>

        <svg
          className="arc-panorama-svg"
          viewBox="0 0 900 576"
          role="img"
          aria-label="五域三十线全局因果星图总览"
        >
          <ellipse className="arc-pano-ring" cx="450" cy="282" rx="398" ry="248" />
          <ellipse className="arc-pano-ring inner" cx="450" cy="266" rx="250" ry="158" />

          {CLUSTERS.filter((c) => c.key !== 'cross').map((c) => {
            const dimmed = !focusedId && clusterFilter !== 'all' && clusterFilter !== c.key;
            return (
              <g key={c.key} className={`arc-pano-halo cluster-${c.key}${dimmed ? ' dimmed' : ''}`}>
                <ellipse cx={c.cx} cy={c.cy} rx={c.rx} ry={c.ry} />
                <text x={c.labelX} y={c.labelY}>{c.label}</text>
              </g>
            );
          })}
          <text
            x={CLUSTER_BY_KEY.get('cross')!.labelX}
            y={CLUSTER_BY_KEY.get('cross')!.labelY}
            className="arc-pano-cross-caption"
          >
            跨疆星环
          </text>

          <g className="arc-pano-edges">
            {edges.map((edge) => {
              const hot = isEdgeHighlighted(edge);
              const activeLink = focusedId && (edge.from.arc.id === focusedId || edge.to.arc.id === focusedId);
              const dimmed = (focusedId || clusterFilter !== 'all') && !hot;
              return (
                <path
                  key={edge.key}
                  d={edge.d}
                  className={`arc-pano-edge${activeLink ? ' hot' : ''}${dimmed ? ' dimmed' : ''}`}
                />
              );
            })}
          </g>

          <g className="arc-pano-nodes">
            {nodes.map((node) => {
              const hot = isNodeHighlighted(node);
              const isSelf = focusedId === node.arc.id;
              const live = node.spine;
              const labelY = node.y > 495 ? node.y - 16 : node.y + 20;
              const crisisCount = node.arc.relatedCrisisIds.length;
              const stageInfo = live ? `当前入局第${live.currentStage}幕·${PHASE_NAMES[live.currentPhase]}` : `${node.arc.acts.length}幕`;
              const titleText = `${node.arc.title} · ${node.arc.regions.map(storyArcRegionName).join(' / ')} · ${crisisCount} 危机 · ${stageInfo}`;
              return (
                <g
                  key={node.arc.id}
                  transform={`translate(${node.x.toFixed(1)} ${node.y.toFixed(1)})`}
                  className={`arc-pano-star cluster-${node.cluster}${live ? ' live' : ''}${isSelf ? ' focused' : ''}${!hot ? ' dimmed' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${titleText}，点击进入详情`}
                  onClick={() => onSelectArc(node.arc.id)}
                  onMouseEnter={() => setFocusedId(node.arc.id)}
                  onMouseLeave={() => setFocusedId((cur) => (cur === node.arc.id ? null : cur))}
                  onFocus={() => setFocusedId(node.arc.id)}
                  onBlur={() => setFocusedId((cur) => (cur === node.arc.id ? null : cur))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectArc(node.arc.id);
                    }
                  }}
                >
                  <title>{`${titleText}`}</title>
                  {live && <circle r="15" className="arc-pano-pulse" />}
                  <circle r={live ? 9 : 7} className="arc-pano-core" />
                  <text y={labelY - node.y} className="arc-pano-label">{shortStarTitle(node.arc.title)}</text>
                  {live && (
                    <g transform="translate(12 -12)" className="arc-pano-badge">
                      <rect x="-13" y="-8" width="26" height="15" rx="7" />
                      <text y="3">{`第${live.currentStage}幕`}</text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
}
