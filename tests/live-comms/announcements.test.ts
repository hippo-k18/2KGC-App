/**
 * Targeted, scheduled and emailed announcements (T569) against the emulator.
 *
 * Mail is captured to files (`EMAIL_CAPTURE_DIR`, no API key), which `send()`
 * logs as `sent` in `emailLog`. Push is the real dashboard hook, which on the
 * emulator reports "not sent", or a spy where the test needs to see the call.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../apps/organizer/node_modules/next/cache.js', () => ({ revalidatePath: () => {} }));

import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, type AnnouncementQueueDoc } from '@kgc/shared';
import { db as dashDb } from '@/lib/firestore';
import {
  deleteDraft,
  lastAnnouncementEmailRun,
  lastSentAtMs,
  listQueue,
  resolveRecipients,
  runDueAnnouncements,
  saveDraft,
  scheduleDraft,
  sendNow,
  unschedule,
  type PushFn,
} from '@/lib/announcement-delivery';
import { announcementCampaignId } from '@/lib/announcement-core';

let db: Firestore;
const ACTOR = 'organizer@example.com';

async function wipe() {
  for (const c of [
    COLLECTIONS.users,
    COLLECTIONS.registrations,
    COLLECTIONS.directory,
    COLLECTIONS.announcements,
    COLLECTIONS.announcementQueue,
    COLLECTIONS.emailLog,
    COLLECTIONS.sendJobs,
    COLLECTIONS.sendLocks,
  ]) {
    await db.recursiveDelete(db.collection(c));
  }
}

/**
 * ada: VIP, in the app. bo: Main, in the app. cy: VIP, never opened the app.
 * dee: VIP, cancelled, in the app. eve: an app account with no ticket.
 */
async function seed() {
  const user = (uid: string, email: string) =>
    db.collection(COLLECTIONS.users).doc(uid).set({
      eventId: EVENT_ID, email, name: uid, roles: ['attendee'], onboarded: true,
      visibleInDirectory: true, messagingEnabled: true, interests: [],
    });
  const reg = (id: string, email: string, ticketType: string, extra: Record<string, unknown> = {}) =>
    db.collection(COLLECTIONS.registrations).doc(id).set({
      eventId: EVENT_ID, email, name: id.slice(4), ticketType, status: 'active', ...extra,
    });
  await Promise.all([
    user('ada', 'ada@example.com'),
    user('bo', 'bo@example.com'),
    user('dee', 'dee@example.com'),
    user('eve', 'eve@example.com'),
    reg('reg_ada', 'ada@example.com', 'VIP'),
    reg('reg_bo', 'bo@example.com', 'Main'),
    reg('reg_cy', 'cy@example.com', 'VIP'),
    reg('reg_dee', 'dee@example.com', 'VIP', { status: 'cancelled' }),
  ]);
}

const notice = (uid: string, id: string) =>
  db.collection(COLLECTIONS.users).doc(uid).collection(SUBCOLLECTIONS.notifications).doc(`ann_${id}`).get();

const queued = async (id: string) =>
  (await db.collection(COLLECTIONS.announcementQueue).doc(id).get()).data() as AnnouncementQueueDoc;

const draft = (over: Partial<Parameters<typeof saveDraft>[1]> = {}) =>
  saveDraft(db, {
    title: 'VIP lunch moved',
    body: 'Now in Room 2.',
    audience: { kind: 'tickets', ticketTypes: ['VIP'] },
    audienceLabel: 'Ticket: VIP',
    push: false,
    email: 'none',
    actor: ACTOR,
    ...over,
  }).then((r) => {
    if (!r.ok) throw new Error(r.error);
    return r.id;
  });

beforeAll(() => {
  db = dashDb() as unknown as Firestore;
});

beforeEach(async () => {
  delete process.env.RESEND_API_KEY;
  process.env.EMAIL_CAPTURE_DIR = mkdtempSync(path.join(tmpdir(), 'kgc-t569-'));
  await wipe();
  await seed();
});

afterAll(() => {
  delete process.env.EMAIL_CAPTURE_DIR;
});

describe('resolving an audience', () => {
  it('counts the app and the email lists the way the send will', async () => {
    const vip = await resolveRecipients(db, { kind: 'tickets', ticketTypes: ['VIP'] }, 'all');
    expect(vip.appUids).toEqual(['ada']);
    expect(vip.emails.map((e) => e.email).sort()).toEqual(['ada@example.com', 'cy@example.com']);

    const noApp = await resolveRecipients(db, { kind: 'tickets', ticketTypes: ['VIP'] }, 'no-app');
    expect(noApp.emails.map((e) => e.email)).toEqual(['cy@example.com']);

    const everyone = await resolveRecipients(db, { kind: 'everyone' }, 'none');
    expect(everyone.appUids.sort()).toEqual(['ada', 'bo', 'dee', 'eve']);
  });
});

describe('a targeted send', () => {
  it('reaches only the group, in each one’s own notices, and not the public wall', async () => {
    const id = await draft();
    const r = await sendNow(db, id, ACTOR);
    expect(r.ok).toBe(true);

    expect((await notice('ada', id)).data()).toMatchObject({
      type: 'announcement', title: 'VIP lunch moved', body: 'Now in Room 2.', read: false,
      href: '/community/announcements',
    });
    for (const outsider of ['bo', 'dee', 'eve']) expect((await notice(outsider, id)).exists).toBe(false);
    expect((await db.collection(COLLECTIONS.announcements).get()).size).toBe(0);

    const doc = await queued(id);
    expect(doc).toMatchObject({ status: 'sent', recipients: { app: 1 }, delivered: { inApp: true }, attempts: 1 });
    expect(doc.sentAt).toBeDefined();
  });

  it('reports a targeted push as not sent through the hook, and still delivers in the app', async () => {
    const id = await draft({ push: true });
    const r = await sendNow(db, id, ACTOR);
    expect(r.ok && r.doc.pushNote).toMatch(/not sent/i);
    expect((await notice('ada', id)).exists).toBe(true);
  });

  it('hands the push hook the group’s uids, and everyone for an event-wide send', async () => {
    const calls: Parameters<PushFn>[0][] = [];
    const push: PushFn = async (args) => {
      calls.push(args);
      return { wired: true, detail: 'ok' };
    };
    const targeted = await draft({ push: true });
    await sendNow(db, targeted, ACTOR, { push });
    const wide = await draft({ push: true, audience: { kind: 'everyone' }, audienceLabel: 'Everyone in the app' });
    await sendNow(db, wide, ACTOR, { push });
    expect(calls[0]).toMatchObject({ announcementId: targeted, uids: ['ada'] });
    expect(calls[1]).toMatchObject({ announcementId: wide });
    expect(calls[1].uids).toBeUndefined();
  });

  it('emails the group once, and a second send of the same announcement is refused', async () => {
    const id = await draft({ email: 'all' });
    const r = await sendNow(db, id, ACTOR);
    expect(r.ok).toBe(true);
    await lastAnnouncementEmailRun();

    const log = await db.collection(COLLECTIONS.emailLog).where('campaignId', '==', announcementCampaignId(id)).get();
    expect(log.docs.map((d) => d.get('to')).sort()).toEqual(['ada@example.com', 'cy@example.com']);
    expect(log.docs.every((d) => d.get('status') === 'sent')).toBe(true);
    expect(await queued(id)).toMatchObject({ recipients: { app: 1, email: 2 }, emailCampaignId: announcementCampaignId(id) });

    const again = await sendNow(db, id, ACTOR);
    expect(again.ok).toBe(false);
    const after = await db.collection(COLLECTIONS.emailLog).where('campaignId', '==', announcementCampaignId(id)).get();
    expect(after.size).toBe(2);
  });

  it('says so instead of emailing when no provider is configured', async () => {
    delete process.env.EMAIL_CAPTURE_DIR;
    const id = await draft({ email: 'all' });
    const r = await sendNow(db, id, ACTOR);
    expect(r.ok && r.doc.emailNote).toMatch(/no email provider/);
    expect((await db.collection(COLLECTIONS.emailLog).get()).size).toBe(0);
  });
});

describe('an event-wide send', () => {
  it('writes the public announcement under the same id', async () => {
    const id = await draft({ audience: { kind: 'everyone' }, audienceLabel: 'Everyone in the app' });
    await sendNow(db, id, ACTOR);
    const wall = await db.collection(COLLECTIONS.announcements).doc(id).get();
    expect(wall.data()).toMatchObject({ eventId: EVENT_ID, title: 'VIP lunch moved', authorId: ACTOR, push: false });
    expect((await notice('ada', id)).exists).toBe(false);
    expect(await lastSentAtMs(db)).toBe(wall.get('createdAt').toMillis());
  });
});

describe('drafts and schedules', () => {
  it('edits a draft in place, and refuses editing a scheduled or sent one', async () => {
    const id = await draft();
    const edited = await saveDraft(db, {
      id, title: 'Edited', body: 'b', audience: { kind: 'everyone' }, audienceLabel: 'Everyone in the app',
      push: false, email: 'none', actor: ACTOR,
    });
    expect(edited).toEqual({ ok: true, id });
    expect((await queued(id)).title).toBe('Edited');

    await scheduleDraft(db, id, new Date(Date.now() + 3_600_000), ACTOR);
    const refused = await saveDraft(db, {
      id, title: 'Again', body: 'b', audience: { kind: 'everyone' }, audienceLabel: 'x',
      push: false, email: 'none', actor: ACTOR,
    });
    expect(refused.ok).toBe(false);
    expect(await deleteDraft(db, id)).toMatchObject({ ok: false });

    expect(await unschedule(db, id, ACTOR)).toEqual({ ok: true });
    expect(await queued(id)).toMatchObject({ status: 'draft', sendAt: null });
    expect(await deleteDraft(db, id)).toEqual({ ok: true });
    expect((await listQueue(db)).length).toBe(0);
  });

  it('the timer sends what is due and nothing early, exactly once', async () => {
    const now = Date.now();
    const due = await draft();
    const later = await draft({ title: 'Later' });
    await scheduleDraft(db, due, new Date(now - 1000), ACTOR);
    await scheduleDraft(db, later, new Date(now + 3_600_000), ACTOR);

    expect(await runDueAnnouncements(db, { now })).toEqual({ sent: 1, retried: 0, failed: 0, errors: 0 });
    expect((await queued(due)).status).toBe('sent');
    expect((await queued(later)).status).toBe('scheduled');
    expect((await notice('ada', due)).exists).toBe(true);

    // A second run, or one overlapping it, finds nothing to send.
    expect(await runDueAnnouncements(db, { now })).toEqual({ sent: 0, retried: 0, failed: 0, errors: 0 });
    // Nor can the button send it now.
    expect((await sendNow(db, due, ACTOR)).ok).toBe(false);
  });

  it('two timer runs racing send a scheduled announcement once', async () => {
    const id = await draft({ email: 'all' });
    await scheduleDraft(db, id, new Date(Date.now() - 1000), ACTOR);
    const [a, b] = await Promise.all([runDueAnnouncements(db), runDueAnnouncements(db)]);
    expect(a.sent + b.sent).toBe(1);
    await lastAnnouncementEmailRun();
    const log = await db.collection(COLLECTIONS.emailLog).where('campaignId', '==', announcementCampaignId(id)).get();
    expect(log.size).toBe(2);
    expect((await queued(id)).attempts).toBe(1);
  });

  it('retries a send a restart interrupted, repeating no finished step', async () => {
    const id = await draft({ push: true });
    const pushes: string[] = [];
    const push: PushFn = async (args) => {
      pushes.push(args.announcementId);
      return { wired: true, detail: 'ok' };
    };
    // Interrupted after the in-app step and the push: claimed long ago, still `sending`.
    await db.collection(COLLECTIONS.announcementQueue).doc(id).update({
      status: 'sending', claimedAt: new Date(Date.now() - 10 * 60_000), attempts: 1,
      delivered: { inApp: true, push: true },
    });
    const r = await runDueAnnouncements(db, { push });
    expect(r.retried).toBe(1);
    expect(pushes).toEqual([]);
    // In-app was recorded as done, so it was not written again.
    expect((await notice('ada', id)).exists).toBe(false);
    expect(await queued(id)).toMatchObject({ status: 'sent', attempts: 2 });
  });

  it('leaves a fresh claim alone, and gives up after three attempts', async () => {
    const fresh = await draft();
    const stuck = await draft({ title: 'Stuck' });
    await db.collection(COLLECTIONS.announcementQueue).doc(fresh).update({
      status: 'sending', claimedAt: new Date(), attempts: 1,
    });
    await db.collection(COLLECTIONS.announcementQueue).doc(stuck).update({
      status: 'sending', claimedAt: new Date(Date.now() - 10 * 60_000), attempts: 3,
    });
    expect(await runDueAnnouncements(db)).toEqual({ sent: 0, retried: 0, failed: 1, errors: 0 });
    expect((await queued(fresh)).status).toBe('sending');
    expect(await queued(stuck)).toMatchObject({ status: 'failed' });
    // A failed send can be edited and sent again from the button.
    expect((await sendNow(db, stuck, ACTOR)).ok).toBe(true);
  });

  it('ignores another event’s queue', async () => {
    const id = await draft();
    await db.collection(COLLECTIONS.announcementQueue).doc(id).update({
      eventId: 'another-event', status: 'scheduled', sendAt: new Date(Date.now() - 1000),
    });
    expect((await runDueAnnouncements(db)).sent).toBe(0);
  });
});
