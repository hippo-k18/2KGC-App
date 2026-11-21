/**
 * Track owners by session type, reviewer assignment from a submission, and the
 * email to every speaker of a track (T446), against a real Firestore emulator.
 *
 * The live call does not ask for a track: what its organizers call the
 * tracks are its session types. So an owner of `type:hcls` must see exactly
 * the HCLS submissions, lose one the moment the program chair moves it to
 * another type, and reach only those speakers with a bulk email.
 *
 * Email goes to `EMAIL_CAPTURE_DIR` (the stub `send()` writes files to when
 * no Resend key is set), so what would have been sent can be counted.
 *
 * Run with: npm run test:cfa
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, SUBMISSION_IDENTITY_DOC } from '@kgc/shared';
import { db } from '@/lib/firestore';
import { listCfpSubmissions, listContactMessages } from '@/lib/cfp';
import { submissionsInScope } from '@/lib/cfp-scope';
import { moveSubmissionType } from '@/lib/submissions';
import { assignReviewer, excludeReviewer, unassignReviewer } from '@/lib/reviewers';
import {
  LIST_CHANGED,
  NOT_YOUR_TRACK,
  RATE,
  broadcastAllowed,
  previewSpeakerEmail,
  sendSpeakerEmail,
  speakerRecipients,
} from '@/lib/speaker-email';
import { cfpScope, inCfpScope } from '@/lib/team-core';

const CALL = 'live-like-call';
const CHAIR = 'chair@kgc.test';
const HCLS_OWNER = cfpScope(['trackOwner'], ['type:hcls']);
const TALK_OWNER = cfpScope(['trackOwner'], ['type:talk']);
let captureDir = '';

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('FIRESTORE_EMULATOR_HOST is not set. Use: npm run test:cfa');
  }
  if (process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY must not be set for this suite.');
  captureDir = mkdtempSync(path.join(tmpdir(), 'kgc-t446-'));
  process.env.EMAIL_CAPTURE_DIR = captureDir;
  process.env.CONSOLE_SESSION_SECRET = 'test-secret-t448-0123456789abcdef';
  // The real pace is one mail a second; the suite would take minutes.
  process.env.BROADCAST_MAX_PER_SECOND = '1000';
});

afterAll(() => {
  delete process.env.EMAIL_CAPTURE_DIR;
  rmSync(captureDir, { recursive: true, force: true });
});

const captured = () =>
  readdirSync(captureDir).map((f) => JSON.parse(readFileSync(path.join(captureDir, f), 'utf8')) as { to: string; subject: string });

async function wipe() {
  await db().recursiveDelete(db().collection(COLLECTIONS.submissions));
  for (const name of [COLLECTIONS.calls, COLLECTIONS.reviewers, COLLECTIONS.auditLog, COLLECTIONS.emailLog, COLLECTIONS.rateLimits]) {
    const snap = await db().collection(name).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
  for (const f of readdirSync(captureDir)) rmSync(path.join(captureDir, f));
}

/** id, session type, status, author email. */
const SUBS: [string, string, string, string][] = [
  ['h1', 'hcls', 'accepted', 'h1@authors.test'],
  ['h2', 'hcls', 'accepted', 'h2@authors.test'],
  ['h3', 'hcls', 'submitted', 'h3@authors.test'],
  ['t1', 'talk', 'accepted', 't1@authors.test'],
  ['t2', 'talk', 'submitted', 't2@authors.test'],
  ['p1', 'poster', 'accepted', 'p1@authors.test'],
];

beforeEach(async () => {
  await wipe();
  const now = new Date();
  await db()
    .collection(COLLECTIONS.calls)
    .doc(CALL)
    .set({
      eventId: EVENT_ID,
      title: 'Live-like call',
      status: 'published',
      sessionTypes: ['talk', 'workshop', 'panel', 'hcls', 'poster', 'demo'],
      trackIds: [],
      askTrack: false,
      form: [],
      formVersion: 1,
      priorVersions: [],
      rubric: [],
      reviewsPerSubmission: 2,
      createdAt: now,
      updatedAt: now,
    });
  for (const [id, sessionType, status, email] of SUBS) {
    const ref = db().collection(COLLECTIONS.submissions).doc(id);
    await ref.set({
      eventId: EVENT_ID,
      callId: CALL,
      title: `Talk ${id}`,
      abstract: 'A short abstract.',
      sessionType,
      answers: {},
      formVersion: 1,
      status,
      submittedAt: now,
      reviewsAssigned: 0,
      reviewsSubmitted: 0,
      ...(status === 'accepted' ? { decision: { accept: true, by: CHAIR, at: now, round: 1 } } : {}),
      createdAt: now,
      updatedAt: now,
    });
    await ref
      .collection(SUBCOLLECTIONS.identity)
      .doc(SUBMISSION_IDENTITY_DOC)
      .set({ eventId: EVENT_ID, submissionId: id, callId: CALL, name: `Author ${id}`, email, coAuthors: [] });
  }
  for (const [id, status] of [
    ['rev_on', 'accepted'],
    ['rev_gone', 'removed'],
    ['rev_invited', 'invited'],
  ]) {
    await db().collection(COLLECTIONS.reviewers).doc(id).set({
      eventId: EVENT_ID,
      name: id,
      email: `${id}@reviewers.test`,
      trackIds: [],
      status,
      maxAssignments: 10,
      assignedCount: 0,
      inviteTokenHash: 'x',
      createdAt: now,
      updatedAt: now,
    });
  }
});

describe('an owner of a session type (type:hcls)', () => {
  it('sees exactly the HCLS submissions, on the list and by id', async () => {
    const rows = await listCfpSubmissions(CALL);
    expect(rows.filter((r) => inCfpScope(HCLS_OWNER, r)).map((r) => r.id).sort()).toEqual(['h1', 'h2', 'h3']);
    for (const id of ['h1', 'h2', 'h3']) expect(await submissionsInScope(HCLS_OWNER, [id]), id).toBe(true);
    for (const id of ['t1', 't2', 'p1', 'nope']) expect(await submissionsInScope(HCLS_OWNER, [id]), id).toBe(false);
    // One out-of-scope id refuses the whole bulk action.
    expect(await submissionsInScope(HCLS_OWNER, ['h1', 't1'])).toBe(false);
    for (const id of ['', 'h1/identity/author', '%68%31', 'h1/']) {
      expect(await submissionsInScope(HCLS_OWNER, [id]), JSON.stringify(id)).toBe(false);
    }
  });

  it('loses a submission the moment the program chair moves it to another type', async () => {
    const r = await moveSubmissionType({ id: 'h1', sessionType: 'talk', actor: CHAIR });
    expect(r.ok).toBe(true);
    expect(await submissionsInScope(HCLS_OWNER, ['h1'])).toBe(false);
    expect(await submissionsInScope(TALK_OWNER, ['h1'])).toBe(true);
    const audit = await db().collection(COLLECTIONS.auditLog).where('action', '==', 'submission.moveTrack').get();
    expect(audit.size).toBe(1);
    expect(audit.docs[0].get('actor')).toBe(CHAIR);
    expect(audit.docs[0].get('before')).toEqual({ sessionType: 'hcls' });
    expect(audit.docs[0].get('after')).toEqual({ sessionType: 'talk' });
  });

  it('cannot be moved to a type the call does not offer, to the same type, or by a malformed id', async () => {
    await db().collection(COLLECTIONS.calls).doc(CALL).update({ sessionTypes: ['talk', 'hcls'] });
    expect((await moveSubmissionType({ id: 'h1', sessionType: 'demo', actor: CHAIR })).ok).toBe(false);
    expect((await moveSubmissionType({ id: 'h1', sessionType: 'hcls', actor: CHAIR })).ok).toBe(false);
    expect((await moveSubmissionType({ id: 'h1/identity/author', sessionType: 'talk', actor: CHAIR })).ok).toBe(false);
    expect((await moveSubmissionType({ id: 'h1', sessionType: 'talk/x', actor: CHAIR })).ok).toBe(false);
    const identity = await db()
      .collection(COLLECTIONS.submissions)
      .doc('h1')
      .collection(SUBCOLLECTIONS.identity)
      .doc(SUBMISSION_IDENTITY_DOC)
      .get();
    expect(identity.get('sessionType')).toBeUndefined();
    expect((await db().collection(COLLECTIONS.submissions).doc('h1').get()).get('sessionType')).toBe('hcls');
    expect((await db().collection(COLLECTIONS.auditLog).get()).size).toBe(0);
  });
});

describe('reviewer assignment from the submission page', () => {
  it('assigns and unassigns a committee reviewer, keeping both counters right', async () => {
    const a = await assignReviewer({ submissionId: 'h3', reviewerId: 'rev_on', by: 'manual', actor: 'ta@kgc.test', activeOnly: true });
    expect(a.ok).toBe(true);
    expect((await db().collection(COLLECTIONS.submissions).doc('h3').get()).get('reviewsAssigned')).toBe(1);
    expect((await db().collection(COLLECTIONS.reviewers).doc('rev_on').get()).get('assignedCount')).toBe(1);
    const u = await unassignReviewer({ submissionId: 'h3', reviewerId: 'rev_on', actor: 'ta@kgc.test' });
    expect(u.ok).toBe(true);
    expect((await db().collection(COLLECTIONS.submissions).doc('h3').get()).get('reviewsAssigned')).toBe(0);
    expect((await db().collection(COLLECTIONS.reviewers).doc('rev_on').get()).get('assignedCount')).toBe(0);
    const review = await db().collection(COLLECTIONS.submissions).doc('h3').collection(SUBCOLLECTIONS.reviews).doc('rev_on').get();
    expect(review.exists).toBe(false);
  });

  it('refuses a reviewer who was removed from the committee', async () => {
    const a = await assignReviewer({ submissionId: 'h3', reviewerId: 'rev_gone', by: 'manual', actor: 'ta@kgc.test', activeOnly: true });
    expect(a.ok).toBe(false);
  });

  it('refuses a reviewer who was invited and has not accepted yet (T448)', async () => {
    const a = await assignReviewer({ submissionId: 'h3', reviewerId: 'rev_invited', by: 'manual', actor: 'ta@kgc.test', activeOnly: true });
    expect(a).toEqual({ ok: false, error: expect.stringMatching(/has not accepted/) });
    const review = await db().collection(COLLECTIONS.submissions).doc('h3').collection(SUBCOLLECTIONS.reviews).doc('rev_invited').get();
    expect(review.exists).toBe(false);
  });

  for (const [what, draft] of [
    ['a comment to the committee', { commentsToCommittee: 'Half written.' }],
    ['a comment to the author', { commentsToAuthors: 'Nice.' }],
    ['a criterion comment', { criterionComments: { novelty: 'Strong.' } }],
    ['a confidence', { confidence: 3 }],
    ['an overall', { overall: 7.5 }],
  ] as const) {
    it(`keeps a review holding only ${what}: it cannot be unassigned (T448)`, async () => {
      await assignReviewer({ submissionId: 'h3', reviewerId: 'rev_on', by: 'manual', actor: CHAIR, activeOnly: true });
      const ref = db().collection(COLLECTIONS.submissions).doc('h3').collection(SUBCOLLECTIONS.reviews).doc('rev_on');
      await ref.update(draft);
      const u = await unassignReviewer({ submissionId: 'h3', reviewerId: 'rev_on', actor: CHAIR });
      expect(u.ok).toBe(false);
      expect((await ref.get()).exists).toBe(true);
      expect((await db().collection(COLLECTIONS.submissions).doc('h3').get()).get('reviewsAssigned')).toBe(1);
    });
  }

  it('keeps a scored review: it cannot be unassigned', async () => {
    await assignReviewer({ submissionId: 'h3', reviewerId: 'rev_on', by: 'manual', actor: CHAIR, activeOnly: true });
    await db()
      .collection(COLLECTIONS.submissions)
      .doc('h3')
      .collection(SUBCOLLECTIONS.reviews)
      .doc('rev_on')
      .update({ scores: { novelty: 3 } });
    expect((await unassignReviewer({ submissionId: 'h3', reviewerId: 'rev_on', actor: CHAIR })).ok).toBe(false);
  });

  it('excludes a reviewer who holds no assignment, with no reason given (T448)', async () => {
    const r = await excludeReviewer({ submissionId: 'h3', reviewerId: 'rev_invited', actor: 'ta@kgc.test' });
    expect(r.ok).toBe(true);
    const doc = await db().collection(COLLECTIONS.submissions).doc('h3').collection(SUBCOLLECTIONS.reviews).doc('rev_invited').get();
    expect(doc.get('conflict')).toBe(true);
    expect(doc.get('excludedBy')).toBe('ta@kgc.test');
    expect(doc.get('conflictNote')).toBeUndefined();
    // And it is an exclusion, not an assignment: unassign refuses it.
    expect((await unassignReviewer({ submissionId: 'h3', reviewerId: 'rev_invited', actor: 'ta@kgc.test' })).ok).toBe(false);
  });

  it('is gated on the submission being in scope, which an HCLS owner fails for a talk', async () => {
    // The action checks `submissionsInScope` before anything else; this is that check.
    expect(await submissionsInScope(HCLS_OWNER, ['t2'])).toBe(false);
    expect(await submissionsInScope(HCLS_OWNER, ['h3'])).toBe(true);
  });
});

/** Preview as `actor`, then send what was previewed. */
async function previewThenSend(over: { key?: string; subject?: string; text?: string; actor?: string; scope?: ReturnType<typeof cfpScope>; nowMs?: number } = {}) {
  const input = {
    callId: CALL,
    key: over.key ?? 'type:hcls',
    subject: over.subject ?? 'Your HCLS slot',
    text: over.text ?? 'Hi,\n\nSlides by Friday.',
    actor: over.actor ?? 'ta@kgc.test',
    scope: over.scope === undefined ? HCLS_OWNER : over.scope,
  };
  const p = await previewSpeakerEmail(input);
  if (!p.ok) throw new Error(p.error);
  return { preview: p, send: () => sendSpeakerEmail({ ...input, digest: p.digest, nowMs: over.nowMs }) };
}

describe('email all speakers in a track', () => {
  it('goes to exactly the accepted speakers of the track in the sender’s scope', async () => {
    const r = await speakerRecipients(CALL, HCLS_OWNER, 'type:hcls');
    expect(r.ok && r.recipients.map((x) => x.email).sort()).toEqual(['h1@authors.test', 'h2@authors.test']);
    const chair = await speakerRecipients(CALL, null, 'type:talk');
    expect(chair.ok && chair.recipients.map((x) => x.email)).toEqual(['t1@authors.test']);
  });

  it('is refused for a track the owner does not own, and sends nothing', async () => {
    expect(await speakerRecipients(CALL, HCLS_OWNER, 'type:talk')).toEqual({ ok: false, error: NOT_YOUR_TRACK });
    expect(await previewSpeakerEmail({ callId: CALL, key: 'type:talk', subject: 'x', text: 'y', actor: 'ta@kgc.test', scope: HCLS_OWNER })).toEqual({
      ok: false,
      error: NOT_YOUR_TRACK,
    });
    // Even with a digest the chair could have got for that track.
    const chair = await previewThenSend({ key: 'type:talk', actor: 'ta@kgc.test', scope: null });
    const s = await sendSpeakerEmail({
      callId: CALL,
      key: 'type:talk',
      subject: 'Your HCLS slot',
      text: 'Hi,\n\nSlides by Friday.',
      actor: 'ta@kgc.test',
      scope: HCLS_OWNER,
      digest: chair.preview.digest,
    });
    expect(s).toEqual({ ok: false, error: NOT_YOUR_TRACK });
    expect(captured()).toHaveLength(0);
    expect((await speakerRecipients(CALL, null, 'type:hcls/x')).ok).toBe(false);
  });

  it('sends one email each, keeps a copy on each submission, and a second press sends nothing', async () => {
    const { send } = await previewThenSend({ nowMs: Date.parse('2026-11-21T15:00:00Z') });
    const [a, b] = await Promise.all([send(), send()]);
    expect(a.ok && b.ok).toBe(true);
    const sent = captured();
    expect(sent.map((m) => m.to).sort()).toEqual(['h1@authors.test', 'h2@authors.test']);
    for (const m of sent) expect(m.to).not.toMatch(/,/);
    const again = await send();
    expect(again.ok && again.message).toMatch(/already had this message/);
    expect(captured()).toHaveLength(2);
    for (const id of ['h1', 'h2']) {
      const msgs = await listContactMessages(id);
      expect(msgs).toHaveLength(1);
      expect(msgs[0]).toMatchObject({ outcome: 'sent', broadcast: true, subject: 'Your HCLS slot', by: 'ta@kgc.test' });
    }
    expect(await listContactMessages('t1')).toHaveLength(0);
    expect(await listContactMessages('h3')).toHaveLength(0);
  });

  it('refuses a list that changed since the preview, even when it is the same size (T447 #1)', async () => {
    const { preview, send } = await previewThenSend();
    expect(preview.recipients.map((r) => r.submissionId).sort()).toEqual(['h1', 'h2']);
    // h3 is accepted and h1 withdraws: still two speakers, not the same two.
    await db().collection(COLLECTIONS.submissions).doc('h3').update({ status: 'accepted', decision: { accept: true, by: CHAIR, at: new Date(), round: 1 } });
    await db().collection(COLLECTIONS.submissions).doc('h1').update({ 'acceptance.withdrawnAt': new Date() });
    const now = await speakerRecipients(CALL, HCLS_OWNER, 'type:hcls');
    expect(now.ok && now.recipients.length).toBe(2);
    expect(await send()).toEqual({ ok: false, error: LIST_CHANGED });
    expect(captured()).toHaveLength(0);
  });

  it('refuses a send with no preview, or with words that are not the previewed ones (T447 #2)', async () => {
    const base = { callId: CALL, key: 'type:hcls', subject: 'Your HCLS slot', text: 'Hi,\n\nSlides by Friday.', actor: 'ta@kgc.test', scope: HCLS_OWNER };
    expect(await sendSpeakerEmail({ ...base, digest: '' })).toEqual({ ok: false, error: LIST_CHANGED });
    expect(await sendSpeakerEmail({ ...base, digest: 'f'.repeat(64) })).toEqual({ ok: false, error: LIST_CHANGED });
    const { preview } = await previewThenSend();
    expect(await sendSpeakerEmail({ ...base, subject: 'Something else', digest: preview.digest })).toEqual({ ok: false, error: LIST_CHANGED });
    // A digest is this sender's: another sender cannot reuse it.
    expect(await sendSpeakerEmail({ ...base, actor: 'other@kgc.test', digest: preview.digest })).toEqual({ ok: false, error: LIST_CHANGED });
    expect(captured()).toHaveLength(0);
  });

  it('treats the same words to the same speakers as a duplicate on any later day (T447 #5)', async () => {
    const first = await previewThenSend({ nowMs: Date.parse('2026-11-21T23:30:00Z') });
    expect((await first.send()).ok).toBe(true);
    // 7:30 pm Eastern is past midnight UTC: once keyed on the UTC day, this sent again.
    const later = await previewThenSend({ nowMs: Date.parse('2026-11-22T00:30:00Z') });
    const r = await later.send();
    expect(r.ok && r.message).toMatch(/already had this message/);
    const weekLater = await previewThenSend({ nowMs: Date.parse('2026-11-29T15:00:00Z') });
    expect((await weekLater.send()).ok).toBe(true);
    expect(captured()).toHaveLength(2);
    // New words are a new message.
    const edited = await previewThenSend({ text: 'Hi,\n\nSlides by Monday now.', nowMs: Date.parse('2026-11-29T15:00:00Z') });
    expect((await edited.send()).ok).toBe(true);
    expect(captured()).toHaveLength(4);
  });

  it('allows a sender 3 broadcasts in 10 minutes and 10 in 24 hours, from Firestore (T447 #3)', async () => {
    const t0 = Date.parse('2026-11-21T15:00:00Z');
    for (let i = 0; i < 3; i++) {
      const { send } = await previewThenSend({ text: `Message ${i}`, nowMs: t0 + i * 1000 });
      expect((await send()).ok).toBe(true);
    }
    const fourth = await previewThenSend({ text: 'Message 3', nowMs: t0 + 5000 });
    const refused = await fourth.send();
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.error).toMatch(/3 times in the last 10 minutes\. Nothing was sent\. You can send again at 10:10 AM Eastern/);
    expect(captured()).toHaveLength(6);
    // Another sender is not held back by this one.
    const chair = await previewThenSend({ text: 'From the chair', actor: CHAIR, scope: null, nowMs: t0 + 6000 });
    expect((await chair.send()).ok).toBe(true);
    // After ten minutes the short window opens again; the day still counts.
    let n = 3;
    for (let k = 1; n < 10; k++) {
      for (let i = 0; i < 3 && n < 10; i++, n++) {
        const { send } = await previewThenSend({ text: `Later ${n}`, nowMs: t0 + k * RATE.shortMs + i * 1000 });
        expect((await send()).ok, `send ${n}`).toBe(true);
      }
    }
    const eleventh = await previewThenSend({ text: 'Eleventh', nowMs: t0 + 5 * RATE.shortMs });
    const r = await eleventh.send();
    expect(!r.ok && r.error).toMatch(/10 times in the last 24 hours/);
    // A press that finds everyone already emailed is not counted and is not refused.
    const repeat = await previewThenSend({ text: 'Message 0', nowMs: t0 + 5 * RATE.shortMs });
    expect((await repeat.send()).ok).toBe(true);
  });

  it('counts the limit the same way for any clock, as a pure rule', () => {
    const t = Date.parse('2026-11-21T15:00:00Z');
    expect(broadcastAllowed([], t).ok).toBe(true);
    expect(broadcastAllowed([t - 1, t - 2], t).ok).toBe(true);
    expect(broadcastAllowed([t - 1, t - 2, t - 3], t).ok).toBe(false);
    expect(broadcastAllowed([t - RATE.shortMs, t - 2, t - 3], t).ok).toBe(true);
    const day = Array.from({ length: 10 }, (_, i) => t - RATE.shortMs - i * 60_000);
    expect(broadcastAllowed(day, t).ok).toBe(false);
    expect(broadcastAllowed(day.map((x) => x - RATE.dayMs), t).ok).toBe(true);
  });

  it('paces itself under the Resend limit, one broadcast at a time (T447 #3)', async () => {
    process.env.BROADCAST_MAX_PER_SECOND = '5';
    try {
      const a = await previewThenSend({ text: 'Paced one' });
      const b = await previewThenSend({ text: 'Paced two', actor: CHAIR, scope: null });
      const started = Date.now();
      await Promise.all([a.send(), b.send()]);
      // Four mails at 5 a second, one broadcast after the other: at least three gaps of 200 ms.
      expect(Date.now() - started).toBeGreaterThanOrEqual(550);
      expect(captured()).toHaveLength(4);
    } finally {
      process.env.BROADCAST_MAX_PER_SECOND = '1000';
    }
  });
});
