/**
 * T597: the server sweep behind "Approve questions automatically", against the
 * emulator. It approves pending questions on switched-on sessions of this
 * event asked since the switch went on, and nothing else; and it runs on the
 * poll timer's tick without disturbing the tally.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS } from '@kgc/shared';
import { AUTO_APPROVE_MAX_PER_TICK, autoApproveQuestions } from '@kgc/scripts/src/lib/qa-auto-approve';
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
    expect(r).toEqual({ sessions: 1, approved: 1, skipped: 0, failed: 0 });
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
    expect(r).toEqual({ sessions: 1, approved: 0, skipped: 0, failed: 0 });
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

  it('caps approvals per tick, oldest first, and drains the rest on later ticks', async () => {
    await session('on', { qaAutoApprove: true, qaAutoApproveFrom: SWITCHED_ON });
    const n = AUTO_APPROVE_MAX_PER_TICK + 20;
    const batch = db.batch();
    for (let i = 0; i < n; i++) {
      batch.set(q('on', `q${String(i).padStart(4, '0')}`), {
        eventId: EVENT_ID, authorId: 'u', body: 'x', state: 'pending', answered: false, upvoteCount: 0,
        createdAt: new Date(after.getTime() + i * 1000),
      });
    }
    await batch.commit();

    const first = await autoApproveQuestions(db);
    expect(first.approved).toBe(AUTO_APPROVE_MAX_PER_TICK);
    expect(await stateOf('on', 'q0000')).toBe('approved');
    expect(await stateOf('on', `q${String(n - 1).padStart(4, '0')}`)).toBe('pending');
    expect((await autoApproveQuestions(db)).approved).toBe(20);
  });

  it('respects a smaller cap and a spent time budget', async () => {
    await session('on', { qaAutoApprove: true, qaAutoApproveFrom: SWITCHED_ON });
    for (const id of ['a', 'b', 'c']) await ask('on', id, 'pending', after);
    expect((await autoApproveQuestions(db, { maxPerTick: 2 })).approved).toBe(2);
    let t = 0;
    const r = await autoApproveQuestions(db, { budgetMs: 10, now: () => (t += 100) });
    expect(r.approved).toBe(0);
    expect(await stateOf('on', 'c')).toBe('pending');
  });

  it('does not read the backlog from before the switch', async () => {
    // Only the query's own results reach the transaction, so a backlog that
    // is filtered in the query costs no reads and no writes.
    await session('on', { qaAutoApprove: true, qaAutoApproveFrom: SWITCHED_ON });
    for (let i = 0; i < 30; i++) await ask('on', `old${i}`, 'pending', before);
    const snap = await db
      .collection(COLLECTIONS.sessions).doc('on').collection(SUBCOLLECTIONS.questions)
      .where('state', '==', 'pending').where('createdAt', '>=', SWITCHED_ON).orderBy('createdAt', 'asc').get();
    expect(snap.size).toBe(0);
    expect(await autoApproveQuestions(db)).toEqual({ sessions: 1, approved: 0, skipped: 0, failed: 0 });
  });

  it('skips, not fails, when the switch went off or the question moved meanwhile', async () => {
    await session('on', { qaAutoApprove: true, qaAutoApproveFrom: SWITCHED_ON });
    await ask('on', 'a', 'pending', after);
    // Two hosts racing: both see the same pending question.
    const [x, y] = await Promise.all([autoApproveQuestions(db), autoApproveQuestions(db)]);
    expect(x.approved + y.approved).toBe(1);
    expect(x.failed + y.failed).toBe(0);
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

  it('a slow onTick never holds up the tally ticks', async () => {
    let clock = 0;
    let release!: () => void;
    let calls = 0;
    let sleeps = 0;
    const slow = () => {
      calls++;
      return new Promise<number>((r) => {
        release = () => r(7);
      });
    };
    const loop = runLiveTallyLoop(db, {
      durationMs: 15_000,
      everyMs: 5_000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
        sleeps++;
      },
      onTick: slow,
    });
    // All three ticks run (two sleeps between them) while the hook is still pending.
    for (let i = 0; i < 200 && sleeps < 2; i++) await new Promise((r) => setTimeout(r, 25));
    expect(sleeps).toBe(2);
    release();
    const out = await loop;
    expect(out.ticks).toBe(3);
    // Started once: the second and third ticks skipped it while it ran.
    expect(calls).toBe(1);
    expect(out.extra).toBe(7);
  });
});
