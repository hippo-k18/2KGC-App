/**
 * The Demo Conference project's rules (T522): `firestore.demo.rules`, which
 * `scripts/demo/build-rules.mjs` derives from the live `firestore.rules`.
 * Its one difference is the photo allow-list on `directory/{uid}`: the demo
 * bucket, and the seed's static photos on www for that uid only. These tests
 * pin both, the refusals around them, and two sanity checks that the rest of
 * the live rules came through.
 *
 * Run with: npm run test:demo-rules
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { addDoc, collection, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const EVENT = 'kgc-2027';
const A = 'dx-u-01';
const B = 'reg_0123456789abcdef01234567';

let env: RulesTestEnvironment;

beforeAll(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8532';
  const [h, p] = host.split(':');
  if (p !== '8532') throw new Error(`Refusing to run on ${host}: this suite uses its own emulator on 8532.`);
  env = await initializeTestEnvironment({
    projectId: 'kgc-demo-event',
    firestore: { host: h, port: Number(p), rules: readFileSync(resolve(__dirname, '../../firestore.demo.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'settings/event'), { eventId: EVENT, key: 'event', values: { name: 'Demo Conference' } });
  });
});

const attendee = (uid: string) =>
  env.authenticatedContext(uid, { registered: true, roles: ['attendee'], email: `${uid}@kgc.test`, email_verified: true }).firestore();

const entry = (uid: string, photoURL: string) => ({
  eventId: EVENT, uid, name: uid, interests: [], photoURL, updatedAt: serverTimestamp(),
});

const bucketUrl = (uid: string, bucket: string) =>
  `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/avatars%2F${uid}%2F1764806400000.jpg?alt=media&token=0b6a1c2e-1111-4a4a-9a9a-123456789abc`;
const wwwUrl = (uid: string, host = 'https://www.knowledgegraph.tech') => `${host}/demo-event/people/${uid}.jpg`;

describe('directory photo allow-list (demo only)', () => {
  it('accepts the demo bucket for your own uid', async () => {
    await assertSucceeds(setDoc(doc(attendee(B), `directory/${B}`), entry(B, bucketUrl(B, 'kgc-demo-event.firebasestorage.app'))));
    await assertSucceeds(setDoc(doc(attendee(B), `directory/${B}`), entry(B, bucketUrl(B, 'kgc-demo-event.appspot.com'))));
  });

  it('still accepts the live bucket shape for your own uid (rules are the live ones)', async () => {
    await assertSucceeds(
      setDoc(doc(attendee(B), `directory/${B}`), entry(B, bucketUrl(B, 'kgc-conference-app-and-website.firebasestorage.app'))),
    );
  });

  it('accepts the www seed photo for your own uid', async () => {
    await assertSucceeds(setDoc(doc(attendee(A), `directory/${A}`), entry(A, wwwUrl(A))));
  });

  it("refuses another uid's www photo and another uid's demo bucket photo", async () => {
    await assertFails(setDoc(doc(attendee(B), `directory/${B}`), entry(B, wwwUrl(A))));
    await assertFails(setDoc(doc(attendee(B), `directory/${B}`), entry(B, bucketUrl(A, 'kgc-demo-event.firebasestorage.app'))));
  });

  it("refuses another project's bucket", async () => {
    await assertFails(setDoc(doc(attendee(B), `directory/${B}`), entry(B, bucketUrl(B, 'someone-else.firebasestorage.app'))));
    await assertFails(setDoc(doc(attendee(B), `directory/${B}`), entry(B, bucketUrl(B, 'kgc-demo-event-x.firebasestorage.app'))));
  });

  it('refuses lookalike hosts and paths', async () => {
    for (const url of [
      wwwUrl(A, 'https://www.knowledgegraph.tech.evil.example'),
      wwwUrl(A, 'https://www.knowledgegraph.tech@evil.example'),
      wwwUrl(A, 'https://wwwXknowledgegraphXtech'),
      wwwUrl(A, 'http://www.knowledgegraph.tech'),
      wwwUrl(A, 'https://knowledgegraph.tech'),
      `https://www.knowledgegraph.tech/demo-event/people/${A}.jpg?x=1`,
      `https://www.knowledgegraph.tech/demo-event/people/${A}.png`,
      `https://www.knowledgegraph.tech/demo-event/other/${A}.jpg`,
    ]) {
      await assertFails(setDoc(doc(attendee(A), `directory/${A}`), entry(A, url)));
    }
  });
});

describe('sanity: the live rules came through', () => {
  it('a registered user can create a community post', async () => {
    await assertSucceeds(
      addDoc(collection(attendee(B), 'communityPosts'), {
        eventId: EVENT, authorId: B, category: 'ice-breakers', title: 'Hello', body: 'First post',
        status: 'visible', replyCount: 0, reactionCount: 0, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      }),
    );
  });

  it('a signed-in account without the registered claim cannot', async () => {
    const db = env.authenticatedContext('nobody', {}).firestore();
    await assertFails(
      addDoc(collection(db, 'communityPosts'), {
        eventId: EVENT, authorId: 'nobody', category: 'ice-breakers', title: 'Hello', body: 'x',
        status: 'visible', replyCount: 0, reactionCount: 0, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      }),
    );
  });

  it('unauthenticated can read settings/event', async () => {
    await assertSucceeds(getDoc(doc(env.unauthenticatedContext().firestore(), 'settings/event')));
  });
});
