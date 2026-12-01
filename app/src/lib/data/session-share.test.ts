import { describe, expect, it } from 'vitest';

import { sessionShareContent, sessionShareUrl, zoneAbbreviation } from './session-share';

const ORIGIN = 'https://www.knowledgegraph.tech';
const session = {
  id: 'keynote-uris',
  title: 'Keynote: The Cost of Getting URIs Wrong',
  day: '2027-05-05',
  startsAtLocal: '2027-05-05T08:30',
  endsAtLocal: '2027-05-05T09:00',
  timeZone: 'America/New_York',
  roomName: 'Banquet Hall',
  startsAtMs: Date.UTC(2027, 4, 5, 12, 30),
};

describe('sessionShareUrl', () => {
  it('links the session page while the agenda is public', () => {
    expect(sessionShareUrl(ORIGIN, 'a/b c', true)).toBe(`${ORIGIN}/agenda/a%2Fb%20c`);
  });
  it('falls back to the home page while the agenda is hidden', () => {
    expect(sessionShareUrl(`${ORIGIN}/`, 'x', false)).toBe(`${ORIGIN}/`);
  });
});

describe('sessionShareContent', () => {
  it('carries the title, the day and time in the event zone, the room and the link', () => {
    expect(sessionShareContent(session, ORIGIN, true).message).toBe(
      [
        'Keynote: The Cost of Getting URIs Wrong',
        'Wednesday 5 May, 8:30 to 9:00 AM EDT',
        'Banquet Hall',
        `${ORIGIN}/agenda/keynote-uris`,
      ].join('\n'),
    );
  });

  it('leaves out what the session does not have', () => {
    const bare = { ...session, roomName: undefined, startsAtMs: null };
    expect(sessionShareContent(bare, ORIGIN, false).message).toBe(
      ['Keynote: The Cost of Getting URIs Wrong', 'Wednesday 5 May, 8:30 to 9:00 AM', `${ORIGIN}/`].join('\n'),
    );
  });

  it('uses the winter name in winter', () => {
    expect(zoneAbbreviation('America/New_York', Date.UTC(2027, 0, 10, 15))).toBe('EST');
    expect(zoneAbbreviation('Not/AZone', Date.now())).toBe('');
  });
});
