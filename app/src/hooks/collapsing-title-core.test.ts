import { describe, expect, it } from 'vitest';

import { canCollapse, collapseDistance, collapseProgress } from './collapsing-title-core';

describe('collapseDistance', () => {
  it('is the open height less the 44pt bar, never negative', () => {
    expect(collapseDistance(53)).toBe(9);
    expect(collapseDistance(30)).toBe(0);
    expect(collapseDistance(Number.NaN)).toBe(0);
  });
});

describe('canCollapse', () => {
  it('switches on with twice the distance to scroll, off under one distance', () => {
    expect(canCollapse(false, 39, 20)).toBe(false);
    expect(canCollapse(false, 40, 20)).toBe(true);
    // Collapsed, the list is 20 taller and its range 20 shorter: still on.
    expect(canCollapse(true, 20, 20)).toBe(true);
    expect(canCollapse(true, 19, 20)).toBe(false);
  });
  it('never collapses a header with nothing to collapse', () => {
    expect(canCollapse(false, 500, 0)).toBe(false);
  });
});

describe('collapseProgress', () => {
  it('follows the offset over the distance and clamps both ends', () => {
    expect(collapseProgress(-30, 20, true)).toBe(0);
    expect(collapseProgress(10, 20, true)).toBe(0.5);
    expect(collapseProgress(80, 20, true)).toBe(1);
  });
  it('stays open while collapsing is off', () => {
    expect(collapseProgress(80, 20, false)).toBe(0);
  });
});
