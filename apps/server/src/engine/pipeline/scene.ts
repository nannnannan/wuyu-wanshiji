import { SceneAmbienceSchema } from '@wuyu/shared';
import type { SceneAmbience } from '@wuyu/shared';
import { calendarStamp, loreRef } from '../../context/layout/index.ts';
import { part, scopedJson } from './window.ts';
import type { FrontContext, LaneCall } from './window.ts';

export function staticScene(ctx: FrontContext): SceneAmbience {
  const { snap, deps: { lore } } = ctx.prepared;
  const id = snap.state.scene.locationId;
  return { sensory: id && lore.get(id)?.status === 'canon' ? lore.publicBody(id) ?? '' : '', crowd: ctx.evidence.report?.text ?? '',
    weather: calendarStamp(snap), rumors: ctx.evidence.localNews.map(({ text }) => text), offstage: ctx.evidence.report?.offstage ?? [] };
}

export async function stewardScene(ctx: FrontContext, lane: LaneCall): Promise<SceneAmbience> {
  const { snap, deps: { lore } } = ctx.prepared;
  const { locationId: id, region } = snap.state.scene;
  const entry = id === null ? undefined : lore.get(id);
  const visible = id !== null && lore.secretUnlocked(id, snap, 'narrator');
  const secret = visible ? lore.unlockedSecret(id, snap, 'narrator') : undefined;
  const scope = 'location:' + (id ?? region);
  const own = new Set(id === null ? [] : [id]);
  const projection = { kind: 'scope', id: scope } as const;
  const draft = await scopedJson(ctx, lane, 'steward.scene', id ?? region, { lore: own, unlocked: visible ? own : new Set(), scope: new Set([scope]) }, [
    ...(entry?.status === 'canon' && id !== null ? [part('location_public_and_unlocked', '【当前地点】' + entry.title + '\n'
      + (lore.publicBody(id) ?? '') + (secret ? '\n已解锁里层：' + secret : ''), secret ? [loreRef(id), loreRef(id, 'unlocked')] : [loreRef(id)], true)] : []),
    part('calendar_and_sky', calendarStamp(snap)),
    ...(ctx.evidence.report ? [
      part('location_latest_reports', '本地最近报告：' + ctx.evidence.report.text, [projection]),
      ...ctx.evidence.report.offstage.map((text) => part('offstage_events', text, [projection])),
    ] : []),
    ...ctx.evidence.localNews.map(({ text }) => part('location_received_news', '抵达本地的消息：' + text, [projection])),
  ], 'scene_ambience', SceneAmbienceSchema);
  return { ...draft, offstage: [...new Set([...draft.offstage, ...ctx.evidence.report?.offstage ?? []])] };
}
