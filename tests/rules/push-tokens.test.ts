/**
 * Push (T562): `users/{uid}/pushTokens/{deviceId}`, `users/{uid}.notificationPrefs`
 * and the server-only `pushLog`.
 *
 * The server sends to whatever a token document says, so the document is
 * owner-only and closed field by field. Each attack below is something a
 * client could try with its own SDK and a valid sign-in.
 *
 * Run with: npm run test:rules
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
  addDoc,
  collection,
  collectionGroup,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const A = 'attendeeA';
const B = 'attendeeB';
const EVENT = 'kgc-2027';
const DEVICE = 'device0123456789';
const APNS = '0a1b2c3d'.repeat(8);
const LA = 'f0e1d2c3'.repeat(10);

const claims = (uid: string, extra: Record<string, unknown> = {}) => ({
  registered: true,
  roles: ['attendee'],
  email: `${uid}@kgc.test`,
  email_verified: true,
  ...extra,
});

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-push-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const uid of [A, B]) {
      await setDoc(doc(db, `users/${uid}`), {
        email: `${uid}@kgc.test`, name: uid, roles: ['attendee'], eventId: EVENT,
        interests: [], onboarded: true, visibleInDirectory: true, messagingEnabled: true,
        notificationPrefs: { announcements: true, messages: true, sessionReminders: true },
      });
    }
    await setDoc(doc(db, `users/${B}/pushTokens/${DEVICE}`), {
      eventId: EVENT, uid: B, deviceId: DEVICE, platform: 'ios', service: 'apns', token: APNS,
      updatedAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'pushLog/x'), { eventId: EVENT, kind: 'announcement', title: 't' });
  });
});

const as = (uid: string, extra?: Record<string, unknown>) =>
  env.authenticatedContext(uid, claims(uid, extra)).firestore();
const unregistered = (uid: string) =>
  env.authenticatedContext(uid, { email: `${uid}@kgc.test`, email_verified: true }).firestore();

const good = (uid = A, deviceId = DEVICE) => ({
  eventId: EVENT,
  uid,
  deviceId,
  platform: 'ios',
  service: 'apns',
  token: APNS,
  apnsEnv: 'production',
  appVersion: '1.0.0 (12)',
  updatedAt: serverTimestamp(),
});
const tokenDoc = (db: ReturnType<typeof as>, uid = A, deviceId = DEVICE) =>
  doc(db, `users/${uid}/pushTokens/${deviceId}`);

describe('pushTokens: the owner', () => {
  it('registers an iOS token', async () => {
    await assertSucceeds(setDoc(tokenDoc(as(A)), good()));
  });

  it('registers an Android FCM token', async () => {
    const { apnsEnv: _e, ...android } = good();
    await assertSucceeds(
      setDoc(tokenDoc(as(A)), {
        ...android, platform: 'android', service: 'fcm', token: 'dQw4w9WgXcQ:APA91bH_token-value.x',
      }),
    );
    // An FCM token in the APNs slot, and the reverse, are refused.
    await assertFails(setDoc(tokenDoc(as(A)), { ...android, platform: 'android', service: 'fcm', token: 'has space x'.repeat(3) }));
    await assertFails(setDoc(tokenDoc(as(A)), { ...android, platform: 'android', service: 'apns' }));
  });

  it('updates it, adds and clears the Live Activity token', async () => {
    const db = as(A);
    await assertSucceeds(setDoc(tokenDoc(db), good()));
    await assertSucceeds(setDoc(tokenDoc(db), { liveActivityToken: LA, updatedAt: serverTimestamp() }, { merge: true }));
    await assertSucceeds(
      setDoc(tokenDoc(db), { liveActivityToken: deleteField(), updatedAt: serverTimestamp() }, { merge: true }),
    );
  });

  it('reads and deletes it', async () => {
    const db = as(A);
    await assertSucceeds(setDoc(tokenDoc(db), good()));
    await assertSucceeds(getDoc(tokenDoc(db)));
    await assertSucceeds(deleteDoc(tokenDoc(db)));
  });

  it('deletes it on sign-out even after the ticket claim is gone', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `users/${A}/pushTokens/${DEVICE}`), { ...good(), updatedAt: Timestamp.now() });
    });
    await assertSucceeds(deleteDoc(tokenDoc(unregistered(A))));
  });
});

describe('pushTokens: attacks', () => {
  it('cannot register a token under somebody else', async () => {
    await assertFails(setDoc(tokenDoc(as(A), B), good(B)));
    await assertFails(setDoc(tokenDoc(as(A), B), good(A)));
  });

  it('cannot read, overwrite or delete somebody else’s token', async () => {
    const db = as(A);
    await assertFails(getDoc(tokenDoc(db, B)));
    await assertFails(setDoc(tokenDoc(db, B), good(B)));
    await assertFails(updateDoc(tokenDoc(db, B), { token: '9'.repeat(64), updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(tokenDoc(db, B)));
  });

  it('cannot list every token through a collection-group query', async () => {
    await assertFails(getDocs(collectionGroup(as(A), 'pushTokens')));
  });

  it('cannot register without the ticket claim, or as the shared demo login', async () => {
    await assertFails(setDoc(tokenDoc(unregistered(A)), good()));
    await assertFails(setDoc(tokenDoc(as(A, { demo: true })), good()));
  });

  it('cannot lie about whose it is, which device, or which event', async () => {
    const db = as(A);
    await assertFails(setDoc(tokenDoc(db), { ...good(), uid: B }));
    await assertFails(setDoc(tokenDoc(db), { ...good(), deviceId: 'otherdevice123' }));
    await assertFails(setDoc(tokenDoc(db), { ...good(), eventId: 'another-event' }));
    await assertFails(setDoc(tokenDoc(db, A, 'bad/id'.replace('/', '_') + '!'), good(A, 'bad_id!')));
    await assertFails(setDoc(tokenDoc(db, A, 'short'), good(A, 'short')));
  });

  it('cannot store a junk or oversized token, or mix up platform and service', async () => {
    const db = as(A);
    for (const bad of [
      { token: APNS.toUpperCase() },
      { token: 'zz'.repeat(32) },
      { token: 'a'.repeat(63) },
      { token: 'a'.repeat(202) },
      { token: 42 },
      { service: 'fcm' },
      { platform: 'web' },
      { platform: 'android' },
      { apnsEnv: 'staging' },
      { liveActivityToken: 'not-hex' },
      { appVersion: 'x'.repeat(41) },
    ]) {
      await assertFails(setDoc(tokenDoc(db), { ...good(), ...bad }));
    }
  });

  it('cannot add fields, leave out required ones, or backdate', async () => {
    const db = as(A);
    await assertFails(setDoc(tokenDoc(db), { ...good(), sendTo: 'everyone' }));
    const { token: _t, ...noToken } = good();
    await assertFails(setDoc(tokenDoc(db), noToken));
    await assertFails(setDoc(tokenDoc(db), { ...good(), updatedAt: Timestamp.fromMillis(0) }));
  });

  it('cannot read or write the send log', async () => {
    const db = as(A);
    await assertFails(getDoc(doc(db, 'pushLog/x')));
    await assertFails(getDocs(collection(db, 'pushLog')));
    await assertFails(addDoc(collection(db, 'pushLog'), { eventId: EVENT, kind: 'announcement' }));
  });
});

describe('notificationPrefs', () => {
  const prefs = (p: unknown) => ({ notificationPrefs: p, updatedAt: serverTimestamp() });

  it('accepts the four switches as booleans', async () => {
    await assertSucceeds(
      setDoc(
        doc(as(A), `users/${A}`),
        prefs({ announcements: false, messages: true, sessionReminders: false, meetings: true }),
        { merge: true },
      ),
    );
  });

  it('refuses another key, a non-boolean, or not a map', async () => {
    const db = as(A);
    for (const bad of [
      { announcements: true, marketing: true },
      { messages: 'false' },
      { meetings: 0 },
      'off',
    ]) {
      await assertFails(updateDoc(doc(db, `users/${A}`), prefs(bad)));
    }
  });

  it('cannot change somebody else’s switches', async () => {
    await assertFails(updateDoc(doc(as(A), `users/${B}`), prefs({ messages: false })));
  });

  it('refuses a junk map on a first profile write', async () => {
    const db = as('newcomer');
    await assertFails(
      setDoc(doc(db, 'users/newcomer'), {
        eventId: EVENT, email: 'newcomer@kgc.test', name: 'N', interests: [], onboarded: false,
        visibleInDirectory: true, messagingEnabled: true, roles: ['attendee'],
        notificationPrefs: { announcements: 'yes' },
      }),
    );
    await assertSucceeds(
      setDoc(doc(db, 'users/newcomer'), {
        eventId: EVENT, email: 'newcomer@kgc.test', name: 'N', interests: [], onboarded: false,
        visibleInDirectory: true, messagingEnabled: true, roles: ['attendee'],
        notificationPrefs: { announcements: true, messages: true, sessionReminders: true },
      }),
    );
  });
});
