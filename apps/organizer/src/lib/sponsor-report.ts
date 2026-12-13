import 'server-only';

import { randomBytes } from 'node:crypto';
import {
  COLLECTIONS,
  REPORT_TOKEN,
  SPONSOR_REPORT_PATH,
  SUBCOLLECTIONS,
  type SponsorLeadDoc,
  type SponsorStatsDoc,
} from '@kgc/shared';
import { appendAudit } from './audit';
import { listLinks, type LinkRow } from './campaigns';
import { listSponsors, type SponsorRow } from './data';
import { db } from './firestore';
import { recordError } from './errors';
import { linksForSponsor, totalsForSponsor, unmatchedLinks } from './sponsor-report-core';
import { allSponsorStats, getSponsorStats } from './sponsor-stats';
import { publicUrl } from './webpages';

/**
 * What a sponsor gets back at the end of the conference.
 *
 * ── Counted, never estimated ─────────────────────────────────────────────────
 *
 * Whova's sponsor ROI report counts banner impressions, profile views,
 * document downloads, booth visits and lead scans. Since T566 all of them are
 * recorded: the app and the website count banner impressions and taps,
 * profile views and document opens into `sponsorEvents`; booth visits are
 * scanned passport stamps; leads are `sponsors/{id}/leads` (T563). The
 * roll-up in `sponsor-stats.ts` adds them into `sponsorStats/{id}` every 15
 * minutes, and the report reads that document.
 *
 * What stays the rule: a number nobody recorded is shown as "none recorded
 * yet", never estimated. A sponsor report with a plausible "1,240 profile
 * views" in it is a number somebody quotes in a renewal conversation.
 *
 * Tracked link clicks and purchases are read live here (they always were),
 * and the roll-up stores the same figures for the shared www report, which
 * cannot read the order book.
 */

export interface SponsorReportRow {
  id: string;
  name: string;
  tier: string;
  boothLocation?: string;
  /** Tracked links credited to them by name. See `sponsor-report-core.ts`. */
  links: LinkRow[];
  clicks: number;
  /** Purchases attributed to those links, already net of demo and cancelled. */
  orders: number;
  lastClickAt?: string;
  /**
   * Documents under `sponsors/{id}/leads`: badges their booth staff scanned in
   * the app (T563), plus any older "request info" documents on the same path.
   */
  leads: number;
  /** The roll-up, or null before the first run that touched this sponsor. */
  stats: SponsorStatsDoc | null;
}

/**
 * How many leads each sponsor holds.
 *
 * One subcollection read per sponsor, which is affordable at eighteen sponsors
 * and would not be at a thousand — the same trade `listConsentForms` makes, and
 * for the same reason: a denormalised counter needs a trigger, and triggers
 * need a plan this project is not on.
 */
async function leadCounts(sponsorIds: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();

  await Promise.all(
    sponsorIds.map(async (id) => {
      try {
        const snap = await db()
          .collection(COLLECTIONS.sponsors)
          .doc(id)
          .collection(SUBCOLLECTIONS.leads)
          .get();
        // Read as documents rather than trusting a field: the count is the
        // subcollection, and there is no counter to disagree with it.
        const rows = snap.docs.map((d) => d.data() as SponsorLeadDoc);
        if (rows.length > 0) counts.set(id, rows.length);
      } catch (err) {
        recordError(`sponsorReport.leads:${id}`, err);
      }
    }),
  );

  return counts;
}

/** Every sponsor, with their recorded numbers. Sorted by clicks, then by name. */
export async function sponsorReports(): Promise<SponsorReportRow[]> {
  const [sponsors, links, stats] = await Promise.all([
    listSponsors(),
    listLinks(),
    allSponsorStats().catch((err) => {
      recordError('sponsorReport.stats', err);
      return new Map<string, SponsorStatsDoc>();
    }),
  ]);
  const leads = await leadCounts(sponsors.map((s) => s.id));

  return sponsors
    .map((s) => toRow(s, links, leads.get(s.id) ?? 0, stats.get(s.id) ?? null))
    .sort((a, b) => b.clicks - a.clicks || a.name.localeCompare(b.name));
}

/** One sponsor's report, for the per-sponsor view. */
export async function sponsorReport(sponsorId: string): Promise<SponsorReportRow | null> {
  const [sponsors, links] = await Promise.all([listSponsors(), listLinks()]);
  const sponsor = sponsors.find((s) => s.id === sponsorId);
  if (!sponsor) return null;

  const [leads, stats] = await Promise.all([
    leadCounts([sponsor.id]),
    getSponsorStats(sponsor.id).catch((err) => {
      recordError('sponsorReport.stats', err);
      return null;
    }),
  ]);
  return toRow(sponsor, links, leads.get(sponsor.id) ?? 0, stats);
}

function toRow(sponsor: SponsorRow, links: LinkRow[], leads: number, stats: SponsorStatsDoc | null): SponsorReportRow {
  const mine = linksForSponsor(sponsor, links);
  const totals = totalsForSponsor(mine);
  return {
    id: sponsor.id,
    name: sponsor.name,
    tier: sponsor.tier,
    boothLocation: sponsor.boothLocation,
    links: mine,
    clicks: totals.clicks,
    orders: totals.orders,
    lastClickAt: totals.lastClickAt,
    leads,
    stats,
  };
}

/**
 * Tracked links whose owner is not a sponsor.
 *
 * Offered to the screen so an organizer who cannot find their link on a
 * sponsor's report can see where it went instead — nearly always a speaker
 * referral, occasionally a name spelled two ways.
 */
export async function linksWithoutASponsor(): Promise<LinkRow[]> {
  const [sponsors, links] = await Promise.all([listSponsors(), listLinks()]);
  return unmatchedLinks(sponsors, links);
}

// ---------------------------------------------------------------------------
// The shareable link (T566)
// ---------------------------------------------------------------------------

/**
 * `sponsorReportLinks/{token}`: anybody holding the link sees that one
 * sponsor's report on the website, and nothing else. One per sponsor; making
 * a new one replaces the old, and turning it off deletes it.
 */

export interface ShareLink {
  token: string;
  url: string;
  createdAt?: string;
  createdBy?: string;
}

const linksCol = () => db().collection(COLLECTIONS.sponsorReportLinks);

export async function getShareLink(sponsorId: string): Promise<ShareLink | null> {
  const snap = await linksCol().where('sponsorId', '==', sponsorId).limit(1).get();
  const d = snap.docs[0];
  if (!d) return null;
  const created = d.get('createdAt');
  return {
    token: d.id,
    url: publicUrl(`${SPONSOR_REPORT_PATH}/${d.id}`),
    createdAt: created?.toDate ? (created.toDate() as Date).toISOString() : undefined,
    createdBy: typeof d.get('createdBy') === 'string' ? d.get('createdBy') : undefined,
  };
}

/** 24 random bytes in base64url: 32 characters, which `REPORT_TOKEN` accepts. */
export function newReportToken(): string {
  const token = randomBytes(24).toString('base64url');
  if (!REPORT_TOKEN.test(token)) throw new Error('A report token came out in the wrong shape.');
  return token;
}

async function deleteLinksFor(sponsorId: string): Promise<number> {
  const snap = await linksCol().where('sponsorId', '==', sponsorId).get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
  return snap.size;
}

export async function createShareLink(actor: string, sponsorId: string, sponsorName: string): Promise<ShareLink> {
  const replaced = await deleteLinksFor(sponsorId);
  const token = newReportToken();
  const createdAt = new Date();
  await linksCol().doc(token).create({ sponsorId, createdAt, createdBy: actor });
  await appendAudit({
    actor,
    action: 'sponsorReport.share',
    targetPath: `${COLLECTIONS.sponsors}/${sponsorId}`,
    targetId: sponsorId,
    subject: sponsorName,
    before: { shared: replaced > 0 },
    after: { shared: true },
  });
  return { token, url: publicUrl(`${SPONSOR_REPORT_PATH}/${token}`), createdAt: createdAt.toISOString(), createdBy: actor };
}

export async function deleteShareLink(actor: string, sponsorId: string, sponsorName: string): Promise<boolean> {
  const removed = await deleteLinksFor(sponsorId);
  if (removed > 0) {
    await appendAudit({
      actor,
      action: 'sponsorReport.unshare',
      targetPath: `${COLLECTIONS.sponsors}/${sponsorId}`,
      targetId: sponsorId,
      subject: sponsorName,
      before: { shared: true },
      after: { shared: false },
    });
  }
  return removed > 0;
}
