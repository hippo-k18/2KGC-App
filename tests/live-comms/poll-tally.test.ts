/**
 * The live poll tally (T569) against the emulator: `countPoll`'s aggregations
 * agree with counting the ballots, the timer touches only open live polls of
 * this event, writes only when the count moved (or the heartbeat is due), and
 * the loop ticks for its window.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, LIVE_TALLY_HEARTBEAT_MS, SUBCOLLECTIONS, tallyBallots } from '@kgc/shared';
import { countPoll, runLiveTallyLoop, tallyLivePolls } from '@kgc/scripts/src/lib/poll-tally';
import { db as dashDb } from '@/lib/firestore';

let db: Firestore;
const options = [
  { id: 'o1', label: 'Yes' },
  { id: 'o2', label: 'No' },
  { id: 'o3', label: 'Maybe' },
];

const pollRef = (session: string, poll: string) =>
  db.collection(COLLECTIONS.sessions).doc(session).collection(SUBCOLLECTIONS.polls).doc(poll);

async function poll(session: string, id: string, fields: Record<string, unknown>) {
  await db.collection(COLLECTIONS.sessions).doc(session).set({ eventId: EVENT_ID, title: session });
  await pollRef(session, id).set({
    eventId: EVENT_ID,
    question: id,
    options,
    open: true,
    liveResults: true,
    tallies: { o1: 0, o2: 0, o3: 0 },
    totalVotes: 0,
    createdAt: new Date(),
    ...fields,
  });
}

async function vote(session: string, id: string, uid: string, optionIds: string[]) {
  await pollRef(session, id).collection(SUBCOLLECTIONS.votes).doc(uid).set({ uid, optionIds, createdAt: new Date() });
}

async function wipe() {
  const sessions = await db.collection(COLLECTIONS.sessions).get();
  for (const s of sessions.docs) await db.recursiveDelete(s.ref);
}

beforeAll(() => {
  db = dashDb() as unknown as Firestore;
});

beforeEach(wipe);

describe('countPoll', () => {
  it('matches counting the ballots by hand, multi-answer included', async () => {
    await poll('s1', 'p', { multiSelect: true });
    const ballots = [['o1'], ['o1', 'o3'], ['o2'], ['o3'], ['o1', 'o2', 'o3']];
    await Promise.all(ballots.map((b, i) => vote('s1', 'p', `u${i}`, b)));
    // A ballot naming a removed option counts as a voter and adds to no option.
    await vote('s1', 'p', 'old', ['gone']);

    const counted = await countPoll(pollRef('s1', 'p'), options);
    const byHand = tallyBallots(options, [...ballots, ['gone']].map((optionIds) => ({ optionIds })));
    expect(counted).toEqual(byHand);
    expect(counted).toEqual({ tallies: { o1: 3, o2: 2, o3: 3 }, totalVotes: 6 });
  });
});

describe('tallyLivePolls', () => {
  it('writes open live polls, and leaves reveal, closed and other-event polls alone', async () => {
    await poll('s1', 'live', {});
    await poll('s1', 'reveal', { liveResults: false });
    await poll('s2', 'closed', { open: false });
    await poll('s2', 'other', { eventId: 'another-event' });
    for (const p of ['live', 'reveal']) await vote('s1', p, 'a', ['o2']);
    await vote('s2', 'closed', 'a', ['o2']);
    await vote('s2', 'other', 'a', ['o2']);

    const r = await tallyLivePolls(db, { now: 1_000_000 });
    expect(r).toEqual({ open: 2, live: 1, written: 1, failed: 0 });

    const live = (await pollRef('s1', 'live').get()).data()!;
    expect(live.tallies).toEqual({ o1: 0, o2: 1, o3: 0 });
    expect(live.totalVotes).toBe(1);
    expect(live.talliesUpdatedAt.toMillis()).toBe(1_000_000);
    for (const [s, p] of [['s1', 'reveal'], ['s2', 'closed'], ['s2', 'other']]) {
      const d = (await pollRef(s, p).get()).data()!;
      expect(d.totalVotes).toBe(0);
      expect(d.talliesUpdatedAt).toBeUndefined();
    }
  });

  it('writes nothing when nothing moved, and restamps after the heartbeat', async () => {
    await poll('s1', 'p', {});
    await vote('s1', 'p', 'a', ['o1']);
    expect((await tallyLivePolls(db, { now: 10_000 })).written).toBe(1);
    expect((await tallyLivePolls(db, { now: 15_000 })).written).toBe(0);
    expect((await tallyLivePolls(db, { now: 10_000 + LIVE_TALLY_HEARTBEAT_MS })).written).toBe(1);

    // A changed vote moves the count, so it is written at once.
    await vote('s1', 'p', 'a', ['o3']);
    expect((await tallyLivePolls(db, { now: 10_000 + LIVE_TALLY_HEARTBEAT_MS + 5_000 })).written).toBe(1);
    expect((await pollRef('s1', 'p').get()).data()!.tallies).toEqual({ o1: 0, o2: 0, o3: 1 });
  });

  it('stamps a fresh poll nobody has voted in once, so the app knows it is counted', async () => {
    await poll('s1', 'p', {});
    expect((await tallyLivePolls(db, { now: 1 })).written).toBe(1);
    expect((await tallyLivePolls(db, { now: 10 * LIVE_TALLY_HEARTBEAT_MS })).written).toBe(0);
  });

  it('replaces the tallies map, so a removed option does not linger', async () => {
    await poll('s1', 'p', { tallies: { o1: 0, o2: 0, o3: 0, stale: 9 }, totalVotes: 9 });
    await vote('s1', 'p', 'a', ['o1']);
    await tallyLivePolls(db, { now: 1 });
    expect((await pollRef('s1', 'p').get()).data()!.tallies).toEqual({ o1: 1, o2: 0, o3: 0 });
  });

  it('is one empty query when no poll is open', async () => {
    expect(await tallyLivePolls(db)).toEqual({ open: 0, live: 0, written: 0, failed: 0 });
  });
});

describe('runLiveTallyLoop', () => {
  it('ticks every interval for the window, picking up votes between ticks', async () => {
    await poll('s1', 'p', {});
    let clock = 0;
    const seen: number[] = [];
    const r = await runLiveTallyLoop(db, {
      durationMs: 20_000,
      everyMs: 5_000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
        // A vote lands between every tick.
        await vote('s1', 'p', `u${clock}`, ['o1']);
        seen.push(clock);
      },
    });
    expect(r.ticks).toBe(4);
    expect(seen).toEqual([5_000, 10_000, 15_000]);
    expect(r.written).toBe(4);
    expect(r.maxLive).toBe(1);
    expect((await pollRef('s1', 'p').get()).data()!.totalVotes).toBe(3);
  });
});
