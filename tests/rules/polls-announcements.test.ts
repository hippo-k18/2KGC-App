/**
 * T569: multi-answer polls, and targeted, scheduled announcements.
 *
 * - A single-answer poll takes exactly one answer; a multi-answer poll takes
 *   several, each once, each on the poll. `multiSelect` cannot be smuggled in
 *   by an attendee, and tallies stay server-owned.
 * - `announcementQueue` (drafts, schedules, who a targeted send went to) has
 *   no match block, so every client is refused, organizer included.
 * - A targeted announcement is a notice in the recipient's own
 *   `notifications`: only they can read or list it, nobody can forge one, and
 *   "mark read" cannot rewrite it.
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
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const A = 'attendeeA';
const B = 'attendeeB';
const ORG = 'organizerU';
const EVENT = 'kgc-2027';

const claims = (uid: string, extra: Record<string, unknown> = {}) => ({
  registered: true,
  roles: ['attendee'],
  email: `${uid}@kgc.test`,
  email_verified: true,
  ...extra,
});

let env: RulesTestEnvironment;
const asA = () => env.authenticatedContext(A, claims(A)).firestore();
const asB = () => env.authenticatedContext(B, claims(B)).firestore();
const asOrg = () => env.authenticatedContext(ORG, claims(ORG, { roles: ['organizer'] })).firestore();
const asDemo = () => env.authenticatedContext('demoU', claims('demoU', { demo: true })).firestore();

const options = [
  { id: 'a', label: 'A' },
  { id: 'b', label: 'B' },
  { id: 'c', label: 'C' },
];
const tallies = { a: 0, b: 0, c: 0 };

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-t569-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'sessions/s1'), { eventId: EVENT, title: 'Keynote', status: 'published' });
    await setDoc(doc(db, 'sessions/s1/polls/single'), {
      eventId: EVENT, question: 'One?', options, open: true, tallies, totalVotes: 0,
    });
    await setDoc(doc(db, 'sessions/s1/polls/legacy'), {
      // Written before `multiSelect` existed: must read as single-answer.
      eventId: EVENT, question: 'Old?', options, open: true, tallies, totalVotes: 0,
    });
    await setDoc(doc(db, 'sessions/s1/polls/multi'), {
      eventId: EVENT, question: 'Many?', options, open: true, multiSelect: true, tallies, totalVotes: 0,
    });
    await setDoc(doc(db, 'sessions/s1/polls/multiClosed'), {
      eventId: EVENT, question: 'Shut', options, open: false, multiSelect: true, tallies, totalVotes: 0,
    });
    await setDoc(doc(db, 'announcementQueue/q1'), {
      eventId: EVENT, title: 'VIP lunch moved', body: 'Room 2', status: 'scheduled',
      audience: { kind: 'tickets', ticketTypes: ['VIP'] }, audienceLabel: 'Ticket: VIP',
      push: true, email: 'all', sendAt: Timestamp.fromMillis(Date.now() + 3_600_000),
    });
    await setDoc(doc(db, `users/${A}/notifications/ann_q0`), {
      type: 'announcement', title: 'VIP lunch moved', body: 'Room 2',
      href: '/community/announcements', read: false, createdAt: Timestamp.now(),
    });
    await setDoc(doc(db, `users/${A}/notifications/n1`), {
      type: 'agenda-change', title: 'Room changed', read: false, createdAt: Timestamp.now(),
    });
  });
});

const ballot = (pollId: string, uid: string) =>
  doc(asA(), `sessions/s1/polls/${pollId}/votes/${uid}`);

describe('single-answer polls', () => {
  it('accepts one answer', async () => {
    await assertSucceeds(setDoc(ballot('single', A), { uid: A, optionIds: ['b'], createdAt: serverTimestamp() }));
  });

  it('refuses two answers on a single-answer poll', async () => {
    await assertFails(setDoc(ballot('single', A), { uid: A, optionIds: ['a', 'b'], createdAt: serverTimestamp() }));
  });

  it('reads a poll without multiSelect as single-answer', async () => {
    await assertFails(setDoc(ballot('legacy', A), { uid: A, optionIds: ['a', 'c'], createdAt: serverTimestamp() }));
    await assertSucceeds(setDoc(ballot('legacy', A), { uid: A, optionIds: ['c'], createdAt: serverTimestamp() }));
  });

  it('refuses changing an accepted vote into two answers', async () => {
    await assertSucceeds(setDoc(ballot('single', A), { uid: A, optionIds: ['a'], createdAt: serverTimestamp() }));
    await assertFails(setDoc(ballot('single', A), { uid: A, optionIds: ['a', 'b'], createdAt: serverTimestamp() }));
  });
});

describe('multi-answer polls', () => {
  it('accepts several answers, and changing them', async () => {
    await assertSucceeds(setDoc(ballot('multi', A), { uid: A, optionIds: ['a', 'c'], createdAt: serverTimestamp() }));
    await assertSucceeds(setDoc(ballot('multi', A), { uid: A, optionIds: ['a', 'b', 'c'], createdAt: serverTimestamp() }));
    await assertSucceeds(setDoc(ballot('multi', A), { uid: A, optionIds: ['b'], createdAt: serverTimestamp() }));
  });

  it('refuses the same answer twice, an unknown answer, or none', async () => {
    await assertFails(setDoc(ballot('multi', A), { uid: A, optionIds: ['a', 'a'], createdAt: serverTimestamp() }));
    await assertFails(setDoc(ballot('multi', A), { uid: A, optionIds: ['a', 'zzz'], createdAt: serverTimestamp() }));
    await assertFails(setDoc(ballot('multi', A), { uid: A, optionIds: [], createdAt: serverTimestamp() }));
  });

  it('refuses a ballot in someone else’s name, on a closed poll, or from the demo login', async () => {
    await assertFails(setDoc(ballot('multi', B), { uid: B, optionIds: ['a'], createdAt: serverTimestamp() }));
    await assertFails(setDoc(ballot('multiClosed', A), { uid: A, optionIds: ['a', 'b'], createdAt: serverTimestamp() }));
    await assertFails(
      setDoc(doc(asDemo(), 'sessions/s1/polls/multi/votes/demoU'), { uid: 'demoU', optionIds: ['a'] }),
    );
  });

  it('keeps ballots secret from other attendees', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `sessions/s1/polls/multi/votes/${A}`), { uid: A, optionIds: ['a', 'b'] });
    });
    await assertFails(getDoc(doc(asB(), `sessions/s1/polls/multi/votes/${A}`)));
    await assertFails(getDocs(collection(asB(), 'sessions/s1/polls/multi/votes')));
  });
});

describe('poll documents stay organizer- and server-owned', () => {
  it('refuses an attendee turning a poll multi-answer', async () => {
    await assertFails(updateDoc(doc(asA(), 'sessions/s1/polls/single'), { multiSelect: true }));
  });

  it('refuses any client writing tallies, the stamp or live results', async () => {
    await assertFails(updateDoc(doc(asA(), 'sessions/s1/polls/multi'), { tallies: { a: 99, b: 0, c: 0 } }));
    await assertFails(updateDoc(doc(asOrg(), 'sessions/s1/polls/multi'), { totalVotes: 99 }));
    await assertFails(updateDoc(doc(asOrg(), 'sessions/s1/polls/multi'), { talliesUpdatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(asA(), 'sessions/s1/polls/multi'), { liveResults: true }));
  });

  it('lets attendees read polls, but not list open polls across sessions', async () => {
    await assertSucceeds(getDoc(doc(asA(), 'sessions/s1/polls/multi')));
    // The timer's collection-group query is Admin SDK only.
    await assertFails(getDocs(query(collectionGroup(asA(), 'polls'), where('open', '==', true))));
  });
});

describe('announcementQueue is server-only', () => {
  it('refuses every client read, list and write, organizer included', async () => {
    for (const db of [asA(), asOrg()]) {
      await assertFails(getDoc(doc(db, 'announcementQueue/q1')));
      await assertFails(getDocs(collection(db, 'announcementQueue')));
      await assertFails(setDoc(doc(db, 'announcementQueue/q2'), { eventId: EVENT, title: 'x', status: 'scheduled' }));
      await assertFails(updateDoc(doc(db, 'announcementQueue/q1'), { status: 'draft' }));
      await assertFails(deleteDoc(doc(db, 'announcementQueue/q1')));
    }
  });
});

describe('targeted announcements (notices)', () => {
  it('lets the recipient list their announcements by type', async () => {
    const snap = await assertSucceeds(
      getDocs(query(collection(asA(), `users/${A}/notifications`), where('type', '==', 'announcement'))),
    );
    expect(snap.docs.map((d) => d.id)).toEqual(['ann_q0']);
  });

  it('refuses anyone else reading or listing them, organizer included', async () => {
    await assertFails(getDoc(doc(asB(), `users/${A}/notifications/ann_q0`)));
    await assertFails(
      getDocs(query(collection(asB(), `users/${A}/notifications`), where('type', '==', 'announcement'))),
    );
    await assertFails(getDocs(collectionGroup(asB(), 'notifications')));
    await assertFails(getDoc(doc(asOrg(), `users/${A}/notifications/ann_q0`)));
  });

  it('refuses forging an announcement into your own or someone else’s list', async () => {
    const forged = {
      type: 'announcement', title: 'Free tickets', body: 'Click', href: '/x', read: false,
      createdAt: serverTimestamp(),
    };
    await assertFails(setDoc(doc(asA(), `users/${A}/notifications/ann_fake`), forged));
    await assertFails(setDoc(doc(asA(), `users/${B}/notifications/ann_fake`), forged));
    await assertFails(setDoc(doc(asOrg(), `users/${B}/notifications/ann_fake`), forged));
  });

  it('lets the recipient mark one read, and nothing else', async () => {
    await assertSucceeds(updateDoc(doc(asA(), `users/${A}/notifications/ann_q0`), { read: true }));
    await assertFails(updateDoc(doc(asA(), `users/${A}/notifications/ann_q0`), { title: 'Edited' }));
    await assertFails(updateDoc(doc(asA(), `users/${A}/notifications/ann_q0`), { read: true, href: '/x' }));
    await assertFails(deleteDoc(doc(asA(), `users/${A}/notifications/ann_q0`)));
    await assertFails(updateDoc(doc(asB(), `users/${A}/notifications/ann_q0`), { read: true }));
  });

  it('refuses a signed-in account without the registered claim', async () => {
    const stranger = env.authenticatedContext('nobody', { email: 'n@x.test' }).firestore();
    await assertFails(getDoc(doc(stranger, `users/nobody/notifications/ann_q0`)));
  });
});
