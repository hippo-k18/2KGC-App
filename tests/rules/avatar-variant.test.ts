/**
 * `avatarVariant`: which graph avatar an attendee picked (T491). It is on
 * `users/{uid}` and copied into `directory/{uid}`, which every attendee reads,
 * so the value is bounded on both: an integer from 0 to 3, written only by the
 * owner.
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
import { deleteDoc, doc, setDoc, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const A = 'attendeeA';
const B = 'attendeeB';
const EVENT = 'kgc-2027';

const attendee = (uid: string) => ({
  registered: true,
  roles: ['attendee'],
  email: `${uid}@kgc.test`,
  email_verified: true,
});

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-avatar-${process.pid}`,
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
      });
    }
  });
});

const as = (uid: string) => env.authenticatedContext(uid, attendee(uid)).firestore();
const entry = (uid: string, extra: Record<string, unknown>) => ({
  eventId: EVENT, uid, name: uid, interests: ['RAG'], ...extra,
});

describe('users/{uid}.avatarVariant', () => {
  it('lets you pick each of the four avatars on your own profile', async () => {
    for (const v of [0, 1, 2, 3]) {
      await assertSucceeds(updateDoc(doc(as(A), `users/${A}`), { avatarVariant: v }));
    }
    await assertSucceeds(
      setDoc(doc(as(A), `users/${A}`), { avatarVariant: 2, name: 'Ada' }, { merge: true }),
    );
  });

  it('refuses a value outside 0 to 3, a fraction, or a string', async () => {
    for (const bad of [-1, 4, 99, 1.5, '2', true, null]) {
      await assertFails(updateDoc(doc(as(A), `users/${A}`), { avatarVariant: bad }));
    }
  });

  it('checks the value on a first-time create as well', async () => {
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), `users/${A}`)));
    await assertFails(setDoc(doc(as(A), `users/${A}`), { avatarVariant: 7 }, { merge: true }));
    await assertSucceeds(setDoc(doc(as(A), `users/${A}`), { avatarVariant: 3 }, { merge: true }));
  });

  it('refuses setting somebody else’s avatar', async () => {
    await assertFails(updateDoc(doc(as(B), `users/${A}`), { avatarVariant: 1 }));
  });
});

describe('directory/{uid}.avatarVariant', () => {
  it('lets you publish your own choice', async () => {
    await assertSucceeds(setDoc(doc(as(A), `directory/${A}`), entry(A, { avatarVariant: 3 })));
    await assertSucceeds(setDoc(doc(as(A), `directory/${A}`), entry(A, {})));
  });

  it('refuses a value outside 0 to 3, a fraction, or a string', async () => {
    for (const bad of [-1, 4, 2.5, '1', false]) {
      await assertFails(setDoc(doc(as(A), `directory/${A}`), entry(A, { avatarVariant: bad })));
    }
  });

  it('refuses writing it on somebody else’s entry', async () => {
    await assertFails(setDoc(doc(as(B), `directory/${A}`), entry(A, { avatarVariant: 1 })));
  });
});
