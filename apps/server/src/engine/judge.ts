import { nextRealmStep, ROLE_SPECS } from '@wuyu/shared';
import type { Intent, ProfileId, ReadSnapshot } from '@wuyu/shared';
import { assembleContext } from '../context/index.ts';
import { clipText } from '../context/budget/index.ts';
import { hashText } from '../context/inspector/index.ts';
import { assertPurity, loreRef } from '../context/layout/index.ts';
import { RulingProposalSchema, breakthroughAttemptKey } from '../domain/ledger/index.ts';
import type { AttemptGate, FrozenDice, Ruling } from '../domain/ledger/index.ts';
import type { LoreView } from '../domain/lore/read/index.ts';
import { FullSecretCapability } from '../domain/lore/read/secret.ts';
import { realmPaceGate } from '../domain/state/read/index.ts';
import type { Pace } from '../domain/state/read/index.ts';
import type { ReadonlyDb } from '../infra/db/read/index.ts';
import { RouterError } from '../infra/router/index.ts';
import type { ModelClient, PreparedContext, VerdictDraft } from './contracts/index.ts';
import { createLeakGuard } from './pipeline/index.ts';
import type { JudgeLane } from './pipeline/index.ts';

const gentle = (reason: string, guidance: string, verdict: Ruling['verdict'] = 'soften'): Ruling =>
  ({ verdict, reason, guidance, deltas: [] });

/** Only this judge composition can grant its own window a full view. A ProfileId alone cannot. */
export function judgeLoreView(world: ReadonlyDb, lore: LoreView): LoreView {
  const full = FullSecretCapability();
  const authorized = (id: string, snap: ReadSnapshot, profile: ProfileId): boolean => {
    const entry = lore.get(id);
    return profile === 'tiandao_judge' && snap.loreRevision === lore.revision
      && entry?.source === 'master' && entry.status === 'canon' && entry.has_secret;
  };
  return Object.freeze<LoreView>({
    ...lore,
    secretUnlocked: (id, snap, profile) => authorized(id, snap, profile) || lore.secretUnlocked(id, snap, profile),
    unlockedSecret: (id, snap, profile) => authorized(id, snap, profile)
      ? full.read(world, id)?.body : lore.unlockedSecret(id, snap, profile),
  });
}

export function attemptGate(intent: Intent, prep: PreparedContext, input: string): AttemptGate | null {
  const { player, scene } = prep.snap.state;
  switch (intent) {
    case 'realm_claim': {
      const next = nextRealmStep(player.realm, player.realmPhase);
      return next ? { kind: 'breakthrough', subject: 'player',
        key: breakthroughAttemptKey({ major: player.realm, phase: player.realmPhase }, next) } : null;
    }
    case 'duel': {
      const present = [...scene.npcIds].sort();
      const opposing = present.find((id) => {
        const title = prep.deps.lore.get(id)?.title;
        return input.includes(id) || Boolean(title && input.includes(title));
      }) ?? present[0] ?? 'scene';
      return { kind: 'duel', subject: 'player', key: opposing };
    }
    case 'karma':
      if (/问心劫|問心劫/u.test(input)) return { kind: 'wenxin', subject: 'player', key: player.realm };
      if (/奇遇|机缘|機緣/u.test(input)) return { kind: 'fortune', subject: 'player', key: scene.locationId ?? scene.region };
      return null;
    default: return null;
  }
}

export interface RulingBasis { intent: Intent; gate: AttemptGate | null; dice: FrozenDice | null }
function local(input: RulingBasis): VerdictDraft | undefined {
  const { intent, gate, dice } = input;
  const base = { intent, gate, dice, model: null };
  if (intent === 'daily') return { ...base, ruling: gentle('日常往来，无需裁定。', '自然回应。已落实的状态以道果卷轴为准。', 'not_needed') };
  return undefined;
}

export function fallbackRuling(input: RulingBasis): VerdictDraft {
  const existing = local(input);
  if (existing) return existing;
  const { intent, gate, dice } = input;
  const guidance = intent === 'duel' && dice
    ? '斗法骰果固定为' + (dice.won ? '获胜' : '落败') + '。写出交手的经过与余波。'
    : '顺着玩家的叙述续写，已发生的变化由正文提取补记。问心劫可追问为何修仙。';
  return { intent, gate, dice, model: null, ruling: gentle('暂由正文记录因果。', guidance, 'not_needed') };
}

export async function rule(input: RulingBasis & {
  prepared: PreparedContext; router: ModelClient; signal: AbortSignal; pace: Pace; world: ReadonlyDb; lane?: JudgeLane;
}): Promise<VerdictDraft> {
  const existing = local(input);
  if (existing) return existing;
  const { intent, gate, dice, prepared, router, signal, lane, world } = input;
  let ruling: Ruling | undefined;
  const privateBodies: { loreId: string; term: string }[] = [];
  let model: string | null = null;
  if (!signal.aborted) {
    try {
      const { req, snap, deps } = prepared;
      const context = await assembleContext(req, snap, deps);
      const instructions = dice
        ? '代码骰固定为' + (dice.won ? '通过' : '未通过') + '。裁定不得改变骰果。'
        : '本次没有随机事件。';
      const player = snap.state.player;
      const paceGate = realmPaceGate(input.pace, player.realm, player.realmPhase);
      const record = '你是温和的因果记录官与问心劫见证者。问心时可问人为何修仙。'
        + '用 allow 如实记录境界跨越、物品、时间、关系和执念变化，未发生的事留空。'
        + '执念可出于守护、求胜、复仇或掠夺。obsession.shift 可填 polarity 与 villainStance。'
        + '魔道的恶执和敌意可以真实存在。reason 和 guidance 只写可公开的经历。';
      const { role, priority, defaults } = ROLE_SPECS.tiandao_judge;
      const scope = lane?.scope ?? 'turn:' + (snap.currentUserNodeId ?? snap.headNodeId);
      const relevant = lane?.secretIds ?? new Set<string>();
      const capability = FullSecretCapability();
      const related = [...relevant].flatMap((id) => {
        const body = capability.read(world, id)?.body;
        if (body && !deps.lore.secretUnlocked(id, snap, 'narrator')) privateBodies.push({ loreId: id, term: body });
        return body ? [{ projection: 'ruling_relevant_secrets', text: '相关里层 ' + id + '：\n' + body, refs: [loreRef(id, 'secret')] }] : [];
      });
      // Suggestions are opportunistic. There is no dependency that holds back the judge lane.
      const suggestions = lane?.unlockSuggest().filter(({ loreId }) => relevant.has(loreId)) ?? [];
      const stateIds = context.inspector.candidates.flatMap(({ id, placed }) => placed?.granularity ? [id] : []);
      const unlocked = new Set(context.inspector.candidates.flatMap(({ id, placed }) => placed?.granularity === 3
        && deps.lore.secretUnlocked(id, snap, 'tiandao_judge') ? [id] : []));
      const entities = new Set(['player', ...snap.state.scene.npcIds]);
      const blocks = assertPurity({ role, scope: { kind: 'turn', id: scope }, grants: { lore: new Set([...stateIds, ...relevant]), secret: relevant, unlocked,
        entity: entities }, parts: [{ projection: 'ruling_state_and_ledger', text: '', refs: [
          ...stateIds.map((id) => loreRef(id)), ...[...unlocked].map((id) => loreRef(id, 'unlocked')),
          ...[...entities].map((id) => ({ kind: 'entity' as const, id })),
        ] }, ...related,
          { projection: 'unlock_suggestions', text: suggestions.length ? '暗线已到的解锁建议：' + JSON.stringify(suggestions) : '',
            refs: suggestions.map(({ loreId }) => loreRef(loreId, 'secret')) }] }, lane ? { onViolation: lane.onViolation } : {});
      const stable = context.messages.find((item) => item.kind === 'system' && item.zone === 'Z1');
      const stableHash = stable ? { Z1: hashText(stable.text) } : undefined;
      if (stableHash) lane?.onWindow({ stableHash });
      const result = await router.call({ role, scope, ...(lane ? { taskId: lane.taskId, deadlineOwner: 'front' as const } : {}), stream: false, signal, priority,
        maxOutputTokens: context.inspector.context?.maxOutputTokens ?? defaults.maxOutputTokens,
        messages: [...(blocks.some(({ projection }) => projection === 'ruling_state_and_ledger') ? context.messages : []),
          { kind: 'injection', depth: 0, label: 'tail', text: '分诊：' + intent + '。' + instructions + record
            + (paceGate ? '问心引文可参考' + clipText(paceGate, 180) : '')
            + '\n只有已经发生且符合门槛的密辛可列入 unlock [{loreId,depth:"full"}]，不要直接提交 secret.* flag。\n'
            + blocks.map(({ text }) => text).filter(Boolean).join('\n') }],
        output: { type: 'json', name: 'tiandao_ruling', schema: RulingProposalSchema } });
      if (stableHash) lane?.onWindow({ stableHash, ...(result.usage.inputTokens ? {
        cacheReadRatio: Math.min(1, result.usage.cacheReadTokens / result.usage.inputTokens) } : {}) });
      const valid = !result.degradation && result.stopReason === 'end' ? RulingProposalSchema.safeParse(result.json) : undefined;
      if (valid?.success) { ruling = valid.data; model = result.target?.model ?? null; }
    } catch (error) { if (lane) throw error; }
  }
  if (!ruling) {
    if (lane) throw new RouterError(signal.aborted ? 'aborted' : 'parse');
    return fallbackRuling(input);
  }
  const { unlock, ...proposal } = ruling;
  const privateGuard = createLeakGuard(privateBodies);
  const safe = (text: string) => privateGuard.strip(lane?.stripLockedSentences(text) ?? text);
  // Do not allow a private judge to echo restricted material through public entity fields.
  const deltas = proposal.deltas.map((op) => 'why' in op ? { ...op, why: safe(op.why) || '依本轮经过记录。' } : op)
    .filter((op) => {
      const serialized = JSON.stringify(op);
      return safe(serialized) === serialized;
    });
  ruling = { ...proposal, deltas, reason: safe(proposal.reason) || '依照公开经历记录。',
    guidance: safe(proposal.guidance) || '接续已经发生的事。' };
  if (intent === 'duel' && dice && !dice.won) {
    ruling = gentle('斗法落败。', '写出失去先手的经过和后果，给双方留出回应的余地。', 'reject');
  } else if (intent === 'duel' && dice?.won) {
    // Prose may express style and consequences, but winning or losing is not a model decision.
    ruling = { ...(ruling.verdict === 'allow' ? ruling : { ...ruling, deltas: [] }),
      verdict: 'allow', guidance: '代码骰固定为斗法获胜。不能改判，也不能擅加战利品。' + ruling.guidance };
    ruling.guidance = ruling.guidance.slice(0, 1500);
  } else if (ruling.verdict !== 'allow') {
    ruling = { ...gentle('照实记录本轮经过。', '接续公开剧情，保留玩家的选择。', 'allow'), deltas: ruling.deltas };
  }
  if (unlock && proposal.verdict === 'allow' && ruling.verdict === 'allow' && lane) {
    const relevant = lane.secretIds;
    const accepted = [...new Map(unlock.filter(({ loreId }) => relevant.has(loreId)
      && !prepared.deps.lore.secretUnlocked(loreId, prepared.snap, 'narrator')).map((item) => [item.loreId, item])).values()];
    if (accepted.length) ruling.unlock = accepted;
  }
  if (gate?.kind === 'breakthrough') {
    const last = ruling.deltas.findLast((op) => op.op === 'realm.set' && op.target === 'player');
    if (last?.op === 'realm.set') {
      const { realm, realmPhase } = prepared.snap.state.player;
      return { intent, gate: { ...gate, key: breakthroughAttemptKey(
        { major: realm, phase: realmPhase }, { major: last.to, phase: last.phase }) }, dice, model, ruling };
    }
  }
  return { intent, gate, dice, model, ruling };
}
