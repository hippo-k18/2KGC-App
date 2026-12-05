import { describe, expect, it } from 'vitest';

import {
  HOLD_MS,
  IDLE,
  MOVE_SLOP,
  STAGGER_MS,
  TAP_MAX_MS,
  cancelGesture,
  holdComplete,
  stepGesture,
  type GestureState,
  type TouchPoint,
} from './gesture-core';

/** Fingers 1..n, each 60pt apart, optionally all moved by (dx, dy). */
const fingers = (n: number, dx = 0, dy = 0): TouchPoint[] =>
  Array.from({ length: n }, (_, i) => ({ id: i + 1, x: 100 + i * 60 + dx, y: 300 + dy }));
/** Only the given finger ids, at their home positions. */
const only = (...ids: number[]): TouchPoint[] => fingers(3).filter((f) => ids.includes(Number(f.id)));

/** Feed [touches, time] steps; return the final state and every time it fired. */
function run(steps: [TouchPoint[], number][], from: GestureState = IDLE) {
  let state = from;
  const fired: number[] = [];
  for (const [t, now] of steps) {
    const r = stepGesture(state, t, now);
    state = r.state;
    if (r.fire) fired.push(now);
  }
  return { state, fired };
}

describe('three-finger tap (T509)', () => {
  it('fires when three fingers land together and lift together', () => {
    const { fired } = run([[fingers(3), 0], [[], 120]]);
    expect(fired).toEqual([120]);
  });

  it('fires for real fingers: landing one by one and lifting one by one', () => {
    const { fired } = run([
      [only(1), 0],
      [only(1, 2), 40],
      [fingers(3), 90],
      [only(1, 3), 210],
      [only(3), 240],
      [[], 260],
    ]);
    expect(fired).toEqual([260]);
  });

  it('tolerates a resting hand drifting a little', () => {
    const { fired } = run([[fingers(3), 0], [fingers(3, MOVE_SLOP - 2, 3), 80], [[], 150]]);
    expect(fired).toEqual([150]);
  });

  it('does not fire when the third finger is too late', () => {
    const { fired } = run([[only(1, 2), 0], [fingers(3), STAGGER_MS + 1], [[], STAGGER_MS + 100]]);
    expect(fired).toEqual([]);
  });

  it('does not fire when the tap is too slow', () => {
    // Fingers lift (so no hold), but only after the tap window.
    const { fired } = run([[fingers(3), 0], [only(1), 300], [[], TAP_MAX_MS + 1]]);
    expect(fired).toEqual([]);
  });

  it('never fires for one or two fingers: taps, scrolls, pinch, swipe back', () => {
    for (const n of [1, 2]) {
      expect(run([[fingers(n), 0], [[], 80]]).fired).toEqual([]);
      expect(run([[fingers(n), 0], [fingers(n, 0, 200), 100], [[], 150]]).fired).toEqual([]);
    }
  });

  it('never fires for a three-finger scroll or pinch', () => {
    expect(run([[fingers(3), 0], [fingers(3, 0, MOVE_SLOP + 1), 60], [[], 120]]).fired).toEqual([]);
  });

  it('never fires with a fourth finger', () => {
    expect(run([[fingers(3), 0], [fingers(4), 30], [fingers(3), 60], [[], 90]]).fired).toEqual([]);
  });

  it('never fires when a finger lifts before the third lands', () => {
    expect(run([[only(1, 2), 0], [only(1), 30], [only(1, 3), 60], [fingers(3), 80], [[], 120]]).fired).toEqual([]);
  });

  it('never fires when a finger comes back down while lifting', () => {
    expect(run([[fingers(3), 0], [only(1, 2), 50], [fingers(3), 80], [[], 120]]).fired).toEqual([]);
  });

  it('a new tap after a spent one works', () => {
    const spent = run([[fingers(4), 0], [[], 50]]);
    expect(run([[fingers(3), 100], [[], 200]], spent.state).fired).toEqual([200]);
  });
});

describe('three-finger hold', () => {
  it('completes after three still fingers are held for the hold time', () => {
    const { state } = run([[only(1), 0], [only(1, 2), 10], [fingers(3), 20]]);
    expect(state.phase).toBe('armed');
    expect(holdComplete(state, 20 + HOLD_MS - 1)).toBe(false);
    expect(holdComplete(state, 20 + HOLD_MS)).toBe(true);
  });

  it('does not complete once a finger has lifted', () => {
    const { state } = run([[fingers(3), 0], [only(1, 2), 100]]);
    expect(holdComplete(state, HOLD_MS + 100)).toBe(false);
  });

  it('does not complete after travel', () => {
    const { state } = run([[fingers(3), 0], [fingers(3, MOVE_SLOP + 5, 0), 100]]);
    expect(holdComplete(state, HOLD_MS + 100)).toBe(false);
  });

  it('a hold that ran long does not also fire as a tap on lift', () => {
    // The layer marks it spent when the hold fires; lifting then fires nothing.
    expect(run([[[], 0]], { phase: 'spent' }).fired).toEqual([]);
  });
});

describe('cancel', () => {
  it('a touch cancel spends a gesture in progress and leaves idle alone', () => {
    const { state } = run([[fingers(3), 0]]);
    expect(cancelGesture(state).phase).toBe('spent');
    expect(cancelGesture(IDLE)).toBe(IDLE);
    expect(run([[[], 10]], cancelGesture(state)).fired).toEqual([]);
  });
});
