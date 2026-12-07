import 'server-only';

import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  DOOR_CHECK_IN_LIST_ID,
  EVENT_ID,
  ticketLabel,
  SUBCOLLECTIONS,
  TIME_ZONE,
  type CheckInDoc,
  type CheckInListDoc,
  type CheckInStationDoc,
  type RegistrationDoc,
  type ScanEventDoc,
  type SessionDoc,
} from '@kgc/shared';
import {
  DAY_PATTERN,
  dayListId,
  eventDayOf,
  ensureScopedList,
  SCOPE_GRACE_MINUTES,
  sessionListId,
} from './checkin-core';
import { recordError } from './errors';
import { db } from './firestore';

/**
 * Reads and shared vocabulary for Attendees → Attendee Check-in.
 *
 * Everything here runs on the server with the Admin SDK. The rows it returns
 * are plain objects — no `Timestamp`, no class instances — because the scanner
 * is a client component and anything crossing that boundary has to serialise.
 *
 * Two rules govern every query below and neither is negotiable:
 *
 *  1. **Never look up a registration by uid.** Only `qrSecret` and `claimCode`
 *     are scannable. A uid in a badge QR would let anyone who photographs a
 *     badge across a room learn an identity, which is exactly why
 *     `RegistrationDoc.qrSecret` exists and says so in its comment.
 *
 *  2. **No query that needs a composite index.** `where('eventId', '==', …)`
 *     alone is served by Firestore's automatic single-field index; the moment
 *     an `orderBy` on a second field joins it, it needs an entry in
 *     `firestore.indexes.json` that this repo does not declare and that the
 *     console is not allowed to add. The emulator does not enforce indexes, so
 *     such a query passes locally and fails with `failed-precondition` in
 *     production. AGENTS.md records that bug shipping twice. Fifty-three
 *     registrations filter in memory in microseconds.
 */

/**
 * The id the door list is seeded at, so two concurrent requests cannot create two.
 *
 * Re-exported from `@kgc/shared` rather than spelled here: the attendee app's
 * badge reads its own check-in status from this same list, and a second copy of
 * the literal would drift into a badge that reports "not checked in" for
 * somebody the desk has already waved through.
 */
export const DEFAULT_LIST_ID = DOOR_CHECK_IN_LIST_ID;

export type ScanOutcome = ScanEventDoc['result'];

export interface CheckInListRow {
  id: string;
  name: string;
  kind: CheckInListDoc['kind'];
  sessionId?: string;
  /** ISO. Present on scoped lists; the window this list is the right one during. */
  opensAt?: string;
  closesAt?: string;
}

export interface RegistrationRow {
  id: string;
  name: string;
  email: string;
  ticketType?: string;
  status: RegistrationDoc['status'];
  claimed: boolean;
  /** The shared demo login (T223): listed, never counted. */
  demo?: boolean;
}

export interface CheckInRow {
  registrationId: string;
  name: string;
  email: string;
  ticketType?: string;
  checkedInAt: string | null;
  stationId: string;
  stationLabel: string;
}

export interface ScanEventRow {
  id: string;
  deviceId: string;
  clientScanId: string;
  /** Truncated — the whole point of `qrSecret` is that it is not shoulder-readable. */
  code: string;
  listId: string;
  result: ScanOutcome;
  scannedAt: string | null;
}

function iso(t: unknown): string | null {
  const v = t as { toDate?: () => Date } | undefined;
  return v?.toDate ? v.toDate().toISOString() : null;
}

/** Show enough of a secret to match it against a screen, never enough to reuse it. */
export function maskCode(code: string): string {
  if (code.length <= 8) return code;
  return `${code.slice(0, 4)}…${code.slice(-4)}`;
}

/**
 * Every check-in list for the event, door list first.
 *
 * Seeds `checkInLists/event-door` when the collection is empty, because the
 * screen is useless without a list and asking an organizer to create one before
 * they can scan anything is a step that only ever happens at 08:55 on day one.
 * The id is fixed rather than generated so that two browser tabs racing this
 * produce one list, not two: the second `create()` fails with `already-exists`
 * and is swallowed.
 */
export async function listCheckInLists(): Promise<CheckInListRow[]> {
  const col = db().collection(COLLECTIONS.checkInLists);
  let snap = await col.where('eventId', '==', EVENT_ID).get();

  if (snap.empty) {
    const now = FieldValue.serverTimestamp();
    try {
      await col.doc(DEFAULT_LIST_ID).create({
        eventId: EVENT_ID,
        name: 'KGC 2027: Main Door',
        kind: 'event',
        createdAt: now,
        updatedAt: now,
      });
    } catch {
      // Another request seeded it first. That is the desired outcome.
    }
    snap = await col.where('eventId', '==', EVENT_ID).get();
  }

  return snap.docs
    .map((d) => {
      const l = d.data() as CheckInListDoc;
      return {
        id: d.id,
        // Lists made before September 2026 were named "KGC 2027 — Main Door".
        // Rewritten here, once, so every screen that names a list agrees.
        name: l.name.replace(' — ', ': '),
        kind: l.kind,
        sessionId: l.sessionId,
        opensAt: iso(l.opensAt) ?? undefined,
        closesAt: iso(l.closesAt) ?? undefined,
      };
    })
    .sort(
      (a, b) =>
        // The seeded door first, then any other event-scope list, then the
        // rest by name. The page pins the same order for its default
        // selection, and both exist so that adding "Day 2 door" cannot quietly
        // move the main entrance out from under the person standing at it.
        Number(b.id === DEFAULT_LIST_ID) - Number(a.id === DEFAULT_LIST_ID) ||
        Number(b.kind === 'event') - Number(a.kind === 'event') ||
        a.name.localeCompare(b.name),
    );
}

/**
 * Every registration for the event.
 *
 * One query, no index, and the caller uses it for three things at once: the
 * denominator of the live count, the in-memory code match, and the name shown
 * beside each check-in. At 53 documents that is cheaper than three queries.
 */
export async function listRegistrations(): Promise<
  { row: RegistrationRow; qrSecret: string; claimCode?: string }[]
> {
  const snap = await db()
    .collection(COLLECTIONS.registrations)
    .where('eventId', '==', EVENT_ID)
    .get();

  return snap.docs.map((d) => {
    const r = d.data() as RegistrationDoc;
    return {
      row: {
        id: d.id,
        name: r.name ?? r.email,
        email: r.email,
        // The whole badge, "Main Conference + Workshops", so the desk and the
        // scanner say everything the person holds.
        ticketType: ticketLabel(r) || undefined,
        status: r.status,
        claimed: Boolean(r.claimedByUid),
        ...(r.demo === true ? { demo: true } : {}),
      },
      qrSecret: r.qrSecret,
      claimCode: r.claimCode,
    };
  });
}

/**
 * The names of the tickets that are extras (Workshops). A badge whose ticket
 * is one of them, with nothing beside it, is a Workshops-only badge
 * (2026-10-07): the scanner tells the desk so they can send the person to the
 * workshops rather than the main conference.
 */
export async function extraTicketNames(): Promise<Set<string>> {
  const snap = await db().collection(COLLECTIONS.ticketTypes).where('eventId', '==', EVENT_ID).get();
  return new Set(
    snap.docs.map((d) => d.data() as { name?: string; kind?: string }).filter((t) => t.kind === 'extra' && t.name).map((t) => t.name!),
  );
}

/**
 * The one lookup the scanner is allowed to do.
 *
 * `qrSecret` is compared exactly — it is a 32-character random string and a
 * case-insensitive compare would weaken it for no benefit. `claimCode` is
 * compared case-insensitively because it is six characters read off a badge by
 * a human under pressure and typed into a keyboard that may have caps lock on.
 */
export function matchCode(
  registrations: { row: RegistrationRow; qrSecret: string; claimCode?: string }[],
  code: string,
): { row: RegistrationRow; matchedOn: 'qrSecret' | 'claimCode' } | null {
  const trimmed = code.trim();
  if (!trimmed) return null;

  const bySecret = registrations.find((r) => r.qrSecret === trimmed);
  if (bySecret) return { row: bySecret.row, matchedOn: 'qrSecret' };

  const upper = trimmed.toUpperCase();
  const byClaim = registrations.find((r) => r.claimCode && r.claimCode.toUpperCase() === upper);
  if (byClaim) return { row: byClaim.row, matchedOn: 'claimCode' };

  return null;
}

/**
 * The scanner's lookup: one indexed query, not the whole registration list.
 *
 * Reading every registration per scan cost 0.5 to 1 s at 1000 registrations
 * (T259 #5). `qrSecret` is an equality on one field, which Firestore's
 * automatic index serves, and so is `claimCode` for a typed code. Codes are
 * stored folded up, so a typed code is folded before it is asked for.
 */
export async function findRegistrationByCode(code: string): Promise<{
  row: RegistrationRow;
  matchedOn: 'qrSecret' | 'claimCode';
  doc: RegistrationDoc;
} | null> {
  const trimmed = code.trim();
  if (!trimmed) return null;
  const col = db().collection(COLLECTIONS.registrations);
  const pick = (snap: FirebaseFirestore.QuerySnapshot) =>
    snap.docs.find((d) => (d.data() as RegistrationDoc).eventId === EVENT_ID);

  const bySecret = pick(await col.where('qrSecret', '==', trimmed).limit(5).get());
  if (bySecret) {
    const doc = bySecret.data() as RegistrationDoc;
    return { row: toRow(bySecret.id, doc), matchedOn: 'qrSecret', doc };
  }
  // A claim code is six characters; a QR secret never is, so a long code that
  // missed above is not worth a second query.
  if (trimmed.length > 8) return null;
  const byClaim = pick(await col.where('claimCode', '==', trimmed.toUpperCase()).limit(5).get());
  if (!byClaim) return null;
  const doc = byClaim.data() as RegistrationDoc;
  return { row: toRow(byClaim.id, doc), matchedOn: 'claimCode', doc };
}

function toRow(id: string, r: RegistrationDoc): RegistrationRow {
  return {
    id,
    name: r.name ?? r.email,
    email: r.email,
    ticketType: ticketLabel(r) || undefined,
    status: r.status,
    claimed: Boolean(r.claimedByUid),
    ...(r.demo === true ? { demo: true } : {}),
  };
}

/**
 * Values the scanner needs on every scan that change a few times a day at
 * most. Held for a minute per server instance, so a scan reads them once a
 * minute instead of every time (T259 #5).
 */
const SCAN_CACHE_MS = 60_000;
const scanCache = new Map<string, { at: number; value: Promise<unknown> }>();

/** For tests: forget every cached value, as a fresh server instance would. */
export function resetScanCaches(): void {
  scanCache.clear();
  touched.clear();
}

export function cachedForScan<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = scanCache.get(key);
  if (hit && Date.now() - hit.at < SCAN_CACHE_MS) return hit.value as Promise<T>;
  const value = load();
  scanCache.set(key, { at: Date.now(), value });
  // A failed load is not remembered, so the next scan tries again.
  value.catch(() => scanCache.delete(key));
  return value;
}

export interface TicketFacts {
  /** Extras (Workshops): a badge holding only one of these is extra-only. */
  extras: Set<string>;
  /** Tickets that let the holder into a workshop: the extra itself, and any ticket that includes it. */
  workshops: Set<string>;
}

export async function ticketFacts(): Promise<TicketFacts> {
  const snap = await db().collection(COLLECTIONS.ticketTypes).where('eventId', '==', EVENT_ID).get();
  const rows = snap.docs.map((d) => d.data() as { name?: string; kind?: string; includesWorkshops?: boolean });
  return {
    extras: new Set(rows.filter((t) => t.kind === 'extra' && t.name).map((t) => t.name!)),
    workshops: new Set(
      rows.filter((t) => t.name && (t.kind === 'extra' || t.includesWorkshops)).map((t) => t.name!),
    ),
  };
}

export { badgeIncludesWorkshops } from './checkin-core';

export async function listStations(): Promise<Map<string, string>> {
  const snap = await db()
    .collection(COLLECTIONS.checkInStations)
    .where('eventId', '==', EVENT_ID)
    .get();
  return new Map(snap.docs.map((d) => [d.id, (d.data() as CheckInStationDoc).label]));
}

/**
 * The most recent check-ins on a list.
 *
 * A single `orderBy` inside one parent's subcollection is served by the
 * automatic index — there is no `where` alongside it to force a composite.
 */
export async function recentCheckIns(
  listId: string,
  registrations: RegistrationRow[],
  stations: Map<string, string>,
  limit = 20,
): Promise<{ rows: CheckInRow[]; total: number }> {
  const col = db()
    .collection(COLLECTIONS.checkInLists)
    .doc(listId)
    .collection(SUBCOLLECTIONS.checkIns);

  const [countSnap, snap] = await Promise.all([
    col.count().get(),
    col.orderBy('checkedInAt', 'desc').limit(limit).get(),
  ]);

  const byId = new Map(registrations.map((r) => [r.id, r]));

  return {
    total: countSnap.data().count,
    rows: snap.docs.map((d) => {
      const c = d.data() as CheckInDoc;
      const reg = byId.get(c.registrationId);
      return {
        registrationId: c.registrationId,
        name: reg?.name ?? '(registration since deleted)',
        email: reg?.email ?? '—',
        ticketType: reg?.ticketType,
        checkedInAt: iso(c.checkedInAt),
        stationId: c.stationId,
        stationLabel: stations.get(c.stationId) ?? c.stationId,
      };
    }),
  };
}

/**
 * Every check-in on a list, oldest first — the export, not the live strip.
 *
 * `recentCheckIns` caps at twenty and sorts newest-first because it feeds a
 * "who just came through" panel behind the desk. This is the other question:
 * the whole list, in the order people arrived, for the CSV somebody reconciles
 * against a caterer's headcount. Oldest-first because that is what a register
 * reads like.
 *
 * No `limit`, and that is safe at this scale for the same reason the rest of
 * this module sorts in memory: a check-in subcollection tops out at one document
 * per registration, low thousands at the outside, and it is read on demand from
 * a download rather than on every page render.
 */
export async function allCheckIns(
  listId: string,
  registrations: RegistrationRow[],
  stations: Map<string, string>,
): Promise<CheckInRow[]> {
  const snap = await db()
    .collection(COLLECTIONS.checkInLists)
    .doc(listId)
    .collection(SUBCOLLECTIONS.checkIns)
    .orderBy('checkedInAt', 'asc')
    .get();

  const byId = new Map(registrations.map((r) => [r.id, r]));

  return snap.docs.map((d) => {
    const c = d.data() as CheckInDoc;
    const reg = byId.get(c.registrationId);
    return {
      registrationId: c.registrationId,
      name: reg?.name ?? '(registration since deleted)',
      email: reg?.email ?? '—',
      ticketType: reg?.ticketType,
      checkedInAt: iso(c.checkedInAt),
      stationId: c.stationId,
      stationLabel: stations.get(c.stationId) ?? c.stationId,
    };
  });
}

/**
 * The raw scan log, newest first.
 *
 * Ordered by `scannedAt` with no `where` beside it, for the composite-index
 * reason above — the same trade `recentAudit()` in `data.ts` makes, and for the
 * same reason: there is exactly one event. The list filter happens in memory,
 * so it over-fetches slightly and that is the cheap side of the mistake.
 *
 * THIS `orderBy` DEPENDS ON A SINGLE-FIELD INDEX ON `scanEvents.scannedAt`,
 * and it did not have one.
 *
 * `firestore.indexes.json` carried a `fieldOverrides` entry setting
 * `scanEvents.scannedAt` to `"indexes": []`, which turns single-field indexing
 * off for that field. An `orderBy` on a field with no index fails in production
 * with `failed-precondition` — and the Firestore emulator does not enforce index
 * configuration at all, so this query passed every local run and would have
 * failed the first time the war room was opened live. AGENTS.md records two
 * screens already shipped broken exactly this way.
 *
 * The override was re-enabled (DESCENDING only, which is the one direction this
 * query needs). The reasoning, recorded here because JSON cannot hold a comment:
 * disabling the index protects write throughput, and a monotonically increasing
 * timestamp genuinely is Firestore's textbook index hotspot, capped near 500
 * writes/sec on sequential index values. But the door scanner at a ~1,000-person
 * conference peaks at a handful of scans per second — three orders of magnitude
 * below that ceiling — so the override was paying a real, load-bearing query to
 * avoid a limit this event cannot reach. If KGC ever runs at a scale where scan
 * throughput is the constraint, the fix is a sharded or bucketed ordering key,
 * not an unindexed `orderBy` that cannot run.
 */
export async function recentScanEvents(listId: string, limit = 20): Promise<ScanEventRow[]> {
  const snap = await db()
    .collection(COLLECTIONS.scanEvents)
    .orderBy('scannedAt', 'desc')
    .limit(limit * 4)
    .get();

  return snap.docs
    .map((d) => {
      const e = d.data() as ScanEventDoc;
      return {
        id: d.id,
        deviceId: e.deviceId,
        clientScanId: e.clientScanId,
        code: maskCode(e.qrSecret ?? ''),
        listId: e.listId,
        result: e.result,
        scannedAt: iso(e.scannedAt),
      };
    })
    .filter((e) => e.listId === listId)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Scoped lists — a day, or a session
// ---------------------------------------------------------------------------

/**
 * Day and session scope, which the engine has always supported.
 *
 * A scope is another `checkInLists` document and nothing else: the scanner, the
 * desk table, the undo and the export all take a `listId` and none of them care
 * what it means. So the whole of "per-session attendance" is deciding the id,
 * creating the document once, and pointing the existing machinery at it.
 *
 * ── The ids are derived, not generated ──────────────────────────────────────
 *
 * `session-{sessionId}` and `day-{YYYY-MM-DD}`, for the same reason
 * `DOOR_CHECK_IN_LIST_ID` is a constant: two organizers pressing Start on the
 * same session at the same moment must produce one list, not two, and the
 * second `create()` failing with `already-exists` is what guarantees it. A
 * generated id would give the room two half-populated attendance records and no
 * way to tell which one the door was scanning into. It also means a caller can
 * ask "does this session have attendance yet" by path rather than by query.
 *
 * ── `opensAt` / `closesAt` are the clock, and they are advisory ─────────────
 *
 * They are stamped from the session's own UTC instants with a grace window,
 * because people arrive late and a door that stops counting on the hour
 * under-reports the room. Nothing *enforces* them — a scan outside the window
 * still writes — and that is deliberate: the alternative is a scanner that
 * refuses a badge in front of a queue because a session over-ran, which is a
 * worse failure than a slightly generous count. They exist so the UI can
 * default to the session that is actually happening.
 */
export { dayListId, sessionListId, SCOPE_GRACE_MINUTES } from './checkin-core';

export interface EnsureListResult {
  id: string;
  name: string;
  created: boolean;
}

/** The sentinels this module's own copy of `firebase-admin` builds. See gotcha 8. */
const SENTINELS = { serverTimestamp: () => FieldValue.serverTimestamp() };

/**
 * The check-in list for one session, created on first use.
 *
 * The name is the session title with its start time, because that is what the
 * person holding the scanner is looking at on a printed run sheet — two runs of
 * the same workshop are distinguishable by nothing else.
 */
export async function ensureSessionList(sessionId: string): Promise<EnsureListResult> {
  const sessionSnap = await db().collection(COLLECTIONS.sessions).doc(sessionId).get();
  if (!sessionSnap.exists) throw new Error('That session no longer exists.');
  const session = sessionSnap.data() as SessionDoc;

  const id = sessionListId(sessionId);
  const name = `${session.title} · ${session.startsAtLocal.slice(11, 16)}`;
  const grace = SCOPE_GRACE_MINUTES * 60 * 1000;

  return {
    id,
    name,
    created: await ensureScopedList(
      db(),
      id,
      {
        name,
        kind: 'session',
        sessionId,
        opensAt: shift(session.startsAt, -grace),
        closesAt: shift(session.endsAt, grace),
      },
      SENTINELS,
    ),
  };
}

/**
 * The check-in list for one day of the programme.
 *
 * Unlike a session list this carries no window: a day list is open all day by
 * definition, and inventing 08:00–18:00 would be a guess this system has no
 * basis for. `day` is the session model's own denormalised `YYYY-MM-DD` in the
 * event's timezone, so a 21:00 reception counts on the day it feels like rather
 * than the UTC day it falls in.
 */
export async function ensureDayList(day: string): Promise<EnsureListResult> {
  if (!DAY_PATTERN.test(day)) throw new Error('That is not a programme day.');
  const id = dayListId(day);
  const name = `Day ${day}`;
  return {
    id,
    name,
    created: await ensureScopedList(db(), id, { name, kind: 'event' }, SENTINELS),
  };
}

/**
 * Today's Day list, during the event (T259 #12).
 *
 * With one Main Door list for all five days, every returning attendee scanned
 * ALREADY CHECKED IN from day two on unless somebody pressed Start on a Day
 * list. On a programme day (New York time) the screens open today's list
 * instead. Null on any other day, which keeps the Main Door as the default.
 */
export async function todaysDayList(programmeDays: string[], now = new Date()): Promise<EnsureListResult | null> {
  const today = eventDayOf(now);
  if (!programmeDays.includes(today)) return null;
  return ensureDayList(today);
}

function shift(t: unknown, ms: number): Timestamp | undefined {
  const v = t as { toDate?: () => Date } | undefined;
  if (!v?.toDate) return undefined;
  return Timestamp.fromDate(new Date(v.toDate().getTime() + ms));
}

/**
 * How many people were counted into each of these lists.
 *
 * One `count()` aggregate per list rather than reading the documents: the
 * caller wants a number per row on a table of seventy sessions, and an
 * aggregate is billed at a fraction of a document read. It is still one round
 * trip per list, which is why the caller passes only the lists that exist —
 * a session nobody has opened a door for has no list and therefore no query.
 */
export async function countCheckIns(listIds: string[]): Promise<Map<string, number>> {
  const counts = await Promise.all(
    listIds.map(async (id) => {
      const snap = await db()
        .collection(COLLECTIONS.checkInLists)
        .doc(id)
        .collection(SUBCOLLECTIONS.checkIns)
        .count()
        .get();
      return [id, snap.data().count] as const;
    }),
  );
  return new Map(counts);
}

/**
 * Every registration id counted into each list.
 *
 * The document-level read that `countCheckIns` avoids, for the two callers that
 * genuinely need the membership rather than the size: the per-attendee hours a
 * certificate would name, and the session-attendance export. Kept separate so
 * that the screens which only want counts do not pay for it.
 */
export async function checkInsByList(
  listIds: string[],
): Promise<Map<string, { registrationId: string; checkedInAt: string | null }[]>> {
  const entries = await Promise.all(
    listIds.map(async (id) => {
      const snap = await db()
        .collection(COLLECTIONS.checkInLists)
        .doc(id)
        .collection(SUBCOLLECTIONS.checkIns)
        .orderBy('checkedInAt', 'asc')
        .get();
      return [
        id,
        snap.docs.map((d) => {
          const c = d.data() as CheckInDoc;
          return { registrationId: c.registrationId, checkedInAt: iso(c.checkedInAt) };
        }),
      ] as const;
    }),
  );
  return new Map(entries);
}

/**
 * `checkInStations/{deviceId}` — keyed by the device, so a station that reloads
 * the page is the same station and a duplicate scan can name where it happened.
 */
const touched = new Map<string, { label: string; at: number }>();

export async function touchStation(deviceId: string, label: string, kind?: 'kiosk'): Promise<void> {
  // Once a minute per station is plenty for "last seen", and saves a read and
  // a write on every scan.
  const last = touched.get(deviceId);
  if (last && last.label === label && Date.now() - last.at < SCAN_CACHE_MS) return;
  touched.set(deviceId, { label, at: Date.now() });
  const ref = db().collection(COLLECTIONS.checkInStations).doc(deviceId);
  const now = FieldValue.serverTimestamp();
  const snap = await ref.get();
  if (snap.exists) {
    await ref.update({ label, lastSeenAt: now, updatedAt: now, ...(kind ? { kind } : {}) });
  } else {
    await ref.set({
      eventId: EVENT_ID,
      label,
      deviceId,
      ...(kind ? { kind } : {}),
      lastSeenAt: now,
      createdAt: now,
      updatedAt: now,
    });
  }
}

// ---------------------------------------------------------------------------
// Throughput — how fast the door is actually moving
// ---------------------------------------------------------------------------

export interface ScanBucket {
  /** `HH:MM` in the event's zone, the start of a fifteen-minute bucket. */
  label: string;
  count: number;
}

export interface ScanThroughput {
  total: number;
  /** A scan that checked somebody in. */
  ok: number;
  /** A badge already scanned. Not an error — it is the idempotency mechanism working. */
  duplicate: number;
  /** A code no registration matched, or a cancelled ticket. These need a human. */
  rejected: number;
  lastScanAt: string | null;
  /** Oldest first, one entry per quarter hour from the first scan in the window. */
  buckets: ScanBucket[];
  /** Busiest quarter hour in the window, in scans. */
  peakPerQuarterHour: number;
  /** How many stations have scanned anything in the window. */
  stations: number;
}

/**
 * Scan volume over a recent window, for Tools › Report.
 *
 * The door's own screen answers "who is in"; this answers "is the queue
 * moving", which is a different question and the one asked from the office at
 * 08:55. `duplicate` is reported separately from `rejected` on purpose: a
 * duplicate is the idempotent `create` failing with `already-exists`, which is
 * the check-in engine working correctly, while a `unknown` or `cancelled`
 * result is somebody standing at the desk who cannot get in.
 *
 * Ordered by `scannedAt` with no `where` beside it — the same single-field
 * index `recentScanEvents` depends on, and the same reason: a composite index
 * this repo does not declare would pass on the emulator and fail live. There
 * is exactly one event, so the filter would buy nothing anyway.
 *
 * Returns an empty report rather than throwing when the collection is missing,
 * because a report page that 500s during an incident is worse than one with a
 * blank panel on it.
 */
export async function scanThroughput(
  windowMinutes = 180,
  cap = 500,
): Promise<ScanThroughput> {
  const empty: ScanThroughput = {
    total: 0,
    ok: 0,
    duplicate: 0,
    rejected: 0,
    lastScanAt: null,
    buckets: [],
    peakPerQuarterHour: 0,
    stations: 0,
  };

  let snap;
  try {
    snap = await db()
      .collection(COLLECTIONS.scanEvents)
      .orderBy('scannedAt', 'desc')
      .limit(cap)
      .get();
  } catch (err) {
    recordError('checkin.scanThroughput', err);
    return empty;
  }

  const rows = snap.docs
    .map((d) => d.data() as ScanEventDoc)
    .map((e) => ({ at: iso(e.scannedAt), result: e.result, deviceId: e.deviceId }))
    .filter((e): e is { at: string; result: ScanOutcome; deviceId: string } => e.at !== null);

  if (rows.length === 0) return empty;

  // The window is measured from the newest scan rather than from `now`, so the
  // panel still says something the morning after: "the last three hours the
  // door was open" is the useful frame, and an empty chart at 22:00 on day two
  // reads as a broken query rather than as a closed door.
  const newest = Date.parse(rows[0].at);
  const cutoff = newest - windowMinutes * 60_000;
  const inWindow = rows.filter((r) => Date.parse(r.at) >= cutoff);

  const QUARTER = 15 * 60_000;
  const counts = new Map<number, number>();
  for (const r of inWindow) {
    const slot = Math.floor(Date.parse(r.at) / QUARTER) * QUARTER;
    counts.set(slot, (counts.get(slot) ?? 0) + 1);
  }

  const clock = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: TIME_ZONE,
  });

  const buckets = [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([slot, count]) => ({ label: clock.format(new Date(slot)), count }));

  return {
    total: inWindow.length,
    ok: inWindow.filter((r) => r.result === 'ok').length,
    duplicate: inWindow.filter((r) => r.result === 'duplicate').length,
    rejected: inWindow.filter((r) => r.result === 'unknown' || r.result === 'cancelled').length,
    lastScanAt: rows[0].at,
    buckets,
    peakPerQuarterHour: buckets.reduce((n, b) => Math.max(n, b.count), 0),
    stations: new Set(inWindow.map((r) => r.deviceId)).size,
  };
}
