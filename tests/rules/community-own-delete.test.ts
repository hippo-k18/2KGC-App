/**
 * Deleting your own post or reply (T611): a soft delete through `status`.
 *
 * Only the author, only `visible` to `removed`, only with the server's clock
 * beside it, and never back. A post a moderator hid stays hidden. The last
 * block is what build 13 phones send, which must all keep working.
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
  deleteField,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  increment,
  limit,
  limitToLast,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const A = 'attendeeA';
const B = 'attendeeB';
const ORG = 'organizerU';
const EVENT = 'kgc-2027';

let env: RulesTestEnvironment;

const claims = (uid: string, extra: Record<string, unknown> = {}) => ({
  registered: true,
  roles: ['attendee'],
  email: `${uid}@kgc.test`,
  email_verified: true,
  ...extra,
});
const as = (uid: string, extra: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, claims(uid, extra)).firestore();
const asOrg = () => as(ORG, { roles: ['attendee', 'organizer'] });

const POST = 'communityPosts/p1';
const REPLY = `${POST}/replies/r1`;
const removal = () => ({ status: 'removed', removedAt: serverTimestamp() });

const post = (authorId: string, extra: Record<string, unknown> = {}) => ({
  eventId: EVENT, authorId, category: 'climbing', title: 'Hello', body: 'Hi all', status: 'visible',
  replyCount: 2, reactionCount: 1, createdAt: Timestamp.fromMillis(1), updatedAt: Timestamp.fromMillis(1), ...extra,
});

const raw = async (path: string) => {
  let data: Record<string, unknown> | undefined;
  await env.withSecurityRulesDisabled(async (ctx) => {
    data = (await getDoc(doc(ctx.firestore(), path))).data();
  });
  return data;
};
const put = (path: string, data: Record<string, unknown>) =>
  env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), path), data));

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `kgc-rules-own-delete-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});
afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await put(POST, post(A));
  await put(REPLY, { authorId: A, body: 'First', status: 'visible', createdAt: Timestamp.fromMillis(1) });
  await put(`${POST}/replies/r2`, {
    authorId: B, body: 'Second', status: 'visible', parentId: 'r1', createdAt: Timestamp.fromMillis(2),
  });
});

describe.each([
  ['post', POST],
  ['reply', REPLY],
])('an author deleting their own %s', (_kind, path) => {
  it('may, and only the status and the time change', async () => {
    const before = await raw(path);
    await assertSucceeds(updateDoc(doc(as(A), path), removal()));
    const after = await raw(path);
    expect(after!.status).toBe('removed');
    expect(after!.removedAt).toBeInstanceOf(Timestamp);
    expect({ ...after, status: 'visible', removedAt: undefined }).toEqual({ ...before, removedAt: undefined });
  });

  it('may when the document is older than the status field', async () => {
    const { status: _status, ...old } = (await raw(path))!;
    await put(path, old);
    await assertSucceeds(updateDoc(doc(as(A), path), removal()));
  });

  it('is nobody else\'s to do: not another attendee, an organizer on a phone, or someone with no ticket', async () => {
    await assertFails(updateDoc(doc(as(B), path), removal()));
    await assertFails(updateDoc(doc(asOrg(), path), removal()));
    await assertFails(updateDoc(doc(as(A, { registered: false }), path), removal()));
    await assertFails(updateDoc(doc(env.unauthenticatedContext().firestore(), path), removal()));
  });

  it('is refused for the shared demo login and once the app is read-only', async () => {
    await assertFails(updateDoc(doc(as(A, { demo: true }), path), removal()));
    await put('settings/appAccess', { values: { readOnlyFromMs: 1 } });
    await assertFails(updateDoc(doc(as(A), path), removal()));
  });

  it('carries nothing else with it', async () => {
    for (const extra of [
      { body: 'changed' }, { authorId: B }, { createdAt: serverTimestamp() }, { editedAt: serverTimestamp() },
      { replyCount: 0 }, { category: '' }, { deletedBy: 'moderator' },
    ]) {
      await assertFails(updateDoc(doc(as(A), path), { ...removal(), ...extra }));
    }
  });

  it('must carry the server\'s clock', async () => {
    await assertFails(updateDoc(doc(as(A), path), { status: 'removed' }));
    await assertFails(updateDoc(doc(as(A), path), { status: 'removed', removedAt: Timestamp.fromMillis(5) }));
    await assertFails(updateDoc(doc(as(A), path), { removedAt: serverTimestamp() }));
  });

  it('reaches no other status', async () => {
    for (const status of ['hidden', 'visible', 'deleted', '', null]) {
      await assertFails(updateDoc(doc(as(A), path), { status, removedAt: serverTimestamp() }));
    }
  });

  it('cannot be undone, restamped or rewritten by the author', async () => {
    await assertSucceeds(updateDoc(doc(as(A), path), removal()));
    await assertFails(updateDoc(doc(as(A), path), { status: 'visible' }));
    await assertFails(updateDoc(doc(as(A), path), { status: 'visible', removedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as(A), path), { status: 'visible', removedAt: deleteField() }));
    await assertFails(updateDoc(doc(as(A), path), { status: deleteField() }));
    await assertFails(updateDoc(doc(as(A), path), removal()));
    await assertFails(updateDoc(doc(as(A), path), { body: 'never said it', editedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(as(A), path), post(A)));
  });

  it('cannot touch one a moderator hid: not delete it, not show it', async () => {
    await put(path, { ...(await raw(path)), status: 'hidden' });
    await assertFails(updateDoc(doc(as(A), path), removal()));
    await assertFails(updateDoc(doc(as(A), path), { status: 'visible' }));
    await assertFails(updateDoc(doc(as(A), path), { status: 'visible', removedAt: serverTimestamp() }));
    expect((await raw(path))!.status).toBe('hidden');
  });

  it('takes it from everyone but its author and the organizers', async () => {
    await assertSucceeds(updateDoc(doc(as(A), path), removal()));
    await assertFails(getDoc(doc(as(B), path)));
    await assertSucceeds(getDoc(doc(as(A), path)));
    await assertSucceeds(getDoc(doc(asOrg(), path)));
  });
});

describe('around a deleted post', () => {
  it('still refuses a hard delete', async () => {
    await assertFails(deleteDoc(doc(as(A), POST)));
    await updateDoc(doc(as(A), POST), removal());
    await assertFails(deleteDoc(doc(as(A), POST)));
  });

  it('leaves the board without it, and the replies in place for organizers', async () => {
    await updateDoc(doc(as(A), POST), removal());
    const board = await assertSucceeds(
      getDocs(query(collection(as(B), 'communityPosts'), where('eventId', '==', EVENT), where('status', '==', 'visible'))),
    );
    expect(board.size).toBe(0);
    expect((await raw(`${POST}/replies/r2`))!.body).toBe('Second');
    const all = await assertSucceeds(getDocs(collection(asOrg(), `${POST}/replies`)));
    expect(all.size).toBe(2);
  });

  it('leaves a deleted reply out of the list under a live post', async () => {
    await updateDoc(doc(as(A), REPLY), removal());
    const replies = await getDocs(query(collection(as(B), `${POST}/replies`), where('status', '==', 'visible')));
    expect(replies.docs.map((d) => d.id)).toEqual(['r2']);
  });

  it('does not let its author empty the topic and delete that', async () => {
    await put('communityTopics/climbing', {
      eventId: EVENT, title: 'Climbing', createdBy: A, status: 'visible', postCount: 1, lastPostId: 'p1',
    });
    await updateDoc(doc(as(A), POST), removal());
    await assertFails(updateDoc(doc(as(A), 'communityTopics/climbing'), { postCount: 0 }));
    await assertFails(updateDoc(doc(as(A), 'communityTopics/climbing'), { postCount: increment(-1) }));
    await assertFails(deleteDoc(doc(as(A), 'communityTopics/climbing')));
  });

  it('may not be created already deleted', async () => {
    await assertFails(setDoc(doc(as(A), 'communityPosts/new'), {
      ...post(A, { category: '', replyCount: 0, reactionCount: 0 }),
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...removal(),
    }));
  });
});

describe('replies under a post its author deleted (T615)', () => {
  const visibleReplies = (db: ReturnType<typeof as>) =>
    query(collection(db, `${POST}/replies`), where('status', '==', 'visible'));
  const reply = (authorId: string, extra: Record<string, unknown> = {}) => ({
    authorId, body: 'Late', status: 'visible', createdAt: serverTimestamp(), ...extra,
  });

  beforeEach(async () => {
    await updateDoc(doc(as(A), POST), removal());
  });

  it('are not listed, counted or read one at a time by other attendees', async () => {
    await assertFails(getDocs(visibleReplies(as(B))));
    await assertFails(getCountFromServer(visibleReplies(as(B))));
    await assertFails(getDoc(doc(as(B), REPLY)));
    // Even its author's own phone gets no list; the app shows "Post removed".
    await assertFails(getDocs(visibleReplies(as(A))));
  });

  it('stay readable to their own author one at a time, and to organizers', async () => {
    await assertSucceeds(getDoc(doc(as(B), `${POST}/replies/r2`)));
    await assertSucceeds(getDocs(collection(asOrg(), `${POST}/replies`)));
  });

  it('cannot be added to, at the top level or in a thread', async () => {
    await assertFails(setDoc(doc(as(B), `${POST}/replies/late`), reply(B)));
    await assertFails(setDoc(doc(as(B), `${POST}/replies/late2`), reply(B, { parentId: 'r1' })));
    await assertFails(setDoc(doc(as(A), `${POST}/replies/late3`), reply(A)));
  });

  it('only for a deleted post: a hidden post keeps its old behaviour', async () => {
    await put(POST, post(A, { status: 'hidden' }));
    await assertSucceeds(getDocs(visibleReplies(as(B))));
    await assertSucceeds(setDoc(doc(as(B), `${POST}/replies/late`), reply(B)));
  });

  it('a reply under no post at all is decided as before', async () => {
    await assertSucceeds(setDoc(doc(as(B), 'communityPosts/nothing/replies/x'), reply(B)));
  });
});

describe('an author hard-deleting their own reply (T615)', () => {
  it('may take back a visible one, or one older than the status field', async () => {
    await assertSucceeds(deleteDoc(doc(as(A), REPLY)));
    await put(REPLY, { authorId: A, body: 'Old', createdAt: Timestamp.fromMillis(1) });
    await assertSucceeds(deleteDoc(doc(as(A), REPLY)));
  });

  it('may not clear a moderator\'s Hide by deleting and posting again under the same id', async () => {
    await put(REPLY, { ...(await raw(REPLY)), status: 'hidden' });
    await assertFails(deleteDoc(doc(as(A), REPLY)));
    await assertFails(setDoc(doc(as(A), REPLY), {
      authorId: A, body: 'First', status: 'visible', createdAt: serverTimestamp(),
    }));
    expect((await raw(REPLY))!.status).toBe('hidden');
  });

  it('may not hard-delete one already deleted', async () => {
    await updateDoc(doc(as(A), REPLY), removal());
    await assertFails(deleteDoc(doc(as(A), REPLY)));
    expect((await raw(REPLY))!.status).toBe('removed');
  });
});

describe('what build 13 sends', () => {
  it('posts under a topic, edits, replies, reacts and takes back a reaction', async () => {
    const db = as(A);
    await put('communityTopics/climbing', { eventId: EVENT, title: 'Climbing', createdBy: B, status: 'visible', postCount: 1 });
    const batch = writeBatch(db);
    batch.update(doc(db, 'communityTopics/climbing'), {
      postCount: increment(1), lastPostAt: serverTimestamp(), lastPostId: 'p9',
    });
    batch.set(doc(db, 'communityPosts/p9'), {
      ...post(A, { replyCount: 0, reactionCount: 0 }), createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    await assertSucceeds(batch.commit());
    await assertSucceeds(updateDoc(doc(db, 'communityPosts/p9'), { title: 'New', body: 'Text', editedAt: serverTimestamp() }));
    await assertSucceeds(addDoc(collection(db, 'communityPosts/p9/replies'), {
      authorId: A, body: 'Me too', status: 'visible', createdAt: serverTimestamp(),
    }));
    const reaction = doc(db, `communityPosts/p9/reactions/${A}__1f44d`);
    await assertSucceeds(setDoc(reaction, { uid: A, emoji: '👍', createdAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(reaction));
  });

  it('reads the board, a topic, the replies and the reply count, deleted ones left out', async () => {
    await put('communityPosts/gone', post(B, { status: 'removed', removedAt: Timestamp.now() }));
    const posts = collection(as(A), 'communityPosts');
    const base = [where('eventId', '==', EVENT), where('status', '==', 'visible')];
    for (const q of [
      query(posts, ...base, orderBy('createdAt', 'desc'), limit(50)),
      query(posts, ...base, where('category', '==', 'climbing'), orderBy('createdAt', 'desc'), limit(50)),
    ]) {
      expect((await assertSucceeds(getDocs(q))).docs.map((d) => d.id)).toEqual(['p1']);
    }
    const replies = query(collection(as(A), `${POST}/replies`), where('status', '==', 'visible'));
    expect((await assertSucceeds(getCountFromServer(replies))).data().count).toBe(2);
    expect((await assertSucceeds(getDocs(query(replies, orderBy('createdAt', 'asc'), limitToLast(50))))).size).toBe(2);
  });

  it('may still take back a reply outright', async () => {
    await assertSucceeds(deleteDoc(doc(as(A), REPLY)));
    await assertFails(deleteDoc(doc(as(A), `${POST}/replies/r2`)));
  });
});
