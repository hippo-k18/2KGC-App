/**
 * The gamification arithmetic (T555): parsing the organizer's settings, the
 * score from a list of actions, ranks, a complete profile, and the phone's
 * prediction for the points toast. The server recompute and the phone both
 * lean on these, so they are pinned here.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_GAMIFICATION,
  ENGAGEMENT_ACTIONS,
  ENGAGEMENT_MAX_CAP,
  ENGAGEMENT_MAX_POINTS,
  ENGAGEMENT_PRIZES_MAX,
  ENGAGEMENT_CLOCK_SKEW_MS,
  computeScores,
  dayIn,
  effectiveActions,
  isProfileComplete,
  parseGamification,
  predictPoints,
  rankScores,
  type EngagementAction,
  type EngagementEvent,
  type GamificationSettings,
} from './engagement.js';

const TZ = 'America/New_York';
// Thursday 10 December 2026, 15:00 in New York (EST, UTC-5).
const NOW = Date.UTC(2026, 11, 10, 20, 0);
const H = 3_600_000;
const ON: GamificationSettings = { ...DEFAULT_GAMIFICATION, enabled: true };
const def = (k: EngagementAction) => ENGAGEMENT_ACTIONS.find((a) => a.key === k)!;
const ev = (uid: string, action: EngagementAction, atMs: number): EngagementEvent => ({ uid, action, atMs });
const many = (uid: string, action: EngagementAction, n: number, from: number, step = 60_000) =>
  Array.from({ length: n }, (_, i) => ev(uid, action, from + i * step));

describe('parseGamification', () => {
  it('falls back to the defaults for nothing or junk', () => {
    expect(parseGamification(undefined)).toEqual(DEFAULT_GAMIFICATION);
    expect(parseGamification(null)).toEqual(DEFAULT_GAMIFICATION);
    expect(parseGamification('on')).toEqual(DEFAULT_GAMIFICATION);
    expect(parseGamification({ enabled: 'yes', points: 'x', caps: 3, prizes: 7 })).toEqual(DEFAULT_GAMIFICATION);
  });

  it('is on only for a real true', () => {
    expect(parseGamification({ enabled: true }).enabled).toBe(true);
    expect(parseGamification({ enabled: 1 }).enabled).toBe(false);
  });

  it('keeps known actions, rounds and clamps values, drops unknown keys', () => {
    const s = parseGamification({
      points: { post: 12.6, reply: -4, reaction: '3', question: 'lots', nonsense: 50, message: 99_999 },
      caps: { post: 2, reply: ENGAGEMENT_MAX_CAP + 5 },
    });
    expect(s.points).toEqual({ post: 13, reply: 0, reaction: 3, message: ENGAGEMENT_MAX_POINTS });
    expect(s.caps).toEqual({ post: 2, reply: ENGAGEMENT_MAX_CAP });
  });

  it('caps the prizes text and defaults excludeStaff to on', () => {
    const s = parseGamification({ prizes: 'x'.repeat(ENGAGEMENT_PRIZES_MAX + 10) });
    expect(s.prizes).toHaveLength(ENGAGEMENT_PRIZES_MAX);
    expect(s.excludeStaff).toBe(true);
    expect(parseGamification({ excludeStaff: false }).excludeStaff).toBe(false);
    expect(parseGamification({ excludeSpeakers: true }).excludeSpeakers).toBe(true);
  });

  it('reads startsAtMs as a non-negative whole number, 0 when absent', () => {
    expect(parseGamification({ startsAtMs: NOW }).startsAtMs).toBe(NOW);
    expect(parseGamification({ startsAtMs: -5 }).startsAtMs).toBe(0);
    expect(parseGamification({}).startsAtMs).toBe(0);
  });

  it('reads resetAtMs as a non-negative whole number', () => {
    expect(parseGamification({ resetAtMs: NOW }).resetAtMs).toBe(NOW);
    expect(parseGamification({ resetAtMs: -5 }).resetAtMs).toBe(0);
    expect(parseGamification({ resetAtMs: 'soon' }).resetAtMs).toBe(0);
  });

  it('effectiveActions lays the organizer values over the defaults, and a once cap stays 1', () => {
    const acts = effectiveActions({ ...ON, points: { post: 25 }, caps: { post: 1, profileComplete: 9 } });
    expect(acts.find((a) => a.key === 'post')).toMatchObject({ points: 25, cap: 1 });
    expect(acts.find((a) => a.key === 'reply')).toMatchObject({ points: def('reply').points, cap: def('reply').cap });
    expect(acts.find((a) => a.key === 'profileComplete')!.cap).toBe(1);
  });
});

describe('computeScores', () => {
  it('counts a once action once', () => {
    const s = computeScores([ev('a', 'profileComplete', NOW - 3 * H), ev('a', 'profileComplete', NOW - H)], ON, TZ, NOW);
    expect(s.get('a')!.points).toBe(def('profileComplete').points);
    expect(s.get('a')!.breakdown.profileComplete).toEqual({ counted: 1, points: def('profileComplete').points });
    // A once action is not "today".
    expect(s.get('a')!.today.profileComplete).toBeUndefined();
  });

  it('caps a daily action per day', () => {
    const cap = def('post').cap;
    const s = computeScores(many('a', 'post', cap + 3, NOW - 4 * H), ON, TZ, NOW).get('a')!;
    expect(s.breakdown.post).toEqual({ counted: cap, points: cap * def('post').points });
    expect(s.today.post).toBe(cap);
  });

  it('splits days at midnight in New York, not UTC', () => {
    // 23:30 and 00:30 New York time on either side of midnight: two days.
    const before = Date.UTC(2026, 11, 10, 4, 30); // 9 Dec 23:30 EST
    const after = Date.UTC(2026, 11, 10, 5, 30); // 10 Dec 00:30 EST
    expect(dayIn(before, TZ)).toBe('2026-12-09');
    expect(dayIn(after, TZ)).toBe('2026-12-10');
    const caps = { ...ON, caps: { post: 1 } };
    const s = computeScores([ev('a', 'post', before), ev('a', 'post', after)], caps, TZ, NOW).get('a')!;
    expect(s.breakdown.post!.counted).toBe(2);
    expect(s.today.post).toBe(1);
    // In UTC the same two are one day, so the cap of 1 keeps one.
    expect(computeScores([ev('a', 'post', before), ev('a', 'post', after)], caps, 'UTC', NOW).get('a')!.breakdown.post!.counted).toBe(1);
  });

  it('counts the earliest actions toward a cap whatever the input order', () => {
    const list = many('a', 'reply', 12, NOW - 5 * H).reverse();
    const s = computeScores(list, ON, TZ, NOW).get('a')!;
    expect(s.breakdown.reply!.counted).toBe(def('reply').cap);
  });

  it('ignores actions before resetAtMs', () => {
    const reset = { ...ON, resetAtMs: NOW - 2 * H };
    const s = computeScores([ev('a', 'post', NOW - 3 * H), ev('a', 'post', NOW - H), ev('b', 'reply', NOW - 5 * H)], reset, TZ, NOW);
    expect(s.get('a')!.points).toBe(def('post').points);
    expect(s.has('b')).toBe(false);
  });

  it('ignores actions before the scoring window opened (T564)', () => {
    const opened = { ...ON, startsAtMs: NOW - 2 * H };
    const s = computeScores([ev('a', 'post', NOW - 3 * H), ev('a', 'post', NOW - H), ev('b', 'reply', NOW - 30 * 24 * H)], opened, TZ, NOW);
    expect(s.get('a')!.points).toBe(def('post').points);
    expect(s.has('b')).toBe(false);
  });

  it('ignores actions dated in the future, beyond clock skew (T568)', () => {
    const s = computeScores(
      [
        ev('a', 'post', NOW + 30 * 24 * H),
        ev('a', 'post', NOW + ENGAGEMENT_CLOCK_SKEW_MS + 1),
        ev('a', 'post', NOW + ENGAGEMENT_CLOCK_SKEW_MS),
        ev('b', 'connection', NOW + 99 * 24 * H),
        ev('b', 'connection', Number.NaN),
      ],
      ON, TZ, NOW,
    );
    expect(s.get('a')!.breakdown.post!.counted).toBe(1);
    expect(s.has('b')).toBe(false);
  });

  it('a past spread over invented days counts nothing before the window (the T568 attack)', () => {
    const opened = { ...ON, startsAtMs: NOW - 4 * H };
    const fake = Array.from({ length: 600 }, (_, i) => ev('a', 'connection', NOW - (1 + (i % 60)) * 24 * H));
    const s = computeScores([...fake, ev('a', 'connection', NOW - H)], opened, TZ, NOW).get('a')!;
    expect(s.breakdown.connection!.counted).toBe(1);
  });

  it('follows organizer-changed values and caps', () => {
    const custom = { ...ON, points: { post: 7, reaction: 0 }, caps: { post: 2 } };
    const s = computeScores([...many('a', 'post', 4, NOW - 4 * H), ...many('a', 'reaction', 3, NOW - 4 * H)], custom, TZ, NOW).get('a')!;
    expect(s.breakdown.post).toEqual({ counted: 2, points: 14 });
    expect(s.breakdown.reaction).toEqual({ counted: 3, points: 0 });
    expect(s.points).toBe(14);
  });

  it('keeps people apart and sums actions', () => {
    const s = computeScores(
      [ev('a', 'post', NOW - H), ev('a', 'question', NOW - H), ev('b', 'pollVote', NOW - H)],
      ON,
      TZ,
      NOW,
    );
    expect(s.get('a')!.points).toBe(def('post').points + def('question').points);
    expect(s.get('b')!.points).toBe(def('pollVote').points);
  });

  it('is the same for the same input (idempotent)', () => {
    const list = [...many('a', 'post', 8, NOW - 30 * H, 3 * H), ...many('b', 'message', 15, NOW - 10 * H, H / 2)];
    expect(computeScores(list, ON, TZ, NOW)).toEqual(computeScores([...list].reverse(), ON, TZ, NOW));
  });
});

describe('rankScores', () => {
  it('ranks highest first, ties share a rank, then skip', () => {
    const r = rankScores([
      { uid: 'c', points: 10 },
      { uid: 'a', points: 30 },
      { uid: 'd', points: 20 },
      { uid: 'b', points: 20 },
      { uid: 'e', points: 5 },
    ]);
    expect(r.map((x) => [x.uid, x.rank])).toEqual([
      ['a', 1],
      ['b', 2],
      ['d', 2],
      ['c', 4],
      ['e', 5],
    ]);
  });

  it('leaves out people at 0 points', () => {
    expect(rankScores([{ uid: 'a', points: 0 }, { uid: 'b', points: 1 }]).map((x) => x.uid)).toEqual(['b']);
  });

  it('keeps extra fields', () => {
    expect(rankScores([{ uid: 'a', points: 3, name: 'Ada' }])[0]).toEqual({ uid: 'a', points: 3, name: 'Ada', rank: 1 });
  });
});

describe('isProfileComplete', () => {
  const full = { name: 'Ada', title: 'Engineer', company: 'Acme', photoURL: 'https://x/y.jpg', bio: 'Hi', interests: [] };
  it('needs a name, title, company and photo, plus a bio or an interest', () => {
    expect(isProfileComplete(full)).toBe(true);
    expect(isProfileComplete({ ...full, bio: '', interests: ['Graphs'] })).toBe(true);
    expect(isProfileComplete({ ...full, bio: '  ', interests: [] })).toBe(false);
    for (const k of ['name', 'title', 'company', 'photoURL'] as const) {
      expect(isProfileComplete({ ...full, [k]: '' }), k).toBe(false);
      expect(isProfileComplete({ ...full, [k]: undefined }), k).toBe(false);
    }
  });
});

describe('predictPoints', () => {
  const today = dayIn(NOW, TZ);
  it('is 0 when gamification is off', () => {
    expect(predictPoints('post', DEFAULT_GAMIFICATION, null, today)).toBe(0);
  });

  it('pays a once action only the first time', () => {
    expect(predictPoints('firstPost', ON, null, today)).toBe(def('firstPost').points);
    expect(predictPoints('firstPost', ON, { breakdown: { firstPost: { counted: 1, points: 30 } }, today: {}, day: today }, today)).toBe(0);
    expect(predictPoints('firstPost', ON, null, today, 1)).toBe(0);
  });

  it('stops at the daily cap, counting pending actions too', () => {
    const cap = def('post').cap;
    const score = { breakdown: {}, today: { post: cap - 1 }, day: today };
    expect(predictPoints('post', ON, score, today)).toBe(def('post').points);
    expect(predictPoints('post', ON, score, today, 1)).toBe(0);
    expect(predictPoints('post', ON, { ...score, today: { post: cap } }, today)).toBe(0);
  });

  it('treats a score from another day as a fresh day', () => {
    const score = { breakdown: {}, today: { post: 99 }, day: '2026-12-09' };
    expect(predictPoints('post', ON, score, today)).toBe(def('post').points);
  });

  it('uses the organizer values, and 0 points earns nothing', () => {
    expect(predictPoints('post', { ...ON, points: { post: 40 } }, null, today)).toBe(40);
    expect(predictPoints('post', { ...ON, points: { post: 0 } }, null, today)).toBe(0);
    expect(predictPoints('post', { ...ON, caps: { post: 0 } }, null, today)).toBe(0);
  });
});
