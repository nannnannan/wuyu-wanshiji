import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createTurnSession } from './session.ts';

/** Each save owns its connector. Leaving the screen drops only the reader, never the generation. */
export function useTurns(saveId: string) {
  const session = useMemo(() => createTurnSession(saveId), [saveId]);
  useEffect(session.connect, [session]);
  const view = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  return { ...view, ...session.actions };
}

export type Turns = ReturnType<typeof useTurns>;
