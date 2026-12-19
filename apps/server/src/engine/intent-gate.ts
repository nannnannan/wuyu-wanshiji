import { ROLE_SPECS } from '@wuyu/shared';
import type { Intent, Uncertainty } from '@wuyu/shared';
import { assembleContext } from '../context/index.ts';
import { assertPurity, PurityViolation } from '../context/layout/index.ts';
import { IntentProposalSchema } from './contracts/index.ts';
import type { ModelClient, PreparedContext } from './contracts/index.ts';
import { localIntent } from './intent-rules/index.ts';

export { localIntent } from './intent-rules/index.ts';

export async function classifyIntent(input: string, prepare: () => PreparedContext,
  router: ModelClient, signal: AbortSignal, onViolation?: (note: Uncertainty) => void): Promise<Intent> {
  const first = localIntent(input);
  if (!first.uncertain || signal.aborted) return first.intent;
  try {
    const { req, snap, deps } = prepare();
    const context = await assembleContext(req, snap, deps);
    const { role, priority } = ROLE_SPECS.intent_gate;
    const scope = 'turn:' + (snap.currentUserNodeId ?? snap.headNodeId);
    const parts = assertPurity({ role, scope: { kind: 'turn', id: scope }, grants: {}, parts: context.messages.map((message) => ({
      message, refs: [], projection: message.kind === 'system' && message.zone === 'Z1' ? 'z1_lite'
        : message.kind === 'turn' ? message.nodeId === snap.currentUserNodeId ? 'input' : 'recent_2_floors' : 'unexpected',
    })) }, onViolation ? { onViolation } : {});
    const result = await router.call({ role, scope, messages: parts.map(({ message }) => message), stream: false,
      maxOutputTokens: context.inspector.context?.maxOutputTokens,
      thinking: 'off', priority, signal, output: { type: 'json', name: 'intent_proposal', schema: IntentProposalSchema } });
    const choice = IntentProposalSchema.safeParse(result.json);
    if (choice.success && choice.data.confidence >= 0.65 && (choice.data.intent==='daily' || choice.data.spans.length)
      && choice.data.spans.every(span => span.trim().length > 0 && input.includes(span))) return choice.data.intent;
  } catch (error) {
    if (error instanceof PurityViolation) throw error;
    // Routing is optional. Selected narration can still supply the facts.
  }
  return 'daily';
}
