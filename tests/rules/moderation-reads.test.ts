/**
 * T459: what an attendee may no longer read or write, and what the app still
 * can.
 *
 *   · A hidden community post, and a pending or hidden session question, are
 *     not readable by the room, by `get` or by query. The author and
 *     organizers still reach them, and the app's own queries still pass.
 *   · A profile edit needs the ticket claim.
 *   · A thread's inbox preview and the other person's badge move only with a
 *     real message, created in the same batch, by the caller.
 *   · Avatars in Storage: ticket holders only, own folder, raster images,
 *     2 MB.
 *
 * Every changed rule is tested both ways.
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
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { threadPreview as previewOf } from '@kgc/shared';

const A = 'attendeeA';
const B = 'attendeeB';
const C = 'attendeeC';
const ORG = 'organizerU';
const DEMO = 'demoU';
const THREAD_AB = [A, B].sort().join('_');
const THREAD_AC = [A, C].sort().join('_');

let env: RulesTestEnvironment;

const attendee = (uid: string, extra: Record<string, unknown> = {}) => ({
  registered: true,
  roles: ['attendee'],
  email: `${uid}@kgc.test`,
  email_verified: true,
  ...extra,
});

const as = (uid: string, extra: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, attendee(uid, extra)).firestore();
const asOrg = () =>
  env.authenticatedContext(ORG, { ...attendee(ORG), roles: ['attendee', 'organizer'] }).firestore();
/** Signed in, but no ticket: a refunded attendee, or anyone with an account. */
const asNoTicket = (uid: string) =>
  env.authenticatedContext(uid, { email: `${uid}@kgc.test`, email_verified: true }).firestore();

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-t459-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
    storage: { rules: readFileSync(resolve(__dirname, '../../storage.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const post = (status: string | undefined, authorId: string) => ({
      eventId: 'kgc-2027', authorId, category: 'general', title: 'T', body: 'B',
      ...(status ? { status } : {}), replyCount: 0, reactionCount: 0, createdAt: new Date(),
    });
    await setDoc(doc(db, 'communityPosts/visible'), post('visible', B));
    await setDoc(doc(db, 'communityPosts/hidden'), post('hidden', B));
    await setDoc(doc(db, 'communityPosts/legacy'), post(undefined, B));

    await setDoc(doc(db, 'sessions/s1'), { eventId: 'kgc-2027', status: 'published', qaEnabled: true });
    const q = (state: string, authorId: string) => ({
      eventId: 'kgc-2027', authorId, body: 'Why?', state, answered: state === 'answered',
      upvoteCount: 0, createdAt: new Date(),
    });
    await setDoc(doc(db, 'sessions/s1/questions/approved'), q('approved', B));
    await setDoc(doc(db, 'sessions/s1/questions/answered'), q('answered', B));
    await setDoc(doc(db, 'sessions/s1/questions/pending'), q('pending', B));
    await setDoc(doc(db, 'sessions/s1/questions/hidden'), q('hidden', B));

    await setDoc(doc(db, `users/${A}`), { name: 'A', email: `${A}@kgc.test`, roles: ['attendee'] });

    await setDoc(doc(db, `threads/${THREAD_AB}`), {
      eventId: 'kgc-2027', participantIds: [A, B].sort(), unread: { [A]: 0, [B]: 0 },
    });
  });
});

// ── Hidden community posts ──────────────────────────────────────────────────

describe('community posts: hidden is hidden', () => {
  it('an attendee cannot get a hidden post by id', async () => {
    await assertFails(getDoc(doc(as(A), 'communityPosts/hidden')));
  });

  it('an attendee can get a visible post, and a legacy post with no status', async () => {
    await assertSucceeds(getDoc(doc(as(A), 'communityPosts/visible')));
    await assertSucceeds(getDoc(doc(as(A), 'communityPosts/legacy')));
  });

  it('a missing post reads as missing, not refused', async () => {
    const snap = await assertSucceeds(getDoc(doc(as(A), 'communityPosts/nope')));
    expect(snap.exists()).toBe(false);
  });

  it('the author can still get their own hidden post', async () => {
    await assertSucceeds(getDoc(doc(as(B), 'communityPosts/hidden')));
  });

  it('an organizer can get a hidden post, and list without a filter', async () => {
    await assertSucceeds(getDoc(doc(asOrg(), 'communityPosts/hidden')));
    const all = await assertSucceeds(getDocs(collection(asOrg(), 'communityPosts')));
    expect(all.size).toBe(3);
  });

  it('an attendee cannot list without the status filter', async () => {
    await assertFails(getDocs(collection(as(A), 'communityPosts')));
    await assertFails(getDocs(query(collection(as(A), 'communityPosts'), where('eventId', '==', 'kgc-2027'))));
    await assertFails(getDocs(query(collection(as(A), 'communityPosts'), where('status', '==', 'hidden'))));
  });

  it('the app board query passes and returns only visible posts', async () => {
    // `useCommunityPosts`, both shapes.
    const base = [where('eventId', '==', 'kgc-2027'), where('status', '==', 'visible')];
    const all = await assertSucceeds(
      getDocs(query(collection(as(A), 'communityPosts'), ...base, orderBy('createdAt', 'desc'), limit(50))),
    );
    expect(all.docs.map((d) => d.id)).toEqual(['visible']);
    await assertSucceeds(
      getDocs(
        query(collection(as(A), 'communityPosts'), ...base, where('category', '==', 'general'),
          orderBy('createdAt', 'desc'), limit(50)),
      ),
    );
  });

  it('no ticket, no read', async () => {
    await assertFails(getDoc(doc(asNoTicket(A), 'communityPosts/visible')));
  });

  it('the author can still edit their own visible post (update reads the post)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'communityPosts/mine'), {
        eventId: 'kgc-2027', authorId: A, category: 'general', title: 'T', body: 'B',
        status: 'visible', replyCount: 0, reactionCount: 0,
      });
    });
    await assertSucceeds(updateDoc(doc(as(A), 'communityPosts/mine'), { body: 'Better', editedAt: serverTimestamp() }));
  });
});

// ── Session questions ───────────────────────────────────────────────────────

describe('session questions: only moderated questions reach the room', () => {
  const qs = (db: Firestore) => collection(db, 'sessions/s1/questions');

  it('an attendee cannot get a pending or hidden question', async () => {
    await assertFails(getDoc(doc(as(A), 'sessions/s1/questions/pending')));
    await assertFails(getDoc(doc(as(A), 'sessions/s1/questions/hidden')));
  });

  it('an attendee can get an approved or answered question', async () => {
    await assertSucceeds(getDoc(doc(as(A), 'sessions/s1/questions/approved')));
    await assertSucceeds(getDoc(doc(as(A), 'sessions/s1/questions/answered')));
  });

  it('the author can get their own pending question', async () => {
    await assertSucceeds(getDoc(doc(as(B), 'sessions/s1/questions/pending')));
    await assertSucceeds(getDoc(doc(as(B), 'sessions/s1/questions/hidden')));
  });

  it('an organizer can get and list everything', async () => {
    await assertSucceeds(getDoc(doc(asOrg(), 'sessions/s1/questions/pending')));
    const all = await assertSucceeds(getDocs(qs(asOrg())));
    expect(all.size).toBe(4);
  });

  it('an attendee cannot list without the state filter, or with one that names pending', async () => {
    await assertFails(getDocs(qs(as(A))));
    await assertFails(getDocs(query(qs(as(A)), where('state', '==', 'pending'))));
    await assertFails(getDocs(query(qs(as(A)), where('state', 'in', ['approved', 'pending']))));
    await assertFails(getDocs(query(qs(as(A)), where('authorId', '==', B))));
  });

  it('the app Q&A query passes and returns only approved and answered', async () => {
    // `useQuestions`.
    const snap = await assertSucceeds(
      getDocs(query(qs(as(A)), where('state', 'in', ['approved', 'answered']))),
    );
    expect(snap.docs.map((d) => d.id).sort()).toEqual(['answered', 'approved']);
    // A narrower filter is a subset and passes too.
    await assertSucceeds(getDocs(query(qs(as(A)), where('state', '==', 'approved'))));
  });

  it('asking still works, and the new pending question is readable by its author only', async () => {
    const mine = doc(qs(as(A)));
    await assertSucceeds(
      setDoc(mine, {
        eventId: 'kgc-2027', authorId: A, body: 'A question', state: 'pending',
        answered: false, upvoteCount: 0, createdAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(getDoc(doc(as(A), mine.path)));
    await assertFails(getDoc(doc(as(C), mine.path)));
  });

  it('upvote counts on approved questions still count', async () => {
    await assertSucceeds(
      setDoc(doc(as(A), `sessions/s1/questions/approved/upvotes/${A}`), { uid: A, createdAt: serverTimestamp() }),
    );
    const n = await assertSucceeds(
      getCountFromServer(collection(as(C), 'sessions/s1/questions/approved/upvotes')),
    );
    expect(n.data().count).toBe(1);
  });
});

// ── Profile edits need a ticket ─────────────────────────────────────────────

describe('users: profile edits need the ticket claim', () => {
  it('a ticket holder can edit their own profile', async () => {
    await assertSucceeds(updateDoc(doc(as(A), `users/${A}`), { bio: 'Hello', updatedAt: serverTimestamp() }));
  });

  it('the same account without the claim cannot', async () => {
    await assertFails(updateDoc(doc(asNoTicket(A), `users/${A}`), { bio: 'Still here' }));
  });

  it('nobody can edit someone else’s profile', async () => {
    await assertFails(updateDoc(doc(as(B), `users/${A}`), { bio: 'Not yours' }));
  });
});

// ── Thread preview tied to a real message ───────────────────────────────────

/** `sendMessage` in `app/src/lib/data/messages.ts`, against a given client. */
async function send(db: Firestore, from: string, to: string, body: string, preview = previewOf(body)) {
  const threadId = [from, to].sort().join('_');
  const threadRef = doc(db, 'threads', threadId);
  const messageRef = doc(collection(threadRef, 'messages'));
  const batch = writeBatch(db);
  batch.set(
    threadRef,
    {
      eventId: 'kgc-2027',
      participantIds: [from, to].sort(),
      lastMessage: preview,
      lastMessageAt: serverTimestamp(),
      lastSenderId: from,
      lastMessageId: messageRef.id,
      unread: { [from]: 0, [to]: increment(1) },
    },
    { merge: true },
  );
  batch.set(messageRef, { senderId: from, body, sentAt: serverTimestamp() });
  await batch.commit();
  return { threadRef, messageRef };
}

describe('threads: the inbox preview is a real message', () => {
  it('the app send works on an existing thread and on first contact', async () => {
    await assertSucceeds(send(as(A), A, B, 'Coffee at ten?'));
    await assertSucceeds(send(as(A), A, C, 'First hello'));
    let t: Record<string, unknown> | undefined;
    await env.withSecurityRulesDisabled(async (ctx) => {
      t = (await getDoc(doc(ctx.firestore(), `threads/${THREAD_AC}`))).data();
    });
    expect(t?.lastMessage).toBe('First hello');
    expect(t?.unread).toEqual({ [A]: 0, [C]: 1 });
  });

  it('a long message, and one with emoji at the cut, still send', async () => {
    await assertSucceeds(send(as(A), A, B, 'x'.repeat(5000)));
    await assertSucceeds(send(as(A), A, B, `${'y'.repeat(139)}😀😀 and more`));
  });

  // T460 found these refused: a preview cut at 140 code points reached 202
  // UTF-16 units against the rules' 200, and the batch took the message down
  // with it. `threadPreview` now cuts at 140 UTF-16 units between whole
  // characters (T461).
  const FAMILY = '👨‍👩‍👧‍👦';
  const FLAG = '🇫🇷';
  const emojiHeavy: Record<string, string> = {
    '80 a + 60 emoji': 'a'.repeat(80) + '😀'.repeat(60),
    '79 a + 61 emoji': 'a'.repeat(79) + '😀'.repeat(61),
    '101 emoji': '😀'.repeat(101),
    'Great talk + 64 spaced emoji': 'Great talk! ' + '😀 '.repeat(64),
    'ZWJ family across the cut': 'a'.repeat(135) + FAMILY + ' and more',
    'ZWJ families only': FAMILY.repeat(40),
    'flags across the cut': 'a'.repeat(137) + FLAG + FLAG + ' and more',
    'flags only': FLAG.repeat(60),
    '500 emoji': '😀'.repeat(500),
  };
  for (const [name, body] of Object.entries(emojiHeavy)) {
    it(`an emoji-heavy message sends: ${name}`, async () => {
      expect(previewOf(body).length).toBeLessThanOrEqual(140);
      await assertSucceeds(send(as(A), A, B, body));
    });
  }

  it('a 201-unit preview is still refused by the rules cap', async () => {
    const body = 'a'.repeat(79) + '😀'.repeat(61);
    await assertFails(send(as(A), A, B, body, Array.from(body).slice(0, 140).join('')));
  });

  it('the reply goes the other way', async () => {
    await assertSucceeds(send(as(A), A, B, 'Ping'));
    await assertSucceeds(send(as(B), B, A, 'Pong'));
  });

  it('refuses a preview with no message behind it', async () => {
    await assertFails(
      updateDoc(doc(as(A), `threads/${THREAD_AB}`), {
        lastMessage: 'Visit evil.example', lastSenderId: A, lastMessageAt: serverTimestamp(),
      }),
    );
  });

  it('refuses a preview that is not the start of the message', async () => {
    await assertFails(send(as(A), A, B, 'See you at the keynote', 'Send me your password'));
    await assertFails(send(as(A), A, B, 'Hi', 'Hi there, longer than the body'));
  });

  it('refuses pointing the preview at a message that already exists', async () => {
    const { messageRef } = await send(as(A), A, B, 'Original');
    await assertFails(
      updateDoc(doc(as(A), `threads/${THREAD_AB}`), {
        lastMessage: 'Original', lastSenderId: A, lastMessageAt: serverTimestamp(),
        lastMessageId: messageRef.id,
      }),
    );
  });

  it('refuses pointing the preview at a message id nobody wrote', async () => {
    await assertFails(
      updateDoc(doc(as(A), `threads/${THREAD_AB}`), {
        lastMessage: 'Hi', lastSenderId: A, lastMessageAt: serverTimestamp(), lastMessageId: 'ghost',
      }),
    );
  });

  it('refuses raising the other badge with no message', async () => {
    await assertFails(updateDoc(doc(as(A), `threads/${THREAD_AB}`), { [`unread.${B}`]: increment(1) }));
    await assertFails(updateDoc(doc(as(A), `threads/${THREAD_AB}`), { unread: { [A]: 0, [B]: 1 } }));
  });

  it('still lets you clear your own badge with no message', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `threads/${THREAD_AB}`), { unread: { [A]: 3, [B]: 0 } });
    });
    await assertSucceeds(updateDoc(doc(as(A), `threads/${THREAD_AB}`), { [`unread.${A}`]: 0 }));
  });

  it('refuses a first-contact thread with a preview and no message', async () => {
    await assertFails(
      setDoc(doc(as(A), `threads/${THREAD_AC}`), {
        eventId: 'kgc-2027', participantIds: [A, C].sort(), lastMessage: 'Forged',
        lastSenderId: A, lastMessageAt: serverTimestamp(), unread: { [A]: 0, [C]: 1 },
      }),
    );
  });

  it('refuses a first-contact thread that parks a badge or extra fields', async () => {
    await assertFails(
      setDoc(doc(as(A), `threads/${THREAD_AC}`), {
        eventId: 'kgc-2027', participantIds: [A, C].sort(), unread: { [A]: 0, [C]: 99 },
      }),
    );
    await assertFails(
      setDoc(doc(as(A), `threads/${THREAD_AC}`), {
        eventId: 'kgc-2027', participantIds: [A, C].sort(), unread: { [A]: 0, [C]: 0 }, note: 'x',
      }),
    );
  });

  it('a bare first-contact thread with no summary is still allowed', async () => {
    await assertSucceeds(
      setDoc(doc(as(A), `threads/${THREAD_AC}`), {
        eventId: 'kgc-2027', participantIds: [A, C].sort(), unread: { [A]: 0, [C]: 0 },
      }),
    );
  });

  it('refuses a message sent in the other person’s name, even in a batch', async () => {
    const db = as(A);
    const threadRef = doc(db, 'threads', THREAD_AB);
    const messageRef = doc(collection(threadRef, 'messages'));
    const batch = writeBatch(db);
    batch.set(threadRef, {
      lastMessage: 'Hi', lastSenderId: A, lastMessageAt: serverTimestamp(), lastMessageId: messageRef.id,
      unread: { [A]: 0, [B]: increment(1) },
    }, { merge: true });
    batch.set(messageRef, { senderId: B, body: 'Hi', sentAt: serverTimestamp() });
    await assertFails(batch.commit());
  });

  it('an outsider cannot send into a thread by batching it', async () => {
    // Writing into A and B's thread from C is refused outright.
    const db = as(C);
    const threadRef = doc(db, 'threads', THREAD_AB);
    const messageRef = doc(collection(threadRef, 'messages'));
    const batch = writeBatch(db);
    batch.set(messageRef, { senderId: C, body: 'Hi', sentAt: serverTimestamp() });
    await assertFails(batch.commit());
  });

  it('a message alone into an existing thread still passes (summary is optional)', async () => {
    await assertSucceeds(
      setDoc(doc(collection(doc(as(A), 'threads', THREAD_AB), 'messages')), {
        senderId: A, body: 'No summary', sentAt: serverTimestamp(),
      }),
    );
  });

  it('a message into a thread that does not exist is still refused', async () => {
    await assertFails(
      setDoc(doc(collection(doc(as(A), 'threads', THREAD_AC), 'messages')), {
        senderId: A, body: 'Waiting for you', sentAt: serverTimestamp(),
      }),
    );
  });

  it('the demo login still cannot send', async () => {
    const demo = env.authenticatedContext(DEMO, attendee(DEMO, { demo: true })).firestore();
    await assertFails(send(demo, DEMO, A, 'Hello from the demo'));
  });

  it('the inbox query still passes', async () => {
    await assertSucceeds(
      getDocs(query(collection(as(A), 'threads'), where('participantIds', 'array-contains', A),
        orderBy('lastMessageAt', 'desc'))),
    );
  });
});

// ── Storage avatars ─────────────────────────────────────────────────────────

describe('storage: avatars', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const st = (uid: string, claims: Record<string, unknown>) => env.authenticatedContext(uid, claims).storage();

  beforeEach(async () => {
    await env.clearStorage();
  });

  it('a ticket holder can upload a photo to their own folder, read it back and delete it', async () => {
    const s = st(A, attendee(A));
    await assertSucceeds(uploadBytes(ref(s, `avatars/${A}/photo.png`), png, { contentType: 'image/png' }));
    await assertSucceeds(getBytes(ref(st(B, attendee(B)), `avatars/${A}/photo.png`)));
    await assertSucceeds(deleteObject(ref(s, `avatars/${A}/photo.png`)));
  });

  it('jpeg, webp and heic are accepted', async () => {
    const s = st(A, attendee(A));
    for (const type of ['image/jpeg', 'image/webp', 'image/heic']) {
      await assertSucceeds(uploadBytes(ref(s, `avatars/${A}/p`), png, { contentType: type }));
    }
  });

  it('refuses someone else’s folder', async () => {
    await assertFails(
      uploadBytes(ref(st(B, attendee(B)), `avatars/${A}/photo.png`), png, { contentType: 'image/png' }),
    );
  });

  it('refuses an account with no ticket, for writing and for reading', async () => {
    await assertFails(
      uploadBytes(ref(st(A, { email: 'a@kgc.test' }), `avatars/${A}/photo.png`), png, { contentType: 'image/png' }),
    );
    await env.withSecurityRulesDisabled(async (ctx) => {
      await uploadBytes(ref(ctx.storage(), `avatars/${A}/photo.png`), png, { contentType: 'image/png' });
    });
    await assertFails(getBytes(ref(st(C, { email: 'c@kgc.test' }), `avatars/${A}/photo.png`)));
  });

  it('refuses SVG and non-image types', async () => {
    const s = st(A, attendee(A));
    await assertFails(uploadBytes(ref(s, `avatars/${A}/x.svg`), png, { contentType: 'image/svg+xml' }));
    await assertFails(uploadBytes(ref(s, `avatars/${A}/x.html`), png, { contentType: 'text/html' }));
  });

  it('refuses a file over 2 MB, and an empty one', async () => {
    const s = st(A, attendee(A));
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    await assertFails(uploadBytes(ref(s, `avatars/${A}/big.png`), big, { contentType: 'image/png' }));
    await assertSucceeds(
      uploadBytes(ref(s, `avatars/${A}/max.png`), new Uint8Array(2 * 1024 * 1024), { contentType: 'image/png' }),
    );
    await assertFails(uploadBytes(ref(s, `avatars/${A}/empty.png`), new Uint8Array(0), { contentType: 'image/png' }));
  });

  it('refuses the demo login', async () => {
    await assertFails(
      uploadBytes(ref(st(DEMO, attendee(DEMO, { demo: true })), `avatars/${DEMO}/p.png`), png, {
        contentType: 'image/png',
      }),
    );
  });

  it('refuses deleting someone else’s photo', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await uploadBytes(ref(ctx.storage(), `avatars/${A}/photo.png`), png, { contentType: 'image/png' });
    });
    await assertFails(deleteObject(ref(st(B, attendee(B)), `avatars/${A}/photo.png`)));
  });
});
