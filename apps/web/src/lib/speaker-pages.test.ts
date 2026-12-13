import { describe, expect, it } from 'vitest';
import { oldSiteTarget } from './old-site';
import { assignSpeakerSlugs, isOldSpeakerAddress, slugifyName } from './speaker-slugs';
import {
  findShownSpeaker,
  shownSpeakersWithSlugs,
  speakerDescription,
  speakerJsonLd,
  speakerPageTitle,
  speakerSitemapPaths,
} from './speaker-page-core';

describe('slugifyName', () => {
  it('folds case, accents and punctuation to hyphens', () => {
    expect(slugifyName('José Müller-Smith')).toBe('jose-muller-smith');
    expect(slugifyName('  Dr. Ada  O’Brien, PhD ')).toBe('dr-ada-o-brien-phd');
    expect(slugifyName('AT&T Person')).toBe('at-and-t-person');
  });

  it('is never empty', () => {
    expect(slugifyName('李雷')).toBe('speaker');
    expect(slugifyName('')).toBe('speaker');
  });
});

describe('assignSpeakerSlugs', () => {
  const none = () => false;

  it('gives the earliest-created speaker the bare slug and suffixes the rest', () => {
    const slugs = assignSpeakerSlugs(
      [
        { id: 'z', name: 'Jane Smith', createdAtMs: 300 },
        { id: 'a', name: 'Jane Smith', createdAtMs: 200 },
        { id: 'm', name: 'Jane  Smith', createdAtMs: 100 },
      ],
      none,
    );
    expect(slugs.get('m')).toBe('jane-smith');
    expect(slugs.get('a')).toBe('jane-smith-2');
    expect(slugs.get('z')).toBe('jane-smith-3');
  });

  it('does not depend on the order passed in, and breaks a tie on the id', () => {
    const people = [
      { id: 'b', name: 'Jane Smith', createdAtMs: 5 },
      { id: 'a', name: 'Jane Smith', createdAtMs: 5 },
    ];
    const one = assignSpeakerSlugs(people, none);
    const two = assignSpeakerSlugs([...people].reverse(), none);
    expect(one).toEqual(two);
    expect(one.get('a')).toBe('jane-smith');
  });

  it('keeps an existing page when a same-named speaker is added later', () => {
    const before = assignSpeakerSlugs([{ id: 'x', name: 'Jane Smith', createdAtMs: 10 }], none);
    const after = assignSpeakerSlugs(
      [
        { id: 'x', name: 'Jane Smith', createdAtMs: 10 },
        { id: 'a', name: 'Jane Smith', createdAtMs: 20 },
      ],
      none,
    );
    expect(after.get('x')).toBe(before.get('x'));
    expect(after.get('a')).toBe('jane-smith-2');
  });

  it('does not collide with a suffix that is somebody’s bare name', () => {
    const slugs = assignSpeakerSlugs(
      [
        { id: '1', name: 'Jane Smith 2', createdAtMs: 1 },
        { id: '2', name: 'Jane Smith', createdAtMs: 2 },
        { id: '3', name: 'Jane Smith', createdAtMs: 3 },
      ],
      none,
    );
    expect(new Set(slugs.values()).size).toBe(3);
    expect(slugs.get('3')).toBe('jane-smith-3');
  });

  it('steps around the old WordPress /speakers/<name> addresses, which stay redirects', () => {
    // A real old address: it 301s to the past speaker's page.
    expect(oldSiteTarget('/speakers/abhilekha-dalal')).toBe('/past-speakers/abhilekha-dalal');
    expect(isOldSpeakerAddress('abhilekha-dalal')).toBe(true);
    const slugs = assignSpeakerSlugs([{ id: 'r', name: 'Abhilekha Dalal' }]);
    expect(slugs.get('r')).toBe('abhilekha-dalal-2');
    expect(isOldSpeakerAddress('abhilekha-dalal-2')).toBe(false);
    // And the redirect itself is unchanged.
    expect(oldSiteTarget('/speakers/abhilekha-dalal')).toBe('/past-speakers/abhilekha-dalal');
  });

  it('skips an old address that is itself a suffixed form', () => {
    // `/speakers/heather-hedden-2` is an old alias of a past speaker.
    expect(isOldSpeakerAddress('heather-hedden-2')).toBe(true);
    const slugs = assignSpeakerSlugs([{ id: 'h', name: 'Heather Hedden' }]);
    expect(slugs.get('h')).toBe('heather-hedden-3');
  });

  it('leaves a new name its bare slug', () => {
    expect(isOldSpeakerAddress('zz-new-person')).toBe(false);
    expect(assignSpeakerSlugs([{ id: 'n', name: 'ZZ New Person' }]).get('n')).toBe('zz-new-person');
  });
});

describe('the speaker page', () => {
  const ada = {
    slug: 'ada-example',
    name: 'Ada Example',
    title: 'Chief Scientist',
    company: 'Example Co',
    bio: 'Ada builds knowledge graphs for a living and has done so for twenty years. She also writes about them at great length, in several languages, for anybody who will read it.',
    photoURL: '/speakers/ada.jpg',
    linkedin: 'https://linkedin.com/in/ada',
  };

  it('titles the page with the name, the company and the edition', () => {
    expect(speakerPageTitle(ada, 'KGC 2027')).toBe('Ada Example, Example Co | KGC 2027 speaker');
    expect(speakerPageTitle({ name: 'Ben' }, 'KGC 2027')).toBe('Ben | KGC 2027 speaker');
  });

  it('describes the page from the bio, cut on a word under 160 characters', () => {
    const d = speakerDescription(ada, 'KGC 2027');
    expect(d.length).toBeLessThanOrEqual(160);
    expect(d.startsWith('Ada builds knowledge graphs')).toBe(true);
    expect(d.endsWith('…')).toBe(true);
    expect(speakerDescription({ ...ada, bio: '' }, 'KGC 2027')).toBe(
      'Ada Example, Chief Scientist, Example Co, speaks at KGC 2027.',
    );
  });

  it('emits a Person joined to the Event, with an Event even before the programme is published', () => {
    const ld = speakerJsonLd({
      speaker: ada,
      origin: 'https://www.example.org',
      edition: 'KGC 2027',
      event: null,
      eventName: 'Knowledge Graph Conference 2027',
      venue: 'Jay Conference Bryant Park, New York, NY',
    }) as { '@graph': Record<string, unknown>[] };
    const [person, event] = ld['@graph'];
    expect(person['@type']).toBe('Person');
    expect(person.url).toBe('https://www.example.org/speakers/ada-example');
    expect(person.image).toBe('https://www.example.org/speakers/ada.jpg');
    expect(person.sameAs).toEqual(['https://linkedin.com/in/ada']);
    expect(person.performerIn).toEqual({ '@id': 'https://www.example.org/#event' });
    expect(event['@type']).toBe('Event');
    expect(event['@id']).toBe('https://www.example.org/#event');
    expect(event.performer).toEqual({ '@id': 'https://www.example.org/speakers/ada-example#person' });
  });

  it('uses the full Event when there is one, without a second @context', () => {
    const ld = speakerJsonLd({
      speaker: ada,
      origin: 'https://www.example.org',
      edition: 'KGC 2027',
      event: { '@context': 'https://schema.org', '@type': 'Event', '@id': 'https://www.example.org/#event', startDate: '2027-05-03T09:00:00-04:00' },
      eventName: 'x',
      venue: 'y',
    }) as { '@graph': Record<string, unknown>[] };
    expect(ld['@graph'][1].startDate).toBe('2027-05-03T09:00:00-04:00');
    expect(ld['@graph'][1]['@context']).toBeUndefined();
  });
});

describe('the sitemap', () => {
  it('lists /speakers and every shown speaker page while Speakers is on', () => {
    expect(speakerSitemapPaths(true, [{ slug: 'ada-example' }, { slug: 'ben-2' }])).toEqual([
      '/speakers',
      '/speakers/ada-example',
      '/speakers/ben-2',
    ]);
  });

  it('lists none of them while Speakers is off', () => {
    expect(speakerSitemapPaths(false, [{ slug: 'ada-example' }])).toEqual([]);
  });
});

describe('who has a page', () => {
  const none = () => false;
  const pubSession = { id: 's1', title: 'Talk', status: 'published', speakerIds: ['onSession'] };
  const people = [
    { id: 'announced', name: 'Ann Announced', announced: true, createdAtMs: 1 },
    { id: 'onSession', name: 'Sam Session', createdAtMs: 2 },
    { id: 'imported', name: 'Ivy Imported', createdAtMs: 3 },
    { id: 'hidden', name: 'Hal Hidden', announced: true, unlisted: true, createdAtMs: 4 },
  ];
  const shown = shownSpeakersWithSlugs(people, [pubSession], none);

  it('gives a page to the announced and the scheduled, and to nobody else', () => {
    expect(shown.map((s) => s.slug)).toEqual(['ann-announced', 'sam-session']);
    expect(findShownSpeaker(shown, 'ann-announced')?.id).toBe('announced');
    expect(findShownSpeaker(shown, 'sam-session')?.talks.map((t) => t.id)).toEqual(['s1']);
  });

  it('is a 404 for an un-announced speaker with no published session, and for a hidden one', () => {
    expect(findShownSpeaker(shown, 'ivy-imported')).toBeNull();
    expect(findShownSpeaker(shown, 'hal-hidden')).toBeNull();
    expect(findShownSpeaker(shown, 'nobody')).toBeNull();
  });

  it('is a 404 once a speaker is un-announced', () => {
    const after = shownSpeakersWithSlugs(
      people.map((p) => (p.id === 'announced' ? { ...p, announced: false } : p)),
      [pubSession],
      none,
    );
    expect(findShownSpeaker(after, 'ann-announced')).toBeNull();
  });
});
