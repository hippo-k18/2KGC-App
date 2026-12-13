/**
 * Push end to end, short of a phone (T562): the real `scripts/src/lib/push/`
 * code against the Firestore emulator and a stand-in APNs gateway (h2c on a
 * local port) that records every request.
 *
 * Run with: npm run test:push
 */
import { generateKeyPairSync } from 'node:crypto';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';

import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { COLLECTIONS, EVENT_ID } from '@kgc/shared';

import { apnsConfigFromEnv, createApnsClient, type ApnsClient } from '../../scripts/src/lib/push/apns.js';
import { agendaChangePush, FANOUT_MAX_SESSIONS } from '../../scripts/src/lib/push/agenda.js';
import { messagePush, MAX_PER_WINDOW } from '../../scripts/src/lib/push/message.js';
import { audienceForEveryone, sendPush } from '../../scripts/src/lib/push/send.js';

const PROJECT = 'demo-push';
const tok = (c: string) => c.repeat(64);
const GONE = tok('9');

let db: Firestore;
const seen: { path: string; topic: string; type: string; body: Record<string, any> }[] = [];
const gateway = http2.createServer();
gateway.on('stream', (stream, headers) => {
  let body = '';
  stream.setEncoding('utf8');
  stream.on('data', (d: string) => (body += d));
  stream.on('end', () => {
    const path = String(headers[':path']);
    seen.push({
      path,
      topic: String(headers['apns-topic']),
      type: String(headers['apns-push-type']),
      body: JSON.parse(body || '{}'),
    });
    const gone = path.endsWith(GONE);
    stream.respond({ ':status': gone ? 410 : 200 });
    stream.end(gone ? JSON.stringify({ reason: 'Unregistered' }) : undefined);
  });
});

let apns: ApnsClient;
const sentTo = () => seen.map((s) => s.path.split('/').pop());

beforeAll(async () => {
  process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8199';
  if (!getApps().length) initializeApp({ projectId: PROJECT });
  db = getFirestore();
  await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const config = apnsConfigFromEnv({
    APNS_KEY_ID: 'TESTKEY123',
    APNS_TEAM_ID: '2CCJX7WC3H',
    APNS_KEY: key,
    APNS_TOPIC: 'tech.knowledgegraph.kgc.preview',
    APNS_ENV: 'production',
  }).config!;
  apns = createApnsClient(config, { origins: { production: origin, sandbox: origin } });
});

afterAll(() => {
  apns?.close();
  gateway.close();
});

async function clear() {
  const res = await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw new Error(`clear failed ${res.status}`);
}

async function person(uid: string, prefs: Record<string, boolean> = {}, tokens: string[] = []) {
  await db.doc(`users/${uid}`).set({ eventId: EVENT_ID, name: `Name ${uid}`, notificationPrefs: prefs });
  for (const [i, t] of tokens.entries()) {
    await db.doc(`users/${uid}/pushTokens/device-${uid}-${i}`).set({
      eventId: EVENT_ID, uid, deviceId: `device-${uid}-${i}`, platform: 'ios', service: 'apns', token: t,
      apnsEnv: 'production', updatedAt: Timestamp.now(),
    });
  }
}

beforeEach(async () => {
  await clear();
  seen.length = 0;
});

describe('announcements', () => {
  it('reach every opted-in device once, prune a dead one, and are logged', async () => {
    await person('a', {}, [tok('a')]);
    await person('b', { announcements: false }, [tok('b')]);
    await person('c', { messages: false }, [tok('c'), GONE]);
    // Another event's token, and a junk one, are never sent to.
    await db.doc('users/x/pushTokens/device-x').set({
      eventId: 'other', uid: 'x', deviceId: 'device-x', platform: 'ios', service: 'apns', token: tok('d'),
      updatedAt: Timestamp.now(),
    });

    const r = await sendPush(db, {
      eventId: EVENT_ID,
      kind: 'announcement',
      refId: 'ann1',
      audience: 'everyone',
      message: { category: 'announcements', title: 'Lunch moved', body: 'Lunch is on 4 today.', href: '/community/announcements' },
      apns,
    });

    expect(sentTo().sort()).toEqual([tok('a'), tok('c'), GONE].sort());
    expect(r).toMatchObject({ configured: true, users: 3, optedOut: 1, devices: 3, sent: 2, pruned: 1 });
    expect((await db.doc('users/c/pushTokens/device-c-1').get()).exists).toBe(false);
    expect((await db.doc('users/c/pushTokens/device-c-0').get()).exists).toBe(true);
    const log = (await db.doc(`${COLLECTIONS.pushLog}/${r.logId}`).get()).data()!;
    expect(log).toMatchObject({ kind: 'announcement', refId: 'ann1', sent: 2, pruned: 1, optedOut: 1, configured: true });
    expect(seen[0].body.aps.alert.title).toBe('Lunch moved');
    expect(seen[0].body.body.href).toBe('/community/announcements');
  });

  it('with no key configured sends nothing, still works out the audience, and says so', async () => {
    await person('a', {}, [tok('a')]);
    const r = await sendPush(db, {
      eventId: EVENT_ID,
      kind: 'announcement',
      refId: 'ann2',
      audience: 'everyone',
      message: { category: 'announcements', title: 'T', body: 'B', href: '/community/announcements' },
      env: {},
    });
    expect(seen).toHaveLength(0);
    expect(r).toMatchObject({ configured: false, devices: 1, sent: 0 });
    expect(r.detail).toMatch(/not sent: no APNs key is configured/i);
    expect((await db.doc(`${COLLECTIONS.pushLog}/${r.logId}`).get()).data()).toMatchObject({ configured: false });
  });

  it('sends a token registered by two accounts once, to the newest', async () => {
    await person('old', {}, []);
    await person('new', {}, []);
    const shared = tok('e');
    await db.doc('users/old/pushTokens/d1aaaaaaaa').set({
      eventId: EVENT_ID, uid: 'old', deviceId: 'd1aaaaaaaa', platform: 'ios', service: 'apns', token: shared,
      updatedAt: Timestamp.fromMillis(1000),
    });
    await db.doc('users/new/pushTokens/d2aaaaaaaa').set({
      eventId: EVENT_ID, uid: 'new', deviceId: 'd2aaaaaaaa', platform: 'ios', service: 'apns', token: shared,
      updatedAt: Timestamp.fromMillis(2000),
    });
    const a = await audienceForEveryone(db, 'announcements', EVENT_ID);
    expect(a.targets.map((t) => t.data.uid)).toEqual(['new']);
  });
});

describe('direct messages', () => {
  async function thread(id: string, participants: string[], sender: string, sentAt = Timestamp.now()) {
    await db.doc(`threads/${id}`).set({ eventId: EVENT_ID, participantIds: participants, unread: {} });
    await db.doc(`threads/${id}/messages/m1`).set({ senderId: sender, body: 'Coffee at 3 by the registration desk?', sentAt });
  }

  it('pushes to the other participant, once, with the sender name and a link to the thread', async () => {
    await person('alice', {}, [tok('a')]);
    await person('bob', {}, [tok('b')]);
    await thread('alice_bob', ['alice', 'bob'], 'alice');

    const r = await messagePush(db, { eventId: EVENT_ID, callerUid: 'alice', threadId: 'alice_bob', messageId: 'm1', apns });
    expect(r.ok).toBe(true);
    expect(sentTo()).toEqual([tok('b')]);
    expect(seen[0].body.aps.alert).toEqual({ title: 'Name alice', body: 'Coffee at 3 by the registration desk?' });
    expect(seen[0].body.body.href).toBe('/messages/alice_bob');

    // The same ping again (a retry) is not a second notification.
    await messagePush(db, { eventId: EVENT_ID, callerUid: 'alice', threadId: 'alice_bob', messageId: 'm1', apns });
    expect(seen).toHaveLength(1);
  });

  it('refuses a caller outside the thread, and a message somebody else wrote', async () => {
    await person('alice', {}, [tok('a')]);
    await person('bob', {}, [tok('b')]);
    await person('mallory', {}, [tok('c')]);
    await thread('alice_bob', ['alice', 'bob'], 'alice');
    expect(await messagePush(db, { eventId: EVENT_ID, callerUid: 'mallory', threadId: 'alice_bob', messageId: 'm1', apns }))
      .toMatchObject({ ok: false, status: 403 });
    // Bob is in the thread but did not write m1: he cannot push "alice said" to himself or anyone.
    expect(await messagePush(db, { eventId: EVENT_ID, callerUid: 'bob', threadId: 'alice_bob', messageId: 'm1', apns }))
      .toMatchObject({ ok: false, status: 403 });
    expect(await messagePush(db, { eventId: EVENT_ID, callerUid: 'alice', threadId: '../x', messageId: 'm1', apns }))
      .toMatchObject({ ok: false, status: 400 });
    expect(await messagePush(db, { eventId: EVENT_ID, callerUid: 'alice', threadId: 'alice_bob', messageId: 'nope', apns }))
      .toMatchObject({ ok: false, status: 404 });
    expect(seen).toHaveLength(0);
  });

  it('sends nothing for an old message, to someone who blocked the sender, or who turned messages off', async () => {
    await person('alice', {}, [tok('a')]);
    await person('bob', {}, [tok('b')]);
    await person('carol', { messages: false }, [tok('c')]);
    await thread('old', ['alice', 'bob'], 'alice', Timestamp.fromMillis(Date.now() - 60 * 60_000));
    await messagePush(db, { eventId: EVENT_ID, callerUid: 'alice', threadId: 'old', messageId: 'm1', apns });

    await thread('alice_bob', ['alice', 'bob'], 'alice');
    await db.doc('users/bob/blocks/alice').set({ blockedUid: 'alice', createdAt: Timestamp.now() });
    await messagePush(db, { eventId: EVENT_ID, callerUid: 'alice', threadId: 'alice_bob', messageId: 'm1', apns });

    await thread('alice_carol', ['alice', 'carol'], 'alice');
    await messagePush(db, { eventId: EVENT_ID, callerUid: 'alice', threadId: 'alice_carol', messageId: 'm1', apns });
    expect(seen).toHaveLength(0);
  });

  it('caps one sender at 30 pushes in ten minutes', async () => {
    await person('alice', {}, [tok('a')]);
    await person('bob', {}, [tok('b')]);
    await db.doc('threads/alice_bob').set({ eventId: EVENT_ID, participantIds: ['alice', 'bob'], unread: {} });
    let last: Awaited<ReturnType<typeof messagePush>> | null = null;
    for (let i = 0; i <= MAX_PER_WINDOW; i++) {
      await db.doc(`threads/alice_bob/messages/m${i}`).set({ senderId: 'alice', body: `hi ${i}`, sentAt: Timestamp.now() });
      last = await messagePush(db, { eventId: EVENT_ID, callerUid: 'alice', threadId: 'alice_bob', messageId: `m${i}`, apns });
    }
    expect(last).toMatchObject({ ok: false, status: 429 });
    expect(seen).toHaveLength(MAX_PER_WINDOW);
  });
});

describe('agenda changes', () => {
  // A getter: `apns` is only made in beforeAll.
  const b = () => ({ eventId: EVENT_ID, title: 'Keynote', changed: ['room'], cancelled: false, roomName: 'Hall B', apns });

  it('reach savers who left schedule changes on, and coalesce a repeat', async () => {
    await person('a', {}, [tok('a')]);
    await person('b', { sessionReminders: false }, [tok('b')]);
    const r = await agendaChangePush(db, { ...b(), sessionId: 's1', saverUids: ['a', 'b'] });
    expect(r.decision).toBe('send');
    expect(sentTo()).toEqual([tok('a')]);
    expect(seen[0].body.aps.alert.body).toBe('Keynote is now in Hall B.');
    expect(seen[0].body.body.href).toBe('/agenda/s1');

    const again = await agendaChangePush(db, { ...b(), sessionId: 's1', saverUids: ['a', 'b'] });
    expect(again.decision).toBe('coalesced');
    const timeToo = await agendaChangePush(db, { ...b(), sessionId: 's1', changed: ['time'], saverUids: ['a'] });
    expect(timeToo.decision).toBe('send');
    expect(seen).toHaveLength(2);
  });

  it('holds back a bulk edit past the breaker', async () => {
    await person('a', {}, [tok('a')]);
    const decisions: string[] = [];
    for (let i = 0; i <= FANOUT_MAX_SESSIONS; i++) {
      decisions.push((await agendaChangePush(db, { ...b(), sessionId: `bulk${i}`, saverUids: ['a'] })).decision);
    }
    expect(decisions.filter((d) => d === 'send')).toHaveLength(FANOUT_MAX_SESSIONS);
    expect(decisions.at(-1)).toBe('suppressed');
    expect(seen).toHaveLength(FANOUT_MAX_SESSIONS);
  });

  it('pushes a rebuilt Live Activity to a saver who has one running', async () => {
    const now = Date.now();
    await person('a', {}, []);
    await db.doc('users/a/pushTokens/device-a-0').set({
      eventId: EVENT_ID, uid: 'a', deviceId: 'device-a-0', platform: 'ios', service: 'apns', token: tok('a'),
      liveActivityToken: tok('f'), updatedAt: Timestamp.now(),
    });
    const tz = 'America/New_York';
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
    await db.doc('sessions/s1').set({
      eventId: EVENT_ID, title: 'Keynote', status: 'published', day, timeZone: tz, roomName: 'Hall B',
      startsAt: Timestamp.fromMillis(now - 10 * 60_000), endsAt: Timestamp.fromMillis(now + 50 * 60_000),
    });
    await db.doc('users/a/savedSessions/s1').set({ sessionId: 's1', remind: true });

    const r = await agendaChangePush(db, { ...b(), sessionId: 's1', saverUids: ['a'], now: () => new Date(now) });
    expect(r.liveActivities).toBe(1);
    const la = seen.find((s) => s.type === 'liveactivity')!;
    expect(la.path.endsWith(tok('f'))).toBe(true);
    expect(la.topic).toBe('tech.knowledgegraph.kgc.preview.push-type.liveactivity');
    expect(la.body.aps.event).toBe('update');
    expect(la.body.aps['content-state'].phase).toMatchObject({ kind: 'now', sessionId: 's1', room: 'Hall B' });
  });
});
