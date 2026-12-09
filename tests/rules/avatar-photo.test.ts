/**
 * Profile photos (T496): the photo on `directory/{uid}`, which every attendee
 * renders, and the "Report photo" report.
 *
 * The directory used to refuse `photoURL` from any client, so an uploaded
 * photo reached nobody until the mirror trigger was deployed. It now accepts
 * exactly one shape: the download URL of the owner's own
 * `avatars/<uid>/<13 digits>.jpg` in this project's bucket. The app's
 * `isOwnAvatarUrl` (`app/src/lib/photo/photo-core.ts`) is the same pattern,
 * and the last block here checks the two agree on every URL in the table.
 *
 * The Storage side (`avatars/{uid}/…`: own folder, ticket holder, raster
 * types, 2 MB, not the demo login) is unchanged and live since T463; its tests
 * are in `moderation-reads.test.ts`.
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
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { reportId, reportTargetKey, reportTargetPath, type ReportTarget } from '@kgc/shared';

import { isOwnAvatarUrl } from '../../app/src/lib/photo/photo-core';

const A = 'attendeeA';
const B = 'attendeeB';
const DEMO = 'demoU';
const EVENT = 'kgc-2027';

const attendee = (uid: string, extra: Record<string, unknown> = {}) => ({
  registered: true,
  roles: ['attendee'],
  email: `${uid}@kgc.test`,
  email_verified: true,
  ...extra,
});

const url = (uid: string, over: { bucket?: string; folder?: string; name?: string; host?: string } = {}) =>
  `${over.host ?? 'https://firebasestorage.googleapis.com'}/v0/b/${over.bucket ?? 'kgc-conference-app-and-website.firebasestorage.app'}` +
  `/o/${over.folder ?? 'avatars'}%2F${uid}%2F${over.name ?? '1764806400000.jpg'}?alt=media&token=0b6a1c2e-1111-4a4a-9a9a-123456789abc`;

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-photo-${process.pid}`,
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
    // B is listed with a photo, A without one.
    await setDoc(doc(db, `directory/${B}`), { eventId: EVENT, uid: B, name: 'B', interests: [], photoURL: url(B) });
    await setDoc(doc(db, `directory/${A}`), { eventId: EVENT, uid: A, name: 'A', interests: [] });
  });
});

const as = (uid: string, extra: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, attendee(uid, extra)).firestore();
const entry = (uid: string, photoURL?: string) => ({
  eventId: EVENT, uid, name: uid, interests: [], ...(photoURL !== undefined ? { photoURL } : {}),
  updatedAt: serverTimestamp(),
});

/** [url, accepted for A] */
const TABLE: [string, boolean][] = [
  [url(A), true],
  [url(A, { bucket: 'kgc-conference-app-and-website.appspot.com' }), true],
  [url(A, { bucket: 'demo-kgc-preview.appspot.com' }), true],
  [url(B), false], // someone else's upload
  [url(A, { bucket: 'attacker-bucket.appspot.com' }), false], // a bucket the attacker reads logs of
  [url(A, { bucket: 'kgc-conference-app-and-website.firebasestorage.app.evil.example' }), false],
  [url(A, { folder: 'speakers' }), false],
  [url(A, { name: 'photo.png' }), false],
  [url(A, { name: '1764806400000.svg' }), false],
  [url(A, { name: '176480640000.jpg' }), false], // 12 digits
  [url(A, { host: 'https://evil.example' }), false],
  [url(A, { host: 'https://firebasestorage.googleapis.com.evil.example' }), false],
  [url(A, { host: 'http://firebasestorage.googleapis.com' }), false],
  [`${url(A)}&x=1`, false],
  [`${url(A)}#x`, false],
  ['https://attacker.example/beacon.png', false],
  ['', false],
];

describe('directory/{uid}.photoURL', () => {
  it('accepts your own avatar upload and nothing else', async () => {
    for (const [u, ok] of TABLE) {
      const write = setDoc(doc(as(A), `directory/${A}`), entry(A, u));
      if (ok) await assertSucceeds(write);
      else await assertFails(write);
    }
  });

  it('accepts a listing with no photo, and taking the photo off', async () => {
    await assertSucceeds(setDoc(doc(as(B), `directory/${B}`), entry(B)));
  });

  it('refuses a non-string photo', async () => {
    for (const bad of [1, true, null, ['x'], { url: url(A) }]) {
      await assertFails(setDoc(doc(as(A), `directory/${A}`), { ...entry(A), photoURL: bad }));
    }
  });

  it('refuses writing a photo onto somebody else\'s listing', async () => {
    await assertFails(setDoc(doc(as(A), `directory/${B}`), entry(B, url(B))));
    await assertFails(updateDoc(doc(as(A), `directory/${B}`), { photoURL: url(A) }));
  });

  it('refuses the demo login, as for every directory write', async () => {
    await assertFails(setDoc(doc(as(DEMO, { demo: true }), `directory/${DEMO}`), entry(DEMO, url(DEMO))));
  });

  it('agrees with the app\'s own check on every URL in the table', () => {
    for (const [u, ok] of TABLE) expect(isOwnAvatarUrl(A, u), u).toBe(ok);
  });
});

describe('reports: photo', () => {
  const report = (reporter: string, target: ReportTarget, over: Record<string, unknown> = {}) => ({
    eventId: EVENT,
    reporterId: reporter,
    targetType: target.type,
    targetKey: reportTargetKey(target),
    targetPath: reportTargetPath(target),
    reason: 'offensive',
    status: 'open',
    createdAt: serverTimestamp(),
    ...over,
  });
  const file = (reporter: string, target: ReportTarget, over: Record<string, unknown> = {}) =>
    setDoc(doc(as(reporter), `reports/${reportId(reporter, target)}`), report(reporter, target, over));

  it('lets an attendee report someone\'s photo', async () => {
    await assertSucceeds(file(A, { type: 'photo', uid: B }, { targetAuthorId: B, note: 'Not a photo of them' }));
  });

  it('refuses a second report of the same photo by the same person', async () => {
    await assertSucceeds(file(A, { type: 'photo', uid: B }));
    await assertFails(file(A, { type: 'photo', uid: B }));
  });

  it('keeps the photo report and the profile report separate', async () => {
    await assertSucceeds(file(A, { type: 'photo', uid: B }));
    await assertSucceeds(file(A, { type: 'user', uid: B }));
  });

  it('refuses a report of a photo that is not there', async () => {
    // Listed without a photo, and not listed at all.
    await assertFails(file(B, { type: 'photo', uid: A }));
    await assertFails(file(A, { type: 'photo', uid: 'nobody' }));
  });

  it('binds the path to the key', async () => {
    const t: ReportTarget = { type: 'photo', uid: B };
    await assertFails(file(A, t, { targetPath: `users/${B}` }));
    await assertFails(file(A, t, { targetPath: 'sessions/keynote' }));
    await assertFails(file(A, t, { targetKey: `photo:${B}:x` }));
  });

  it('refuses reading a report back, even your own', async () => {
    await assertSucceeds(file(A, { type: 'photo', uid: B }));
    const { getDoc } = await import('firebase/firestore');
    await assertFails(getDoc(doc(as(A), `reports/${reportId(A, { type: 'photo', uid: B })}`)));
  });
});
