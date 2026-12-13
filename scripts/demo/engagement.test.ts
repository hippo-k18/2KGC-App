/**
 * The Demo Conference leaderboard (T555): the seed turns gamification on, and
 * the real scoring over the seed's own documents plus the sample people's
 * made-up day gives a board that looks like a busy event.
 */
import { COLLECTIONS, TIME_ZONE, computeScores, parseGamification, rankScores } from '@kgc/shared';
import { describe, expect, it } from 'vitest';

import { GAMIFICATION_SETTINGS_KEY, eventsFromDocs, regToUidFromUsers } from '../src/lib/engagement';
import { isFakeUid } from './alive-core';
import {
  DEMO_GAMIFICATION,
  ENGAGEMENT_IDLE_INTERVAL_MS,
  ENGAGEMENT_MIN_INTERVAL_MS,
  demoEngagementEvents,
  shouldRecompute,
} from './engagement';
import { buildDemoPlan } from './plan';

const NOW = new Date('2026-12-06T20:20:00Z'); // Sunday 15:20 in New York
const plan = buildDemoPlan({ now: NOW, photoOrigin: 'https://www.knowledgegraph.tech' });
const uids = plan.people.map((p) => p.uid);

function board(now: Date) {
  const p = buildDemoPlan({ now, photoOrigin: 'https://www.knowledgegraph.tech' });
  const docs = p.writes.map((w) => ({ path: w.path, data: w.data }));
  const users = docs.filter((d) => d.path.startsWith(`${COLLECTIONS.users}/`) && d.path.split('/').length === 2);
  const settings = parseGamification(p.writes.find((w) => w.path === `${COLLECTIONS.settings}/${GAMIFICATION_SETTINGS_KEY}`)!.data.values);
  const events = [
    ...eventsFromDocs(docs, { regToUid: regToUidFromUsers(users) }),
    ...demoEngagementEvents(p.people.map((x) => x.uid), p.days, now),
  ];
  return rankScores([...computeScores(events, settings, TIME_ZONE, now.getTime()).values()].filter((s) => isFakeUid(s.uid)));
}

describe('the demo leaderboard', () => {
  it('the seed turns gamification on with a plain prizes line', () => {
    const w = plan.writes.find((x) => x.path === `${COLLECTIONS.settings}/${GAMIFICATION_SETTINGS_KEY}`);
    expect(w).toBeDefined();
    const s = parseGamification(w!.data.values);
    expect(s).toEqual(DEMO_GAMIFICATION);
    expect(s.enabled).toBe(true);
    expect(s.prizes).toMatch(/hoodie/);
    expect(s.prizes).not.toMatch(/[—–]/);
  });

  it('makes up the same day for the same people and time, and nothing after now', () => {
    const a = demoEngagementEvents(uids, plan.days, NOW);
    expect(a).toEqual(demoEngagementEvents(uids, plan.days, NOW));
    expect(a.length).toBeGreaterThan(200);
    expect(a.every((e) => e.atMs <= NOW.getTime())).toBe(true);
    expect(new Set(a.map((e) => e.uid)).size).toBe(uids.length);
    // Nothing on the days after today.
    const lastDay = plan.days[3];
    expect(a.some((e) => new Date(e.atMs).toISOString().slice(0, 10) >= lastDay)).toBe(false);
  });

  it('gives every sample person a score with a plausible spread', () => {
    const ranked = board(NOW);
    expect(ranked).toHaveLength(uids.length);
    const points = ranked.map((r) => r.points);
    expect(points[0]).toBeGreaterThan(300);
    expect(points[0]).toBeLessThan(600);
    expect(points[points.length - 1]).toBeLessThan(100);
    expect(new Set(points).size).toBeGreaterThan(35);
  });

  it('fills in through the day', () => {
    const morning = board(new Date('2026-12-06T13:00:00Z')); // 08:00 in New York
    const evening = board(new Date('2026-12-06T23:30:00Z')); // 18:30
    const total = (r: { points: number }[]) => r.reduce((n, x) => n + x.points, 0);
    expect(total(evening)).toBeGreaterThan(total(morning));
  });

  it('a tester can climb it: a busy day of real actions beats the middle of the board', () => {
    const ranked = board(NOW);
    const middle = ranked[Math.floor(ranked.length / 2)].points;
    // Profile, first post, five posts, ten replies, five questions.
    const busyDay = 50 + 30 + 5 * 10 + 10 * 5 + 5 * 5;
    expect(busyDay).toBeGreaterThan(middle);
  });
});

describe('shouldRecompute', () => {
  const t = Date.UTC(2026, 11, 6, 15);
  it('runs when it never ran', () => {
    expect(shouldRecompute(undefined, undefined, t)).toBe(true);
  });
  it('runs at least hourly', () => {
    expect(shouldRecompute(t - ENGAGEMENT_IDLE_INTERVAL_MS, 0, t)).toBe(true);
    expect(shouldRecompute(t - ENGAGEMENT_IDLE_INTERVAL_MS + 1, 0, t)).toBe(false);
  });
  it('runs after ten minutes when a tester did something since', () => {
    const last = t - ENGAGEMENT_MIN_INTERVAL_MS;
    expect(shouldRecompute(last, last + 1, t)).toBe(true);
    expect(shouldRecompute(last, last - 1, t)).toBe(false);
    expect(shouldRecompute(last + 1, t, t)).toBe(false);
  });
});
