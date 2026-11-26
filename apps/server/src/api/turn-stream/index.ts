import { SseResumeMetadataSchema, TurnStreamEventSchema } from '@wuyu/shared';
import type { TurnStreamEvent } from '@wuyu/shared';
import type { StoryEngine } from '../../engine/index.ts';
import { apiError } from '../http/index.ts';
import type { ErrorCode } from '../http/index.ts';
import { iteratorSseResponse } from '../sse/index.ts';

function publicTurnError(code: string, retryable?: boolean): ErrorCode {
  switch (code) {
    case 'turn_interrupted': return 'TURN_INTERRUPTED';
    case 'auth': case 'model_auth': return 'UPSTREAM_AUTH';
    case 'quota': case 'model_quota': return 'UPSTREAM_QUOTA';
    case 'retryable': case 'model_retryable': return 'UPSTREAM_RETRYABLE';
    default: return retryable === true ? 'UPSTREAM_RETRYABLE' : 'UPSTREAM_UNAVAILABLE';
  }
}

function publicTurnEvent(event: TurnStreamEvent): TurnStreamEvent {
  if (event.event === 'error') {
    const { code, retryable } = event.data;
    return TurnStreamEventSchema.parse({ id: event.id, event: 'error', data: apiError(publicTurnError(code, retryable)).body });
  }
  return TurnStreamEventSchema.parse(event);
}

/** The save owns durable events. Connecting, disconnecting and replaying never touch the generator. */
export function createTurnStream(engine: Pick<StoryEngine, 'watchTurn' | 'readTurnEvents'>, lifetime: AbortSignal) {
  return (turnId: string, lastEventId: string | undefined, request: Request): Response => {
    const resume = SseResumeMetadataSchema.parse(lastEventId === undefined ? {} : { lastEventId });
    const cursor = Number(resume.lastEventId);
    if (Number.isSafeInteger(cursor) && cursor > 0 && String(cursor) === resume.lastEventId) {
      const first = engine.readTurnEvents(turnId, cursor - 1)[0];
      if (first?.id === resume.lastEventId && (first.event === 'done' || first.event === 'error')) {
        // EventSource stops retrying on 204, including after a disconnect right at the terminal event.
        return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
      }
    }
    // Node can detach its abort follower when the Request is collected, even if its signal survives.
    return iteratorSseResponse(engine.watchTurn(turnId, resume.lastEventId), [lifetime, request], publicTurnEvent);
  };
}
