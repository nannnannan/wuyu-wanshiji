import type { WorldClock } from '@wuyu/shared';

export const DAY_BOUNDARY_HOUR = 4;
export const ROLLBACK_TOLERANCE_MS = 10 * 60_000;
export const MAX_SHICHEN_PER_TURN = 36;
export const SHICHEN_PER_DAY = 12;
export const DAYS_PER_SEASON = 90;
const lastShichen = DAYS_PER_SEASON * SHICHEN_PER_DAY - 1;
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

export function advanceShichen(clock: WorldClock, requested: number, usedThisTurn: number, at: string): WorldClock {
  const current = (clock.dayInSeason - 1) * SHICHEN_PER_DAY + clock.shichen;
  const next = Math.min(lastShichen, current + Math.max(0, Math.min(requested, MAX_SHICHEN_PER_TURN - usedThisTurn)));
  if (next === current) return clock;
  const dayInSeason = Math.floor(next / SHICHEN_PER_DAY) + 1;
  return { ...clock, dayInSeason, shichen: next % SHICHEN_PER_DAY,
    solarTerm: clock.season * 6 + Math.floor((dayInSeason - 1) / 15), updatedAt: at };
}

export const shichenOf = (clock: WorldClock): number => (clock.dayInSeason - 1) * SHICHEN_PER_DAY + clock.shichen;

export * from './time-label.ts';
