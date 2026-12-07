/**
 * The attendee-facing kiosk (T535), against the Firestore emulator: the real
 * dashboard code in `apps/organizer/src/lib/kiosk.ts`, the shared check-in
 * write, and the kiosk lock in `lib/auth.ts`.
 *
 * Run with: npm run test:kiosk (a private emulator on 8535).
 *
 * The security claims of the brief, each as a test:
 *  - a name search shows minimal fields and no identifiers, and is rate limited;
 *  - a name alone checks nobody in: the email address is required, and three
 *    wrong ones lock that person out of the kiosk;
 *  - the kiosk uses the same idempotent write, tagged by station, and its
 *    check-ins are in the list's counts;
 *  - the kiosk locks the dashboard: the organizer session leaves the session
 *    cookie, and only the PIN brings it back.
 */
import { createHash } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// An in-memory cookie jar standing in for Next's, so `lib/auth.ts` runs as written.
const jar = new Map<string, string>();
vi.mock('../../apps/organizer/node_modules/next/headers.js', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers({ 'x-kgc-path': '/attendees/check-in-and-checkout/kiosk-check-in' }),
}));
vi.mock('../../apps/organizer/node_modules/next/navigation.js', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/hubspot-trigger', () => ({ kickHubspot: async () => {} }));

import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS } from '@kgc/shared';
import { db as dashDb } from '@/lib/firestore';
import { countCheckIns, resetScanCaches } from '@/lib/checkin';
import {
  getStation,
  kioskCheckInCounts,
  kioskConfirm,
  kioskScan,
  kioskSearch,
  startStation,
  tryPin,
} from '@/lib/kiosk';
import { CONFIRM_FAILURE_CAPS, KIOSK_COOKIE, MAX_CONFIRM_FAILURES, SEARCH_CAPS, kioskDeviceId, newKioskKey } from '@/lib/kiosk-core';
import { SESSION_COOKIE, encodeSession, newSession } from '@/lib/session-core';
import { limitId } from '@kgc/scripts/src/lib/rate-limit';
import { currentAccess, currentKiosk, enterKiosk, exitKiosk, forgetKiosk } from '@/lib/auth';

let db: Firestore;
const ACTOR = 'owner@example.com';
const SECRET = 'kiosk-test-session-secret-0123456789abcdef';

async function wipe(collection: string) {
  const snap = await db.collection(collection).get();
  await Promise.all(snap.docs.map((d) => db.recursiveDelete(d.ref)));
}

const reg = (id: string, over: Record<string, unknown>) =>
  db.collection(COLLECTIONS.registrations).doc(id).set({
    eventId: EVENT_ID,
    emailHash: id,
    altEmails: [],
    status: 'active',
    qrSecret: `qr-secret-${id}-0123456789abcdefghij`,
    ticketType: 'Main Conference',
    ...over,
  });

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('FIRESTORE_EMULATOR_HOST is not set. Use: npm run test:kiosk');
  db = dashDb() as unknown as Firestore;
});

beforeEach(async () => {
  jar.clear();
  resetScanCaches();
  await Promise.all(
    [
      COLLECTIONS.registrations,
      COLLECTIONS.users,
      COLLECTIONS.checkInLists,
      COLLECTIONS.checkInStations,
      COLLECTIONS.scanEvents,
      COLLECTIONS.kioskStations,
      COLLECTIONS.rateLimits,
      COLLECTIONS.auditLog,
      COLLECTIONS.ownerSessions,
      COLLECTIONS.ticketTypes,
    ].map(wipe),
  );
  await db.collection(COLLECTIONS.checkInLists).doc('event-door').set({ eventId: EVENT_ID, name: 'KGC 2027: Main Door', kind: 'event' });
  await db.collection(COLLECTIONS.checkInLists).doc('day-2027-05-04').set({ eventId: EVENT_ID, name: 'Day 2027-05-04', kind: 'event' });
  await reg('reg_ada', { name: 'Ada Nakamura', email: 'ada@graphwise.example', altEmails: ['ada.n@alias.example'], claimCode: 'ADA123' });
  await reg('reg_adam', { name: 'Adam Smith', email: 'adam@example.org' });
  await reg('reg_bram', { name: 'Bram Hartmann', email: 'bram@example.org', status: 'cancelled' });
  await reg('reg_cleo', { name: 'Cleo Park', email: 'cleo@example.org' });
  await db.collection(COLLECTIONS.users).doc('u_ada').set({
    eventId: EVENT_ID,
    email: 'ada@graphwise.example',
    name: 'Ada Nakamura',
    company: 'Graphwise',
    title: 'Ontologist',
  });
});

async function station(listId = 'event-door', badge = true) {
  const s = await startStation({ name: 'Kiosk 1', listId, badgeEnabled: badge, badgeSize: '4x3', pin: '2468', actor: ACTOR });
  if (!s.ok) throw new Error(s.error);
  return { stationId: s.id, actor: ACTOR };
}

const handleFor = async (ctx: { stationId: string; actor: string }, q: string) => {
  const r = await kioskSearch(ctx, q);
  if (r.kind !== 'found') throw new Error(`search ${q}: ${r.kind}`);
  return r.matches[0].handle;
};

const checkIn = (listId: string, id: string) =>
  db.collection(COLLECTIONS.checkInLists).doc(listId).collection(SUBCOLLECTIONS.checkIns).doc(id).get();

describe('setting a kiosk up', () => {
  it('saves the station with a hashed PIN, and names it on the check-in screens at once', async () => {
    const ctx = await station();
    const doc = (await db.collection(COLLECTIONS.kioskStations).doc(ctx.stationId).get()).data()!;
    expect(doc).toMatchObject({ name: 'Kiosk 1', listId: 'event-door', badge: { enabled: true, size: '4x3' }, pinFailures: 0 });
    expect(JSON.stringify(doc)).not.toContain('2468');
    const st = (await db.collection(COLLECTIONS.checkInStations).doc(kioskDeviceId(ctx.stationId)).get()).data();
    expect(st).toMatchObject({ label: 'Kiosk 1', kind: 'kiosk' });
  });

  it('refuses a short PIN and a list that does not exist', async () => {
    expect(await startStation({ name: 'K', listId: 'event-door', badgeEnabled: true, badgeSize: '4x3', pin: '12', actor: ACTOR })).toMatchObject({ ok: false });
    expect(await startStation({ name: 'K', listId: 'nope', badgeEnabled: true, badgeSize: '4x3', pin: '1234', actor: ACTOR })).toMatchObject({ ok: false });
  });
});

describe('name search', () => {
  it('returns a first name, an initial, a company and a sealed handle, and nothing else', async () => {
    const ctx = await station();
    const r = await kioskSearch(ctx, 'ada');
    expect(r.kind).toBe('found');
    if (r.kind !== 'found') return;
    expect(r.matches.map((m) => [m.display, m.company])).toEqual([
      ['Ada N.', 'Graphwise'],
      ['Adam S.', undefined],
    ]);
    const text = JSON.stringify(r);
    expect(text).not.toContain('@');
    expect(text).not.toContain('reg_');
    expect(text).not.toContain('Nakamura');
    expect(text).not.toContain('qr-secret');
  });

  it('does not list a cancelled ticket', async () => {
    const ctx = await station();
    expect((await kioskSearch(ctx, 'bram')).kind).toBe('none');
  });

  it('is rate limited per kiosk', async () => {
    const ctx = await station();
    const now = new Date();
    const perMinute = SEARCH_CAPS[0].max;
    for (let i = 0; i < perMinute; i++) expect((await kioskSearch(ctx, 'cle', now)).kind).toBe('found');
    expect((await kioskSearch(ctx, 'cle', now)).kind).toBe('busy');
    // Another kiosk has its own allowance.
    const other = await station();
    expect((await kioskSearch(other, 'cle', now)).kind).toBe('found');
  });
});

describe('confirming with the email address', () => {
  it('checks the person in through the shared write, tagged with the kiosk, and prints their badge', async () => {
    const ctx = await station();
    const h = await handleFor(ctx, 'ada nak');
    const r = await kioskConfirm(ctx, h, ' ADA@graphwise.example ');
    expect(r.kind).toBe('welcome');
    if (r.kind !== 'welcome') return;
    expect(r.firstName).toBe('Ada');
    expect(r.badge).toMatchObject({ name: 'Ada Nakamura', company: 'Graphwise', title: 'Ontologist' });
    expect(r.badge?.qr.d.length).toBeGreaterThan(100);
    expect(JSON.stringify(r)).not.toContain('qr-secret');
    const c = (await checkIn('event-door', 'reg_ada')).data();
    expect(c).toMatchObject({ registrationId: 'reg_ada', stationId: kioskDeviceId(ctx.stationId), operatorUid: ACTOR, kiosk: 'search' });
    const audit = await db.collection(COLLECTIONS.auditLog).where('action', '==', 'checkin.kiosk').get();
    expect(audit.size).toBe(1);
  });

  it('accepts an alternate address on the ticket', async () => {
    const ctx = await station();
    const r = await kioskConfirm(ctx, await handleFor(ctx, 'ada'), 'ada.n@alias.example');
    expect(r.kind).toBe('welcome');
  });

  it('a second check-in is "already", writes nothing new and prints no second badge', async () => {
    const ctx = await station();
    await kioskConfirm(ctx, await handleFor(ctx, 'cleo'), 'cleo@example.org');
    const first = (await checkIn('event-door', 'reg_cleo')).data();
    const again = await kioskConfirm(ctx, await handleFor(ctx, 'cleo'), 'cleo@example.org');
    expect(again).toEqual({ kind: 'already', firstName: 'Cleo' });
    expect((await checkIn('event-door', 'reg_cleo')).data()?.checkedInAt).toEqual(first?.checkedInAt);
  });

  it('a name alone checks nobody in, the domain alone is not enough, and three wrong addresses lock that person', async () => {
    const ctx = await station();
    const h = await handleFor(ctx, 'cleo');
    expect(await kioskConfirm(ctx, h, 'example.org')).toEqual({ kind: 'wrong-email', left: MAX_CONFIRM_FAILURES - 1 });
    expect(await kioskConfirm(ctx, h, 'cleo@example.com')).toEqual({ kind: 'wrong-email', left: MAX_CONFIRM_FAILURES - 2 });
    expect(await kioskConfirm(ctx, h, 'c@example.org')).toEqual({ kind: 'desk', reason: 'locked' });
    // Now even the right address is refused at the kiosk, on any kiosk.
    expect(await kioskConfirm(ctx, h, 'cleo@example.org')).toEqual({ kind: 'desk', reason: 'locked' });
    const other = await station();
    expect(await kioskConfirm(other, await handleFor(other, 'cleo'), 'cleo@example.org')).toEqual({ kind: 'desk', reason: 'locked' });
    expect((await checkIn('event-door', 'reg_cleo')).exists).toBe(false);
    expect((await db.collection(COLLECTIONS.auditLog).where('action', '==', 'kiosk.personLocked').get()).size).toBe(1);
  });

  it('caps wrong addresses across everybody at one kiosk', async () => {
    const ctx = await station();
    for (let i = 0; i < 20; i++) await reg(`reg_sam${i}`, { name: `Sam${i}x Jones`, email: `sam${i}@example.org` });
    resetScanCaches();
    // Handles taken first: once the cap is full, search pauses and hands out no more.
    const handles: string[] = [];
    for (let i = 0; i < 12; i++) handles.push(await handleFor(ctx, `sam${i}x`));
    const results: string[] = [];
    for (const h of handles) {
      const r = await kioskConfirm(ctx, h, 'guess@example.org');
      results.push(r.kind === 'desk' ? r.reason : r.kind);
    }
    expect(results.slice(0, 10).every((k) => k === 'wrong-email')).toBe(true);
    expect(results.slice(10)).toEqual(['busy', 'busy']);
    expect(await kioskSearch(ctx, 'sam15x')).toEqual({ kind: 'paused' });
  });

  it('holds the three-try lock when guesses race (T538)', async () => {
    const ctx = await station();
    const h = await handleFor(ctx, 'cleo');
    const wrong = Array.from({ length: 6 }, (_, i) => kioskConfirm(ctx, h, `guess${i}@example.org`));
    const results = await Promise.all([...wrong, kioskConfirm(ctx, h, 'cleo@example.org')]);
    const kinds = results.map((r) => (r.kind === 'desk' ? r.reason : r.kind));
    // Exactly three wrong addresses were counted, whatever the interleaving:
    // two answered "wrong" and the third locked; every later guess read a full counter.
    const counter = (await db.collection(COLLECTIONS.rateLimits).doc(limitId('kiosk-person', 'fail', 'reg_cleo')).get()).data();
    expect((Object.values(counter!.windows)[0] as { count: number }).count).toBe(MAX_CONFIRM_FAILURES);
    expect(kinds.slice(0, 6).filter((k) => k === 'wrong-email')).toHaveLength(MAX_CONFIRM_FAILURES - 1);
    expect(kinds.slice(0, 6).every((k) => k === 'wrong-email' || k === 'locked')).toBe(true);
    // The right address got in only if it was judged before the third wrong one.
    const checkedIn = (await checkIn('event-door', 'reg_cleo')).exists;
    expect(kinds[6]).toBe(checkedIn ? 'welcome' : 'locked');
  });

  it('caps wrong addresses per kiosk per day, then pauses name search there and points to the desk (T538)', async () => {
    const ctx = await station();
    const dayCap = CONFIRM_FAILURE_CAPS.find((c) => c.windowMs === 24 * 60 * 60_000)!.max;
    expect(dayCap).toBeLessThanOrEqual(100);
    const people = Math.ceil(dayCap / MAX_CONFIRM_FAILURES) + 1;
    for (let i = 0; i < people; i++) await reg(`reg_day${i}`, { name: `Dee${i}q Jones`, email: `dee${i}@example.org` });
    resetScanCaches();
    // One wrong address every 14 minutes: the minute and hour caps never bite, only the day cap.
    const t0 = Date.now();
    const at = (n: number) => new Date(t0 + n * 14 * 60_000);
    for (let n = 0; n < dayCap; n++) {
      const found = await kioskSearch(ctx, `dee${Math.floor(n / MAX_CONFIRM_FAILURES)}q`, at(n));
      if (found.kind !== 'found') throw new Error(`search ${n}: ${found.kind}`);
      const r = await kioskConfirm(ctx, found.matches[0].handle, `nope${n}@example.org`, at(n));
      expect(['wrong-email', 'desk']).toContain(r.kind);
    }
    // Still the same day: name search is paused at this kiosk, so it offers nobody to lock out.
    expect(await kioskSearch(ctx, 'cleo', at(dayCap))).toEqual({ kind: 'paused' });
    // Scanning still works while name search is paused.
    const qr = (await db.collection(COLLECTIONS.registrations).doc('reg_cleo').get()).data()!.qrSecret as string;
    expect((await kioskScan(ctx, qr)).kind).toBe('welcome');
    // Another kiosk is not affected.
    const other = await station();
    expect((await kioskSearch(other, 'adam')).kind).toBe('found');
  });

  it('refuses a handle from another kiosk, or a forged one', async () => {
    const ctx = await station();
    const other = await station();
    const h = await handleFor(ctx, 'cleo');
    expect(await kioskConfirm(other, h, 'cleo@example.org')).toEqual({ kind: 'desk', reason: 'expired' });
    expect(await kioskConfirm(ctx, 'reg_cleo', 'cleo@example.org')).toEqual({ kind: 'desk', reason: 'expired' });
    expect((await checkIn('event-door', 'reg_cleo')).exists).toBe(false);
  });

  it('prints no badge when the kiosk was set up without badges', async () => {
    const ctx = await station('event-door', false);
    const r = await kioskConfirm(ctx, await handleFor(ctx, 'cleo'), 'cleo@example.org');
    expect(r).toEqual({ kind: 'welcome', firstName: 'Cleo' });
  });
});

describe('scanning at the kiosk', () => {
  it('a badge QR checks in, logs the scan and prints the badge', async () => {
    const ctx = await station();
    const r = await kioskScan(ctx, 'qr-secret-reg_cleo-0123456789abcdefghij');
    expect(r.kind).toBe('welcome');
    expect((await checkIn('event-door', 'reg_cleo')).data()).toMatchObject({ kiosk: 'scan', stationId: kioskDeviceId(ctx.stationId) });
    const scans = await db.collection(COLLECTIONS.scanEvents).where('deviceId', '==', kioskDeviceId(ctx.stationId)).get();
    expect(scans.docs.map((d) => d.data().result)).toEqual(['ok']);
  });

  it('a claim code is not accepted at an unattended kiosk', async () => {
    const ctx = await station();
    expect(await kioskScan(ctx, 'ADA123')).toEqual({ kind: 'desk', reason: 'unknown' });
    expect((await checkIn('event-door', 'reg_ada')).exists).toBe(false);
  });

  it('a cancelled ticket goes to the desk and is not checked in', async () => {
    const ctx = await station();
    expect(await kioskScan(ctx, 'qr-secret-reg_bram-0123456789abcdefghij')).toEqual({ kind: 'desk', reason: 'cancelled' });
    expect((await checkIn('event-door', 'reg_bram')).exists).toBe(false);
  });
});

describe('the counts include kiosk check-ins', () => {
  it('on the list, on the Main Door for a Day list, and split by kiosk', async () => {
    const ctx = await station('day-2027-05-04');
    await kioskScan(ctx, 'qr-secret-reg_cleo-0123456789abcdefghij');
    await kioskConfirm(ctx, await handleFor(ctx, 'ada'), 'ada@graphwise.example');
    const counts = await countCheckIns(['day-2027-05-04', 'event-door']);
    expect(counts.get('day-2027-05-04')).toBe(2);
    expect(counts.get('event-door')).toBe(2);
    expect((await checkIn('event-door', 'reg_cleo')).data()?.mirroredFrom).toBe('day-2027-05-04');
    expect(Object.fromEntries(await kioskCheckInCounts('day-2027-05-04'))).toEqual({
      [kioskDeviceId(ctx.stationId)]: { scan: 1, search: 1 },
    });
  });
});

describe('the exit PIN', () => {
  it('counts wrong tries on the server, locks for 15 minutes, and then lets the right PIN out', async () => {
    const ctx = await station();
    const t0 = new Date();
    expect(await tryPin(ctx, '1111', t0)).toEqual({ ok: false, locked: false, left: 4 });
    for (let i = 0; i < 3; i++) await tryPin(ctx, '1111', t0);
    expect(await tryPin(ctx, '1111', t0)).toEqual({ ok: false, locked: true, left: 0 });
    expect(await tryPin(ctx, '2468', new Date(t0.getTime() + 60_000))).toEqual({ ok: false, locked: true, left: 0 });
    expect((await db.collection(COLLECTIONS.auditLog).where('action', '==', 'kiosk.pinLocked').get()).size).toBe(1);
    expect(await getStation(ctx.stationId)).not.toBeNull();
    expect(await tryPin(ctx, '2468', new Date(t0.getTime() + 16 * 60_000))).toMatchObject({ ok: true });
    expect(await getStation(ctx.stationId)).toBeNull();
  });

  it('an ended station releases nothing, counts nothing and audits one exit, however many PINs race (T542)', async () => {
    const ctx = await station();
    const results = await Promise.all([
      ...Array.from({ length: 6 }, () => tryPin(ctx, '2468')),
      ...Array.from({ length: 3 }, () => tryPin(ctx, '1111')),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await db.collection(COLLECTIONS.auditLog).where('action', '==', 'kiosk.exit').get()).size).toBe(1);
    expect(await tryPin(ctx, '2468')).toEqual({ ok: false, locked: false, left: 0, ended: true });
    expect(await tryPin(ctx, '1111')).toEqual({ ok: false, locked: false, left: 0, ended: true });
    expect((await db.collection(COLLECTIONS.auditLog).where('action', '==', 'kiosk.exit').get()).size).toBe(1);
  });
});

describe('kiosk mode locks the dashboard', () => {
  async function signInOwner() {
    const epoch = 'epoch-1';
    await db
      .collection(COLLECTIONS.ownerSessions)
      .doc(createHash('sha256').update(ACTOR).digest('hex'))
      .set({ epoch });
    jar.set(SESSION_COOKIE, encodeSession(SECRET, newSession({ email: ACTOR, epoch, roles: ['owner'], keep: false, now: Date.now() })));
  }

  it('moves the session out of the session cookie, and only the PIN path puts it back', async () => {
    await signInOwner();
    expect((await currentAccess())?.email).toBe(ACTOR);
    const ctx = await station();
    await enterKiosk(ctx.stationId);
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect(jar.has(KIOSK_COOKIE)).toBe(true);
    // Every dashboard page and action asks currentAccess(): nobody is signed in.
    expect(await currentAccess()).toBeNull();
    expect(await currentKiosk()).toEqual({ stationId: ctx.stationId, actor: ACTOR });
    // Clearing the kiosk cookie leaves a signed-out browser, not an open dashboard.
    const saved = jar.get(KIOSK_COOKIE)!;
    jar.delete(KIOSK_COOKIE);
    expect(await currentAccess()).toBeNull();
    jar.set(KIOSK_COOKIE, saved);
    const verdict = await tryPin(ctx, '2468');
    if (!verdict.ok) throw new Error('PIN refused');
    await exitKiosk(verdict.sealed);
    expect(jar.has(KIOSK_COOKIE)).toBe(false);
    expect((await currentAccess())?.email).toBe(ACTOR);
    // The held session left the server with the PIN exit, and the station ended.
    expect((await db.collection(COLLECTIONS.kioskStations).doc(ctx.stationId).get()).data()?.heldSession).toBeUndefined();
    expect(await getStation(ctx.stationId)).toBeNull();
  });

  it('nothing in the kiosk cookie is a usable dashboard session (T538)', async () => {
    await signInOwner();
    const original = jar.get(SESSION_COOKIE)!;
    const ctx = await station();
    await enterKiosk(ctx.stationId);
    const cookie = jar.get(KIOSK_COOKIE)!;
    // The session is nowhere in the cookie, in any encoding.
    const [payload, mac] = cookie.split('.');
    const decoded = Buffer.from(payload, 'base64url').toString();
    for (const part of original.split('.')) {
      expect(cookie).not.toContain(part);
      expect(decoded).not.toContain(part);
    }
    // Every piece of it, set as the session cookie, signs nobody in.
    const body = JSON.parse(decoded) as Record<string, string>;
    expect(Object.keys(body).sort()).toEqual(['key', 'stationId']);
    const candidates = [cookie, payload, mac, decoded, ...Object.values(body), `${body.key}.${mac}`, `${payload}.${body.key}`];
    for (const value of candidates) {
      jar.set(SESSION_COOKIE, value);
      expect(await currentAccess()).toBeNull();
    }
    jar.delete(SESSION_COOKIE);
    // The server copy is sealed: not the session either, and useless without this cookie's key.
    const held = (await db.collection(COLLECTIONS.kioskStations).doc(ctx.stationId).get()).data()?.heldSession as string;
    expect(held).toBeTruthy();
    expect(held).not.toContain(original);
    jar.set(SESSION_COOKIE, held);
    expect(await currentAccess()).toBeNull();
    jar.delete(SESSION_COOKIE);
    // A cookie re-signed with a different key cannot open it: currentKiosk() needs both halves.
    const { encodeKioskCookie } = await import('@/lib/kiosk-core');
    jar.set(KIOSK_COOKIE, encodeKioskCookie(SECRET, { stationId: ctx.stationId, key: newKioskKey() }));
    expect(await currentKiosk()).toBeNull();
    // And a sealed session handed to exitKiosk() from the wrong browser restores nothing.
    await exitKiosk(held);
    expect(jar.has(SESSION_COOKIE)).toBe(false);
  });

  it('forgetting a dead kiosk ends the station and throws its held session away', async () => {
    await signInOwner();
    const ctx = await station();
    await enterKiosk(ctx.stationId);
    await db.collection(COLLECTIONS.ownerSessions).doc(createHash('sha256').update(ACTOR).digest('hex')).set({ epoch: 'epoch-2' });
    expect(await currentKiosk()).toBeNull();
    await forgetKiosk();
    expect(jar.has(KIOSK_COOKIE)).toBe(false);
    const doc = (await db.collection(COLLECTIONS.kioskStations).doc(ctx.stationId).get()).data();
    expect(doc?.heldSession).toBeUndefined();
    expect(doc?.endedAt).toBeTruthy();
  });

  it('a kiosk cookie for another station cannot be forged', async () => {
    await signInOwner();
    const ctx = await station();
    await enterKiosk(ctx.stationId);
    const [payload, mac] = jar.get(KIOSK_COOKIE)!.split('.');
    const body = JSON.parse(Buffer.from(payload, 'base64url').toString());
    jar.set(KIOSK_COOKIE, `${Buffer.from(JSON.stringify({ ...body, stationId: 'other' })).toString('base64url')}.${mac}`);
    expect(await currentKiosk()).toBeNull();
  });

  it('"Sign out on all devices" stops the kiosk too, and the station is marked ended at once (T542)', async () => {
    await signInOwner();
    const ctx = await station();
    await enterKiosk(ctx.stationId);
    await db.collection(COLLECTIONS.ownerSessions).doc(createHash('sha256').update(ACTOR).digest('hex')).set({ epoch: 'epoch-2' });
    expect(await currentKiosk()).toBeNull();
    // The next kiosk call noticed: no Sign in press needed for the dashboard to show it ended.
    const doc = (await db.collection(COLLECTIONS.kioskStations).doc(ctx.stationId).get()).data();
    expect(doc?.endedAt).toBeTruthy();
    expect(doc?.heldSession).toBeUndefined();
    expect(await getStation(ctx.stationId)).toBeNull();
  });
});

describe('the middleware sends a kiosk browser back to the kiosk', () => {
  it('redirects a page, refuses a post elsewhere, and leaves the kiosk path alone', async () => {
    const { NextRequest } = await import('../../apps/organizer/node_modules/next/server.js');
    const { middleware } = await import('@/middleware');
    const { encodeKioskCookie, KIOSK_PATH } = await import('@/lib/kiosk-core');
    const cookie = `${KIOSK_COOKIE}=${encodeKioskCookie(SECRET, { stationId: 'st1', key: newKioskKey() })}`;
    const req = (path: string, method = 'GET') =>
      new NextRequest(`http://localhost:3100${path}`, { method, headers: { cookie } });

    const page = middleware(req('/tickets/orders'));
    expect(page.status).toBe(307);
    expect(new URL(page.headers.get('location')!).pathname).toBe(KIOSK_PATH);
    expect(new URL(middleware(req('/login')).headers.get('location')!).pathname).toBe(KIOSK_PATH);
    expect(middleware(req('/tickets/orders', 'POST')).status).toBe(403);
    expect(middleware(req(KIOSK_PATH)).headers.get('location')).toBeNull();
    expect(middleware(req(KIOSK_PATH, 'POST')).status).toBe(200);

    // Behind Apache, Next sees localhost; the redirect must still name the dashboard (T542).
    const proxied = (headers: Record<string, string>) =>
      middleware(new NextRequest(`http://localhost:3100/tickets/orders`, { headers: { cookie, ...headers } }));
    for (const res of [
      proxied({ host: 'dashboard.knowledgegraph.tech' }),
      proxied({ host: '127.0.0.1:3100', 'x-forwarded-host': 'dashboard.knowledgegraph.tech', 'x-forwarded-proto': 'https' }),
      proxied({ host: 'evil.example' }),
    ]) {
      expect(res.status).toBe(307);
      const to = new URL(res.headers.get('location')!);
      expect(to.origin).toBe('https://dashboard.knowledgegraph.tech');
      expect(to.pathname).toBe(KIOSK_PATH);
      expect(to.hostname).not.toBe('localhost');
    }

    // A router fetch is refused with plain text, so Next falls back to a full page load
    // rather than following a redirect softly with the dashboard's data still in the page.
    const rsc = middleware(new NextRequest('http://localhost:3100/attendees/check-in-and-checkout/kiosk-check-in', { headers: { cookie, 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' } }));
    expect(rsc.status).toBe(409);
    expect(rsc.headers.get('location')).toBeNull();
    expect(rsc.headers.get('content-type')).toContain('text/plain');
    const nav = middleware(new NextRequest('http://localhost:3100/tickets/orders', { headers: { cookie, 'sec-fetch-mode': 'navigate' } }));
    expect(nav.status).toBe(307);

    // A forged kiosk cookie is ignored, so it cannot be used to trap a browser either way.
    const forged = new NextRequest('http://localhost:3100/tickets/orders', { headers: { cookie: `${KIOSK_COOKIE}=forged.value` } });
    expect(middleware(forged).headers.get('location')).toBeNull();
  });
});
