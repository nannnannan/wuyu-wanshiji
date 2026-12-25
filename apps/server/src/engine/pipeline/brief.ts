import { ActiveStorySpineSchema, NarratorBriefSchema, OFFSTAGE_LABEL } from '@wuyu/shared';
import type { ActiveStorySpine, LorePick, NarratorBrief, NpcIntent, Recall, SceneAmbience, SceneNews, Undercurrent } from '@wuyu/shared';
import { sanitizePublicStoryText } from '../../domain/story-arcs/index.ts';
import type { FrozenVerdict } from '../contracts/index.ts';
import type { LeakGuard } from './leak-guard.ts';
import { rankPicks } from './probe-lore.ts';

export { NarratorBriefSchema } from '@wuyu/shared';

export function sanitizeBriefSpines(spines: readonly ActiveStorySpine[], strip: (text: string) => string): ActiveStorySpine[] {
  const clean = (value: string) => sanitizePublicStoryText(strip(value));
  const out: ActiveStorySpine[] = [];
  for (const spine of spines) {
    const title = clean(spine.title);
    if (!title) continue;
    const currentActTitle = clean(spine.currentActTitle) || ('第' + spine.currentStage + '幕');
    const currentActSummary = clean(spine.currentActSummary) || '局势仍在暗中演化。';
    const stakes = clean(spine.stakes) || '势局变动未明。';
    const nextActTitle = spine.nextActTitle ? clean(spine.nextActTitle) : '';
    const nextActHint = spine.nextActHint ? clean(spine.nextActHint) : '';
    const parsed = ActiveStorySpineSchema.safeParse({
      arcId: spine.arcId,
      title,
      scope: spine.scope,
      regions: [...spine.regions],
      currentStage: spine.currentStage,
      currentPhase: spine.currentPhase,
      currentActTitle,
      currentActSummary,
      ...(nextActTitle ? { nextActTitle } : {}),
      ...(nextActHint ? { nextActHint } : {}),
      stakes,
      matchedBy: [...spine.matchedBy],
    });
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

/** Never forward raw private records or model-supplied IDs into the narrator window. */
export function freezeBrief(input: {
  userNodeId: string; sceneEpoch: number; verdict: FrozenVerdict;
  lore: LorePick[]; cast: NpcIntent[]; ambience: SceneAmbience | null; memory: Recall;
  undercurrent: Undercurrent; news: SceneNews[]; degraded: string[]; guard: LeakGuard;
  storySpines?: readonly ActiveStorySpine[]; spineGuard?: LeakGuard;
}): NarratorBrief {
  const { userNodeId, sceneEpoch, verdict, lore, cast, ambience, memory, undercurrent, news, degraded, guard, storySpines, spineGuard } = input;
  const { strip } = guard;
  // Keep private scene cuts in their own channel even if a steward repeats one as a rumor.
  const cuts = [...new Set((ambience?.offstage ?? []).map(strip)
    .map(line => line.replaceAll(OFFSTAGE_LABEL,'').trim()).filter(Boolean))];
  const local = (value: string) => value.includes(OFFSTAGE_LABEL) || cuts.some(cut => value.includes(cut)) ? '' : strip(value);
  const safeSpines = storySpines?.length ? sanitizeBriefSpines(storySpines, (spineGuard ?? guard).strip) : [];
  return NarratorBriefSchema.parse({
    v: 3, userNodeId, sceneEpoch, verdict: { verdict: verdict.ruling.verdict, guidance: strip(verdict.ruling.guidance) },
    lore: rankPicks([...lore]), cast: cast.map(({ npcId, stance, desire, beat, emotion, withhold, activeFacet, transitionTo, guardrailTopic, escalateFullPersona }) => {
      const topic = guardrailTopic === undefined ? '' : strip(guardrailTopic).trim();
      return { npcId, stance: strip(stance), desire: strip(desire), beat: strip(beat), emotion: strip(emotion),
        withhold: typeof withhold === 'string' ? strip(withhold) : withhold.map(strip).filter(Boolean),
        ...(activeFacet === undefined ? {} : { activeFacet }), ...(transitionTo === undefined ? {} : { transitionTo }),
        ...(topic ? { guardrailTopic: topic } : {}), ...(escalateFullPersona === undefined ? {} : { escalateFullPersona }),
      };
    }),
    ambience: ambience && { sensory: local(ambience.sensory), crowd: local(ambience.crowd), weather: local(ambience.weather),
      rumors: ambience.rumors.map(local).filter(Boolean), offstage: cuts.map(cut => OFFSTAGE_LABEL + cut) },
    recall: memory.callbacks
      .map(({ ref, text, why }) => ({ ref, text: strip(text), why: strip(why) })).filter(({ text }) => text !== ''),
    hint: undercurrent.hint === null ? null : strip(undercurrent.hint) || null,
    news: news.map((row) => ({ ...row, text: strip(row.text) })).filter(({ text }) => text !== ''),
    arcClues: undercurrent.arcClues.map(({ arcId, clue }) => ({ arcId, clue: strip(clue) })).filter(({ clue }) => clue !== ''), degraded,
    ...(safeSpines.length ? { storySpines: safeSpines } : {}),
  });
}
