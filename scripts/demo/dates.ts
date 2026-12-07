import { TIME_ZONE } from '@kgc/shared';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

/**
 * The Demo Conference always happens "this week" (T522 default, owner
 * 2026-12-06): every seed or reset maps the fixture's five days onto
 * today-2 … today+2 in the event's time zone, so "today" is the fixture's
 * Wednesday, its busiest day, and live sessions, Q&A and polls can be tried.
 *
 * Pure: every function takes `now`, so the tests can pin any date.
 */

/** Which fixture day is "today". */
export const TODAY_INDEX = 2;
export const DAY_COUNT = 5;

/** The local wall-clock hour of the fixture's first block of three parallel sessions on Wednesday. */
export const ANCHOR_BLOCK_HOUR = 10;

/** `YYYY-MM-DD` plus whole days, by calendar, not by 24 h steps (DST safe). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Today's date in the event's zone. */
export function localToday(now: Date, timeZone = TIME_ZONE): string {
  return formatInTimeZone(now, timeZone, 'yyyy-MM-dd');
}

/** The five rolled day keys, fixture index 0..4. */
export function rolledDays(now: Date, timeZone = TIME_ZONE): string[] {
  const today = localToday(now, timeZone);
  return Array.from({ length: DAY_COUNT }, (_, i) => addDays(today, i - TODAY_INDEX));
}

export interface SessionTimes {
  startsAtLocal: string;
  endsAtLocal: string;
  startsAt: Date;
  endsAt: Date;
  day: string;
  timeZone: string;
}

const HOUR_MS = 3_600_000;

/**
 * The hours to shift TODAY's sessions by so the 10:00 block (three parallel
 * sessions) starts at the top of the current local hour. Zero unless asked.
 */
export function anchorShiftHours(now: Date, timeZone = TIME_ZONE): number {
  const hour = Number(formatInTimeZone(now, timeZone, 'H'));
  return hour - ANCHOR_BLOCK_HOUR;
}

/**
 * A fixture session's times on the rolled week. `start`/`end` are the
 * fixture's `HH:mm`; `shiftHours` applies only when the caller says so (today's
 * sessions under `--anchor-now`). Local strings are re-derived from the shifted
 * instant, so a shift across midnight moves `day` too.
 */
export function rollSession(
  dayIndex: number,
  start: string,
  end: string,
  days: readonly string[],
  shiftHours = 0,
  timeZone = TIME_ZONE,
): SessionTimes {
  const day = days[dayIndex];
  if (!day) throw new Error(`No rolled day for fixture index ${dayIndex}`);
  const startsAt = new Date(fromZonedTime(`${day}T${start}`, timeZone).getTime() + shiftHours * HOUR_MS);
  const endsAt = new Date(fromZonedTime(`${day}T${end}`, timeZone).getTime() + shiftHours * HOUR_MS);
  if (endsAt <= startsAt) throw new Error(`Session ends before it starts: ${day} ${start}-${end}`);
  const startsAtLocal = formatInTimeZone(startsAt, timeZone, "yyyy-MM-dd'T'HH:mm");
  return {
    startsAtLocal,
    endsAtLocal: formatInTimeZone(endsAt, timeZone, "yyyy-MM-dd'T'HH:mm"),
    startsAt,
    endsAt,
    day: startsAtLocal.slice(0, 10),
    timeZone,
  };
}

/** "Wednesday", for the rolled day at a fixture index. */
export function weekdayName(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
}
