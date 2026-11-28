import type { InspectorSnapshot, ReadSnapshot, Uncertainty, UncertaintyCode } from '@wuyu/shared';
import { compareText } from '../../domain/lore/read/index.ts';
import type { LoreView } from '../../domain/lore/read/index.ts';
import type { BudgetResult } from '../budget/index.ts';
import type { MemoryNote } from '../layout/index.ts';
import type { ProfileSpec } from '../profiles/index.ts';

interface UncertaintyInput {
  profile: Pick<ProfileSpec, 'channels' | 'binding'>;
  activation: { vector: NonNullable<InspectorSnapshot['vector']> };
  candidates: readonly Pick<InspectorSnapshot['candidates'][number], 'id' | 'tier' | 'gates'>[];
  allocation: Pick<BudgetResult, 'budget' | 'placements'>;
  layout: { notes: readonly MemoryNote[] };
  snapshot: Pick<ReadSnapshot, 'state' | 'npcMeta'>;
  view: Pick<LoreView, 'get'>;
  input?: InspectorSnapshot['input'];
  clampedTo?: number;
}

const details = {
  vector_timeout: '向量检索超时，这轮仍使用其他检索结果。',
  vector_unavailable: '向量检索不可用，这轮仍使用其他检索结果。',
  vector_not_configured: '未开通向量检索，这轮仍使用其他检索结果。',
  region_downgrade: '跨域主关键词命中，只提供词条名片。',
  overlay_applied: '存档标为已故或已毁，只提供覆盖后的词条名片。',
  core_trimmed: '核心条目因字数预算未能以完整层级放入。',
  input_clipped: '本轮输入超出字数预算，发送前已截短。',
  unknown_reference: '当前地点或在场人物找不到对应的词条。',
  npc_state_missing: '在场人物缺少存档状态。',
  memory_index_truncated: '记忆索引超过条数上限，只保留最新的条目。',
  time_anomaly: '记忆时间晚于当前分支时钟，时序待核。',
  window_clamped_by_model: '所选模型窗口小于设定，可用输入已按模型窗口缩减。',
} as const satisfies Record<Exclude<UncertaintyCode, 'budget_tight'>, string>;

export function deriveUncertainties({ profile, activation, candidates, allocation, layout, snapshot, view, input, clampedTo }: UncertaintyInput): Uncertainty[] {
  const result: Uncertainty[] = [];
  function add(code: keyof typeof details, refs?: readonly string[]) {
    if (refs?.length === 0) return;
    result.push({ code, detail: details[code], ...(refs ? { refs: [...new Set(refs)].sort(compareText).slice(0, 20) } : {}) });
  }
  const vectorCode = { timeout: 'vector_timeout', unavailable: 'vector_unavailable', disabled: 'vector_not_configured', ok: undefined } as const;
  const vector = vectorCode[activation.vector];
  if (vector && profile.channels.includes('vector')) add(vector);
  if (clampedTo !== undefined) add('window_clamped_by_model');

  add('region_downgrade', candidates.filter(({ gates }) => gates?.some(({ gate, pass, reason }) =>
    gate === 'region' && pass && reason === 'cross_region_primary_card_only')).map(({ id }) => id));
  add('overlay_applied', candidates.filter(({ gates }) => gates?.some(({ reason }) =>
    reason === 'overlay_deceased_card_only' || reason === 'overlay_destroyed_card_only')).map(({ id }) => id));

  const tight = (['A', 'B', 'C', 'D'] as const).flatMap((slot) => {
    const [used, cap, loan] = allocation.budget[slot];
    return loan || (used > 0 && used / cap >= 0.95)
      ? [slot + ' ' + used + '/' + cap + (loan ? ' ' + loan : '')] : [];
  });
  if (tight.length) result.push({ code: 'budget_tight', detail: tight.join(' / ').slice(0, 200) });
  const trimmed = new Set(allocation.placements.filter(({ trimmedFrom }) => trimmedFrom !== undefined).map(({ id }) => id));
  add('core_trimmed', candidates.filter(({ id, tier }) => tier <= 1 && trimmed.has(id)).map(({ id }) => id));
  if (input && input.usedChars < input.originalChars) add('input_clipped');

  const { locationId, npcIds } = snapshot.state.scene;
  add('unknown_reference', (locationId === null ? npcIds : [locationId, ...npcIds]).filter((id) => !view.get(id)));
  if (profile.binding === 'scene') add('npc_state_missing', npcIds.filter((id) => !snapshot.npcMeta?.[id]?.state));
  for (const code of ['memory_index_truncated', 'time_anomaly'] as const) {
    add(code, layout.notes.filter((note) => note.code === code).flatMap(({ refs }) => refs));
  }
  return result.sort((a, b) => compareText(a.code, b.code) || compareText(a.refs?.join() ?? '', b.refs?.join() ?? ''));
}
