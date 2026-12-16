/**
 * Session chat and gamification (T555), against the real rules file.
 *
 * Chat: `sessions/{id}/chat/{messageId}`, `sessionChatLimits/{uid}` and
 * `sessionChatMutes/{uid}`. A message goes out in one batch with the sender's
 * limit document, exactly as `sendChatMessage` in the app sends it. The attack
 * cases the brief names are each a test here: posting as someone else, an
 * oversize message, a muted user (per session and event-wide), chat turned off,
 * an unentitled user, and editing or hiding someone else's message.
 *
 * Gamification: no client, organizer included, can write a score or the board;
 * a score is readable by its owner only; the board by any ticket holder.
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
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit as limitTo,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

import { CHAT_MAX_LENGTH, CHAT_WINDOW_MAX } from '@kgc/shared';

const PROJECT_ID = `demo-kgc-rules-t555-${process.pid}`;

const A = 'attendeeA';
const B = 'attendeeB';
const MAIN = 'mainTicket';
const SPK = 'speakerU';
const ORG = 'organizerU';
const DEMO = 'demoU';
const STRANGER = 'stranger';

const OPEN = 'open-session';
const GATED = 'gated-session';
const OFF = 'chat-off-session';
const DRAFT = 'draft-session';

const ids = (n: number) => `Msg${String(n).padStart(17, '0')}`; // 20 alphanumerics

let env: RulesTestEnvironment;

const CONTEXTS: Record<string, { email: string; registered: boolean; roles: string[]; demo?: boolean }> = {
  [A]: { email: 'a@kgc.test', registered: true, roles: ['attendee'] },
  [B]: { email: 'b@kgc.test', registered: true, roles: ['attendee'] },
  [MAIN]: { email: 'main@kgc.test', registered: true, roles: ['attendee'] },
  [SPK]: { email: 'spk@kgc.test', registered: true, roles: ['attendee', 'speaker'] },
  [ORG]: { email: 'org@kgc.test', registered: true, roles: ['attendee', 'organizer'] },
  [DEMO]: { email: 'demo@kgc.test', registered: true, roles: ['attendee'], demo: true },
  [STRANGER]: { email: 'stranger@kgc.test', registered: false, roles: [] },
};

const as = (uid: string): Firestore => {
  const c = CONTEXTS[uid]!;
  return env
    .authenticatedContext(uid, {
      registered: c.registered,
      roles: c.roles,
      email: c.email,
      email_verified: true,
      ...(c.demo ? { demo: true } : {}),
    })
    .firestore() as unknown as Firestore;
};

const chatPath = (sessionId: string, id: string) => `sessions/${sessionId}/chat/${id}`;

const message = (uid: string, sessionId: string, over: Record<string, unknown> = {}) => ({
  eventId: 'kgc-2027',
  sessionId,
  authorId: uid,
  body: 'Great point about entity resolution.',
  hidden: false,
  createdAt: serverTimestamp(),
  ...over,
});

/** The app's send: the message and the sender's limit document in one batch. */
function send(
  db: Firestore,
  caller: string,
  sessionId: string,
  id: string,
  over: Record<string, unknown> = {},
  limit?: Record<string, unknown>,
) {
  const b = writeBatch(db);
  b.set(doc(db, chatPath(sessionId, id)), message(caller, sessionId, over));
  b.set(
    doc(db, `sessionChatLimits/${caller}`),
    limit ?? {
      lastAt: serverTimestamp(),
      windowStart: serverTimestamp(),
      count: 1,
      lastId: id,
      lastSessionId: sessionId,
    },
  );
  return b.commit();
}

const seed = (fn: (db: Firestore) => Promise<void>) =>
  env.withSecurityRulesDisabled(async (ctx) => fn(ctx.firestore() as unknown as Firestore));

const longAgo = () => Timestamp.fromMillis(Date.now() - 10 * 60_000);

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
    storage: { rules: readFileSync(resolve(__dirname, '../../storage.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await seed(async (db) => {
    const session = { eventId: 'kgc-2027', status: 'published', title: 'x' };
    await setDoc(doc(db, `sessions/${OPEN}`), session);
    await setDoc(doc(db, `sessions/${GATED}`), { ...session, streamTicketTypes: ['All Access'] });
    await setDoc(doc(db, `sessions/${OFF}`), { ...session, chatEnabled: false });
    await setDoc(doc(db, `sessions/${DRAFT}`), { ...session, status: 'draft' });
    await setDoc(doc(db, 'registrations/reg_a'), {
      email: 'a@kgc.test', altEmails: [], status: 'active', ticketType: 'All Access',
    });
    await setDoc(doc(db, 'registrations/reg_main'), {
      email: 'main@kgc.test', altEmails: [], status: 'active', ticketType: 'Main Conference',
    });
    await setDoc(doc(db, `users/${A}`), { eventId: 'kgc-2027', registrationId: 'reg_a' });
    await setDoc(doc(db, `users/${MAIN}`), { eventId: 'kgc-2027', registrationId: 'reg_main' });
    // B claims A's registration: the pointer is untrusted, so it must not help.
    await setDoc(doc(db, `users/${B}`), { eventId: 'kgc-2027', registrationId: 'reg_a' });
  });
});

describe('session chat: posting', () => {
  it('a ticket holder posts in an open session', async () => {
    await assertSucceeds(send(as(A), A, OPEN, ids(1)));
  });

  it('refuses posting as someone else', async () => {
    await assertFails(send(as(A), A, OPEN, ids(1), { authorId: B }));
  });

  it(`refuses a message over ${CHAT_MAX_LENGTH} characters, and accepts exactly ${CHAT_MAX_LENGTH}`, async () => {
    await assertFails(send(as(A), A, OPEN, ids(1), { body: 'x'.repeat(CHAT_MAX_LENGTH + 1) }));
    await assertSucceeds(send(as(B), B, OPEN, ids(2), { body: 'x'.repeat(CHAT_MAX_LENGTH) }));
  });

  it('refuses an empty body, a list body and a blocked word', async () => {
    await assertFails(send(as(A), A, OPEN, ids(1), { body: '' }));
    await assertFails(send(as(A), A, OPEN, ids(2), { body: ['hi', 'there'] }));
    await assertFails(send(as(A), A, OPEN, ids(3), { body: 'what a fucking talk' }));
  });

  it('refuses a message that arrives already hidden, with a client time, or with extra keys', async () => {
    await assertFails(send(as(A), A, OPEN, ids(1), { hidden: true }));
    await assertFails(send(as(A), A, OPEN, ids(2), { createdAt: Timestamp.now() }));
    await assertFails(send(as(A), A, OPEN, ids(3), { pinned: true }));
    await assertFails(send(as(A), A, OPEN, ids(4), { sessionId: GATED }));
  });

  it('refuses a message without the limit document, or with one naming another message', async () => {
    await assertFails(setDoc(doc(as(A), chatPath(OPEN, ids(1))), message(A, OPEN)));
    await assertFails(
      send(as(A), A, OPEN, ids(1), {}, {
        lastAt: serverTimestamp(), windowStart: serverTimestamp(), count: 1, lastId: ids(9), lastSessionId: OPEN,
      }),
    );
  });

  it('refuses a second message inside 3 seconds', async () => {
    await assertSucceeds(send(as(A), A, OPEN, ids(1)));
    const db = as(A);
    const prev = (await getDoc(doc(db, `sessionChatLimits/${A}`))).data()!;
    await assertFails(
      send(db, A, OPEN, ids(2), {}, { ...prev, lastAt: serverTimestamp(), count: prev.count + 1, lastId: ids(2) }),
    );
  });

  it('allows the next message after the gap, inside the same minute', async () => {
    const start = Timestamp.fromMillis(Date.now() - 30_000);
    await seed(async (db) => {
      await setDoc(doc(db, `sessionChatLimits/${A}`), {
        lastAt: Timestamp.fromMillis(Date.now() - 10_000), windowStart: start, count: 3, lastId: ids(0), lastSessionId: OPEN,
      });
    });
    await assertSucceeds(
      send(as(A), A, OPEN, ids(1), {}, {
        lastAt: serverTimestamp(), windowStart: start, count: 4, lastId: ids(1), lastSessionId: OPEN,
      }),
    );
  });

  it(`refuses message ${CHAT_WINDOW_MAX + 1} in one minute, and a count that does not move by one`, async () => {
    const start = Timestamp.fromMillis(Date.now() - 30_000);
    await seed(async (db) => {
      await setDoc(doc(db, `sessionChatLimits/${A}`), {
        lastAt: Timestamp.fromMillis(Date.now() - 10_000), windowStart: start, count: CHAT_WINDOW_MAX, lastId: ids(0), lastSessionId: OPEN,
      });
    });
    await assertFails(
      send(as(A), A, OPEN, ids(1), {}, {
        lastAt: serverTimestamp(), windowStart: start, count: CHAT_WINDOW_MAX + 1, lastId: ids(1), lastSessionId: OPEN,
      }),
    );
    // Resetting the count without a new window.
    await assertFails(
      send(as(A), A, OPEN, ids(2), {}, {
        lastAt: serverTimestamp(), windowStart: start, count: 1, lastId: ids(2), lastSessionId: OPEN,
      }),
    );
    // Claiming a new window before the minute is up.
    await assertFails(send(as(A), A, OPEN, ids(3)));
  });

  it('starts a new window once the minute has passed', async () => {
    await seed(async (db) => {
      await setDoc(doc(db, `sessionChatLimits/${A}`), {
        lastAt: longAgo(), windowStart: longAgo(), count: CHAT_WINDOW_MAX, lastId: ids(0), lastSessionId: OPEN,
      });
    });
    await assertSucceeds(send(as(A), A, OPEN, ids(1)));
  });

  it("refuses writing somebody else's limit document", async () => {
    const db = as(A);
    const b = writeBatch(db);
    b.set(doc(db, `sessionChatLimits/${B}`), {
      lastAt: serverTimestamp(), windowStart: serverTimestamp(), count: 1, lastId: ids(1), lastSessionId: OPEN,
    });
    await assertFails(b.commit());
  });

  it('refuses a muted user, per session and event-wide, and lets them post elsewhere', async () => {
    await seed(async (db) => {
      await setDoc(doc(db, `sessionChatMutes/${A}`), { eventId: 'kgc-2027', uid: A, all: false, sessions: [OPEN] });
      await setDoc(doc(db, `sessionChatMutes/${B}`), { eventId: 'kgc-2027', uid: B, all: true, sessions: [] });
    });
    await assertFails(send(as(A), A, OPEN, ids(1)));
    await assertSucceeds(send(as(A), A, GATED, ids(2)));
    await assertFails(send(as(B), B, OPEN, ids(3)));
  });

  it('lets a muted person read their own mute and nobody else read or write one', async () => {
    await seed(async (db) => {
      await setDoc(doc(db, `sessionChatMutes/${A}`), { eventId: 'kgc-2027', uid: A, all: true, sessions: [] });
    });
    await assertSucceeds(getDoc(doc(as(A), `sessionChatMutes/${A}`)));
    await assertFails(getDoc(doc(as(B), `sessionChatMutes/${A}`)));
    await assertFails(deleteDoc(doc(as(A), `sessionChatMutes/${A}`)));
    await assertFails(setDoc(doc(as(ORG), `sessionChatMutes/${B}`), { uid: B, all: true, sessions: [] }));
  });

  it('refuses posting when chat is off for the session', async () => {
    await assertFails(send(as(A), A, OFF, ids(1)));
  });

  it('refuses an unentitled user on a restricted session, and a borrowed ticket pointer', async () => {
    await assertFails(send(as(MAIN), MAIN, GATED, ids(1)));
    await assertFails(send(as(B), B, GATED, ids(2)));
    await assertSucceeds(send(as(A), A, GATED, ids(3)));
  });

  it('refuses a draft session, somebody without a ticket and the shared demo login', async () => {
    await assertFails(send(as(A), A, DRAFT, ids(1)));
    await assertFails(send(as(STRANGER), STRANGER, OPEN, ids(2)));
    await assertFails(send(as(DEMO), DEMO, OPEN, ids(3)));
  });

  it('lets organizers post anywhere, with their badge', async () => {
    await assertSucceeds(send(as(ORG), ORG, GATED, ids(1), { badge: 'organizer' }));
    await seed(async (db) => {
      await setDoc(doc(db, `sessionChatLimits/${ORG}`), {
        lastAt: longAgo(), windowStart: longAgo(), count: 1, lastId: ids(1), lastSessionId: GATED,
      });
    });
    await assertSucceeds(send(as(ORG), ORG, OFF, ids(2), { badge: 'organizer' }));
  });

  it('only gives a badge to someone holding the role', async () => {
    await assertFails(send(as(A), A, OPEN, ids(1), { badge: 'organizer' }));
    await assertFails(send(as(A), A, OPEN, ids(2), { badge: 'speaker' }));
    await assertSucceeds(send(as(SPK), SPK, OPEN, ids(3), { badge: 'speaker' }));
  });
});

describe('session chat: reading and moderation', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      const at = Timestamp.now();
      await setDoc(doc(db, chatPath(OPEN, ids(1))), { ...message(A, OPEN), createdAt: at });
      await setDoc(doc(db, chatPath(OPEN, ids(2))), { ...message(B, OPEN), hidden: true, createdAt: at });
      await setDoc(doc(db, chatPath(GATED, ids(3))), { ...message(A, GATED), createdAt: at });
    });
  });

  const visibleQuery = (db: Firestore, sessionId: string) =>
    query(
      collection(db, `sessions/${sessionId}/chat`),
      where('hidden', '==', false),
      orderBy('createdAt', 'desc'),
      limitTo(100),
    );

  it('lists the visible messages, the query the app sends', async () => {
    await assertSucceeds(getDocs(visibleQuery(as(B), OPEN)));
  });

  it('refuses a list that does not filter out hidden messages', async () => {
    await assertFails(getDocs(collection(as(A), `sessions/${OPEN}/chat`)));
  });

  it('lets organizers list everything', async () => {
    await assertSucceeds(getDocs(collection(as(ORG), `sessions/${OPEN}/chat`)));
  });

  it('refuses reading a restricted chat without the ticket', async () => {
    await assertFails(getDocs(visibleQuery(as(MAIN), GATED)));
    await assertSucceeds(getDocs(visibleQuery(as(A), GATED)));
  });

  it('hides a hidden message from others but not its author', async () => {
    await assertFails(getDoc(doc(as(A), chatPath(OPEN, ids(2)))));
    await assertSucceeds(getDoc(doc(as(B), chatPath(OPEN, ids(2)))));
  });

  it("refuses editing someone else's message, and your own", async () => {
    await assertFails(updateDoc(doc(as(B), chatPath(OPEN, ids(1))), { body: 'I never said this' }));
    await assertFails(updateDoc(doc(as(A), chatPath(OPEN, ids(1))), { body: 'edited' }));
    await assertFails(updateDoc(doc(as(B), chatPath(OPEN, ids(1))), { hidden: true }));
  });

  // T597: organizers delete from the dashboard (Admin SDK), not a client.
  it("refuses deleting someone else's message, organizer clients included; the author may", async () => {
    await assertFails(deleteDoc(doc(as(B), chatPath(OPEN, ids(1)))));
    await assertSucceeds(deleteDoc(doc(as(A), chatPath(OPEN, ids(1)))));
    await assertFails(deleteDoc(doc(as(ORG), chatPath(GATED, ids(3)))));
  });

  // T597: hiding and restoring are on the dashboard's Session Chats (Admin SDK).
  it('lets no client update a message, organizers included', async () => {
    const ref = doc(as(ORG), chatPath(OPEN, ids(1)));
    await assertFails(updateDoc(ref, { hidden: true, hiddenAt: serverTimestamp(), hiddenBy: ORG }));
    await assertFails(updateDoc(ref, { hidden: false }));
    await assertFails(updateDoc(ref, { body: 'rewritten' }));
    await assertFails(updateDoc(ref, { authorId: B }));
  });
});

describe('gamification', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await setDoc(doc(db, `engagementScores/${A}`), { eventId: 'kgc-2027', uid: A, points: 40, rank: 2 });
      await setDoc(doc(db, 'engagementBoard/current'), { eventId: 'kgc-2027', enabled: true, entries: [] });
      await setDoc(doc(db, 'settings/gamification'), { key: 'gamification', values: { enabled: true } });
    });
  });

  it('a score is readable by its owner only', async () => {
    await assertSucceeds(getDoc(doc(as(A), `engagementScores/${A}`)));
    await assertFails(getDoc(doc(as(B), `engagementScores/${A}`)));
    await assertFails(getDocs(collection(as(ORG), 'engagementScores')));
  });

  it('no client writes a score, its own included, organizers included', async () => {
    await assertFails(setDoc(doc(as(A), `engagementScores/${A}`), { uid: A, points: 99999 }));
    await assertFails(updateDoc(doc(as(A), `engagementScores/${A}`), { points: 99999 }));
    await assertFails(setDoc(doc(as(B), `engagementScores/${B}`), { uid: B, points: 1 }));
    await assertFails(updateDoc(doc(as(ORG), `engagementScores/${A}`), { points: 0 }));
    await assertFails(deleteDoc(doc(as(A), `engagementScores/${A}`)));
  });

  it('the board is readable by ticket holders and writable by nobody', async () => {
    await assertSucceeds(getDoc(doc(as(B), 'engagementBoard/current')));
    await assertFails(getDoc(doc(as(STRANGER), 'engagementBoard/current')));
    await assertFails(updateDoc(doc(as(A), 'engagementBoard/current'), { entries: [{ uid: A, points: 1e6 }] }));
    await assertFails(updateDoc(doc(as(ORG), 'engagementBoard/current'), { entries: [] }));
  });

  it('the settings are readable by ticket holders and writable by nobody', async () => {
    await assertSucceeds(getDoc(doc(as(A), 'settings/gamification')));
    await assertFails(getDoc(doc(as(STRANGER), 'settings/gamification')));
    await assertFails(setDoc(doc(as(ORG), 'settings/gamification'), { values: { enabled: false } }));
  });

  it('an attendee may opt out of the leaderboard on their profile, with a real boolean only', async () => {
    await seed(async (db) => {
      await setDoc(doc(db, `users/${A}`), { eventId: 'kgc-2027', registrationId: 'reg_a', name: 'A' });
    });
    await assertSucceeds(updateDoc(doc(as(A), `users/${A}`), { leaderboardOptOut: true }));
    await assertFails(updateDoc(doc(as(A), `users/${A}`), { leaderboardOptOut: 'yes' }));
    await assertFails(updateDoc(doc(as(B), `users/${A}`), { leaderboardOptOut: false }));
  });
});

describe('community post photo (the introduce-yourself post)', () => {
  const photo = (uid: string) =>
    `https://firebasestorage.googleapis.com/v0/b/demo-kgc.appspot.com/o/communityPhotos%2F${uid}%2F1765500000000.jpg?alt=media&token=abc-123`;
  const post = (uid: string, over: Record<string, unknown> = {}) => ({
    eventId: 'kgc-2027',
    authorId: uid,
    category: '',
    title: '',
    body: "Hi everyone! I'm Ada.",
    status: 'visible',
    replyCount: 0,
    reactionCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...over,
  });

  it('accepts a post with your own photo, and one with none', async () => {
    await assertSucceeds(setDoc(doc(as(A), 'communityPosts/p1'), post(A, { imageUrl: photo(A) })));
    await assertSucceeds(setDoc(doc(as(A), 'communityPosts/p2'), post(A)));
  });

  it("refuses someone else's photo, an avatar path and an outside link", async () => {
    await assertFails(setDoc(doc(as(A), 'communityPosts/p1'), post(A, { imageUrl: photo(B) })));
    await assertFails(
      setDoc(doc(as(A), 'communityPosts/p2'), post(A, { imageUrl: photo(A).replace('communityPhotos', 'avatars') })),
    );
    await assertFails(
      setDoc(doc(as(A), 'communityPosts/p3'), post(A, { imageUrl: 'https://evil.example/x.jpg' })),
    );
  });
});

describe('storage: community post photos', () => {
  const storageAs = (uid: string) => {
    const c = CONTEXTS[uid]!;
    return env
      .authenticatedContext(uid, { registered: c.registered, roles: c.roles, email: c.email, ...(c.demo ? { demo: true } : {}) })
      .storage();
  };
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

  it('lets a ticket holder upload to their own folder only', async () => {
    await assertSucceeds(
      uploadBytes(ref(storageAs(A), `communityPhotos/${A}/1765500000000.jpg`), jpeg, { contentType: 'image/jpeg' }),
    );
    await assertFails(
      uploadBytes(ref(storageAs(A), `communityPhotos/${B}/1765500000000.jpg`), jpeg, { contentType: 'image/jpeg' }),
    );
  });

  it('refuses the demo login, no ticket, and a non-image', async () => {
    await assertFails(
      uploadBytes(ref(storageAs(DEMO), `communityPhotos/${DEMO}/1.jpg`), jpeg, { contentType: 'image/jpeg' }),
    );
    await assertFails(
      uploadBytes(ref(storageAs(STRANGER), `communityPhotos/${STRANGER}/1.jpg`), jpeg, { contentType: 'image/jpeg' }),
    );
    await assertFails(
      uploadBytes(ref(storageAs(A), `communityPhotos/${A}/1.svg`), jpeg, { contentType: 'image/svg+xml' }),
    );
  });
});
