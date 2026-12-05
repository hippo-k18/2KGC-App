/**
 * In-app feedback (T481): `feedback/{id}` in Firestore and
 * `feedback/{uid}/{id}.png` in Storage, against the real rules files.
 *
 * The attendee path is create-only, with every key pinned; organizers read and
 * move `status`, and nothing else. The document under test is built by the
 * same `buildFeedbackPayload()` the app uses, so a drift between the app and
 * the rules fails here rather than on a phone.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  FEEDBACK_COMMENT_MAX,
  FEEDBACK_IMAGE_MAX_BYTES,
  buildFeedbackPayload,
  feedbackImagePath,
} from '@kgc/shared';

const A = 'attendeeA';
const B = 'attendeeB';
const ORG = 'organizerU';
const DEMO = 'demoU';
const ID = 'AbCdEfGhIjKlMnOpQrSt';
const ID2 = 'ZyXwVuTsRqPoNmLkJiHg';

let env: RulesTestEnvironment;

const attendee = (uid: string, extra: Record<string, unknown> = {}) => ({
  registered: true,
  roles: ['attendee'],
  email: `${uid}@kgc.test`,
  email_verified: true,
  ...extra,
});
const orgClaims = () => ({ ...attendee(ORG), roles: ['attendee', 'organizer'] });

const as = (uid: string, extra: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, attendee(uid, extra)).firestore();
const asOrg = () => env.authenticatedContext(ORG, orgClaims()).firestore();
const asDemo = () => env.authenticatedContext(DEMO, attendee(DEMO, { demo: true })).firestore();
const asNoTicket = (uid: string) =>
  env.authenticatedContext(uid, { email: `${uid}@kgc.test`, email_verified: true }).firestore();

const payload = (uid: string, id = ID, over: Record<string, unknown> = {}) => ({
  ...buildFeedbackPayload({
    id,
    uid,
    comment: 'The Save button is under the keyboard.',
    screen: '/agenda/s1',
    deviceModel: 'iPhone 17 Pro',
    os: 'ios',
    osVersion: '27.0',
    appVersion: '1.0.0',
    buildNumber: '3',
  }),
  createdAt: serverTimestamp(),
  ...over,
});

type Db = ReturnType<typeof as>;

/**
 * Send the way the app does (round 2): the feedback document and the
 * sender's `feedbackLimits` document in one batch. With no `limit`, the
 * limit write is a first send (a new day, count 1).
 */
const send = (db: Db, caller: string, id: string, data: Record<string, unknown>, limit?: Record<string, unknown>) => {
  const b = writeBatch(db);
  b.set(doc(db, `feedback/${id}`), data);
  b.set(
    doc(db, `feedbackLimits/${caller}`),
    limit ?? { lastAt: serverTimestamp(), windowStart: serverTimestamp(), count: 1, lastId: id },
  );
  return b.commit();
};

beforeAll(async () => {
  env = await initializeTestEnvironment({
    // The emulator's own project: Storage's `firestore.get` reads the Firestore
    // emulator under that id, not under the test environment's.
    projectId: process.env.GCLOUD_PROJECT || `demo-kgc-rules-t481-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
    storage: { rules: readFileSync(resolve(__dirname, '../../storage.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

describe('firestore: feedback', () => {
  beforeEach(async () => {
    await env.clearFirestore();
  });

  const seed = async (id = ID2, data: Record<string, unknown> = {}) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `feedback/${id}`), {
        ...payload(B, id),
        createdAt: new Date(),
        ...data,
      });
    });

  it('a ticket holder can send their own feedback, built the way the app builds it', async () => {
    await assertSucceeds(send(as(A), A, ID, payload(A)));
  });

  it('an empty comment is allowed (the circles can say it), and one at the limit', async () => {
    await assertSucceeds(send(as(A), A, ID, payload(A, ID, { comment: '' })));
    await assertSucceeds(
      send(as(B), B, ID2, payload(B, ID2, { comment: 'x'.repeat(FEEDBACK_COMMENT_MAX) })),
    );
  });

  it('refuses a comment one over the limit', async () => {
    await assertFails(
      send(as(A), A, ID, payload(A, ID, { comment: 'x'.repeat(FEEDBACK_COMMENT_MAX + 1) })),
    );
  });

  it('a comment of emoji cut by the app still fits the rule', async () => {
    const built = buildFeedbackPayload({
      id: ID, uid: A, comment: '😀'.repeat(3000), screen: '/home', deviceModel: '', os: 'android',
      osVersion: 15, appVersion: '1.0.0', buildNumber: 3,
    });
    await assertSucceeds(send(as(A), A, ID, { ...built, createdAt: serverTimestamp() }));
  });

  it('refuses feedback in someone else’s name, or naming someone else’s image', async () => {
    await assertFails(send(as(B), B, ID, payload(A)));
    await assertFails(
      send(as(A), A, ID, payload(A, ID, { imagePath: feedbackImagePath(B, ID) })),
    );
    await assertFails(
      send(as(A), A, ID, payload(A, ID, { imagePath: feedbackImagePath(A, ID2) })),
    );
    await assertFails(
      send(as(A), A, ID, payload(A, ID, { imagePath: `feedback/${A}/${ID}.jpg` })),
    );
  });

  it('refuses a status other than new, and a client clock', async () => {
    await assertFails(send(as(A), A, ID, payload(A, ID, { status: 'done' })));
    await assertFails(send(as(A), A, ID, payload(A, ID, { createdAt: new Date() })));
  });

  it('refuses an extra key and a missing key', async () => {
    await assertFails(send(as(A), A, ID, payload(A, ID, { name: 'Ada' })));
    const { screen: _s, ...missing } = payload(A);
    await assertFails(send(as(A), A, ID, missing));
  });

  it('refuses wrong types and oversized fields', async () => {
    for (const over of [
      { comment: ['a', 'b'] },
      { os: 'web' },
      { screen: '' },
      { screen: 'x'.repeat(201) },
      { deviceModel: 'x'.repeat(101) },
      { osVersion: 27 },
      { appVersion: 'x'.repeat(41) },
      { buildNumber: 3 },
    ]) {
      await assertFails(send(as(A), A, ID, payload(A, ID, over)));
    }
  });

  it('refuses an id that is not a 20-character auto id', async () => {
    const id = 'short';
    await assertFails(
      send(as(A), A, id, { ...payload(A), imagePath: `feedback/${A}/${id}.png` }),
    );
  });

  it('refuses an account with no ticket, and nobody signed in', async () => {
    await assertFails(send(asNoTicket(A), A, ID, payload(A)));
    await assertFails(send(env.unauthenticatedContext().firestore(), A, ID, payload(A)));
  });

  it('a sender cannot read, overwrite, edit or delete what they sent', async () => {
    await seed(ID2, { uid: A, imagePath: feedbackImagePath(A, ID2) });
    await assertFails(getDoc(doc(as(A), `feedback/${ID2}`)));
    await assertFails(getDocs(collection(as(A), 'feedback')));
    await assertFails(send(as(A), A, ID2, payload(A, ID2)));
    await assertFails(updateDoc(doc(as(A), `feedback/${ID2}`), { comment: 'changed' }));
    await assertFails(updateDoc(doc(as(A), `feedback/${ID2}`), { status: 'done' }));
    await assertFails(deleteDoc(doc(as(A), `feedback/${ID2}`)));
  });

  it('other attendees cannot read it either', async () => {
    await seed();
    await assertFails(getDoc(doc(as(A), `feedback/${ID2}`)));
    await assertFails(getDocs(collection(as(A), 'feedback')));
  });

  it('an organizer can read the queue and one item', async () => {
    await seed();
    await assertSucceeds(getDoc(doc(asOrg(), `feedback/${ID2}`)));
    const snap = await assertSucceeds(getDocs(collection(asOrg(), 'feedback')));
    expect(snap.size).toBe(1);
  });

  it('an organizer moves status between new and done, and changes nothing else', async () => {
    await seed();
    await assertSucceeds(updateDoc(doc(asOrg(), `feedback/${ID2}`), { status: 'done' }));
    await assertSucceeds(updateDoc(doc(asOrg(), `feedback/${ID2}`), { status: 'new' }));
    await assertFails(updateDoc(doc(asOrg(), `feedback/${ID2}`), { status: 'archived' }));
    await assertFails(updateDoc(doc(asOrg(), `feedback/${ID2}`), { comment: 'edited' }));
    await assertFails(updateDoc(doc(asOrg(), `feedback/${ID2}`), { status: 'done', uid: A }));
    await assertFails(deleteDoc(doc(asOrg(), `feedback/${ID2}`)));
  });

  it('an organizer role without a ticket claim reads nothing', async () => {
    await seed();
    const db = env.authenticatedContext(ORG, { email: 'o@kgc.test', roles: ['organizer'] }).firestore();
    await assertFails(getDoc(doc(db, `feedback/${ID2}`)));
  });

  describe('the per-attendee cap (feedbackLimits)', () => {
    const ago = (ms: number) => Timestamp.fromMillis(Date.now() - ms);
    const S = 1000, M = 60 * S, H = 60 * M;
    const seedLimit = (uid: string, d: { lastAt: Timestamp; windowStart: Timestamp; count: number }) =>
      env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `feedbackLimits/${uid}`), { ...d, lastId: ID2 });
      });
    const next = (windowStart: Timestamp | ReturnType<typeof serverTimestamp>, count: number, id = ID) => ({
      lastAt: serverTimestamp(), windowStart, count, lastId: id,
    });

    it('refuses a feedback document written without the limit write', async () => {
      await assertFails(setDoc(doc(as(A), `feedback/${ID}`), payload(A)));
    });

    it('one limit write admits one document: two in a batch are refused', async () => {
      const db = as(A);
      const b = writeBatch(db);
      b.set(doc(db, `feedback/${ID}`), payload(A, ID));
      b.set(doc(db, `feedback/${ID2}`), payload(A, ID2));
      b.set(doc(db, `feedbackLimits/${A}`), next(serverTimestamp(), 1, ID));
      await assertFails(b.commit());
    });

    it('refuses a limit write that names another document', async () => {
      await assertFails(send(as(A), A, ID, payload(A), next(serverTimestamp(), 1, ID2)));
    });

    it('asks for 30 seconds between two sends', async () => {
      const windowStart = ago(H);
      await seedLimit(A, { lastAt: ago(10 * S), windowStart, count: 3 });
      await assertFails(send(as(A), A, ID, payload(A), next(windowStart, 4)));
      await seedLimit(A, { lastAt: ago(31 * S), windowStart, count: 3 });
      await assertSucceeds(send(as(A), A, ID, payload(A), next(windowStart, 4)));
    });

    it('stops at 20 in a day, and a fresh day cannot be claimed early', async () => {
      const windowStart = ago(H);
      await seedLimit(A, { lastAt: ago(M), windowStart, count: 20 });
      await assertFails(send(as(A), A, ID, payload(A), next(windowStart, 21)));
      await assertFails(send(as(A), A, ID, payload(A), next(serverTimestamp(), 1)));
      await seedLimit(A, { lastAt: ago(M), windowStart, count: 19 });
      await assertSucceeds(send(as(A), A, ID, payload(A), next(windowStart, 20)));
    });

    it('starts a new day once 24 hours have passed', async () => {
      const windowStart = ago(25 * H);
      await seedLimit(A, { lastAt: ago(2 * H), windowStart, count: 20 });
      await assertFails(send(as(A), A, ID, payload(A), next(windowStart, 21)));
      await assertSucceeds(send(as(A), A, ID, payload(A), next(serverTimestamp(), 1)));
    });

    it('the count cannot be wound back, skipped or the day moved', async () => {
      const windowStart = ago(H);
      await seedLimit(A, { lastAt: ago(M), windowStart, count: 5 });
      await assertFails(send(as(A), A, ID, payload(A), next(windowStart, 5)));
      await assertFails(send(as(A), A, ID, payload(A), next(windowStart, 7)));
      await assertFails(send(as(A), A, ID, payload(A), next(ago(30 * M), 6)));
      await assertFails(send(as(A), A, ID, payload(A), { ...next(windowStart, 6), lastAt: ago(0) }));
      await assertFails(send(as(A), A, ID, payload(A), { ...next(windowStart, 6), extra: true }));
    });

    it('a first send must start at count 1, now', async () => {
      await assertFails(send(as(A), A, ID, payload(A), next(serverTimestamp(), 0)));
      await assertFails(send(as(A), A, ID, payload(A), next(ago(H), 1)));
    });

    it('only the owner reads their limit; nobody lists or deletes; others cannot write it', async () => {
      await seedLimit(A, { lastAt: ago(M), windowStart: ago(H), count: 2 });
      await assertSucceeds(getDoc(doc(as(A), `feedbackLimits/${A}`)));
      await assertFails(getDoc(doc(as(B), `feedbackLimits/${A}`)));
      await assertFails(getDocs(collection(as(A), 'feedbackLimits')));
      await assertFails(deleteDoc(doc(as(A), `feedbackLimits/${A}`)));
      await assertFails(setDoc(doc(as(B), `feedbackLimits/${A}`), next(serverTimestamp(), 1)));
      // A limit write alone admits nothing (T512: the demo may now write its own).
      await assertFails(setDoc(doc(asDemo(), `feedbackLimits/${A}`), next(serverTimestamp(), 1)));
    });
  });

  /**
   * The shared demo login (T512): every tester signs in with it, so it may
   * send feedback, as text with an optional name and no screenshot, under a
   * group cap of 60 an hour. It still reads, changes and deletes nothing.
   */
  describe('the shared demo login', () => {
    const ago = (ms: number) => Timestamp.fromMillis(Date.now() - ms);
    const S = 1000, M = 60 * S;
    const demoPayload = (id = ID, over: Record<string, unknown> = {}) => ({
      ...buildFeedbackPayload({
        id, uid: DEMO, comment: 'The map is blank.', screen: '/venue', deviceModel: 'iPhone 17',
        os: 'ios', osVersion: '27.0', appVersion: '1.0.0', buildNumber: '7',
        withImage: false, senderName: 'Min Park',
      }),
      createdAt: serverTimestamp(),
      ...over,
    });
    const seedLimit = (d: { lastAt: Timestamp; windowStart: Timestamp; count: number }) =>
      env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `feedbackLimits/${DEMO}`), { ...d, lastId: ID2 });
      });
    const next = (windowStart: Timestamp | ReturnType<typeof serverTimestamp>, count: number, id = ID) => ({
      lastAt: serverTimestamp(), windowStart, count, lastId: id,
    });

    it('can send valid feedback, with or without a name', async () => {
      await assertSucceeds(send(asDemo(), DEMO, ID, demoPayload()));
      await env.clearFirestore();
      const { senderName: _n, ...noName } = demoPayload();
      await assertSucceeds(send(asDemo(), DEMO, ID, noName));
    });

    it('the name is checked: a string of 1 to 60 characters', async () => {
      await assertSucceeds(send(asDemo(), DEMO, ID, demoPayload(ID, { senderName: 'x'.repeat(60) })));
      for (const senderName of ['', 'x'.repeat(61), 7, ['Min'], { first: 'Min' }]) {
        await env.clearFirestore();
        await assertFails(send(asDemo(), DEMO, ID, demoPayload(ID, { senderName })));
      }
    });

    it('sends no screenshot: the image path must be empty', async () => {
      await assertFails(send(asDemo(), DEMO, ID, demoPayload(ID, { imagePath: feedbackImagePath(DEMO, ID) })));
      await assertFails(send(asDemo(), DEMO, ID, demoPayload(ID, { imagePath: feedbackImagePath(A, ID) })));
      await assertFails(send(asDemo(), DEMO, ID, demoPayload(ID, { imagePath: 'https://evil.example/x.png' })));
    });

    it('the usual validation still holds', async () => {
      for (const over of [
        { uid: A },
        { status: 'done' },
        { createdAt: new Date() },
        { comment: 'x'.repeat(FEEDBACK_COMMENT_MAX + 1) },
        { os: 'web' },
        { extra: true },
      ]) {
        await assertFails(send(asDemo(), DEMO, ID, demoPayload(ID, over)));
      }
      await assertFails(send(asDemo(), DEMO, 'short', demoPayload('AbCdEfGhIjKlMnOpQrSt')));
      await assertFails(setDoc(doc(asDemo(), `feedback/${ID}`), demoPayload()));
      // Not in someone else's name, nor moving someone else's limit.
      await assertFails(send(asDemo(), A, ID, demoPayload()));
    });

    it('an ordinary attendee may not add a name or skip the screenshot path', async () => {
      await assertFails(send(as(A), A, ID, payload(A, ID, { senderName: 'Someone else' })));
      await assertFails(send(as(A), A, ID, payload(A, ID, { imagePath: '' })));
    });

    it('needs no 30 second gap, so two testers can send close together', async () => {
      const windowStart = ago(10 * M);
      await seedLimit({ lastAt: ago(2 * S), windowStart, count: 5 });
      await assertSucceeds(send(asDemo(), DEMO, ID, demoPayload(), next(windowStart, 6)));
    });

    it('stops at 60 in an hour, and a fresh hour cannot be claimed early', async () => {
      const windowStart = ago(30 * M);
      await seedLimit({ lastAt: ago(S), windowStart, count: 60 });
      await assertFails(send(asDemo(), DEMO, ID, demoPayload(), next(windowStart, 61)));
      await assertFails(send(asDemo(), DEMO, ID, demoPayload(), next(serverTimestamp(), 1)));
      await seedLimit({ lastAt: ago(S), windowStart, count: 59 });
      await assertSucceeds(send(asDemo(), DEMO, ID, demoPayload(), next(windowStart, 60)));
    });

    it('starts a new hour once the last one has run', async () => {
      const windowStart = ago(61 * M);
      await seedLimit({ lastAt: ago(2 * M), windowStart, count: 60 });
      await assertFails(send(asDemo(), DEMO, ID, demoPayload(), next(windowStart, 61)));
      await assertSucceeds(send(asDemo(), DEMO, ID, demoPayload(), next(serverTimestamp(), 1)));
    });

    it('the count cannot be wound back, skipped or the hour moved', async () => {
      const windowStart = ago(10 * M);
      await seedLimit({ lastAt: ago(M), windowStart, count: 5 });
      await assertFails(send(asDemo(), DEMO, ID, demoPayload(), next(windowStart, 5)));
      await assertFails(send(asDemo(), DEMO, ID, demoPayload(), next(windowStart, 7)));
      await assertFails(send(asDemo(), DEMO, ID, demoPayload(), next(ago(5 * M), 6)));
      await assertFails(send(asDemo(), DEMO, ID, demoPayload(), { ...next(windowStart, 6), lastAt: ago(0) }));
    });

    it('an ordinary attendee keeps the 30 second gap and 20 a day', async () => {
      const windowStart = ago(10 * M);
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `feedbackLimits/${A}`), { lastAt: ago(2 * S), windowStart, count: 5, lastId: ID2 });
      });
      await assertFails(send(as(A), A, ID, payload(A), next(windowStart, 6)));
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `feedbackLimits/${A}`), { lastAt: ago(M), windowStart, count: 20, lastId: ID2 });
      });
      await assertFails(send(as(A), A, ID, payload(A), next(windowStart, 21)));
    });

    it('cannot read, list, update or delete feedback, its own included', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `feedback/${ID2}`), { ...demoPayload(ID2), createdAt: new Date() });
      });
      await assertFails(getDoc(doc(asDemo(), `feedback/${ID2}`)));
      await assertFails(getDocs(collection(asDemo(), 'feedback')));
      await assertFails(updateDoc(doc(asDemo(), `feedback/${ID2}`), { comment: 'changed' }));
      await assertFails(updateDoc(doc(asDemo(), `feedback/${ID2}`), { status: 'done' }));
      await assertFails(deleteDoc(doc(asDemo(), `feedback/${ID2}`)));
      await assertFails(send(asDemo(), DEMO, ID2, demoPayload(ID2)));
    });

    it('reads only its own limit, and cannot list or delete it', async () => {
      await seedLimit({ lastAt: ago(M), windowStart: ago(10 * M), count: 2 });
      await assertSucceeds(getDoc(doc(asDemo(), `feedbackLimits/${DEMO}`)));
      await assertFails(getDoc(doc(asDemo(), `feedbackLimits/${A}`)));
      await assertFails(getDocs(collection(asDemo(), 'feedbackLimits')));
      await assertFails(deleteDoc(doc(asDemo(), `feedbackLimits/${DEMO}`)));
    });
  });
});

describe('storage: feedback screenshots', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const st = (uid: string, claims: Record<string, unknown>) => env.authenticatedContext(uid, claims).storage();
  // A fresh id per call: `clearStorage()` does not reliably empty the
  // emulator between tests, and these rules refuse an upload over an
  // existing object, so a reused name would fail for the wrong reason.
  let n = 0;
  const fresh = () => `T481${String(++n).padStart(4, '0')}${Date.now().toString(36).slice(-8).padStart(8, '0')}abcd`.slice(0, 20);
  const pathMap = new Map<string, string>();
  /**
   * A path whose `feedback/{id}` document exists and belongs to `uid` (round
   * 2: the upload follows the document). One id per user per test.
   */
  const path = async (uid: string, id?: string) => {
    const key = `${uid}:${expect.getState().currentTestName}`;
    const useId = id ?? pathMap.get(key) ?? fresh();
    if (!id) pathMap.set(key, useId);
    await seedDoc(uid, useId);
    return feedbackImagePath(uid, useId);
  };
  const seedDoc = (uid: string, id: string, over: Record<string, unknown> = {}) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `feedback/${id}`), {
        ...payload(uid, id),
        createdAt: new Date(),
        ...over,
      });
    });
  const put = (s: ReturnType<typeof st>, p: string, bytes: Uint8Array = png, contentType = 'image/png') =>
    uploadBytes(ref(s, p), bytes, { contentType });

  beforeEach(async () => {
    await env.clearStorage();
  });

  it('a ticket holder can upload a PNG to their own folder', async () => {
    await assertSucceeds(put(st(A, attendee(A)), (await path(A))));
  });

  it('accepts exactly 5 MB and refuses one byte more, and an empty file', async () => {
    await assertSucceeds(put(st(A, attendee(A)), (await path(A)), new Uint8Array(FEEDBACK_IMAGE_MAX_BYTES)));
    await assertFails(put(st(A, attendee(A)), (await path(A, fresh())), new Uint8Array(FEEDBACK_IMAGE_MAX_BYTES + 1)));
    await assertFails(put(st(A, attendee(A)), (await path(A, fresh())), new Uint8Array(0)));
  });

  it('refuses anything but image/png', async () => {
    for (const type of ['image/jpeg', 'image/svg+xml', 'text/html', 'application/octet-stream']) {
      await assertFails(put(st(A, attendee(A)), (await path(A)), png, type));
    }
  });

  it('refuses a name that is not {20-char id}.png', async () => {
    for (const name of ['shot.png', `${ID}.jpg`, `${ID}.png.html`, `../${ID}.png`]) {
      await assertFails(put(st(A, attendee(A)), `feedback/${A}/${name}`));
    }
  });

  it('refuses someone else’s folder, the demo login and an account with no ticket', async () => {
    await assertFails(put(st(B, attendee(B)), (await path(A))));
    await assertFails(put(st(DEMO, attendee(DEMO, { demo: true })), (await path(DEMO))));
    await assertFails(put(st(A, { email: 'a@kgc.test' }), (await path(A))));
  });

  it('a sent screenshot cannot be replaced, deleted or read back by attendees', async () => {
    await assertSucceeds(put(st(A, attendee(A)), (await path(A))));
    await assertFails(put(st(A, attendee(A)), (await path(A))));
    await assertFails(deleteObject(ref(st(A, attendee(A)), (await path(A)))));
    await assertFails(getBytes(ref(st(A, attendee(A)), (await path(A)))));
    await assertFails(getBytes(ref(st(B, attendee(B)), (await path(A)))));
  });

  it('refuses an upload with no feedback document behind it (no orphans)', async () => {
    await assertFails(put(st(A, attendee(A)), feedbackImagePath(A, fresh())));
  });

  it('refuses an upload whose document is someone else’s or names another file', async () => {
    const id1 = fresh();
    await seedDoc(B, id1);
    await assertFails(put(st(A, attendee(A)), feedbackImagePath(A, id1)));
    const id2 = fresh();
    await seedDoc(A, id2, { imagePath: feedbackImagePath(A, fresh()) });
    await assertFails(put(st(A, attendee(A)), feedbackImagePath(A, id2)));
  });

  it('an organizer can read one, and cannot delete it', async () => {
    await assertSucceeds(put(st(A, attendee(A)), (await path(A))));
    await assertSucceeds(getBytes(ref(st(ORG, orgClaims()), (await path(A)))));
    await assertFails(deleteObject(ref(st(ORG, orgClaims()), (await path(A)))));
  });
});
