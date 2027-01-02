import { useMemo, useState, type FormEvent } from 'react';
import { Bookmark, Check, ChevronRight, Compass, Flame, HeartHandshake, Pin, Search, Sparkles } from 'lucide-react';
import {
  realmLabel, type Region, type SaveStoryArc, type StoryActPhase, type StoryArcPatch, type StoryBranchStance,
} from '@wuyu/shared';
import { regionName } from '../ui/index.ts';
import { Empty, ReadNotice, Split, type EditGuard } from './Workbench.tsx';
import type { Archive } from './useArchive.ts';

type Bucket = 'active' | 'noticed' | 'dormant' | 'resolved';

const BUCKET_LABELS: Record<Bucket, string> = {
  active: '正入局',
  noticed: '初闻风声',
  dormant: '未启',
  resolved: '已结卷',
};

const PHASE_LABELS: Record<StoryActPhase, string> = {
  qi: '起 · 烟火微澜',
  cheng: '承 · 暗潮试锋',
  zhuan: '转 · 血火抉择',
  he: '合 · 因果余韵',
};

const STANCE_LABELS: Record<StoryBranchStance, string> = {
  warmth: '温情守护',
  pragmatic: '权衡谋定',
  ruthless: '狠辣夺利',
  drift: '抽身旁观',
};

const STANCES: readonly StoryBranchStance[] = ['warmth', 'pragmatic', 'ruthless', 'drift'];

function regionBadge(arc: SaveStoryArc): string {
  if (arc.subRegion === 'waihai') return '外海 · 跨域';
  return arc.region === 'global' ? '五域长卷' : regionName(arc.region);
}

function ArcDetail({ item, archive, guard, onBucketChange }: {
  item: SaveStoryArc;
  archive: Archive;
  guard: EditGuard;
  onBucketChange: (next: Bucket) => void;
}) {
  const [stance, setStance] = useState<StoryBranchStance | ''>(item.stance ?? '');
  const [note, setNote] = useState(item.note ?? '');

  function runAction(label: string, patch: StoryArcPatch, targetBucket?: Bucket) {
    void archive.run(label, async (api, signal) => {
      const updated = await api.patchStoryArc(item.id, patch, signal);
      if (!signal.aborted) {
        guard.dirty(false);
        setStance(updated.stance ?? '');
        setNote(updated.note ?? '');
        if (targetBucket) onBucketChange(targetBucket);
      }
      if (patch.action === 'activate' || patch.action === 'pin') return `已入局《${updated.title}》，当前第 ${updated.stage} 幕。`;
      if (patch.action === 'advance') return `《${updated.title}》推进至第 ${updated.stage} 幕。`;
      if (patch.action === 'resolve') return `《${updated.title}》已结卷留韵。`;
      if (patch.action === 'unpin') return `已取消置顶《${updated.title}》。`;
      return `已记下《${updated.title}》的抉择手记。`;
    });
  }

  function submitRecord(e: FormEvent) {
    e.preventDefault();
    const trimmed = note.trim();
    if (!stance && !trimmed) return;
    runAction('正在记入脉络手记', {
      action: 'record',
      ...(stance ? { stance } : {}),
      ...(trimmed ? { note: trimmed } : {}),
    });
  }

  const lockedCount = 4 - item.visibleActs.length;
  const disabled = archive.blocked || !!archive.action;

  return <article className="folio-form case-file story-arc-detail">
    <header className="folio-heading">
      <small>
        {regionBadge(item)} · {realmLabel(item.realmRange.min)}至{realmLabel(item.realmRange.max)}
        {item.crisisActive ? ' · 正应劫数' : ''}
        {item.pinned ? ' · 已置顶入景' : ''}
      </small>
      <h3>
        <span>{item.status === 'active' ? `第 ${item.stage}/4 幕` : BUCKET_LABELS[item.status]}</span>
        {item.title}
      </h3>
      <p>{item.theme}</p>
    </header>

    <section className="story-arc-balance" aria-label="阴阳两面">
      <div className="story-arc-card warmth">
        <h4><HeartHandshake size={16} />人间温情底色</h4>
        <p>{item.warmthCore}</p>
      </div>
      <div className="story-arc-card edge">
        <h4><Flame size={16} />暗潮代价锋芒</h4>
        <p>{item.darkEdge}</p>
      </div>
    </section>

    <section className="story-arc-actions">
      {(item.status === 'dormant' || item.status === 'noticed') && (
        <div className="folio-buttons">
          <button
            type="button"
            className="primary"
            disabled={disabled}
            onClick={() => runAction('正在执卷入局', { action: 'activate', ...(stance ? { stance } : {}) }, 'active')}
          >
            <Compass size={16} />执卷入局（启第一幕）
          </button>
        </div>
      )}

      {item.status === 'active' && (
        <form onSubmit={submitRecord} className="response-form">
          <fieldset className="folio-fields" disabled={disabled}>
            <div className="folio-picks" role="group" aria-label="当下抉择倾向">
              {STANCES.map((st) => (
                <button
                  key={st}
                  type="button"
                  aria-pressed={stance === st}
                  onClick={() => { setStance(st); guard.dirty(true); }}
                >
                  {STANCE_LABELS[st]}
                </button>
              ))}
            </div>
            <label>
              脉络手记 <small className="folio-count">{note.length} / 240</small>
              <textarea
                className="field"
                rows={2}
                maxLength={240}
                value={note}
                placeholder="记下此幕你的选择、牵挂或伏笔，主笔将承接这份因果。"
                onChange={(e) => { setNote(e.target.value); guard.dirty(true); }}
              />
            </label>
            <div className="folio-buttons">
              <button
                type="button"
                className="quiet"
                onClick={() => runAction(item.pinned ? '正在取消置顶' : '正在置顶脉络', { action: item.pinned ? 'unpin' : 'pin' })}
              >
                <Pin size={15} />{item.pinned ? '取消置顶' : '置顶入景'}
              </button>
              <button type="submit" className="secondary" disabled={!stance && !note.trim()}>
                <Check size={15} />记入手记
              </button>
              {item.stage < 4 ? (
                <button
                  type="button"
                  className="primary"
                  onClick={() => runAction('正在推进下一幕', {
                    action: 'advance',
                    ...(stance ? { stance } : {}),
                    ...(note.trim() ? { note: note.trim() } : {}),
                  })}
                >
                  推进至第 {item.stage + 1} 幕
                </button>
              ) : (
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    if (!window.confirm(`将《${item.title}》结卷留韵？结卷后定格终局余响。`)) return;
                    runAction('正在结卷留韵', {
                      action: 'resolve',
                      ...(stance ? { stance } : {}),
                      ...(note.trim() ? { note: note.trim() } : {}),
                    }, 'resolved');
                  }}
                >
                  <Sparkles size={15} />结卷留韵
                </button>
              )}
            </div>
          </fieldset>
        </form>
      )}

      {item.status === 'resolved' && item.finalEcho && (
        <blockquote className="story-arc-echo">
          <strong>终局余韵 · {STANCE_LABELS[item.stance ?? 'warmth']}</strong>
          <p>{item.finalEcho}</p>
          {item.note && <small>留记：{item.note}</small>}
        </blockquote>
      )}
    </section>

    <section className="case-log">
      <h4><Bookmark size={17} />已展幕卷（{item.visibleActs.length} / 4）</h4>
      <ol>
        {item.visibleActs.map((act) => (
          <li key={act.stage}>
            <h5><b>第 {act.stage} 幕 · {PHASE_LABELS[act.phase]}</b>{act.title}</h5>
            <p>{act.publicOmen}</p>
            <p className="story-arc-stakes"><strong>此幕代价：</strong>{act.stakes}</p>
            <div className="story-arc-hints">
              {act.triggerHints.map((hint, idx) => <span key={idx}>线索 · {hint}</span>)}
            </div>
            <div className="story-arc-choices">
              {act.branchChoices.map((ch, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="story-arc-choice"
                  disabled={item.status !== 'active' || disabled}
                  onClick={() => {
                    if (item.status === 'active') {
                      setStance(ch.stance);
                      guard.dirty(true);
                    }
                  }}
                >
                  <small>{STANCE_LABELS[ch.stance]}</small>
                  <strong>{ch.label}</strong>
                  <span>{ch.approach}</span>
                </button>
              ))}
            </div>
          </li>
        ))}
      </ol>
      {lockedCount > 0 && (
        <p className="folio-note">后续 {lockedCount} 幕尚在尘雾之中，随故事推进方显全貌，不提前剧透。</p>
      )}
    </section>

    <section className="story-arc-anchors">
      <h4>涉事山海锚点（{item.anchors.length}）</h4>
      <div className="story-arc-chips">
        {item.anchors.map((a) => (
          <span key={a.id} title={a.id}>{a.title}</span>
        ))}
      </div>
    </section>
  </article>;
}

export function StoryArcs({ archive, guard }: { archive: Archive; guard: EditGuard }) {
  const source = archive.storyArcs;
  const [bucket, setBucket] = useState<Bucket>('active');
  const [regionFilter, setRegionFilter] = useState<Region | ''>('');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState(false);

  const data = source.data;
  const effectiveBucket: Bucket = useMemo(() => {
    if (!data) return bucket;
    if (data[bucket].length > 0) return bucket;
    if (bucket === 'active' && data.noticed.length > 0) return 'noticed';
    return bucket;
  }, [data, bucket]);

  const list = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data[effectiveBucket].filter((arc) => {
      if (regionFilter && arc.region !== regionFilter) return false;
      if (!q) return true;
      return arc.title.toLowerCase().includes(q)
        || arc.theme.toLowerCase().includes(q)
        || arc.anchors.some((a) => a.title.toLowerCase().includes(q));
    });
  }, [data, effectiveBucket, regionFilter, query]);

  if (!data) return <ReadNotice source={source} />;

  const current = list.find((item) => item.id === selectedId) ?? list[0];

  return <Split
    detail={detail}
    back={() => { if (guard.leave()) { setSelectedId(''); setDetail(false); } }}
    label="山海脉络"
    rail={<>
      <div role="group" aria-label="故事脉络阶段" className="folio-picks">
        {(['active', 'noticed', 'dormant', 'resolved'] as const).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={effectiveBucket === key}
            onClick={() => {
              if (guard.leave()) {
                setBucket(key);
                setSelectedId('');
              }
            }}
          >
            {BUCKET_LABELS[key]} {data[key].length}
          </button>
        ))}
      </div>
      <div className="catalog-filters">
        <label className="folio-search" style={{ flex: 1 }}>
          <Search size={15} />
          <input
            type="search"
            aria-label="搜索故事脉络"
            value={query}
            placeholder="搜剧名或锚点"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <select
          aria-label="按域境筛选"
          value={regionFilter}
          onChange={(e) => setRegionFilter(e.target.value as Region | '')}
        >
          <option value="">全域 ({data.totalCatalog})</option>
          <option value="dongcang">东苍</option>
          <option value="xihuang">西荒</option>
          <option value="nanman">南蛮</option>
          <option value="beihai">北海</option>
          <option value="zhongtian">中天</option>
          <option value="global">跨域外海</option>
        </select>
      </div>
      <div className="folio-list">
        {list.map((arc) => (
          <button
            key={arc.id}
            type="button"
            aria-pressed={current?.id === arc.id}
            onClick={() => {
              if (arc.id !== current?.id && !guard.leave()) return;
              setSelectedId(arc.id);
              setDetail(true);
              archive.notify(undefined);
            }}
          >
            <small>
              {regionBadge(arc)} · {realmLabel(arc.realmRange.min)}起
              {arc.pinned ? ' · 置顶' : ''}
              {arc.crisisActive ? ' · 应劫' : ''}
            </small>
            <strong>{arc.title}</strong>
            <small><b>{arc.status === 'active' ? `第 ${arc.stage}/4 幕` : BUCKET_LABELS[arc.status]}</b> · {arc.anchors.length} 锚点</small>
            <ChevronRight size={16} />
          </button>
        ))}
        {!list.length && <p className="folio-note" style={{ padding: '12px 4px' }}>当前筛选下暂无故事脉络。</p>}
      </div>
    </>}
  >
    {current ? (
      <ArcDetail
        key={`${current.id}-${current.status}-${current.stage}-${current.stance ?? ''}-${current.note ?? ''}`}
        item={current}
        archive={archive}
        guard={guard}
        onBucketChange={(next) => { setBucket(next); setSelectedId(current.id); }}
      />
    ) : (
      <Empty>
        <h3>山海脉络</h3>
        <p>可切换至「初闻风声」或「未启」卷页，择一域境故事执卷入局。</p>
      </Empty>
    )}
  </Split>;
}
