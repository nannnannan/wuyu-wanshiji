import { realmLabel, yearAtSeason } from '@wuyu/shared';
import type { ReplayState, StoredDelta } from '../../domain/state/read/index.ts';
import type { StoryNode } from '../../domain/tree/index.ts';
import type { SeasonBasis } from '../contracts/index.ts';

// An annual report is projected from confirmed activity, never from a private
// manuscript, raw utterance, intention, flag, or an operation's free-form reason.
export function annualEvidence(state: ReplayState, path: readonly StoryNode[], deltas: readonly StoredDelta[],
  eligible: (node: StoryNode) => boolean, label: (id: string) => string): SeasonBasis['annual'] {
  const byActor = new Map<string, string[]>(), byLocation = new Map<string, string[]>();
  const events: string[] = [];
  const nodes = path.filter(n => yearAtSeason(n.seasonIndex) === state.clock.year && eligible(n));
  const allowed = new Set(nodes.map(n => n.id));
  const turns = nodes.filter(n => n.role === 'narrator' && n.parentId && allowed.has(n.parentId)).length;
  const add = (records: Map<string, string[]>, key: string, text: string) => {
    const list = records.get(key) ?? [];
    list.push(text);
    records.set(key, list);
  };
  const player = state.entities.find(e => e.id === 'player')!.name;
  const visits = new Set<string>();
  let elapsed = 0;
  for (const { nodeId, op } of deltas) {
    if (!allowed.has(nodeId)) continue;
    switch (op.op) {
      case 'time.advance': elapsed += op.shichen; break;
      case 'location.move':
      case 'scene.shift': {
        const id = op.op === 'scene.shift' ? op.locationId : op.target === 'player' ? op.to : undefined;
        if (id) visits.add(id);
        break;
      }
      case 'realm.set':
        if (op.target === 'player') events.push(player + '修为到了' + realmLabel(op.to, op.phase) + '。');
        break;
      case 'life.end':
        if (!op.target || op.target === 'player') events.push(player + '本世已终。');
        break;
      case 'relation.step':
        if (op.a === 'player' || op.b === 'player') {
          add(byActor, op.a === 'player' ? op.b : op.a, '与' + player + (op.dir > 0 ? '更亲近了。' : '疏远了。'));
        }
        break;
      case 'bond.add':
        if (op.bond.a === 'player' || op.bond.b === 'player') {
          add(byActor, op.bond.a === 'player' ? op.bond.b : op.bond.a, op.bond.summary);
        }
        break;
    }
  }
  for (const p of state.commitments ?? []) {
    if (p.status !== 'open' && !deltas.some(d => d.seq === p.updatedSeq)) continue;
    if (!path.some(node => node.id === p.sourceNode && eligible(node))) continue;
    const status = { open: '未结', fulfilled: '已履行', broken: '已违约', expired: '已过期' }[p.status];
    add(byActor, p.counterparty, '与' + player + '的约定（' + status + '）' + p.summary);
  }
  for (const id of visits) {
    const text = player + '到访了' + label(id) + '。';
    add(byLocation, id, text);
    if (events.length < 20) events.push(text);
  }
  if (turns) events.push(player + '本年有 ' + turns + ' 回已确认的经历。');
  if (elapsed) events.push('期间共历 ' + elapsed + ' 个时辰。');
  return { public: events, byActor, byLocation };
}
