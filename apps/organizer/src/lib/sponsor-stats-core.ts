/**
 * The arithmetic behind the sponsor roll-up (T566, B4), split from
 * `sponsor-stats.ts` because that file is `server-only` and Vitest cannot load
 * it. Everything here is pure: no Firestore, no clock.
 *
 * The roll-up itself (`rollupDay`, `SponsorStatsDoc`) is in `@kgc/shared`
 * `sponsor-roi.ts`, which the website and the app import too. This file holds
 * only what the dashboard's runner decides: which days to redo, which sponsors
 * get a document, and how the new document replaces the old one.
 */

import {
  type SponsorDay,
  type SponsorStatsDoc,
  cleanDay,
} from '@kgc/shared';
import { linksForSponsor, totalsForSponsor, type SponsorLike, type TrackedLink } from './sponsor-report-core';

/**
 * `settings/sponsorStatsRun`: when the last run started and the lock that stops
 * two runs overlapping.
 *
 * In `settings` because the collection is server-written already, and
 * `firestore.rules` reads a settings document only when its key is named in
 * the rule (`logistics`, `appJoinCode`, `appAccess`, `branding`, `event`,
 * `sponsorTiers`, `appContent`). A key that is not named is unreadable to
 * every client, and a `list` of `/settings` is denied outright. Not in
 * `sponsorStats`, where any id is a sponsor id to the report.
 */
export const SPONSOR_STATS_RUN_KEY = 'sponsorStatsRun';

export interface SponsorStatsRunDoc {
  /** When the last finished run started. The next run reads events updated after it. */
  lastRunAt?: Date;
  /** How many scanned stamps the event had then. Unchanged means no booth visit changed. */
  scanStamps?: number;
  /** Set while a run holds the lock. A crashed run frees it when this passes. */
  lockedUntil?: Date;
  lastResult?: Record<string, unknown>;
}

/** How long a run may hold the lock. The timer fires every 15 minutes. */
export const RUN_LOCK_MS = 5 * 60_000;

/**
 * Read events updated a little before the last run started, not exactly
 * after it: the website and the dashboard each stamp with their own clock,
 * and redoing a day costs a few reads while missing one costs a sponsor's
 * numbers.
 */
export const RUN_OVERLAP_MS = 2 * 60_000;

export function eventsCutoff(lastRunAt: Date): Date {
  return new Date(lastRunAt.getTime() - RUN_OVERLAP_MS);
}

export function lockHeld(marker: Pick<SponsorStatsRunDoc, 'lockedUntil'> | undefined, now: Date): boolean {
  return Boolean(marker?.lockedUntil && marker.lockedUntil.getTime() > now.getTime());
}

/** The distinct valid days among some event documents, sorted. */
export function touchedDays(docs: readonly { day?: unknown }[]): string[] {
  const out = new Set<string>();
  for (const d of docs) {
    const day = cleanDay(d.day);
    if (day) out.add(day);
  }
  return [...out].sort();
}

/** Every day from `start` to `end` inclusive (`YYYY-MM-DD`), at most `max` of them. */
export function daysBetween(start: string, end: string, max = 31): string[] {
  const a = cleanDay(start);
  const b = cleanDay(end);
  if (!a || !b || a > b) return [];
  const out: string[] = [];
  const at = new Date(`${a}T00:00:00Z`);
  while (out.length < max) {
    const day = at.toISOString().slice(0, 10);
    if (day > b) break;
    out.push(day);
    at.setUTCDate(at.getUTCDate() + 1);
  }
  return out;
}

/** True when a day holds nothing worth keeping. */
export function isEmptyDay(d: SponsorDay | undefined): boolean {
  if (!d) return true;
  if (d.profileViews || d.profileViewers || d.documentOpens) return false;
  return Object.values(d.placements ?? {}).every((p) => !p || (!p.impressions && !p.taps && !p.viewers));
}

/**
 * A sponsor's new `days` map.
 *
 * Each redone day is replaced whole, never merged key by key: a placement
 * that had impressions in the last run and has none now (an event document
 * deleted with its person) must drop out. Days not redone are kept as they
 * were. `full` starts from nothing.
 */
export function mergeDays(
  previous: Record<string, SponsorDay> | undefined,
  redone: readonly string[],
  fresh: ReadonlyMap<string, SponsorDay>,
  full: boolean,
): Record<string, SponsorDay> {
  const out: Record<string, SponsorDay> = full ? {} : { ...(previous ?? {}) };
  for (const day of redone) {
    const d = fresh.get(day);
    if (isEmptyDay(d)) delete out[day];
    else out[day] = d!;
  }
  return out;
}

export type LeadCounts = SponsorStatsDoc['leads'];

export function zeroLeads(): LeadCounts {
  return { total: 0, hot: 0, warm: 0, cold: 0 };
}

export interface OrderLike {
  campaignCode?: string;
  channel?: string;
  status?: string;
}

/**
 * Purchases per tracked-link code. Demo and cancelled orders are left out,
 * as `listLinks()` leaves them out on Link Tracking, so both screens agree.
 */
export function ordersByCode(orders: readonly OrderLike[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const o of orders) {
    if (!o.campaignCode || o.channel === 'demo' || o.status === 'cancelled') continue;
    out.set(o.campaignCode, (out.get(o.campaignCode) ?? 0) + 1);
  }
  return out;
}

/** A sponsor's tracked links, matched by owner name as the report matches them. */
export function linkStatsFor(
  sponsor: SponsorLike,
  links: readonly Omit<TrackedLink, 'orders'>[],
  orders: ReadonlyMap<string, number>,
): SponsorStatsDoc['links'] {
  const mine = linksForSponsor(
    sponsor,
    links.map((l) => ({ ...l, orders: orders.get(l.code) ?? 0 })),
  );
  const t = totalsForSponsor(mine);
  return { clicks: t.clicks, orders: t.orders, count: mine.length };
}

/**
 * Whether a sponsor gets a stats document this run: once anything has been
 * recorded for them, or when they already have one (so zeros overwrite a
 * figure that is no longer true). A sponsor with nothing at all gets no
 * document, and the report says "none recorded yet".
 */
export function worthWriting(doc: SponsorStatsDoc, existed: boolean): boolean {
  return (
    existed ||
    Object.keys(doc.days).length > 0 ||
    doc.boothVisits > 0 ||
    doc.leads.total > 0 ||
    doc.links.count > 0
  );
}

/**
 * Booth visits per day, kept from the last run for days not recounted. A day
 * that drops to zero drops out of the map.
 */
export function mergeVisitDays(
  previous: Record<string, number> | undefined,
  counted: ReadonlyMap<string, number>,
): Record<string, number> {
  const out: Record<string, number> = { ...(previous ?? {}) };
  for (const [day, n] of counted) {
    if (n > 0) out[day] = n;
    else delete out[day];
  }
  return out;
}
