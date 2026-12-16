/**
 * Report, block and the word filter (App Store guideline 1.2, T210).
 *
 * One test per guarantee, against the real `firestore.rules` on the emulator:
 * reports are create-only and de-duplicated by their id, a block list is
 * private to its owner, a block stops new conversations and new messages in
 * both directions, and blocked words are refused on every attendee-written
 * text path.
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
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

import { reportId, reportTargetKey, reportTargetPath, type ReportTarget } from '@kgc/shared';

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

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `kgc-rules-moderation-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'communityPosts/p1'), {
      eventId: 'kgc-2027', authorId: B, category: 'questions', title: 'Hello', body: 'Hi all',
      status: 'visible', replyCount: 0, reactionCount: 0,
    });
    await setDoc(doc(db, 'communityPosts/p1/replies/r1'), { authorId: A, body: 'Hi', status: 'visible' });
    await setDoc(doc(db, `threads/${THREAD_AB}`), {
      eventId: 'kgc-2027', participantIds: [A, B].sort(), unread: { [A]: 0, [B]: 0 },
    });
    await setDoc(doc(db, `threads/${THREAD_AB}/messages/m1`), { senderId: B, body: 'rude', sentAt: new Date() });
    await setDoc(doc(db, 'sessions/s1'), { eventId: 'kgc-2027', status: 'published', qaEnabled: true });
    // Report targets must exist (T236).
    await setDoc(doc(db, `directory/${B}`), { eventId: 'kgc-2027', uid: B, name: 'B' });
  });
});

function report(reporter: string, target: ReportTarget, extra: Record<string, unknown> = {}) {
  return {
    id: reportId(reporter, target),
    data: {
      eventId: 'kgc-2027',
      reporterId: reporter,
      targetType: target.type,
      targetKey: reportTargetKey(target),
      targetPath: reportTargetPath(target),
      reason: 'offensive',
      status: 'open',
      createdAt: serverTimestamp(),
      ...extra,
    },
  };
}

describe('reports', () => {
  const POST: ReportTarget = { type: 'communityPost', postId: 'p1' };

  it('an attendee can report a post', async () => {
    const r = report(A, POST, { note: 'Rude', targetAuthorId: B });
    await assertSucceeds(setDoc(doc(as(A), 'reports', r.id), r.data));
  });

  it('every target type is accepted', async () => {
    const targets: ReportTarget[] = [
      { type: 'reply', postId: 'p1', replyId: 'r1' },
      { type: 'message', threadId: THREAD_AB, messageId: 'm1' },
      { type: 'message', threadId: THREAD_AB },
      { type: 'user', uid: B },
    ];
    for (const t of targets) {
      const r = report(A, t, t.type === 'message' ? { targetAuthorId: B } : {});
      await assertSucceeds(setDoc(doc(as(A), 'reports', r.id), r.data));
    }
  });

  it('reporting the same thing twice is refused (the id de-duplicates)', async () => {
    const r = report(A, POST);
    await assertSucceeds(setDoc(doc(as(A), 'reports', r.id), r.data));
    await assertFails(setDoc(doc(as(A), 'reports', r.id), { ...r.data, reason: 'spam' }));
  });

  it('nobody reads, edits or deletes a report from a client, not even the reporter or an organizer', async () => {
    const r = report(A, POST);
    await assertSucceeds(setDoc(doc(as(A), 'reports', r.id), r.data));
    await assertFails(getDoc(doc(as(A), 'reports', r.id)));
    await assertFails(getDocs(collection(as(A), 'reports')));
    await assertFails(getDoc(doc(asOrg(), 'reports', r.id)));
    await assertFails(updateDoc(doc(as(A), 'reports', r.id), { status: 'dismissed' }));
    await assertFails(deleteDoc(doc(as(A), 'reports', r.id)));
  });

  it('a report must be filed as yourself, under its own id', async () => {
    const r = report(A, POST);
    await assertFails(setDoc(doc(as(B), 'reports', r.id), r.data));
    const forged = report(B, POST);
    await assertFails(setDoc(doc(as(A), 'reports', forged.id), { ...forged.data, reporterId: A }));
    await assertFails(setDoc(doc(as(A), 'reports', `${A}__other`), r.data));
  });

  it('a report arrives open, with a known reason and type, and nothing extra', async () => {
    const r = report(A, POST);
    const db = as(A);
    await assertFails(setDoc(doc(db, 'reports', r.id), { ...r.data, status: 'actioned' }));
    await assertFails(setDoc(doc(db, 'reports', r.id), { ...r.data, reason: 'boring' }));
    await assertFails(setDoc(doc(db, 'reports', r.id), { ...r.data, targetType: 'reply' }));
    await assertFails(setDoc(doc(db, 'reports', r.id), { ...r.data, note: 'x'.repeat(501) }));
    await assertFails(setDoc(doc(db, 'reports', r.id), { ...r.data, resolution: 'hidden' }));
    await assertFails(setDoc(doc(db, 'reports', r.id), { ...r.data, createdAt: new Date(0) }));
  });

  it('signed-out and unregistered users cannot report', async () => {
    const r = report(A, POST);
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), 'reports', r.id), r.data));
    const unregistered = env.authenticatedContext(A, { email: `${A}@kgc.test` }).firestore();
    await assertFails(setDoc(doc(unregistered, 'reports', r.id), r.data));
  });

  it('the demo login can report, because only organizers see a report', async () => {
    const r = report(DEMO, POST);
    await assertSucceeds(setDoc(doc(as(DEMO, { demo: true }), 'reports', r.id), r.data));
  });

  it('a report still goes through after the event closes to writes', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'settings/appAccess'), { values: { readOnlyFromMs: 1 } });
    });
    const r = report(A, POST);
    await assertSucceeds(setDoc(doc(as(A), 'reports', r.id), r.data));
  });
});

describe('blocks', () => {
  const block = (db: ReturnType<typeof as>, owner: string, other: string) =>
    setDoc(doc(db, 'users', owner, 'blocks', other), { blockedUid: other, createdAt: serverTimestamp() });

  it('an attendee can block, list and unblock someone', async () => {
    await assertSucceeds(block(as(A), A, B));
    await assertSucceeds(getDocs(collection(as(A), 'users', A, 'blocks')));
    await assertSucceeds(deleteDoc(doc(as(A), 'users', A, 'blocks', B)));
  });

  it('a block list is private: nobody else reads or writes it', async () => {
    await assertSucceeds(block(as(A), A, B));
    await assertFails(getDoc(doc(as(B), 'users', A, 'blocks', B)));
    await assertFails(getDocs(collection(as(B), 'users', A, 'blocks')));
    await assertFails(deleteDoc(doc(as(B), 'users', A, 'blocks', B)));
    await assertFails(block(as(B), A, C));
    await assertFails(getDoc(doc(asOrg(), 'users', A, 'blocks', B)));
  });

  it('a block is well formed: not yourself, the id matches, no extra fields, no edits', async () => {
    const db = as(A);
    await assertFails(block(db, A, A));
    await assertFails(setDoc(doc(db, 'users', A, 'blocks', B), { blockedUid: C, createdAt: serverTimestamp() }));
    await assertFails(setDoc(doc(db, 'users', A, 'blocks', B), { blockedUid: B, createdAt: serverTimestamp(), note: 'x' }));
    await assertSucceeds(block(db, A, B));
    await assertFails(updateDoc(doc(db, 'users', A, 'blocks', B), { createdAt: serverTimestamp() }));
  });

  it('the demo login can block, because nobody else sees the list', async () => {
    await assertSucceeds(block(as(DEMO, { demo: true }), DEMO, B));
  });
});

describe('a block stops messages both ways', () => {
  const blockAs = async (owner: string, other: string) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', owner, 'blocks', other), { blockedUid: other, createdAt: new Date() });
    });
  const newThread = (db: ReturnType<typeof as>, id: string, ids: string[]) =>
    setDoc(doc(db, 'threads', id), { eventId: 'kgc-2027', participantIds: ids.sort(), unread: Object.fromEntries(ids.map((u) => [u, 0])) });
  const send = (db: ReturnType<typeof as>, thread: string, from: string, body = 'hello') =>
    addDoc(collection(db, 'threads', thread, 'messages'), { senderId: from, body, sentAt: serverTimestamp() });

  it('without a block, both can start a thread and message', async () => {
    await assertSucceeds(newThread(as(C), THREAD_AC, [A, C]));
    await assertSucceeds(send(as(B), THREAD_AB, B));
  });

  it('a blocked person cannot start a conversation with the blocker', async () => {
    await blockAs(A, C);
    await assertFails(newThread(as(C), THREAD_AC, [A, C]));
  });

  it('the blocker cannot start one with the person they blocked either', async () => {
    await blockAs(A, C);
    await assertFails(newThread(as(A), THREAD_AC, [A, C]));
  });

  it('a block stops new messages in an existing thread, from either side', async () => {
    await blockAs(A, B);
    await assertFails(send(as(B), THREAD_AB, B));
    await assertFails(send(as(A), THREAD_AB, A));
  });

  it('unblocking lets messages through again', async () => {
    await blockAs(A, B);
    await env.withSecurityRulesDisabled(async (ctx) => deleteDoc(doc(ctx.firestore(), 'users', A, 'blocks', B)));
    await assertSucceeds(send(as(B), THREAD_AB, B));
  });

  it('a block does not take away the conversation already had', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `threads/${THREAD_AB}/messages/m0`), { senderId: B, body: 'earlier' });
    });
    await blockAs(A, B);
    await assertSucceeds(getDoc(doc(as(A), `threads/${THREAD_AB}/messages/m0`)));
  });
});

describe('the word filter', () => {
  const post = (body: string, title = 'A question') => ({
    eventId: 'kgc-2027', authorId: A, category: 'questions', title, body,
    status: 'visible', replyCount: 0, reactionCount: 0, createdAt: serverTimestamp(),
  });

  it('a clean post, reply and message go through', async () => {
    await assertSucceeds(addDoc(collection(as(A), 'communityPosts'), post('See you at the Scunthorpe spice stand')));
    await assertSucceeds(addDoc(collection(as(A), 'communityPosts/p1/replies'), { authorId: A, body: 'Thanks', status: 'visible', createdAt: serverTimestamp() }));
    await assertSucceeds(addDoc(collection(as(A), `threads/${THREAD_AB}/messages`), { senderId: A, body: 'Lunch?', sentAt: serverTimestamp() }));
  });

  it('a blocked word is refused in a post title or body, in any case, across lines', async () => {
    await assertFails(addDoc(collection(as(A), 'communityPosts'), post('what the FUCK')));
    await assertFails(addDoc(collection(as(A), 'communityPosts'), post('fine', 'you slut')));
    await assertFails(addDoc(collection(as(A), 'communityPosts'), post('line one\nline two fucker')));
  });

  it('an author cannot edit a blocked word into their post or reply', async () => {
    await assertFails(updateDoc(doc(as(B), 'communityPosts/p1'), { body: 'cunt', editedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(as(B), 'communityPosts/p1'), { body: 'Hi everyone', editedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as(A), 'communityPosts/p1/replies/r1'), { body: 'kike', editedAt: serverTimestamp() }));
  });

  it('a blocked word is refused in a reply, a message and a session question', async () => {
    await assertFails(addDoc(collection(as(A), 'communityPosts/p1/replies'), { authorId: A, body: 'faggot', status: 'visible', createdAt: serverTimestamp() }));
    await assertFails(addDoc(collection(as(A), `threads/${THREAD_AB}/messages`), { senderId: A, body: 'fuck off', sentAt: serverTimestamp() }));
    await assertFails(
      addDoc(collection(as(A), 'sessions/s1/questions'), {
        eventId: 'kgc-2027', authorId: A, body: 'Why so fucking slow?', upvoteCount: 0, answered: false, state: 'pending',
        createdAt: serverTimestamp(),
      }),
    );
  });

  it('everyday words the owner took off the list go through (T231)', async () => {
    for (const ok of ['spic and span', 'a chink in the armour', 'going out for a fag', 'they retard the flame', 'the tranny on my car']) {
      await assertSucceeds(addDoc(collection(as(A), 'communityPosts'), post(ok, ok)));
      await assertSucceeds(addDoc(collection(as(A), 'communityPosts/p1/replies'), { authorId: A, body: ok, status: 'visible', createdAt: serverTimestamp() }));
      await assertSucceeds(addDoc(collection(as(A), `threads/${THREAD_AB}/messages`), { senderId: A, body: ok, sentAt: serverTimestamp() }));
    }
  });

  // T597: redacting is the dashboard's (Admin SDK), unfiltered by rules; an
  // organizer token on a client no longer has a branch for it.
  it('an organizer client cannot redact text; the dashboard does it', async () => {
    await assertFails(updateDoc(doc(asOrg(), 'communityPosts/p1'), { body: '[removed by the organizers]', status: 'hidden' }));
  });
});

/**
 * T231: the gate's findings on T210 (orchestrator/reports/T230.md), one test
 * per hole, each one failing on 27d2a9f.
 */
describe('a report points at what its key names, and nowhere else', () => {
  const POST: ReportTarget = { type: 'communityPost', postId: 'p1' };
  const REPLY: ReportTarget = { type: 'reply', postId: 'p1', replyId: 'r9' };

  it('a report of a post carrying another path is refused (T230 forged.test.ts)', async () => {
    const r = report(A, POST);
    await assertFails(setDoc(doc(as(A), 'reports', r.id), { ...r.data, targetPath: 'sessions/keynote' }));
    await assertFails(setDoc(doc(as(A), 'reports', r.id), { ...r.data, targetPath: 'communityPosts/p2' }));
    await assertFails(setDoc(doc(as(A), 'reports', r.id), { ...r.data, targetPath: 'communityPosts/p1/replies/r1' }));
    await assertSucceeds(setDoc(doc(as(A), 'reports', r.id), r.data));
  });

  it('a reply report pointing at a registration is refused, from the demo login too', async () => {
    const r = report(A, REPLY);
    await assertFails(setDoc(doc(as(A), 'reports', r.id), { ...r.data, targetPath: 'registrations/reg_victim' }));
    const d = report(DEMO, REPLY);
    await assertFails(setDoc(doc(as(DEMO, { demo: true }), 'reports', d.id), { ...d.data, targetPath: 'registrations/reg_victim' }));
  });

  it('every type is bound to its own collection', async () => {
    const wrong: [ReportTarget, string][] = [
      [{ type: 'user', uid: B }, `users/${B}`],
      [{ type: 'job', jobId: 'j1' }, 'sessions/j1'],
      [{ type: 'message', threadId: THREAD_AB }, `threads/${THREAD_AB}/messages/m1`],
      [{ type: 'message', threadId: THREAD_AB, messageId: 'm1' }, `threads/${THREAD_AB}`],
    ];
    for (const [t, path] of wrong) {
      const r = report(A, t, t.type === 'message' ? { targetAuthorId: B } : {});
      await assertFails(setDoc(doc(as(A), 'reports', r.id), { ...r.data, targetPath: path }));
    }
  });

  it('a key cannot carry a slash, an extra part or a missing one', async () => {
    for (const [type, key, path] of [
      ['communityPost', 'communityPost:x/../../sessions', 'communityPosts/x/../../sessions'],
      ['communityPost', 'communityPost:p1:r1', 'communityPosts/p1'],
      ['reply', 'reply:p1', 'communityPosts/p1/replies/'],
      ['user', 'user:a:b', 'directory/a'],
    ]) {
      await assertFails(
        setDoc(doc(as(A), 'reports', `${A}__${key.replace(/\//g, '_')}`), {
          eventId: 'kgc-2027', reporterId: A, targetType: type, targetKey: key, targetPath: path,
          reason: 'spam', status: 'open', createdAt: serverTimestamp(),
        }),
      );
    }
  });
});

describe('a conversation is reported by someone in it, about the other person', () => {
  const THREAD: ReportTarget = { type: 'message', threadId: THREAD_AB };
  const MSG: ReportTarget = { type: 'message', threadId: THREAD_AB, messageId: 'm1' };

  it('a participant reports the other participant', async () => {
    const r = report(A, THREAD, { targetAuthorId: B });
    await assertSucceeds(setDoc(doc(as(A), 'reports', r.id), r.data));
  });

  it('someone outside the thread cannot report it, whoever they name', async () => {
    for (const who of [A, B, C]) {
      const r = report(C, THREAD, { targetAuthorId: who });
      await assertFails(setDoc(doc(as(C), 'reports', r.id), r.data));
    }
    const m = report(C, MSG, { targetAuthorId: B });
    await assertFails(setDoc(doc(as(C), 'reports', m.id), m.data));
  });

  it('the reported person must be the other participant, and must be named', async () => {
    await assertFails(setDoc(doc(as(A), 'reports', report(A, THREAD).id), report(A, THREAD).data));
    for (const who of [A, C]) {
      const r = report(A, THREAD, { targetAuthorId: who });
      await assertFails(setDoc(doc(as(A), 'reports', r.id), r.data));
    }
  });

  it('a single message must be the other person\'s', async () => {
    await assertSucceeds(setDoc(doc(as(A), 'reports', report(A, MSG).id), report(A, MSG, { targetAuthorId: B }).data));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `threads/${THREAD_AB}/messages/mine`), { senderId: A, body: 'hi', sentAt: new Date() });
    });
    const own: ReportTarget = { type: 'message', threadId: THREAD_AB, messageId: 'mine' };
    await assertFails(setDoc(doc(as(A), 'reports', report(A, own).id), report(A, own, { targetAuthorId: B }).data));
    const gone: ReportTarget = { type: 'message', threadId: THREAD_AB, messageId: 'nope' };
    await assertFails(setDoc(doc(as(A), 'reports', report(A, gone).id), report(A, gone, { targetAuthorId: B }).data));
  });

  it('a thread that does not exist cannot be reported', async () => {
    const t: ReportTarget = { type: 'message', threadId: THREAD_AC };
    await assertFails(setDoc(doc(as(A), 'reports', report(A, t).id), report(A, t, { targetAuthorId: C }).data));
  });
});

describe('a block reaches the inbox row', () => {
  const blockAs = async (owner: string, other: string) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', owner, 'blocks', other), { blockedUid: other, createdAt: new Date() });
    });
  /** A real send since T459: the summary and its message in one batch. */
  const firstSend = (db: ReturnType<typeof as>, threadId: string, data: Record<string, unknown>, from: string) => {
    const threadRef = doc(db, 'threads', threadId);
    const messageRef = doc(collection(threadRef, 'messages'));
    const batch = writeBatch(db);
    batch.set(threadRef, { ...data, lastSenderId: from, lastMessageAt: serverTimestamp(), lastMessageId: messageRef.id });
    batch.set(messageRef, { senderId: from, body: data.lastMessage, sentAt: serverTimestamp() });
    return batch.commit();
  };
  const bump = (db: ReturnType<typeof as>, from: string, to: string, text = 'hey') => {
    const threadRef = doc(db, 'threads', THREAD_AB);
    const messageRef = doc(collection(threadRef, 'messages'));
    const batch = writeBatch(db);
    batch.update(threadRef, {
      lastMessage: text, lastMessageAt: serverTimestamp(), lastSenderId: from, lastMessageId: messageRef.id,
      [`unread.${to}`]: 1,
    });
    batch.set(messageRef, { senderId: from, body: text, sentAt: serverTimestamp() });
    return batch.commit();
  };

  it('without a block, a participant updates the preview and the other badge', async () => {
    await assertSucceeds(bump(as(B), B, A));
  });

  it('a blocked person cannot write the preview or add to the blocker\'s badge', async () => {
    await blockAs(A, B);
    await assertFails(bump(as(B), B, A));
    await assertFails(updateDoc(doc(as(B), 'threads', THREAD_AB), { [`unread.${A}`]: 1 }));
    await assertFails(updateDoc(doc(as(B), 'threads', THREAD_AB), { lastMessage: 'still here' }));
  });

  it('nor can the blocker write into it', async () => {
    await blockAs(A, B);
    await assertFails(bump(as(A), A, B));
  });

  it('either side can still clear their own badge', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'threads', THREAD_AB), { unread: { [A]: 3, [B]: 2 } });
    });
    await blockAs(A, B);
    await assertSucceeds(updateDoc(doc(as(A), 'threads', THREAD_AB), { [`unread.${A}`]: 0 }));
    await assertSucceeds(updateDoc(doc(as(B), 'threads', THREAD_AB), { [`unread.${B}`]: 0 }));
  });

  it('the preview gets the word filter, on update and on a first message', async () => {
    await assertFails(bump(as(B), B, A, 'you fucking idiot'));
    await assertFails(bump(as(B), B, A, ['you', ' fucking ', 'idiot'] as unknown as string));
    await assertFails(
      firstSend(as(C), THREAD_AC, {
        eventId: 'kgc-2027', participantIds: [A, C].sort(), lastMessage: 'cunt', unread: { [A]: 1, [C]: 0 },
      }, C),
    );
    await assertSucceeds(
      firstSend(as(C), THREAD_AC, {
        eventId: 'kgc-2027', participantIds: [A, C].sort(), lastMessage: 'Coffee?', unread: { [A]: 1, [C]: 0 },
      }, C),
    );
  });
});

describe('filtered text is a string, of a sane size, with no extra fields', () => {
  const words = ['you', ' fucking ', 'idiot'];
  const post = (over: Record<string, unknown> = {}) => ({
    eventId: 'kgc-2027', authorId: A, category: 'questions', title: 'Hi', body: 'ok',
    status: 'visible', replyCount: 0, reactionCount: 0, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    ...over,
  });
  const question = (body: unknown) => ({
    eventId: 'kgc-2027', authorId: A, body, upvoteCount: 0, answered: false, state: 'pending', createdAt: serverTimestamp(),
  });

  it('the shapes the app writes still go through', async () => {
    await assertSucceeds(addDoc(collection(as(A), 'communityPosts'), post()));
    await assertSucceeds(
      addDoc(collection(as(A), 'communityPosts/p1/replies'), { authorId: A, body: 'ok', status: 'visible', createdAt: serverTimestamp() }),
    );
    await assertSucceeds(addDoc(collection(as(A), `threads/${THREAD_AB}/messages`), { senderId: A, body: 'ok', sentAt: serverTimestamp() }));
    await assertSucceeds(addDoc(collection(as(A), 'sessions/s1/questions'), question('Why?')));
  });

  it('a list or a map in place of the text is refused (T230 type trick)', async () => {
    for (const bad of [words, { a: 'fucking' }, 7]) {
      await assertFails(addDoc(collection(as(A), 'communityPosts'), post({ body: bad })));
      await assertFails(addDoc(collection(as(A), 'communityPosts'), post({ title: bad })));
      await assertFails(addDoc(collection(as(A), 'communityPosts/p1/replies'), { authorId: A, body: bad, status: 'visible', createdAt: serverTimestamp() }));
      await assertFails(addDoc(collection(as(A), `threads/${THREAD_AB}/messages`), { senderId: A, body: bad, sentAt: serverTimestamp() }));
      await assertFails(addDoc(collection(as(A), 'sessions/s1/questions'), question(bad)));
    }
  });

  it('an author edit cannot turn the text into a list', async () => {
    await assertFails(updateDoc(doc(as(B), 'communityPosts/p1'), { body: words, editedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as(B), 'communityPosts/p1'), { title: words, editedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as(A), 'communityPosts/p1/replies/r1'), { body: words, editedAt: serverTimestamp() }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'sessions/s1/questions/q1'), { eventId: 'kgc-2027', authorId: A, body: 'Why?', upvoteCount: 0, answered: false, state: 'pending' });
    });
    await assertFails(updateDoc(doc(as(A), 'sessions/s1/questions/q1'), { body: words, editedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(as(A), 'sessions/s1/questions/q1'), { body: 'Why not?', editedAt: serverTimestamp() }));
  });

  it('text past the size cap is refused', async () => {
    await assertFails(addDoc(collection(as(A), 'communityPosts'), post({ title: 'x'.repeat(301) })));
    await assertFails(addDoc(collection(as(A), 'communityPosts'), post({ body: 'x'.repeat(10001) })));
    await assertFails(addDoc(collection(as(A), `threads/${THREAD_AB}/messages`), { senderId: A, body: 'x'.repeat(10001), sentAt: serverTimestamp() }));
    await assertFails(addDoc(collection(as(A), 'sessions/s1/questions'), question('x'.repeat(2001))));
  });

  it('a field the app does not write is refused on a post, a reply and a message', async () => {
    await assertFails(addDoc(collection(as(A), 'communityPosts'), post({ text: 'fuck' })));
    await assertFails(addDoc(collection(as(A), 'communityPosts/p1/replies'), { authorId: A, body: 'ok', status: 'visible', text: 'fuck' }));
    await assertFails(addDoc(collection(as(A), `threads/${THREAD_AB}/messages`), { senderId: A, body: 'ok', sentAt: serverTimestamp(), hidden: false }));
  });
});

/**
 * T233: report keys the gate found the rules accepting (T232), each of which
 * made the dashboard build a document path Firestore refuses.
 */
describe('a report key is made of the ids the app writes', () => {
  const odd = (key: string, path: string) =>
    setDoc(doc(as(A), 'reports', `${A}__${key}`), {
      eventId: 'kgc-2027', reporterId: A, targetType: key.split(':')[0], targetKey: key, targetPath: path,
      reason: 'spam', status: 'open', createdAt: serverTimestamp(),
    });

  it('refuses dots, reserved ids, whitespace, look-alike letters and over-long parts', async () => {
    for (const [key, path] of [
      ['communityPost:..', 'communityPosts/..'],
      ['communityPost:.', 'communityPosts/.'],
      ['communityPost:__x__', 'communityPosts/__x__'],
      ['reply:p1:__r__', 'communityPosts/p1/replies/__r__'],
      ['reply:__p__:r1', 'communityPosts/__p__/replies/r1'],
      ['communityPost:ｐ１', 'communityPosts/ｐ１'],
      ['communityPost:p1 ', 'communityPosts/p1 '],
      ['communityPost:p1\nx', 'communityPosts/p1\nx'],
      ['communityPost:p 1', 'communityPosts/p 1'],
      ['user:..', 'directory/..'],
      ['job:..', 'jobs/..'],
      [`user:${'a'.repeat(129)}`, `directory/${'a'.repeat(129)}`],
    ]) {
      await assertFails(odd(key, path));
    }
  });

  it('a conversation key with an odd thread id is refused too', async () => {
    await assertFails(
      setDoc(doc(as(A), 'reports', `${A}__message:..`), {
        eventId: 'kgc-2027', reporterId: A, targetType: 'message', targetKey: 'message:..', targetPath: 'threads/..',
        targetAuthorId: B, reason: 'spam', status: 'open', createdAt: serverTimestamp(),
      }),
    );
  });

  it('the ids the app and the seed really use still go through', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const path of [
        'communityPosts/seed-post-0', 'communityPosts/Xy7Qp0aB3cD4eF5gH6iJ', 'communityPosts/seed-post-0/replies/seed-reply-1',
        'directory/demo_000', 'directory/NyX55bdvl0h9Zg2BgV0PwFlOAMV9',
      ]) {
        await setDoc(doc(db, path), { eventId: 'kgc-2027' });
      }
      await setDoc(doc(ctx.firestore(), 'threads/deleted-user_attendeeA'), {
        eventId: 'kgc-2027', participantIds: ['deleted-user', A], unread: { [A]: 0, 'deleted-user': 0 },
      });
    });
    for (const t of [
      { type: 'communityPost', postId: 'seed-post-0' },
      { type: 'communityPost', postId: 'Xy7Qp0aB3cD4eF5gH6iJ' },
      { type: 'reply', postId: 'seed-post-0', replyId: 'seed-reply-1' },
      { type: 'user', uid: 'demo_000' },
      { type: 'user', uid: 'NyX55bdvl0h9Zg2BgV0PwFlOAMV9' },
    ] as ReportTarget[]) {
      const r = report(A, t);
      await assertSucceeds(setDoc(doc(as(A), 'reports', r.id), r.data));
    }
    const convo: ReportTarget = { type: 'message', threadId: 'deleted-user_attendeeA' };
    const r = report(A, convo, { targetAuthorId: 'deleted-user' });
    await assertSucceeds(setDoc(doc(as(A), 'reports', r.id), r.data));
  });
});

describe('a session question takes only the fields the app writes', () => {
  const q = (extra: Record<string, unknown> = {}) => ({
    eventId: 'kgc-2027', authorId: A, body: 'How?', state: 'pending', answered: false, upvoteCount: 0,
    createdAt: serverTimestamp(), ...extra,
  });
  it('the app shape goes through, an extra field does not', async () => {
    await assertSucceeds(addDoc(collection(as(A), 'sessions/s1/questions'), q()));
    await assertFails(addDoc(collection(as(A), 'sessions/s1/questions'), q({ text: 'fuck' })));
  });
});

/**
 * T236: a report must point at something that is there, so one attendee cannot
 * bury the queue under reports of `communityPost:does-not-exist-N` (T234).
 */
describe('a report needs a target that exists', () => {
  const tryReport = (reporter: string, t: ReportTarget, extra: Record<string, unknown> = {}) => {
    const r = report(reporter, t, extra);
    return setDoc(doc(as(reporter, reporter === DEMO ? { demo: true } : {}), 'reports', r.id), r.data);
  };

  it('a post, reply or profile that is not there cannot be reported, by anyone', async () => {
    for (const who of [A, DEMO]) {
      await assertFails(tryReport(who, { type: 'communityPost', postId: 'does-not-exist-1' }));
      await assertFails(tryReport(who, { type: 'reply', postId: 'p1', replyId: 'nope' }));
      await assertFails(tryReport(who, { type: 'reply', postId: 'nope', replyId: 'r1' }));
      await assertFails(tryReport(who, { type: 'user', uid: C }));
    }
  });

  it('a flood of made-up ids is refused one by one', async () => {
    for (let i = 0; i < 20; i++) {
      await assertFails(tryReport(A, { type: 'communityPost', postId: `does-not-exist-${i}` }));
    }
  });

  it('the same targets once they exist go through', async () => {
    await assertSucceeds(tryReport(A, { type: 'communityPost', postId: 'p1' }));
    await assertSucceeds(tryReport(A, { type: 'reply', postId: 'p1', replyId: 'r1' }));
    await assertSucceeds(tryReport(A, { type: 'user', uid: B }));
    await assertSucceeds(tryReport(DEMO, { type: 'communityPost', postId: 'p1' }));
  });

  it('a hidden post can still be reported: it is there, and hiding is reversible', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => updateDoc(doc(ctx.firestore(), 'communityPosts/p1'), { status: 'hidden' }));
    await assertSucceeds(tryReport(A, { type: 'communityPost', postId: 'p1' }));
  });

  it('a conversation or message that is not there is refused', async () => {
    await assertFails(tryReport(A, { type: 'message', threadId: THREAD_AC }, { targetAuthorId: C }));
    await assertFails(tryReport(A, { type: 'message', threadId: THREAD_AB, messageId: 'nope' }, { targetAuthorId: B }));
  });

  it('job reports are refused until the Job Board exists (T209)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore(), 'jobs/j1'), { eventId: 'kgc-2027' }));
    await assertFails(tryReport(A, { type: 'job', jobId: 'j1' }));
  });
});
