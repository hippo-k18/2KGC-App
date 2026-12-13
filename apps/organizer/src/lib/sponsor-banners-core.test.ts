import { describe, expect, it } from 'vitest';
import type { BannerRow } from '@kgc/shared';
import { bannerStatus, clashMessage, parseBannerForm, placementShares } from './sponsor-banners-core';

const form = (o: Record<string, string | string[]>) => (k: string) => o[k];
const SPONSORS = new Set(['acme', 'beta']);

const banner = (over: Partial<BannerRow>): BannerRow => ({
  id: 'b1',
  eventId: 'kgc-2027',
  sponsorId: 'acme',
  imageURL: 'https://x.test/a.png',
  link: 'sponsor',
  placements: ['home'],
  active: true,
  ...over,
});

describe('reading the banner form', () => {
  it('keeps a full, valid banner', () => {
    const { input, fieldErrors } = parseBannerForm(
      form({
        sponsorId: 'acme',
        alt: ' Acme graph tools ',
        link: 'url',
        url: 'https://acme.test/kgc',
        placements: ['agenda', 'home'],
        weight: '3',
        startsOn: '2027-05-03',
        endsOn: '2027-05-07',
        active: 'on',
      }),
      SPONSORS,
    );
    expect(fieldErrors).toEqual({});
    expect(input).toEqual({
      sponsorId: 'acme',
      alt: 'Acme graph tools',
      link: 'url',
      url: 'https://acme.test/kgc',
      placements: ['home', 'agenda'],
      weight: 3,
      startsOn: '2027-05-03',
      endsOn: '2027-05-07',
      active: true,
    });
  });

  it('leaves blank weight and dates out, so they mean "by tier" and "always"', () => {
    const { input, fieldErrors } = parseBannerForm(form({ sponsorId: 'beta', placements: 'home' }), SPONSORS);
    expect(fieldErrors).toEqual({});
    expect(input).toEqual({ sponsorId: 'beta', link: 'sponsor', placements: ['home'], active: false });
  });

  it('refuses an unknown sponsor, no placement, a bad weight, http and dates the wrong way round', () => {
    const { fieldErrors } = parseBannerForm(
      form({ sponsorId: 'zeta', link: 'url', url: 'http://x.test', weight: '9', startsOn: '2027-05-07', endsOn: '2027-05-03' }),
      SPONSORS,
    );
    expect(Object.keys(fieldErrors).sort()).toEqual(['endsOn', 'placements', 'sponsorId', 'url', 'weight']);
  });

  it('refuses a placement that does not exist', () => {
    expect(parseBannerForm(form({ sponsorId: 'acme', placements: ['home', 'popup'] }), SPONSORS).fieldErrors.placements).toBeTruthy();
  });
});

describe('the leaderboard is one sponsor at a time', () => {
  const held = banner({ id: 'held', sponsorId: 'beta', placements: ['leaderboard'], startsOn: '2027-05-03', endsOn: '2027-05-05' });

  it('names who holds it and when', () => {
    const msg = clashMessage([held], { id: 'new', sponsorId: 'acme', placements: ['leaderboard'], active: true }, (id) => id.toUpperCase());
    expect(msg).toContain('BETA has it from 2027-05-03 to 2027-05-05');
  });

  it('allows the same sponsor, other dates, or a paused banner', () => {
    const name = (id: string) => id;
    expect(clashMessage([held], { id: 'n', sponsorId: 'beta', placements: ['leaderboard'], active: true }, name)).toBeNull();
    expect(clashMessage([held], { id: 'n', sponsorId: 'acme', placements: ['leaderboard'], active: true, startsOn: '2027-05-06' }, name)).toBeNull();
    expect(clashMessage([held], { id: 'n', sponsorId: 'acme', placements: ['leaderboard'], active: false }, name)).toBeNull();
  });
});

describe('the list', () => {
  it('tags each banner by its dates', () => {
    expect(bannerStatus({ active: false }, '2027-05-05')).toBe('Paused');
    expect(bannerStatus({ active: true, startsOn: '2027-05-06' }, '2027-05-05')).toBe('Scheduled');
    expect(bannerStatus({ active: true, endsOn: '2027-05-04' }, '2027-05-05')).toBe('Ended');
    expect(bannerStatus({ active: true }, '2027-05-05')).toBe('Live');
  });

  it('splits each placement by weight, among live banners of listed sponsors', () => {
    const banners = [
      banner({ id: 'a', sponsorId: 'acme', placements: ['home', 'agenda'] }),
      banner({ id: 'b', sponsorId: 'beta', placements: ['home'] }),
      banner({ id: 'c', sponsorId: 'beta', placements: ['home'], active: false }),
      banner({ id: 'h', sponsorId: 'hidden', placements: ['home'] }),
    ];
    const weights: Record<string, number> = { a: 3, b: 1, c: 1, h: 1 };
    const shares = placementShares(banners, (b) => weights[b.id], '2027-05-05', new Set(['acme', 'beta']));
    expect(shares.get('home')?.get('a')).toBe(0.75);
    expect(shares.get('home')?.get('b')).toBe(0.25);
    expect(shares.get('home')?.has('c')).toBe(false);
    expect(shares.get('agenda')?.get('a')).toBe(1);
    expect(shares.has('community')).toBe(false);
  });
});
