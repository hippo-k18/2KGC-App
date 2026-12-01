import { describe, expect, it } from 'vitest';

import { countNew, newLabel, nextSeenMark } from './announcements-seen-core';

describe('countNew', () => {
  it('counts every announcement before the list was ever opened', () => {
    expect(countNew([300, 200, 100], null)).toBe(3);
  });
  it('counts only those after the mark', () => {
    expect(countNew([300, 200, 100], 200)).toBe(1);
    expect(countNew([300, 200, 100], 300)).toBe(0);
  });
  it('skips an announcement with no time yet', () => {
    expect(countNew([null, 100], 50)).toBe(1);
  });
});

describe('nextSeenMark', () => {
  it('moves to the newest listed announcement', () => {
    expect(nextSeenMark([100, 300, 200], null)).toBe(300);
    expect(nextSeenMark([400, 300], 300)).toBe(400);
  });
  it('never moves backwards when the newest one is deleted', () => {
    expect(nextSeenMark([200, 100], 300)).toBe(300);
  });
  it('stays unset for an empty list', () => {
    expect(nextSeenMark([], null)).toBeNull();
  });
});

describe('newLabel', () => {
  it('reads like the design, and is empty at zero', () => {
    expect(newLabel(3)).toBe('3 new');
    expect(newLabel(1)).toBe('1 new');
    expect(newLabel(0)).toBe('');
  });
});
