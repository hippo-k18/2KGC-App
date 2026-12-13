/**
 * T566: the website's `/api/app/sponsor-events` and `/api/app/passport/*`
 * routes against the Firestore and Auth emulators, with real ID tokens and the
 * real route handlers.
 *
 * Every test uses its own uids and ids rather than clearing the emulator,
 * because the dashboard project in this config may share it.
 *
 *   npm run test:sponsor-roi
 */
import { NextRequest } from '../../apps/web/node_modules/next/server.js';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  COLLECTIONS,
  EVENT_ID,
  SPONSOR_EVENT_CAPS,
  eventDay,
  eventKey,
  sponsorEventsDocId,
  stampId,
} from '@kgc/shared';
import { POST as eventsRoute } from '@/app/api/app/sponsor-events/route';
import { POST as stampRoute } from '@/app/api/app/passport/stamp/route';
import { POST as migrateRoute } from '@/app/api/app/passport/migrate/route';
import { adminAuth, db } from '@/lib/firestore';

const AUTH_EMULATOR = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '';
const RUN = Math.random().toString(36).slice(2, 8);

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !AUTH_EMULATOR) {
    throw new Error('These tests need the Firestore and Auth emulators. Run them with: npm run test:sponsor-roi');
  }
});

async function idTokenFor(uid: string): Promise<string> {
  const custom = await adminAuth().createCustomToken(uid);
  const res = await fetch(
    `http://${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: custom, returnSecureToken: true }) },
  );
  const json = (await res.json()) as { idToken?: string };
  if (!json.idToken) throw new Error(`no id token: ${JSON.stringify(json)}`);
  return json.idToken;
}

async function account(tag: string, extra: Record<string, unknown> = {}) {
  const uid = `u-${tag}-${RUN}`;
  await adminAuth().createUser({ uid, email: `${tag}-${RUN}@roi.test`, emailVerified: true });
  await adminAuth().setCustomUserClaims(uid, { registered: true, roles: ['attendee'], ...extra });
  return { uid, token: await idTokenFor(uid) };
}

const post = (route: (req: NextRequest) => Promise<Response>, token: string | null, body: unknown) =>
  route(
    new NextRequest('https://www.knowledgegraph.tech/api/app/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    }),
  );
const json = async (res: Response) => ({ status: res.status, body: (await res.json()) as Record<string, any> });

const SP = `acme-${RUN}`;
const OTHER = `beta-${RUN}`;
const BANNER = `ban-${RUN}`;
const AGENDA_ONLY = `bag-${RUN}`;
const CODE = (() => {
  // A valid 8-letter code unique to this run.
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 8; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
})();

beforeAll(async () => {
  const d = db();
  await d.collection(COLLECTIONS.sponsors).doc(SP).set({ eventId: EVENT_ID, name: 'Acme', tier: 'gold', exhibitor: true, boothLocation: '12' });
  await d.collection(COLLECTIONS.sponsors).doc(OTHER).set({ eventId: EVENT_ID, name: 'Beta', tier: 'silver' });
  await d.collection(COLLECTIONS.sponsorBanners).doc(BANNER).set({
    eventId: EVENT_ID, sponsorId: SP, imageURL: 'https://x/a.png', link: 'sponsor', placements: ['home', 'community'], active: true,
  });
  await d.collection(COLLECTIONS.sponsorBanners).doc(AGENDA_ONLY).set({
    eventId: EVENT_ID, sponsorId: SP, imageURL: 'https://x/b.png', link: 'sponsor', placements: ['agenda'], active: true,
  });
  await d.collection(COLLECTIONS.boothCodes).doc(CODE).set({ boothId: SP, boothName: 'Acme', kind: 'sponsor', createdAt: new Date() });
});

describe('POST /api/app/sponsor-events', () => {
  it('adds a batch to today’s document for this person, capped per key', async () => {
    const me = await account('viewer');
    const line = { sponsorId: SP, placement: 'home', kind: 'impression', bannerId: BANNER, count: 40 };
    const first = await json(await post(eventsRoute, me.token, { events: [line, { sponsorId: SP, placement: 'profile', kind: 'profile' }] }));
    expect(first).toEqual({ status: 200, body: { outcome: 'recorded', added: 41 } });
    const second = await json(await post(eventsRoute, me.token, { events: [line] }));
    expect(second.body.added).toBe(SPONSOR_EVENT_CAPS.impression - 40);
    const third = await json(await post(eventsRoute, me.token, { events: [line] }));
    expect(third.body).toEqual({ outcome: 'capped', added: 0 });

    const doc = await db().collection(COLLECTIONS.sponsorEvents).doc(sponsorEventsDocId(eventDay(new Date()), me.uid)).get();
    expect(doc.data()?.who).toBe(me.uid);
    expect(doc.data()?.counts).toEqual({
      [eventKey({ sponsorId: SP, placement: 'home', kind: 'impression', bannerId: BANNER })]: SPONSOR_EVENT_CAPS.impression,
      [eventKey({ sponsorId: SP, placement: 'profile', kind: 'profile' })]: 1,
    });
  });

  it('ignores invented banners, wrong sponsors, wrong placements and unknown sponsors', async () => {
    const me = await account('forger');
    const res = await json(
      await post(eventsRoute, me.token, {
        events: [
          { sponsorId: SP, placement: 'home', kind: 'impression', bannerId: `made-up-${RUN}`, count: 60 },
          { sponsorId: OTHER, placement: 'home', kind: 'impression', bannerId: BANNER, count: 60 },
          { sponsorId: SP, placement: 'home', kind: 'impression', bannerId: AGENDA_ONLY, count: 60 },
          { sponsorId: `nobody-${RUN}`, placement: 'profile', kind: 'profile', count: 5 },
        ],
      }),
    );
    expect(res.body).toEqual({ outcome: 'ignored', added: 0 });
    const doc = await db().collection(COLLECTIONS.sponsorEvents).doc(sponsorEventsDocId(eventDay(new Date()), me.uid)).get();
    expect(doc.exists).toBe(false);
  });

  it('refuses without a token and for the demo account', async () => {
    expect((await post(eventsRoute, null, { events: [] })).status).toBe(401);
    const demo = await account('demo', { demo: true });
    expect((await post(eventsRoute, demo.token, { events: [] })).status).toBe(403);
  });
});

describe('POST /api/app/passport/stamp', () => {
  it('stamps once from the QR payload or the typed code, then says already', async () => {
    const me = await account('stamper');
    const first = await json(await post(stampRoute, me.token, { code: `kgc-booth:${CODE}` }));
    expect(first).toEqual({ status: 200, body: { outcome: 'stamped', boothId: SP, boothName: 'Acme' } });
    const typed = `${CODE.slice(0, 4).toLowerCase()}-${CODE.slice(4)}`;
    expect((await json(await post(stampRoute, me.token, { code: typed }))).body.outcome).toBe('already');

    const stamp = (await db().collection(COLLECTIONS.passportStamps).doc(stampId(me.uid, SP)).get()).data();
    expect(stamp).toMatchObject({ uid: me.uid, boothId: SP, boothName: 'Acme', source: 'scan', eventId: EVENT_ID, day: eventDay(new Date()) });
  });

  it('refuses an unknown or malformed code and writes nothing', async () => {
    const me = await account('guesser');
    expect((await json(await post(stampRoute, me.token, { code: 'ZZZZ2222' }))).status).toBe(404);
    expect((await json(await post(stampRoute, me.token, { code: 'hello' }))).status).toBe(400);
    const mine = await db().collection(COLLECTIONS.passportStamps).where('uid', '==', me.uid).get();
    expect(mine.size).toBe(0);
  });

  it('limits guessing to 60 tries an hour, wrong codes included', async () => {
    const me = await account('brute');
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await post(stampRoute, me.token, { code: 'ZZZZ2222' })).status;
    expect(last).toBe(429);
  });

  it('turns a carried-over stamp into a scanned one', async () => {
    const me = await account('upgrader');
    await db().collection(COLLECTIONS.passportStamps).doc(stampId(me.uid, SP)).set({
      eventId: EVENT_ID, uid: me.uid, boothId: SP, boothName: 'Acme', source: 'device', day: '2026-12-01', createdAt: new Date(),
    });
    expect((await json(await post(stampRoute, me.token, { code: CODE }))).body.outcome).toBe('stamped');
    const stamp = (await db().collection(COLLECTIONS.passportStamps).doc(stampId(me.uid, SP)).get()).data();
    expect(stamp?.source).toBe('scan');
  });
});

describe('POST /api/app/passport/migrate', () => {
  it('carries over listed booths only, as device stamps, and never downgrades a scan', async () => {
    const me = await account('migrant');
    await post(stampRoute, me.token, { code: CODE });
    const listing = `ex-${RUN}`;
    await db().collection(COLLECTIONS.exhibitorListings).doc(listing).set({ eventId: EVENT_ID, name: 'Listing Co', boothNumber: '40' });

    const res = await json(await post(migrateRoute, me.token, { boothIds: [SP, listing, OTHER, `sample-${RUN}`, '../bad'] }));
    expect(res.body).toEqual({ outcome: 'carried', carried: 1 });

    const scanned = (await db().collection(COLLECTIONS.passportStamps).doc(stampId(me.uid, SP)).get()).data();
    expect(scanned?.source).toBe('scan');
    const carried = (await db().collection(COLLECTIONS.passportStamps).doc(stampId(me.uid, listing)).get()).data();
    expect(carried).toMatchObject({ source: 'device', boothName: 'Listing Co' });
    // Beta is a sponsor without a booth, so it is not in the passport.
    expect((await db().collection(COLLECTIONS.passportStamps).doc(stampId(me.uid, OTHER)).get()).exists).toBe(false);
  });
});
