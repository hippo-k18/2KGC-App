import { describe, expect, it } from 'vitest';

import {
  BANNER_MIN_GAP_MS,
  bannerTarget,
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

describe('planBanners (T539: no bombardment)', () => {
  const HOUR = 60 * 60_000;

  it('plans nothing before the list has been delivered once', () => {
    // Build 8 planned a first run against the empty list of the first frame,
    // stored a mark of 0, then showed the whole list as news.
    expect(planBanners({ items: null, mark: null, nowMs: T0 })).toEqual({ show: null, mark: null, retryAtMs: null });
  });

  it('on first entry marks everything already there as seen and shows nothing, however recent', () => {
    const plan = planBanners({
      items: [item('old', -30 * 60), item('a', -60), item('b', -1)],
      mark: null,
      nowMs: T0,
    });
    expect(plan.show).toBeNull();
    expect(plan.mark).toBe(T0 - 60_000);
  });

  it('on first entry with no announcements, the first one that arrives later shows', () => {
    const first = planBanners({ items: [], mark: null, nowMs: T0 });
    expect(first.mark).toBe(0);
    const later = planBanners({ items: [item('new', 5)], mark: first.mark, nowMs: T0 + 6 * 60_000 });
    expect(later.show?.id).toBe('new');
  });

  it('a catch-up is one banner: the newest, with "+N more" for the rest, however old', () => {
    const mark = T0 - 48 * HOUR;
    const plan = planBanners({
      items: [item('a', -40 * 60), item('b', -60), item('c', -30), item('d', -10)],
      mark,
      nowMs: T0,
    });
    expect(plan.show?.id).toBe('d');
    expect(plan.show?.more).toBe(3);
    expect(moreLabel(plan.show?.more)).toBe('+3 more in Announcements');
  });

  it('one new item shows on its own, without "+N more"', () => {
    const plan = planBanners({ items: [item('a', -60), item('b', 1)], mark: T0 - 60 * 60_000, nowMs: T0 + 2 * 60_000 });
    expect(plan.show?.id).toBe('b');
    expect(plan.show?.more).toBeUndefined();
  });

  it('at most one banner per 30 s; what arrives in between is folded into the next', () => {
    const shownAt = T0;
    const mark = T0 - 1;
    // Three auto-replies land 5, 10 and 20 s after a banner went up.
    const items = [item('r1', 5 / 60), item('r2', 10 / 60), item('r3', 20 / 60)];
    const held = planBanners({ items, mark, nowMs: T0 + 21_000, lastShownAtMs: shownAt });
    expect(held.show).toBeNull();
    expect(held.retryAtMs).toBe(shownAt + BANNER_MIN_GAP_MS);
    const next = planBanners({ items, mark, nowMs: shownAt + BANNER_MIN_GAP_MS, lastShownAtMs: shownAt });
    expect(next.show?.id).toBe('r3');
    expect(next.show?.more).toBe(2);
  });

  it('a burst produces at most one banner per gap over a whole minute', () => {
    let mark: number | null = null;
    let last: number | null = null;
    const shown: string[] = [];
    const items: BannerItem[] = [];
    mark = planBanners({ items, mark: null, nowMs: T0 }).mark;
    for (let s = 1; s <= 60; s += 1) {
      items.push(item(`m${s}`, s / 60));
      const plan = planBanners({ items, mark, nowMs: T0 + s * 1000, lastShownAtMs: last });
      if (plan.show) {
        shown.push(plan.show.id);
        last = T0 + s * 1000;
        mark = markAfterShow(mark, plan.show);
      }
    }
    expect(shown.length).toBeLessThanOrEqual(2);
  });

  it('skips what is already on screen', () => {
    const plan = planBanners({ items: [item('a', 1)], mark: T0, nowMs: T0 + 120_000, skip: new Set(['a']) });
    expect(plan.show).toBeNull();
  });

  it('waits for a pending write to get its server time', () => {
    const plan = planBanners({ items: [item('pending', null)], mark: T0, nowMs: T0 });
    expect(plan.show).toBeNull();
  });
});

describe('markAfterShow', () => {
  it('moves the mark only when a banner is shown, so a kill before that loses nothing', () => {
    const items = [item('a', 1), item('b', 2), item('c', 3)];
    const plan = planBanners({ items, mark: T0, nowMs: T0 + 5 * 60_000 });
    expect(plan.mark).toBeNull();
    // Not shown (the app died): next open plans the same banner again.
    expect(planBanners({ items, mark: T0, nowMs: T0 + 6 * 60_000 }).show?.id).toBe('c');
  });

  it('never repeats once shown, and covers what "+N more" folded in', () => {
    const many = Array.from({ length: 5 }, (_, i) => item(`n${i}`, i + 1));
    const shown = planBanners({ items: many, mark: T0, nowMs: T0 + 9 * 60_000 }).show!;
    expect(shown.more).toBe(4);
    const mark = markAfterShow(T0, shown);
    expect(planBanners({ items: many, mark, nowMs: T0 + 10 * 60_000 }).show).toBeNull();
  });

  it('never moves backwards, and ignores the preview', () => {
    expect(markAfterShow(T0 + 10, item('a', 0))).toBe(T0 + 10);
    expect(markAfterShow(T0, previewBanner('1')!)).toBe(T0);
    expect(markAfterShow(null, item('a', 1))).toBe(T0 + 60_000);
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
