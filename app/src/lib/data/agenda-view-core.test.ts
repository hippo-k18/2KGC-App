import { describe, expect, it } from 'vitest';

import { FOLD_OPEN, foldFrame, hiddenSummary, planHideUnadded } from './agenda-view-core';

const slots = [
  { title: '9:00 AM', data: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
  { title: '10:00 AM', data: [{ id: 'd' }, { id: 'e' }] },
];

describe('planHideUnadded', () => {
  it('folds nothing when the switch is off', () => {
    const plan = planHideUnadded(slots, new Set(['b']), false);
    expect(plan.shown).toBe(5);
    expect(plan.total).toBe(5);
    expect(plan.slots.every((s) => !s.hidden)).toBe(true);
    expect(plan.slots[0].rows.get('a')).toEqual({ hidden: false, first: true, last: false });
    expect(plan.slots[0].rows.get('c')).toEqual({ hidden: false, first: false, last: true });
  });

  it('folds sessions you have not added and keeps every row in the list', () => {
    const plan = planHideUnadded(slots, new Set(['b']), true);
    expect(plan.shown).toBe(1);
    expect(plan.slots[0].data).toHaveLength(3);
    expect(plan.slots[0].rows.get('a')?.hidden).toBe(true);
    expect(plan.slots[0].rows.get('c')?.hidden).toBe(true);
  });

  it('moves the rounded corners to the rows still showing', () => {
    const plan = planHideUnadded(slots, new Set(['b']), true);
    expect(plan.slots[0].rows.get('b')).toEqual({ hidden: false, first: true, last: true });
    const two = planHideUnadded(slots, new Set(['b', 'c']), true);
    expect(two.slots[0].rows.get('b')).toEqual({ hidden: false, first: true, last: false });
    expect(two.slots[0].rows.get('c')).toEqual({ hidden: false, first: false, last: true });
  });

  it('folds a time slot with nothing added in it', () => {
    const plan = planHideUnadded(slots, new Set(['b']), true);
    expect(plan.slots[0].hidden).toBe(false);
    expect(plan.slots[1].hidden).toBe(true);
  });

  it('ignores saved ids that are not on the list', () => {
    const plan = planHideUnadded(slots, new Set(['zzz']), true);
    expect(plan.shown).toBe(0);
    expect(plan.slots.every((s) => s.hidden)).toBe(true);
  });
});

describe('hiddenSummary', () => {
  it('says how many are left showing, only when on', () => {
    expect(hiddenSummary(2, 14, true)).toBe('2 of 14 sessions');
    expect(hiddenSummary(1, 1, true)).toBe('1 of 1 session');
    expect(hiddenSummary(2, 14, false)).toBeNull();
    expect(hiddenSummary(0, 0, true)).toBeNull();
  });
});

describe('foldFrame (T495 must fix 2: "Only my sessions" off restores every row)', () => {
  const KEYS = ['maxHeight', 'opacity', 'transform'];

  it('sets every key on every frame, so no stale value survives', () => {
    for (const natural of [0, 72]) {
      for (const p of [-0.1, 0, 0.3, 0.5, 0.9, 1, 1.08]) {
        expect(Object.keys(foldFrame(p, natural)).sort()).toEqual(KEYS);
      }
    }
  });

  it('opens a row that mounted folded and was never measured', () => {
    expect(foldFrame(0, 0)).toMatchObject({ maxHeight: 0, opacity: 0 });
    expect(foldFrame(1, 0)).toMatchObject({ maxHeight: FOLD_OPEN, opacity: 1 });
  });

  it('folds a measured row smoothly and lifts the limit once open', () => {
    expect(foldFrame(0, 80).maxHeight).toBe(0);
    expect(foldFrame(0.5, 80).maxHeight).toBe(40);
    expect(foldFrame(1, 80)).toMatchObject({ maxHeight: FOLD_OPEN, opacity: 1 });
    // A spring overshoot stays open, never taller than open.
    expect(foldFrame(1.1, 80).maxHeight).toBe(FOLD_OPEN);
  });

  it('Reduce Motion jumps straight between the two ends', () => {
    expect(foldFrame(1, 0).opacity).toBe(1);
    expect(foldFrame(0, 50)).toMatchObject({ maxHeight: 0, opacity: 0 });
  });
});
