import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  REPORT_TOKEN,
  servableLogoURL,
  tierName,
  type SponsorDoc,
  type SponsorReportLinkDoc,
  type SponsorStatsDoc,
} from '@kgc/shared';
import { db } from './firestore';
import { readSponsorTiers } from './sponsor-banner-web';

/**
 * `/sponsor-report/{token}` (T566, B4). The token is the capability: it names
 * one sponsor, and the page shows that sponsor's numbers and nothing else.
 * Revoking on the dashboard deletes the link document, and the page 404s on
 * the next load.
 */

export interface SponsorReportData {
  sponsor: { id: string; name: string; tier: string; logoURL?: string; booth?: string };
  stats: Partial<SponsorStatsDoc> | null;
}

/** Null for a malformed, unknown or revoked token, or a sponsor that no longer exists. */
export async function loadSponsorReport(token: string, store: Firestore = db()): Promise<SponsorReportData | null> {
  if (!REPORT_TOKEN.test(token)) return null;
  const link = await store.collection(COLLECTIONS.sponsorReportLinks).doc(token).get();
  const sponsorId = (link.data() as Partial<SponsorReportLinkDoc> | undefined)?.sponsorId;
  if (!link.exists || typeof sponsorId !== 'string' || !sponsorId) return null;

  const [sponsorSnap, listingSnap, statsSnap, tiers] = await Promise.all([
    store.collection(COLLECTIONS.sponsors).doc(sponsorId).get(),
    store.collection(COLLECTIONS.exhibitorListings).doc(sponsorId).get(),
    store.collection(COLLECTIONS.sponsorStats).doc(sponsorId).get(),
    readSponsorTiers(store),
  ]);
  const s = sponsorSnap.data() as SponsorDoc | undefined;
  if (!s) return null;
  return {
    sponsor: {
      id: sponsorId,
      name: s.name,
      tier: s.tier ? tierName(tiers, s.tier) : '',
      logoURL: servableLogoURL(s.logoURL),
      booth: s.boothLocation?.trim() || (listingSnap.data()?.boothNumber as string | undefined) || undefined,
    },
    stats: statsSnap.exists ? (statsSnap.data() as Partial<SponsorStatsDoc>) : null,
  };
}
