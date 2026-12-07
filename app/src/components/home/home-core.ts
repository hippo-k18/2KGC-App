/**
 * The arithmetic behind Home's countdowns and the "My day" timeline.
 *
 * Pure and React-free so `home-core.test.ts` can pin it. Everything compares
 * the event's own wall clock (`YYYY-MM-DDTHH:mm` in the venue's zone), the
 * same strings sessions are authored in, so a phone in another zone still
 * counts down to the venue's 9:00 rather than its own.
 */

/** `Date` → `YYYY-MM-DDTHH:mm` in `timeZone`. */
export function wallClock(d: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  // Some engines print midnight as 24.
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`;
}

/** Minutes from `a` to `b`, both wall-clock strings. NaN when either is malformed. */
export function minutesBetween(a: string, b: string): number {
  return (asMinutes(b) - asMinutes(a));
}

function asMinutes(local: string): number {
  const [date, time = '00:00'] = (local ?? '').split('T');
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  const ms = Date.UTC(y, m - 1, d, h, min);
  return Number.isFinite(ms) ? ms / 60_000 : NaN;
}

/** `12 min`, `1 hr`, `1 hr 5 min`. Never below a minute. */
export function formatSpan(minutes: number): string {
  const total = Math.max(1, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

interface Timed {
  startsAtLocal: string;
  endsAtLocal: string;
}

/**
 * The countdown on the hero card: "Ends in 25 min" for a session that is on,
 * "Starts in 12 min" for one later today. Nothing for one a day or more away,
 * where the time on the card already says it better.
 */
export function heroCountdown(session: Timed, stamp: string): string | null {
  const toStart = minutesBetween(stamp, session.startsAtLocal);
  const toEnd = minutesBetween(stamp, session.endsAtLocal);
  if (!Number.isFinite(toStart) || !Number.isFinite(toEnd)) return null;
  if (toStart <= 0 && toEnd > 0) return `Ends in ${formatSpan(toEnd)}`;
  if (toStart > 0 && toStart < 24 * 60) return `Starts in ${formatSpan(toStart)}`;
  return null;
}

/**
 * "KGC 2027 starts in 152 days", from the day before the event and earlier.
 * Null on the first day and after, when Home shows the programme instead.
 */
export function preEventLine(firstDay: string | undefined, stamp: string, shortName: string): string | null {
  if (!firstDay) return null;
  const today = stamp.slice(0, 10);
  if (today >= firstDay) return null;
  const days = Math.round(minutesBetween(`${today}T00:00`, `${firstDay}T00:00`) / (24 * 60));
  if (!Number.isFinite(days) || days <= 0) return null;
  const name = `${shortName} ${firstDay.slice(0, 4)}`;
  return days === 1 ? `${name} starts tomorrow` : `${name} starts in ${days} days`;
}

/** Gaps shorter than this are walking time, not free time. */
export const MIN_FREE_MINUTES = 20;

export type DayItem<S extends Timed> =
  | { kind: 'session'; session: S; state: 'past' | 'live' | 'upcoming'; progress: number }
  | { kind: 'free'; start: string; end: string; minutes: number; current: boolean }
  | { kind: 'now' };

/**
 * One day of saved sessions as a timeline: sessions in order, the free time
 * between them, and a "now" marker where the clock is when it falls between
 * two items on that day. A session that is on carries its progress (0 to 1)
 * instead of a marker, and so does a free gap the clock is inside.
 *
 * Overlapping sessions stay as they are, one after the other; the gap after
 * them is measured from the latest end so a clash never invents free time.
 */
export function buildMyDay<S extends Timed>(sessions: S[], stamp: string): DayItem<S>[] {
  const sorted = [...sessions].sort(
    (a, b) => a.startsAtLocal.localeCompare(b.startsAtLocal) || a.endsAtLocal.localeCompare(b.endsAtLocal),
  );
  const out: DayItem<S>[] = [];
  const sameDay = sorted.length > 0 && stamp.slice(0, 10) === sorted[0].startsAtLocal.slice(0, 10);
  let latestEnd: string | null = null;
  let markerPlaced = !sameDay;

  for (const s of sorted) {
    if (latestEnd && latestEnd < s.startsAtLocal) {
      const minutes = minutesBetween(latestEnd, s.startsAtLocal);
      const inside = sameDay && stamp >= latestEnd && stamp < s.startsAtLocal;
      if (minutes >= MIN_FREE_MINUTES) {
        out.push({ kind: 'free', start: latestEnd, end: s.startsAtLocal, minutes, current: inside });
        if (inside) markerPlaced = true;
      }
    }
    if (!markerPlaced && stamp < s.startsAtLocal) {
      out.push({ kind: 'now' });
      markerPlaced = true;
    }
    const live = sameDay && s.startsAtLocal <= stamp && stamp < s.endsAtLocal;
    const past = sameDay ? s.endsAtLocal <= stamp : false;
    const length = minutesBetween(s.startsAtLocal, s.endsAtLocal);
    const progress = live && length > 0 ? Math.min(1, minutesBetween(s.startsAtLocal, stamp) / length) : past ? 1 : 0;
    if (live) markerPlaced = true;
    out.push({ kind: 'session', session: s, state: live ? 'live' : past ? 'past' : 'upcoming', progress });
    if (!latestEnd || s.endsAtLocal > latestEnd) latestEnd = s.endsAtLocal;
  }
  // The whole day is behind us: the marker goes at the end, which is where
  // the day is.
  if (!markerPlaced && sorted.length) out.push({ kind: 'now' });
  return out;
}

/**
 * Which day "My day" shows: today when you saved something today, otherwise
 * the next day you saved something on. Null once every saved day is over.
 */
export function pickDay(savedDays: string[], stamp: string): string | null {
  const today = stamp.slice(0, 10);
  const days = [...new Set(savedDays)].sort();
  return days.find((d) => d >= today) ?? null;
}

/**
 * Whether the hero shows "Watch live": the session is streaming and it is on
 * now, or starts within `WATCH_LEAD_MINUTES`. A session 151 days away never
 * offers it, whatever its `streamState` says (T490).
 */
export const WATCH_LEAD_MINUTES = 15;

export function canWatchLive(
  session: Timed & { streamState?: string },
  stamp: string,
): boolean {
  if (session.streamState !== 'live') return false;
  const toStart = minutesBetween(stamp, session.startsAtLocal);
  const toEnd = minutesBetween(stamp, session.endsAtLocal);
  if (!Number.isFinite(toStart) || !Number.isFinite(toEnd)) return false;
  return toStart <= WATCH_LEAD_MINUTES && toEnd > 0;
}

/**
 * What is on now, in the order Home draws it: sessions streaming live first,
 * then the rest, each by start time and then room.
 *
 * Parallel tracks can stream several sessions at once (T523). The hero takes
 * the first, so with this order its "Watch live" pill is never lost to a
 * session that is not streaming, and `alsoLive` lists every other live one
 * rather than Home picking a single stream.
 */
export function orderNow<S extends Timed & { streamState?: string; roomName?: string }>(
  now: readonly S[],
  stamp: string,
): S[] {
  const byStartThenRoom = (a: S, b: S) =>
    a.startsAtLocal.localeCompare(b.startsAtLocal) || (a.roomName ?? '').localeCompare(b.roomName ?? '');
  const live = now.filter((s) => canWatchLive(s, stamp)).sort(byStartThenRoom);
  const rest = now.filter((s) => !canWatchLive(s, stamp)).sort(byStartThenRoom);
  return [...live, ...rest];
}

/** The sessions besides the hero that are streaming now, for "Also live now". */
export function alsoLive<S extends Timed & { streamState?: string }>(others: readonly S[], stamp: string): S[] {
  return others.filter((s) => canWatchLive(s, stamp));
}

export interface ScheduleSummary<S> {
  /** "Next" or "Then" (when the hero already holds the next session). */
  label: string;
  /** The session the collapsed line names. */
  first: S | null;
  /** Sessions after `first` on its day: "2 more today". */
  more: number;
  /** "today", or the day's tab label when `first` is on a later day. */
  dayWord: string;
  /** Saved sessions still to come on `first`'s day. */
  savedLeft: number;
  /** Unread schedule changes: the badge on the strip. */
  changes: number;
}

/**
 * The one compact schedule line on Home, collapsed: "Next 11:00 Finding the
 * bottleneck", then "2 more today · 1 saved". Null when there is nothing to
 * say at all, so Home drops the strip.
 */
export function scheduleSummary<S extends Timed & { id: string; day?: string }>({
  upcoming,
  heroIsNext,
  saved,
  changes,
  stamp,
  dayLabel,
}: {
  /** Sessions after the hero, in order. */
  upcoming: S[];
  heroIsNext: boolean;
  saved: Set<string>;
  changes: number;
  stamp: string;
  dayLabel: (day: string) => string;
}): ScheduleSummary<S> | null {
  const first = upcoming[0] ?? null;
  if (!first && !changes) return null;
  const day = first ? (first.day ?? first.startsAtLocal.slice(0, 10)) : '';
  const sameDay = upcoming.filter((s) => (s.day ?? s.startsAtLocal.slice(0, 10)) === day);
  return {
    label: heroIsNext ? 'Then' : 'Next',
    first,
    more: Math.max(0, sameDay.length - 1),
    dayWord: !first ? '' : day === stamp.slice(0, 10) ? 'today' : dayLabel(day),
    savedLeft: sameDay.filter((s) => saved.has(s.id)).length,
    changes,
  };
}

/** The collapsed strip's second line: "2 more today · 1 saved". */
export function summaryLine(s: ScheduleSummary<unknown>): string {
  const parts: string[] = [];
  if (s.first) parts.push(s.more ? `${s.more} more ${s.dayWord}` : `Nothing else ${s.dayWord}`);
  if (s.savedLeft) parts.push(`${s.savedLeft} saved`);
  if (s.changes) parts.push(s.changes === 1 ? '1 change' : `${s.changes} changes`);
  return parts.join(' · ');
}
