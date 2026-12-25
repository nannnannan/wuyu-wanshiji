import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Compass,
  Copy,
  Flame,
  GitBranch,
  ListFilter,
  MapPin,
  Search,
  Sparkles,
  Users,
  Wind,
  X,
} from 'lucide-react';
import type {
  ActiveStorySpine,
  PublicCrisisTemplate,
  StoryArc,
  StoryArcCatalog,
  StoryArcRegion,
  StoryArcScope,
} from '@wuyu/shared';
import { sceneArt } from '../art/index.ts';
import { Busy, Failure } from '../ui/index.ts';
import {
  STORY_ARC_PHASE_LABELS,
  STORY_ARC_REGIONS,
  STORY_ARC_SCOPE_LABELS,
  collectStoryArcAnchorIds,
  filterStoryArcs,
  formatStoryArcChronicleMarkdown,
  readStoryArcCatalog,
  readStoryCrisisMap,
  resolvePublicLoreTitles,
  storyArcRegionName,
  storyArcStamp,
  summarizeStoryArcProgress,
  type ResolvedLoreRef,
  type StoryArcFilter,
} from './story-arcs.ts';
import { StoryArcGraph } from './StoryArcGraph.tsx';
import { StoryArcPanorama } from './StoryArcPanorama.tsx';

const INITIAL_FILTER: StoryArcFilter = { q: '', region: '', scope: '', onlyActive: false, crisisType: '' };

function fallbackIdLabel(id: string): string {
  return id.split('.').at(-1)?.replaceAll('_', ' ') || id;
}

export function StoryArcDetail({
  arc,
  allArcs,
  activeSpine,
  crises,
  loreTitles,
  readingBack,
  onBack,
  onSelectArc,
  onOpenLore,
}: {
  arc: StoryArc;
  allArcs: readonly StoryArc[];
  activeSpine?: ActiveStorySpine | undefined;
  crises: ReadonlyMap<string, PublicCrisisTemplate>;
  loreTitles: ReadonlyMap<string, ResolvedLoreRef>;
  readingBack: boolean;
  onBack: () => void;
  onSelectArc: (arcId: string) => void;
  onOpenLore?: ((loreId: string) => void) | undefined;
}) {
  const [broken, setBroken] = useState(false);
  const [expandAll, setExpandAll] = useState(false);
  const [copied, setCopied] = useState(false);
  const sortedActs = useMemo(() => [...arc.acts].sort((a, b) => a.stage - b.stage), [arc.acts]);
  const primaryRegion = arc.regions.find((r) => r !== 'global' && r !== 'waihai') ?? arc.regions[0] ?? 'global';
  const art = sceneArt(null, primaryRegion);
  const arcMap = useMemo(() => new Map(allArcs.map((item) => [item.id, item])), [allArcs]);
  const linkedArcs = (arc.crossArcLinks ?? []).map((id) => arcMap.get(id)).filter((item): item is StoryArc => !!item);

  useEffect(() => { setBroken(false); setExpandAll(false); setCopied(false); }, [arc.id]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copyChronicle() {
    const md = formatStoryArcChronicleMarkdown(arc, activeSpine, { crises, loreTitles });
    try {
      await navigator.clipboard?.writeText(md);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const renderLoreChip = (id: string) => {
    const resolved = loreTitles.get(id);
    const label = resolved?.title ?? fallbackIdLabel(id);
    if (resolved && onOpenLore) {
      return (
        <button key={id} type="button" className="arc-chip interactive" onClick={() => onOpenLore(resolved.id)}>
          <span>{label}</span>
          <ChevronRight size={13} />
        </button>
      );
    }
    return <span key={id} className="arc-chip">{label}</span>;
  };

  return (
    <article className="codex-sheet story-arc-sheet" aria-label="因果主线详情">
      <button type="button" className={'secondary codex-back' + (readingBack ? ' has-trail' : '')} onClick={onBack}>
        <ArrowLeft size={16} />返回主线目录
      </button>
      <header className="codex-painting">
        {!broken && <img src={art} style={{ objectPosition: '50% 46%' }} onError={() => setBroken(true)} alt="" />}
        <div>
          <p>
            <MapPin size={15} />
            {arc.regions.map(storyArcRegionName).join(' · ')}
            <i />
            {STORY_ARC_SCOPE_LABELS[arc.scope]}
            <i />
            {arc.tone}
          </p>
          <h3>{arc.title}</h3>
        </div>
      </header>
      <div className="codex-copy">
        <div className="codex-evidence">
          {activeSpine ? (
            <>
              <span className="arc-live-pill">当前入局 · 第 {activeSpine.currentStage} 幕 · {STORY_ARC_PHASE_LABELS[activeSpine.currentPhase]}</span>
              <span>{activeSpine.nextActHint ? '后续动向：' + activeSpine.nextActHint : '此脉正值局中演进'}</span>
            </>
          ) : (
            <>
              <span>{sortedActs.length} 幕因果</span>
              <span>公开推演脉络 · 查阅不会变更当前剧情</span>
            </>
          )}
          <button
            type="button"
            className={'quiet arc-copy-btn' + (copied ? ' copied' : '')}
            onClick={() => void copyChronicle()}
          >
            {copied ? <><Check size={14} />已复制摘录</> : <><Copy size={14} />复制因果摘录</>}
          </button>
        </div>

        <p className="codex-lead">{arc.premise}</p>

        <section className="arc-stakes" aria-label="真实代价">
          <h4><Flame size={16} />势局真实代价</h4>
          <p>{arc.stakes}</p>
        </section>

        <section className="arc-acts" aria-label="四幕因果脉络">
          <div className="arc-section-head">
            <h4><GitBranch size={17} />四幕因果脉络</h4>
            <button type="button" className="quiet" onClick={() => setExpandAll((prev) => !prev)}>
              {expandAll ? '收起其余幕次' : '展开全部幕次'}
            </button>
          </div>
          <ol className="arc-timeline">
            {sortedActs.map((act) => {
              const isCurrent = activeSpine?.currentStage === act.stage;
              return (
                <li
                  key={act.stage}
                  className="arc-timeline-item"
                  data-phase={act.phase}
                  data-active={isCurrent || undefined}
                >
                  <details className="arc-act" open={expandAll || isCurrent || (!activeSpine && act.stage === 1)}>
                    <summary>
                      <span className="arc-stage-tag">第 {act.stage} 幕 · {STORY_ARC_PHASE_LABELS[act.phase]}</span>
                      {isCurrent && <span className="arc-live-badge">当下所处</span>}
                      <strong>{act.title}</strong>
                    </summary>
                    <div className="arc-act-body">
                      <p>{act.summary}</p>
                      {act.triggerHint && (
                        <p className="arc-trigger"><Sparkles size={14} /><span>触发机缘：{act.triggerHint}</span></p>
                      )}
                      {act.entryIds.length > 0 && (
                        <div className="arc-chip-row" aria-label="本幕关联词条">
                          {act.entryIds.map(renderLoreChip)}
                        </div>
                      )}
                    </div>
                  </details>
                </li>
              );
            })}
          </ol>
        </section>

        <section className="arc-anchors" aria-label="关联危机与核心人物势力">
          <h4><Compass size={17} />势局关联与伏笔</h4>
          <StoryArcGraph
            arc={arc}
            allArcs={allArcs}
            activeSpine={activeSpine}
            crises={crises}
            loreTitles={loreTitles}
            onSelectArc={onSelectArc}
            onOpenLore={onOpenLore}
          />
          <div className="arc-anchor-grid">
            {arc.relatedCrisisIds.length > 0 && (
              <div className="arc-anchor-group">
                <h5><Wind size={15} />关联危机</h5>
                <div className="arc-chip-row">
                  {arc.relatedCrisisIds.map((crisisId) => {
                    const crisis = crises.get(crisisId);
                    return (
                      <span key={crisisId} className="arc-chip crisis">
                        {crisis ? `${crisis.title} · ${crisis.poolType === 'periodic' ? '定期' : '不定期'}` : fallbackIdLabel(crisisId)}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
            {arc.keyNpcIds.length > 0 && (
              <div className="arc-anchor-group">
                <h5><Users size={15} />核心人物</h5>
                <div className="arc-chip-row">{arc.keyNpcIds.map(renderLoreChip)}</div>
              </div>
            )}
            {arc.factionIds.length > 0 && (
              <div className="arc-anchor-group">
                <h5><Compass size={15} />关联势力</h5>
                <div className="arc-chip-row">{arc.factionIds.map(renderLoreChip)}</div>
              </div>
            )}
            {(arc.secretRealmIds?.length ?? 0) > 0 && (
              <div className="arc-anchor-group">
                <h5><MapPin size={15} />牵涉秘境</h5>
                <div className="arc-chip-row">{arc.secretRealmIds!.map(renderLoreChip)}</div>
              </div>
            )}
          </div>
          {linkedArcs.length > 0 && (
            <section className="codex-links">
              <h4>跨线因果呼应</h4>
              {linkedArcs.map((linked) => (
                <button key={linked.id} type="button" onClick={() => onSelectArc(linked.id)}>
                  <span>{linked.title}（{linked.regions.map(storyArcRegionName).join(' · ')}）</span>
                  <ChevronRight size={14} />
                </button>
              ))}
            </section>
          )}
        </section>
      </div>
    </article>
  );
}

export function StoryArcsView({
  saveId,
  headerSwitch,
  initialCatalog,
  initialCrises,
  initialLoreTitles,
  initialArcId,
  initialViewMode = 'list',
  onOpenLore,
}: {
  saveId?: string | undefined;
  headerSwitch: ReactNode;
  initialCatalog?: StoryArcCatalog | undefined;
  initialCrises?: ReadonlyMap<string, PublicCrisisTemplate> | undefined;
  initialLoreTitles?: ReadonlyMap<string, ResolvedLoreRef> | undefined;
  initialArcId?: string | undefined;
  initialViewMode?: 'list' | 'panorama' | undefined;
  onOpenLore?: ((loreId: string) => void) | undefined;
}) {
  const [catalog, setCatalog] = useState<StoryArcCatalog | undefined>(initialCatalog);
  const [crises, setCrises] = useState<ReadonlyMap<string, PublicCrisisTemplate>>(() => initialCrises ?? new Map());
  const [loreTitles, setLoreTitles] = useState<ReadonlyMap<string, ResolvedLoreRef>>(() => initialLoreTitles ?? new Map());
  const [filter, setFilter] = useState<StoryArcFilter>(INITIAL_FILTER);
  const [selectedId, setSelectedId] = useState<string>(
    initialArcId ?? initialCatalog?.activeSpines?.[0]?.arcId ?? initialCatalog?.arcs[0]?.id ?? '',
  );
  const [viewMode, setViewMode] = useState<'list' | 'panorama'>(initialArcId ? 'list' : initialViewMode);
  const [reading, setReading] = useState(!!initialArcId);
  const [loading, setLoading] = useState(!initialCatalog);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const pane = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!initialArcId) return;
    setSelectedId(initialArcId);
    setViewMode('list');
    setReading(true);
  }, [initialArcId]);

  useEffect(() => {
    if (initialCatalog) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError('');
    void Promise.all([
      readStoryArcCatalog(ctrl.signal, saveId),
      readStoryCrisisMap(ctrl.signal).catch(() => new Map<string, PublicCrisisTemplate>()),
    ]).then(([loaded, crisisMap]) => {
      if (ctrl.signal.aborted) return;
      setCatalog(loaded);
      setCrises(crisisMap);
      const requested = initialArcId && loaded.arcs.some((a) => a.id === initialArcId) ? initialArcId : '';
      if (requested) {
        setSelectedId(requested);
        setReading(true);
        return;
      }
      const preferredId = loaded.activeSpines?.[0]?.arcId ?? loaded.arcs[0]?.id ?? '';
      if (preferredId && !loaded.arcs.some((a) => a.id === selectedId)) {
        setSelectedId(preferredId);
      } else if (loaded.activeSpines?.[0]?.arcId && !selectedId) {
        setSelectedId(loaded.activeSpines[0].arcId);
      }
    }).catch(() => {
      if (!ctrl.signal.aborted) setError('因果主线目录暂时读不到。');
    }).finally(() => {
      if (!ctrl.signal.aborted) setLoading(false);
    });
    return () => ctrl.abort();
  }, [attempt, initialArcId, initialCatalog, saveId]);

  const arcs = catalog?.arcs ?? [];
  const activeSpines = catalog?.activeSpines ?? [];
  const activeMap = useMemo(
    () => new Map(activeSpines.map((spine) => [spine.arcId, spine])),
    [activeSpines],
  );
  const progress = useMemo(
    () => summarizeStoryArcProgress(arcs, activeSpines, crises),
    [arcs, activeSpines, crises],
  );
  const filtered = useMemo(
    () => filterStoryArcs(arcs, filter, activeSpines, crises, loreTitles),
    [arcs, filter, activeSpines, crises, loreTitles],
  );
  const selected = filtered.find((arc) => arc.id === selectedId) ?? filtered[0];

  useEffect(() => {
    if (initialCatalog || !arcs.length) return;
    const missing = collectStoryArcAnchorIds(arcs).filter((id) => !loreTitles.has(id));
    if (!missing.length) return;
    const ctrl = new AbortController();
    void resolvePublicLoreTitles(missing, ctrl.signal).then((titles) => {
      if (!ctrl.signal.aborted && titles.size) {
        setLoreTitles((prev) => new Map([...prev, ...titles]));
      }
    });
    return () => ctrl.abort();
  }, [arcs, initialCatalog]);

  useEffect(() => {
    if (!selected) return;
    const ids = [
      ...selected.keyNpcIds,
      ...selected.factionIds,
      ...(selected.secretRealmIds ?? []),
      ...selected.acts.flatMap((act) => act.entryIds),
    ].filter((id) => !loreTitles.has(id));
    if (!ids.length) return;
    const ctrl = new AbortController();
    void resolvePublicLoreTitles(ids, ctrl.signal).then((titles) => {
      if (!ctrl.signal.aborted && titles.size) {
        setLoreTitles((prev) => new Map([...prev, ...titles]));
      }
    });
    return () => ctrl.abort();
  }, [selected?.id]);

  function selectArc(id: string) {
    setSelectedId(id);
    setViewMode('list');
    setReading(true);
    pane.current?.scrollTo(0, 0);
  }

  if (viewMode === 'panorama' && arcs.length > 0) {
    return (
      <StoryArcPanorama
        arcs={arcs}
        activeSpines={activeSpines}
        progress={progress}
        headerSwitch={headerSwitch}
        onSwitchToList={() => setViewMode('list')}
        onSelectArc={selectArc}
      />
    );
  }

  return (
    <div className="world-book" data-reading={reading}>
      <section className="codex-index" aria-label="因果主线目录">
        <div className="codex-tools">
          {headerSwitch}
          {arcs.length > 0 && (
            <div className="arc-progress-bar" aria-label="全档因果进度总览">
              <div className="arc-progress-metrics">
                <span>入局 <b>{progress.activeArcCount}</b>/{progress.totalArcs}</span>
                <span>推演 <b>{progress.advancedStages}</b> 幕{progress.maxStage > 0 ? `（最高第${progress.maxStage}幕）` : ''}</span>
                <span>危机 <b>{progress.activeCrisisCount}</b>/{progress.totalCrisisCount}</span>
              </div>
              {progress.hottestArcId && (
                <button
                  type="button"
                  className="quiet arc-hot-jump"
                  onClick={() => selectArc(progress.hottestArcId!)}
                >
                  聚焦最热 · {progress.hottestArcTitle}
                </button>
              )}
            </div>
          )}
          <div className="arc-view-switch" role="group" aria-label="因果主线视图">
            <button type="button" aria-pressed="true" onClick={() => setViewMode('list')}>
              <ListFilter size={15} />清单详情
            </button>
            <button
              type="button"
              aria-pressed="false"
              disabled={!arcs.length}
              onClick={() => setViewMode('panorama')}
            >
              <Compass size={15} />五域星图总览
            </button>
          </div>
          <div className="arc-quick-pills" role="group" aria-label="快捷态势筛选">
            <button
              type="button"
              aria-pressed={!filter.onlyActive && !filter.crisisType}
              onClick={() => setFilter((prev) => ({ ...prev, onlyActive: false, crisisType: '' }))}
            >
              全部主线 ({arcs.length})
            </button>
            {activeSpines.length > 0 && (
              <button
                type="button"
                aria-pressed={!!filter.onlyActive}
                onClick={() => setFilter((prev) => ({ ...prev, onlyActive: !prev.onlyActive }))}
              >
                当前入局 ({activeSpines.length})
              </button>
            )}
            <button
              type="button"
              aria-pressed={filter.crisisType === 'periodic'}
              onClick={() => setFilter((prev) => ({ ...prev, crisisType: prev.crisisType === 'periodic' ? '' : 'periodic' }))}
            >
              含定期危机
            </button>
            <button
              type="button"
              aria-pressed={filter.crisisType === 'irregular'}
              onClick={() => setFilter((prev) => ({ ...prev, crisisType: prev.crisisType === 'irregular' ? '' : 'irregular' }))}
            >
              含不定期危机
            </button>
          </div>
          <div className="codex-search">
            <Search size={17} />
            <input
              className="field"
              aria-label="搜索因果主线"
              placeholder="搜主线、人物、宗门、危机或钩子"
              value={filter.q}
              maxLength={120}
              onChange={(e) => setFilter((prev) => ({ ...prev, q: e.target.value }))}
            />
            {filter.q && (
              <button
                type="button"
                className="quiet"
                aria-label="清空主线搜索"
                onClick={() => setFilter((prev) => ({ ...prev, q: '' }))}
              >
                <X size={16} />
              </button>
            )}
          </div>
          <div className="codex-filters">
            <select
              className="field"
              aria-label="筛选主线地域"
              value={filter.region}
              onChange={(e) => setFilter((prev) => ({ ...prev, region: e.target.value as StoryArcRegion | '' }))}
            >
              <option value="">全部地域</option>
              {STORY_ARC_REGIONS.map((region) => (
                <option key={region} value={region}>{storyArcRegionName(region)}</option>
              ))}
            </select>
            <select
              className="field"
              aria-label="筛选主线格局"
              value={filter.scope}
              onChange={(e) => setFilter((prev) => ({ ...prev, scope: e.target.value as StoryArcScope | '' }))}
            >
              <option value="">全部格局</option>
              <option value="regional">一域风波</option>
              <option value="cross_domain">五域跨疆</option>
            </select>
          </div>
        </div>
        <div className="codex-results" aria-busy={loading}>
          {error ? (
            <Failure message={error} retry={() => setAttempt((n) => n + 1)} />
          ) : loading ? (
            <Busy>推演势局</Busy>
          ) : !filtered.length ? (
            <div className="codex-blank">
              <GitBranch />
              <p>{arcs.length ? '当前筛选下没有相符的因果主线。' : '尚未编制因果主线目录。'}</p>
              {(filter.q || filter.region || filter.scope || filter.onlyActive || filter.crisisType) && (
                <button type="button" className="quiet" onClick={() => setFilter(INITIAL_FILTER)}>清除筛选</button>
              )}
            </div>
          ) : (
            filtered.map((arc) => {
              const live = activeMap.get(arc.id);
              const anchorLabels = [...arc.keyNpcIds.slice(0, 2), ...arc.factionIds.slice(0, 1)]
                .map((id) => loreTitles.get(id)?.title ?? fallbackIdLabel(id));
              return (
                <button
                  type="button"
                  key={arc.id}
                  aria-pressed={selected?.id === arc.id}
                  data-active-arc={live ? 'true' : undefined}
                  onClick={() => selectArc(arc.id)}
                >
                  <span className="codex-stamp">{storyArcStamp(arc)}</span>
                  <span>
                    <strong>{arc.title}</strong>
                    <small>{arc.regions.map(storyArcRegionName).join(' · ')} · {arc.tone}</small>
                    {(anchorLabels.length > 0 || arc.relatedCrisisIds.length > 0) && (
                      <small className="arc-card-anchors">
                        {[...anchorLabels, arc.relatedCrisisIds.length ? `${arc.relatedCrisisIds.length} 场危机` : ''].filter(Boolean).join(' · ')}
                      </small>
                    )}
                    {live && <span className="arc-live-badge">当前入局 · 第 {live.currentStage} 幕</span>}
                  </span>
                  <i>{arc.acts.length} 幕</i>
                </button>
              );
            })
          )}
        </div>
        {catalog && (
          <footer>
            <span aria-live="polite">{filtered.length} / {arcs.length} 条主线</span>
            <small>{catalog.updatedAt ? '编订 ' + catalog.updatedAt : '公开推演卷'}</small>
          </footer>
        )}
      </section>
      <div className="codex-right" ref={pane}>
        {selected ? (
          <StoryArcDetail
            key={selected.id}
            arc={selected}
            allArcs={arcs}
            activeSpine={activeMap.get(selected.id)}
            crises={crises}
            loreTitles={loreTitles}
            readingBack={reading}
            onBack={() => setReading(false)}
            onSelectArc={selectArc}
            onOpenLore={onOpenLore}
          />
        ) : loading ? (
          <Busy>展卷</Busy>
        ) : (
          <div className="codex-blank">
            <GitBranch size={38} />
            <p>五域势局与因果主线只读供参详，不会改动当前剧情分支。</p>
          </div>
        )}
      </div>
    </div>
  );
}
