/**
 * LinkedIn and X on profiles (T509): `users/{uid}.social` and
 * `directory/{uid}.social`.
 *
 * Every attendee's phone renders these as buttons, so the rules accept one
 * canonical form of each (`https://www.linkedin.com/in/<slug>`,
 * `https://x.com/<handle>`) and nothing else: no other host, no other
 * scheme, no userinfo or lookalike-host trick, no other key in the map. The
 * patterns are pinned to `packages/shared/src/social-links.ts` by that
 * module's own test; the last block here checks the parser and the rules
 * agree on every URL in the tables.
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
import { deleteField, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { isLinkedInUrl, isXUrl } from '@kgc/shared';

const A = 'attendeeA';
const B = 'attendeeB';
const NEW = 'attendeeNew';
const EVENT = 'kgc-2027';

const LI = 'https://www.linkedin.com/in/sample-ana-ruiz-kgc';
const XU = 'https://x.com/kgc_sample_ana';

const attendee = (uid: string) => ({
  registered: true,
  roles: ['attendee'],
  email: `${uid}@kgc.test`,
  email_verified: true,
});

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-social-${process.pid}`,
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
      await setDoc(doc(db, `directory/${uid}`), { eventId: EVENT, uid, name: uid, interests: [] });
    }
  });
});

const as = (uid: string) => env.authenticatedContext(uid, attendee(uid)).firestore();
const listing = (uid: string, social?: unknown) => ({
  eventId: EVENT,
  uid,
  name: uid,
  interests: [],
  ...(social === undefined ? {} : { social }),
  updatedAt: serverTimestamp(),
});

const GOOD_LINKEDIN = [
  LI,
  'https://www.linkedin.com/in/abc',
  'https://www.linkedin.com/in/Ana_Ruiz-123',
  'https://www.linkedin.com/in/jos%C3%A9-garc%C3%ADa',
  `https://www.linkedin.com/in/${'a'.repeat(100)}`,
  `https://www.linkedin.com/in/${'%C3%A9'.repeat(50)}`,
];

const BAD_LINKEDIN: unknown[] = [
  'javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'https://evil.example/in/ana',
  'https://www.linkedin.com@evil.example/in/ana-ruiz',
  'https://www.linkedin.com.evil.example/in/ana-ruiz',
  'https://linkedin.com/in/ana-ruiz',
  'http://www.linkedin.com/in/ana-ruiz',
  'https://uk.linkedin.com/in/ana-ruiz',
  'https://www.linkedin.com/in/ana-ruiz/',
  'https://www.linkedin.com/in/ana-ruiz?x=1',
  'https://www.linkedin.com/company/acme',
  'https://www.linkedin.com/in/ab',
  'https://www.linkedin.com/in/ana/../x',
  'https://www.linkedin.com/in/ana%2fruiz',
  'https://www.linkedin.com/in/ana ruiz',
  'https://www.linkedin.com/in/ana\nruiz',
  `https://www.linkedin.com/in/${'a'.repeat(101)}`,
  ' https://www.linkedin.com/in/ana-ruiz',
  42,
  true,
  ['https://www.linkedin.com/in/ana-ruiz'],
  { url: LI },
];

const GOOD_X = [XU, 'https://x.com/a', `https://x.com/${'a'.repeat(15)}`];

const BAD_X: unknown[] = [
  'javascript:alert(1)',
  'https://twitter.com/ana',
  'https://x.com@evil.example/ana',
  'https://x.com.evil.example/ana',
  'https://www.x.com/ana',
  'http://x.com/ana',
  'https://x.com/',
  'https://x.com/ana/status/1',
  'https://x.com/ana-ruiz',
  `https://x.com/${'a'.repeat(16)}`,
  '@ana',
  7,
  null,
];

describe('users/{uid}.social', () => {
  it('accepts both links, either one, and clearing them', async () => {
    const me = doc(as(A), `users/${A}`);
    await assertSucceeds(setDoc(me, { social: { linkedin: LI, x: XU } }, { merge: true }));
    await assertSucceeds(setDoc(me, { social: { linkedin: LI, x: deleteField() } }, { merge: true }));
    await assertSucceeds(setDoc(me, { social: { linkedin: deleteField(), x: XU } }, { merge: true }));
    await assertSucceeds(setDoc(me, { social: deleteField() }, { merge: true }));
    await assertSucceeds(updateDoc(me, { social: { linkedin: LI } }));
  });

  it('accepts every canonical LinkedIn and X link', async () => {
    const me = doc(as(A), `users/${A}`);
    for (const linkedin of GOOD_LINKEDIN) await assertSucceeds(updateDoc(me, { social: { linkedin } }));
    for (const x of GOOD_X) await assertSucceeds(updateDoc(me, { social: { x } }));
  });

  it('refuses every other LinkedIn value', async () => {
    const me = doc(as(A), `users/${A}`);
    for (const linkedin of BAD_LINKEDIN) await assertFails(updateDoc(me, { social: { linkedin } }));
  });

  it('refuses every other X value', async () => {
    const me = doc(as(A), `users/${A}`);
    for (const x of BAD_X) await assertFails(updateDoc(me, { social: { x } }));
  });

  it('refuses extra keys, including github and website, and a social that is not a map', async () => {
    const me = doc(as(A), `users/${A}`);
    await assertFails(updateDoc(me, { social: { linkedin: LI, website: 'https://evil.example' } }));
    await assertFails(updateDoc(me, { social: { github: 'https://github.com/ana' } }));
    await assertFails(updateDoc(me, { social: { linkedin: LI, beacon: LI } }));
    await assertFails(updateDoc(me, { social: LI }));
    await assertFails(updateDoc(me, { social: [LI] }));
  });

  it('refuses a bad link merged next to a good one', async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), `users/${A}`), { social: { linkedin: LI } }, { merge: true }),
    );
    const me = doc(as(A), `users/${A}`);
    await assertFails(setDoc(me, { social: { x: 'https://x.com@evil.example/a' } }, { merge: true }));
    await assertSucceeds(setDoc(me, { social: { x: XU } }, { merge: true }));
  });

  it("refuses writing someone else's links", async () => {
    await assertFails(updateDoc(doc(as(A), `users/${B}`), { social: { linkedin: LI } }));
    await assertFails(setDoc(doc(as(A), `users/${B}`), { social: { x: XU } }, { merge: true }));
  });

  it('checks the links on a first write that creates the profile', async () => {
    const mine = doc(as(NEW), `users/${NEW}`);
    await assertFails(setDoc(mine, { social: { linkedin: 'https://evil.example/in/a' } }, { merge: true }));
    await assertFails(setDoc(mine, { social: { linkedin: LI, extra: 'x' } }, { merge: true }));
    await assertSucceeds(setDoc(mine, { social: { linkedin: LI, x: XU } }, { merge: true }));
  });

  it('leaves unrelated edits alone on a profile without links', async () => {
    await assertSucceeds(updateDoc(doc(as(A), `users/${A}`), { title: 'Ontologist' }));
  });
});

describe('directory/{uid}.social', () => {
  it('accepts a listing with both links, one, or none', async () => {
    const mine = doc(as(A), `directory/${A}`);
    await assertSucceeds(setDoc(mine, listing(A, { linkedin: LI, x: XU })));
    await assertSucceeds(setDoc(mine, listing(A, { x: XU })));
    await assertSucceeds(setDoc(mine, listing(A)));
  });

  it('accepts every canonical link and refuses every other value', async () => {
    const mine = doc(as(A), `directory/${A}`);
    for (const linkedin of GOOD_LINKEDIN) await assertSucceeds(setDoc(mine, listing(A, { linkedin })));
    for (const x of GOOD_X) await assertSucceeds(setDoc(mine, listing(A, { x })));
    for (const linkedin of BAD_LINKEDIN) await assertFails(setDoc(mine, listing(A, { linkedin })));
    for (const x of BAD_X) await assertFails(setDoc(mine, listing(A, { x })));
  });

  it('refuses extra keys and a social that is not a map', async () => {
    const mine = doc(as(A), `directory/${A}`);
    await assertFails(setDoc(mine, listing(A, { linkedin: LI, website: 'https://evil.example' })));
    await assertFails(setDoc(mine, listing(A, { github: 'https://github.com/a' })));
    await assertFails(setDoc(mine, listing(A, LI)));
    await assertFails(setDoc(mine, listing(A, 1)));
  });

  it("refuses links on someone else's listing", async () => {
    await assertFails(setDoc(doc(as(A), `directory/${B}`), listing(B, { linkedin: LI })));
    await assertFails(updateDoc(doc(as(A), `directory/${B}`), { social: { linkedin: LI } }));
  });

  it('lets every attendee read the links', async () => {
    await assertSucceeds(setDoc(doc(as(A), `directory/${A}`), listing(A, { linkedin: LI, x: XU })));
    const { getDoc } = await import('firebase/firestore');
    const snap = await assertSucceeds(getDoc(doc(as(B), `directory/${A}`)));
    expect(snap.data()?.social).toEqual({ linkedin: LI, x: XU });
  });
});

describe('the parser and the rules agree', () => {
  it('on every link in the tables', () => {
    for (const v of GOOD_LINKEDIN) expect(isLinkedInUrl(v), v).toBe(true);
    for (const v of BAD_LINKEDIN) expect(isLinkedInUrl(v), String(v)).toBe(false);
    for (const v of GOOD_X) expect(isXUrl(v), v).toBe(true);
    for (const v of BAD_X) expect(isXUrl(v), String(v)).toBe(false);
  });
});
