import { describe, expect, it } from 'vitest';

import { stampLabel, withDayStamps } from './thread-stamps';

const NY = 'America/New_York';
// Wednesday 5 May 2027, 3:00 PM in New York (19:00 UTC).
const NOW = Date.UTC(2027, 4, 5, 19, 0);
const ny = (day: number, hour: number, minute = 0) => Date.UTC(2027, 4, day, hour + 4, minute);

describe('stampLabel', () => {
  it('says Today and Yesterday by the wall clock in the zone', () => {
    expect(stampLabel(ny(5, 8, 12), NOW, NY)).toBe('Today 8:12 AM');
    expect(stampLabel(ny(4, 12, 40), NOW, NY)).toBe('Yesterday 12:40 PM');
  });

  it('counts the day in the zone, not in UTC', () => {
    // 11:30 PM on the 4th in New York is already the 5th in UTC.
    expect(stampLabel(ny(4, 23, 30), NOW, NY)).toBe('Yesterday 11:30 PM');
    expect(stampLabel(ny(5, 0, 5), NOW, NY)).toBe('Today 12:05 AM');
  });

  it('names the weekday within the last week, as the design does', () => {
    expect(stampLabel(ny(3, 8, 12), NOW, NY)).toBe('Monday 8:12 AM');
    expect(stampLabel(ny(-1, 9), NOW, NY)).toBe('Thursday 9:00 AM');
  });

  it('gives the date a week or more back, and the year when it differs', () => {
    expect(stampLabel(ny(-2, 10), NOW, NY)).toBe('Wednesday 28 April, 10:00 AM');
    expect(stampLabel(Date.UTC(2026, 11, 31, 17), NOW, NY)).toBe('Thursday 31 December 2026, 12:00 PM');
  });
});

describe('withDayStamps', () => {
  const msg = (id: string, ms: number | null) => ({ id, ms });
  const rows = (list: { id: string; ms: number | null }[]) =>
    withDayStamps(list, (m) => m.ms, NOW, NY).map((r) => (r.kind === 'stamp' ? `[${r.label}]` : r.key));

  it('stamps the first message and each new day', () => {
    expect(
      rows([msg('a', ny(4, 9)), msg('b', ny(4, 9, 5)), msg('c', ny(5, 8)), msg('d', ny(5, 8, 1))]),
    ).toEqual(['[Yesterday 9:00 AM]', 'a', 'b', '[Today 8:00 AM]', 'c', 'd']);
  });

  it('starts a new group after an hour of quiet on the same day', () => {
    expect(rows([msg('a', ny(3, 8, 12)), msg('b', ny(3, 9, 11)), msg('c', ny(3, 12, 40))])).toEqual([
      '[Monday 8:12 AM]',
      'a',
      'b',
      '[Monday 12:40 PM]',
      'c',
    ]);
  });

  it('treats a message still waiting for its server time as sent now', () => {
    expect(rows([msg('a', ny(5, 14, 59)), msg('b', null)])).toEqual(['[Today 2:59 PM]', 'a', 'b']);
  });

  it('returns nothing for an empty thread', () => {
    expect(rows([])).toEqual([]);
  });
});
