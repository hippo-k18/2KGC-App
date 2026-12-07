import { fromZonedTime } from 'date-fns-tz';
import { describe, expect, it } from 'vitest';

import { FIXTURE_DAYS, FIXTURE_SESSIONS } from '@/data/demo/agenda';

import {
  activityContent,
  buildDayPlan,
  contentKey,
  dayKey,
  needsRestart,
  phaseAt,
  RESTART_AFTER_MS,
  runDecision,
  todaysItems,
  type DayPlan,
  type SessionLike,
} from './timeline-core';

const NY = 'America/New_York';
const at = (local: string, zone = NY) => fromZonedTime(local, zone).getTime();
const ts = (ms: number) => ({ toMillis: () => ms });

function session(id: string, start: string, end: string, extra: Partial<SessionLike> = {}): SessionLike {
  return {
    id,
    title: `Talk ${id}`,
    day: start.slice(0, 10),
    timeZone: NY,
    roomName: `Room ${id}`,
    startsAt: ts(at(start)),
    endsAt: ts(at(end)),
    ...extra,
  };
}

// Tuesday 4 May 2027 in New York.
const DAY = [
  session('a', '2027-05-04T09:00', '2027-05-04T09:45'),
  session('b', '2027-05-04T10:00', '2027-05-04T10:45', { sponsorId: 'sp1' }),
  session('c', '2027-05-04T11:00', '2027-05-04T12:00'),
  session('d', '2027-05-04T14:00', '2027-05-04T15:00'),
  // Another day: never on Tuesday's plan.
  session('z', '2027-05-05T09:00', '2027-05-05T10:00'),
];
const sponsorName = (s: SessionLike) => (s.sponsorId === 'sp1' ? 'Acme Graph' : '');

function plan(nowLocal: string, saved: string[] = ['a', 'b', 'c', 'd']): DayPlan {
  const p = buildDayPlan({
    sessions: DAY,
    savedIds: new Set(saved),
    nowMs: at(nowLocal),
    timeZone: NY,
    sponsorName,
  });
  if (!p) throw new Error('expected a plan');
  return p;
}

describe('dayKey', () => {
  it('reads the day in the given zone, not the device zone', () => {
    // 01:30 UTC on the 5th is still the 4th in New York.
    const ms = Date.UTC(2027, 4, 5, 1, 30);
    expect(dayKey(ms, NY)).toBe('2027-05-04');
    expect(dayKey(ms, 'Europe/London')).toBe('2027-05-05');
  });
});

describe('buildDayPlan', () => {
  it('follows My schedule when today has saved sessions', () => {
    const p = plan('2027-05-04T08:00', ['b', 'd', 'z']);
    expect(p.source).toBe('schedule');
    expect(p.items.map((i) => i.id)).toEqual(['b', 'd']);
    expect(p.items[0].sponsor).toBe('Acme Graph');
    expect(p.day).toBe('2027-05-04');
  });

  it('falls back to the whole programme only while something is live', () => {
    const live = buildDayPlan({ sessions: DAY, savedIds: new Set(), nowMs: at('2027-05-04T10:10'), timeZone: NY });
    expect(live?.source).toBe('live');
    expect(live?.items).toHaveLength(4);
    const between = buildDayPlan({ sessions: DAY, savedIds: new Set(), nowMs: at('2027-05-04T09:50'), timeZone: NY });
    expect(between).toBeNull();
    const kept = buildDayPlan({
      sessions: DAY,
      savedIds: new Set(),
      nowMs: at('2027-05-04T09:50'),
      timeZone: NY,
      continueLive: true,
    });
    expect(kept?.source).toBe('live');
    expect(activityContent(kept!, at('2027-05-04T09:50')).phase).toMatchObject({ kind: 'next', sessionId: 'b' });
  });

  it('is null on a day with no sessions', () => {
    expect(buildDayPlan({ sessions: DAY, savedIds: new Set(['a']), nowMs: at('2027-05-06T10:00'), timeZone: NY })).toBeNull();
  });

  it('skips deleted sessions and sessions without valid times', () => {
    const odd: SessionLike[] = [
      session('gone', '2027-05-04T10:00', '2027-05-04T11:00', { deletedAt: ts(1) }),
      session('back', '2027-05-04T11:00', '2027-05-04T10:00'),
      { id: 'none', title: 'No times', day: '2027-05-04' },
      session('ok', '2027-05-04T12:00', '2027-05-04T13:00'),
    ];
    const items = todaysItems(odd, at('2027-05-04T09:00'), NY);
    expect(items.map((i) => i.id)).toEqual(['ok']);
  });
});

describe('phaseAt', () => {
  it('counts down to the first session before it starts', () => {
    const { phase, until } = phaseAt(plan('2027-05-04T08:30'), at('2027-05-04T08:30'));
    expect(phase.kind).toBe('next');
    expect(phase.sessionId).toBe('a');
    expect(phase.nextTitle).toBe('Talk b');
    expect(until).toBe(at('2027-05-04T09:00'));
  });

  it('shows the running session and the one after it', () => {
    const { phase, until } = phaseAt(plan('2027-05-04T10:20'), at('2027-05-04T10:20'));
    expect(phase).toMatchObject({
      kind: 'now',
      sessionId: 'b',
      room: 'Room b',
      sponsor: 'Acme Graph',
      startsAt: at('2027-05-04T10:00') / 1000,
      endsAt: at('2027-05-04T10:45') / 1000,
      nextTitle: 'Talk c',
      nextRoom: 'Room c',
      nextStartsAt: at('2027-05-04T11:00') / 1000,
    });
    expect(until).toBe(at('2027-05-04T10:45'));
  });

  it('switches to a countdown in a gap', () => {
    const { phase, until } = phaseAt(plan('2027-05-04T12:30'), at('2027-05-04T12:30'));
    expect(phase.kind).toBe('next');
    expect(phase.sessionId).toBe('d');
    expect(phase.nextTitle).toBe('');
    expect(phase.nextStartsAt).toBe(0);
    expect(until).toBe(at('2027-05-04T14:00'));
  });

  it('has no "up next" during the last session, and is done after it', () => {
    const last = phaseAt(plan('2027-05-04T14:30'), at('2027-05-04T14:30'));
    expect(last.phase.kind).toBe('now');
    expect(last.phase.nextTitle).toBe('');
    const after = phaseAt(plan('2027-05-04T14:30'), at('2027-05-04T15:00'));
    expect(after.phase.kind).toBe('done');
    expect(after.until).toBe(Infinity);
  });

  it('picks the newest of overlapping sessions and switches when the next one starts', () => {
    const overlapping = [
      session('long', '2027-05-04T09:00', '2027-05-04T12:00'),
      session('short', '2027-05-04T10:00', '2027-05-04T10:30'),
    ];
    const p = buildDayPlan({ sessions: overlapping, savedIds: new Set(['long', 'short']), nowMs: at('2027-05-04T09:30'), timeZone: NY })!;
    const early = phaseAt(p, at('2027-05-04T09:30'));
    expect(early.phase.sessionId).toBe('long');
    expect(early.phase.nextTitle).toBe('Talk short');
    expect(early.until).toBe(at('2027-05-04T10:00'));
    expect(phaseAt(p, at('2027-05-04T10:10')).phase.sessionId).toBe('short');
    expect(phaseAt(p, at('2027-05-04T10:40')).phase.sessionId).toBe('long');
  });
});

describe('activityContent', () => {
  it('precomputes the next phase and marks the switch with staleAt', () => {
    const p = plan('2027-05-04T09:20');
    const c = activityContent(p, at('2027-05-04T09:20'));
    expect(c.phase).toMatchObject({ kind: 'now', sessionId: 'a' });
    expect(c.staleAt).toBe(at('2027-05-04T09:45') / 1000);
    // In the 15 minute break the Lock Screen counts down to b on its own.
    expect(c.fallback).toMatchObject({ kind: 'next', sessionId: 'b', nextTitle: 'Talk c' });
  });

  it('falls back to "done" during the last session, and has no fallback after it', () => {
    const p = plan('2027-05-04T14:10');
    expect(activityContent(p, at('2027-05-04T14:10')).fallback?.kind).toBe('done');
    const end = activityContent(p, at('2027-05-04T15:05'));
    expect(end.phase.kind).toBe('done');
    expect(end.fallback).toBeNull();
    expect(end.staleAt).toBe(0);
  });

  it('gives the same key for the same content and a new key when the phase moves', () => {
    const p = plan('2027-05-04T10:05');
    const k1 = contentKey('kgc-2027', activityContent(p, at('2027-05-04T10:05')));
    const k2 = contentKey('kgc-2027', activityContent(p, at('2027-05-04T10:30')));
    const k3 = contentKey('kgc-2027', activityContent(p, at('2027-05-04T10:50')));
    expect(k1).toBe(k2);
    expect(k3).not.toBe(k1);
    expect(contentKey('demo', activityContent(p, at('2027-05-04T10:05')))).not.toBe(k1);
  });
});

describe('runDecision and needsRestart', () => {
  it('waits until an hour before the first session and ends after the last', () => {
    const p = plan('2027-05-04T07:00');
    expect(runDecision(p, at('2027-05-04T07:30'))).toBe('wait');
    expect(runDecision(p, at('2027-05-04T08:05'))).toBe('show');
    expect(runDecision(p, at('2027-05-04T14:59'))).toBe('show');
    expect(runDecision(p, at('2027-05-04T15:00'))).toBe('end');
    expect(runDecision(null, at('2027-05-04T10:00'))).toBe('end');
  });

  it('restarts an activity before iOS stops it at 8 hours, unless the day is nearly over', () => {
    const p = plan('2027-05-04T08:00');
    const started = at('2027-05-04T07:00');
    expect(needsRestart(started, started + RESTART_AFTER_MS - 1, p)).toBe(false);
    expect(needsRestart(started, at('2027-05-04T14:05'), p)).toBe(true);
    expect(needsRestart(started, at('2027-05-04T14:45'), p)).toBe(false);
    expect(needsRestart(null, at('2027-05-04T14:05'), p)).toBe(false);
  });
});

describe('time zones', () => {
  it('uses the event day for a phone in another zone', () => {
    // 23:30 in New York on the 4th is 04:30 on the 5th in London. The evening
    // reception is still "today" for the event.
    const evening = [session('rx', '2027-05-04T23:00', '2027-05-04T23:59')];
    const now = at('2027-05-04T23:30');
    const p = buildDayPlan({ sessions: evening, savedIds: new Set(['rx']), nowMs: now, timeZone: NY });
    expect(p?.items.map((i) => i.id)).toEqual(['rx']);
    expect(phaseAt(p!, now).phase.kind).toBe('now');
  });

  it('reads each session in its own zone when a conference is elsewhere', () => {
    const tokyo = 'Asia/Tokyo';
    const s: SessionLike = {
      id: 'tk',
      title: 'Tokyo keynote',
      day: '2027-05-05',
      timeZone: tokyo,
      startsAt: ts(at('2027-05-05T09:00', tokyo)),
      endsAt: ts(at('2027-05-05T10:00', tokyo)),
    };
    // 20:30 on the 4th in New York is 09:30 on the 5th in Tokyo.
    const p = buildDayPlan({ sessions: [s], savedIds: new Set(['tk']), nowMs: at('2027-05-04T20:30'), timeZone: NY });
    expect(p?.items).toHaveLength(1);
  });
});

describe('the demo conference, rolled to today', () => {
  /**
   * The demo seed (T522, scripts/demo/dates.ts) moves the sample week so its
   * Wednesday is today. This does the same to the app's fixture programme and
   * checks a live activity comes out of it on any real date.
   */
  function rolled(nowMs: number) {
    const today = dayKey(nowMs, NY);
    const wednesday = FIXTURE_DAYS[2];
    const shiftDays =
      (Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10)) -
        Date.UTC(+wednesday.slice(0, 4), +wednesday.slice(5, 7) - 1, +wednesday.slice(8, 10))) /
      86_400_000;
    return FIXTURE_SESSIONS.filter((s) => s.day === wednesday).map((s) => {
      const move = (local: string) => {
        const [d, t] = local.split('T');
        const [y, m, dd] = d.split('-').map(Number);
        const day = new Date(Date.UTC(y, m - 1, dd + shiftDays)).toISOString().slice(0, 10);
        return at(`${day}T${t}`);
      };
      return {
        ...s,
        day: today,
        startsAt: ts(move(s.startsAtLocal)),
        endsAt: ts(move(s.endsAtLocal)),
      };
    });
  }

  for (const date of ['2026-12-07', '2027-03-14', '2027-11-07']) {
    it(`shows the live session at 10:30 on ${date}, with or without a schedule`, () => {
      const now = at(`${date}T10:30`);
      const sessions = rolled(now);
      expect(sessions.length).toBeGreaterThan(3);
      const live = buildDayPlan({ sessions, savedIds: new Set(), nowMs: now, timeZone: NY });
      expect(live?.source).toBe('live');
      const c = activityContent(live!, now);
      expect(c.phase.kind).toBe('now');
      expect(c.phase.title).not.toBe('');
      expect(c.staleAt).toBeGreaterThan(now / 1000);

      const mine = new Set([sessions[sessions.length - 1].id]);
      const sched = buildDayPlan({ sessions, savedIds: mine, nowMs: now, timeZone: NY });
      expect(sched?.source).toBe('schedule');
      expect(sched?.items).toHaveLength(1);
    });
  }
});
