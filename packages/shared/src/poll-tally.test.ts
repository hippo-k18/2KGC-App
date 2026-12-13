import { describe, expect, it } from 'vitest';

import {
  LIVE_TALLY_HEARTBEAT_MS,
  ballotProblem,
  pollPercent,
  sameTally,
  shouldWriteTally,
  tallyBallots,
  toggleChoice,
} from './poll-tally';

const options = [
  { id: 'a', label: 'A' },
  { id: 'b', label: 'B' },
  { id: 'c', label: 'C' },
];

describe('tallyBallots', () => {
  it('names every option, zero included, and counts voters not answers', () => {
    const r = tallyBallots(options, [{ optionIds: ['a'] }, { optionIds: ['a', 'c'] }, { optionIds: ['b'] }]);
    expect(r).toEqual({ tallies: { a: 2, b: 1, c: 1 }, totalVotes: 3 });
  });

  it('ignores options that were removed and a doubled answer', () => {
    const r = tallyBallots(options, [{ optionIds: ['gone'] }, { optionIds: ['b', 'b'] }]);
    expect(r).toEqual({ tallies: { a: 0, b: 1, c: 0 }, totalVotes: 2 });
  });

  it('does not let an option id like a prototype key invent a row', () => {
    const r = tallyBallots(options, [{ optionIds: ['constructor', 'toString'] }]);
    expect(r.tallies).toEqual({ a: 0, b: 0, c: 0 });
  });

  it('handles a poll with no options or no ballots', () => {
    expect(tallyBallots(undefined, [])).toEqual({ tallies: {}, totalVotes: 0 });
    expect(tallyBallots(options, [])).toEqual({ tallies: { a: 0, b: 0, c: 0 }, totalVotes: 0 });
  });
});

describe('sameTally and shouldWriteTally', () => {
  const counted = { tallies: { a: 1, b: 0 }, totalVotes: 1 };

  it('sees a changed number, a changed total and a changed key set', () => {
    expect(sameTally({ tallies: { a: 1, b: 0 }, totalVotes: 1 }, counted)).toBe(true);
    expect(sameTally({ tallies: { a: 0, b: 0 }, totalVotes: 1 }, counted)).toBe(false);
    expect(sameTally({ tallies: { a: 1, b: 0 }, totalVotes: 2 }, counted)).toBe(false);
    expect(sameTally({ tallies: { a: 1 }, totalVotes: 1 }, counted)).toBe(false);
    expect(sameTally({ tallies: { a: 1, b: 0, c: 0 }, totalVotes: 1 }, counted)).toBe(false);
    expect(sameTally({}, { tallies: {}, totalVotes: 0 })).toBe(true);
  });

  it('writes a change at once', () => {
    expect(
      shouldWriteTally({ stored: { tallies: { a: 0, b: 0 }, totalVotes: 0 }, counted, talliedAtMs: 1000, nowMs: 1001 }),
    ).toBe(true);
  });

  it('writes the first count even when it is zero, so the app knows it has been counted', () => {
    expect(
      shouldWriteTally({
        stored: { tallies: {}, totalVotes: 0 },
        counted: { tallies: {}, totalVotes: 0 },
        talliedAtMs: null,
        nowMs: 5,
      }),
    ).toBe(true);
  });

  it('restamps an unchanged count only after the heartbeat, and never an empty poll', () => {
    const base = { stored: counted, counted, talliedAtMs: 0 };
    expect(shouldWriteTally({ ...base, nowMs: LIVE_TALLY_HEARTBEAT_MS - 1 })).toBe(false);
    expect(shouldWriteTally({ ...base, nowMs: LIVE_TALLY_HEARTBEAT_MS })).toBe(true);
    const empty = { tallies: { a: 0 }, totalVotes: 0 };
    expect(shouldWriteTally({ stored: empty, counted: empty, talliedAtMs: 0, nowMs: 10 * LIVE_TALLY_HEARTBEAT_MS })).toBe(
      false,
    );
  });
});

describe('ballotProblem (mirrors validBallot in firestore.rules)', () => {
  const single = { open: true, options };
  const multi = { open: true, multiSelect: true, options };

  it('accepts one answer, or several on a multi-answer poll', () => {
    expect(ballotProblem(single, ['a'])).toBeNull();
    expect(ballotProblem(multi, ['a', 'c'])).toBeNull();
  });

  it('refuses the rest', () => {
    expect(ballotProblem({ ...single, open: false }, ['a'])).toMatch(/closed/);
    expect(ballotProblem(single, [])).toMatch(/Choose/);
    expect(ballotProblem(single, ['a', 'b'])).toMatch(/one answer/);
    expect(ballotProblem(multi, ['a', 'a'])).toMatch(/twice/);
    expect(ballotProblem(multi, ['a', 'zz'])).toMatch(/not on this poll/);
  });
});

describe('toggleChoice', () => {
  it('replaces on a single-answer poll', () => {
    expect(toggleChoice(options, ['a'], 'b', false)).toEqual(['b']);
  });

  it('toggles on a multi-answer poll, in the poll’s order', () => {
    expect(toggleChoice(options, ['c'], 'a', true)).toEqual(['a', 'c']);
    expect(toggleChoice(options, ['a', 'c'], 'a', true)).toEqual(['c']);
  });
});

describe('pollPercent', () => {
  it('is a share of voters, so multi-answer shares can pass 100 in total', () => {
    expect(pollPercent(2, 3)).toBe(67);
    expect(pollPercent(3, 3)).toBe(100);
    expect(pollPercent(1, 0)).toBe(0);
  });
});
