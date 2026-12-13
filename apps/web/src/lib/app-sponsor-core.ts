import {
  COLLECTIONS,
  EVENT_ID,
  MIGRATE_MAX,
  addToDay,
  bannerFromDoc,
  eventDay,
  mergeSponsorList,
  normaliseEventBatch,
  parseBoothCode,
  sponsorEventsDocId,
  stampId,
  type BoothCodeDoc,
  type PassportStampDoc,
  type SponsorEventInput,
  type SponsorEventsDoc,
} from '@kgc/shared';
import { HOUR_MS, takeAllowance } from '@kgc/scripts/src/lib/rate-limit';
import type { Firestore } from 'firebase-admin/firestore';

import { DOC_ID, appCaller, fail, ok, uidLimiterId, type AppDeps, type AppResult } from './app-auth-core';

/**
 * The app's sponsor counts and the booth passport (T566), for the routes under
 * `/api/app/sponsor-events` and `/api/app/passport/*`.
 *
 * ── Counts are capped per person, per key, per day ─────────────────────────
 *
 * A banner impression is one line in a batch the app sends about every 30
 * seconds. Each signed-in person has one `sponsorEvents/{day}_{uid}` document
 * a day, and no key in it can pass `SPONSOR_EVENT_CAPS`, so a phone left on
 * the home screen, or a script, adds at most 60 impressions a banner a day.
 * The key includes the banner, so every banner and sponsor in a batch is
 * checked against the real documents first: an invented banner id would
 * otherwise be a fresh cap. The dashboard rolls these up into the report.
 *
 * ── A stamp is the code, checked here ──────────────────────────────────────
 *
 * The booth's printed QR holds a random 8-letter code. Only this website can
 * read `boothCodes`, so a stamp exists only for somebody who saw the code.
 * Wrong codes are counted against the same hourly allowance as right ones,
 * which bounds guessing at 60 an hour against about 2^39 codes.
 */

export const SPONSOR_EVENTS_LIMIT = { hour: 240 } as const;
export const STAMP_LIMIT = { hour: 60 } as const;
export const MIGRATE_LIMIT = { hour: 5 } as const;

const asBody = (raw: unknown): Record<string, unknown> =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

/**
 * Lines whose sponsor exists, and whose banner exists, belongs to that
 * sponsor and runs in that placement. Profile and document lines need only
 * the sponsor.
 */
async function realLines(db: Firestore, lines: SponsorEventInput[]): Promise<SponsorEventInput[]> {
  if (!lines.length) return [];
  const sponsorIds = [...new Set(lines.map((l) => l.sponsorId))];
  const bannerIds = [...new Set(lines.flatMap((l) => (l.bannerId ? [l.bannerId] : [])))];
  const [sponsorSnaps, bannerSnaps] = await Promise.all([
    db.getAll(...sponsorIds.map((id) => db.collection(COLLECTIONS.sponsors).doc(id))),
    bannerIds.length
      ? db.getAll(...bannerIds.map((id) => db.collection(COLLECTIONS.sponsorBanners).doc(id)))
      : Promise.resolve([]),
  ]);
  const sponsors = new Set(sponsorSnaps.filter((s) => s.exists).map((s) => s.id));
  const banners = new Map(
    bannerSnaps.flatMap((s) => {
      const b = s.exists ? bannerFromDoc(s.id, s.data()) : null;
      return b ? [[b.id, b] as const] : [];
    }),
  );
  return lines.filter((l) => {
    if (!sponsors.has(l.sponsorId)) return false;
    if (l.kind === 'profile' || l.kind === 'document') return true;
    const b = l.bannerId ? banners.get(l.bannerId) : undefined;
    return Boolean(b && b.sponsorId === l.sponsorId && l.placement !== 'profile' && b.placements.includes(l.placement));
  });
}

/** `POST /api/app/sponsor-events` `{ events: [...] }`: add a batch to today's counts. */
export async function recordSponsorEvents(deps: AppDeps, bearer: string | undefined, rawBody: unknown): Promise<AppResult> {
  const who = await appCaller(deps, bearer);
  if ('refused' in who) return who.refused;
  const { caller } = who;
  const { db, now } = deps;

  const lines = normaliseEventBatch(asBody(rawBody).events);
  if (!lines.length) return ok({ outcome: 'empty', added: 0 });

  const allowed = await takeAllowance(
    db,
    [{ id: uidLimiterId('sponsorevents', caller.uid), kind: 'app-sponsor-events', caps: [{ max: SPONSOR_EVENTS_LIMIT.hour, windowMs: HOUR_MS }] }],
    now,
  );
  if (!allowed) return fail(429, 'resource-exhausted', 'Too many updates. They will be sent later.', { outcome: 'rate-limited' });

  const real = await realLines(db, lines);
  if (!real.length) return ok({ outcome: 'ignored', added: 0 });

  const day = eventDay(now);
  const ref = db.collection(COLLECTIONS.sponsorEvents).doc(sponsorEventsDocId(day, caller.uid));
  const added = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const have = (snap.data() as Partial<SponsorEventsDoc> | undefined)?.counts ?? {};
    const next = addToDay(have, real, true);
    if (next.added === 0) return 0;
    tx.set(ref, { day, who: caller.uid, counts: next.counts, updatedAt: now });
    return next.added;
  });
  return ok({ outcome: added ? 'recorded' : 'capped', added });
}

/** `POST /api/app/passport/stamp` `{ code }`: stamp the caller's passport at the booth the code belongs to. */
export async function stampBooth(deps: AppDeps, bearer: string | undefined, rawBody: unknown): Promise<AppResult> {
  const who = await appCaller(deps, bearer);
  if ('refused' in who) return who.refused;
  const { caller } = who;
  const { db, now } = deps;

  const allowed = await takeAllowance(
    db,
    [{ id: uidLimiterId('passport', caller.uid), kind: 'app-passport-stamp', caps: [{ max: STAMP_LIMIT.hour, windowMs: HOUR_MS }] }],
    now,
  );
  if (!allowed) {
    return fail(429, 'resource-exhausted', 'You have scanned a lot of codes this hour. Try again later.', { outcome: 'rate-limited' });
  }

  const code = parseBoothCode(asBody(rawBody).code);
  if (!code) return fail(400, 'invalid-argument', 'That is not a booth code. It has 8 letters and numbers.', { outcome: 'not-a-code' });

  const codeSnap = await db.collection(COLLECTIONS.boothCodes).doc(code).get();
  const booth = codeSnap.data() as BoothCodeDoc | undefined;
  if (!booth?.boothId) {
    return fail(404, 'not-found', 'That code is not a booth in the passport. Check it with the stand.', { outcome: 'unknown' });
  }

  const ref = db.collection(COLLECTIONS.passportStamps).doc(stampId(caller.uid, booth.boothId));
  const outcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const prior = snap.data() as Partial<PassportStampDoc> | undefined;
    if (prior?.source === 'scan') return 'already' as const;
    const stamp: PassportStampDoc = {
      eventId: EVENT_ID,
      uid: caller.uid,
      boothId: booth.boothId,
      boothName: booth.boothName,
      source: 'scan',
      day: eventDay(now),
      createdAt: now,
    };
    tx.set(ref, stamp);
    return 'stamped' as const;
  });
  return ok({ outcome, boothId: booth.boothId, boothName: booth.boothName });
}

/** The booths the passport counts: every listed exhibitor, sponsor or not. */
export async function passportBoothIds(db: Firestore): Promise<Set<string>> {
  const [sponsors, listings] = await Promise.all([
    db.collection(COLLECTIONS.sponsors).get(),
    db.collection(COLLECTIONS.exhibitorListings).get(),
  ]);
  const entries = mergeSponsorList(
    sponsors.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as never),
    listings.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as never),
  );
  return new Set(entries.filter((e) => e.exhibitor).map((e) => e.id));
}

/**
 * `POST /api/app/passport/migrate` `{ boothIds }`: the stamps this phone kept
 * before booth codes, carried over as `device`. They show the attendee where
 * they have been and never count, so this cannot be used to fill a passport.
 * A stamp that already exists is left alone.
 */
export async function migrateStamps(deps: AppDeps, bearer: string | undefined, rawBody: unknown): Promise<AppResult> {
  const who = await appCaller(deps, bearer);
  if ('refused' in who) return who.refused;
  const { caller } = who;
  const { db, now } = deps;

  const raw = asBody(rawBody).boothIds;
  const ids = Array.isArray(raw)
    ? [...new Set(raw.filter((x): x is string => typeof x === 'string' && DOC_ID.test(x)))].slice(0, MIGRATE_MAX)
    : [];
  if (!ids.length) return ok({ outcome: 'empty', carried: 0 });

  const allowed = await takeAllowance(
    db,
    [{ id: uidLimiterId('passportmigrate', caller.uid), kind: 'app-passport-migrate', caps: [{ max: MIGRATE_LIMIT.hour, windowMs: HOUR_MS }] }],
    now,
  );
  if (!allowed) return fail(429, 'resource-exhausted', 'Try again later.', { outcome: 'rate-limited' });

  const booths = await passportBoothIds(db);
  const wanted = ids.filter((id) => booths.has(id));
  if (!wanted.length) return ok({ outcome: 'empty', carried: 0 });

  const names = new Map<string, string>();
  const [sponsorSnaps, listingSnaps] = await Promise.all([
    db.getAll(...wanted.map((id) => db.collection(COLLECTIONS.sponsors).doc(id))),
    db.getAll(...wanted.map((id) => db.collection(COLLECTIONS.exhibitorListings).doc(id))),
  ]);
  for (const s of [...listingSnaps, ...sponsorSnaps]) {
    const name = (s.data() as { name?: unknown } | undefined)?.name;
    if (typeof name === 'string' && name.trim()) names.set(s.id, name.trim());
  }

  let carried = 0;
  const day = eventDay(now);
  await Promise.all(
    wanted.map(async (boothId) => {
      const stamp: PassportStampDoc = {
        eventId: EVENT_ID,
        uid: caller.uid,
        boothId,
        boothName: names.get(boothId) ?? boothId,
        source: 'device',
        day,
        createdAt: now,
      };
      try {
        // `create` fails on an existing stamp, which is the point: a scan is never downgraded.
        await db.collection(COLLECTIONS.passportStamps).doc(stampId(caller.uid, boothId)).create(stamp);
        carried += 1;
      } catch (err) {
        if ((err as { code?: number }).code !== 6) throw err;
      }
    }),
  );
  return ok({ outcome: 'carried', carried });
}
