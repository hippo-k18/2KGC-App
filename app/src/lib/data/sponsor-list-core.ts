/**
 * The one Sponsors list (T523), shaped for the app's screens.
 *
 * `mergeSponsorList` in `@kgc/shared` decides who is listed and who is an
 * exhibitor; this only arranges its answer into the bands People and the
 * showcase draw, the booths the passport counts and the occupants the venue
 * map labels. Pure, so the arrangement is tested without a renderer.
 */

import { groupSponsorsByTier, type SponsorEntry, type SponsorTierDef, type SponsorTierGroup } from '@kgc/shared';

import { sortBooths, type PassportBooth } from '@/lib/data/passport-core';

/** An entry that is a sponsor, so it has a tier. */
export type TieredEntry = SponsorEntry & { tier: string };

export interface SponsorBands {
  /** One group per tier, in the organizers' order, alphabetical inside. */
  tiers: SponsorTierGroup<TieredEntry>[];
  /** Exhibitors that are not sponsors, in booth order: the last band. */
  exhibitors: SponsorEntry[];
}

function hasTier(e: SponsorEntry): e is TieredEntry {
  return e.tier !== null;
}

export function sponsorBands(tiers: readonly SponsorTierDef[], entries: readonly SponsorEntry[]): SponsorBands {
  const exhibitors = entries.filter((e) => !hasTier(e));
  return {
    tiers: groupSponsorsByTier(tiers, entries.filter(hasTier)),
    exhibitors: sortBooths(exhibitors),
  };
}

/**
 * Name or booth number. Somebody holding a printed floor plan is looking up
 * "12", not a company they have not heard of.
 */
export function searchSponsorEntries(entries: readonly SponsorEntry[], search: string): SponsorEntry[] {
  const n = search.trim().toLowerCase();
  if (!n) return [...entries];
  return entries.filter(
    (e) => e.name.toLowerCase().includes(n) || (e.booth ?? '').toLowerCase().includes(n),
  );
}

/**
 * The stands the passport counts: every exhibitor, sponsor or not. A sponsor
 * with no booth has nothing to stamp, so it is not a visit still owed.
 */
export function entryBooths(entries: readonly SponsorEntry[]): PassportBooth[] {
  return sortBooths(
    entries.filter((e) => e.exhibitor).map((e) => ({ id: e.id, name: e.name, booth: e.booth })),
  );
}

/**
 * The two lists `occupantIndex` reads, from the one list. Only exhibitors are
 * on the floor; the booth on an entry is already the sponsor's or its
 * listing's, whichever was set.
 */
export function entryOccupants(entries: readonly SponsorEntry[]): {
  sponsors: { id: string; name: string; boothLocation?: string }[];
  exhibitors: { id: string; name: string; boothNumber?: string }[];
} {
  const on = entries.filter((e) => e.exhibitor && e.booth);
  return {
    sponsors: on.filter((e) => e.kind === 'sponsor').map((e) => ({ id: e.id, name: e.name, boothLocation: e.booth })),
    exhibitors: on.filter((e) => e.kind === 'exhibitor').map((e) => ({ id: e.id, name: e.name, boothNumber: e.booth })),
  };
}
