/**
 * The one sponsor banner the website shows: on the order confirmation, the
 * `registration` placement (T566, B4). Pure, so the pick and the redirect
 * rule are tested without Firestore; `sponsor-banner-web.ts` does the reads
 * and the counting.
 */

import {
  bannerWeight,
  bannersFor,
  type BannerRow,
  type SponsorEventInput,
  type SponsorTierDef,
} from '@kgc/shared';

/** One item, chosen with probability weight / total. `rand` is in [0, 1). */
export function pickWeighted<T>(items: readonly { item: T; weight: number }[], rand: number): T | null {
  const live = items.filter((x) => x.weight > 0);
  const total = live.reduce((n, x) => n + x.weight, 0);
  if (total <= 0) return null;
  let r = Math.min(Math.max(rand, 0), 0.999999999) * total;
  for (const x of live) {
    if (r < x.weight) return x.item;
    r -= x.weight;
  }
  return live[live.length - 1].item;
}

/** Today's registration banner, weighted by its own weight or its sponsor's tier. */
export function pickRegistrationBanner(
  banners: readonly BannerRow[],
  day: string,
  sponsors: ReadonlyMap<string, { tier?: string }>,
  tiers: readonly SponsorTierDef[],
  rand: number,
): BannerRow | null {
  const live = bannersFor(banners, 'registration', day, new Set(sponsors.keys()));
  return pickWeighted(
    live.map((b) => ({ item: b, weight: bannerWeight(b, (id) => sponsors.get(id)?.tier, tiers) })),
    rand,
  );
}

/** An absolute https URL, or null. Nothing else ever leaves the site through a banner. */
export function httpsOnly(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' && u.hostname ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Where a tap goes. A `url` banner goes to its own stored https address; a
 * `sponsor` banner goes to the sponsor's website, since the site has no page
 * per sponsor. Anything missing or not https goes home. Nothing from the
 * request is ever used, so the route cannot be an open redirect.
 */
export function tapTarget(banner: Pick<BannerRow, 'link' | 'url'> | null, sponsorWebsite?: unknown): string {
  if (!banner) return '/';
  if (banner.link === 'url') return httpsOnly(banner.url) ?? '/';
  return httpsOnly(sponsorWebsite) ?? '/';
}

/** The line one view or one tap adds to `sponsorEvents/{day}_web`. */
export function webEventLine(banner: Pick<BannerRow, 'id' | 'sponsorId'>, kind: 'impression' | 'tap'): SponsorEventInput {
  return { sponsorId: banner.sponsorId, placement: 'registration', kind, bannerId: banner.id, count: 1 };
}

/** The tap link for a banner: same-site, so the count happens before the visitor leaves. */
export function bannerTapPath(bannerId: string): string {
  return `/b/${encodeURIComponent(bannerId)}`;
}

export const BANNER_ID = /^[A-Za-z0-9_-]{1,128}$/;
