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

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-t481-${process.pid}`,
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
    await assertSucceeds(setDoc(doc(as(A), `feedback/${ID}`), payload(A)));
  });

  it('an empty comment is allowed (the circles can say it), and one at the limit', async () => {
    await assertSucceeds(setDoc(doc(as(A), `feedback/${ID}`), payload(A, ID, { comment: '' })));
    await assertSucceeds(
      setDoc(doc(as(A), `feedback/${ID2}`), payload(A, ID2, { comment: 'x'.repeat(FEEDBACK_COMMENT_MAX) })),
    );
  });

  it('refuses a comment one over the limit', async () => {
    await assertFails(
      setDoc(doc(as(A), `feedback/${ID}`), payload(A, ID, { comment: 'x'.repeat(FEEDBACK_COMMENT_MAX + 1) })),
    );
  });

  it('a comment of emoji cut by the app still fits the rule', async () => {
    const built = buildFeedbackPayload({
      id: ID, uid: A, comment: '😀'.repeat(3000), screen: '/home', deviceModel: '', os: 'android',
      osVersion: 15, appVersion: '1.0.0', buildNumber: 3,
    });
    await assertSucceeds(setDoc(doc(as(A), `feedback/${ID}`), { ...built, createdAt: serverTimestamp() }));
  });

  it('refuses feedback in someone else’s name, or naming someone else’s image', async () => {
    await assertFails(setDoc(doc(as(B), `feedback/${ID}`), payload(A)));
    await assertFails(
      setDoc(doc(as(A), `feedback/${ID}`), payload(A, ID, { imagePath: feedbackImagePath(B, ID) })),
    );
    await assertFails(
      setDoc(doc(as(A), `feedback/${ID}`), payload(A, ID, { imagePath: feedbackImagePath(A, ID2) })),
    );
    await assertFails(
      setDoc(doc(as(A), `feedback/${ID}`), payload(A, ID, { imagePath: `feedback/${A}/${ID}.jpg` })),
    );
  });

  it('refuses a status other than new, and a client clock', async () => {
    await assertFails(setDoc(doc(as(A), `feedback/${ID}`), payload(A, ID, { status: 'done' })));
    await assertFails(setDoc(doc(as(A), `feedback/${ID}`), payload(A, ID, { createdAt: new Date() })));
  });

  it('refuses an extra key and a missing key', async () => {
    await assertFails(setDoc(doc(as(A), `feedback/${ID}`), payload(A, ID, { name: 'Ada' })));
    const { screen: _s, ...missing } = payload(A);
    await assertFails(setDoc(doc(as(A), `feedback/${ID}`), missing));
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
      await assertFails(setDoc(doc(as(A), `feedback/${ID}`), payload(A, ID, over)));
    }
  });

  it('refuses an id that is not a 20-character auto id', async () => {
    const id = 'short';
    await assertFails(
      setDoc(doc(as(A), `feedback/${id}`), { ...payload(A), imagePath: `feedback/${A}/${id}.png` }),
    );
  });

  it('refuses the demo login, an account with no ticket, and nobody signed in', async () => {
    await assertFails(setDoc(doc(asDemo(), `feedback/${ID}`), payload(DEMO)));
    await assertFails(setDoc(doc(asNoTicket(A), `feedback/${ID}`), payload(A)));
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), `feedback/${ID}`), payload(A)));
  });

  it('a sender cannot read, overwrite, edit or delete what they sent', async () => {
    await seed(ID2, { uid: A, imagePath: feedbackImagePath(A, ID2) });
    await assertFails(getDoc(doc(as(A), `feedback/${ID2}`)));
    await assertFails(getDocs(collection(as(A), 'feedback')));
    await assertFails(setDoc(doc(as(A), `feedback/${ID2}`), payload(A, ID2)));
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
  const path = (uid: string, id?: string) => {
    if (id) return feedbackImagePath(uid, id);
    const key = `${uid}:${expect.getState().currentTestName}`;
    if (!pathMap.has(key)) pathMap.set(key, feedbackImagePath(uid, fresh()));
    return pathMap.get(key)!;
  };
  const put = (s: ReturnType<typeof st>, p: string, bytes: Uint8Array = png, contentType = 'image/png') =>
    uploadBytes(ref(s, p), bytes, { contentType });

  beforeEach(async () => {
    await env.clearStorage();
  });

  it('a ticket holder can upload a PNG to their own folder', async () => {
    await assertSucceeds(put(st(A, attendee(A)), path(A)));
  });

  it('accepts exactly 5 MB and refuses one byte more, and an empty file', async () => {
    await assertSucceeds(put(st(A, attendee(A)), path(A), new Uint8Array(FEEDBACK_IMAGE_MAX_BYTES)));
    await assertFails(put(st(A, attendee(A)), path(A, fresh()), new Uint8Array(FEEDBACK_IMAGE_MAX_BYTES + 1)));
    await assertFails(put(st(A, attendee(A)), path(A, fresh()), new Uint8Array(0)));
  });

  it('refuses anything but image/png', async () => {
    for (const type of ['image/jpeg', 'image/svg+xml', 'text/html', 'application/octet-stream']) {
      await assertFails(put(st(A, attendee(A)), path(A), png, type));
    }
  });

  it('refuses a name that is not {20-char id}.png', async () => {
    for (const name of ['shot.png', `${ID}.jpg`, `${ID}.png.html`, `../${ID}.png`]) {
      await assertFails(put(st(A, attendee(A)), `feedback/${A}/${name}`));
    }
  });

  it('refuses someone else’s folder, the demo login and an account with no ticket', async () => {
    await assertFails(put(st(B, attendee(B)), path(A)));
    await assertFails(put(st(DEMO, attendee(DEMO, { demo: true })), path(DEMO)));
    await assertFails(put(st(A, { email: 'a@kgc.test' }), path(A)));
  });

  it('a sent screenshot cannot be replaced, deleted or read back by attendees', async () => {
    await assertSucceeds(put(st(A, attendee(A)), path(A)));
    await assertFails(put(st(A, attendee(A)), path(A)));
    await assertFails(deleteObject(ref(st(A, attendee(A)), path(A))));
    await assertFails(getBytes(ref(st(A, attendee(A)), path(A))));
    await assertFails(getBytes(ref(st(B, attendee(B)), path(A))));
  });

  it('an organizer can read one, and cannot delete it', async () => {
    await assertSucceeds(put(st(A, attendee(A)), path(A)));
    await assertSucceeds(getBytes(ref(st(ORG, orgClaims()), path(A))));
    await assertFails(deleteObject(ref(st(ORG, orgClaims()), path(A))));
  });
});
