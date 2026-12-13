import { describe, expect, it } from 'vitest';
import { emptySponsorDay, type SponsorDay, type SponsorStatsDoc } from '@kgc/shared';
import {
  daysBetween,
  eventsCutoff,
  isEmptyDay,
  linkStatsFor,
  lockHeld,
  mergeDays,
  mergeVisitDays,
  ordersByCode,
  touchedDays,
  worthWriting,
  zeroLeads,
} from './sponsor-stats-core';

const day = (impressions: number, taps = 0): SponsorDay => ({
  ...emptySponsorDay(),
  placements: { home: { impressions, taps, viewers: impressions ? 1 : 0 } },
});

describe('which days a run redoes', () => {
  it('keeps valid days once each, sorted', () => {
    expect(touchedDays([{ day: '2027-05-06' }, { day: 'nope' }, { day: '2027-05-05' }, { day: '2027-05-06' }, {}])).toEqual([
      '2027-05-05',
      '2027-05-06',
    ]);
  });

  it('reads a little before the last run, for clock skew', () => {
    const at = new Date('2027-05-05T10:00:00Z');
    expect(eventsCutoff(at).toISOString()).toBe('2027-05-05T09:58:00.000Z');
  });

  it('lists the event days inclusive, across a month end, and refuses nonsense', () => {
    expect(daysBetween('2027-04-29', '2027-05-02')).toEqual(['2027-04-29', '2027-04-30', '2027-05-01', '2027-05-02']);
    expect(daysBetween('2027-05-05', '2027-05-04')).toEqual([]);
    expect(daysBetween('x', '2027-05-04')).toEqual([]);
    expect(daysBetween('2027-01-01', '2027-12-31', 3)).toHaveLength(3);
  });
});

describe('the lock', () => {
  const now = new Date('2027-05-05T10:00:00Z');
  it('is held only until it expires', () => {
    expect(lockHeld(undefined, now)).toBe(false);
    expect(lockHeld({ lockedUntil: new Date('2027-05-05T10:01:00Z') }, now)).toBe(true);
    expect(lockHeld({ lockedUntil: new Date('2027-05-05T09:59:00Z') }, now)).toBe(false);
  });
});

describe('replacing days', () => {
  it('replaces a redone day whole and keeps the others', () => {
    const prev = { '2027-05-05': day(10, 2), '2027-05-06': day(4) };
    const out = mergeDays(prev, ['2027-05-06'], new Map([['2027-05-06', day(7)]]), false);
    expect(out['2027-05-05']).toEqual(day(10, 2));
    expect(out['2027-05-06']).toEqual(day(7));
  });

  it('drops a redone day that now holds nothing', () => {
    const prev = { '2027-05-05': day(10), '2027-05-06': day(4) };
    const out = mergeDays(prev, ['2027-05-06'], new Map(), false);
    expect(Object.keys(out)).toEqual(['2027-05-05']);
  });

  it('starts from nothing on a full run', () => {
    const out = mergeDays({ '2027-05-01': day(3) }, ['2027-05-05'], new Map([['2027-05-05', day(1)]]), true);
    expect(Object.keys(out)).toEqual(['2027-05-05']);
  });

  it('calls a day with only profile views not empty', () => {
    expect(isEmptyDay(emptySponsorDay())).toBe(true);
    expect(isEmptyDay({ ...emptySponsorDay(), profileViews: 1 })).toBe(false);
    expect(isEmptyDay(day(0, 1))).toBe(false);
  });

  it('merges booth visit days and drops zeros', () => {
    expect(mergeVisitDays({ '2027-05-05': 3, '2027-05-06': 1 }, new Map([['2027-05-06', 0], ['2027-05-07', 2]]))).toEqual({
      '2027-05-05': 3,
      '2027-05-07': 2,
    });
  });
});

describe('links and orders', () => {
  it('counts purchases per code without demo or cancelled orders', () => {
    const m = ordersByCode([
      { campaignCode: 'acme' },
      { campaignCode: 'acme', channel: 'demo' },
      { campaignCode: 'acme', status: 'cancelled' },
      { campaignCode: 'acme', channel: 'invoice' },
      {},
    ]);
    expect(m.get('acme')).toBe(2);
  });

  it('credits links by owner name, case and spaces ignored', () => {
    const links = [
      { code: 'a1', label: '', owner: ' ACME corp', clicks: 5 },
      { code: 'a2', label: '', owner: 'Acme Corp', clicks: 1 },
      { code: 'b1', label: '', owner: 'Beta', clicks: 9 },
    ];
    expect(linkStatsFor({ id: 'acme', name: 'Acme Corp' }, links, new Map([['a1', 2]]))).toEqual({
      clicks: 6,
      orders: 2,
      count: 2,
    });
  });
});

describe('who gets a document', () => {
  const base: SponsorStatsDoc = {
    sponsorId: 'acme',
    days: {},
    boothVisits: 0,
    boothVisitsByDay: {},
    leads: zeroLeads(),
    links: { clicks: 0, orders: 0, count: 0 },
    rolledUpAt: '2027-05-05T10:00:00.000Z',
  };
  it('nobody with nothing recorded', () => {
    expect(worthWriting(base, false)).toBe(false);
  });
  it('anybody with stamps, leads, links or days, or a document already', () => {
    expect(worthWriting({ ...base, boothVisits: 1 }, false)).toBe(true);
    expect(worthWriting({ ...base, leads: { ...zeroLeads(), total: 1 } }, false)).toBe(true);
    expect(worthWriting({ ...base, links: { clicks: 0, orders: 0, count: 1 } }, false)).toBe(true);
    expect(worthWriting({ ...base, days: { '2027-05-05': day(1) } }, false)).toBe(true);
    expect(worthWriting(base, true)).toBe(true);
  });
});
