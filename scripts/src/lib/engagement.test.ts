/**
 * The pure half of the leaderboard recompute (T555): which documents are
 * which actions. The Firestore half is `tests/engagement` on the emulator.
 */
import { describe, expect, it } from 'vitest';

import { canonical, eventsFromDocs, regToUidFromUsers, toMs, type SourceDoc } from './engagement';
import { registrationId } from './ids';

const T = Date.UTC(2026, 11, 10, 15);
const at = (min: number) => new Date(T + min * 60_000);
const doc = (path: string, data: Record<string, unknown>): SourceDoc => ({ path, data });
const actions = (docs: SourceDoc[], opts?: Parameters<typeof eventsFromDocs>[1]) =>
  eventsFromDocs(docs, opts)
    .map((e) => `${e.uid}:${e.action}`)
    .sort();

describe('eventsFromDocs', () => {
  it('counts a complete profile, dated by updatedAt', () => {
    const user = { name: 'Ada', title: 'CTO', company: 'Acme', photoURL: 'https://x/a.jpg', interests: ['Graphs'], updatedAt: at(5), createdAt: at(0) };
    const ev = eventsFromDocs([doc('users/a', user), doc('users/b', { ...user, photoURL: '' })]);
    expect(ev).toEqual([{ uid: 'a', action: 'profileComplete', atMs: T + 5 * 60_000 }]);
  });

  it('counts visible posts, and the first one per author as firstPost', () => {
    const ev = eventsFromDocs([
      doc('communityPosts/p2', { authorId: 'a', status: 'visible', createdAt: at(10) }),
      doc('communityPosts/p1', { authorId: 'a', status: 'hidden', createdAt: at(1) }),
      doc('communityPosts/p3', { authorId: 'a', createdAt: at(20) }),
    ]);
    expect(ev.filter((e) => e.action === 'post')).toHaveLength(2);
    expect(ev.filter((e) => e.action === 'firstPost')).toEqual([{ uid: 'a', action: 'firstPost', atMs: T + 10 * 60_000 }]);
  });

  it('takes the first post after a reset as the first post', () => {
    const ev = eventsFromDocs(
      [doc('communityPosts/p1', { authorId: 'a', createdAt: at(1) }), doc('communityPosts/p2', { authorId: 'a', createdAt: at(30) })],
      { sinceMs: T + 10 * 60_000 },
    );
    expect(ev.find((e) => e.action === 'firstPost')!.atMs).toBe(T + 30 * 60_000);
  });

  it('drops replies and reactions on a hidden post, and on a hidden reply', () => {
    const docs = [
      doc('communityPosts/open', { authorId: 'x', status: 'visible', createdAt: at(0) }),
      doc('communityPosts/gone', { authorId: 'x', status: 'removed', createdAt: at(0) }),
      doc('communityPosts/open/replies/r1', { authorId: 'b', status: 'visible', createdAt: at(1) }),
      doc('communityPosts/open/replies/r2', { authorId: 'b', status: 'hidden', createdAt: at(2) }),
      doc('communityPosts/gone/replies/r3', { authorId: 'b', status: 'visible', createdAt: at(3) }),
      doc('communityPosts/open/reactions/c__1f44d', { uid: 'c', emoji: '👍', createdAt: at(4) }),
      doc('communityPosts/open/reactions/d', { createdAt: at(4) }),
      doc('communityPosts/gone/reactions/c__1f44d', { uid: 'c', createdAt: at(4) }),
      doc('communityPosts/open/replies/r1/reactions/e__2764', { createdAt: at(5) }),
      doc('communityPosts/open/replies/r2/reactions/f__2764', { uid: 'f', createdAt: at(5) }),
    ];
    expect(actions(docs)).toEqual([
      'b:reply',
      'c:reaction',
      'd:reaction',
      'e:reaction',
      'x:firstPost',
      'x:post',
    ]);
  });

  it('reads session questions, ballots and chat, skipping hidden ones', () => {
    const docs = [
      doc('sessions/s/questions/q1', { authorId: 'a', state: 'pending', createdAt: at(1) }),
      doc('sessions/s/questions/q2', { authorId: 'a', state: 'hidden', createdAt: at(1) }),
      doc('sessions/s/polls/p/votes/b', { optionIds: ['x'], createdAt: at(2) }),
      doc('sessions/s/chat/m1', { authorId: 'c', hidden: false, createdAt: at(3) }),
      doc('sessions/s/chat/m2', { authorId: 'c', hidden: true, createdAt: at(3) }),
    ];
    expect(actions(docs)).toEqual(['a:question', 'b:pollVote', 'c:chatMessage']);
  });

  it('maps check-ins and exhibitor scans to people through the registration, once per arrival', () => {
    const reg = new Map([['reg_1', 'a']]);
    const docs = [
      doc('checkInLists/day-1/checkIns/reg_1', { registrationId: 'reg_1', checkedInAt: at(1) }),
      doc('checkInLists/event-door/checkIns/reg_1', { registrationId: 'reg_1', checkedInAt: at(1), mirroredFrom: 'day-1' }),
      doc('checkInLists/day-1/checkIns/reg_unknown', { registrationId: 'reg_unknown', checkedInAt: at(1) }),
      doc('exhibitors/e1/leads/reg_1', { registrationId: 'reg_1', scannedAt: at(2) }),
      doc('sponsors/s1/leads/b', { uid: 'b', createdAt: at(3) }),
    ];
    expect(actions(docs, { regToUid: reg })).toEqual(['a:boothStamp', 'a:checkIn', 'b:boothStamp']);
  });

  it('reads DMs by sender and saved contacts by owner', () => {
    const docs = [
      doc('threads/a_b/messages/m1', { senderId: 'a', sentAt: at(1) }),
      doc('threads/a_b/messages/m2', { senderId: 'b', sentAt: at(2), hidden: true }),
      doc('users/a/savedContacts/b', { contactUid: 'b', savedAt: at(3) }),
      doc('users/a/savedContacts/a', { contactUid: 'a', savedAt: at(3) }),
    ];
    expect(actions(docs)).toEqual(['a:connection', 'a:message']);
  });

  it('ignores paths it does not know, and documents with no time', () => {
    const docs = [
      doc('submissions/x/contactMessages/m', { senderId: 'a', sentAt: at(1) }),
      doc('calls/c/questions/q', { authorId: 'a', createdAt: at(1) }),
      doc('feedback/f/messages/m', { senderId: 'a', sentAt: at(1) }),
      doc('sessions/s/questions/q', { authorId: 'a' }),
    ];
    expect(eventsFromDocs(docs)).toEqual([]);
  });
});

describe('contact exchange and the booth passport (build 12)', () => {
  it('counts an accepted QR connection for both people, and a pending one for nobody', () => {
    expect(
      actions([
        doc('connections/a_b', { users: ['a', 'b'], status: 'accepted', acceptedAt: at(3) }),
        doc('connections/a_c', { users: ['a', 'c'], status: 'pending', createdAt: at(4) }),
      ]),
    ).toEqual(['a:connection', 'b:connection']);
  });

  it('counts a saved contact and a connection to the same person once', () => {
    expect(
      actions([
        doc('users/a/savedContacts/b', { savedAt: at(1) }),
        doc('connections/a_b', { users: ['a', 'b'], status: 'accepted', acceptedAt: at(3) }),
      ]),
    ).toEqual(['a:connection', 'b:connection']);
  });

  it('counts scanned passport stamps, not ones carried over from the phone', () => {
    expect(
      actions([
        doc('passportStamps/a_s1', { uid: 'a', boothId: 's1', source: 'scan', createdAt: at(1) }),
        doc('passportStamps/a_s2', { uid: 'a', boothId: 's2', source: 'device', createdAt: at(2) }),
      ]),
    ).toEqual(['a:boothStamp']);
  });

  it('reads an app badge scan by registration and counts one visit per booth however it was recorded', () => {
    const reg = registrationId('ada@example.com');
    const regToUid = new Map([[reg, 'a']]);
    expect(
      actions(
        [
          doc(`sponsors/s1/leads/${reg}`, { registrationId: reg, source: 'app-scan', scannedAt: at(1) }),
          doc('sponsors/s1/leads/a', { uid: 'a', createdAt: at(2) }),
          doc('passportStamps/a_s1', { uid: 'a', boothId: 's1', source: 'scan', createdAt: at(3) }),
          doc('passportStamps/a_s2', { uid: 'a', boothId: 's2', source: 'scan', createdAt: at(4) }),
        ],
        { regToUid },
      ),
    ).toEqual(['a:boothStamp', 'a:boothStamp']);
  });
});

describe('trusted dates (T564)', () => {
  it('ignores a date written as a plain number: the rules only let the server clock through', () => {
    const ev = eventsFromDocs([
      doc('users/a/savedContacts/b', { contactUid: 'b', savedAt: T - 99 * 86_400_000 }),
      doc('users/a/savedContacts/c', { contactUid: 'c', savedAt: at(1) }),
      doc('communityPosts/p1', { authorId: 'a', createdAt: T }),
    ]);
    expect(ev).toEqual([{ uid: 'a', action: 'connection', atMs: T + 60_000 }]);
  });

  it('dates a profile completed before gamification was switched on at the switch-on', () => {
    const user = { name: 'Ada', title: 'CTO', company: 'Acme', photoURL: 'https://x/a.jpg', interests: ['Graphs'], updatedAt: at(5) };
    const ev = eventsFromDocs([doc('users/a', user)], { opensAtMs: T + 60 * 60_000 });
    expect(ev).toEqual([{ uid: 'a', action: 'profileComplete', atMs: T + 60 * 60_000 }]);
  });
});

describe('helpers', () => {
  it('regToUidFromUsers uses the pointer and the address-derived id', () => {
    const map = regToUidFromUsers([doc('users/a', { email: 'Ada@Example.com', registrationId: 'reg_custom' })]);
    expect(map.get('reg_custom')).toBe('a');
    expect(map.get(registrationId('ada@example.com'))).toBe('a');
  });

  it('toMs reads dates, numbers and timestamps', () => {
    expect(toMs(new Date(T))).toBe(T);
    expect(toMs(T)).toBe(T);
    expect(toMs({ toMillis: () => T })).toBe(T);
    expect(toMs('yesterday')).toBeUndefined();
  });

  it('canonical ignores key order and undefined', () => {
    expect(canonical({ b: 1, a: { d: undefined, c: [1, { y: 2, x: 1 }] } })).toBe(canonical({ a: { c: [1, { x: 1, y: 2 }] }, b: 1 }));
    expect(canonical({ a: 1 })).not.toBe(canonical({ a: 2 }));
  });
});
