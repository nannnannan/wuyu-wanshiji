import { ROLE_SPECS } from '@wuyu/shared';
import type { AssembledContext, PathNode } from '@wuyu/shared';
import { assembleContext } from '../../context/index.ts';
import { generationForPack, readPackOutput } from '../../context/presets/index.ts';
import { assembleFrontLayout, frontContinuation } from '../../context/layout/index.ts';
import type { FrontLayoutInput } from '../../context/layout/index.ts';
import type { Cleaner } from '../../context/render/index.ts';
import { RouterError } from '../../infra/router/index.ts';
import { EngineError } from '../contracts/index.ts';
import type { CompletedProse, ModelClient, OutputNotes, PreparedContext, ProseLeakGuard, StoryNode } from '../contracts/index.ts';

export async function assembleNarrator({ req, snap, deps }: PreparedContext, front?: FrontLayoutInput) {
  return front ? assembleFrontLayout(req, snap, deps, front) : assembleContext(req, snap, deps);
}

export async function continuationContext({ req, snap, deps }: PreparedContext, previous: StoryNode, frozen?: AssembledContext): Promise<AssembledContext> {
  // The original answer is history, not a second player turn. Keep the frozen ruling and the state before its extracted effects.
  const { currentUserNodeId: _, ...rest } = snap;
  const last: PathNode = { id: previous.id, role: previous.hidden ? 'system_note' : 'narrator',
    speaker: previous.hidden ? null : previous.speaker, seasonIndex: previous.seasonIndex,
    contentCanon: previous.hidden ? '' : previous.content, summary: null };
  if (frozen) return frontContinuation(frozen, last, deps, req.budgetChars);
  return assembleContext({ ...req, headNodeId: previous.id, genType: 'continue',
    input: '从刚才这段叙事的末尾接着写。只写新段落，不复述上文，不改变天道裁定。' },
  { ...rest, headNodeId: previous.id, path: [...snap.path ?? [], last] }, deps);
}

function omitUnfinishedReasoningTag(text: string): string {
  const end = text.lastIndexOf('<');
  if (end <= text.lastIndexOf('>')) return text;
  const suffix = text.slice(end + 1).toLowerCase().replace(/^\//u, '');
  return ['think', 'analysis'].some((tag) => tag.startsWith(suffix)) ? text.slice(0, end) : text;
}
export async function narrate(input: {
  router: ModelClient; assembled: AssembledContext; cleaner: Cleaner; signal: AbortSignal; measure: () => number;
  onToken: (delta: string) => void; prior?: { raw: string; canon: string; accepted: string; taint?: string };
  guard?: ProseLeakGuard; onSpoiler?: (refs: string[]) => void; scope?: string;
}): Promise<CompletedProse | { error: EngineError | RouterError; notes?: OutputNotes; totalMs: number; ttftMs?: number }> {
  const { router, assembled, cleaner, signal, measure, onToken, prior, guard, scope, onSpoiler } = input;
  const scan = guard?.stream();
  let reported = 0;
  const started = measure();
  let ttftMs: number | undefined;
  let raw = '';
  let visible = '';
  const total = () => Math.max(0, Math.round(measure() - started));
  const timing = () => ({ totalMs: total(), ...(ttftMs === undefined ? {} : { ttftMs }) });
  function show(input: string, complete: boolean) {
    const incomplete = !complete ? input.lastIndexOf('<') : -1;
    const stable = incomplete > input.lastIndexOf('>') ? input.slice(0, incomplete) : omitUnfinishedReasoningTag(input);
    const clean = cleaner.output(assembled.pack?readPackOutput(stable,assembled.pack.id).text:stable);
    // A later match may rewrite an earlier suffix. Final segments are canonical; never send reasoning/hard hits as tokens.
    if (!clean.blocked && clean.text.startsWith(visible) && clean.text.length > visible.length) {
      const delta = clean.text.slice(visible.length);
      visible = clean.text;
      ttftMs ??= total();
      scan?.push(delta);
      const hits = scan?.refs();
      if (hits && hits.length > reported) { reported = hits.length; onSpoiler?.(hits); }
      onToken(delta);
    }
  }
  function complete(status: 'done' | 'aborted', usage?: CompletedProse['usage']) {
    const joined = prior && raw ? prior.raw + '\n' + raw : prior?.raw ?? raw;
    const packet = assembled.pack?readPackOutput(raw,assembled.pack.id):undefined;
    const newText = cleaner.output(packet?.text??omitUnfinishedReasoningTag(raw));
    const clean = cleaner.output(prior ? [prior.canon, newText.text].filter(Boolean).join('\n') : newText.text);
    const spoilerRefs = [...new Set([...(scan?.refs() ?? []), ...(guard?.hits(newText.text) ?? [])])].sort();
    const notes: OutputNotes = { hardHits: [...new Set([...newText.hardHits, ...clean.hardHits])],
      softHits: [...new Set([...newText.softHits, ...clean.softHits])], ...(spoilerRefs.length ? { spoilerRefs } : {}) };
    if(packet?.extras&&status==='done'&&!spoilerRefs.length){
      const extraText=JSON.stringify(packet.extras);
      if(!guard?.hits(extraText).length&&!cleaner.output(extraText).blocked)notes.appendix=packet.extras;
    }
    if (status === 'done' && (notes.hardHits.length || !newText.text)) {
      return { error: new EngineError(notes.hardHits.length ? 'output_blocked' : 'empty_reply', '这次没有可用的叙事回复。', 502, true),
        notes, ...timing() };
    }
    if (!newText.blocked) show(raw, true);
    const safe = notes.hardHits.length && status === 'aborted' ? cleaner.output(prior?.canon ?? '') : clean;
    const accepted = spoilerRefs.length ? guard!.strip(newText.text) : newText.text;
    return { raw: joined, canon: safe.text, segments: safe.segments, notes, status, ...timing(), ...(usage ? { usage } : {}),
      ...(prior || spoilerRefs.length ? { extractionText: [prior?.accepted, accepted].filter(Boolean).join('\n') } : {}),
      ...(spoilerRefs.length ? { taint: 'spoiler_risk' } : prior?.taint ? { taint: prior.taint } : {}) };
  }
  let streamFailure: unknown;
  try {
    const { role, priority } = ROLE_SPECS.narrator;
    const result = await router.call({ role, ...(scope ? { scope } : {}), messages: assembled.messages, stream: true,
      // Frozen messages can be replayed, but an old inspector must not resurrect a cleared output limit.
      ...generationForPack(assembled.pack, router.budgetFor ? router.budgetFor(role).settings.maxOutputTokens : assembled.inspector.context?.maxOutputTokens),
      priority, output: { type: 'text' }, signal }, { onEvent(event) {
        if (signal.aborted || event.type !== 'text' || streamFailure) return;
        try { raw += event.delta; show(raw, false); }
        catch (error) { streamFailure = error; }
      } });
    if (streamFailure) throw streamFailure;
    raw = result.text || raw;
    if (signal.aborted || result.stopReason === 'aborted') return complete('aborted', result.usage);
    if (result.stopReason === 'refusal' || result.stopReason === 'safety') return { error: new RouterError('refusal'), ...timing() };
    const done = complete('done', result.usage);
    return result.stopReason === 'length' ? { ...done, truncated: true } : done;
  } catch (error) {
    if (signal.aborted) return complete('aborted');
    return { error: error instanceof RouterError || error instanceof EngineError ? error : new EngineError('generation_failed', '叙事生成没有完成。', 502, true), ...timing() };
  }
}
