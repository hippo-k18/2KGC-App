import 'server-only';

import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  DEFAULT_SPONSOR_TIERS,
  EVENT_ID,
  SETTINGS_KEYS,
  WEB_EVENTS_WHO,
  addToDay,
  bannerFromDoc,
  eventDay,
  isSponsorListed,
  resolveSponsorTiers,
  sponsorEventsDocId,
  type BannerRow,
  type SponsorDoc,
  type SponsorTierDef,
} from '@kgc/shared';
import { limitId, perHourAndDay, takeAllowance } from '@kgc/scripts/src/lib/rate-limit';
import { recordError } from './errors';
import { db } from './firestore';
import { BANNER_ID, pickRegistrationBanner, tapTarget, webEventLine } from './sponsor-banner-web-core';

/**
 * The website's sponsor banner (T566, B4): one on the order confirmation,
 * counted in `sponsorEvents/{day}_web`. The web document has no person behind
 * it, so it has no per-person cap; the dashboard's roll-up counts its views
 * but no reach. Taps are capped per caller IP instead (`TAP_COUNT_PER_IP`).
 */

export interface WebBanner {
  id: string;
  sponsorId: string;
  sponsorName: string;
  imageURL: string;
  alt: string;
}

export async function readSponsorTiers(store: Firestore = db()): Promise<SponsorTierDef[]> {
  const doc = await store.collection(COLLECTIONS.settings).doc(SETTINGS_KEYS.sponsorTiers).get();
  const data = doc.data() as { eventId?: string; values?: { tiers?: unknown } } | undefined;
  if (!doc.exists || data?.eventId !== EVENT_ID) return DEFAULT_SPONSOR_TIERS;
  return resolveSponsorTiers(data.values?.tiers);
}

/**
 * Today's registration banner, or null. Never throws: a banner is an extra on
 * the page a buyer has just paid to reach.
 */
export async function registrationBanner(
  now: Date = new Date(),
  rand: number = Math.random(),
  store: Firestore = db(),
): Promise<WebBanner | null> {
  try {
    // One single-field filter, so no composite index; the event is checked here.
    const banners = await store.collection(COLLECTIONS.sponsorBanners).where('placements', 'array-contains', 'registration').get();
    const rows = banners.docs
      .map((d) => bannerFromDoc(d.id, d.data()))
      .filter((b): b is BannerRow => b !== null && b.eventId === EVENT_ID);
    if (rows.length === 0) return null;
    const [sponsors, tiers] = await Promise.all([
      store.getAll(...[...new Set(rows.map((b) => b.sponsorId))].map((id) => store.collection(COLLECTIONS.sponsors).doc(id))),
      readSponsorTiers(store),
    ]);
    const listed = new Map<string, { tier?: string; name: string }>();
    for (const s of sponsors) {
      const d = s.data() as SponsorDoc | undefined;
      if (d && d.eventId === EVENT_ID && isSponsorListed(d)) listed.set(s.id, { tier: d.tier, name: d.name });
    }
    const pick = pickRegistrationBanner(rows, eventDay(now), listed, tiers, rand);
    if (!pick) return null;
    const name = listed.get(pick.sponsorId)?.name ?? '';
    return { id: pick.id, sponsorId: pick.sponsorId, sponsorName: name, imageURL: pick.imageURL, alt: pick.alt || name };
  } catch (err) {
    await recordError('sponsorBanner.pick', err);
    return null;
  }
}

/** Add one view or tap to today's web document. Transactional, whole-map write. */
export async function countWebEvent(
  banner: Pick<BannerRow, 'id' | 'sponsorId'>,
  kind: 'impression' | 'tap',
  now: Date = new Date(),
  store: Firestore = db(),
): Promise<void> {
  const day = eventDay(now);
  const ref = store.collection(COLLECTIONS.sponsorEvents).doc(sponsorEventsDocId(day, WEB_EVENTS_WHO));
  await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const counts = (snap.data()?.counts ?? {}) as Record<string, number>;
    const next = addToDay(counts, [webEventLine(banner, kind)], false);
    tx.set(ref, { day, who: WEB_EVENTS_WHO, counts: next.counts, updatedAt: FieldValue.serverTimestamp() });
  });
}

/** Count a view and swallow any failure into the error log. */
export async function countImpressionQuietly(banner: Pick<BannerRow, 'id' | 'sponsorId'>): Promise<void> {
  try {
    await countWebEvent(banner, 'impression');
  } catch (err) {
    await recordError('sponsorBanner.impression', err);
  }
}

/**
 * Taps counted per caller IP (T595, from T576). The route has no sign-in, so
 * without this a curl loop could inflate a sponsor's tap count without limit.
 * Far above what a person tapping one banner on their order page would do.
 * Over the cap the visitor is still sent on; the tap is just not counted.
 */
export const TAP_COUNT_PER_IP = perHourAndDay(20, 60);

/** Whether this IP may add one more tap to the counts. No IP (local dev): yes. */
async function tapCountAllowed(store: Firestore, ip: string | undefined): Promise<boolean> {
  return takeAllowance(store as unknown as Parameters<typeof takeAllowance>[0], [
    { id: ip ? limitId('banner-tap', 'ip', ip) : undefined, kind: 'banner-tap-ip', caps: TAP_COUNT_PER_IP },
  ]);
}

/**
 * A tap: where to send the visitor, counting it on the way when the banner
 * is real and this IP is under its cap. Only a stored banner's own https URL
 * or its sponsor's https website; every other case is the home page.
 */
export async function resolveTap(bannerId: string, store: Firestore = db(), ip?: string): Promise<string> {
  if (!BANNER_ID.test(bannerId)) return '/';
  try {
    const snap = await store.collection(COLLECTIONS.sponsorBanners).doc(bannerId).get();
    const banner = snap.exists ? bannerFromDoc(snap.id, snap.data()) : null;
    if (!banner || banner.eventId !== EVENT_ID || !banner.placements.includes('registration')) return '/';
    let website: unknown;
    if (banner.link === 'sponsor') {
      const s = await store.collection(COLLECTIONS.sponsors).doc(banner.sponsorId).get();
      const d = s.data() as SponsorDoc | undefined;
      website = d && isSponsorListed(d) ? d.website : undefined;
    }
    try {
      if (await tapCountAllowed(store, ip)) await countWebEvent(banner, 'tap', new Date(), store);
    } catch (err) {
      await recordError('sponsorBanner.tap', err);
    }
    return tapTarget(banner, website);
  } catch (err) {
    await recordError('sponsorBanner.resolve', err);
    return '/';
  }
}
