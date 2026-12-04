import { describe, expect, it } from 'vitest';

import { fakeClock } from '@/lib/clock';
import {
  buildMyDay,
  formatSpan,
  heroCountdown,
  pickDay,
  preEventLine,
  wallClock,
} from '@/components/home/home-core';

const s = (id: string, start: string, end: string) => ({
  id,
  startsAtLocal: `2027-05-04T${start}`,
  endsAtLocal: `2027-05-04T${end}`,
});

describe('wallClock', () => {
  it('reads the venue clock, not the device', () => {
    expect(wallClock(new Date('2027-05-04T14:20:00Z'), 'America/New_York')).toBe('2027-05-04T10:20');
  });
});

describe('formatSpan', () => {
  it('rounds to minutes and hours', () => {
    expect(formatSpan(12)).toBe('12 min');
    expect(formatSpan(60)).toBe('1 hr');
    expect(formatSpan(65)).toBe('1 hr 5 min');
    expect(formatSpan(0.2)).toBe('1 min');
  });
});

describe('heroCountdown', () => {
  const talk = s('a', '10:00', '10:45');
  it('counts down to the end of a session that is on', () => {
    expect(heroCountdown(talk, '2027-05-04T10:20')).toBe('Ends in 25 min');
  });
  it('counts down to the start of one later today', () => {
    expect(heroCountdown(talk, '2027-05-04T09:48')).toBe('Starts in 12 min');
  });
  it('says nothing about one a day or more away', () => {
    expect(heroCountdown(talk, '2027-05-03T09:00')).toBeNull();
  });
});

describe('preEventLine', () => {
  it('counts the days before the event', () => {
    expect(preEventLine('2027-05-04', '2026-12-03T19:00', 'KGC')).toBe('KGC 2027 starts in 152 days');
    expect(preEventLine('2027-05-04', '2027-05-03T08:00', 'KGC')).toBe('KGC 2027 starts tomorrow');
  });
  it('goes away on the first day', () => {
    expect(preEventLine('2027-05-04', '2027-05-04T07:00', 'KGC')).toBeNull();
  });
});

describe('buildMyDay', () => {
  const day = [s('b', '11:00', '11:45'), s('a', '09:00', '09:45'), s('c', '11:50', '12:30')];

  it('orders sessions and shows the free time between them', () => {
    const items = buildMyDay(day, '2027-05-03T12:00');
    expect(items.map((i) => (i.kind === 'session' ? i.session.id : i.kind))).toEqual(['a', 'free', 'b', 'c']);
    const free = items[1];
    expect(free.kind === 'free' && free.minutes).toBe(75);
  });

  it('marks the live session with its progress and places no separate marker', () => {
    const items = buildMyDay(day, '2027-05-04T09:15');
    const first = items[0];
    expect(first.kind === 'session' && first.state).toBe('live');
    expect(first.kind === 'session' && first.progress).toBeCloseTo(1 / 3);
    expect(items.some((i) => i.kind === 'now')).toBe(false);
  });

  it('puts the marker inside a free gap the clock is in', () => {
    const items = buildMyDay(day, '2027-05-04T10:30');
    const free = items.find((i) => i.kind === 'free');
    expect(free && free.kind === 'free' && free.current).toBe(true);
  });

  it('puts a now marker before the first session of the morning', () => {
    const items = buildMyDay(day, '2027-05-04T08:00');
    expect(items[0].kind).toBe('now');
  });

  it('puts the marker at the end once the day is over', () => {
    const items = buildMyDay(day, '2027-05-04T18:00');
    expect(items[items.length - 1].kind).toBe('now');
  });

  it('does not invent free time inside a clash', () => {
    const items = buildMyDay([s('x', '10:00', '11:30'), s('y', '10:30', '11:00'), s('z', '11:40', '12:00')], '2027-05-01T00:00');
    expect(items.some((i) => i.kind === 'free')).toBe(false);
  });
});

describe('pickDay', () => {
  it('prefers today, then the next saved day, then nothing', () => {
    expect(pickDay(['2027-05-05', '2027-05-04'], '2027-05-04T09:00')).toBe('2027-05-04');
    expect(pickDay(['2027-05-06'], '2026-12-03T09:00')).toBe('2027-05-06');
    expect(pickDay(['2027-05-04'], '2027-05-05T09:00')).toBeNull();
  });
});

describe('fakeClock', () => {
  it('starts at the fake time and runs forward', () => {
    const at = fakeClock('2027-05-04T10:20:00-04:00', 1000, 61_000);
    expect(at?.toISOString()).toBe('2027-05-04T14:21:00.000Z');
  });
  it('ignores a missing or broken value', () => {
    expect(fakeClock(undefined, 0, 0)).toBeNull();
    expect(fakeClock('soon', 0, 0)).toBeNull();
  });
});
