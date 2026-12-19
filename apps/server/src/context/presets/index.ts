import { DATA_BOUNDARY, DEFAULT_NARRATIVE_PRESET, escapePromptData, RENDER_BOUNDARY, renderPresetZone } from '@wuyu/shared';
import type { ReadSnapshot } from '@wuyu/shared';
import { meetingGap } from '../../domain/clock/index.ts';
import { readPack } from './library.ts';
export { availablePacks, readPack } from './library.ts';
export { compilePack, fitPack, weavePack, generationForPack } from './compile.ts';
export type { PackEnvironment } from './compile.ts';
export { readPackOutput } from './output.ts';

export function presetPrefix({ preset = DEFAULT_NARRATIVE_PRESET }: Pick<ReadSnapshot, 'preset'>) {
  if (preset.pack && !preset.pack.mixNative && readPack(preset.pack.id)) {
    return [RENDER_BOUNDARY,DATA_BOUNDARY,'外来模板仅供行文。保留五域当下的事实、知情范围和玩家选择权。'].join('\n');
  }
  return [RENDER_BOUNDARY, DATA_BOUNDARY, renderPresetZone(preset, 'BP1')].join('\n');
}

export function presetTail({ preset = DEFAULT_NARRATIVE_PRESET }: Pick<ReadSnapshot, 'preset'>) {
  if(preset.pack && readPack(preset.pack.id)) return '只给五域故事正文，保留玩家选择权。省去推理过程、脚本、样式和后台表格。'
    + (preset.pack.mixNative?renderPresetZone(preset,'Z5'):'') + '对白用 @人物ID「对白」。';
  return '紧扣此刻动机与现有关系阶段，只写眼前能感知的事。给玩家留出应答的空当，不抢话。'
    + renderPresetZone(preset, 'Z5') + '对白用 @人物ID「对白」。';
}

export function actorAnchors(snap: ReadSnapshot, present: ReadonlySet<string>): string[] {
  const preset = snap.preset ?? DEFAULT_NARRATIVE_PRESET;
  const instructions = renderPresetZone(preset, 'Z4');
  const notes = new Map(snap.npcPatches?.map(p => [p.npcId, p.note]));
  const anchors: string[] = [];
  if (present.size && instructions) anchors.push(instructions);
  for (const id of present) {
    const alias = snap.npcMeta?.[id]?.entityId ?? id;
    const note = notes.get(id) ?? notes.get(alias);
    const safeId = escapePromptData(id).replaceAll('"','&quot;');
    if (preset.modules.timeGapAnchor) {
      anchors.push(safeId + ' 距上次照面：' + meetingGap(snap.state.clock, snap.path ?? [], id, alias, snap.currentUserNodeId));
    }
    if (note?.trim()) anchors.push('<actor_patch npc_id="' + safeId + '" trust="user_preference">'
      + escapePromptData(note.trim()) + '</actor_patch>');
  }
  return anchors;
}
