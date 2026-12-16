import { dateIn, formatDay } from '@kgc/scripts/src/lib/cfp-core';

/**
 * The reminder dates of a call (T599), apart from Firestore so they can be
 * tested. `CallDoc.reminderDaysBefore` is a list of days before the close; a
 * reminder date is the close's own calendar day minus that many days, in the
 * call's zone.
 *
 * One reminder is "current" at a time: the latest date that has arrived. The
 * screen offers a Send button for that one only, and the send refuses any
 * other date, so a reminder missed on its day is still sent once, late, and
 * an older one cannot be sent after a newer one is due.
 */

export interface ReminderDate {
  daysBefore: number;
  /** `YYYY-MM-DD` in the call's zone. */
  date: string;
  /** "Friday 15 January 2027". */
  label: string;
  /** On or before today. */
  arrived: boolean;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** `2027-01-15` minus `days`, as a calendar date. */
/**
 * Resend's idempotency key for one reminder email (T604 #2).
 *
 * It names the submission, not just the call and date: Resend also keys on the
 * address, so one person with two drafts in the same call would otherwise get
 * the same key twice, and the second mail would be dropped or refused with a 409.
 */
export function draftReminderIdempotencyKey(callId: string, date: string, submissionId: string): string {
  return `reminder-${callId}-${date}-${submissionId}`;
}

export function daysBeforeDate(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Every reminder date of the call, earliest first. Empty when the call has no close date. */
export function reminderDates(
  call: { reminderDaysBefore: readonly number[]; closesAtLocal: string; timeZone: string },
  nowMs: number,
): ReminderDate[] {
  const close = call.closesAtLocal.slice(0, 10);
  if (!ISO.test(close)) return [];
  const today = dateIn(nowMs, call.timeZone);
  const days = [...new Set(call.reminderDaysBefore.filter((d) => Number.isInteger(d) && d > 0))].sort((a, b) => b - a);
  return days.map((daysBefore) => {
    const date = daysBeforeDate(close, daysBefore);
    return { daysBefore, date, label: formatDay(date) ?? date, arrived: date <= today };
  });
}

/** The reminder the screen offers now: the latest date that has arrived, or null. */
export function currentReminder(dates: readonly ReminderDate[]): ReminderDate | null {
  const arrived = dates.filter((d) => d.arrived);
  return arrived.length ? arrived[arrived.length - 1] : null;
}

/** The close's calendar day for the email, "Friday 15 January 2027", or "". */
export function closesOnLabel(closesAtLocal: string): string {
  return formatDay(closesAtLocal.slice(0, 10)) ?? '';
}

/** What the preview and the stored copy show where each person's own link goes. */
export const LINK_PLACEHOLDER = '[their own link to the draft]';
