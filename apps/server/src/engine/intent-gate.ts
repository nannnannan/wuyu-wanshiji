import { ROLE_SPECS } from '@wuyu/shared';
import type { Intent } from '@wuyu/shared';
import { assembleContext } from '../context/index.ts';
import { IntentProposalSchema } from './contracts/index.ts';
import type { ModelClient, PreparedContext } from './contracts/index.ts';
import { localIntent } from './intent-rules/index.ts';

export { localIntent } from './intent-rules/index.ts';

export async function classifyIntent(input: string, prepare: () => PreparedContext,
  router: ModelClient, signal: AbortSignal): Promise<Intent> {
  const first = localIntent(input);
  if (!first.uncertain || signal.aborted) return first.intent;
  try {
    const { req, snap, deps } = prepare();
    const context = await assembleContext(req, snap, deps);
    const { role, priority, defaults } = ROLE_SPECS.intent_gate;
    const result = await router.call({ role, scope: 'turn:' + context.inspector.turnId, messages: context.messages, stream: false,
      maxOutputTokens: context.inspector.context?.maxOutputTokens ?? defaults.maxOutputTokens,
      thinking: 'off', priority, signal, output: { type: 'json', name: 'intent_proposal', schema: IntentProposalSchema } });
    const choice = IntentProposalSchema.safeParse(result.json);
    if (choice.success && choice.data.confidence >= 0.65 && choice.data.spans.every((span) => input.includes(span))) return choice.data.intent;
  } catch { /* A missing fast model is not authority to approve a state claim. */ }
  return 'daily';
}
