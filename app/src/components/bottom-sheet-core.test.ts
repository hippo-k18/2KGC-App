import { describe, expect, it } from 'vitest';

import { UNMEASURED_TRAVEL, sheetFrame, shouldDismiss } from './bottom-sheet-core';

describe('sheetFrame', () => {
  it('fades the dim without moving it while the sheet slides', () => {
    const closed = sheetFrame(0, 300, 0, false);
    const half = sheetFrame(0.5, 300, 0, false);
    const open = sheetFrame(1, 300, 0, false);
    expect(closed).toEqual({ backdrop: 0, translateY: 300, opacity: 1 });
    expect(half.backdrop).toBeCloseTo(0.5);
    expect(half.translateY).toBeCloseTo(150);
    expect(open).toEqual({ backdrop: 1, translateY: 0, opacity: 1 });
  });

  it('crossfades in place under Reduce Motion', () => {
    for (const p of [0, 0.3, 1]) {
      const f = sheetFrame(p, 300, 0, true);
      expect(f.translateY).toBe(0);
      expect(f.opacity).toBeCloseTo(p);
      expect(f.backdrop).toBeCloseTo(p);
    }
  });

  it('follows a downward drag and lightens the dim with it', () => {
    const f = sheetFrame(1, 300, 150, false);
    expect(f.translateY).toBe(150);
    expect(f.backdrop).toBeCloseTo(0.5);
    expect(sheetFrame(1, 300, -40, false).translateY).toBe(0);
  });

  it('uses a default travel before the sheet is measured', () => {
    expect(sheetFrame(0, 0, 0, false).translateY).toBe(UNMEASURED_TRAVEL);
  });
});

describe('shouldDismiss', () => {
  it('closes past a third of the height or on a fast flick', () => {
    expect(shouldDismiss(50, 0, 300)).toBe(false);
    expect(shouldDismiss(100, 0, 300)).toBe(true);
    expect(shouldDismiss(20, 1200, 300)).toBe(true);
    expect(shouldDismiss(4, 1200, 300)).toBe(false);
  });
});
