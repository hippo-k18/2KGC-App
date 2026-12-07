import 'server-only';

import { randomUUID } from 'node:crypto';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  EVENT_ID,
  SUBCOLLECTIONS,
  scanEventIdFor,
  type BadgeSize,
  type CheckInListDoc,
  type KioskStationDoc,
  type RegistrationDoc,
  type UserDoc,
} from '@kgc/shared';
import { limitId, takeAllowance, tickCaps, type Cap, type CapsCounterDoc } from '@kgc/scripts/src/lib/rate-limit';
import { appendAudit } from './audit';
import { badgeFor, readBadgeLayout, type BadgeData } from './badges';
import { cachedForScan, findRegistrationByCode, ticketFacts, touchStation } from './checkin';
import { writeCheckIn } from './checkin-write';
import { requiredConsentGaps } from './consents';
import { recordError } from './errors';
import { db } from './firestore';
import { kickHubspot } from './hubspot-trigger';
import {
  CONFIRM_FAILURE_CAPS,
  MAX_CONFIRM_FAILURES,
  SEARCH_CAPS,
  emailMatches,
  firstName,
  hashPin,
  judgePin,
  kioskDeviceId,
  openHandle,
  pinMatches,
  sealHandle,
  searchPeople,
  validPin,
  type SearchablePerson,
} from './kiosk-core';

/**
 * The attendee-facing kiosk (T535), server side. Every write goes through the
 * Admin SDK here, from a server action that has checked the kiosk's session
 * first (`currentKiosk()` in `lib/auth.ts`); `firestore.rules` still denies
 * every client write under `checkInLists`, `scanEvents`, `checkInStations`
 * and `kioskStations`. The kiosk is not self-check-in: it is a station the
 * organizer set up and walked away from, and its check-ins carry that
 * organizer as `operatorUid`, the station as `stationId` (`kiosk_{id}`) and
 * how the person was found as `kiosk`.
 *
 * The functions take the kiosk (`KioskContext`) as an argument rather than
 * reading a cookie, so the emulator suite in `tests/kiosk` can drive them.
 */

export interface KioskContext {
  stationId: string;
  /** The organizer whose session the kiosk runs on. */
  actor: string;
}

export interface KioskStation {
  id: string;
  name: string;
  listId: string;
  listName: string;
  badge: { enabled: boolean; size: BadgeSize };
  startedBy: string;
  startedAt: string | null;
  endedAt: string | null;
}

/** What a kiosk shows after a check-in attempt. Nothing in it identifies anybody else. */
export type KioskOutcome =
  | {
      kind: 'welcome';
      firstName: string;
      /** Present when this kiosk prints badges. */
      badge?: BadgeData;
      /** Something to raise at the desk, without naming it on screen. */
      seeDesk?: 'consent' | 'workshops-only';
    }
  | { kind: 'already'; firstName: string }
  | { kind: 'wrong-email'; left: number }
  | { kind: 'desk'; reason: 'unknown' | 'cancelled' | 'locked' | 'busy' | 'expired' | 'error' };

export type KioskSearchResult =
  | { kind: 'short' | 'none' | 'many' | 'busy' | 'paused' | 'error' }
  | { kind: 'found'; matches: { handle: string; display: string; company?: string }[] };

const store = () => db() as unknown as Firestore;

function secret(): string {
  const s = process.env.CONSOLE_SESSION_SECRET;
  if (!s || s.length < 16) throw new Error('CONSOLE_SESSION_SECRET is missing or too short.');
  return s;
}

function iso(t: unknown): string | null {
  const v = t as { toDate?: () => Date } | undefined;
  return v?.toDate ? v.toDate().toISOString() : null;
}

// ---------------------------------------------------------------------------
// Stations
// ---------------------------------------------------------------------------

export interface StartStationInput {
  name: string;
  listId: string;
  badgeEnabled: boolean;
  badgeSize: BadgeSize;
  pin: string;
  actor: string;
}

/** Create a kiosk. Returns its id, or an error to show on the setup form. */
export async function startStation(input: StartStationInput): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const name = input.name.trim().slice(0, 40);
  if (!name) return { ok: false, error: 'Name the kiosk, for example "Kiosk 1".' };
  if (!validPin(input.pin)) return { ok: false, error: 'The PIN is 4 to 8 digits.' };
  const list = await db().collection(COLLECTIONS.checkInLists).doc(input.listId).get();
  if (!list.exists || (list.data() as CheckInListDoc).eventId !== EVENT_ID) {
    return { ok: false, error: 'Pick a check-in list.' };
  }
  const { hash, salt } = hashPin(input.pin);
  const now = new Date();
  const ref = db().collection(COLLECTIONS.kioskStations).doc();
  const doc: KioskStationDoc = {
    eventId: EVENT_ID,
    name,
    listId: input.listId,
    badge: { enabled: input.badgeEnabled, size: input.badgeSize },
    pinHash: hash,
    pinSalt: salt,
    pinFailures: 0,
    pinLockedUntil: null,
    startedBy: input.actor,
    startedAt: now,
    endedAt: null,
    updatedAt: now,
  };
  await ref.set(doc);
  // So the check-in screens name it from the first minute, before anybody checks in.
  await touchStation(kioskDeviceId(ref.id), name, 'kiosk');
  await appendAudit({
    actor: input.actor,
    action: 'kiosk.start',
    targetPath: `${COLLECTIONS.kioskStations}/${ref.id}`,
    targetId: ref.id,
    before: {},
    after: { name, listId: input.listId, badge: doc.badge },
  });
  return { ok: true, id: ref.id };
}

/** One kiosk, without its PIN hash. Null when it does not exist or has been ended. */
export async function getStation(id: string): Promise<KioskStation | null> {
  const snap = await db().collection(COLLECTIONS.kioskStations).doc(id).get();
  if (!snap.exists) return null;
  const s = snap.data() as KioskStationDoc;
  if (s.eventId !== EVENT_ID || s.endedAt) return null;
  const list = (await db().collection(COLLECTIONS.checkInLists).doc(s.listId).get()).data() as CheckInListDoc | undefined;
  return {
    id: snap.id,
    name: s.name,
    listId: s.listId,
    listName: (list?.name ?? 'Check-in').replace(' — ', ': '),
    badge: s.badge,
    startedBy: s.startedBy,
    startedAt: iso(s.startedAt),
    endedAt: iso(s.endedAt),
  };
}

/** Every kiosk ever started, newest first, for the dashboard. No hashes. */
export async function listStations(): Promise<(KioskStation & { running: boolean })[]> {
  const snap = await db().collection(COLLECTIONS.kioskStations).where('eventId', '==', EVENT_ID).get();
  return snap.docs
    .map((d) => {
      const s = d.data() as KioskStationDoc;
      return {
        id: d.id,
        name: s.name,
        listId: s.listId,
        listName: '',
        badge: s.badge,
        startedBy: s.startedBy,
        startedAt: iso(s.startedAt),
        endedAt: iso(s.endedAt),
        running: !s.endedAt,
      };
    })
    .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));
}

/**
 * Try the exit PIN. The count of wrong tries is on the station document and
 * moves in a transaction, so two taps cannot both use the last try, and a
 * reload does not reset it. The fifth wrong PIN locks the exit for 15
 * minutes; the kiosk carries on checking people in meanwhile.
 */
export async function tryPin(
  ctx: KioskContext,
  pin: string,
  now = new Date(),
): Promise<{ ok: true; sealed: string } | { ok: false; locked: boolean; left: number; ended?: true }> {
  const ref = db().collection(COLLECTIONS.kioskStations).doc(ctx.stationId);
  const verdict = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false as const, locked: false, left: 0 };
    const s = snap.data() as KioskStationDoc;
    // Already ended (by another exit, or a forget): nothing to release, count or audit (T542).
    if (s.endedAt) return { ok: false as const, locked: false, left: 0, ended: true as const };
    const lockedUntil = s.pinLockedUntil ? (s.pinLockedUntil as Timestamp).toMillis?.() ?? new Date(s.pinLockedUntil as Date).getTime() : null;
    const v = judgePin({ pinFailures: s.pinFailures ?? 0, lockedUntil }, pinMatches(pin, s.pinHash, s.pinSalt), now.getTime());
    const next = v.next!;
    const wasLocked = Boolean(lockedUntil && lockedUntil > now.getTime());
    tx.update(ref, {
      pinFailures: next.pinFailures,
      pinLockedUntil: next.lockedUntil ? Timestamp.fromMillis(next.lockedUntil) : null,
      updatedAt: now,
      // The right PIN ends the station and releases the held session, once.
      ...(v.ok ? { endedAt: now, heldSession: FieldValue.delete() } : {}),
    });
    return v.ok
      ? { ok: true as const, sealed: s.heldSession ?? '' }
      : { ok: false as const, locked: v.locked, left: v.left, newlyLocked: v.locked && !wasLocked };
  });
  if (verdict.ok) {
    await appendAudit({ actor: ctx.actor, action: 'kiosk.exit', targetPath: ref.path, targetId: ctx.stationId, before: {}, after: { ended: true } });
    return { ok: true, sealed: verdict.sealed };
  }
  if ('newlyLocked' in verdict && verdict.newlyLocked) {
    await appendAudit({ actor: ctx.actor, action: 'kiosk.pinLocked', targetPath: ref.path, targetId: ctx.stationId, before: {}, after: { minutes: 15 } });
  }
  if ('ended' in verdict && verdict.ended) return { ok: false, locked: false, left: 0, ended: true };
  return { ok: false, locked: verdict.locked, left: verdict.left };
}

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

const PERSON_CAPS: Cap[] = [{ max: MAX_CONFIRM_FAILURES, windowMs: 24 * 60 * 60_000 }];

/** Would one more of these be refused? Reads, never counts. */
async function full(id: string, kind: string, caps: Cap[], now: Date): Promise<boolean> {
  const snap = await db().collection(COLLECTIONS.rateLimits).doc(id).get();
  return tickCaps(snap.data() as CapsCounterDoc | undefined, kind, now, caps) === null;
}

const personLimit = (registrationId: string) => limitId('kiosk-person', 'fail', registrationId);
const stationFailLimit = (stationId: string) => limitId('kiosk-confirm', 'fail', stationId);

// ---------------------------------------------------------------------------
// Search and confirm
// ---------------------------------------------------------------------------

/**
 * Find people by name, or by a whole email address. Counted against the
 * kiosk's search caps before anything is read, so a refused search reads
 * nothing.
 */
export async function kioskSearch(ctx: KioskContext, query: string, now = new Date()): Promise<KioskSearchResult> {
  const q = query.slice(0, 120);
  // Too many wrong addresses at this kiosk: stop offering names to guess at.
  if (await full(stationFailLimit(ctx.stationId), 'kiosk-confirm', CONFIRM_FAILURE_CAPS, now)) return { kind: 'paused' };
  const allowed = await takeAllowance(store(), [
    { id: limitId('kiosk-search', 'ip', ctx.stationId), kind: 'kiosk-search', caps: SEARCH_CAPS },
  ], now);
  if (!allowed) return { kind: 'busy' };
  try {
    const people = await searchable();
    const found = searchPeople(people, q);
    if (found.kind !== 'found') return { kind: found.kind };
    const s = secret();
    return {
      kind: 'found',
      matches: found.matches.map((m) => ({
        handle: sealHandle(s, m.registrationId, ctx.stationId, now.getTime()),
        display: m.display,
        company: m.company,
      })),
    };
  } catch (err) {
    recordError('kiosk.search', err);
    return { kind: 'error' };
  }
}

/**
 * Everybody the kiosk could find, with the company the attendee list shows.
 * Held for a minute per server instance, like the scanner's lookups (T259 #5),
 * because a search is made per pause in typing.
 */
function searchable(): Promise<SearchablePerson[]> {
  return cachedForScan('kiosk:people', async () => {
    const [regSnap, userSnap] = await Promise.all([
      db().collection(COLLECTIONS.registrations).where('eventId', '==', EVENT_ID).get(),
      db().collection(COLLECTIONS.users).where('eventId', '==', EVENT_ID).get(),
    ]);
    const companies = new Map<string, string | undefined>();
    for (const d of userSnap.docs) {
      const u = d.data() as UserDoc;
      if (u.email) companies.set(u.email.trim().toLowerCase(), u.company);
    }
    return regSnap.docs.map((d) => {
      const r = d.data() as RegistrationDoc;
      return {
        registrationId: d.id,
        name: r.name ?? '',
        company: companies.get((r.email ?? '').trim().toLowerCase()) || r.company,
        email: r.email ?? '',
        altEmails: r.altEmails ?? [],
        status: r.status,
        demo: r.demo === true,
      };
    });
  });
}

/**
 * Check in the person behind a search row, if the email address they typed is
 * theirs. Three wrong addresses for one person, in a day, and the kiosk will
 * only send them to the desk, even with the right one; the kiosk as a whole
 * also takes only so many wrong addresses a minute and an hour.
 */
export async function kioskConfirm(
  ctx: KioskContext,
  handle: string,
  typedEmail: string,
  now = new Date(),
): Promise<KioskOutcome> {
  const registrationId = openHandle(secret(), handle, ctx.stationId, now.getTime());
  if (!registrationId) return { kind: 'desk', reason: 'expired' };
  const typed = typedEmail.slice(0, 200);
  const limits = db().collection(COLLECTIONS.rateLimits);
  const personRef = limits.doc(personLimit(registrationId));
  const stationRef = limits.doc(stationFailLimit(ctx.stationId));
  const regRef = db().collection(COLLECTIONS.registrations).doc(registrationId);
  try {
    // One transaction reads both counters and the registration, judges the
    // address, and on a wrong one counts it (T538). Two guesses racing for the
    // same person therefore serialise on the counter: once three wrong ones
    // have counted, every later guess, right or wrong, reads a full counter.
    type Verdict =
      | { kind: 'locked' | 'busy' | 'unknown' }
      | { kind: 'wrong'; left: number; nowLocked: boolean }
      | { kind: 'right'; reg: RegistrationDoc };
    const verdict = await db().runTransaction<Verdict>(async (tx) => {
      const [personSnap, stationSnap, regSnap] = await Promise.all([tx.get(personRef), tx.get(stationRef), tx.get(regRef)]);
      const personNext = tickCaps(personSnap.data() as CapsCounterDoc | undefined, 'kiosk-person', now, PERSON_CAPS);
      if (!personNext) return { kind: 'locked' };
      const stationNext = tickCaps(stationSnap.data() as CapsCounterDoc | undefined, 'kiosk-confirm', now, CONFIRM_FAILURE_CAPS);
      if (!stationNext) return { kind: 'busy' };
      const reg = regSnap.data() as RegistrationDoc | undefined;
      if (!reg || reg.eventId !== EVENT_ID) return { kind: 'unknown' };
      if (emailMatches({ email: reg.email, altEmails: reg.altEmails }, typed)) return { kind: 'right', reg };
      tx.set(personRef, personNext);
      tx.set(stationRef, stationNext);
      const used = personNext.windows[String(PERSON_CAPS[0].windowMs)]?.count ?? MAX_CONFIRM_FAILURES;
      const left = Math.max(0, MAX_CONFIRM_FAILURES - used);
      return { kind: 'wrong', left, nowLocked: left === 0 };
    });

    if (verdict.kind === 'wrong') {
      if (!verdict.nowLocked) return { kind: 'wrong-email', left: verdict.left };
      await appendAudit({
        actor: ctx.actor,
        action: 'kiosk.personLocked',
        targetPath: `${COLLECTIONS.registrations}/${registrationId}`,
        targetId: registrationId,
        before: {},
        after: { stationId: kioskDeviceId(ctx.stationId) },
      });
      return { kind: 'desk', reason: 'locked' };
    }
    if (verdict.kind !== 'right') return { kind: 'desk', reason: verdict.kind };
    if (verdict.reg.status !== 'active') return { kind: 'desk', reason: 'cancelled' };
    return await checkIn(ctx, registrationId, verdict.reg, 'search');
  } catch (err) {
    recordError('kiosk.confirm', err);
    return { kind: 'desk', reason: 'error' };
  }
}

// ---------------------------------------------------------------------------
// Scan
// ---------------------------------------------------------------------------

/**
 * A badge QR held up to the kiosk, or typed by a handheld scanner. Only a
 * `qrSecret` is accepted here: the six-character claim code is a sign-in
 * credential the desk may type, and an unattended screen is no place to guess
 * one. Every scan is logged in `scanEvents`, as at the desk.
 */
export async function kioskScan(ctx: KioskContext, code: string): Promise<KioskOutcome> {
  const value = code.trim().slice(0, 200);
  if (!value) return { kind: 'desk', reason: 'unknown' };
  const station = await getStation(ctx.stationId);
  if (!station) return { kind: 'desk', reason: 'error' };
  let outcome: 'ok' | 'duplicate' | 'unknown' | 'cancelled' = 'unknown';
  let result: KioskOutcome = { kind: 'desk', reason: 'unknown' };
  try {
    const match = await findRegistrationByCode(value);
    if (match && match.matchedOn === 'qrSecret') {
      if (match.row.status !== 'active') {
        outcome = 'cancelled';
        result = { kind: 'desk', reason: 'cancelled' };
      } else {
        result = await checkIn(ctx, match.row.id, match.doc, 'scan', station);
        outcome = result.kind === 'welcome' ? 'ok' : result.kind === 'already' ? 'duplicate' : 'unknown';
      }
    }
    const deviceId = kioskDeviceId(ctx.stationId);
    const clientScanId = randomUUID();
    await db().collection(COLLECTIONS.scanEvents).doc(scanEventIdFor(deviceId, clientScanId)).create({
      eventId: EVENT_ID,
      deviceId,
      clientScanId,
      qrSecret: value,
      listId: station.listId,
      scannedAt: FieldValue.serverTimestamp(),
      syncedAt: FieldValue.serverTimestamp(),
      result: outcome,
    });
    return result;
  } catch (err) {
    recordError('kiosk.scan', err);
    return { kind: 'desk', reason: 'error' };
  }
}

// ---------------------------------------------------------------------------
// The check-in itself
// ---------------------------------------------------------------------------

async function checkIn(
  ctx: KioskContext,
  registrationId: string,
  reg: RegistrationDoc,
  how: 'scan' | 'search',
  known?: KioskStation,
): Promise<KioskOutcome> {
  const station = known ?? (await getStation(ctx.stationId));
  if (!station) return { kind: 'desk', reason: 'error' };
  const deviceId = kioskDeviceId(ctx.stationId);
  const [written, consents, facts] = await Promise.all([
    writeCheckIn({ listId: station.listId, registrationId, stationId: deviceId, actor: ctx.actor, kiosk: how }),
    cachedForScan('consents', requiredConsentGaps),
    cachedForScan('ticketFacts', ticketFacts),
    touchStation(deviceId, station.name, 'kiosk'),
  ]);
  const first = firstName(reg.name ?? '') || 'there';
  if (!written.created) {
    // No second badge from the kiosk: a second copy of somebody's badge is a
    // desk decision (Reprint on Attendee Check-in), not a self-service one.
    return { kind: 'already', firstName: first };
  }
  await appendAudit({
    actor: ctx.actor,
    action: 'checkin.kiosk',
    targetPath: written.path,
    targetId: registrationId,
    before: {},
    after: { registrationId, listId: station.listId, stationId: deviceId, kiosk: how },
  });
  void kickHubspot([registrationId], 'checkin');

  const owed = consents.outstanding.get(registrationId) ?? consents.outstanding.get((reg.email ?? '').trim().toLowerCase());
  const onlyExtra = Boolean(reg.ticketType && facts.extras.has(reg.ticketType) && !(reg.extras?.length));
  let badge: BadgeData | undefined;
  if (station.badge.enabled) {
    try {
      badge = (await badgeFor(registrationId)) ?? undefined;
    } catch (err) {
      // The check-in stands without a badge; the desk can reprint.
      recordError('kiosk.badge', err);
    }
  }
  return {
    kind: 'welcome',
    firstName: first,
    ...(badge ? { badge } : {}),
    ...(owed?.length ? { seeDesk: 'consent' as const } : onlyExtra ? { seeDesk: 'workshops-only' as const } : {}),
  };
}

export { readBadgeLayout };

// ---------------------------------------------------------------------------
// Counts for the dashboard
// ---------------------------------------------------------------------------

/**
 * Check-ins on one list made at each kiosk, by station id. The same documents
 * every other count reads, so these are already inside the list's total: this
 * only splits them by where they happened.
 */
export async function kioskCheckInCounts(listId: string): Promise<Map<string, { scan: number; search: number }>> {
  const snap = await db()
    .collection(COLLECTIONS.checkInLists)
    .doc(listId)
    .collection(SUBCOLLECTIONS.checkIns)
    .where('kiosk', 'in', ['scan', 'search'])
    .get();
  const out = new Map<string, { scan: number; search: number }>();
  for (const d of snap.docs) {
    const c = d.data() as { stationId: string; kiosk: 'scan' | 'search' };
    const row = out.get(c.stationId) ?? { scan: 0, search: 0 };
    row[c.kiosk] += 1;
    out.set(c.stationId, row);
  }
  return out;
}
