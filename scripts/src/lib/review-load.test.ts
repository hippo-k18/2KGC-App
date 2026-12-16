import { describe, expect, it } from 'vitest';
import {
  assignRefusal,
  atAssignmentLimit,
  foldReviewProgress,
  overLimitWarning,
  releasedOnDecline,
  type ReviewForProgress,
} from './review-core';
import { reviewScoreLine } from './cfp-core';

/*
 * T581: Min's team test of co-chair review on "TEST (draft, Min)". The
 * fixtures below are the shape of that call's live review documents on
 * 2026-12-15, ids shortened: talks A and C scored, B assigned twice, Reviewer
 * 2 conflicted out of C.
 */
const R1 = 'rev_c0e0';
const R2 = 'rev_b429';
const R3 = 'rev_5618';
const rv = (reviewerId: string, over: Partial<ReviewForProgress> = {}): ReviewForProgress => ({
  reviewerId,
  status: 'assigned',
  conflict: false,
  ...over,
});
const liveCall = [
  {
    submissionId: 'A',
    reviews: [rv(R2, { status: 'submitted', overall: 5 }), rv(R1, { status: 'submitted', overall: 6.67 })],
  },
  { submissionId: 'B', reviews: [rv(R3), rv(R2)] },
  {
    submissionId: 'C',
    reviews: [rv(R2, { status: 'declined', conflict: true }), rv(R1, { status: 'submitted', overall: 5 })],
  },
];

describe('Assignments made (T581 #4)', () => {
  it('counts the review documents reviewers still hold, not the conflicts', () => {
    const p = foldReviewProgress(liveCall);
    expect(p.assignmentsMade).toBe(5);
    expect(p.byReviewer.get(R1)).toEqual({ assigned: 2, submitted: 2, conflicts: 0 });
    expect(p.byReviewer.get(R2)).toEqual({ assigned: 2, submitted: 1, conflicts: 1 });
    expect(p.byReviewer.get(R3)).toEqual({ assigned: 1, submitted: 0, conflicts: 0 });
    expect(p.conflicts).toEqual([
      { submissionId: 'C', reviewerId: R2, note: undefined, excludedBy: undefined, liftable: false },
    ]);
  });

  it('still counts assignments whose reviewer was removed, because they stay on the submission', () => {
    // On live all three test reviewers are now removed. The old tile, a sum of
    // the non-removed reviewers' counters, read 0 against 5 real assignments.
    expect(foldReviewProgress(liveCall).assignmentsMade).toBe(5);
  });

  it('is zero for a call with no reviews, and marks an organizer exclusion with no scores liftable', () => {
    expect(foldReviewProgress([]).assignmentsMade).toBe(0);
    const p = foldReviewProgress([
      { submissionId: 'X', reviews: [rv(R1, { status: 'declined', conflict: true, excludedBy: 'chair@kgc.test' })] },
    ]);
    expect(p.assignmentsMade).toBe(0);
    expect(p.conflicts[0].liftable).toBe(true);
  });
});

describe('the assignment limit (T581 #2)', () => {
  it('is reached at the limit, not one past it', () => {
    expect(atAssignmentLimit({ assignedCount: 1, maxAssignments: 2 })).toBe(false);
    expect(atAssignmentLimit({ assignedCount: 2, maxAssignments: 2 })).toBe(true);
    expect(atAssignmentLimit({ assignedCount: 3, maxAssignments: 2 })).toBe(true);
  });

  it('does not block a reviewer with no stated limit', () => {
    expect(atAssignmentLimit({ assignedCount: 4, maxAssignments: 0 })).toBe(false);
  });

  it('names both numbers and the box that overrides it', () => {
    expect(overLimitWarning({ name: 'TEST Reviewer 1', assignedCount: 2, maxAssignments: 2 })).toBe(
      'TEST Reviewer 1 already has 2 submissions and said they would take 2. This would give them 3. ' +
        'Tick "Assign past their limit" to go ahead.',
    );
    expect(overLimitWarning({ name: '', assignedCount: 1, maxAssignments: 1 })).toMatch(
      /^This reviewer already has 1 submission and/,
    );
  });

  it('puts the warning on the overLimit field only for an over-limit refusal', () => {
    expect(assignRefusal({ error: 'x', overLimit: true }, R1)).toEqual({
      error: 'x',
      fieldErrors: { overLimit: 'x', overLimitFor: R1 },
    });
    expect(assignRefusal({ error: 'y' }, R1)).toEqual({ error: 'y' });
  });
});

describe('what a decline releases (T581 #3)', () => {
  it('releases every review not submitted, started or not, and keeps submitted work and conflicts', () => {
    expect(releasedOnDecline({ status: 'assigned', conflict: false })).toBe(true);
    expect(releasedOnDecline({ status: 'submitted', conflict: false })).toBe(false);
    expect(releasedOnDecline({ status: 'declined', conflict: true })).toBe(false);
    expect(releasedOnDecline({ status: 'assigned', conflict: true })).toBe(false);
  });
});

describe('the weekly review score line (T581 #1)', () => {
  it('shows the mean and the count, as the live test talks have them', () => {
    expect(reviewScoreLine({ reviewsAssigned: 2, reviewsSubmitted: 2, scoreAverage: 5.84 })).toBe(
      'Mean score 5.84 of 10, from 2 reviews.',
    );
    expect(reviewScoreLine({ reviewsAssigned: 1, reviewsSubmitted: 1, scoreAverage: 5 })).toBe(
      'Mean score 5.00 of 10, from 1 review.',
    );
  });

  it('says how many are still to come', () => {
    expect(reviewScoreLine({ reviewsAssigned: 3, reviewsSubmitted: 1, scoreAverage: 7 })).toBe(
      'Mean score 7.00 of 10, from 1 review. 2 still to come.',
    );
  });

  it('says so when nothing is scored or nobody is assigned', () => {
    expect(reviewScoreLine({ reviewsAssigned: 2, reviewsSubmitted: 0 })).toBe(
      'Not scored yet. 2 reviews assigned, none in.',
    );
    expect(reviewScoreLine({ reviewsAssigned: 0, reviewsSubmitted: 0 })).toBe('No reviewers assigned.');
  });
});
