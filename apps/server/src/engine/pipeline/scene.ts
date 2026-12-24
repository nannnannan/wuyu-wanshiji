import { formatPlayerPositioning, SceneAmbienceSchema } from '@wuyu/shared';
import type { SceneAmbience } from '@wuyu/shared';
import { publicReferenceAllowed } from '../../context/activate/index.ts';
import type { ActivationResult } from '../../context/activate/index.ts';
import { calendarStamp, loreRef } from '../../context/layout/index.ts';
import { getProfile } from '../../context/profiles/index.ts';
import { part, scopedJson } from './window.ts';
import type { FrontContext, LaneCall } from './window.ts';

export function drawnSceneRumors(ctx: FrontContext, activation: ActivationResult): string[] {
  const { req, snap, deps: { lore } } = ctx.prepared;
  const sceneReq = { ...req, profile: 'steward.scene' as const };
  const profile = getProfile(sceneReq.profile);
  return activation.ranked.flatMap(({ id, entry, hits }) => {
    if (!hits.some(({ channel, detail }) => channel === 'bound' && detail === 'rumor_draw')
      || !publicReferenceAllowed(entry, sceneReq, snap, profile, lore)) return [];
    // A rumor is a local public projection, even when its lore card has an unlocked private layer.
    const text = lore.publicBody(id)?.trim() || entry.summary_compact;
    return text ? [text] : [];
  });
}

export function staticScene(ctx: FrontContext, rumors: readonly string[]): SceneAmbience {
  const { snap, deps: { lore } } = ctx.prepared;
  const id = snap.state.scene.locationId;
  const entry = id ? lore.get(id) : undefined;
  const allowed = entry && publicReferenceAllowed(entry, { profile: 'narrator' }, snap, getProfile('narrator'), lore);
  return { sensory: allowed ? lore.publicBody(entry.id) ?? '' : '', crowd: ctx.evidence.report?.text ?? '',
    weather: calendarStamp(snap),
    rumors: [...ctx.evidence.localNews.map(({ text }) => text), ...(ctx.evidence.localCrises ?? []), ...rumors],
    offstage: ctx.evidence.report?.offstage ?? [] };
}

export async function stewardScene(ctx: FrontContext, lane: LaneCall, rumors: readonly string[]): Promise<SceneAmbience> {
  const { snap, deps: { lore } } = ctx.prepared;
  const { locationId: id, region } = snap.state.scene;
  const entry = id === null ? undefined : lore.get(id);
  const allowed = entry && publicReferenceAllowed(entry, { profile: 'narrator' }, snap, getProfile('narrator'), lore);
  const visible = allowed && id !== null && lore.secretUnlocked(id, snap, 'narrator');
  const secret = visible ? lore.unlockedSecret(id, snap, 'narrator') : undefined;
  const scope = 'location:' + (id ?? region);
  const own = new Set(id === null ? [] : [id]);
  const projection = { kind: 'scope', id: scope } as const;
  const positioning = formatPlayerPositioning(snap.state.player);
  const draft = await scopedJson(ctx, lane, 'steward.scene', id ?? region, { lore: own, unlocked: visible ? own : new Set(), scope: new Set([scope]) }, [
    ...(allowed && id !== null ? [part('location_public_and_unlocked', '【当前地点】' + entry.title + '\n'
      + (lore.publicBody(id) ?? '') + (secret ? '\n已解锁里层：' + secret : ''), secret ? [loreRef(id), loreRef(id, 'unlocked')] : [loreRef(id)], true)] : []),
    part('calendar_and_sky', calendarStamp(snap) + (positioning ? '；在场旅人' + positioning.slice(1) : '')),
    ...(ctx.evidence.report ? [
      part('location_latest_reports', '本地最近报告：' + ctx.evidence.report.text, [projection]),
      ...ctx.evidence.report.offstage.map((text) => part('offstage_events', '【场外，主角尚不知情】仅入 offstage：' + text, [projection])),
    ] : []),
    ...ctx.evidence.localNews.map(({ text }) => part('location_received_news', '抵达本地的消息：' + text, [projection])),
    ...(ctx.evidence.localCrises ?? []).map((text) => part('location_received_news', '本域活跃危机警讯：' + text, [projection])),
    ...(rumors.length ? [part('location_drawn_rumors', '本地闲谈（作为未证实的传闻写入 rumors，或融入场景氛围）：\n'
      + rumors.join('\n'), [projection])] : []),
  ], 'scene_ambience', SceneAmbienceSchema);
  return { ...draft, offstage: [...new Set([...draft.offstage, ...ctx.evidence.report?.offstage ?? []])] };
}
