/**
 * T581: Min's team test of co-chair review on "TEST (draft, Min)" found four
 * things wrong. Each is replayed here against a real Firestore emulator, in
 * the order her test did it.
 *
 *   1. The weekly review showed no scores.
 *   2. Assigning by hand past a reviewer's limit gave no warning.
 *   3. Marking a reviewer declined left their assignments on the submissions.
 *   4. "Assignments made" did not count this call's assignments.
 *
 * Run with: npm run test:cfa
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  COLLECTIONS,
  EVENT_ID,
  SUBCOLLECTIONS,
  SUBMISSION_IDENTITY_DOC,
  type ReviewDoc,
  type ReviewerDoc,
  type SubmissionDoc,
} from '@kgc/shared';
import { saveReview, withdrawReviewer } from '@kgc/scripts/src/lib/reviews';
import type { RawReview } from '@kgc/scripts/src/lib/review-core';
import { db } from '@/lib/firestore';
import { saveCall } from '@/lib/calls';
import { listCfpSubmissions } from '@/lib/cfp';
import {
  assignByTrack,
  assignReviewer,
  inviteReviewer,
  listReviewers,
  reviewProgress,
  reviewStoreOps,
  setReviewerStatus,
} from '@/lib/reviewers';
import { applyDefaultRubric } from '@/lib/rubric';

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('FIRESTORE_EMULATOR_HOST is not set. Use: npm run test:cfa');
  }
});

const ACTOR = 'organizer@kgc.test';
const CALL_ID = 'kgc-2027-call-for-abstracts';
const ops = reviewStoreOps();

async function wipe() {
  await db().recursiveDelete(db().collection(COLLECTIONS.submissions));
  for (const name of [COLLECTIONS.calls, COLLECTIONS.reviewers, COLLECTIONS.auditLog, COLLECTIONS.emailLog]) {
    const snap = await db().collection(name).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
}
beforeEach(wipe);

async function createCall(title = 'KGC 2027 Call for Abstracts') {
  const result = await saveCall({
    title,
    instructions: 'Tell us what the work is and why it matters.',
    status: 'published',
    opensAtLocal: '2027-01-01T09:00',
    closesAtLocal: '2027-03-31T23:59',
    sessionTypes: ['talk'],
    trackIds: ['graph-ml'],
    blindReview: 'single-blind',
    reviewsPerSubmission: 2,
    reminderDaysBefore: [],
    notifyEmails: [],
    actor: ACTOR,
  });
  if (!result.ok) throw new Error(result.error);
  const id = (await db().collection(COLLECTIONS.calls).where('title', '==', title).get()).docs[0].id;
  const rubric = await applyDefaultRubric({ callId: id, actor: ACTOR });
  if (!rubric.ok) throw new Error(rubric.error);
  return id;
}

async function seedSubmission(id: string, callId = CALL_ID, title = `Paper ${id}`) {
  const ref = db().collection(COLLECTIONS.submissions).doc(id);
  await ref.set({
    eventId: EVENT_ID,
    callId,
    title,
    abstract: 'Three years of running a provenance layer.',
    trackId: 'graph-ml',
    sessionType: 'talk',
    answers: {},
    formVersion: 1,
    status: 'submitted',
    submitterTokenHash: 'not-checked-here',
    submittedAt: new Date(),
    reviewsAssigned: 0,
    reviewsSubmitted: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await ref.collection(SUBCOLLECTIONS.identity).doc(SUBMISSION_IDENTITY_DOC).set({
    eventId: EVENT_ID,
    submissionId: id,
    callId,
    name: 'Ada Okonkwo',
    email: 'ada@acme.test',
    coAuthors: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return id;
}

async function reviewer(name: string, email: string, maxAssignments: number): Promise<string> {
  const result = await inviteReviewer({ name, email, trackIds: ['graph-ml'], maxAssignments, actor: ACTOR });
  if (!result.ok) throw new Error(result.error);
  return (await listReviewers()).find((r) => r.email === email)!.id;
}

const scores = (v: string): RawReview => ({
  scores: { relevance: v, originality: v, clarity: v },
  comments: {},
  confidence: '',
  commentsToCommittee: '',
  commentsToAuthors: '',
});
const sub = async (id: string) =>
  (await db().collection(COLLECTIONS.submissions).doc(id).get()).data() as SubmissionDoc;
const review = async (id: string, reviewerId: string) =>
  (
    await db().collection(COLLECTIONS.submissions).doc(id).collection(SUBCOLLECTIONS.reviews).doc(reviewerId).get()
  ).data() as ReviewDoc | undefined;
const reviewerDoc = async (id: string) =>
  (await db().collection(COLLECTIONS.reviewers).doc(id).get()).data() as ReviewerDoc;
const audit = async () =>
  (await db().collection(COLLECTIONS.auditLog).get()).docs.map((d) => d.data());

describe('1. scores on the weekly review', () => {
  it('carries each submission’s mean and counts into the rows the weekly review reads', async () => {
    await createCall();
    const a = await seedSubmission('sub_a');
    const b = await seedSubmission('sub_b');
    const r1 = await reviewer('Rex Review', 'rex@uni.test', 5);
    const r2 = await reviewer('Una Second', 'una@lab.test', 5);
    for (const r of [r1, r2]) await assignReviewer({ submissionId: a, reviewerId: r, by: 'manual', actor: ACTOR });
    await assignReviewer({ submissionId: b, reviewerId: r1, by: 'manual', actor: ACTOR });
    await saveReview(db(), ops, { reviewerId: r1, submissionId: a, raw: scores('5'), finish: true });
    await saveReview(db(), ops, { reviewerId: r2, submissionId: a, raw: scores('3'), finish: true });

    const rows = await listCfpSubmissions(CALL_ID);
    expect(rows.find((r) => r.id === a)).toMatchObject({ reviewsAssigned: 2, reviewsSubmitted: 2, scoreAverage: 7.5 });
    const rowB = rows.find((r) => r.id === b)!;
    expect(rowB).toMatchObject({ reviewsAssigned: 1, reviewsSubmitted: 0 });
    expect(rowB.scoreAverage).toBeUndefined();
  });
});

describe('2. assigning by hand past the limit', () => {
  it('refuses with a warning, then assigns when the organizer says they mean it, and audits it', async () => {
    await createCall();
    const [a, b, c] = await Promise.all(['sub_a', 'sub_b', 'sub_c'].map((id) => seedSubmission(id)));
    // Min's Reviewer 1 said they would take 2.
    const r1 = await reviewer('TEST Reviewer 1', 'r1@uni.test', 2);
    expect((await assignReviewer({ submissionId: a, reviewerId: r1, by: 'manual', actor: ACTOR })).ok).toBe(true);
    expect((await assignReviewer({ submissionId: b, reviewerId: r1, by: 'manual', actor: ACTOR })).ok).toBe(true);

    const refused = await assignReviewer({ submissionId: c, reviewerId: r1, by: 'manual', actor: ACTOR });
    expect(refused).toEqual({
      ok: false,
      overLimit: true,
      error:
        'TEST Reviewer 1 already has 2 submissions and said they would take 2. This would give them 3. ' +
        'Tick "Assign past their limit" to go ahead.',
    });
    expect(await review(c, r1)).toBeUndefined();
    expect((await reviewerDoc(r1)).assignedCount).toBe(2);

    const forced = await assignReviewer({ submissionId: c, reviewerId: r1, by: 'manual', actor: ACTOR, overLimit: true });
    expect(forced).toEqual({
      ok: true,
      message: 'Assigned, past their limit: they now have 3 and said they would take 2.',
    });
    expect((await reviewerDoc(r1)).assignedCount).toBe(3);
    const entries = (await audit()).filter((e) => e.action === 'reviewer.assign' && e.after.pastLimit);
    expect(entries).toHaveLength(1);
    expect(entries[0].after).toEqual({ assignedBy: 'manual', pastLimit: { assignedCount: 3, maxAssignments: 2 } });
  });

  it('leaves assignment by track at the limit, with no override', async () => {
    await createCall();
    await Promise.all(['sub_a', 'sub_b', 'sub_c'].map((id) => seedSubmission(id)));
    const r1 = await reviewer('Rex Review', 'rex@uni.test', 2);
    const result = await assignByTrack({ callId: CALL_ID, reviewsPerSubmission: 2, actor: ACTOR });
    expect(result.ok).toBe(true);
    expect((await reviewerDoc(r1)).assignedCount).toBe(2);
  });
});

describe('3. marking a reviewer declined', () => {
  it('releases what they had not reviewed, keeps what they submitted, and audits each', async () => {
    await createCall();
    const [a, b, c] = await Promise.all(['sub_a', 'sub_b', 'sub_c'].map((id) => seedSubmission(id)));
    const r1 = await reviewer('Rex Review', 'rex@uni.test', 5);
    const r2 = await reviewer('Una Second', 'una@lab.test', 5);
    for (const s of [a, b, c]) await assignReviewer({ submissionId: s, reviewerId: r1, by: 'manual', actor: ACTOR });
    await assignReviewer({ submissionId: b, reviewerId: r2, by: 'manual', actor: ACTOR });
    // a: submitted. b: a saved draft. c: untouched.
    await saveReview(db(), ops, { reviewerId: r1, submissionId: a, raw: scores('4'), finish: true });
    await saveReview(db(), ops, { reviewerId: r1, submissionId: b, raw: scores('2'), finish: false });
    await saveReview(db(), ops, { reviewerId: r2, submissionId: b, raw: scores('5'), finish: true });

    const result = await setReviewerStatus({ id: r1, status: 'declined', actor: ACTOR });
    expect(result).toEqual({
      ok: true,
      message:
        'Rex Review is now declined. 2 assignments they had not reviewed are back in the pool. 1 review they submitted stays.',
    });

    expect(await review(a, r1)).toMatchObject({ status: 'submitted' });
    expect(await review(b, r1)).toBeUndefined();
    expect(await review(c, r1)).toBeUndefined();
    expect(await sub(a)).toMatchObject({ reviewsAssigned: 1, reviewsSubmitted: 1, scoreAverage: 7.5 });
    expect(await sub(b)).toMatchObject({ reviewsAssigned: 1, reviewsSubmitted: 1, scoreAverage: 10 });
    expect(await sub(c)).toMatchObject({ reviewsAssigned: 0, reviewsSubmitted: 0 });
    expect((await sub(c)).scoreAverage).toBeUndefined();
    expect(await reviewerDoc(r1)).toMatchObject({ status: 'declined', assignedCount: 1 });

    const log = await audit();
    const update = log.find((e) => e.action === 'reviewer.update' && e.targetId === r1 && e.after.status === 'declined');
    expect(update?.after).toMatchObject({ released: 2, keptSubmitted: 1 });
    expect([...update!.after.releasedFrom].sort()).toEqual([b, c]);
    const perSub = log.filter((e) => e.action === 'reviewer.assign' && e.after.reason === 'reviewer declined');
    expect(perSub.map((e) => e.targetPath).sort()).toEqual([`submissions/${b}`, `submissions/${c}`]);

    // The released submissions go back to the matcher, to somebody else.
    const r3 = await reviewer('Tom Third', 'tom@uni.test', 5);
    await setReviewerStatus({ id: r3, status: 'accepted', actor: ACTOR });
    await assignByTrack({ callId: CALL_ID, reviewsPerSubmission: 2, actor: ACTOR });
    expect(await review(c, r3)).toMatchObject({ status: 'assigned' });
    expect(await review(c, r1)).toBeUndefined();
  });

  it('keeps a declared conflict, and leaves a reviewer with nothing to release saying so', async () => {
    await createCall();
    const a = await seedSubmission('sub_a');
    const r1 = await reviewer('Rex Review', 'rex@uni.test', 5);
    await assignReviewer({ submissionId: a, reviewerId: r1, by: 'manual', actor: ACTOR });
    await withdrawReviewer(db(), ops, { reviewerId: r1, submissionId: a });

    const result = await setReviewerStatus({ id: r1, status: 'declined', actor: ACTOR });
    expect(result).toEqual({ ok: true, message: 'Rex Review is now declined. They held no assignments to release.' });
    expect(await review(a, r1)).toMatchObject({ status: 'declined', conflict: true });
  });

  it('will not then be assigned by hand', async () => {
    await createCall();
    const a = await seedSubmission('sub_a');
    const r1 = await reviewer('Rex Review', 'rex@uni.test', 5);
    await setReviewerStatus({ id: r1, status: 'declined', actor: ACTOR });
    const result = await assignReviewer({ submissionId: a, reviewerId: r1, by: 'manual', actor: ACTOR });
    expect(result).toEqual({ ok: false, error: 'That reviewer is no longer on the committee.' });
  });
});

describe('T595: decline is for somebody who has not answered yet', () => {
  it('refuses to decline an accepted reviewer and keeps their started draft', async () => {
    await createCall();
    const a = await seedSubmission('sub_a');
    const r1 = await reviewer('Rex Review', 'rex@uni.test', 5);
    await setReviewerStatus({ id: r1, status: 'accepted', actor: ACTOR });
    await assignReviewer({ submissionId: a, reviewerId: r1, by: 'manual', actor: ACTOR });
    await saveReview(db(), ops, { reviewerId: r1, submissionId: a, raw: scores('3'), finish: false });

    // The crafted POST the gate sent: status=declined for an accepted reviewer.
    const result = await setReviewerStatus({ id: r1, status: 'declined', actor: ACTOR });
    expect(result).toEqual({
      ok: false,
      error:
        'Rex Review has accepted, so they cannot be marked declined. To take them off the committee, use Remove. Reviews they started are kept.',
    });
    expect(await reviewerDoc(r1)).toMatchObject({ status: 'accepted', assignedCount: 1 });
    expect(await review(a, r1)).toMatchObject({ status: 'assigned' });
    expect((await review(a, r1))?.scores).toBeDefined();
    expect(await sub(a)).toMatchObject({ reviewsAssigned: 1 });
    expect((await audit()).filter((e) => e.after?.status === 'declined')).toHaveLength(0);
  });

  it('refuses a second decline, and a decline of a removed reviewer', async () => {
    await createCall();
    const r1 = await reviewer('Rex Review', 'rex@uni.test', 5);
    const r2 = await reviewer('Una Second', 'una@lab.test', 5);
    expect((await setReviewerStatus({ id: r1, status: 'declined', actor: ACTOR })).ok).toBe(true);
    expect(await setReviewerStatus({ id: r1, status: 'declined', actor: ACTOR })).toEqual({
      ok: false,
      error: 'Rex Review is already declined.',
    });
    await setReviewerStatus({ id: r2, status: 'removed', actor: ACTOR });
    expect(await setReviewerStatus({ id: r2, status: 'declined', actor: ACTOR })).toEqual({
      ok: false,
      error: 'Una Second is removed, so they cannot be marked declined.',
    });
    expect(await reviewerDoc(r2)).toMatchObject({ status: 'removed' });
  });

  it('a hand assignment racing a decline is either released or refused, never left behind', async () => {
    await createCall();
    const subs = await Promise.all(['sub_a', 'sub_b', 'sub_c', 'sub_d'].map((id) => seedSubmission(id)));
    const r1 = await reviewer('Rex Review', 'rex@uni.test', 50);
    await assignReviewer({ submissionId: subs[0], reviewerId: r1, by: 'manual', actor: ACTOR });

    const [declined, ...assigns] = await Promise.all([
      setReviewerStatus({ id: r1, status: 'declined', actor: ACTOR }),
      ...subs.slice(1).map((s) => assignReviewer({ submissionId: s, reviewerId: r1, by: 'manual', actor: ACTOR })),
    ]);
    expect(declined.ok).toBe(true);
    for (const a of assigns) {
      if (!a.ok) expect(a.error).toBe('That reviewer is no longer on the committee.');
    }

    // Whatever order they landed in: nothing left assigned to a declined
    // reviewer, and every count agrees with the documents.
    expect(await reviewerDoc(r1)).toMatchObject({ status: 'declined', assignedCount: 0 });
    for (const s of subs) {
      expect(await review(s, r1)).toBeUndefined();
      expect(await sub(s)).toMatchObject({ reviewsAssigned: 0 });
    }
    // Contended transactions retry with backoff on the emulator.
  }, 60_000);
});

describe('4. assignments made', () => {
  it('counts this call’s held reviews, whoever holds them, and nothing from another call', async () => {
    await createCall();
    const other = await createCall('KGC 2027 Workshops');
    expect(other).not.toBe(CALL_ID);
    const [a, b] = await Promise.all(['sub_a', 'sub_b'].map((id) => seedSubmission(id)));
    const w1 = await seedSubmission('sub_w1', other);
    const w2 = await seedSubmission('sub_w2', other);
    const r1 = await reviewer('Rex Review', 'rex@uni.test', 5);
    const r2 = await reviewer('Una Second', 'una@lab.test', 5);
    for (const s of [a, b, w1, w2]) await assignReviewer({ submissionId: s, reviewerId: r1, by: 'manual', actor: ACTOR });
    await assignReviewer({ submissionId: a, reviewerId: r2, by: 'manual', actor: ACTOR });
    // A conflict is not an assignment.
    await withdrawReviewer(db(), ops, { reviewerId: r2, submissionId: a });
    await assignReviewer({ submissionId: b, reviewerId: r2, by: 'manual', actor: ACTOR });
    // Removing a reviewer leaves their assignments on the submissions.
    await setReviewerStatus({ id: r2, status: 'removed', actor: ACTOR });

    const progress = await reviewProgress([a, b]);
    expect(progress.assignmentsMade).toBe(3);
    expect(progress.assignmentsMade).toBe((await sub(a)).reviewsAssigned + (await sub(b)).reviewsAssigned);
    // What the tile used to show: the non-removed reviewers' counters, every
    // call. Rex's two workshop papers are in it, Una's paper on this call is not.
    const old = (await listReviewers()).filter((r) => r.status !== 'removed').reduce((n, r) => n + r.assignedCount, 0);
    expect(old).toBe(4);
    expect(progress.byReviewer.get(r1)).toEqual({ assigned: 2, submitted: 0, conflicts: 0 });
  });
});
