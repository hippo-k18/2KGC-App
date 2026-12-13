/**
 * The leaderboard recompute (T555) on the emulator: off, caps, moderation,
 * opt-out, exclusions, reset, names from the directory, and that a second run
 * writes nothing.
 *
 * Run with: npm run test:engagement
 *
 * Seeds use native `Date`, never `Timestamp` (AGENTS.md gotcha 8).
 */
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  ENGAGEMENT_ACTIONS,
  ENGAGEMENT_BOARD_DOC,
  type EngagementAction,
  type EngagementBoardDoc,
  type EngagementScoreDoc,
} from '@kgc/shared';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { GAMIFICATION_SETTINGS_KEY, recomputeEngagement } from '../../scripts/src/lib/engagement';
import { registrationId } from '../../scripts/src/lib/ids';

const H = 3_600_000;
// Thursday 10 December 2026, 15:00 in New York.
const NOW = new Date(Date.UTC(2026, 11, 10, 20));
const ago = (hours: number) => new Date(NOW.getTime() - hours * H);
const pts = (k: EngagementAction) => ENGAGEMENT_ACTIONS.find((a) => a.key === k)!.points;
const cap = (k: EngagementAction) => ENGAGEMENT_ACTIONS.find((a) => a.key === k)!.cap;

let db: Firestore;

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run with: npm run test:engagement');
  if (!getApps().length) initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? 'demo-engagement' });
  db = getFirestore();
});

beforeEach(async () => {
  for (const c of await db.listCollections()) await db.recursiveDelete(c);
});

async function settings(values: Record<string, unknown>) {
  await db.collection(COLLECTIONS.settings).doc(GAMIFICATION_SETTINGS_KEY).set({ key: GAMIFICATION_SETTINGS_KEY, values });
}
const on = (over: Record<string, unknown> = {}) => settings({ enabled: true, prizes: 'A hoodie', ...over });

/** A person with an incomplete profile (no photo), so profile points stay out of the sums unless asked. */
async function person(
  uid: string,
  over: Record<string, unknown> = {},
  dir: Record<string, unknown> | null = { name: `${uid} (directory)`, title: 'Engineer', company: 'Acme' },
) {
  await db.collection(COLLECTIONS.users).doc(uid).set({
    email: `${uid}@example.com`,
    name: `${uid} (users)`,
    interests: [],
    roles: ['attendee'],
    visibleInDirectory: true,
    createdAt: ago(48),
    updatedAt: ago(48),
    ...over,
  });
  if (dir) await db.collection(COLLECTIONS.directory).doc(uid).set({ uid, interests: [], ...dir });
}

async function post(id: string, authorId: string, hoursAgo: number, status = 'visible') {
  await db.collection(COLLECTIONS.communityPosts).doc(id).set({ authorId, status, title: id, body: 'x', createdAt: ago(hoursAgo) });
}

const score = async (uid: string) => (await db.collection(COLLECTIONS.engagementScores).doc(uid).get()).data() as EngagementScoreDoc | undefined;
const board = async () => (await db.collection(COLLECTIONS.engagementBoard).doc(ENGAGEMENT_BOARD_DOC).get()).data() as EngagementBoardDoc | undefined;
const run = (opts: Parameters<typeof recomputeEngagement>[1] = {}) => recomputeEngagement(db, { now: NOW, ...opts });

describe('recomputeEngagement', () => {
  it('off: scores nothing, says off on the board once', async () => {
    await person('a');
    await post('p1', 'a', 1);
    const r = await run();
    expect(r).toMatchObject({ enabled: false, people: 0, writes: 1 });
    expect((await db.collection(COLLECTIONS.engagementScores).get()).size).toBe(0);
    expect(await board()).toMatchObject({ enabled: false, entries: [] });
    expect((await run()).writes).toBe(0);
  });

  it('applies the daily cap, the first post bonus and the profile once', async () => {
    await on();
    await person('a', { photoURL: 'https://x/a.jpg', title: 'CTO', company: 'Acme', bio: 'Hello' });
    for (let i = 0; i < cap('post') + 2; i++) await post(`p${i}`, 'a', 3 - i * 0.1);
    const r = await run();
    expect(r).toMatchObject({ enabled: true, people: 1, ranked: 1, listed: 1 });
    const s = (await score('a'))!;
    expect(s.points).toBe(pts('profileComplete') + pts('firstPost') + cap('post') * pts('post'));
    expect(s.breakdown.post).toEqual({ counted: cap('post'), points: cap('post') * pts('post') });
    expect(s.today.post).toBe(cap('post'));
    expect(s.day).toBe('2026-12-10');
    expect(s.rank).toBe(1);
    expect(s.updatedAt).toBeTruthy();
  });

  it('follows values the organizer changed', async () => {
    await on({ points: { post: 3, firstPost: 0 }, caps: { post: 2 } });
    await person('a');
    for (let i = 0; i < 4; i++) await post(`p${i}`, 'a', 2);
    await run();
    expect((await score('a'))!.points).toBe(6);
  });

  it('does not count a hidden post, or replies and reactions on it, and takes points back when hidden', async () => {
    await on();
    await person('a');
    await person('b');
    await post('p1', 'a', 2, 'hidden');
    await db.doc(`${COLLECTIONS.communityPosts}/p1/replies/r1`).set({ authorId: 'b', status: 'visible', body: 'x', createdAt: ago(1) });
    await db.doc(`${COLLECTIONS.communityPosts}/p1/reactions/b__1f44d`).set({ uid: 'b', emoji: '👍', createdAt: ago(1) });
    await run();
    expect(await score('a')).toBeUndefined();
    expect(await score('b')).toBeUndefined();

    await db.doc(`${COLLECTIONS.communityPosts}/p1`).update({ status: 'visible' });
    await run();
    expect((await score('b'))!.points).toBe(pts('reply') + pts('reaction'));
    await db.doc(`${COLLECTIONS.communityPosts}/p1`).update({ status: 'removed' });
    await run();
    expect(await score('a')).toBeUndefined();
    expect(await score('b')).toBeUndefined();
  });

  it('counts questions, ballots, chat, check-ins, booth visits, DMs and saved contacts', async () => {
    await on();
    await person('a', { registrationId: 'reg_pointer' });
    await person('b');
    await db.doc('sessions/s1/questions/q1').set({ authorId: 'a', state: 'approved', createdAt: ago(1) });
    await db.doc('sessions/s1/questions/q2').set({ authorId: 'a', state: 'hidden', createdAt: ago(1) });
    await db.doc('sessions/s1/polls/p1/votes/a').set({ uid: 'a', optionIds: ['x'], createdAt: ago(1) });
    await db.doc('sessions/s1/chat/m1').set({ authorId: 'a', hidden: false, body: 'hi', createdAt: ago(1) });
    await db.doc('sessions/s1/chat/m2').set({ authorId: 'a', hidden: true, body: 'no', createdAt: ago(1) });
    await db.doc('checkInLists/day-1/checkIns/reg_pointer').set({ registrationId: 'reg_pointer', checkedInAt: ago(5), stationId: 'x' });
    await db.doc('checkInLists/event-door/checkIns/reg_pointer').set({ registrationId: 'reg_pointer', checkedInAt: ago(5), stationId: 'x', mirroredFrom: 'day-1' });
    // b checks in through a registration they claimed, not through a pointer on their profile.
    await db.doc('registrations/reg_claimed').set({ email: 'other@example.com', claimedByUid: 'b' });
    await db.doc('checkInLists/day-1/checkIns/reg_claimed').set({ registrationId: 'reg_claimed', checkedInAt: ago(5), stationId: 'x' });
    await db.doc('sponsors/s1/leads/a').set({ uid: 'a', name: 'A', email: 'a@example.com', createdAt: ago(2) });
    const regB = registrationId('b@example.com');
    await db.doc(`exhibitors/e1/leads/${regB}`).set({ registrationId: regB, scannedAt: ago(2) });
    await db.doc('threads/a_b/messages/m1').set({ senderId: 'a', body: 'hi', sentAt: ago(1) });
    await db.doc('users/b/savedContacts/a').set({ contactUid: 'a', savedAt: ago(1) });

    await run();
    const a = (await score('a'))!;
    expect(a.breakdown).toEqual({
      question: { counted: 1, points: pts('question') },
      pollVote: { counted: 1, points: pts('pollVote') },
      chatMessage: { counted: 1, points: pts('chatMessage') },
      checkIn: { counted: 1, points: pts('checkIn') },
      boothStamp: { counted: 1, points: pts('boothStamp') },
      message: { counted: 1, points: pts('message') },
    });
    expect((await score('b'))!.breakdown).toEqual({
      checkIn: { counted: 1, points: pts('checkIn') },
      boothStamp: { counted: 1, points: pts('boothStamp') },
      connection: { counted: 1, points: pts('connection') },
    });
  });

  it('opted-out and directory-hidden people keep a private rank but are not on the board', async () => {
    await on();
    await person('top', { leaderboardOptOut: true });
    await person('ghost', {}, null);
    await person('shy', { visibleInDirectory: false });
    await person('low');
    await post('p1', 'top', 1);
    await post('p2', 'top', 1);
    await post('p3', 'ghost', 1);
    await post('p4', 'shy', 1);
    await db.doc('sessions/s1/questions/q1').set({ authorId: 'low', state: 'pending', createdAt: ago(1) });
    const r = await run();
    expect(r).toMatchObject({ people: 4, ranked: 4, listed: 1 });
    expect(await score('top')).toMatchObject({ rank: 1, listed: false, unlistedReason: 'optedOut', rankedCount: 4 });
    expect(await score('ghost')).toMatchObject({ rank: 2, listed: false, unlistedReason: 'hidden' });
    expect(await score('shy')).toMatchObject({ rank: 2, listed: false, unlistedReason: 'hidden' });
    expect(await score('low')).toMatchObject({ rank: 4, listed: true });
    expect((await score('low'))!.unlistedReason).toBeUndefined();
    const b = (await board())!;
    expect(b.entries.map((e) => [e.uid, e.rank])).toEqual([['low', 4]]);
    expect(b).toMatchObject({ enabled: true, rankedCount: 4, prizes: 'A hoodie' });
  });

  it('excludes staff (by role or team list) and, when asked, speakers', async () => {
    await on({ excludeSpeakers: true });
    await person('org', { roles: ['attendee', 'organizer'] });
    await person('team');
    await db.collection(COLLECTIONS.teamMembers).doc('t1').set({ email: 'TEAM@example.com', roles: ['owner'] });
    await person('talker', { roles: ['attendee', 'speaker'] });
    await person('fan');
    for (const uid of ['org', 'team', 'talker', 'fan']) await post(`p-${uid}`, uid, 1);
    const r = await run();
    expect(r).toMatchObject({ people: 4, ranked: 1, listed: 1 });
    expect(await score('org')).toMatchObject({ rank: null, listed: false, unlistedReason: 'staff' });
    expect(await score('team')).toMatchObject({ rank: null, unlistedReason: 'staff' });
    expect(await score('talker')).toMatchObject({ rank: null, unlistedReason: 'speaker' });
    expect(await score('fan')).toMatchObject({ rank: 1, listed: true, rankedCount: 1 });
    expect((await board())!.entries.map((e) => e.uid)).toEqual(['fan']);

    await on({ excludeStaff: false, excludeSpeakers: false });
    expect((await run()).ranked).toBe(4);
  });

  it('a reset deletes every score and empties the board; later actions count again', async () => {
    await on();
    await person('a');
    await person('b');
    await post('p1', 'a', 3);
    await post('p2', 'b', 2);
    await run();
    expect((await db.collection(COLLECTIONS.engagementScores).get()).size).toBe(2);

    await on({ resetAtMs: ago(1).getTime() });
    const r = await run();
    expect(r).toMatchObject({ people: 0, ranked: 0, writes: 3 });
    expect((await db.collection(COLLECTIONS.engagementScores).get()).size).toBe(0);
    expect((await board())!.entries).toEqual([]);

    await post('p3', 'b', 0.5);
    await run();
    expect((await score('b'))!.points).toBe(pts('firstPost') + pts('post'));
  });

  it('counts nothing dated in the future or before the window opened (the T568 attack, T564)', async () => {
    await on({ startsAtMs: ago(24).getTime() });
    await person('a', { photoURL: 'https://x/a.jpg', title: 'CTO', company: 'Acme', bio: 'Hello' });
    await person('b');
    // Contacts spread over 30 invented past days, a plain-number date and a far-future one.
    for (let d = 2; d <= 31; d++) await db.doc(`users/a/savedContacts/c${d}`).set({ contactUid: 'b', savedAt: ago(24 * d) });
    await db.doc('users/a/savedContacts/n1').set({ contactUid: 'b', savedAt: ago(1).getTime() });
    await db.doc('users/a/savedContacts/f1').set({ contactUid: 'b', savedAt: ago(-24 * 30) });
    await db.doc('users/a/savedContacts/ok').set({ contactUid: 'b', savedAt: ago(1) });
    await post('future', 'a', -24 * 10);
    await post('old', 'a', 24 * 20);
    await run();
    const s = (await score('a'))!;
    expect(s.breakdown.connection).toEqual({ counted: 1, points: pts('connection') });
    expect(s.breakdown.post).toBeUndefined();
    expect(s.breakdown.firstPost).toBeUndefined();
    // The profile was complete before the window opened: it counts, once, from then.
    expect(s.breakdown.profileComplete).toEqual({ counted: 1, points: pts('profileComplete') });
    expect(s.points).toBe(pts('connection') + pts('profileComplete'));
  });

  it('a second run with nothing new writes nothing', async () => {
    await on();
    for (const uid of ['a', 'b', 'c']) {
      await person(uid);
      await post(`p-${uid}`, uid, 1);
    }
    const first = await run();
    expect(first.writes).toBe(4);
    const before = (await db.collection(COLLECTIONS.engagementScores).get()).docs.map((d) => d.updateTime.toMillis());
    expect(await run({ now: new Date(NOW.getTime() + 60_000) })).toMatchObject({ writes: 0, people: 3 });
    const after = (await db.collection(COLLECTIONS.engagementScores).get()).docs.map((d) => d.updateTime.toMillis());
    expect(after).toEqual(before);
  });

  it('names the board from the directory', async () => {
    await on();
    await person('a', {}, { name: 'Ada Lovelace', title: 'Analyst', company: 'Engines Ltd', photoURL: 'https://x/ada.jpg' });
    await person('b', {}, { name: '  ' });
    await post('p1', 'a', 1);
    await post('p2', 'a', 1);
    await post('p3', 'b', 1);
    await run();
    const entries = (await board())!.entries;
    expect(entries[0]).toEqual({
      uid: 'a',
      rank: 1,
      points: pts('firstPost') + 2 * pts('post'),
      name: 'Ada Lovelace',
      title: 'Analyst',
      company: 'Engines Ltd',
      photoURL: 'https://x/ada.jpg',
    });
    // An empty directory name falls back to the profile's.
    expect(entries[1]).toEqual({ uid: 'b', rank: 2, points: pts('firstPost') + pts('post'), name: 'b (users)' });
  });

  it('counts extra events (the demo), not those after now; a dry run writes nothing', async () => {
    await on();
    await person('a');
    const extra = [
      { uid: 'a', action: 'boothStamp' as const, atMs: ago(1).getTime() },
      { uid: 'a', action: 'boothStamp' as const, atMs: NOW.getTime() + H },
      { uid: 'nobody', action: 'boothStamp' as const, atMs: ago(1).getTime() },
    ];
    const dry = await run({ extraEvents: extra, dryRun: true });
    expect(dry).toMatchObject({ people: 1, writes: 2 });
    expect(await score('a')).toBeUndefined();
    expect(await board()).toBeUndefined();
    await run({ extraEvents: extra });
    expect((await score('a'))!.points).toBe(pts('boothStamp'));
    expect(await score('nobody')).toBeUndefined();
  });

  it('turning it off keeps scores but says off on the board', async () => {
    await on();
    await person('a');
    await post('p1', 'a', 1);
    await run();
    await settings({ enabled: false });
    expect((await run()).writes).toBe(1);
    expect(await board()).toMatchObject({ enabled: false, entries: [], rankedCount: 0 });
    expect(await score('a')).toBeDefined();
  });
});
