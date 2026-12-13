/**
 * The sponsor ROI report page, as text (T566, B4). Pure, so it is tested
 * without Firestore: `sponsor-report.ts` reads the documents, this decides
 * what each line says, and the page only lays it out.
 *
 * The rule throughout: a number nobody recorded is "None recorded yet", not
 * a 0 that reads as a measured result. Once anything is counted for a line,
 * its zeros are real and print as 0.
 */

import {
  BANNER_PLACEMENT_LABEL,
  TIME_ZONE,
  percent,
  roiTotals,
  type SponsorStatsDoc,
} from '@kgc/shared';

export const NONE_YET = 'None recorded yet';

export interface ReportTile {
  label: string;
  value: string;
  sub?: string;
}

export interface ReportView {
  /** False when the roll-up has never run for this sponsor. */
  hasStats: boolean;
  updated: string | null;
  tiles: ReportTile[];
  placements: { label: string; impressions: string; taps: string; tapRate: string; viewers: string }[];
  days: { label: string; impressions: string; taps: string; profileViews: string; boothVisits: string }[];
  other: ReportTile[];
}

const NUM = new Intl.NumberFormat('en-US');

export function count(n: number): string {
  return NUM.format(Math.round(n));
}

/** "Tue, May 4, 2027" for an event day key. Noon UTC so no zone moves the date. */
export function dayLabel(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)));
}

/** "May 4, 2027, 9:05 AM EDT" in the conference's zone, or null for a bad value. */
export function updatedLabel(iso: unknown, timeZone: string = TIME_ZONE): string | null {
  if (typeof iso !== 'string' || !iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(d);
}

function orNone(n: number, recorded: boolean): string {
  return recorded ? count(n) : NONE_YET;
}

export function reportView(stats: Partial<SponsorStatsDoc> | null | undefined, timeZone: string = TIME_ZONE): ReportView {
  const t = roiTotals(stats);
  const hasStats = Boolean(stats);
  const bannersSeen = t.impressions > 0 || t.taps > 0;
  const leads = t.leads;

  const tiles: ReportTile[] = [
    {
      label: 'Banner impressions',
      value: orNone(t.impressions, bannersSeen),
      ...(bannersSeen && t.dailyViewers > 0 ? { sub: `${count(t.dailyViewers)} people reached, summed by day` } : {}),
    },
    {
      label: 'Banner taps',
      value: orNone(t.taps, bannersSeen),
      ...(bannersSeen ? { sub: `${percent(t.tapRate, t.impressions)} tap rate` } : {}),
    },
    {
      label: 'Profile views',
      value: orNone(t.profileViews, t.profileViews > 0),
      ...(t.profileViewers > 0 ? { sub: `${count(t.profileViewers)} people, summed by day` } : {}),
    },
    {
      label: 'Booth visits',
      value: orNone(t.boothVisits, t.boothVisits > 0),
      ...(t.boothVisits > 0 ? { sub: 'different attendees who scanned the booth code' } : {}),
    },
    {
      label: 'Leads',
      value: orNone(leads.total, leads.total > 0),
      ...(leads.total > 0 ? { sub: `${count(leads.hot)} hot, ${count(leads.warm)} warm, ${count(leads.cold)} cold` } : {}),
    },
  ];

  const placements = t.byPlacement.map((p) => ({
    label: BANNER_PLACEMENT_LABEL[p.placement],
    impressions: count(p.impressions),
    taps: count(p.taps),
    tapRate: percent(p.impressions > 0 ? p.taps / p.impressions : 0, p.impressions),
    // The website counts no people, only views, so a web-only line has no reach.
    viewers: p.viewers > 0 ? count(p.viewers) : '–',
  }));

  const days = t.byDay
    .filter((d) => d.impressions || d.taps || d.profileViews || d.boothVisits)
    .map((d) => ({
      label: dayLabel(d.day),
      impressions: count(d.impressions),
      taps: count(d.taps),
      profileViews: count(d.profileViews),
      boothVisits: count(d.boothVisits),
    }));

  const links = t.links;
  const other: ReportTile[] = [
    { label: 'Documents opened', value: orNone(t.documentOpens, t.documentOpens > 0) },
    {
      label: 'Tracked link clicks',
      value: links.count > 0 ? count(links.clicks) : 'No tracked links',
      ...(links.count > 0 ? { sub: `${count(links.count)} ${links.count === 1 ? 'link' : 'links'}` } : {}),
    },
    {
      label: 'Tickets bought through those links',
      value: links.count > 0 ? count(links.orders) : 'No tracked links',
    },
  ];

  return { hasStats, updated: updatedLabel(stats?.rolledUpAt, timeZone), tiles, placements, days, other };
}
