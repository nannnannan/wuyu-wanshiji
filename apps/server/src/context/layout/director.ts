import type { ContextRequest, PathNode, ReadSnapshot } from '@wuyu/shared';
import { compareText, normalizeKey } from '../../domain/lore/read/index.ts';
import type { EntryLite, LoreView } from '../../domain/lore/read/index.ts';
import { isNpc, publicReferenceAllowed, seedDraw } from '../activate/index.ts';
import type { ProfileSpec } from '../profiles/index.ts';

export interface SceneDirector {
  main?: EntryLite;
  interjections: EntryLite[];
  named: ReadonlySet<string>;
  rule: 'named' | 'previous_question' | 'initiative' | 'seeded' | 'focus' | 'none';
}

function mentions(text: string, npcs: readonly EntryLite[], view: LoreView): EntryLite[] {
  const input = normalizeKey(text);
  return npcs.flatMap((npc) => {
    const names = new Set([npc.title, ...view.keys(npc.id).filter(({ kind }) => kind !== 'regex').map(({ key }) => key)]);
    const best = [...names].map(normalizeKey).filter(Boolean).map((name) => ({ at: input.indexOf(name), length: name.length }))
      .filter(({ at }) => at >= 0).sort((a, b) => a.at - b.at || b.length - a.length)[0];
    return best ? [{ npc, ...best }] : [];
  }).sort((a, b) => a.at - b.at || b.length - a.length || compareText(a.npc.id, b.npc.id)).map(({ npc }) => npc);
}

export function chooseResponder(
  req: ContextRequest, snap: ReadSnapshot, profile: ProfileSpec, view: LoreView, path: readonly PathNode[], input: string,
  active?: ReadonlySet<string>,
): SceneDirector {
  const ids = profile.binding === 'solo' ? (req.focus?.npcId ? [req.focus.npcId] : [])
    : profile.id === 'narrator' ? snap.state.scene.npcIds : [];
  const npcs = [...new Set(ids)].sort(compareText).flatMap((id) => {
    const npc = view.get(id);
    return npc && (!active || active.has(id)) && isNpc(npc) && publicReferenceAllowed(npc, req, snap, profile, view) ? [npc] : [];
  });
  const named = mentions(input, npcs, view);
  const namedIds = new Set(named.map(({ id }) => id));
  if (!npcs.length) return { interjections: [], named: namedIds, rule: 'none' };
  let main = named[0];
  let rule: SceneDirector['rule'] = 'named';
  if (profile.binding === 'solo') {
    main = npcs[0]!;
    rule = 'focus';
  } else if (!main) {
    const previousUser = path.findLast(({ role }) => role === 'user');
    if (previousUser?.addressedNpcId) main = npcs.find(({ id }) => id === previousUser.addressedNpcId);
    if (!main && previousUser && /[？?]|请问|怎么|如何/u.test(previousUser.contentCanon)) {
      main = mentions(previousUser.contentCanon, npcs, view)[0];
    }
    rule = 'previous_question';
  }
  if (!main) {
    const recent = new Set<string>();
    let users = 0;
    for (let i = path.length - 1; i >= 0 && users < 2; i--) {
      const node = path[i]!;
      if (node.role === 'user') users++;
      if (node.role === 'narrator' && node.speaker) recent.add(node.speaker);
    }
    const initiative = (npc: EntryLite) => snap.npcMeta?.[npc.id]?.initiative ?? 0;
    main = npcs.filter((npc) => !recent.has(npc.id) && !recent.has(snap.npcMeta?.[npc.id]?.entityId ?? npc.id))
      .sort((a, b) => initiative(b) - initiative(a) || compareText(a.id, b.id))[0];
    rule = 'initiative';
  }
  if (!main) {
    main = npcs[Math.floor(seedDraw(req.seed, 'scene_director') * npcs.length)]!;
    rule = 'seeded';
  }
  const others = [...named, ...(npcs.length <= 4 ? npcs : [])].filter((npc) => npc.id !== main.id);
  return { main, interjections: [...new Map(others.map((npc) => [npc.id, npc])).values()].slice(0, 3), named: namedIds, rule };
}
