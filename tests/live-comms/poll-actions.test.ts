/**
 * A poll made on the dashboard must be votable at once. The rules accept a
 * ballot only if every id on it is a key of `tallies`, and the dashboard used
 * to create polls with `tallies: {}`, so nobody could vote until an organizer
 * pressed Publish the count. Found on the T569 simulator run.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth', () => ({
  requireOrganizer: async () => 'organizer@example.com',
  requirePassphrase: () => false,
}));
vi.mock('../../apps/organizer/node_modules/next/cache.js', () => ({ revalidatePath: () => {} }));

import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS } from '@kgc/shared';
import { db as dashDb } from '@/lib/firestore';
import { savePollAction } from '@/app/(dash)/engagement/poll-actions';

let db: Firestore;
const SESSION = 's-poll-actions';

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const polls = () => db.collection(COLLECTIONS.sessions).doc(SESSION).collection(SUBCOLLECTIONS.polls);

beforeAll(() => {
  db = dashDb() as unknown as Firestore;
});

beforeEach(async () => {
  await db.recursiveDelete(db.collection(COLLECTIONS.sessions).doc(SESSION));
  await db.collection(COLLECTIONS.sessions).doc(SESSION).set({ eventId: EVENT_ID, title: 'Panel' });
});

describe('savePollAction', () => {
  it('creates a poll with one zero per option, so a ballot naming any of them is valid', async () => {
    const r = await savePollAction({}, form({ sessionId: SESSION, question: 'Which?', options: 'A\nB\nC', open: 'on', multiSelect: 'on' }));
    expect(r.error).toBeUndefined();
    const [doc] = (await polls().get()).docs;
    expect(doc.get('tallies')).toEqual({ o1: 0, o2: 0, o3: 0 });
    expect(doc.get('totalVotes')).toBe(0);
    expect(doc.get('multiSelect')).toBe(true);
  });

  it('drops the key of an option removed before anyone voted', async () => {
    await savePollAction({}, form({ sessionId: SESSION, question: 'Which?', options: 'A\nB\nC' }));
    const [doc] = (await polls().get()).docs;
    await savePollAction({}, form({ sessionId: SESSION, id: doc.id, question: 'Which?', options: 'A\nB' }));
    expect((await doc.ref.get()).get('tallies')).toEqual({ o1: 0, o2: 0 });
  });

  it('leaves the count alone once people have voted', async () => {
    await savePollAction({}, form({ sessionId: SESSION, question: 'Which?', options: 'A\nB' }));
    const [doc] = (await polls().get()).docs;
    await doc.ref.collection(SUBCOLLECTIONS.votes).doc('u1').set({ uid: 'u1', optionIds: ['o2'], createdAt: new Date() });
    await doc.ref.update({ tallies: { o1: 0, o2: 1 }, totalVotes: 1 });
    const r = await savePollAction({}, form({ sessionId: SESSION, id: doc.id, question: 'Which one?', options: 'A\nB' }));
    expect(r.error).toBeUndefined();
    const after = (await doc.ref.get()).data()!;
    expect(after.question).toBe('Which one?');
    expect(after.tallies).toEqual({ o1: 0, o2: 1 });
    expect(after.totalVotes).toBe(1);
  });
});
