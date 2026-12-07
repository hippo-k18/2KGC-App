/**
 * The T525 must-fix: a Sponsor manager could run every messaging action
 * because Message Sponsors imported the shared actions module. Each action
 * now checks its own role. These call the real actions on the emulator with a
 * signed-in Sponsor manager, and with the older `sponsors` role, and check
 * that nothing was written.
 *
 *   npm run test:sponsors
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const who: { email: string; roles: string[] } = { email: 'poyao@kgc.test', roles: ['sponsorManager'] };

vi.mock('@/lib/auth', () => ({
  requireAccess: async () => ({ ...who, cfpScopes: [] }),
  requireOrganizer: async () => who.email,
  currentAccess: async () => ({ ...who, cfpScopes: [] }),
  reauthenticate: async () => true,
  requirePassphrase: () => false,
}));
vi.mock('../../apps/organizer/node_modules/next/cache.js', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock('../../apps/organizer/node_modules/next/navigation.js', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { COLLECTIONS, EVENT_ID } from '@kgc/shared';
import { db } from '@/lib/firestore';
import { DESK_UID, deskThreadIdFor } from '@/lib/messaging';
import { NOT_YOURS } from '@/lib/messaging-access';
import {
  markDeskThreadReadAction,
  sendBulkMessageAction,
  sendDeskMessageAction,
} from '@/app/(dash)/messaging/actions';
import { sendSponsorMessageAction } from '@/app/(dash)/content/sponsor-center/message-sponsors/actions';
import { readSendJobAction } from '@/app/(dash)/send-job-actions';

const organizerRequire = createRequire(path.resolve(import.meta.dirname, '../../apps/organizer/package.json'));
const { Timestamp } = organizerRequire('firebase-admin/firestore') as typeof import('firebase-admin/firestore');

const ATTENDEE = 'guard_attendee_1';
const THREAD = deskThreadIdFor(ATTENDEE);
const SPEAKER_JOB = `camp_${'a'.repeat(32)}`;
const SPONSOR_JOB = `camp_${'b'.repeat(32)}`;

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

const bulk = (audience: string, extra: Record<string, string> = {}) =>
  form({
    audience,
    segment: 'all',
    subject: 'Your slides are due',
    body: 'Please send your slides by Friday.',
    testOnly: 'on',
    testAddress: 'someone@example.com',
    ...extra,
  });

async function job(id: string, audience: string) {
  const now = Timestamp.now();
  await db().collection(COLLECTIONS.sendJobs).doc(id).set({
    eventId: EVENT_ID, campaignId: id, kind: 'message', audience, label: audience, subject: `To ${audience}`,
    actor: 'owner@kgc.test', status: 'done', total: 5, alreadySent: 0, sent: 5, failed: 0,
    issuedAt: Date.now(), startedAt: now, heartbeatAt: now, finishedAt: now,
  });
}

beforeAll(() => {
  delete process.env.RESEND_API_KEY;
});

beforeEach(async () => {
  const store = db();
  await store.collection(COLLECTIONS.users).doc(ATTENDEE).set({ name: 'Devesh Guard', messagingEnabled: true, eventId: EVENT_ID });
  await store.collection(COLLECTIONS.threads).doc(THREAD).delete();
  await job(SPEAKER_JOB, 'speakers');
  await job(SPONSOR_JOB, 'sponsors');
});

for (const roles of [['sponsorManager'], ['sponsors']]) {
  describe(`signed in as ${roles[0]}`, () => {
    beforeEach(() => {
      who.roles = roles;
    });

    it('cannot write to an attendee as the conference desk, and learns no name', async () => {
      const res = await sendDeskMessageAction({}, form({ recipientUid: ATTENDEE, body: 'Hello from the desk' }));
      expect(res.ok).toBeFalsy();
      expect(res.error).toMatch(/cannot write as the conference desk/);
      expect(JSON.stringify(res)).not.toMatch(/Devesh/);
      expect((await db().collection(COLLECTIONS.threads).doc(THREAD).get()).exists).toBe(false);
    });

    it('cannot clear the desk unread count on a thread', async () => {
      await db().collection(COLLECTIONS.threads).doc(THREAD).set({
        eventId: EVENT_ID, participantIds: [DESK_UID, ATTENDEE].sort(), unread: { [DESK_UID]: 3, [ATTENDEE]: 0 },
      });
      await markDeskThreadReadAction(THREAD);
      expect((await db().collection(COLLECTIONS.threads).doc(THREAD).get()).get(`unread.${DESK_UID}`)).toBe(3);
    });

    it('cannot send to speakers, as a test send or for real', async () => {
      expect((await sendBulkMessageAction({}, bulk('speakers'))).error).toBe(NOT_YOURS);
      expect((await sendBulkMessageAction({}, bulk('speakers', { testOnly: '' }))).error).toBe(NOT_YOURS);
    });

    it('cannot read the progress of a speaker mailing', async () => {
      expect(await readSendJobAction(SPEAKER_JOB)).toBeNull();
    });

    it('the sponsors-only action sends to sponsors whatever the form says', async () => {
      // Past the role check, it stops at the missing email provider, so nothing leaves.
      const res = await sendSponsorMessageAction({}, bulk('speakers'));
      expect(res.error).not.toBe(NOT_YOURS);
      expect(res.error).toMatch(/No email provider/);
      expect((await readSendJobAction(SPONSOR_JOB))?.subject).toBe('To sponsors');
    });
  });
}

describe('the Sponsor manager and exhibitors', () => {
  it('cannot send to exhibitors, though the older sponsors role can', async () => {
    who.roles = ['sponsorManager'];
    expect((await sendBulkMessageAction({}, bulk('exhibitors'))).error).toBe(NOT_YOURS);
    who.roles = ['sponsors'];
    expect((await sendBulkMessageAction({}, bulk('exhibitors'))).error).toMatch(/No email provider/);
  });
});

describe('the owner is unchanged', () => {
  it('still writes as the desk and reads any progress', async () => {
    who.roles = ['owner'];
    const res = await sendDeskMessageAction({}, form({ recipientUid: ATTENDEE, body: 'Hello from the desk' }));
    expect(res.ok).toBe(true);
    expect(await readSendJobAction(SPEAKER_JOB)).not.toBeNull();
  });
});
