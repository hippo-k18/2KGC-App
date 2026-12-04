import { describe, expect, it } from 'vitest';

import {
  countSessionsByTrack,
  filterSessions,
  formatClock,
  formatDayLong,
  formatDayTab,
  formatDuration,
  formatTime,
  formatTimeRange,
  isSearching,
  tracksLabel,
  type Session,
} from '@/lib/data/sessions';

/**
 * `filterSessions` is the whole agenda filter bar, and it is pure, so it is the
 * one part of that screen that can be pinned without a renderer.
 *
 * The fixture is a trimmed copy of the seeded KGC programme rather than an
 * invented one, because the bug this file exists to prevent only shows up in
 * real shapes: the same title runs on three different days, one speaker appears
 * on exactly one day, and one room is used on three of the five. A fixture with
 * one session per day would have passed while the screen was broken.
 */
function session(fields: Partial<Session> & Pick<Session, 'id' | 'day' | 'title'>): Session {
  return {
    trackIds: [],
    speakerIds: [],
    tags: [],
    format: 'talk',
    status: 'published',
    timeZone: 'America/New_York',
    startsAtLocal: `${fields.day}T09:00`,
    endsAtLocal: `${fields.day}T10:00`,
    sequence: 0,
    stableGuid: fields.id,
    qaEnabled: false,
    pollsEnabled: false,
    ...fields,
  } as Session;
}

const DAY1 = '2027-05-03';
const DAY3 = '2027-05-05';
const DAY5 = '2027-05-07';

/** Five sessions off the seeded programme, spread over three of its five days. */
const AGENDA: Session[] = [
  session({
    id: 'graphrag-day1',
    day: DAY1,
    startsAtLocal: `${DAY1}T13:00`,
    title: 'GraphRAG: What Actually Improved Retrieval',
    roomName: 'VEEC Classroom 3',
    speakerNames: ['Ingrid Lindqvist'],
    trackIds: ['business-use-cases'],
  }),
  session({
    id: 'graphrag-day3',
    day: DAY3,
    startsAtLocal: `${DAY3}T11:00`,
    title: 'GraphRAG: What Actually Improved Retrieval',
    roomName: 'VEEC Classroom 2',
    speakerNames: ['Emeka Vasquez'],
    trackIds: ['open-knowledge-networks'],
    description: 'A candid account of what a hybrid retriever bought us.',
  }),
  session({
    id: 'governance-day3',
    day: DAY3,
    startsAtLocal: `${DAY3}T11:00`,
    title: 'Ontology Governance When Nobody Wants to Govern',
    roomName: 'Bloomberg 165',
    speakerNames: ['Amara Okonkwo'],
    trackIds: ['eu-projects'],
  }),
  session({
    id: 'uris-day3',
    day: DAY3,
    startsAtLocal: `${DAY3}T15:15`,
    title: 'The Cost of Getting URIs Wrong',
    roomName: 'Bloomberg 165',
    speakerNames: ['Nadia Nakamura'],
    trackIds: ['graph-data-science'],
  }),
  session({
    id: 'keynote-day5',
    day: DAY5,
    startsAtLocal: `${DAY5}T08:30`,
    title: 'Keynote: GraphRAG: What Actually Improved Retrieval',
    roomName: 'VEEC Banquet Hall',
    speakerNames: ['Rune Nakamura'],
    trackIds: ['ontologies-taxonomies'],
  }),
];

const ids = (s: Session[]) => s.map((x) => x.id).sort();

describe('filterSessions — the day filter', () => {
  it('narrows to the selected day when there is no query', () => {
    const day3 = filterSessions(AGENDA, { day: DAY3, trackIds: [], search: '' });
    expect(ids(day3)).toEqual(['governance-day3', 'graphrag-day3', 'uris-day3']);
  });

  it('treats a whitespace-only box as no query, so the day still applies', () => {
    expect(isSearching('   ')).toBe(false);
    const day1 = filterSessions(AGENDA, { day: DAY1, trackIds: [], search: '   ' });
    expect(ids(day1)).toEqual(['graphrag-day1']);
  });
});

describe('filterSessions — a query searches every day', () => {
  /**
   * The bug. A five-day programme meant a speaker search from Monday returned
   * nothing four days out of five, and an empty list reads as "that person is not
   * speaking here" — so the attendee stops looking. Standing on day one and
   * searching a day-three-only speaker has to find them.
   */
  it('finds a day-three-only speaker while day one is selected', () => {
    expect(isSearching('Emeka Vasquez')).toBe(true);
    const hits = filterSessions(AGENDA, { day: DAY1, trackIds: [], search: 'Emeka Vasquez' });
    expect(ids(hits)).toEqual(['graphrag-day3']);
  });

  it('returns the same results whichever day is selected', () => {
    const fromEachDay = [DAY1, DAY3, DAY5, null].map((day) =>
      ids(filterSessions(AGENDA, { day, trackIds: [], search: 'graphrag' })),
    );
    for (const hits of fromEachDay) {
      expect(hits).toEqual(['graphrag-day1', 'graphrag-day3', 'keynote-day5']);
    }
  });

  it('keeps results in start order, so grouping by day comes out chronological', () => {
    const hits = filterSessions(AGENDA, { day: DAY1, trackIds: [], search: 'graphrag' });
    expect(hits.map((s) => s.day)).toEqual([DAY1, DAY3, DAY5]);
  });
});

describe('filterSessions — search combined with a track', () => {
  /**
   * The track filter deliberately persists across day changes, which is only
   * safe because the header always names the active track. It has to keep
   * narrowing during a search for the same reason — a filter the user can see is
   * not the invisible kind — but it must narrow across all days, not collapse
   * back to the selected one.
   */
  it('applies the track to every day, not just the selected one', () => {
    const hits = filterSessions(AGENDA, {
      day: DAY1,
      trackIds: ['open-knowledge-networks'],
      search: 'graphrag',
    });
    expect(ids(hits)).toEqual(['graphrag-day3']);
  });

  it('can return nothing because of the track alone, which the empty state has to say', () => {
    const withTrack = filterSessions(AGENDA, {
      day: DAY1,
      trackIds: ['health-care'],
      search: 'graphrag',
    });
    const withoutTrack = filterSessions(AGENDA, {
      day: DAY1,
      trackIds: [],
      search: 'graphrag',
    });
    expect(withTrack).toHaveLength(0);
    expect(withoutTrack).toHaveLength(3);
  });

  it('still respects the track when there is no query', () => {
    const hits = filterSessions(AGENDA, { day: DAY3, trackIds: ['eu-projects'], search: '' });
    expect(ids(hits)).toEqual(['governance-day3']);
  });
});

describe('filterSessions — several tracks', () => {
  it('shows a session in any of the selected tracks', () => {
    const hits = filterSessions(AGENDA, {
      day: DAY3,
      trackIds: ['eu-projects', 'graph-data-science'],
      search: '',
    });
    expect(ids(hits)).toEqual(['governance-day3', 'uris-day3']);
  });

  it('treats an empty list as every track', () => {
    expect(filterSessions(AGENDA, { day: DAY3, trackIds: [], search: '' })).toHaveLength(3);
  });

  it('matches a session listed under several tracks once', () => {
    const multi = [
      session({ id: 'x', day: DAY1, title: 'Both', trackIds: ['a', 'b'] }),
      session({ id: 'y', day: DAY1, title: 'Neither', trackIds: ['c'] }),
    ];
    expect(ids(filterSessions(multi, { day: DAY1, trackIds: ['a', 'b'], search: '' }))).toEqual([
      'x',
    ]);
  });

  it('keeps the selected tracks across every day while searching', () => {
    const hits = filterSessions(AGENDA, {
      day: DAY1,
      trackIds: ['business-use-cases', 'ontologies-taxonomies'],
      search: 'graphrag',
    });
    expect(ids(hits)).toEqual(['graphrag-day1', 'keynote-day5']);
  });
});

describe('countSessionsByTrack', () => {
  it('counts within the selected day', () => {
    const counts = countSessionsByTrack(AGENDA, { day: DAY3, search: '' });
    expect(Object.fromEntries(counts)).toEqual({
      'open-knowledge-networks': 1,
      'eu-projects': 1,
      'graph-data-science': 1,
    });
  });

  it('counts across every day while searching, like the list does', () => {
    const counts = countSessionsByTrack(AGENDA, { day: DAY1, search: 'graphrag' });
    expect(Object.fromEntries(counts)).toEqual({
      'business-use-cases': 1,
      'open-knowledge-networks': 1,
      'ontologies-taxonomies': 1,
    });
  });

  it('counts a session in two tracks under both, once each', () => {
    const multi = [
      session({ id: 'x', day: DAY1, title: 'Both', trackIds: ['a', 'b', 'a'] }),
      session({ id: 'y', day: DAY1, title: 'One', trackIds: ['a'] }),
      session({ id: 'z', day: DAY1, title: 'None' }),
    ];
    expect(Object.fromEntries(countSessionsByTrack(multi, { day: DAY1, search: '' }))).toEqual({
      a: 2,
      b: 1,
    });
  });
});

describe('tracksLabel', () => {
  it('names one track and counts several', () => {
    expect(tracksLabel([])).toBeNull();
    expect(tracksLabel(['Health Care'])).toBe('Health Care');
    expect(tracksLabel(['Health Care', 'Finance'])).toBe('2 tracks');
  });
});

describe('filterSessions — what a query matches', () => {
  it('matches a session title', () => {
    const hits = filterSessions(AGENDA, { day: DAY1, trackIds: [], search: 'URIs' });
    expect(ids(hits)).toEqual(['uris-day3']);
  });

  it('matches a room, across the days that room is used', () => {
    const hits = filterSessions(AGENDA, { day: DAY1, trackIds: [], search: 'bloomberg 165' });
    expect(ids(hits)).toEqual(['governance-day3', 'uris-day3']);
  });

  it('matches part of a speaker name, case-insensitively', () => {
    const hits = filterSessions(AGENDA, { day: DAY5, trackIds: [], search: 'okonkwo' });
    expect(ids(hits)).toEqual(['governance-day3']);
  });

  /**
   * Pinned deliberately. Whova's documented scope is "session name, location or
   * speaker name" and the header placeholder promises exactly those three, so the
   * description is *not* searched. If that changes, this test and that placeholder
   * change together — the app's recurring defect is copy describing a capability
   * the code does not have.
   */
  it('does not match the description', () => {
    const hits = filterSessions(AGENDA, {
      day: DAY3,
      trackIds: [],
      search: 'hybrid retriever',
    });
    expect(hits).toHaveLength(0);
  });

  /** Same reasoning: the track is a filter, not a search term. */
  it('does not match a track name', () => {
    const hits = filterSessions(AGENDA, {
      day: DAY3,
      trackIds: [],
      search: 'open knowledge networks',
    });
    expect(hits).toHaveLength(0);
  });

  it('survives a session with no room and no speakers', () => {
    const bare = [session({ id: 'bare', day: DAY3, title: 'Registration opens' })];
    expect(filterSessions(bare, { day: null, trackIds: [], search: 'bloomberg' })).toHaveLength(0);
    expect(filterSessions(bare, { day: null, trackIds: [], search: 'registration' })).toHaveLength(1);
  });
});

describe('the formatters the day headers use', () => {
  it('labels a day key without shifting it into the device zone', () => {
    expect(formatDayTab('2027-05-05')).toBe('Wed 5 May');
  });

  it('returns an empty label rather than throwing on a malformed key', () => {
    expect(formatDayTab('not-a-day')).toBe('');
    expect(formatTime('2027-05-05')).toBe('');
  });

  it('formats a wall clock', () => {
    expect(formatTime('2027-05-05T15:15')).toBe('3:15 PM');
  });
});

describe('the formatters the redesigned session rows use', () => {
  it('prints the clock without a suffix', () => {
    expect(formatClock('2027-05-05T09:30')).toBe('9:30');
    expect(formatClock('2027-05-05T12:05')).toBe('12:05');
    expect(formatClock('2027-05-05T00:00')).toBe('12:00');
    expect(formatClock('2027-05-05')).toBe('');
  });

  it('prints a duration in minutes and hours', () => {
    expect(formatDuration('2027-05-05T09:30', '2027-05-05T10:15')).toBe('45 min');
    expect(formatDuration('2027-05-05T09:00', '2027-05-05T10:00')).toBe('1 hr');
    expect(formatDuration('2027-05-05T09:00', '2027-05-05T10:30')).toBe('1 hr 30 min');
    expect(formatDuration('2027-05-05T10:00', '2027-05-05T09:00')).toBe('');
    expect(formatDuration('2027-05-05', '2027-05-05T09:00')).toBe('');
  });

  it('shares the suffix when both ends fall on the same side of noon', () => {
    expect(formatTimeRange('2027-05-05T08:30', '2027-05-05T09:15')).toBe('8:30 to 9:15 AM');
    expect(formatTimeRange('2027-05-05T11:30', '2027-05-05T12:15')).toBe('11:30 AM to 12:15 PM');
    expect(formatTimeRange('2027-05-05T14:00', '')).toBe('2:00 PM');
    expect(formatTimeRange('', '2027-05-05T14:00')).toBe('');
  });
});

describe('formatDayLong', () => {
  it('spells out the weekday and month', () => {
    expect(formatDayLong('2027-05-05')).toBe('Wednesday 5 May');
    expect(formatDayLong('nonsense')).toBe('');
  });
});
