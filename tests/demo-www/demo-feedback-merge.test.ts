/**
 * The dashboard's App Feedback page with Demo Conference feedback merged in
 * (T522): demo rows are marked, have no screenshot, are counted and filtered,
 * and with none the live result is returned untouched.
 */
import { describe, expect, it } from 'vitest';

import { mergeDemoFeedback, type FeedbackRow } from '../../apps/organizer/src/lib/app-feedback-core';

function row(id: string, createdAtMs: number, status: 'new' | 'done' = 'new', hasImage = true): FeedbackRow {
  return {
    id,
    uid: 'u',
    sender: 'S',
    comment: '',
    screen: '/',
    device: 'iPhone',
    version: '',
    status,
    createdAtMs,
    hasImage,
  };
}

describe('mergeDemoFeedback', () => {
  const live = { rows: [row('l1', 300), row('l2', 100, 'done')], counts: { new: 1, done: 1 } };

  it('returns the live result itself when there is no demo feedback', () => {
    expect(mergeDemoFeedback(live, [], undefined)).toBe(live);
  });

  it('marks demo rows, drops their screenshot, sorts newest first and sums the counts', () => {
    const out = mergeDemoFeedback(live, [row('d1', 200), row('d2', 50, 'done')], undefined);
    expect(out.rows.map((r) => r.id)).toEqual(['l1', 'd1', 'l2', 'd2']);
    expect(out.rows.filter((r) => r.demo).map((r) => r.id)).toEqual(['d1', 'd2']);
    expect(out.rows.filter((r) => r.demo).every((r) => r.hasImage === false)).toBe(true);
    expect(out.rows.find((r) => r.id === 'l1')?.demo).toBeUndefined();
    expect(out.counts).toEqual({ new: 2, done: 2 });
  });

  it('filters demo rows by the same status tab', () => {
    const liveNew = { rows: [row('l1', 300)], counts: { new: 1, done: 1 } };
    const out = mergeDemoFeedback(liveNew, [row('d1', 200), row('d2', 50, 'done')], 'new');
    expect(out.rows.map((r) => r.id)).toEqual(['l1', 'd1']);
    expect(out.counts).toEqual({ new: 2, done: 2 });
  });
});
