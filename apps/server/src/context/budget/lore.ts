import { TAXONOMY } from '@wuyu/shared';
import type { ContextRequest, ReadSnapshot, SlotId } from '@wuyu/shared';
import { compareText } from '../../domain/lore/read/index.ts';
import type { LoreView } from '../../domain/lore/read/index.ts';
import { inactiveOverlay, isNpc } from '../activate/index.ts';
import type { ActivationCandidate } from '../activate/index.ts';
import type { ProfileSpec } from '../profiles/index.ts';
import { chars, clipText, cutPublic } from './allocator.ts';
import type { BudgetItem } from './allocator.ts';

const ordinal = new Map(TAXONOMY.map(({ code, ord }) => [code, ord]));
type Render = (text: string, id: string, depth: number, template?: boolean) => string;

export function prepareLore(
  candidates: readonly ActivationCandidate[], view: LoreView, req: ContextRequest, snap: ReadSnapshot,
  profile: ProfileSpec, main: string | undefined, named: ReadonlySet<string>, render: Render, sceneBudget: number,
) {
  const ids = profile.binding === 'solo' ? [req.focus?.npcId]
    : profile.binding === 'batch' ? (req.focus?.entryIds ?? snap.state.scene.npcIds) : snap.state.scene.npcIds;
  const npcs = new Set(ids.filter((id): id is string => !!id));
  const reasons = new Map<string, string>();
  const sceneCrowd = profile.id === 'narrator' && [...npcs].filter((id) => {
    const entry = view.get(id);
    return entry && isNpc(entry) && !inactiveOverlay(view.overlays(id));
  }).length > 4;
  const order = (fixed: boolean) => new Map([...candidates].sort((a, b) => ordinal.get(a.category)! - ordinal.get(b.category)!
    || (fixed ? b.entry.priority - a.entry.priority : b.score - a.score) || compareText(a.id, b.id))
    .map(({ id }, i) => [id, i]));
  const staticOrder = order(true);
  const dynamicOrder = order(false);
  const printable = new Map(candidates.map(({ id, maxGranularity }) => [id, maxGranularity]));
  let publicSceneLimit = 900;
  const items: BudgetItem[] = [];
  for (const candidate of candidates) {
    const { id, entry } = candidate;
    const npc = isNpc(entry) && npcs.has(id) && candidate.hits.some(({ channel }) => channel === 'bound');
    const location = id === snap.state.scene.locationId && candidate.sceneBound;
    const slot: SlotId = candidate.hits.some(({ channel }) => channel === 'constant') ? 'A'
      : candidate.sceneBound && profile.zones.includes('Z2') ? 'B' : 'C';
    if (slot === 'C' && !profile.zones.includes('inj_state_lore')) continue;
    let max = Math.max(1, candidate.maxGranularity) as BudgetItem['max'];
    if (profile.binding === 'batch' && npc) max = Math.min(max, 2) as BudgetItem['max'];
    if (profile.binding === 'region' && candidate.sceneBound && entry.category === 'sect_force') max = 1;
    if (sceneCrowd && npc && id !== main && !named.has(id) && max > 1) {
      max = 1;
      reasons.set(id, 'crowd_background_card_only');
    }
    const floor = slot === 'A' ? max : npc ? Math.min(max, 2) as BudgetItem['max']
      : location || candidate.tier === 1 ? 1 : undefined;
    const depth = slot === 'C' ? 1 : 0;
    const template = entry.source === 'master';
    const title = clipText(render(entry.title, id + ':title', depth, template).replace(/\s+/gu, ' ').trim(), 60)
      || '(无题)';
    const details = view.overlays(id);
    const inactive = inactiveOverlay(details);
    const cross = candidate.gates.some(({ reason }) => reason === 'cross_region_primary_card_only');
    const note: string[] = [];
    if (inactive) note.push(inactive.field === 'alive'
      ? '状态覆盖：已故，不得作为活人在场或行动'
      : '状态覆盖：已覆灭，不得作为仍存续的势力或地点');
    if (cross) note.push('异域名片，不视为在场');
    for (const detail of details) {
      if (detail.field === 'content_note') note.push(clipText(render(detail.value, id, depth), 100));
      if (detail.field === 'realm') note.push('以现境界为准：' + clipText(render(detail.value, id, depth), 40));
      if (detail.field === 'location_id' || detail.field === 'faction_id') {
        const target = view.get(detail.value);
        if (target && (printable.get(target.id) ?? 0) >= 2) {
          note.push((detail.field === 'location_id' ? '现地点：' : '现所属：') + clipText(render(target.title, target.id, depth), 60));
        }
      }
    }
    const prefix = '【' + title + '】';
    const suffix = (note.length ? '（' + note.filter(Boolean).join('；') + '）' : '') + '\n';
    const cache = new Map<number, string>();
    const makeText = (grade: BudgetItem['max']): string => {
      const previous = cache.get(grade);
      if (previous !== undefined) return previous;
      let text: string;
      if (grade === 1) {
        const summary = clipText(render(entry.summary_compact, id + ':card', depth, template), 120);
        text = prefix + summary + suffix;
      } else {
        const body = view.publicBody(id);
        if (body === undefined) throw new Error('Selected lore body is missing');
        let core = render(body, id + ':core', depth, template);
        const inner = grade === 3 && max === 3 && entry.has_secret ? view.unlockedSecret(id, snap, req.profile) : undefined;
        const secret = inner ? render(inner, id + ':secret', depth, template) : '';
        if (grade === 2) core = cutPublic(core, Math.max(1, (slot === 'B' ? publicSceneLimit : 900) - chars(prefix) - chars(suffix)));
        text = prefix + core + (secret ? '\n已解锁里层：' + secret : '') + suffix;
      }
      cache.set(grade, text);
      return text;
    };
    items.push({ id, slot, title, max, order: (slot === 'A' || slot === 'B' ? staticOrder : dynamicOrder).get(id)!,
      ...(inactive ? { allowIndex: false } : {}),
      ...(floor === undefined ? {} : { floor }), render: makeText });
  }
  // Four long scene cards must still make it into a small budget at public granularity.
  // Reserve the exact small cards first, then clip long public prose without demoting it.
  const sceneFloors = items.filter(({ slot, floor }) => slot === 'B' && floor !== undefined);
  const cards = sceneFloors.filter(({ floor }) => floor === 1).reduce((sum, item) => sum + chars(item.render(1)), 0);
  const publicBodies = sceneFloors.filter(({ floor }) => floor === 2).length;
  if (publicBodies > 0) publicSceneLimit = Math.min(900, Math.max(1, Math.floor((sceneBudget - cards) / publicBodies)));
  return { items, reasons };
}
