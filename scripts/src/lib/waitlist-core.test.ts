import { describe, expect, it } from 'vitest';
import { expiresLabel, heldSeats, offerExpiry, seatsTaken, seatsToOffer, waitlistId, waitlistState } from './waitlist-core';

const NOW = Date.parse('2027-04-01T12:00:00Z');
const HOUR = 3_600_000;

describe('waitlist core (T567)', () => {
  it('gives one id per address and tier, whatever the case', () => {
    expect(waitlistId('A@x.co', 'main')).toBe(waitlistId(' a@x.co ', 'main'));
    expect(waitlistId('a@x.co', 'main')).not.toBe(waitlistId('a@x.co', 'workshops'));
    expect(waitlistId('a@x.co', 'main')).toMatch(/^wl_[a-f0-9]{24}$/);
  });

  it('treats an offer past its time as expired', () => {
    expect(waitlistState({ status: 'offered', offerExpiresAtMs: NOW + 1 }, NOW)).toBe('offered');
    expect(waitlistState({ status: 'offered', offerExpiresAtMs: NOW }, NOW)).toBe('expired');
    expect(waitlistState({ status: 'offered' }, NOW)).toBe('expired');
    expect(waitlistState({ status: 'waiting' }, NOW)).toBe('waiting');
  });

  it('counts only live offers as held, and leaves out the one being claimed', () => {
    const rows = [
      { id: 'a', ticketTypeId: 'main', status: 'offered' as const, offerExpiresAtMs: NOW + HOUR },
      { id: 'b', ticketTypeId: 'main', status: 'offered' as const, offerExpiresAtMs: NOW - HOUR },
      { id: 'c', ticketTypeId: 'main', status: 'waiting' as const },
      { id: 'd', ticketTypeId: 'main', status: 'offered' as const, offerExpiresAtMs: NOW + HOUR },
      { id: 'e', ticketTypeId: 'vip', status: 'purchased' as const },
    ];
    expect(heldSeats(rows, NOW).get('main')).toBe(2);
    expect(heldSeats(rows, NOW, 'a').get('main')).toBe(1);
    expect(heldSeats(rows, NOW).has('vip')).toBe(false);
  });

  it('counts bundle sales against their parts, as the catalogue does', () => {
    const all = new Map([
      ['main', { quantitySold: 8, quantityTotal: 10 }],
      ['main-ceu', { quantitySold: 1, bundleOf: ['main', 'ceu'] }],
    ]);
    expect(seatsTaken('main', all)).toBe(9);
    expect(seatsToOffer('main', all, 0)).toBe(1);
    expect(seatsToOffer('main', all, 1)).toBe(0);
    expect(seatsToOffer('main-ceu', all, 0)).toBeNull();
  });

  it('never offers a negative number of seats', () => {
    const all = new Map([['main', { quantitySold: 12, quantityTotal: 10 }]]);
    expect(seatsToOffer('main', all, 3)).toBe(0);
  });

  it('clamps the hold to between one hour and two weeks', () => {
    expect(offerExpiry(NOW, 48)).toBe(NOW + 48 * HOUR);
    expect(offerExpiry(NOW, 0)).toBe(NOW + HOUR);
    expect(offerExpiry(NOW, 10_000)).toBe(NOW + 336 * HOUR);
    expect(offerExpiry(NOW, Number.NaN)).toBe(NOW + 48 * HOUR);
  });

  it('words the expiry in the event zone', () => {
    expect(expiresLabel(Date.parse('2027-04-02T21:00:00Z'), 'America/New_York')).toBe('April 2, 2027 at 5:00 PM EDT');
  });
});
