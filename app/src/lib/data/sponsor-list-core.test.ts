import { describe, expect, it } from 'vitest';

import { DEFAULT_SPONSOR_TIERS, mergeSponsorList } from '@kgc/shared';

import { FIXTURE_EXHIBITORS, FIXTURE_SPONSORS } from '@/data/demo/sponsors';
import { entryBooths, entryOccupants, searchSponsorEntries, sponsorBands } from './sponsor-list-core';

const SPONSORS = [
  { id: 'acme', name: 'Acme', tier: 'gold', boothLocation: '4' },
  { id: 'zeta', name: 'Zeta', tier: 'gold' },
  { id: 'flag', name: 'Flagged', tier: 'platinum', exhibitor: true, boothLocation: '9' },
  { id: 'gone', name: 'Gone', tier: 'gold', boothLocation: '5', hidden: true },
];
const LISTINGS = [
  { id: 'solo-b', name: 'Solo B', boothNumber: '12' },
  { id: 'solo-a', name: 'Solo A', boothNumber: '3' },
  { id: 'gone', name: 'Gone', boothNumber: '5' },
];
const entries = mergeSponsorList(SPONSORS, LISTINGS);

describe('sponsorBands', () => {
  it('puts sponsors in tier bands and exhibitors that are not sponsors last, by booth', () => {
    const bands = sponsorBands(DEFAULT_SPONSOR_TIERS, entries);
    expect(bands.tiers.map((g) => [g.tier.id, g.sponsors.map((s) => s.id)])).toEqual([
      ['platinum', ['flag']],
      ['gold', ['acme', 'zeta']],
    ]);
    expect(bands.exhibitors.map((e) => e.id)).toEqual(['solo-a', 'solo-b']);
  });

  it('never lists a hidden sponsor or the booth listing that belongs to it', () => {
    const ids = entries.map((e) => e.id);
    expect(ids).not.toContain('gone');
  });
});

describe('searchSponsorEntries', () => {
  it('matches the name or the booth number', () => {
    expect(searchSponsorEntries(entries, 'acm').map((e) => e.id)).toEqual(['acme']);
    expect(searchSponsorEntries(entries, '12').map((e) => e.id)).toEqual(['solo-b']);
    expect(searchSponsorEntries(entries, '  ')).toHaveLength(entries.length);
  });
});

describe('entryBooths', () => {
  it('counts every exhibitor once, a flagged sponsor included, and no sponsor without a stand', () => {
    expect(entryBooths(entries).map((b) => b.id)).toEqual(['solo-a', 'acme', 'flag', 'solo-b']);
  });
});

describe('entryOccupants', () => {
  it('puts each exhibitor on its booth, under the right kind', () => {
    const on = entryOccupants(entries);
    expect(on.sponsors).toEqual([
      { id: 'acme', name: 'Acme', boothLocation: '4' },
      { id: 'flag', name: 'Flagged', boothLocation: '9' },
    ]);
    expect(on.exhibitors.map((e) => e.boothNumber)).toEqual(['12', '3']);
  });
});

describe('the sample sponsors', () => {
  it('show the Exhibitor tag on some sponsors and not on others', () => {
    const sample = mergeSponsorList(FIXTURE_SPONSORS, FIXTURE_EXHIBITORS);
    const sponsors = sample.filter((e) => e.kind === 'sponsor');
    expect(sponsors.some((e) => e.exhibitor)).toBe(true);
    expect(sponsors.some((e) => !e.exhibitor)).toBe(true);
    expect(sample.filter((e) => e.kind === 'exhibitor').every((e) => e.exhibitor)).toBe(true);
  });
});
