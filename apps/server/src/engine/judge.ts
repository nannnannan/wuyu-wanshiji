import { nextRealmStep, ROLE_SPECS } from '@wuyu/shared';
import type { Intent, ProfileId, ReadSnapshot } from '@wuyu/shared';
import { assembleContext } from '../context/index.ts';
import { clipText } from '../context/budget/index.ts';
import { RulingProposalSchema, breakthroughAttemptKey } from '../domain/ledger/index.ts';
import type { AttemptGate, FrozenDice, Ruling } from '../domain/ledger/index.ts';
import type { LoreView } from '../domain/lore/read/index.ts';
import { FullSecretCapability } from '../domain/lore/read/secret.ts';
import { realmPaceGate } from '../domain/state/read/index.ts';
import type { Pace } from '../domain/state/read/index.ts';
import type { ReadonlyDb } from '../infra/db/read/index.ts';
import type { ModelClient, PreparedContext, VerdictDraft } from './contracts/index.ts';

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

export async function rule(input: {
  intent: Intent; gate: AttemptGate | null; dice: FrozenDice | null; cooldown: number | null;
  prepared?: PreparedContext; router: ModelClient; signal: AbortSignal; pace: Pace; world: ReadonlyDb;
}): Promise<VerdictDraft> {
  const { intent, gate, dice, cooldown, prepared, router, signal } = input;
  const base = { intent, gate, dice, model: null };
  if (intent === 'daily') return { ...base, ruling: gentle('日常往来，无需裁定。', '自然回应。已落实的状态以道果卷轴为准。', 'not_needed') };
  if (cooldown !== null) return { ...base, dice: null, ruling: gentle('同一关卡尚在冷却。', '保留已有结果。给玩家喘息和准备的余地，不重掷也不判成功。', 'reject') };
  if (intent === 'ooc' || intent === 'god_mode') return { ...base,
    ruling: gentle('这句话不能直接改动世界。', '接住玩家的用意，不承认越权改动，境界、物品与时间以状态为准。', 'reject') };
  if (intent === 'realm_claim' && !gate) return { ...base,
    ruling: gentle('当前境界没有可直接前往的下一小境。', '不写升境。', 'reject') };
  const fallback = intent === 'time_skip'
    ? gentle('这一季不会随口翻过。', '把愿望落回当下，只写此刻能做的小事，不自行跳过岁月。')
    : gentle('这件事暂不能定论。', '温柔接住意图，写准备或当下反应。不写境界、胜负或物品权威变更。');
  let ruling: Ruling | undefined;
  let model: string | null = null;
  if (prepared && !signal.aborted) {
    try {
      const { req, snap, deps } = prepared;
      const context = await assembleContext(req, snap, { ...deps, lore: judgeLoreView(input.world, deps.lore) });
      const instructions = dice
        ? '代码骰固定为' + (dice.won ? '通过' : '未通过') + '。裁定不得改变骰果。'
        : '本次没有随机事件。';
      const player = snap.state.player;
      const next = intent === 'realm_claim' ? nextRealmStep(player.realm, player.realmPhase) : undefined;
      const realmStep = next ? '若准许破境，realm.set 只能写 to=' + next.major
        + (next.phase ? '、phase=' + next.phase : '，不填 phase') + '。' : '';
      const paceGate = next ? realmPaceGate(input.pace, next.major, next.phase) : undefined;
      const { role, priority, defaults } = ROLE_SPECS.tiandao_judge;
      const result = await router.call({ role, scope: 'turn:' + context.inspector.turnId, stream: false, signal, priority,
        maxOutputTokens: context.inspector.context?.maxOutputTokens ?? defaults.maxOutputTokens,
        messages: [...context.messages, { kind: 'injection', depth: 0, label: 'tail',
          text: '分诊：' + intent + '。' + instructions + realmStep + (paceGate ? '此小期条件：' + clipText(paceGate, 180) : '') }],
        output: { type: 'json', name: 'tiandao_ruling', schema: RulingProposalSchema } });
      const valid = !result.degradation && result.stopReason === 'end' ? RulingProposalSchema.safeParse(result.json) : undefined;
      if (valid?.success) { ruling = valid.data; model = result.target?.model ?? null; }
    } catch { /* The conservative ruling carries no state authority. */ }
  }
  if (!ruling) {
    const guidance = !dice ? fallback.guidance : intent === 'duel'
      ? `斗法骰果固定为${dice.won ? '获胜' : '落败'}。接住当下反应，不改判，也不追加战利品或其他状态。`
      : `代码骰${dice.won ? '已通过，但不能代替裁定' : '未通过，不写成已成功'}。先写当下或准备，不改变状态。`;
    return { ...base, ruling: { ...fallback, guidance } };
  }
  if (dice && !dice.won) {
    ruling = gentle('代码骰未通过。', intent === 'duel'
      ? '这场斗法已失先手，承认落败而不羞辱，也不改判胜负。'
      : '这次尝试没有成功，写清仍可准备的方向。不可把境界、机缘或结果写成已到手。', 'reject');
  } else if (intent === 'duel' && dice?.won) {
    // Prose may express style and consequences, but winning or losing is not a model decision.
    ruling = { ...(ruling.verdict === 'allow' ? ruling : { ...ruling, deltas: [] }),
      verdict: 'allow', guidance: '代码骰固定为斗法获胜。不能改判，也不能擅加战利品。' + ruling.guidance };
    ruling.guidance = ruling.guidance.slice(0, 1500);
  } else if (intent === 'realm_claim' && ruling.verdict === 'allow'
    && !ruling.deltas.some(({ op }) => op === 'realm.set')) {
    ruling = gentle('没有可入账的逐境裁定。', '不写成已经突破。');
  }
  return { ...base, model, ruling };
}
