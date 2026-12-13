import { describe, expect, it } from 'vitest';
import { DEFAULT_GAMIFICATION, parseGamification } from '@kgc/shared';

import { leaderboardCsv, leaderboardRows, parseGamificationForm } from './gamification-core';

function form(values: Record<string, string>) {
  return { get: (name: string) => values[name] ?? null };
}

describe('the gamification form (T555)', () => {
  it('stores only what differs from the default, and keeps resetAtMs', () => {
    const r = parseGamificationForm(
      form({
        enabled: 'on',
        'points.post': '10', // the default
        'points.reply': '7',
        'caps.reply': '',
        'caps.reaction': '5',
        'points.profileComplete': '80',
        'caps.profileComplete': '9', // a once action has no cap; ignored
        prizes: '  A free ticket to KGC 2028\r\n',
        excludeSpeakers: 'on',
      }),
      { ...DEFAULT_GAMIFICATION, resetAtMs: 123 },
      456,
    );
    expect(r).toEqual({
      ok: true,
      values: {
        enabled: true,
        points: { reply: 7, profileComplete: 80 },
        caps: { reaction: 5 },
        prizes: 'A free ticket to KGC 2028',
        excludeStaff: false,
        excludeSpeakers: true,
        resetAtMs: 123,
        startsAtMs: 456,
      },
    });
    // What the app and the recompute read back is the same settings.
    if (r.ok) expect(parseGamification(r.values)).toEqual(r.values);
  });

  it('opens the scoring window the first time it is switched on, and keeps it (T564)', () => {
    const first = parseGamificationForm(form({ enabled: 'on' }), DEFAULT_GAMIFICATION, 1000);
    expect(first.ok && first.values.startsAtMs).toBe(1000);
    const off = parseGamificationForm(form({}), DEFAULT_GAMIFICATION, 1000);
    expect(off.ok && off.values.startsAtMs).toBe(0);
    const again = parseGamificationForm(form({ enabled: 'on' }), { ...DEFAULT_GAMIFICATION, startsAtMs: 500 }, 9000);
    expect(again.ok && again.values.startsAtMs).toBe(500);
    const offLater = parseGamificationForm(form({}), { ...DEFAULT_GAMIFICATION, startsAtMs: 500 }, 9000);
    expect(offLater.ok && offLater.values.startsAtMs).toBe(500);
  });

  it('refuses a negative, fractional or oversized value and saves nothing', () => {
    const r = parseGamificationForm(
      form({ 'points.post': '-1', 'caps.reply': '2.5', 'points.reaction': '1001', prizes: 'x'.repeat(1001) }),
      DEFAULT_GAMIFICATION,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.fieldErrors).sort()).toEqual(['caps.reply', 'points.post', 'points.reaction', 'prizes']);
    }
  });

  it('reads unticked boxes as off', () => {
    const r = parseGamificationForm(form({}), DEFAULT_GAMIFICATION);
    expect(r.ok && r.values).toMatchObject({ enabled: false, excludeStaff: false, excludeSpeakers: false });
  });
});

describe('the organizer leaderboard (T555)', () => {
  const people = new Map([
    ['a', { name: 'Ada', email: 'ada@example.com', company: 'Analytical' }],
    ['b', { name: 'Bo' }],
    ['s', { name: 'Staffer' }],
  ]);

  const rows = leaderboardRows(
    [
      { uid: 's', points: 90, rank: null, listed: false, unlistedReason: 'staff', breakdown: {} },
      { uid: 'b', points: 40, rank: 2, listed: false, unlistedReason: 'optedOut', breakdown: { post: { counted: 2, points: 20 } } },
      { uid: 'a', points: 60, rank: 1, listed: true, breakdown: { reply: { counted: 3, points: 15 } } },
      { uid: 'gone', points: 5, rank: null, listed: false, breakdown: {} },
    ],
    people,
  );

  it('puts ranked people first by rank, then the excluded by points, with the reason', () => {
    expect(rows.map((r) => [r.uid, r.rank, r.shown])).toEqual([
      ['a', 1, 'On the leaderboard'],
      ['b', 2, 'Opted out of the leaderboard'],
      ['s', null, 'Staff (excluded)'],
      ['gone', null, 'Not ranked'],
    ]);
    expect(rows[3].name).toBe('gone');
  });

  it('exports a CSV with the breakdown and the reason', () => {
    const csv = leaderboardCsv(rows);
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toMatch(/^Rank,Name,Email,Title,Company,Points,On the public leaderboard,Why not,/);
    expect(lines[1]).toMatch(/^1,Ada,ada@example.com,,Analytical,60,Yes,,/);
    expect(lines[2]).toContain('Opted out of the leaderboard');
    expect(lines).toHaveLength(5);
  });
});
