/**
 * Community reactions and threaded replies (T498).
 *
 * Reactions are one document per person per emoji, id `{uid}__{key}`, which
 * the rules rebuild from the writer's uid and an allowlisted emoji. A reply
 * may name a `parentId`, which must be a reply in the same post. Counts are
 * the number of reaction and reply documents, so the counters on the post
 * stay out of every client's reach.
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
  deleteDoc,
  doc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { COMMUNITY_REACTIONS, reactionDocId } from '@kgc/shared';

const A = 'attendeeA';
const B = 'attendeeB';
const ORG = 'organizerU';
const DEMO = 'demoU';
const NOCLAIM = 'noClaimU';

let env: RulesTestEnvironment;

const claims = (uid: string, extra: Record<string, unknown> = {}) => ({
  registered: true,
  roles: ['attendee'],
  email: `${uid}@kgc.test`,
  email_verified: true,
  ...extra,
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const asDemo = () => env.authenticatedContext(DEMO, claims(DEMO, { demo: true })).firestore();
const asOrg = () =>
  env.authenticatedContext(ORG, claims(ORG, { roles: ['attendee', 'organizer'] })).firestore();
const asNoClaim = () =>
  env.authenticatedContext(NOCLAIM, { email: `${NOCLAIM}@kgc.test` }).firestore();

const POST = 'communityPosts/p1';
const reaction = (uid: string, emoji: string) => ({ uid, emoji, createdAt: serverTimestamp() });
const id = (uid: string, emoji: string) => reactionDocId(uid, emoji)!;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `kgc-rules-community-threads-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, POST), {
      eventId: 'kgc-2027', authorId: B, category: 'questions', title: 'Hello', body: 'Hi all',
      status: 'visible', replyCount: 0, reactionCount: 0,
    });
    await setDoc(doc(db, 'communityPosts/p2'), {
      eventId: 'kgc-2027', authorId: B, category: 'questions', title: 'Other', body: 'Other',
      status: 'visible', replyCount: 0, reactionCount: 0,
    });
    await setDoc(doc(db, `${POST}/replies/r1`), { authorId: B, body: 'First', status: 'visible' });
    await setDoc(doc(db, 'communityPosts/p2/replies/rOther'), {
      authorId: B, body: 'Elsewhere', status: 'visible',
    });
    // A reaction from before T498: keyed by the bare uid, one thumb.
    await setDoc(doc(db, `${POST}/reactions/${A}`), { uid: A, emoji: '👍' });
    await setDoc(doc(db, `${POST}/reactions/${id(B, '🎉')}`), { uid: B, emoji: '🎉' });
  });
});

describe('reactions on a post', () => {
  it('lets a signed-in attendee add several different emoji', async () => {
    for (const emoji of ['❤️', '😂', '🚀']) {
      await assertSucceeds(setDoc(doc(as(A), `${POST}/reactions/${id(A, emoji)}`), reaction(A, emoji)));
    }
  });

  it('accepts every emoji on the shared list', async () => {
    for (const r of COMMUNITY_REACTIONS) {
      await assertSucceeds(
        setDoc(doc(as(A), `${POST}/reactions/${A}__${r.key}`), reaction(A, r.emoji)),
      );
    }
  });

  it('lets anyone signed in with a ticket read who reacted', async () => {
    const snap = await assertSucceeds(getDocs(collection(as(B), `${POST}/reactions`)));
    expect(snap.size).toBe(2);
  });

  it('refuses reading and writing without the registered claim', async () => {
    await assertFails(getDocs(collection(asNoClaim(), `${POST}/reactions`)));
    await assertFails(
      setDoc(doc(asNoClaim(), `${POST}/reactions/${id(NOCLAIM, '👍')}`), reaction(NOCLAIM, '👍')),
    );
  });

  it('refuses the demo login, which stays read-only', async () => {
    await assertSucceeds(getDocs(collection(asDemo(), `${POST}/reactions`)));
    await assertFails(setDoc(doc(asDemo(), `${POST}/reactions/${id(DEMO, '👍')}`), reaction(DEMO, '👍')));
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), `${POST}/reactions/${id(DEMO, '❤️')}`), { uid: DEMO, emoji: '❤️' }),
    );
    await assertFails(deleteDoc(doc(asDemo(), `${POST}/reactions/${id(DEMO, '❤️')}`)));
  });

  it('refuses a reaction written as someone else, by path or by field', async () => {
    await assertFails(setDoc(doc(as(B), `${POST}/reactions/${id(A, '❤️')}`), reaction(A, '❤️')));
    await assertFails(setDoc(doc(as(B), `${POST}/reactions/${id(A, '❤️')}`), reaction(B, '❤️')));
    await assertFails(setDoc(doc(as(B), `${POST}/reactions/${id(B, '❤️')}`), reaction(A, '❤️')));
  });

  it('binds the id to the emoji, so each emoji is one document per person', async () => {
    // The id says heart, the body says thumbs up: a second thumb by another name.
    // (Build 4's short names. A hex key that does not spell its emoji passes
    // the rules and is dropped by the app and the trigger: see
    // community-reactions-any-emoji.test.ts.)
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__heart`), reaction(A, '👍')));
    // Any id that is not {uid}__{key}.
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__thumbsup2`), reaction(A, '👍')));
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}_thumbsup`), reaction(A, '👍')));
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/random-id`), reaction(A, '👍')));
    await assertFails(addDoc(collection(as(A), `${POST}/reactions`), reaction(A, '👍')));
    // The old bare-uid id takes no new writes.
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}`), reaction(A, '👍')));
  });

  it('refuses a build 4 short name that does not name its emoji', async () => {
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__poop`), reaction(A, '💩')));
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__thumbsup`), reaction(A, '👍🏿')));
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${A}__thumbsup`), { uid: A, emoji: 1 }));
  });

  it('refuses extra keys', async () => {
    await assertFails(
      setDoc(doc(as(A), `${POST}/reactions/${id(A, '❤️')}`), { ...reaction(A, '❤️'), count: 50 }),
    );
    await assertFails(
      setDoc(doc(as(A), `${POST}/reactions/${id(A, '❤️')}`), { ...reaction(A, '❤️'), name: 'x' }),
    );
  });

  it('lets a person take back their own reaction, old shape and new', async () => {
    await assertSucceeds(deleteDoc(doc(as(A), `${POST}/reactions/${A}`)));
    await assertSucceeds(deleteDoc(doc(as(B), `${POST}/reactions/${id(B, '🎉')}`)));
    // Already gone: a double tap is not an error.
    await assertSucceeds(deleteDoc(doc(as(B), `${POST}/reactions/${id(B, '🎉')}`)));
  });

  it('refuses taking back someone else’s', async () => {
    await assertFails(deleteDoc(doc(as(B), `${POST}/reactions/${A}`)));
    await assertFails(deleteDoc(doc(as(A), `${POST}/reactions/${id(B, '🎉')}`)));
  });

  it('refuses reacting once the app is read-only', async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), 'settings/appAccess'), {
        eventId: 'kgc-2027',
        key: 'appAccess',
        values: { closesAtMs: Date.now() + 3_600_000, readOnlyFromMs: Date.now() - 3_600_000 },
      }),
    );
    await assertFails(setDoc(doc(as(A), `${POST}/reactions/${id(A, '❤️')}`), reaction(A, '❤️')));
  });

  it('keeps the post counters out of reach', async () => {
    await assertFails(updateDoc(doc(as(A), POST), { reactionCount: 99 }));
    await assertFails(updateDoc(doc(as(B), POST), { reactionCount: 99 }));
    await assertFails(updateDoc(doc(as(B), POST), { replyCount: 99 }));
    await assertFails(updateDoc(doc(asOrg(), POST), { reactionCount: 99 }));
  });
});

describe('reactions on a reply', () => {
  const R1 = `${POST}/replies/r1/reactions`;

  it('takes the same per-emoji reactions as a post', async () => {
    await assertSucceeds(setDoc(doc(as(A), `${R1}/${id(A, '👀')}`), reaction(A, '👀')));
    await assertSucceeds(setDoc(doc(as(A), `${R1}/${id(A, '👍')}`), reaction(A, '👍')));
    await assertSucceeds(getDocs(collection(as(B), R1)));
    await assertSucceeds(deleteDoc(doc(as(A), `${R1}/${id(A, '👀')}`)));
  });

  it('refuses the same forgeries as on a post', async () => {
    await assertFails(setDoc(doc(as(B), `${R1}/${id(A, '👀')}`), reaction(A, '👀')));
    await assertFails(setDoc(doc(as(A), `${R1}/${A}__poop`), reaction(A, '💩')));
    await assertFails(setDoc(doc(as(A), `${R1}/${id(A, '👀')}`), { ...reaction(A, '👀'), x: 1 }));
    await assertFails(setDoc(doc(asDemo(), `${R1}/${id(DEMO, '👀')}`), reaction(DEMO, '👀')));
    await assertFails(setDoc(doc(asNoClaim(), `${R1}/${id(NOCLAIM, '👀')}`), reaction(NOCLAIM, '👀')));
  });

  it('refuses a reaction on a reply that does not exist', async () => {
    await assertFails(
      setDoc(doc(as(A), `${POST}/replies/ghost/reactions/${id(A, '👀')}`), reaction(A, '👀')),
    );
  });
});

describe('threaded replies', () => {
  const reply = (uid: string, extra: Record<string, unknown> = {}) => ({
    authorId: uid, body: 'Agreed', status: 'visible', createdAt: serverTimestamp(), ...extra,
  });

  it('lets an attendee reply to the post and to a reply', async () => {
    await assertSucceeds(addDoc(collection(as(A), `${POST}/replies`), reply(A)));
    await assertSucceeds(addDoc(collection(as(A), `${POST}/replies`), reply(A, { parentId: 'r1' })));
  });

  it('lets a reply to a reply be replied to in turn', async () => {
    await assertSucceeds(setDoc(doc(as(A), `${POST}/replies/r2`), reply(A, { parentId: 'r1' })));
    await assertSucceeds(setDoc(doc(as(B), `${POST}/replies/r3`), reply(B, { parentId: 'r2' })));
  });

  it('refuses a parent that does not exist, or is in another post', async () => {
    await assertFails(addDoc(collection(as(A), `${POST}/replies`), reply(A, { parentId: 'ghost' })));
    await assertFails(addDoc(collection(as(A), `${POST}/replies`), reply(A, { parentId: 'rOther' })));
  });

  it('refuses a parentId that is not a string, or names the reply itself', async () => {
    await assertFails(addDoc(collection(as(A), `${POST}/replies`), reply(A, { parentId: 7 })));
    await assertFails(addDoc(collection(as(A), `${POST}/replies`), reply(A, { parentId: null })));
    await assertFails(setDoc(doc(as(A), `${POST}/replies/rSelf`), reply(A, { parentId: 'rSelf' })));
  });

  it('refuses the demo login and anyone without a ticket', async () => {
    await assertFails(addDoc(collection(asDemo(), `${POST}/replies`), reply(DEMO, { parentId: 'r1' })));
    await assertFails(
      addDoc(collection(asNoClaim(), `${POST}/replies`), reply(NOCLAIM, { parentId: 'r1' })),
    );
  });

  it('refuses extra keys and a reply signed as someone else', async () => {
    await assertFails(
      addDoc(collection(as(A), `${POST}/replies`), reply(A, { parentId: 'r1', depth: 0 })),
    );
    await assertFails(addDoc(collection(as(A), `${POST}/replies`), reply(B, { parentId: 'r1' })));
  });

  it('does not let a reply be moved to another parent later', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${POST}/replies/r0`), {
        authorId: A, body: 'Other', status: 'visible',
      });
      await setDoc(doc(ctx.firestore(), `${POST}/replies/rA`), {
        authorId: A, body: 'Mine', status: 'visible', parentId: 'r1',
      });
    });
    await assertFails(updateDoc(doc(as(A), `${POST}/replies/rA`), { parentId: 'r0' }));
    await assertSucceeds(updateDoc(doc(as(A), `${POST}/replies/rA`), { body: 'Edited' }));
    await assertFails(updateDoc(doc(asOrg(), `${POST}/replies/rA`), { parentId: 'r0' }));
  });

  it('refuses a reply that arrives already hidden', async () => {
    await assertFails(
      addDoc(collection(as(A), `${POST}/replies`), reply(A, { parentId: 'r1', status: 'hidden' })),
    );
  });
});
