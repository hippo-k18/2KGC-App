import { describe, expect, it } from 'vitest';

import {
  BANNER_QUEUE_MAX,
  bannerTarget,
  enqueueBanners,
  markAfterShow,
  moreLabel,
  parseMark,
  planBanners,
  previewBanner,
  type BannerItem,
} from './banner-core';

const T0 = Date.UTC(2027, 4, 4, 14, 0);
const item = (id: string, minutes: number | null, extra: Partial<BannerItem> = {}): BannerItem => ({
  id,
  title: id,
  body: '',
  createdAtMs: minutes === null ? null : T0 + minutes * 60_000,
  ...extra,
});

describe('planBanners', () => {
  const HOUR = 60 * 60_000;

  it('on a first run shows only the last 24 hours, oldest first', () => {
    const plan = planBanners({
      items: [item('old', -30 * 60), item('a', -60), item('b', -10)],
      mark: null,
      nowMs: T0,
    });
    expect(plan.enqueue.map((i) => i.id)).toEqual(['a', 'b']);
    // The mark waits for a banner to be shown.
    expect(plan.mark).toBeNull();
  });

  it('on a first run with nothing recent sets the mark at once, so the backlog never shows', () => {
    const plan = planBanners({ items: [item('old', -30 * 60), item('older', -40 * 60)], mark: null, nowMs: T0 });
    expect(plan.enqueue).toEqual([]);
    expect(plan.mark).toBe(T0 - 30 * HOUR);
    const later = planBanners({ items: [item('old', -30 * 60), item('new', 1)], mark: plan.mark, nowMs: T0 + 2 * 60_000 });
    expect(later.enqueue.map((i) => i.id)).toEqual(['new']);
  });

  it('on a first run with no announcements at all, the first one that arrives shows', () => {
    const first = planBanners({ items: [], mark: null, nowMs: T0 });
    expect(first.mark).toBe(0);
    const next = planBanners({ items: [item('a', 1)], mark: first.mark, nowMs: T0 + 2 * 60_000 });
    expect(next.enqueue.map((i) => i.id)).toEqual(['a']);
  });

  it('catches up on everything newer than the mark after the app was closed, however old', () => {
    const plan = planBanners({
      items: [item('c', 30), item('a', 10), item('b', 20)],
      mark: T0 + 10 * 60_000,
      nowMs: T0 + 3 * 24 * HOUR,
    });
    expect(plan.enqueue.map((i) => i.id)).toEqual(['b', 'c']);
  });

  it('shows the newest three and folds the rest into "+N more" on the last', () => {
    const many = Array.from({ length: 6 }, (_, i) => item(`n${i}`, i + 1));
    const plan = planBanners({ items: many, mark: T0, nowMs: T0 + HOUR });
    expect(plan.enqueue).toHaveLength(BANNER_QUEUE_MAX);
    expect(plan.enqueue.map((i) => i.id)).toEqual(['n3', 'n4', 'n5']);
    expect(plan.enqueue.map((i) => i.more)).toEqual([undefined, undefined, 3]);
    expect(moreLabel(plan.enqueue[2].more)).toBe('+3 more in Announcements');
    expect(moreLabel(undefined)).toBe('');
  });

  it('skips what is already queued or on screen', () => {
    const plan = planBanners({
      items: [item('a', 1), item('b', 2)],
      mark: T0,
      nowMs: T0 + 3 * 60_000,
      skip: new Set(['a']),
    });
    expect(plan.enqueue.map((i) => i.id)).toEqual(['b']);
  });

  it('waits for a pending write to get its server time', () => {
    const plan = planBanners({ items: [item('p', null)], mark: T0, nowMs: T0 });
    expect(plan.enqueue).toEqual([]);
  });
});

describe('markAfterShow', () => {
  it('moves the mark only as banners are shown, so a crash mid-queue loses nothing', () => {
    const items = [item('a', 1), item('b', 2), item('c', 3)];
    const plan = planBanners({ items, mark: T0, nowMs: T0 + 5 * 60_000 });
    // Shown "a", then the app dies.
    const mark = markAfterShow(T0, plan.enqueue[0]);
    const reopened = planBanners({ items, mark, nowMs: T0 + 6 * 60_000 });
    expect(reopened.enqueue.map((i) => i.id)).toEqual(['b', 'c']);
  });

  it('never repeats once shown, and covers what "+N more" folded in', () => {
    const many = Array.from({ length: 5 }, (_, i) => item(`n${i}`, i + 1));
    let mark: number | null = T0;
    for (const shown of planBanners({ items: many, mark, nowMs: T0 + 9 * 60_000 }).enqueue) {
      mark = markAfterShow(mark, shown);
    }
    expect(planBanners({ items: many, mark, nowMs: T0 + 10 * 60_000 }).enqueue).toEqual([]);
  });

  it('never moves backwards, and ignores the preview', () => {
    expect(markAfterShow(T0 + 10, item('a', 0))).toBe(T0 + 10);
    expect(markAfterShow(T0, previewBanner('1')!)).toBe(T0);
    expect(markAfterShow(null, item('a', 1))).toBe(T0 + 60_000);
  });
});

describe('enqueueBanners', () => {
  it('appends one at a time, never twice', () => {
    const q = enqueueBanners([item('a', 1)], [item('a', 1), item('b', 2), item('b', 2)]);
    expect(q.map((i) => i.id)).toEqual(['a', 'b']);
  });
});

describe('bannerTarget', () => {
  it('opens a listed sponsor for a sponsor message, and Announcements otherwise', () => {
    const listed = (id: string) => id === 'acme';
    expect(bannerTarget(item('s', 1, { sponsorId: 'acme' }), listed)).toEqual({ kind: 'sponsor', id: 'acme' });
    expect(bannerTarget(item('h', 1, { sponsorId: 'hidden' }), listed)).toEqual({ kind: 'announcements' });
    expect(bannerTarget(item('a', 1), listed)).toEqual({ kind: 'announcements' });
    expect(bannerTarget(item('m', 1, { sponsorId: 'acme', more: 2 }), listed)).toEqual({ kind: 'announcements' });
  });
});

describe('parseMark', () => {
  it('reads a stored number and treats anything else as no mark', () => {
    expect(parseMark('1700000000000')).toBe(1700000000000);
    expect(parseMark('0')).toBe(0);
    expect(parseMark(null)).toBeNull();
    expect(parseMark('nope')).toBeNull();
    expect(parseMark('-5')).toBeNull();
  });
});

describe('previewBanner', () => {
  it('is off unless the flag asks for it', () => {
    expect(previewBanner(undefined)).toBeNull();
    expect(previewBanner('')).toBeNull();
    expect(previewBanner('0')).toBeNull();
  });
  it('shows a sample sponsor message or announcement, with no em dashes', () => {
    expect(previewBanner('1')?.sponsorId).toBe('demo-spn-quillmesh');
    expect(previewBanner('sponsor')?.sponsorId).toBe('demo-spn-quillmesh');
    expect(previewBanner('announcement')?.sponsorId).toBeUndefined();
    expect(JSON.stringify([previewBanner('1'), previewBanner('announcement')])).not.toMatch(/[–—]/);
  });
});
