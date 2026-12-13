/**
 * Scored writes carry the server's clock (T564, from the T568 gate).
 *
 * The leaderboard recompute (T555) caps each action per day, by the date on
 * the source document. T568 beat every cap from one phone by writing those
 * dates itself: 600 made-up saved contacts over 60 days, 100 posts over 20
 * days, backdated replies, reactions backdated and then re-dated by update.
 * Each attack in that report is a test here, against the real rules file,
 * next to the write the app really sends, which must still pass.
 *
 * Chat already pinned its time; `session-chat.test.ts` covers it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { Timestamp, doc, serverTimestamp, setDoc, updateDoc, type Firestore } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const PROJECT_ID = `demo-kgc-rules-t564-${process.pid}`;

const A = 'attendeeA';
const B = 'attendeeB';
const C = 'attendeeC'; // in the directory only, no users document
const POST = 'communityPosts/p1';
const DAY = 86_400_000;

let env: RulesTestEnvironment;

const as = (uid: string): Firestore =>
  env
    .authenticatedContext(uid, {
      registered: true,
      roles: ['attendee'],
      email: `${uid}@kgc.test`,
      email_verified: true,
    })
    .firestore() as unknown as Firestore;

const seed = (fn: (db: Firestore) => Promise<void>) =>
  env.withSecurityRulesDisabled(async (ctx) => fn(ctx.firestore() as unknown as Firestore));

const daysAgo = (n: number) => Timestamp.fromMillis(Date.now() - n * DAY);
const inDays = (n: number) => Timestamp.fromMillis(Date.now() + n * DAY);

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await seed(async (db) => {
    await setDoc(doc(db, `users/${A}`), { eventId: 'kgc-2027' });
    await setDoc(doc(db, `users/${B}`), { eventId: 'kgc-2027' });
    await setDoc(doc(db, `directory/${C}`), { name: 'Cee' });
    await setDoc(doc(db, POST), {
      eventId: 'kgc-2027', authorId: B, category: '', title: 'Hello', body: 'Hi all',
      status: 'visible', replyCount: 0, reactionCount: 0, createdAt: daysAgo(1),
    });
    await setDoc(doc(db, 'communityPosts/mine'), {
      eventId: 'kgc-2027', authorId: A, category: '', title: 'Mine', body: 'Mine',
      status: 'visible', replyCount: 0, reactionCount: 0, createdAt: daysAgo(1),
    });
    await setDoc(doc(db, `${POST}/replies/r1`), { authorId: B, body: 'First', status: 'visible', createdAt: daysAgo(1) });
    await setDoc(doc(db, 'sessions/s1'), { eventId: 'kgc-2027', status: 'published', title: 'x' });
    await setDoc(doc(db, 'sessions/s1/polls/openPoll'), {
      question: 'Pick',
      options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
      open: true, tallies: { a: 0, b: 0 }, totalVotes: 0,
    });
    await setDoc(doc(db, 'sponsors/sp1'), { name: 'Sponsor' });
    await setDoc(doc(db, `threads/${A}_${B}`), { participantIds: [A, B], unread: { [A]: 0, [B]: 0 } });
  });
});

describe('saved contacts (connection points)', () => {
  const save = (db: Firestore, contact: string, over: Record<string, unknown> = {}) =>
    setDoc(doc(db, `users/${A}/savedContacts/${contact}`), { contactUid: contact, savedAt: serverTimestamp(), ...over });

  it('the app write passes: a real person, the server clock', async () => {
    await assertSucceeds(save(as(A), B));
    await assertSucceeds(save(as(A), C)); // in the directory, no account document
  });

  it('refuses a made-up person (T568: 600 fake contacts)', async () => {
    await assertFails(save(as(A), 'fake-3-7'));
  });

  it('refuses a contactUid that is not the document id, and saving yourself', async () => {
    await assertFails(save(as(A), B, { contactUid: 'fake-1' }));
    await assertFails(save(as(A), A));
  });

  it('refuses a client date: backdated, in the future, or a plain number', async () => {
    await assertFails(save(as(A), B, { savedAt: daysAgo(30) }));
    await assertFails(save(as(A), B, { savedAt: inDays(30) }));
    await assertFails(save(as(A), B, { savedAt: Date.now() - 99 * DAY }));
    await assertFails(save(as(A), B, { savedAt: Timestamp.now() }));
  });

  it('refuses moving the date or the person by update; a note may change', async () => {
    await assertSucceeds(save(as(A), B));
    const ref = doc(as(A), `users/${A}/savedContacts/${B}`);
    await assertFails(updateDoc(ref, { savedAt: daysAgo(5) }));
    await assertFails(updateDoc(ref, { contactUid: C }));
    await assertFails(setDoc(ref, { contactUid: B, savedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref, { note: 'Met at the coffee bar' }));
  });
});

describe('community posts and replies', () => {
  const post = (over: Record<string, unknown> = {}) => ({
    eventId: 'kgc-2027', authorId: A, category: '', title: 'Hi', body: 'Hello all',
    status: 'visible', replyCount: 0, reactionCount: 0,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over,
  });

  it('the app post passes', async () => {
    await assertSucceeds(setDoc(doc(as(A), 'communityPosts/new1'), post()));
  });

  it('refuses a backdated or future post, one without a date, or a client updatedAt (T568: 100 posts over 20 days)', async () => {
    await assertFails(setDoc(doc(as(A), 'communityPosts/new1'), post({ createdAt: daysAgo(3) })));
    await assertFails(setDoc(doc(as(A), 'communityPosts/new2'), post({ createdAt: inDays(3) })));
    const { createdAt: _c, ...undated } = post();
    await assertFails(setDoc(doc(as(A), 'communityPosts/new3'), undated));
    await assertFails(setDoc(doc(as(A), 'communityPosts/new4'), post({ updatedAt: daysAgo(3) })));
  });

  it('refuses re-dating your own post', async () => {
    await assertFails(updateDoc(doc(as(A), 'communityPosts/mine'), { createdAt: daysAgo(9) }));
  });

  const reply = (over: Record<string, unknown> = {}) => ({
    authorId: A, body: 'Agreed', status: 'visible', createdAt: serverTimestamp(), ...over,
  });

  it('the app reply passes; a backdated one is refused (T568: a reply 50 days back)', async () => {
    await assertSucceeds(setDoc(doc(as(A), `${POST}/replies/x1`), reply()));
    await assertFails(setDoc(doc(as(A), `${POST}/replies/x2`), reply({ createdAt: daysAgo(50) })));
    await assertFails(setDoc(doc(as(A), `${POST}/replies/x3`), reply({ createdAt: inDays(1) })));
  });

  it('refuses re-dating your own reply', async () => {
    await assertSucceeds(setDoc(doc(as(A), `${POST}/replies/x1`), reply()));
    await assertFails(updateDoc(doc(as(A), `${POST}/replies/x1`), { createdAt: daysAgo(9) }));
  });
});

describe('reactions', () => {
  const r = (over: Record<string, unknown> = {}) => ({ uid: A, emoji: '👍', createdAt: serverTimestamp(), ...over });
  const onPost = (path: string) => doc(as(A), `${path}/reactions/${A}__thumbsup`);

  it('the app reaction passes, on a post, a reply and your own post', async () => {
    await assertSucceeds(setDoc(onPost(POST), r()));
    await assertSucceeds(setDoc(onPost(`${POST}/replies/r1`), r()));
    await assertSucceeds(setDoc(onPost('communityPosts/mine'), r()));
  });

  it('refuses a backdated or future reaction (T568: 40 days back, also on your own post)', async () => {
    await assertFails(setDoc(onPost(POST), r({ createdAt: daysAgo(40) })));
    await assertFails(setDoc(onPost(`${POST}/replies/r1`), r({ createdAt: daysAgo(40) })));
    await assertFails(setDoc(onPost('communityPosts/mine'), r({ createdAt: daysAgo(40) })));
    await assertFails(setDoc(onPost(POST), r({ createdAt: inDays(2) })));
  });

  it('refuses moving a reaction date by update (T568), on a post and a reply', async () => {
    await assertSucceeds(setDoc(onPost(POST), r()));
    await assertFails(updateDoc(onPost(POST), { createdAt: daysAgo(40) }));
    await assertFails(setDoc(onPost(POST), r())); // a fresh stamp is a new date too
    await assertSucceeds(setDoc(onPost(`${POST}/replies/r1`), r()));
    await assertFails(updateDoc(onPost(`${POST}/replies/r1`), { createdAt: daysAgo(40) }));
  });
});

describe('Q&A questions and poll votes', () => {
  const question = (over: Record<string, unknown> = {}) => ({
    eventId: 'kgc-2027', authorId: A, body: 'How?', state: 'pending', answered: false, upvoteCount: 0,
    createdAt: serverTimestamp(), ...over,
  });

  it('the app question passes; a backdated or future one is refused', async () => {
    await assertSucceeds(setDoc(doc(as(A), 'sessions/s1/questions/q1'), question()));
    await assertFails(setDoc(doc(as(A), 'sessions/s1/questions/q2'), question({ createdAt: daysAgo(4) })));
    await assertFails(setDoc(doc(as(A), 'sessions/s1/questions/q3'), question({ createdAt: inDays(4) })));
  });

  it('refuses re-dating your question', async () => {
    await assertSucceeds(setDoc(doc(as(A), 'sessions/s1/questions/q1'), question()));
    await assertFails(updateDoc(doc(as(A), 'sessions/s1/questions/q1'), { createdAt: daysAgo(4) }));
  });

  const vote = (over: Record<string, unknown> = {}) => ({ uid: A, optionIds: ['a'], createdAt: serverTimestamp(), ...over });
  const ballot = () => doc(as(A), `sessions/s1/polls/openPoll/votes/${A}`);

  it('the app vote and a changed vote pass, both stamped now', async () => {
    await assertSucceeds(setDoc(ballot(), vote()));
    await assertSucceeds(setDoc(ballot(), vote({ optionIds: ['b'] })));
  });

  it('refuses a backdated or undated vote, and back-dating it by update', async () => {
    await assertFails(setDoc(ballot(), vote({ createdAt: daysAgo(2) })));
    await assertFails(setDoc(ballot(), { uid: A, optionIds: ['a'] }));
    await assertFails(setDoc(ballot(), { uid: A, optionIds: ['a'], updatedAt: daysAgo(2) }));
    await assertSucceeds(setDoc(ballot(), vote()));
    await assertFails(updateDoc(ballot(), { createdAt: daysAgo(2) }));
  });
});

describe('booth stamps (sponsor leads) and direct messages', () => {
  const lead = (over: Record<string, unknown> = {}) => ({
    uid: A, name: 'Ann', email: 'a@kgc.test', message: 'Hi', createdAt: serverTimestamp(), ...over,
  });

  it('a lead stamped now passes; a backdated one is refused', async () => {
    await assertFails(setDoc(doc(as(A), `sponsors/sp1/leads/${A}`), lead({ createdAt: daysAgo(3) })));
    await assertSucceeds(setDoc(doc(as(A), `sponsors/sp1/leads/${A}`), lead()));
  });

  const msg = (over: Record<string, unknown> = {}) => ({ senderId: A, body: 'Hello', sentAt: serverTimestamp(), ...over });

  it('the app message passes; a backdated or future one is refused', async () => {
    await assertSucceeds(setDoc(doc(as(A), `threads/${A}_${B}/messages/m1`), msg()));
    await assertFails(setDoc(doc(as(A), `threads/${A}_${B}/messages/m2`), msg({ sentAt: daysAgo(6) })));
    await assertFails(setDoc(doc(as(A), `threads/${A}_${B}/messages/m3`), msg({ sentAt: inDays(6) })));
  });
});
