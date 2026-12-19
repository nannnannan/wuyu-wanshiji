import { LoreIdSchema } from '@wuyu/shared';
import type { AssembledContext, GlobalStreamEvent } from '@wuyu/shared';
import { z } from 'zod';
import { assembleContext } from '../../context/index.ts';
import { hashContext } from '../../context/inspector/index.ts';
import { backgroundPart as part, backgroundWindow, loreRef } from '../../context/layout/index.ts';
import { COMPANION_PROMPTS } from '../../context/profiles/index.ts';
import { SelfSecretCapability } from '../../domain/lore/read/secret.ts';
import type { JadeDraft, JadeMessage } from '../../domain/memory/index.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import { EngineError } from '../contracts/index.ts';
import type { EngineClock, ModelClient, PreparedContext } from '../contracts/index.ts';
import { callTask } from '../tasks/index.ts';
import type { ActorEvidence, Task, TaskProduct } from '../tasks/index.ts';
import type { ContextConfig, Uncertainty } from '@wuyu/shared';

interface CompanionStore {
  state(): { clock: { seasonIndex: number } };
  queue(draft: JadeDraft): { id: string };
  deliver(): JadeMessage[];
  beginPresence(): number;
  updatePresence(session: number, elapsed: number, end: boolean): JadeMessage[];
}
export interface CompanionContextRequest { npcId: string; threadId: string; input?: string | undefined }
interface CompanionPorts {
  clock: EngineClock;
  store(saveId: string): CompanionStore;
  prepare(saveId: string, input: CompanionContextRequest): PreparedContext;
  evidence(saveId: string, input: CompanionContextRequest): ActorEvidence;
  world: ReadonlyDb;
  router(saveId: string): ModelClient;
  emit(event: GlobalStreamEvent): void;
}

// Presence is established by a UI connection/heartbeat and is never resumed from an old open row.
export const maxHeartbeatGapMs = 60_000;
export const CompanionTaskInput = z.strictObject({ npcId: z.string().min(1), threadId: z.string().min(1), input: z.string().optional() });
export function createCompanions(ports: CompanionPorts) {
  type Session = { id: number; season: number; seenAt: number };
  const online = new Map<string, Session>();
  function emit(saveId: string, rows: JadeMessage[]) {
    for (const { id, sender, threadId, seasonIndex, content } of rows) {
      ports.emit({ event: 'jade', data: { saveId, id, sender, threadId, seasonIndex, content } });
    }
    return rows.map(({ id }) => id);
  }
  function start(saveId: string): Session {
    const store = ports.store(saveId);
    const row = { id: store.beginPresence(), season: store.state().clock.seasonIndex, seenAt: ports.clock.now() };
    online.set(saveId, row);
    emit(saveId, store.deliver());
    return row;
  }
  function isOnline(saveId: string) {
    const session = online.get(saveId);
    const gap = session ? ports.clock.now() - session.seenAt : Infinity;
    return gap >= 0 && gap <= maxHeartbeatGapMs;
  }
  function onlineRemainingMs(saveId: string) { return Math.max(0, maxHeartbeatGapMs - (ports.clock.now() - (online.get(saveId)?.seenAt ?? -Infinity))); }
  function enter(saveId: string) {
    if (online.has(saveId) && !isOnline(saveId)) tick(saveId, undefined, true);
    return { sessionId: (online.get(saveId) ?? start(saveId)).id };
  }
  function tick(saveId: string, sessionId?: number, end = false) {
    const session = online.get(saveId);
    if (!session || (sessionId !== undefined && session.id !== sessionId)) return { delivered: [] };
    const store = ports.store(saveId);
    const now = ports.clock.now();
    if (store.state().clock.seasonIndex !== session.season) {
      const delivered = emit(saveId, store.updatePresence(session.id, 0, true));
      online.delete(saveId);
      return { delivered, ...(end ? {} : { sessionId: start(saveId).id }) };
    }
    const elapsed = now - session.seenAt;
    const eligible = elapsed >= 0 && elapsed <= maxHeartbeatGapMs ? elapsed : 0;
    session.seenAt = Math.max(now, session.seenAt);
    const delivered = emit(saveId, store.updatePresence(session.id, eligible, end));
    if (end) online.delete(saveId);
    return { delivered, sessionId: session.id };
  }
  function afterSeason(saveId: string) {
    if (online.has(saveId)) tick(saveId);
  }
  function window(saveId: string, input: CompanionContextRequest, onViolation?: (note: Uncertainty) => void) {
    const { req, snap, deps } = ports.prepare(saveId, input);
    const evidence = ports.evidence(saveId, input);
    const { actor, memory, bonds, thread, location } = evidence;
    const { id, loreId } = actor;
    const card = loreId ? deps.lore.get(loreId) : undefined;
    const inner = loreId && card?.has_secret && card.source === 'master' && LoreIdSchema.safeParse(loreId).success
      ? SelfSecretCapability(loreId).read(ports.world, loreId) : undefined;
    const owner = (value: string) => id === value || loreId === value;
    const own = { kind: 'entity', id } as const;
    const privateRefs = loreId && card ? [loreRef(loreId, 'public', id), ...(inner ? [loreRef(loreId, 'secret', id)] : [])] : [];
    const sharedBonds = bonds.filter(({ a, b }) => (owner(a) && b === 'player') || (owner(b) && a === 'player'));
    const refs = [...sharedBonds.map(({ id }) => 'bond:' + id), ...thread.map(({ id }) => 'jade:' + id)];
    const messages = backgroundWindow('npc_companion', id,
      COMPANION_PROMPTS.npc_companion,
      { entity: new Set([id]), lore: new Set(loreId ? [loreId] : []), secret: new Set(loreId ? [loreId] : []), memory: new Set(refs),
        episodeOwners: new Set([id]), scope: new Set(location ? [location] : []) }, [
        part('actor_full_card', '【本人 ' + id + '】' + actor.name + '\n' + (loreId && card ? deps.lore.publicBody(loreId) ?? '' : '')
          + (inner ? '\n本人里层：\n' + inner.body : ''), [own, ...privateRefs], true),
        ...(evidence.stage ? [part('shared_experiences', '与玩家的当前关系阶段：' + evidence.stage, [own])] : []),
        ...(memory.episodes ?? []).filter((row) => owner(row.owner)).map(({ text, nodeId }, i) =>
          part('shared_experiences', text, [{ kind: 'episode', id: (nodeId ?? 'episode') + ':' + i, owner: id }])),
        ...sharedBonds.map(({ id, summary }) => part('shared_experiences', summary, [{ kind: 'memory', id: 'bond:' + id }])),
        ...thread.map(({ id, contentCanon }) => part('shared_experiences', contentCanon, [{ kind: 'memory', id: 'jade:' + id }])),
        ...(input.input ? [part('shared_experiences', '玩家这封传音：' + input.input)] : []),
        ...evidence.news.map(({ newsId, text }) => part('actor_location_received_news',
          (evidence.embargoedNews.has(newsId) ? '本人已知但不能在这封信透露：' : '所在地已到达新闻：') + text,
          location ? [{ kind: 'scope', id: location }] : [])),
      ], deps.cleaner, onViolation);
    return { req, snap, deps, evidence, messages, leakTerms: inner ? [...inner.leakTerms, inner.body] : [] };
  }
  async function assemble(saveId: string, input: CompanionContextRequest): Promise<AssembledContext> {
    const { req, snap, deps, messages } = window(saveId, input);
    const old = await assembleContext(req, snap, deps);
    const contextHash = hashContext(messages);
    return { messages, contextHash, inspector: { ...old.inspector, contextHash } };
  }
  async function generateTask(saveId: string, task: Task, config: ContextConfig, signal: AbortSignal,
    onViolation: (note: Uncertainty) => void): Promise<TaskProduct> {
    const input = CompanionTaskInput.parse(task.input);
    const { messages, evidence, deps, leakTerms } = window(saveId, input, onViolation);
    const result = await callTask(ports.router(saveId), task, messages, { type: 'text' }, config, signal);
    const withheld = evidence.news.filter(({ newsId }) => evidence.embargoedNews.has(newsId));
    const clean = deps.cleaner.output(withheld.reduce((text, item) => text.replaceAll(item.text, ''), result.text));
    if (clean.blocked || !clean.text || leakTerms.some((term) => term.trim() && clean.text.includes(term))) {
      throw new EngineError('companion_unavailable', '这封传音没有通过清洗。', 502, true);
    }
    return { output: { content: clean.text }, effects: { kind: 'companion', content: clean.text, npcId: input.npcId,
      threadId: input.threadId, carryNews: evidence.carryNews } };
  }
  return {
    assemble, generateTask, enter, tick, afterSeason, isOnline, onlineRemainingMs, emit,
    queue(saveId: string, draft: JadeDraft) {
      const store = ports.store(saveId);
      const queued = store.queue(draft);
      if (isOnline(saveId)) emit(saveId, store.deliver());
      return queued;
    },
    close() { online.clear(); },
  };
}
