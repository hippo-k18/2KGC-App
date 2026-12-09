import { describe, expect, it } from 'vitest';
import type { ExhibitorDoc } from '@kgc/shared';
import { listingFor, sameListing } from './exhibitor-listing-core';

const ex = (over: Partial<ExhibitorDoc> = {}) =>
  ({ eventId: 'kgc-2027', name: 'Neo', status: 'confirmed', ...over }) as ExhibitorDoc;

describe('listingFor (T523: the dashboard writes exhibitorListings)', () => {
  it('publishes only confirmed exhibitors', () => {
    expect(listingFor('e', ex({ status: 'provisional' }), [])).toBeNull();
    expect(listingFor('e', ex({ status: 'cancelled' }), [])).toBeNull();
    expect(listingFor('e', undefined, [])).toBeNull();
    expect(listingFor('e', ex(), [])).toEqual({ eventId: 'kgc-2027', exhibitorId: 'e', name: 'Neo' });
  });

  it('uses the lowest assigned booth, never a held one or the free-text number', () => {
    const l = listingFor('e', ex({ boothNumber: 'Z9' }), [
      { status: 'held', number: 'A1' },
      { status: 'assigned', number: 'C3' },
      { status: 'assigned', number: 'B2' },
    ]);
    expect(l?.boothNumber).toBe('B2');
  });

  it('drops a logo that is not a Storage URL and a website that is not http(s), and never copies private fields', () => {
    const l = listingFor(
      'e',
      ex({ logoURL: 'https://evil.example/x.png', website: 'javascript:alert(1)', contactEmail: 'a@b.c', passesAllocated: 9 }),
      [],
    )!;
    expect(l).toEqual({ eventId: 'kgc-2027', exhibitorId: 'e', name: 'Neo' });
  });

  it('caps the description', () => {
    expect(listingFor('e', ex({ description: 'x'.repeat(5000) }), [])?.description).toHaveLength(1000);
  });

  it('sameListing ignores timestamps and notices a removed field', () => {
    const next = { eventId: 'k', exhibitorId: 'e', name: 'Neo' };
    expect(sameListing({ ...next, createdAt: 1, updatedAt: 2 }, next)).toBe(true);
    expect(sameListing({ ...next, boothNumber: 'A1' }, next)).toBe(false);
    expect(sameListing(undefined, next)).toBe(false);
  });
});
