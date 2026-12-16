/**
 * T597: the server sweep behind "Approve questions automatically", against the
 * emulator. It approves pending questions on switched-on sessions of this
 * event asked since the switch went on, and nothing else; and it runs on the
 * poll timer's tick without disturbing the tally.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS } from '@kgc/shared';
import { autoApproveQuestions } from '@kgc/scripts/src/lib/qa-auto-approve';
import { runLiveTallyLoop } from '@kgc/scripts/src/lib/poll-tally';
import { db as dashDb } from '@/lib/firestore';

let db: Firestore;
const SWITCHED_ON = new Date('2027-05-01T14:00:00Z');
const before = new Date(SWITCHED_ON.getTime() - 60_000);
const after = new Date(SWITCHED_ON.getTime() + 60_000);

const q = (session: string, id: string) =>
  db.collection(COLLECTIONS.sessions).doc(session).collection(SUBCOLLECTIONS.questions).doc(id);

async function session(id: string, fields: Record<string, unknown>) {
  await db.collection(COLLECTIONS.sessions).doc(id).set({ eventId: EVENT_ID, title: id, status: 'published', ...fields });
}

async function ask(session: string, id: string, state: string, createdAt: Date) {
  await q(session, id).set({ eventId: EVENT_ID, authorId: 'u', body: id, state, answered: false, upvoteCount: 0, createdAt });
}

const stateOf = async (session: string, id: string) => (await q(session, id).get()).get('state');

async function wipe() {
  const sessions = await db.collection(COLLECTIONS.sessions).get();
  for (const s of sessions.docs) await db.recursiveDelete(s.ref);
}

beforeAll(() => {
  db = dashDb() as unknown as Firestore;
});

beforeEach(wipe);

describe('autoApproveQuestions', () => {
  it('approves new pending questions on a switched-on session only', async () => {
    await session('on', { qaAutoApprove: true, qaAutoApproveFrom: SWITCHED_ON });
    await session('off', { qaAutoApprove: false, qaAutoApproveFrom: SWITCHED_ON });
    await session('never', {});
    await ask('on', 'new', 'pending', after);
    await ask('on', 'old', 'pending', before);
    await ask('on', 'hid', 'hidden', after);
    await ask('off', 'new', 'pending', after);
    await ask('never', 'new', 'pending', after);

    const r = await autoApproveQuestions(db);
    expect(r).toEqual({ sessions: 1, approved: 1, failed: 0 });
    expect(await stateOf('on', 'new')).toBe('approved');
    expect(await stateOf('on', 'old')).toBe('pending');
    expect(await stateOf('on', 'hid')).toBe('hidden');
    expect(await stateOf('off', 'new')).toBe('pending');
    expect(await stateOf('never', 'new')).toBe('pending');

    // A second tick has nothing left to do.
    expect((await autoApproveQuestions(db)).approved).toBe(0);
  });

  it('leaves another event alone, and a session switched on with no stamp', async () => {
    await session('other', { eventId: 'another-event', qaAutoApprove: true, qaAutoApproveFrom: SWITCHED_ON });
    await session('nostamp', { qaAutoApprove: true });
    await ask('other', 'new', 'pending', after);
    await ask('nostamp', 'new', 'pending', after);

    const r = await autoApproveQuestions(db);
    expect(r).toEqual({ sessions: 1, approved: 0, failed: 0 });
    expect(await stateOf('other', 'new')).toBe('pending');
    expect(await stateOf('nostamp', 'new')).toBe('pending');
  });

  it('runs on the poll timer tick and is counted in `extra`', async () => {
    await session('on', { qaAutoApprove: true, qaAutoApproveFrom: SWITCHED_ON });
    await ask('on', 'a', 'pending', after);
    await ask('on', 'b', 'pending', after);

    const out = await runLiveTallyLoop(db, {
      durationMs: 0,
      onTick: async () => (await autoApproveQuestions(db)).approved,
    });
    expect(out.ticks).toBe(1);
    expect(out.extra).toBe(2);
    expect(await stateOf('on', 'a')).toBe('approved');
  });

  it('a failing onTick does not stop the tally', async () => {
    const out = await runLiveTallyLoop(db, {
      durationMs: 0,
      onTick: async () => {
        throw new Error('boom');
      },
    });
    expect(out).toMatchObject({ ticks: 1, extra: 0, failed: 0 });
  });
});
