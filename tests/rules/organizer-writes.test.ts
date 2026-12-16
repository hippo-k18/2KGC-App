/**
 * T597: "Approve questions automatically", and the organizer client write
 * paths that were closed.
 *
 * - A question may arrive `approved` only on a session whose `qaAutoApprove`
 *   is true. Everywhere else it must arrive `pending`, as before. The word
 *   filter applies either way.
 * - The dashboard writes sessions, polls, speakers, tracks, sponsors and
 *   announcements, and moderates Q&A, session chat and the community board,
 *   with the Admin SDK. The rules no longer give an organizer token any of
 *   those writes on the client. What attendees (organizers included) do from
 *   the app keeps working.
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
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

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

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-t597-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const session = { eventId: EVENT, title: 'Keynote', status: 'published', qaEnabled: true, pollsEnabled: true };
    await setDoc(doc(db, 'sessions/off'), session);
    await setDoc(doc(db, 'sessions/auto'), { ...session, qaAutoApprove: true, qaAutoApproveFrom: Timestamp.now() });
    await setDoc(doc(db, 'sessions/autoOff'), { ...session, qaAutoApprove: false });
    await setDoc(doc(db, 'sessions/off/questions/qB'), {
      eventId: EVENT, authorId: B, body: 'Why?', state: 'pending', answered: false, upvoteCount: 0, createdAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'sessions/off/questions/qA'), {
      eventId: EVENT, authorId: A, body: 'How?', state: 'pending', answered: false, upvoteCount: 0, createdAt: Timestamp.now(),
    });
    // The same author's own questions on the switched-on session: pending
    // and hidden, so the self-approve tests below act on real documents.
    for (const [id, state] of [['qA', 'pending'], ['qH', 'hidden']]) {
      await setDoc(doc(db, `sessions/auto/questions/${id}`), {
        eventId: EVENT, authorId: A, body: 'Mine', state, answered: false, upvoteCount: 0, createdAt: Timestamp.now(),
      });
    }
    await setDoc(doc(db, 'sessions/off/polls/p1'), {
      eventId: EVENT, question: 'Yes?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
      open: true, tallies: { a: 0, b: 0 }, totalVotes: 0,
    });
    await setDoc(doc(db, 'sessions/off/chat/m1'), {
      eventId: EVENT, sessionId: 'off', authorId: B, body: 'hello', hidden: false, createdAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'sessions/off/chat/m2'), {
      eventId: EVENT, sessionId: 'off', authorId: A, body: 'mine', hidden: false, createdAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'speakers/sp1'), { eventId: EVENT, name: 'Ada', unlisted: false });
    await setDoc(doc(db, 'tracks/t1'), { eventId: EVENT, name: 'Graphs' });
    await setDoc(doc(db, 'sponsors/s1'), { eventId: EVENT, name: 'Acme' });
    await setDoc(doc(db, 'announcements/a1'), { eventId: EVENT, title: 'Hi', body: 'Welcome' });
    await setDoc(doc(db, 'communityPosts/p1'), {
      eventId: EVENT, authorId: B, category: '', title: 'Hello', body: 'Hi all', status: 'visible',
      replyCount: 1, reactionCount: 0, createdAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'communityPosts/pOrg'), {
      eventId: EVENT, authorId: ORG, category: '', title: 'From us', body: 'Welcome', status: 'visible',
      replyCount: 0, reactionCount: 0, createdAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'communityPosts/p1/replies/r1'), { authorId: B, body: 'Reply', status: 'visible', createdAt: Timestamp.now() });
    await setDoc(doc(db, 'communityPosts/p1/replies/rA'), { authorId: A, body: 'Mine', status: 'visible', createdAt: Timestamp.now() });
  });
});

const question = (uid: string, state: string, body = 'What next?') => ({
  eventId: EVENT,
  authorId: uid,
  body,
  state,
  answered: false,
  upvoteCount: 0,
  createdAt: serverTimestamp(),
});

const ask = (db: ReturnType<typeof asA>, session: string, id: string, data: Record<string, unknown>) =>
  setDoc(doc(db, `sessions/${session}/questions/${id}`), data);

describe('Approve questions automatically', () => {
  it('still takes a pending question on every session', async () => {
    await assertSucceeds(ask(asA(), 'off', 'n1', question(A, 'pending')));
    await assertSucceeds(ask(asA(), 'auto', 'n2', question(A, 'pending')));
    await assertSucceeds(ask(asA(), 'autoOff', 'n3', question(A, 'pending')));
  });

  it('takes an approved question only when the session has the switch on', async () => {
    await assertSucceeds(ask(asA(), 'auto', 'n1', question(A, 'approved')));
    await assertFails(ask(asA(), 'off', 'n2', question(A, 'approved')));
    await assertFails(ask(asA(), 'autoOff', 'n3', question(A, 'approved')));
  });

  it('refuses approved on a session that does not exist', async () => {
    await assertFails(ask(asA(), 'nope', 'n1', question(A, 'approved')));
  });

  it('never lets a question arrive answered or hidden, switch or not', async () => {
    await assertFails(ask(asA(), 'auto', 'n1', question(A, 'answered')));
    await assertFails(ask(asA(), 'auto', 'n2', question(A, 'hidden')));
    await assertFails(ask(asA(), 'auto', 'n3', { ...question(A, 'approved'), answered: true }));
  });

  it('still applies the word filter to an approved question', async () => {
    await assertFails(ask(asA(), 'auto', 'n1', question(A, 'approved', 'you cunt')));
  });

  it('still checks the author, the counter and the clock', async () => {
    await assertFails(ask(asA(), 'auto', 'n1', question(B, 'approved')));
    await assertFails(ask(asA(), 'auto', 'n2', { ...question(A, 'approved'), upvoteCount: 5 }));
    await assertFails(ask(asA(), 'auto', 'n3', { ...question(A, 'approved'), createdAt: Timestamp.fromMillis(0) }));
  });

  it('refuses the shared demo login, as before', async () => {
    await assertFails(ask(asDemo(), 'auto', 'n1', question('demoU', 'approved')));
  });

  it('lets the room read an auto-approved question at once', async () => {
    await assertSucceeds(ask(asA(), 'auto', 'n1', question(A, 'approved')));
    const q = query(collection(asB(), 'sessions/auto/questions'), where('state', 'in', ['approved', 'answered']));
    await assertSucceeds(getDocs(q));
    await assertSucceeds(getDoc(doc(asB(), 'sessions/auto/questions/n1')));
  });

  it('does not let an author approve or un-hide their own question afterwards, switch or not', async () => {
    await assertFails(updateDoc(doc(asA(), 'sessions/off/questions/qA'), { state: 'approved' }));
    // Real documents on the switched-on session, so a refusal here is the
    // rule refusing and not a missing document.
    await assertSucceeds(getDoc(doc(asA(), 'sessions/auto/questions/qA')));
    await assertFails(updateDoc(doc(asA(), 'sessions/auto/questions/qA'), { state: 'approved' }));
    await assertFails(updateDoc(doc(asA(), 'sessions/auto/questions/qH'), { state: 'approved' }));
    await assertFails(setDoc(doc(asA(), 'sessions/auto/questions/qA'), question(A, 'approved')));
    // While the body edit the author is allowed still goes through.
    await assertSucceeds(updateDoc(doc(asA(), 'sessions/auto/questions/qA'), { body: 'Mine, edited', editedAt: serverTimestamp() }));
  });

  it('does not let a client turn the switch on', async () => {
    await assertFails(updateDoc(doc(asA(), 'sessions/off'), { qaAutoApprove: true }));
    await assertFails(updateDoc(doc(asOrg(), 'sessions/off'), { qaAutoApprove: true }));
  });
});

describe('closed organizer client writes', () => {
  it('sessions: no create or update', async () => {
    await assertFails(updateDoc(doc(asOrg(), 'sessions/off'), { title: 'Renamed' }));
    await assertFails(setDoc(doc(asOrg(), 'sessions/new'), { eventId: EVENT, title: 'New', status: 'draft' }));
    await assertFails(deleteDoc(doc(asOrg(), 'sessions/off')));
  });

  it('Q&A: no approve, hide, answer, redact or delete', async () => {
    const q = doc(asOrg(), 'sessions/off/questions/qB');
    await assertFails(updateDoc(q, { state: 'approved' }));
    await assertFails(updateDoc(q, { state: 'hidden' }));
    await assertFails(updateDoc(q, { state: 'answered', answered: true }));
    await assertFails(updateDoc(q, { body: '[removed]', editedAt: serverTimestamp() }));
    await assertFails(deleteDoc(q));
  });

  it('polls: no create, update or delete', async () => {
    await assertFails(
      setDoc(doc(asOrg(), 'sessions/off/polls/p2'), {
        eventId: EVENT, question: 'New?', options: [{ id: 'a', label: 'A' }], open: true, tallies: { a: 0 }, totalVotes: 0,
      }),
    );
    await assertFails(updateDoc(doc(asOrg(), 'sessions/off/polls/p1'), { open: false }));
    await assertFails(deleteDoc(doc(asOrg(), 'sessions/off/polls/p1')));
  });

  it('session chat: no hide or delete of someone else’s message', async () => {
    await assertFails(updateDoc(doc(asOrg(), 'sessions/off/chat/m1'), { hidden: true, hiddenAt: serverTimestamp(), hiddenBy: ORG }));
    await assertFails(deleteDoc(doc(asOrg(), 'sessions/off/chat/m1')));
  });

  it('speakers, tracks, sponsors and announcements: no write', async () => {
    await assertFails(updateDoc(doc(asOrg(), 'speakers/sp1'), { name: 'X' }));
    await assertFails(setDoc(doc(asOrg(), 'speakers/sp2'), { eventId: EVENT, name: 'Y', unlisted: false }));
    await assertFails(updateDoc(doc(asOrg(), 'tracks/t1'), { name: 'X' }));
    await assertFails(deleteDoc(doc(asOrg(), 'tracks/t1')));
    await assertFails(updateDoc(doc(asOrg(), 'sponsors/s1'), { name: 'X' }));
    await assertFails(setDoc(doc(asOrg(), 'sponsors/s2'), { eventId: EVENT, name: 'Y' }));
    await assertFails(updateDoc(doc(asOrg(), 'announcements/a1'), { title: 'X' }));
    await assertFails(setDoc(doc(asOrg(), 'announcements/a2'), { eventId: EVENT, title: 'Y', body: 'Z' }));
    await assertFails(deleteDoc(doc(asOrg(), 'announcements/a1')));
  });

  it('community board: no hide or redact of someone else’s post or reply, no deleting their reply', async () => {
    await assertFails(updateDoc(doc(asOrg(), 'communityPosts/p1'), { status: 'hidden' }));
    await assertFails(updateDoc(doc(asOrg(), 'communityPosts/p1'), { body: '[removed]', editedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(asOrg(), 'communityPosts/p1/replies/r1'), { status: 'hidden' }));
    await assertFails(updateDoc(doc(asOrg(), 'communityPosts/p1/replies/r1'), { body: '[removed]', editedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(asOrg(), 'communityPosts/p1/replies/r1')));
  });
});

describe('what keeps working', () => {
  it('organizers still read the whole Q&A queue, pending included', async () => {
    await assertSucceeds(getDoc(doc(asOrg(), 'sessions/off/questions/qB')));
    await assertSucceeds(getDocs(collection(asOrg(), 'sessions/off/questions')));
  });

  it('an author still edits and deletes their own question', async () => {
    await assertSucceeds(updateDoc(doc(asA(), 'sessions/off/questions/qA'), { body: 'How, exactly?', editedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(doc(asA(), 'sessions/off/questions/qA')));
    await assertFails(deleteDoc(doc(asA(), 'sessions/off/questions/qB')));
  });

  it('an organizer still asks a question like anyone', async () => {
    await assertSucceeds(ask(asOrg(), 'off', 'o1', question(ORG, 'pending')));
    await assertSucceeds(ask(asOrg(), 'auto', 'o2', question(ORG, 'approved')));
  });

  it('attendees still read polls and vote', async () => {
    await assertSucceeds(getDoc(doc(asA(), 'sessions/off/polls/p1')));
    await assertSucceeds(
      setDoc(doc(asA(), `sessions/off/polls/p1/votes/${A}`), { uid: A, optionIds: ['a'], createdAt: serverTimestamp() }),
    );
    await assertSucceeds(getDoc(doc(asOrg(), `sessions/off/polls/p1/votes/${A}`)));
  });

  it('a chat author still deletes their own message', async () => {
    await assertSucceeds(deleteDoc(doc(asA(), 'sessions/off/chat/m2')));
  });

  it('authors still edit their own post and reply and delete their own reply, organizers included', async () => {
    await assertSucceeds(updateDoc(doc(asB(), 'communityPosts/p1'), { body: 'Hi everyone', editedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(asOrg(), 'communityPosts/pOrg'), { body: 'Welcome all', editedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(asA(), 'communityPosts/p1/replies/rA'), { body: 'Mine, edited', editedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(doc(asA(), 'communityPosts/p1/replies/rA')));
  });

  it('everyone registered still reads sessions, speakers, tracks, sponsors and announcements', async () => {
    await assertSucceeds(getDoc(doc(asA(), 'sessions/off')));
    await assertSucceeds(getDoc(doc(asA(), 'speakers/sp1')));
    await assertSucceeds(getDoc(doc(asA(), 'tracks/t1')));
    await assertSucceeds(getDoc(doc(asA(), 'sponsors/s1')));
    await assertSucceeds(getDoc(doc(asA(), 'announcements/a1')));
  });
});
