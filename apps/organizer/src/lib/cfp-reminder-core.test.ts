import { describe, expect, it } from 'vitest';

import { closesOnLabel, currentReminder, daysBeforeDate, draftReminderIdempotencyKey, reminderDates } from './cfp-reminder-core';

const call = { reminderDaysBefore: [3, 14, 7], closesAtLocal: '2027-01-15T23:59', timeZone: 'America/New_York' };
const at = (iso: string) => Date.parse(iso);

describe('reminder dates (T599)', () => {
  it('counts back from the close day, across a month', () => {
    expect(daysBeforeDate('2027-01-15', 14)).toBe('2027-01-01');
    expect(daysBeforeDate('2027-03-02', 3)).toBe('2027-02-27');
  });

  it('lists every date earliest first, and marks the ones that have arrived in the call zone', () => {
    // 02:00 UTC on 8 January is still 7 January in New York.
    const d = reminderDates(call, at('2027-01-08T02:00:00Z'));
    expect(d.map((x) => [x.daysBefore, x.date, x.arrived])).toEqual([
      [14, '2027-01-01', true],
      [7, '2027-01-08', false],
      [3, '2027-01-12', false],
    ]);
    expect(d[0].label).toBe('Friday 1 January 2027');
  });

  it('offers only the latest date that has arrived', () => {
    expect(currentReminder(reminderDates(call, at('2026-12-31T12:00:00Z')))).toBeNull();
    expect(currentReminder(reminderDates(call, at('2027-01-05T12:00:00Z')))?.date).toBe('2027-01-01');
    expect(currentReminder(reminderDates(call, at('2027-01-08T12:00:00Z')))?.date).toBe('2027-01-08');
    expect(currentReminder(reminderDates(call, at('2027-01-14T12:00:00Z')))?.daysBefore).toBe(3);
  });

  it('ignores duplicates and nonsense, and has no dates without a close', () => {
    expect(reminderDates({ ...call, reminderDaysBefore: [7, 7, 0, -2, 1.5] }, 0).map((x) => x.daysBefore)).toEqual([7]);
    expect(reminderDates({ ...call, closesAtLocal: '' }, 0)).toEqual([]);
  });

  it('prints the close day, or nothing', () => {
    expect(closesOnLabel('2027-01-15T23:59')).toBe('Friday 15 January 2027');
    expect(closesOnLabel('')).toBe('');
  });
});

describe('draftReminderIdempotencyKey (T604 #2)', () => {
  it('differs per submission, so one person with two drafts gets both emails', () => {
    const a = draftReminderIdempotencyKey('call', '2027-01-08', 'd1');
    const b = draftReminderIdempotencyKey('call', '2027-01-08', 'd2');
    expect(a).not.toBe(b);
    expect(a).toBe(draftReminderIdempotencyKey('call', '2027-01-08', 'd1'));
    expect(draftReminderIdempotencyKey('call', '2027-01-01', 'd1')).not.toBe(a);
  });
});
