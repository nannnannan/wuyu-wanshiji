import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import type { StateResponse } from '@wuyu/shared';
import { createFeed } from './feed.ts';
import { createSeasonSession } from './season.ts';

export type { JadeLetter } from './feed.ts';
export type { SeasonProgress } from './season.ts';

export function useWorldEvents(saveId: string, state: StateResponse | null, refresh: () => Promise<boolean>) {
  const feed = useMemo(() => createFeed(saveId), [saveId]);
  const season = useMemo(() => createSeasonSession(saveId), [saveId]);
  useLayoutEffect(() => season.bind(state, refresh), [season, state, refresh]);
  useEffect(() => season.connect(feed), [season, feed]);
  useEffect(feed.connect, [feed]);
  const inbox = useSyncExternalStore(feed.subscribe, feed.snapshot, feed.snapshot);
  const progress = useSyncExternalStore(season.subscribe, season.snapshot, season.snapshot);
  return { ...inbox, ...progress, ...feed.actions, ...season.actions };
}

export type WorldEvents = ReturnType<typeof useWorldEvents>;
