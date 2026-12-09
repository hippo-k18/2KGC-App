import { describe, expect, it } from 'vitest';

import { ownPendingQuestions } from './qa-core';

describe('ownPendingQuestions', () => {
  const a = { id: 'qa', body: 'First?', askedAtMs: 1_000 };
  const b = { id: 'qb', body: 'Second?', askedAtMs: 2_000 };

  it('shows the asker their questions newest first while the list has none of them', () => {
    expect(ownPendingQuestions(null, [a, b])).toEqual([b, a]);
    expect(ownPendingQuestions([], [a, b])).toEqual([b, a]);
  });

  it('drops a question once the moderated list carries it', () => {
    expect(ownPendingQuestions([{ id: 'qa' }, { id: 'other' }], [a, b])).toEqual([b]);
    expect(ownPendingQuestions([{ id: 'qa' }, { id: 'qb' }], [a, b])).toEqual([]);
  });

  it('is empty with nothing asked, and does not mutate its input', () => {
    expect(ownPendingQuestions([{ id: 'x' }], [])).toEqual([]);
    const pending = [a, b];
    ownPendingQuestions([], pending);
    expect(pending).toEqual([a, b]);
  });
});
