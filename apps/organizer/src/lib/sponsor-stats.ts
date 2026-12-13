import 'server-only';

import { FieldPath, type DocumentReference } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  EVENT_ID,
  LEAD_RATINGS,
  SUBCOLLECTIONS,
  eventDay,
  rollupDay,
  type SponsorDay,
  type SponsorEventsDoc,
  type SponsorStatsDoc,
} from '@kgc/shared';
import { db } from './firestore';
import { eventBasics } from './event';
import {
  RUN_LOCK_MS,
  SPONSOR_STATS_RUN_KEY,
  daysBetween,
  eventsCutoff,
  linkStatsFor,
  lockHeld,
  mergeDays,
  mergeVisitDays,
  ordersByCode,
  touchedDays,
  worthWriting,
  zeroLeads,
  type OrderLike,
  type SponsorStatsRunDoc,
} from './sponsor-stats-core';

/**
 * The sponsor roll-up (T566, B4): `sponsorEvents` + passport stamps + leads +
 * tracked links → one `sponsorStats/{sponsorId}` per sponsor, which the
 * Sponsor Manager report and the shared www report read.
 *
 * Run every 15 minutes by `kgc-sponsor-stats-cron.timer` through
 * `/api/cron/sponsor-stats`, and by "Refresh now" on the report.
 *
 * ── What one run reads, at ~1,000 attendees and ~30 booths ─────────────────
 *
 * - `sponsorEvents` updated since the last run, for their `day` only; then
 *   every document of each of those days (at most one per person), because
 *   "people reached" is a count of documents and cannot be added up from a
 *   difference. Usually one day, so about 1,000 reads.
 * - One `count()` of the event's scanned stamps. When it has not moved since
 *   the last run nothing booth-shaped is recounted. When it has, one `count()`
 *   per booth, and a per-day `count()` only for the booths whose total moved.
 *   Stamps are one document per person per booth, so a count is distinct
 *   visitors. Never the 30,000 stamp documents themselves.
 * - Four `count()`s per sponsor for leads (total, hot, warm, cold).
 * - Tracked links (a handful), and only the orders that carry one of the
 *   sponsors' link codes.
 *
 * Each `count()` bills one read per 1,000 entries, so that is well under 2,000
 * reads a run on a show day and about 150 on a quiet one.
 */

export interface RollupResult {
  ok: boolean;
  /** A run already held the lock. Nothing was read or written. */
  busy?: boolean;
  full: boolean;
  days: string[];
  eventDocs: number;
  sponsorsWritten: number;
  rolledUpAt: string;
}

const runRef = () => db().collection(COLLECTIONS.settings).doc(SPONSOR_STATS_RUN_KEY);

function asDate(v: unknown): Date | undefined {
  if (v instanceof Date) return v;
  if (v && typeof (v as { toDate?: unknown }).toDate === 'function') return (v as { toDate(): Date }).toDate();
  return undefined;
}

function readMarker(d: Record<string, unknown> | undefined): SponsorStatsRunDoc {
  if (!d) return {};
  return {
    lastRunAt: asDate(d.lastRunAt),
    scanStamps: typeof d.scanStamps === 'number' ? d.scanStamps : undefined,
    lockedUntil: asDate(d.lockedUntil),
  };
}

/** Takes the lock, or says somebody else has it. */
async function claim(now: Date): Promise<SponsorStatsRunDoc | null> {
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(runRef());
    const marker = readMarker(snap.data());
    if (lockHeld(marker, now)) return null;
    tx.set(runRef(), { lockedUntil: new Date(now.getTime() + RUN_LOCK_MS) }, { merge: true });
    return marker;
  });
}

async function count(q: FirebaseFirestore.Query): Promise<number> {
  return (await q.count().get()).data().count;
}

/** Every event document of each day, rolled up. */
async function rollDays(days: readonly string[]): Promise<{ byDay: Map<string, Map<string, SponsorDay>>; docs: number }> {
  const byDay = new Map<string, Map<string, SponsorDay>>();
  let docs = 0;
  for (const day of days) {
    const snap = await db()
      .collection(COLLECTIONS.sponsorEvents)
      .where('day', '==', day)
      .select('who', 'counts')
      .get();
    docs += snap.size;
    byDay.set(day, rollupDay(snap.docs.map((d) => d.data() as Pick<SponsorEventsDoc, 'who' | 'counts'>)));
  }
  return { byDay, docs };
}

/** Which days to redo: every day for a full run, otherwise those with an event document updated since the cutoff. */
async function daysToRedo(full: boolean, since: Date | undefined): Promise<string[]> {
  const col = db().collection(COLLECTIONS.sponsorEvents);
  const snap = full || !since ? await col.select('day').get() : await col.where('updatedAt', '>', since).select('day').get();
  return touchedDays(snap.docs.map((d) => d.data()));
}

const stampsOf = () =>
  db().collection(COLLECTIONS.passportStamps).where('eventId', '==', EVENT_ID).where('source', '==', 'scan');

/** Leads by rating, as four counts. */
async function leadCounts(sponsorId: string): Promise<SponsorStatsDoc['leads']> {
  const leads = db().collection(COLLECTIONS.sponsors).doc(sponsorId).collection(SUBCOLLECTIONS.leads);
  const [total, ...rated] = await Promise.all([
    count(leads),
    ...LEAD_RATINGS.map((r) => count(leads.where('rating', '==', r))),
  ]);
  const out = zeroLeads();
  out.total = total;
  LEAD_RATINGS.forEach((r, i) => (out[r] = rated[i]));
  return out;
}

/** Tracked links, and purchases for the codes a sponsor could own. */
async function linkData(sponsors: { id: string; name: string }[]) {
  const snap = await db().collection(COLLECTIONS.campaignLinks).where('eventId', '==', EVENT_ID).get();
  const links = snap.docs.map((d) => {
    const l = d.data() as { code?: string; label?: string; owner?: string; clicks?: number; lastClickedAt?: unknown };
    return {
      code: l.code || d.id,
      label: l.label ?? '',
      owner: l.owner ?? '',
      clicks: typeof l.clicks === 'number' ? l.clicks : 0,
    };
  });
  const names = new Set(sponsors.map((s) => s.name.trim().toLowerCase()).filter(Boolean));
  const codes = links.filter((l) => names.has(l.owner.trim().toLowerCase())).map((l) => l.code);
  const orders: OrderLike[] = [];
  for (let i = 0; i < codes.length; i += 30) {
    const chunk = codes.slice(i, i + 30);
    const o = await db().collection(COLLECTIONS.orders).where('campaignCode', 'in', chunk).get();
    for (const d of o.docs) {
      const x = d.data() as OrderLike & { eventId?: string };
      if (x.eventId === EVENT_ID) orders.push(x);
    }
  }
  return { links, orders: ordersByCode(orders) };
}

/** In groups, so 30 sponsors are not 150 requests at once. */
async function inGroups<T, R>(items: readonly T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

/**
 * One run. `full` redoes every day and every booth; the first run ever is
 * full too. Returns `busy` without touching anything when another run holds
 * the lock.
 */
export async function runSponsorRollup({ now = new Date(), full = false }: { now?: Date; full?: boolean } = {}): Promise<RollupResult> {
  const rolledUpAt = now.toISOString();
  const marker = await claim(now);
  if (!marker) return { ok: false, busy: true, full, days: [], eventDocs: 0, sponsorsWritten: 0, rolledUpAt };

  try {
    const isFull = full || !marker.lastRunAt;
    const days = await daysToRedo(isFull, marker.lastRunAt ? eventsCutoff(marker.lastRunAt) : undefined);
    const { byDay, docs } = await rollDays(days);

    // Every sponsor, archived ones included: their report is still read.
    const sponsorSnap = await db().collection(COLLECTIONS.sponsors).where('eventId', '==', EVENT_ID).select('name').get();
    const sponsors = sponsorSnap.docs.map((d) => ({ id: d.id, name: String(d.get('name') ?? '') }));

    const refs = sponsors.map((s) => db().collection(COLLECTIONS.sponsorStats).doc(s.id));
    const prevSnaps = refs.length ? await db().getAll(...refs) : [];
    const previous = new Map<string, Partial<SponsorStatsDoc>>();
    prevSnaps.forEach((s) => s.exists && previous.set(s.id, s.data() as Partial<SponsorStatsDoc>));

    // Booth visits: skip everything when the event's scanned total has not moved.
    const scanStamps = await count(stampsOf());
    const recountBooths = isFull || scanStamps !== marker.scanStamps;
    let visitDays: string[] = [];
    if (recountBooths) {
      const basics = await eventBasics();
      visitDays = [...new Set([...daysBetween(basics.startDate, basics.endDate), eventDay(now, basics.timeZone)])];
    }

    const { links, orders } = await linkData(sponsors);

    const built = await inGroups(sponsors, 8, async (s) => {
      const prev = previous.get(s.id);
      let boothVisits = prev?.boothVisits ?? 0;
      let boothVisitsByDay = prev?.boothVisitsByDay ?? {};
      if (recountBooths) {
        const mine = stampsOf().where('boothId', '==', s.id);
        const total = await count(mine);
        if (isFull || total !== boothVisits) {
          const knownDays = [...new Set([...visitDays, ...Object.keys(boothVisitsByDay)])];
          const perDay = await Promise.all(knownDays.map(async (d) => [d, total ? await count(mine.where('day', '==', d)) : 0] as const));
          boothVisitsByDay = mergeVisitDays(isFull ? {} : boothVisitsByDay, new Map(perDay));
        }
        boothVisits = total;
      }
      const fresh = new Map<string, SponsorDay>();
      for (const [day, perSponsor] of byDay) {
        const d = perSponsor.get(s.id);
        if (d) fresh.set(day, d);
      }
      const doc: SponsorStatsDoc = {
        sponsorId: s.id,
        days: mergeDays(prev?.days, days, fresh, isFull),
        boothVisits,
        boothVisitsByDay,
        leads: await leadCounts(s.id),
        links: linkStatsFor(s, links, orders),
        rolledUpAt,
      };
      return { ref: db().collection(COLLECTIONS.sponsorStats).doc(s.id), doc, existed: previous.has(s.id) };
    });

    // A whole-document `set`, not a merge: `days` is replaced exactly as
    // computed (AGENTS.md gotcha 9), and the lock keeps a second run out.
    const writes = built.filter((b) => worthWriting(b.doc, b.existed));
    for (let i = 0; i < writes.length; i += 400) {
      const batch = db().batch();
      for (const w of writes.slice(i, i + 400)) batch.set(w.ref as DocumentReference, w.doc);
      await batch.commit();
    }

    const result: RollupResult = { ok: true, full: isFull, days, eventDocs: docs, sponsorsWritten: writes.length, rolledUpAt };
    await runRef().set({
      lastRunAt: now,
      scanStamps,
      lastResult: { full: isFull, days, eventDocs: docs, sponsorsWritten: writes.length, at: rolledUpAt },
    });
    return result;
  } catch (err) {
    // Free the lock so the next run is not kept waiting five minutes.
    await runRef().update(new FieldPath('lockedUntil'), null).catch(() => undefined);
    throw err;
  }
}

/** One sponsor's stored numbers, or null before the first roll-up that touched them. */
export async function getSponsorStats(sponsorId: string): Promise<SponsorStatsDoc | null> {
  const snap = await db().collection(COLLECTIONS.sponsorStats).doc(sponsorId).get();
  return snap.exists ? (snap.data() as SponsorStatsDoc) : null;
}

/** Every sponsor's stored numbers, by sponsor id. */
export async function allSponsorStats(): Promise<Map<string, SponsorStatsDoc>> {
  const snap = await db().collection(COLLECTIONS.sponsorStats).get();
  return new Map(snap.docs.map((d) => [d.id, d.data() as SponsorStatsDoc]));
}
