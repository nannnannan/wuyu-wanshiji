import type { PathNode, WorldClock } from '@wuyu/shared';

export const DAY_BOUNDARY_HOUR = 4;
export const ROLLBACK_TOLERANCE_MS = 10 * 60_000;
export const SHICHEN_PER_DAY = 12;
export const DAYS_PER_SEASON = 90;
const shichenPerSeason = DAYS_PER_SEASON * SHICHEN_PER_DAY;
/** Older floors have no cast stamp. A speaker or direct addressee is still evidence of contact. */
export function meetingGap(now: WorldClock, path: readonly PathNode[], id: string, alias = id, exclude?: string): string {
  const match = (value?: string | null) => value === id || value === alias;
  const last = path.findLast(n => n.role !== 'system_note' && n.id !== exclude &&
    (n.presentNpcIds?.some(match) || match(n.speaker) || match(n.addressedNpcId)));
  if (!last) return '初次照面';
  let quarters = (Math.floor(now.seasonIndex / 4) - Math.floor(last.seasonIndex / 4)) * 4
    + now.season - (last.sceneSeason ?? last.seasonIndex % 4);
  // Scene time can roll through winter while the separate annual clock stays in its current year.
  if (now.seasonIndex === last.seasonIndex && quarters < 0 && last.sceneSeason !== undefined) quarters += 4;
  if (quarters < 0) return '时序待核';
  const days = quarters * DAYS_PER_SEASON + (last.dayInSeason === undefined ? 0 : now.dayInSeason - last.dayInSeason);
  if (days < 0) return '时序待核';
  if (days === 0) {
    if (last.dayInSeason === undefined) return '本季';
    if (last.shichen === undefined) return '同日';
    return last.shichen === now.shichen ? '方才' : '同日早些时候';
  }
  if (days < DAYS_PER_SEASON) return days + ' 日前';
  const seasons = Math.floor(days / DAYS_PER_SEASON);
  const years = Math.floor(seasons / 4);
  return '约 ' + [years ? years + ' 年' : '', seasons % 4 ? seasons % 4 + ' 季' : ''].filter(Boolean).join(' ');
}
const dayMs = 86_400_000;
const calendars = new Map<string, Intl.DateTimeFormat>();

export function worldDay(nowMs: number, tz: string, boundaryHour = DAY_BOUNDARY_HOUR): string {
  let calendar = calendars.get(tz);
  if (!calendar) {
    calendar = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, calendar: 'iso8601', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', hourCycle: 'h23',
    });
    calendars.set(tz, calendar);
  }
  const parts = Object.fromEntries(calendar.formatToParts(nowMs).map(({ type, value }) => [type, value]));
  const date = parts.year + '-' + parts.month + '-' + parts.day;
  // Subtract a calendar day, not a fixed offset on the UTC timeline (which fails across DST).
  return Number(parts.hour) >= boundaryHour ? date : new Date(Date.parse(date) - dayMs).toISOString().slice(0, 10);
}

export function nextDayBoundary(nowMs: number, tz: string, boundaryHour = DAY_BOUNDARY_HOUR): number {
  const day = worldDay(nowMs, tz, boundaryHour);
  let lo = nowMs;
  let hi = nowMs + 2 * dayMs;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (worldDay(mid, tz, boundaryHour) === day) lo = mid;
    else hi = mid;
  }
  return hi;
}

export function observeClock(nowMs: number, anchorMs: number) {
  if (!Number.isSafeInteger(nowMs) || !Number.isSafeInteger(anchorMs) || !Number.isFinite(new Date(nowMs).getTime())) {
    throw new Error('Invalid wall clock');
  }
  return { anchorMs: Math.max(anchorMs, nowMs), locked: anchorMs - nowMs > ROLLBACK_TOLERANCE_MS,
    rollbackUnlockMs: anchorMs - ROLLBACK_TOLERANCE_MS };
}

export function clockAtSeason(previous: WorldClock, seasonIndex: number, at: string): WorldClock {
  if (!Number.isSafeInteger(seasonIndex) || seasonIndex < 0) throw new Error('Invalid season index');
  const season = (seasonIndex % 4) as WorldClock['season'];
  return { ...previous, year: Math.floor(seasonIndex / 4) + 1, season, seasonIndex,
    dayInSeason: 1, shichen: 0, solarTerm: season * 6, updatedAt: at };
}

// Store the full interval on the delta. Only the annual simulation moves the baseline
// index and charges a real day. A scene's four seasons can cycle independently.
export function advanceShichen(clock: WorldClock, requested: number, _usedThisTurn: number, at: string): WorldClock {
  if (!Number.isSafeInteger(requested) || requested < 0) throw new Error('Invalid elapsed shichen');
  if (requested === 0) return clock;
  const year = 4 * shichenPerSeason;
  const next = (clock.season * shichenPerSeason + shichenOf(clock) + requested % year) % year;
  const season = Math.floor(next / shichenPerSeason) as WorldClock['season'];
  const dayInSeason = Math.floor(next % shichenPerSeason / SHICHEN_PER_DAY) + 1;
  return { ...clock, season, dayInSeason, shichen: next % SHICHEN_PER_DAY,
    solarTerm: season * 6 + Math.floor((dayInSeason - 1) / 15), updatedAt: at };
}

export const shichenOf = (clock: WorldClock): number => (clock.dayInSeason - 1) * SHICHEN_PER_DAY + clock.shichen;

export * from './time-label.ts';
