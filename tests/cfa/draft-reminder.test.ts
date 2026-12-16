/**
 * The reminder to finish a draft (T599), against a real Firestore emulator.
 *
 * The call closes 15 January 2027 in New York with reminders 14, 7 and 3 days
 * before, and the clock is pinned to 9 January, so the reminder due is the
 * 7-day one on 8 January. Email goes to `EMAIL_CAPTURE_DIR`.
 *
 * Run with: npm run test:cfa
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, SUBMISSION_IDENTITY_DOC } from '@kgc/shared';
import { db } from '@/lib/firestore';
import { listContactMessages } from '@/lib/cfp';
import { REMINDER_CHANGED, previewDraftReminder, sendDraftReminder } from '@/lib/cfp-reminder';

const CALL = 'draft-call';
const CHAIR = 'chair@kgc.test';
const DATE = '2027-01-08';
const NOW = Date.parse('2027-01-09T15:00:00Z');
let captureDir = '';

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('FIRESTORE_EMULATOR_HOST is not set. Use: npm run test:cfa');
  }
  if (process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY must not be set for this suite.');
  captureDir = mkdtempSync(path.join(tmpdir(), 'kgc-t599-'));
  process.env.EMAIL_CAPTURE_DIR = captureDir;
  process.env.CONSOLE_SESSION_SECRET = 'test-secret-t599-0123456789abcdef';
  process.env.BROADCAST_MAX_PER_SECOND = '1000';
});

afterAll(() => {
  delete process.env.EMAIL_CAPTURE_DIR;
  rmSync(captureDir, { recursive: true, force: true });
});

const captured = () =>
  readdirSync(captureDir).map(
    (f) => JSON.parse(readFileSync(path.join(captureDir, f), 'utf8')) as { to: string; subject: string; text: string; template: string },
  );

async function wipe() {
  await db().recursiveDelete(db().collection(COLLECTIONS.submissions));
  for (const name of [COLLECTIONS.calls, COLLECTIONS.auditLog, COLLECTIONS.emailLog, COLLECTIONS.rateLimits]) {
    const snap = await db().collection(name).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
  for (const f of readdirSync(captureDir)) rmSync(path.join(captureDir, f));
}

async function addSubmission(id: string, status: string, email?: string) {
  const now = new Date(NOW);
  const ref = db().collection(COLLECTIONS.submissions).doc(id);
  await ref.set({
    eventId: EVENT_ID,
    callId: CALL,
    title: `Talk ${id}`,
    abstract: '',
    answers: {},
    formVersion: 1,
    status,
    ...(status === 'draft' ? {} : { submittedAt: now }),
    reviewsAssigned: 0,
    reviewsSubmitted: 0,
    createdAt: now,
    updatedAt: now,
  });
  if (email) {
    await ref
      .collection(SUBCOLLECTIONS.identity)
      .doc(SUBMISSION_IDENTITY_DOC)
      .set({ eventId: EVENT_ID, submissionId: id, callId: CALL, name: `Author ${id}`, email, coAuthors: [] });
  }
}

beforeEach(async () => {
  await wipe();
  const now = new Date(NOW);
  await db()
    .collection(COLLECTIONS.calls)
    .doc(CALL)
    .set({
      eventId: EVENT_ID,
      title: 'Call for Posters',
      status: 'published',
      timeZone: 'America/New_York',
      opensAtLocal: '2026-10-01T00:00',
      closesAtLocal: '2027-01-15T23:59',
      opensAt: new Date('2026-10-01T04:00:00Z'),
      closesAt: new Date('2027-01-16T04:59:00Z'),
      sessionTypes: ['poster'],
      trackIds: [],
      form: [],
      formVersion: 1,
      priorVersions: [],
      rubric: [],
      reviewsPerSubmission: 2,
      reminderDaysBefore: [14, 7, 3],
      notifyEmails: [],
      createdAt: now,
      updatedAt: now,
    });
  await addSubmission('d1', 'draft', 'd1@authors.test');
  await addSubmission('d2', 'draft', 'D2@Authors.test');
  await addSubmission('d3', 'draft');
  await addSubmission('s1', 'submitted', 's1@authors.test');
  await addSubmission('w1', 'withdrawn', 'w1@authors.test');
});

async function previewThenSend(over: { actor?: string; nowMs?: number } = {}) {
  const input = { callId: CALL, date: DATE, actor: over.actor ?? CHAIR, nowMs: over.nowMs ?? NOW };
  const p = await previewDraftReminder(input);
  if (!p.ok) throw new Error(p.error);
  return { preview: p, send: () => sendDraftReminder({ ...input, digest: p.digest }) };
}

describe('the reminder to finish a draft', () => {
  it('previews exactly the drafts with an address, then sends one email each and keeps a copy', async () => {
    const { preview, send } = await previewThenSend();
    expect(preview.recipients.map((r) => [r.submissionId, r.email, r.already])).toEqual([
      ['d1', 'd1@authors.test', false],
      ['d2', 'd2@authors.test', false],
    ]);
    expect(preview.label).toBe('Friday 8 January 2027');
    expect(preview.sample.subject).toBe('Your submission to Call for Posters is not finished');
    expect(preview.sample.text).toMatch(/still a draft/);
    expect(preview.sample.text).toMatch(/Friday 15 January 2027/);
    expect(preview.sample.text).not.toMatch(/\/submit\/token\//);
    expect(captured()).toHaveLength(0);

    const r = await send();
    expect(r).toMatchObject({ ok: true });
    const sent = captured();
    expect(sent.map((m) => m.to).sort()).toEqual(['d1@authors.test', 'd2@authors.test']);
    for (const m of sent) {
      expect(m.template).toBe('cfp-draft-reminder');
      // Each person gets their own working link.
      expect(m.text).toMatch(/http:\/\/localhost:3200\/submit\/token\/\S+/);
    }
    const copies = await listContactMessages('d1');
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ id: `reminder-${DATE}`, outcome: 'sent', reminder: true, by: CHAIR });
    // No working link is stored.
    expect(copies[0].text).not.toMatch(/\/submit\/token\//);
    expect(await listContactMessages('s1')).toHaveLength(0);

    const audit = await db().collection(COLLECTIONS.auditLog).where('action', '==', 'call.cfpDraftReminder').get();
    expect(audit.size).toBe(1);
    expect(audit.docs[0].get('after')).toMatchObject({ reminderDate: DATE, daysBefore: 7, sent: 2 });
  });

  it('a person with two drafts in the call gets both emails, each under its own Resend key (T604 #2)', async () => {
    await addSubmission('d4', 'draft', 'd1@authors.test');
    const { preview, send } = await previewThenSend();
    expect(preview.recipients.map((r) => r.submissionId).sort()).toEqual(['d1', 'd2', 'd4']);
    expect(await send()).toMatchObject({ ok: true });
    const toD1 = captured().filter((m) => m.to === 'd1@authors.test') as { submissionId?: string; idempotencyKey?: string }[];
    expect(toD1.map((m) => m.submissionId).sort()).toEqual(['d1', 'd4']);
    const keys = toD1.map((m) => m.idempotencyKey);
    expect(keys.every(Boolean)).toBe(true);
    expect(new Set(keys).size).toBe(2);
    for (const id of ['d1', 'd4']) expect((await listContactMessages(id))[0]).toMatchObject({ outcome: 'sent' });
  });

  it('sends once per person per reminder: a second press, or two at once, sends nothing again', async () => {
    const { send } = await previewThenSend();
    const [a, b] = await Promise.all([send(), send()]);
    expect(a.ok && b.ok).toBe(true);
    expect(captured()).toHaveLength(2);
    const again = await send();
    expect(again.ok && again.message).toMatch(/already had this reminder/);
    // A new preview shows them as already reminded, and a new draft gets it alone.
    await addSubmission('d4', 'draft', 'd4@authors.test');
    const next = await previewThenSend();
    expect(next.preview.recipients.filter((r) => !r.already).map((r) => r.submissionId)).toEqual(['d4']);
    const r = await next.send();
    expect(r.ok && r.message).toMatch(/Reminder sent to 1 person.*2 people already had this reminder/);
    expect(captured().map((m) => m.to).sort()).toEqual(['d1@authors.test', 'd2@authors.test', 'd4@authors.test']);
  });

  it('refuses when the list changed since the preview, even at the same size', async () => {
    const { send } = await previewThenSend();
    // d1 submits and d4 starts a draft: still two, not the same two.
    await db().collection(COLLECTIONS.submissions).doc('d1').update({ status: 'submitted', submittedAt: new Date(NOW) });
    await addSubmission('d4', 'draft', 'd4@authors.test');
    expect(await send()).toEqual({ ok: false, error: REMINDER_CHANGED });
    expect(captured()).toHaveLength(0);
  });

  it('refuses when the email changed since the preview', async () => {
    const { send } = await previewThenSend();
    await db().collection(COLLECTIONS.calls).doc(CALL).update({ title: 'Call for Posters 2027' });
    expect(await send()).toEqual({ ok: false, error: REMINDER_CHANGED });
    expect(captured()).toHaveLength(0);
  });

  it('refuses a send with no preview, a made-up digest, or another sender’s digest', async () => {
    const base = { callId: CALL, date: DATE, actor: CHAIR, nowMs: NOW };
    expect(await sendDraftReminder({ ...base, digest: '' })).toEqual({ ok: false, error: REMINDER_CHANGED });
    expect(await sendDraftReminder({ ...base, digest: 'f'.repeat(64) })).toEqual({ ok: false, error: REMINDER_CHANGED });
    const { preview } = await previewThenSend();
    expect(await sendDraftReminder({ ...base, actor: 'other@kgc.test', digest: preview.digest })).toEqual({
      ok: false,
      error: REMINDER_CHANGED,
    });
    expect(captured()).toHaveLength(0);
  });

  it('sends only the reminder due now, and only while the call is open', async () => {
    const wrong = await previewDraftReminder({ callId: CALL, date: '2027-01-01', actor: CHAIR, nowMs: NOW });
    expect(wrong.ok).toBe(false);
    const early = await previewDraftReminder({ callId: CALL, date: DATE, actor: CHAIR, nowMs: Date.parse('2027-01-07T15:00:00Z') });
    expect(early.ok).toBe(false);
    const closed = await previewDraftReminder({ callId: CALL, date: '2027-01-12', actor: CHAIR, nowMs: Date.parse('2027-01-17T15:00:00Z') });
    expect(!closed.ok && closed.error).toMatch(/not open/);
  });

  it('allows a sender 3 sends in 10 minutes, and a press with nobody left is not counted', async () => {
    const t0 = NOW;
    for (let i = 0; i < 3; i++) {
      if (i > 0) await addSubmission(`n${i}`, 'draft', `n${i}@authors.test`);
      const { send } = await previewThenSend({ nowMs: t0 + i * 1000 });
      expect((await send()).ok, `send ${i}`).toBe(true);
    }
    // Nobody left: not refused, not counted.
    const repeat = await previewThenSend({ nowMs: t0 + 3000 });
    expect((await repeat.send()).ok).toBe(true);
    await addSubmission('n3', 'draft', 'n3@authors.test');
    const fourth = await previewThenSend({ nowMs: t0 + 4000 });
    const refused = await fourth.send();
    expect(!refused.ok && refused.error).toMatch(/already sent a reminder 3 times in the last 10 minutes\. Nothing was sent\./);
    expect(captured().map((m) => m.to)).not.toContain('n3@authors.test');
    // Another sender has their own count.
    const other = await previewThenSend({ actor: 'organizer@kgc.test', nowMs: t0 + 5000 });
    expect((await other.send()).ok).toBe(true);
    expect(captured().map((m) => m.to)).toContain('n3@authors.test');
    const limit = await db().collection(COLLECTIONS.rateLimits).get();
    expect(limit.docs.map((d) => d.id).every((id) => id.startsWith('cfpReminder_'))).toBe(true);
  });
});
