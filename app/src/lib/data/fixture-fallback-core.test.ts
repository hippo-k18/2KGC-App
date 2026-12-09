import { EVENT_BASICS_FALLBACK } from '@kgc/shared';
import { describe, expect, it } from 'vitest';

import { FIXTURE_DAYS, FIXTURE_ROOMS, FIXTURE_SESSIONS, FIXTURE_SPEAKERS, FIXTURE_TRACKS } from '@/data/demo/agenda';
import { FIXTURE_ATTENDEE_SAVED, FIXTURE_ATTENDEES } from '@/data/demo/attendees';
import { isFixtureId } from '@/data/demo/ids';
import { FIXTURE_EXHIBITORS, FIXTURE_SPONSORS } from '@/data/demo/sponsors';
import { chooseSource, DATA_SOURCE, withFallback, type FixtureSection, type SourceMode } from '@/lib/data/fixture-fallback-core';

const SAMPLE = [{ id: 'demo-1' }, { id: 'demo-2' }];
const REAL = [{ id: 'abc' }];

describe('chooseSource', () => {
  it('shows real rows when the collection has any', () => {
    expect(chooseSource('auto', REAL, 'ready', SAMPLE)).toEqual({ data: REAL, isFixture: false });
  });

  it('falls back only once the server has confirmed the collection is empty', () => {
    expect(chooseSource('auto', [], 'ready', SAMPLE)).toEqual({ data: SAMPLE, isFixture: true });
  });

  it('does not flash the sample while loading', () => {
    expect(chooseSource('auto', null, 'loading', SAMPLE)).toEqual({ data: null, isFixture: false });
  });

  it('does not hide a failed read behind the sample', () => {
    expect(chooseSource('auto', null, 'error', SAMPLE)).toEqual({ data: null, isFixture: false });
    expect(chooseSource('auto', REAL, 'error', SAMPLE)).toEqual({ data: REAL, isFixture: false });
  });

  it('never shows the sample in real mode, even when empty', () => {
    expect(chooseSource('real', [], 'ready', SAMPLE)).toEqual({ data: [], isFixture: false });
  });

  it('always shows the sample in sample mode, even with real rows', () => {
    expect(chooseSource('sample', REAL, 'ready', SAMPLE)).toEqual({ data: SAMPLE, isFixture: true });
    // Never a mix: one stray real session must not join the sample programme.
    expect(chooseSource('sample', [...REAL, ...SAMPLE], 'ready', SAMPLE).data).toEqual(SAMPLE);
  });

  it('shows the sample in sample mode while the real read loads or fails', () => {
    expect(chooseSource('sample', null, 'loading', SAMPLE)).toEqual({ data: SAMPLE, isFixture: true });
    expect(chooseSource('sample', null, 'error', SAMPLE)).toEqual({ data: SAMPLE, isFixture: true });
  });

  it('reads the per-section switch', () => {
    const modes = { ...DATA_SOURCE, sponsors: 'real' as SourceMode };
    expect(withFallback('sponsors', [], 'ready', SAMPLE, modes).isFixture).toBe(false);
    expect(withFallback('sessions', [], 'ready', SAMPLE, modes).isFixture).toBe(true);
  });

  it('ships with the sample on, except the venue (T503)', () => {
    const expected: Record<FixtureSection, SourceMode> = {
      sessions: 'sample',
      tracks: 'sample',
      speakers: 'sample',
      sponsors: 'sample',
      exhibitors: 'sample',
      directory: 'sample',
      community: 'sample',
      venue: 'auto',
    };
    expect(DATA_SOURCE).toEqual(expected);
  });
});

describe('the sample data', () => {
  const all = [
    ...FIXTURE_SESSIONS,
    ...FIXTURE_SPEAKERS,
    ...FIXTURE_TRACKS,
    ...FIXTURE_SPONSORS,
    ...FIXTURE_EXHIBITORS,
    ...FIXTURE_ATTENDEES,
  ];

  it('uses only fixture ids, so no write path can mistake one for real', () => {
    for (const d of all) expect(isFixtureId(d.id), d.id).toBe(true);
    for (const r of FIXTURE_ROOMS) expect(isFixtureId(r.id)).toBe(true);
    expect(isFixtureId('abc123')).toBe(false);
    expect(isFixtureId(undefined)).toBe(false);
  });

  it('has unique ids', () => {
    const ids = all.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('is a three-day programme with tracks, rooms and times', () => {
    expect(new Set(FIXTURE_SESSIONS.map((s) => s.day))).toEqual(new Set(FIXTURE_DAYS));
    // One source of truth with the login screen's "3 to 7 May" (T490).
    expect(FIXTURE_DAYS).toEqual(['2027-05-03', '2027-05-04', '2027-05-05', '2027-05-06', '2027-05-07']);
    expect(FIXTURE_DAYS[0]).toBe(EVENT_BASICS_FALLBACK.startDate);
    expect(FIXTURE_DAYS[FIXTURE_DAYS.length - 1]).toBe(EVENT_BASICS_FALLBACK.endDate);
    const roomIds = new Set(FIXTURE_ROOMS.map((r) => r.id));
    const trackIds = new Set(FIXTURE_TRACKS.map((t) => t.id));
    for (const s of FIXTURE_SESSIONS) {
      expect(roomIds.has(s.roomId!), s.id).toBe(true);
      expect(s.roomName).toBeTruthy();
      expect(s.endsAtLocal > s.startsAtLocal, s.id).toBe(true);
      expect(s.startsAt.toMillis()).toBeLessThan(s.endsAt.toMillis());
      for (const t of s.trackIds) expect(trackIds.has(t), `${s.id} ${t}`).toBe(true);
      expect(s.status).toBe('published');
    }
  });

  it('never double-books a room', () => {
    const byRoom = new Map<string, typeof FIXTURE_SESSIONS>();
    for (const s of FIXTURE_SESSIONS) byRoom.set(s.roomId!, [...(byRoom.get(s.roomId!) ?? []), s]);
    for (const [, list] of byRoom) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i];
          const b = list[j];
          const overlap = a.startsAtLocal < b.endsAtLocal && b.startsAtLocal < a.endsAtLocal;
          expect(overlap, `${a.id} and ${b.id}`).toBe(false);
        }
      }
    }
  });

  it('links every speaker to sessions that name them', () => {
    const speakerIds = new Set(FIXTURE_SPEAKERS.map((s) => s.id));
    for (const s of FIXTURE_SESSIONS) for (const sp of s.speakerIds) expect(speakerIds.has(sp)).toBe(true);
    for (const sp of FIXTURE_SPEAKERS) {
      expect(sp.sessionIds.length, sp.id).toBeGreaterThan(0);
      for (const sid of sp.sessionIds) {
        expect(FIXTURE_SESSIONS.find((s) => s.id === sid)?.speakerIds).toContain(sp.id);
      }
    }
  });

  it('gives sample attendees saved sessions that exist', () => {
    const ids = new Set(FIXTURE_SESSIONS.map((s) => s.id));
    for (const p of FIXTURE_ATTENDEES) {
      for (const sid of FIXTURE_ATTENDEE_SAVED[p.uid] ?? []) expect(ids.has(sid), sid).toBe(true);
    }
  });

  it('gives every exhibiting sponsor and every exhibitor a distinct booth', () => {
    const booths = [
      ...FIXTURE_SPONSORS.filter((s) => s.exhibitor).map((s) => s.boothLocation),
      ...FIXTURE_EXHIBITORS.map((e) => e.boothNumber),
    ];
    expect(booths.every(Boolean)).toBe(true);
    expect(new Set(booths).size).toBe(booths.length);
  });

  it('uses no em or en dashes in visible text', () => {
    const text = JSON.stringify(all);
    expect(text).not.toMatch(/[–—]/);
  });
});
