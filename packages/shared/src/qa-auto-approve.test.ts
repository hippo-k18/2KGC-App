import { describe, expect, it } from 'vitest';
import { newQuestionState, qaAutoApproveFor, sweepShouldApprove } from './qa-auto-approve.js';

describe('qaAutoApproveFor', () => {
  it('is on only when the session says true', () => {
    expect(qaAutoApproveFor({})).toBe(false);
    expect(qaAutoApproveFor({ qaAutoApprove: false })).toBe(false);
    expect(qaAutoApproveFor({ qaAutoApprove: null })).toBe(false);
    expect(qaAutoApproveFor({ qaAutoApprove: true })).toBe(true);
  });

  it('files a new question approved only when on', () => {
    expect(newQuestionState({})).toBe('pending');
    expect(newQuestionState({ qaAutoApprove: true })).toBe('approved');
  });
});

describe('sweepShouldApprove', () => {
  const base = { autoApprove: true, fromMs: 1_000, state: 'pending', createdAtMs: 2_000 };

  it('approves a pending question asked since the switch went on', () => {
    expect(sweepShouldApprove(base)).toBe(true);
    expect(sweepShouldApprove({ ...base, createdAtMs: 1_000 })).toBe(true);
  });

  it('leaves the backlog from before the switch to a moderator', () => {
    expect(sweepShouldApprove({ ...base, createdAtMs: 999 })).toBe(false);
  });

  it('never touches a hidden, approved or answered question', () => {
    for (const state of ['hidden', 'approved', 'answered', undefined]) {
      expect(sweepShouldApprove({ ...base, state })).toBe(false);
    }
  });

  it('does nothing when off, or when it cannot tell since when', () => {
    expect(sweepShouldApprove({ ...base, autoApprove: false })).toBe(false);
    expect(sweepShouldApprove({ ...base, fromMs: null })).toBe(false);
    expect(sweepShouldApprove({ ...base, createdAtMs: null })).toBe(false);
  });
});
