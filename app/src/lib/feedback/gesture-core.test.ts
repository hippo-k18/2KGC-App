import { describe, expect, it } from 'vitest';

import {
  HOLD_MS,
  IDLE,
  MOVE_SLOP,
  cancelGesture,
  holdComplete,
  nextGestureState,
  type GestureState,
  type TouchPoint,
} from './gesture-core';

const fingers = (n: number, dx = 0, dy = 0): TouchPoint[] =>
  Array.from({ length: n }, (_, i) => ({ id: i + 1, x: 100 + i * 60 + dx, y: 300 + dy }));

/** Feed a sequence of [touches, time] and return the final state. */
function run(steps: [TouchPoint[], number][], from: GestureState = IDLE): GestureState {
  return steps.reduce((s, [t, now]) => nextGestureState(s, t, now), from);
}

describe('three-finger long press', () => {
  it('fires after three still fingers are held for the hold time', () => {
    const s = run([[fingers(1), 0], [fingers(2), 10], [fingers(3), 20]]);
    expect(s.phase).toBe('armed');
    expect(holdComplete(s, 20 + HOLD_MS - 1)).toBe(false);
    expect(holdComplete(s, 20 + HOLD_MS)).toBe(true);
  });

  it('tolerates a resting hand drifting a little', () => {
    const s = run([[fingers(3), 0], [fingers(3, MOVE_SLOP - 2, 3), 200]]);
    expect(holdComplete(s, HOLD_MS)).toBe(true);
  });

  it('never arms for one or two fingers: scroll, swipe back, pinch', () => {
    for (const n of [1, 2]) {
      let s = run([[fingers(n), 0]]);
      for (let t = 0; t <= 2000; t += 50) s = nextGestureState(s, fingers(n, t / 10, t / 5), t);
      expect(holdComplete(s, 5000)).toBe(false);
    }
  });

  it('a three-finger scroll does not fire', () => {
    const s = run([[fingers(3), 0], [fingers(3, 0, 30), 100], [fingers(3, 0, 90), 700]]);
    expect(s.phase).toBe('spent');
    expect(holdComplete(s, 2000)).toBe(false);
  });

  it('a three-finger pinch does not fire', () => {
    const pinched: TouchPoint[] = [
      { id: 1, x: 100 + 40, y: 300 },
      { id: 2, x: 160, y: 300 },
      { id: 3, x: 220 - 40, y: 300 },
    ];
    const s = run([[fingers(3), 0], [pinched, 150]]);
    expect(holdComplete(s, 2000)).toBe(false);
  });

  it('a fourth finger, or one lifting, cancels until all are up', () => {
    let s = run([[fingers(3), 0], [fingers(4), 100]]);
    expect(s.phase).toBe('spent');
    s = run([[fingers(3), 300]], s);
    expect(holdComplete(s, 2000)).toBe(false);

    s = run([[fingers(3), 0], [fingers(2), 100], [fingers(3), 150]]);
    expect(holdComplete(s, 2000)).toBe(false);

    s = run([[[], 400], [fingers(3), 500]], s);
    expect(holdComplete(s, 500 + HOLD_MS)).toBe(true);
  });

  it('a swapped finger (same count, new id) does not count as the same hold', () => {
    const swapped = fingers(3).map((t, i) => (i === 2 ? { ...t, id: 99 } : t));
    const s = run([[fingers(3), 0], [swapped, 100]]);
    expect(holdComplete(s, 2000)).toBe(false);
  });

  it('a touch cancel drops the hold', () => {
    const s = cancelGesture(run([[fingers(3), 0]]));
    expect(holdComplete(s, 2000)).toBe(false);
    expect(cancelGesture(IDLE)).toBe(IDLE);
  });

  it('starting with three at once (all fingers land together) arms', () => {
    expect(run([[fingers(3), 0]]).phase).toBe('armed');
  });
});
