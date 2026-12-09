import { describe, expect, it } from 'vitest';

import {
  milestoneText,
  passportBooths,
  passportProgress,
  progressLabel,
  sortBooths,
  type PassportBooth,
} from './passport-core';

const BOOTHS: PassportBooth[] = [
  { id: 'a', name: 'Alpha', booth: '10' },
  { id: 'b', name: 'Bravo', booth: '2' },
  { id: 'c', name: 'Charlie', booth: '1' },
  { id: 'd', name: 'Delta' },
];

describe('sortBooths', () => {
  it('orders by booth number numerically, unnumbered last', () => {
    expect(sortBooths(BOOTHS).map((b) => b.id)).toEqual(['c', 'b', 'a', 'd']);
  });
});

describe('passportBooths', () => {
  it('merges lists and counts a company in both once', () => {
    const merged = passportBooths(BOOTHS.slice(0, 2), [BOOTHS[1], BOOTHS[2]]);
    expect(merged.map((b) => b.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('passportProgress', () => {
  it('counts only stamps for listed booths', () => {
    const p = passportProgress(BOOTHS, new Set(['a', 'gone']));
    expect(p.visited).toBe(1);
    expect(p.total).toBe(4);
    expect(p.fraction).toBe(0.25);
    expect(p.complete).toBe(false);
    expect(p.remaining.map((b) => b.id)).toEqual(['c', 'b', 'd']);
  });

  it('is complete when every booth is stamped', () => {
    const p = passportProgress(BOOTHS, new Set(['a', 'b', 'c', 'd']));
    expect(p.complete).toBe(true);
    expect(p.fraction).toBe(1);
    expect(p.remaining).toEqual([]);
  });

  it('has zero fraction and is never complete with nothing to visit', () => {
    const p = passportProgress([], new Set(['a']));
    expect(p).toMatchObject({ visited: 0, total: 0, fraction: 0, complete: false });
  });
});

describe('wording', () => {
  it('labels progress', () => {
    expect(progressLabel({ visited: 4, total: 18 })).toBe('4 of 18 booths visited');
    expect(progressLabel({ visited: 0, total: 1 })).toBe('0 of 1 booth visited');
  });

  it('picks a milestone line', () => {
    const at = (n: number) =>
      milestoneText(passportProgress(BOOTHS, new Set(BOOTHS.slice(0, n).map((b) => b.id))));
    expect(at(0)).toBe('Stamp a booth from its page when you visit.');
    expect(at(1)).toBe('3 booths to go.');
    expect(at(2)).toBe('Past halfway. 2 to go.');
    expect(at(4)).toBe('Every booth stamped. Nice work.');
    expect(milestoneText(passportProgress([], new Set()))).toBe('No booths listed yet.');
  });
});
