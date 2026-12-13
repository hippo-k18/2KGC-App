import { describe, expect, it } from 'vitest';
import type { BannerRow } from '@kgc/shared';
import { NONE_YET, dayLabel, reportView, updatedLabel } from './sponsor-report-view-core';
import { httpsOnly, pickRegistrationBanner, pickWeighted, tapTarget, webEventLine } from './sponsor-banner-web-core';

describe('reportView (T566)', () => {
  it('says None recorded yet rather than printing zeros as results', () => {
    const v = reportView(null);
    expect(v.hasStats).toBe(false);
    expect(v.updated).toBeNull();
    expect(v.tiles.map((t) => t.value)).toEqual([NONE_YET, NONE_YET, NONE_YET, NONE_YET, NONE_YET]);
    expect(v.placements).toEqual([]);
    expect(v.days).toEqual([]);
    expect(v.other.map((t) => t.value)).toEqual([NONE_YET, 'No tracked links', 'No tracked links']);
  });

  it('prints the counts, the tap rate and the leads split', () => {
    const v = reportView({
      rolledUpAt: '2027-05-04T13:05:00.000Z',
      days: {
        '2027-05-04': {
          placements: { home: { impressions: 1200, taps: 36, viewers: 300 }, registration: { impressions: 40, taps: 0, viewers: 0 } },
          profileViews: 50,
          profileViewers: 30,
          documentOpens: 4,
          banners: {},
        },
      },
      boothVisits: 85,
      boothVisitsByDay: { '2027-05-05': 85 },
      leads: { total: 20, hot: 5, warm: 10, cold: 5 },
      links: { clicks: 9, orders: 0, count: 1 },
    });
    expect(v.updated).toBe('May 4, 2027, 9:05 AM EDT');
    expect(v.tiles[0]).toMatchObject({ label: 'Banner impressions', value: '1,240' });
    expect(v.tiles[1]).toMatchObject({ value: '36', sub: '2.9% tap rate' });
    expect(v.tiles[3]).toMatchObject({ label: 'Booth visits', value: '85' });
    expect(v.tiles[4].sub).toBe('5 hot, 10 warm, 5 cold');
    expect(v.placements.map((p) => [p.label, p.impressions, p.viewers])).toEqual([
      ['Home, top', '1,200', '300'],
      ['After registration (website)', '40', '–'],
    ]);
    expect(v.days.map((d) => [d.label, d.impressions, d.boothVisits])).toEqual([
      ['Tue, May 4, 2027', '1,240', '0'],
      ['Wed, May 5, 2027', '0', '85'],
    ]);
    expect(v.other.map((t) => t.value)).toEqual(['4', '9', '0']);
  });

  it('formats days and times defensively', () => {
    expect(dayLabel('2027-05-03')).toBe('Mon, May 3, 2027');
    expect(dayLabel('nope')).toBe('nope');
    expect(updatedLabel('not a date')).toBeNull();
    expect(updatedLabel(undefined)).toBeNull();
  });
});

const banner = (id: string, over: Partial<BannerRow> = {}): BannerRow => ({
  id,
  eventId: 'e',
  sponsorId: `s-${id}`,
  imageURL: 'https://x/y.png',
  link: 'sponsor',
  placements: ['registration'],
  active: true,
  ...over,
});

describe('the website banner', () => {
  it('picks by weight across the whole range', () => {
    const items = [
      { item: 'a', weight: 1 },
      { item: 'b', weight: 3 },
    ];
    expect(pickWeighted(items, 0)).toBe('a');
    expect(pickWeighted(items, 0.24)).toBe('a');
    expect(pickWeighted(items, 0.26)).toBe('b');
    expect(pickWeighted(items, 0.9999)).toBe('b');
    expect(pickWeighted([], 0.5)).toBeNull();
  });

  it('only live registration banners of listed sponsors, weighted by tier', () => {
    const rows = [
      banner('gold'),
      banner('paused', { active: false }),
      banner('home', { placements: ['home'] }),
      banner('later', { startsOn: '2027-06-01' }),
      banner('hidden'),
      banner('plat'),
    ];
    const sponsors = new Map([
      ['s-gold', { tier: 'gold' }],
      ['s-plat', { tier: 'platinum' }],
      ['s-paused', { tier: 'gold' }],
      ['s-home', { tier: 'gold' }],
      ['s-later', { tier: 'gold' }],
    ]);
    const tiers = [
      { id: 'platinum', name: 'Platinum', size: 3 },
      { id: 'gold', name: 'Gold', size: 2 },
    ];
    // gold weight 2, platinum 3, sorted as listed: gold [0, 0.4), plat [0.4, 1).
    expect(pickRegistrationBanner(rows, '2027-05-04', sponsors, tiers, 0.1)?.id).toBe('gold');
    expect(pickRegistrationBanner(rows, '2027-05-04', sponsors, tiers, 0.5)?.id).toBe('plat');
    expect(pickRegistrationBanner([banner('hidden')], '2027-05-04', sponsors, tiers, 0.5)).toBeNull();
  });

  it('never redirects anywhere but a stored https address or home', () => {
    expect(tapTarget(null)).toBe('/');
    expect(tapTarget({ link: 'url', url: 'https://acme.example/kgc' })).toBe('https://acme.example/kgc');
    expect(tapTarget({ link: 'url', url: 'http://acme.example' })).toBe('/');
    expect(tapTarget({ link: 'url', url: 'javascript:alert(1)' })).toBe('/');
    expect(tapTarget({ link: 'url' })).toBe('/');
    expect(tapTarget({ link: 'sponsor' }, 'https://acme.example')).toBe('https://acme.example/');
    expect(tapTarget({ link: 'sponsor' }, '//evil.example')).toBe('/');
    expect(httpsOnly('https://')).toBeNull();
  });

  it('counts on the registration placement', () => {
    expect(webEventLine({ id: 'b1', sponsorId: 's1' }, 'tap')).toEqual({
      sponsorId: 's1',
      placement: 'registration',
      kind: 'tap',
      bannerId: 'b1',
      count: 1,
    });
  });
});
