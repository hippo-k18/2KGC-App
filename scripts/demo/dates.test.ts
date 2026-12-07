import { describe, expect, it } from 'vitest';

import { ANCHOR_BLOCK_HOUR, addDays, anchorShiftHours, rollSession, rolledDays, weekdayName } from './dates';

describe('rolled dates', () => {
  it('maps the five fixture days to today-2 .. today+2 in New York', () => {
    // 03:30 UTC on 7 Dec is still 6 Dec in New York.
    expect(rolledDays(new Date('2026-12-07T03:30:00Z'))).toEqual([
      '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08',
    ]);
  });

  it('crosses month and year ends by calendar', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -2)).toBe('2027-02-27');
  });

  it('keeps local wall time across DST', () => {
    const days = rolledDays(new Date('2027-03-14T15:00:00Z')); // DST starts 14 Mar 2027
    const before = rollSession(0, '09:00', '10:00', days);
    const after = rollSession(4, '09:00', '10:00', days);
    expect(before.startsAtLocal.slice(11)).toBe('09:00');
    expect(after.startsAtLocal.slice(11)).toBe('09:00');
    expect(before.startsAt.toISOString()).toBe('2027-03-12T14:00:00.000Z'); // EST
    expect(after.startsAt.toISOString()).toBe('2027-03-16T13:00:00.000Z'); // EDT
  });

  it('--anchor-now puts the 10:00 block at the current hour', () => {
    const now = new Date('2026-12-06T20:20:00Z'); // 15:20 in New York
    const shift = anchorShiftHours(now);
    expect(shift).toBe(15 - ANCHOR_BLOCK_HOUR);
    const s = rollSession(2, '10:00', '10:45', rolledDays(now), shift);
    expect(s.startsAtLocal).toBe('2026-12-06T15:00');
    expect(s.startsAt.getTime()).toBeLessThanOrEqual(now.getTime());
    expect(s.endsAt.getTime()).toBeGreaterThan(now.getTime());
  });

  it('moves day with a shift across midnight', () => {
    const days = rolledDays(new Date('2026-12-06T17:00:00Z'));
    expect(rollSession(2, '18:00', '20:00', days, 7).day).toBe('2026-12-07');
  });

  it('names weekdays', () => {
    expect(weekdayName('2026-12-06')).toBe('Sunday');
  });
});
