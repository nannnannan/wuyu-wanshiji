import { ROLE_SPECS } from '@wuyu/shared';
import type { AssembledContext, GlobalStreamEvent } from '@wuyu/shared';
import { assembleContext } from '../../context/index.ts';
import type { JadeDraft, JadeMessage } from '../../domain/memory/index.ts';
import { EngineError } from '../contracts/index.ts';
import type { EngineClock, ModelClient, PreparedContext } from '../contracts/index.ts';

interface CompanionStore {
  state(): { clock: { seasonIndex: number } };
  queue(draft: JadeDraft): { id: string };
  deliver(): JadeMessage[];
  beginPresence(): number;
  updatePresence(session: number, elapsed: number, end: boolean): JadeMessage[];
}
export interface CompanionContextRequest { npcId: string; threadId: string; input?: string }
interface CompanionPorts {
  clock: EngineClock;
  store(saveId: string): CompanionStore;
  prepare(saveId: string, input: CompanionContextRequest): PreparedContext;
  router(saveId: string): ModelClient;
  emit(event: GlobalStreamEvent): void;
}

// Presence is established by a UI connection/heartbeat and is never resumed from an old open row.
const maxHeartbeatGapMs = 60_000;
export function createCompanions(ports: CompanionPorts) {
  type Session = { id: number; season: number; seenAt: number };
  const online = new Map<string, Session>();
  function emit(rows: JadeMessage[]) {
    for (const { id, sender, threadId, seasonIndex, content } of rows) {
      ports.emit({ event: 'jade', data: { id, sender, threadId, seasonIndex, content } });
    }
    return rows.map(({ id }) => id);
  }
  function start(saveId: string): Session {
    const store = ports.store(saveId);
    const row = { id: store.beginPresence(), season: store.state().clock.seasonIndex, seenAt: ports.clock.now() };
    online.set(saveId, row);
    emit(store.deliver());
    return row;
  }
  function enter(saveId: string) { return { sessionId: (online.get(saveId) ?? start(saveId)).id }; }
  function tick(saveId: string, sessionId?: number, end = false) {
    const session = online.get(saveId);
    if (!session || (sessionId !== undefined && session.id !== sessionId)) return { delivered: [] };
    const store = ports.store(saveId);
    const now = ports.clock.now();
    if (store.state().clock.seasonIndex !== session.season) {
      const delivered = emit(store.updatePresence(session.id, 0, true));
      online.delete(saveId);
      return { delivered, ...(end ? {} : { sessionId: start(saveId).id }) };
    }
    const elapsed = now - session.seenAt;
    const eligible = elapsed >= 0 && elapsed <= maxHeartbeatGapMs ? elapsed : 0;
    session.seenAt = Math.max(now, session.seenAt);
    const delivered = emit(store.updatePresence(session.id, eligible, end));
    if (end) online.delete(saveId);
    return { delivered, sessionId: session.id };
  }
  function afterSeason(saveId: string) {
    if (online.has(saveId)) tick(saveId);
  }
  async function assemble(saveId: string, input: CompanionContextRequest): Promise<AssembledContext> {
    const { req, snap, deps } = ports.prepare(saveId, input);
    const npc = deps.lore.get(input.npcId);
    if (!npc || (npc.category !== 'npc_core' && npc.category !== 'npc_archetype')) throw new EngineError('npc_not_found', '没有找到这位道友。', 404);
    return assembleContext(req, snap, deps);
  }
  async function generate(saveId: string, input: CompanionContextRequest, signal?: AbortSignal) {
    const context = await assemble(saveId, input);
    const routes = ports.router(saveId);
    const { role, priority, defaults } = ROLE_SPECS.npc_companion;
    const result = await routes.call({ role, scope: 'actor:' + input.npcId, messages: context.messages,
      maxOutputTokens: context.inspector.context?.maxOutputTokens ?? defaults.maxOutputTokens,
      output: { type: 'text' }, stream: false, priority, ...(signal ? { signal } : {}) });
    if (result.stopReason !== 'end' || result.degradation) throw new EngineError('companion_unavailable', '这封传音没有写完。', 502, true);
    const clean = ports.prepare(saveId, input).deps.cleaner.output(result.text);
    if (clean.blocked || !clean.text) throw new EngineError('companion_unavailable', '这封传音没有通过清洗。', 502, true);
    return { content: clean.text };
  }
  return {
    assemble, generate, enter, tick, afterSeason,
    queue(saveId: string, draft: JadeDraft) {
      const store = ports.store(saveId);
      const queued = store.queue(draft);
      if (online.has(saveId)) emit(store.deliver());
      return queued;
    },
    close() { online.clear(); },
  };
}
