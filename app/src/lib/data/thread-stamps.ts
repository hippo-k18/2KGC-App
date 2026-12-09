/**
 * Time stamps between the messages of a conversation, as the design draws
 * them: a centred caption such as "Today 8:12 AM" over the first message of a
 * day, and again over a message that follows a quiet hour or more.
 *
 * Pure, with `now` and the time zone passed in, so it can be tested. The app
 * passes the phone's own zone: "Today" means the reader's today.
 */

/** A pause this long or longer starts a new group, even on the same day. */
export const STAMP_GAP_MS = 60 * 60 * 1000;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

interface Wall {
  /** Days since 1970-01-01 of the wall-clock date, so two dates subtract. */
  dayNumber: number;
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
}

function wall(ms: number, timeZone?: string): Wall {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? NaN);
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const utc = Date.UTC(year, month - 1, day);
  return {
    dayNumber: Math.round(utc / 86_400_000),
    year,
    month,
    day,
    weekday: new Date(utc).getUTCDay(),
    hour: get('hour') % 24,
    minute: get('minute'),
  };
}

function clock(w: Wall): string {
  const hour = w.hour % 12 === 0 ? 12 : w.hour % 12;
  return `${hour}:${String(w.minute).padStart(2, '0')} ${w.hour < 12 ? 'AM' : 'PM'}`;
}

/**
 * "Today 8:12 AM", "Yesterday 12:40 PM", "Monday 8:12 AM" within the last
 * week, then "Wednesday 5 May, 8:12 AM", with the year added when it is not
 * this year's.
 */
export function stampLabel(ms: number, now: number, timeZone?: string): string {
  const at = wall(ms, timeZone);
  const today = wall(now, timeZone);
  const daysAgo = today.dayNumber - at.dayNumber;
  const time = clock(at);
  if (daysAgo === 0) return `Today ${time}`;
  if (daysAgo === 1) return `Yesterday ${time}`;
  if (daysAgo > 1 && daysAgo < 7) return `${WEEKDAYS[at.weekday]} ${time}`;
  const date = `${WEEKDAYS[at.weekday]} ${at.day} ${MONTHS[at.month - 1]}`;
  return at.year === today.year ? `${date}, ${time}` : `${date} ${at.year}, ${time}`;
}

export type ThreadRow<M> =
  | { kind: 'stamp'; key: string; label: string }
  | { kind: 'message'; key: string; message: M };

/**
 * The messages with a stamp row before each group. `sentAtMs` is null for a
 * message whose server time has not come back yet (one just sent), which
 * counts as now.
 */
export function withDayStamps<M extends { id: string }>(
  messages: readonly M[],
  sentAtMs: (message: M) => number | null,
  now: number,
  timeZone?: string,
): ThreadRow<M>[] {
  const rows: ThreadRow<M>[] = [];
  let previous: { ms: number; day: number } | null = null;
  for (const message of messages) {
    const ms = sentAtMs(message) ?? now;
    const day = wall(ms, timeZone).dayNumber;
    if (!previous || day !== previous.day || ms - previous.ms >= STAMP_GAP_MS) {
      rows.push({ kind: 'stamp', key: `stamp-${message.id}`, label: stampLabel(ms, now, timeZone) });
    }
    rows.push({ kind: 'message', key: message.id, message });
    previous = { ms, day };
  }
  return rows;
}
